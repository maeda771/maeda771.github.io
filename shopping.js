'use strict';

function shoppingItemsOf(state=db){return Array.isArray(state.shoppingPlans)?state.shoppingPlans:[];}
function shoppingIdentity(item){return JSON.stringify([item.purchaseDate,item.name,item.unit,item.useFrom,item.useUntil]);}
function shoppingQuantity(value,optional=false){
  if(optional&&(value==null||value===''))return null;
  if((typeof value!=='number'&&typeof value!=='string')||!Number.isFinite(Number(value))
    ||Number(value)>1e8||stockNumber(value)<=0)throw Error('数量は0より大きい数値を指定してください');
  return stockNumber(value);
}
function shoppingDraft(raw){
  if(!raw||typeof raw.name!=='string'||!raw.name.trim()||raw.name.length>160
    ||typeof raw.unit!=='string'||!raw.unit.trim()||raw.unit.length>20
    ||[raw.name,raw.unit].some(value=>/[|\r\n]/.test(value))
    ||![raw.purchaseDate,raw.useFrom,raw.useUntil].every(planDate)
    ||raw.useFrom>raw.useUntil||raw.purchaseDate>raw.useUntil
    ||(raw.memo!=null&&(typeof raw.memo!=='string'||raw.memo.length>1000))){
    throw Error('購入日・使用期間・食材名・単位・メモを確認してください');
  }
  return {
    purchaseDate:raw.purchaseDate,name:raw.name.trim(),qty:shoppingQuantity(raw.qty),unit:raw.unit.trim(),
    useFrom:raw.useFrom,useUntil:raw.useUntil,memo:raw.memo?.trim()||'',packageQty:shoppingQuantity(raw.packageQty,true),
  };
}
function saveShoppingItem(state,raw,{id,expectedVersion}={}){
  const draft=shoppingDraft(raw);
  const items=shoppingItemsOf(state);
  const existing=id?items.find(item=>item.id===id&&!item.deleted):null;
  if(id&&(!existing||existing.purchased||existing.version!==expectedVersion)){
    throw Error('更新先が変更済み、購入済み、または見つかりません');
  }
  if(items.some(item=>!item.deleted&&item.id!==id&&shoppingIdentity(item)===shoppingIdentity(draft))){
    throw Error('同じ購入日・使用期間の買い物予定があります');
  }
  const entry={...draft,id:id||uid(),version:uid(),purchased:false};
  state.shoppingPlans=existing?items.map(item=>item.id===id?entry:item):[...items,entry];
  return entry;
}
function applyShoppingCommand(state,payload,revision){
  if(!revision||payload?.baseRevision!==revision)throw Error('買い物予定は最新の同期リビジョンで取り直してください');
  if(!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)throw Error('買い物予定は1〜100件です');
  for(const raw of payload.items){
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||'purchased' in raw||'deleted' in raw||'version' in raw
      ||(raw.id!=null&&(typeof raw.id!=='string'||!raw.id||typeof raw.expectedVersion!=='string'||!raw.expectedVersion))){
      throw Error('買い物予定のID・バージョン・購入状態を確認してください');
    }
    saveShoppingItem(state,raw,{id:raw.id,expectedVersion:raw.expectedVersion});
  }
}

function shoppingForecast(state,today){
  const tickets=shoppingItemsOf(state).filter(item=>!item.deleted&&!item.purchased);
  const ranked=[...tickets].sort((a,b)=>a.useUntil.localeCompare(b.useUntil)||a.purchaseDate.localeCompare(b.purchaseDate)||a.id.localeCompare(b.id));
  const ticketGroups=new Map();
  const forecasts=new Map(tickets.map(item=>[item.id,{needed:0,stock:0,projected:0,shortage:0,uncovered:0,storageReview:false}]));
  for(const ticket of ranked){
    const key=foodKey(ticket);
    if(!ticketGroups.has(key))ticketGroups.set(key,[]);
    ticketGroups.get(key).push(ticket);
  }
  const fixed=new Set(state.fixedItems.map(foodKey));
  const inventory=new Map();
  const maxDay=tickets.reduce((date,item)=>item.useUntil>date?item.useUntil:date,today);
  const events=[];
  for(const lot of state.stocks){
    if(Number(lot.remaining)>0&&lot.date<=maxDay&&ticketGroups.has(foodKey(lot))){
      events.push({date:lot.date<today?today:lot.date,stock:true,key:foodKey(lot),lot});
    }
  }
  const batches=new Map((state.batches||[]).map(batch=>[batch.id,{batch,remaining:Number(batch.remaining)||0}]));
  const pending=plansOf(state).filter(plan=>plan.date>=today&&plan.date<=maxDay&&planStatus(plan,state)==='pending')
    .sort((a,b)=>a.date.localeCompare(b.date));
  for(const plan of pending){
    let items=plan.ingredients||[];
    if(plan.batchId){
      const entry=batches.get(plan.batchId);
      if(!entry)continue;
      const available=entry.batch.date<=plan.date?entry.remaining:0;
      const assigned=Math.min(available,Number(plan.servings)||0);
      entry.remaining-=assigned;
      const missing=(Number(plan.servings)||0)-assigned;
      items=(entry.batch.ingredients||[]).map(item=>({...item,qty:Number(item.qty)*missing}));
    }
    for(const item of items){
      const key=foodKey(item);
      if(!fixed.has(key)&&ticketGroups.has(key)&&Number(item.qty)>0)events.push({date:plan.date,key,qty:Number(item.qty)});
    }
  }
  events.sort((a,b)=>a.date.localeCompare(b.date)||Number(!!b.stock)-Number(!!a.stock));
  const projected=new Map();
  for(const event of events){
    const lots=inventory.get(event.key)||[];
    if(event.stock){
      lots.push({lot:event.lot,remaining:Number(event.lot.remaining)});
      inventory.set(event.key,lots);
      continue;
    }
    const candidates=ticketGroups.get(event.key);
    const ticket=candidates.find(item=>item.purchaseDate<=event.date&&item.useFrom<=event.date&&event.date<=item.useUntil);
    const row=ticket&&forecasts.get(ticket.id);
    let demand=event.qty,needsStorageReview=false;
    if(row)row.needed+=event.qty;
    for(const entry of lots){
      if(!demand)break;
      if(!entry.remaining)continue;
      if(stockNeedsStorageReview(entry.lot,event.date,state)){needsStorageReview=true;continue;}
      const used=Math.min(entry.remaining,demand);
      entry.remaining=stockNumber(entry.remaining-used);
      demand=stockNumber(demand-used);
      if(row)row.stock+=used;
    }
    // Prior packages may leave stock for other windows. A ticket's own projected
    // quantity never reduces its shortage or makes that purchase appear unnecessary.
    for(const item of candidates){
      if(item===ticket||item.useUntil>=event.date)continue;
      const left=projected.get(item.id)||0;
      const rule=stockRule(item.name);
      if(left&&demand&&(rule?.[1]!=='常温'||rule[2]==='can')){
        needsStorageReview=true;
        continue;
      }
      const used=Math.min(left,demand);
      projected.set(item.id,stockNumber(left-used));
      demand=stockNumber(demand-used);
      if(row)row.projected+=used;
      if(!demand)break;
    }
    if(row){
      if(needsStorageReview&&demand)row.storageReview=true;
      const before=row.shortage;
      row.shortage=stockNumber(before+demand);
      // Project only quantities in the saved shopping plan, even when the
      // package recommendation indicates the user should increase them.
      const packageSize=ticket.packageQty;
      const oldPurchase=packageSize?Math.min(ticket.qty,Math.ceil(before/packageSize-1e-9)*packageSize):0;
      const newPurchase=packageSize?Math.min(ticket.qty,Math.ceil(row.shortage/packageSize-1e-9)*packageSize):0;
      const surplus=(projected.get(ticket.id)||0)+newPurchase-oldPurchase-demand;
      projected.set(ticket.id,stockNumber(Math.max(0,surplus)));
    }else if(demand){
      const next=candidates.find(item=>item.useUntil>=event.date)||candidates.at(-1);
      forecasts.get(next.id).uncovered+=demand;
      if(needsStorageReview)forecasts.get(next.id).storageReview=true;
    }
  }
  for(const ticket of tickets){
    const row=forecasts.get(ticket.id);
    for(const key of ['needed','stock','projected','uncovered'])row[key]=stockNumber(row[key]);
    row.suggested=row.shortage===0?0:ticket.packageQty?stockNumber(Math.ceil(row.shortage/ticket.packageQty-1e-9)*ticket.packageQty):null;
    row.review=row.storageReview||row.uncovered>0||row.shortage>ticket.qty||(row.suggested!=null&&row.suggested>ticket.qty)
      ||ticket.useUntil<today||(row.needed===0&&ticket.useFrom<=today);
  }
  return forecasts;
}

function shoppingCardRow(item,forecast,manage){
  const label=`${item.name} ${item.qty}${item.unit}`;
  const needs=forecast?.needed
    ?`必要 ${forecast.needed} ・ 在庫 ${forecast.stock}${forecast.projected?` ＋ 見込み ${forecast.projected}`:''} ・ 不足 ${forecast.shortage}${item.unit}`
    :'';
  const advice=forecast?.storageReview?'保存状態・期限を確認する分は見込み在庫から除外しました。買い物計画を見直してください。':
    forecast?.review?'買い物計画の見直しが必要です。':
    forecast?.needed&&forecast.shortage===0?'購入不要の見込みです。':
    forecast&&!forecast.needed?'使用期間内にこの買い物予定へ割り当てられた献立はありません。':'';
  const recommendation=forecast?.suggested>0?`パッケージ換算 ${forecast.suggested}${item.unit}`:'';
  return `<div class="shopping-plan-row">
    <label><input type="checkbox" data-shopping-done="${esc(item.id)}" ${item.purchased?'checked':''}> <strong>${esc(label)}</strong></label>
    <small>使用 ${esc(item.useFrom)}〜${esc(item.useUntil)}${item.packageQty?` ・ ${item.packageQty}${esc(item.unit)}/パック`:''}</small>
    ${needs?`<small>${esc(needs)}${recommendation?' ・ '+esc(recommendation):''}</small>`:''}
    ${advice?`<small class="shopping-advice">${esc(advice)}${forecast.uncovered?' 購入日・使用期間に合わない不足 '+esc(forecast.uncovered)+esc(item.unit)+'。':''}</small>`:''}
    ${item.memo?`<small>${esc(item.memo)}</small>`:''}
    <div class="row"><button type="button" data-shopping-stock="${esc(item.id)}">在庫に登録</button>
    ${manage&&!item.purchased?`<button type="button" data-shopping-edit="${esc(item.id)}">編集</button><button type="button" class="danger" data-shopping-remove="${esc(item.id)}">削除</button>`:''}</div>
  </div>`;
}
function renderShoppingPlans(){
  const today=dateNow(),items=shoppingItemsOf().filter(item=>!item.deleted).sort((a,b)=>a.purchaseDate.localeCompare(b.purchaseDate)||a.name.localeCompare(b.name,'ja'));
  const forecasts=shoppingForecast(db,today);
  const home=items.filter(item=>item.purchaseDate===today||(!item.purchased&&item.purchaseDate<today));
  $('#homeShopping').hidden=!home.length;
  $('#homeShoppingTitle').textContent='今日の買い物 ・ '+new Intl.DateTimeFormat('ja-JP',{month:'long',day:'numeric',weekday:'short'}).format(new Date(today+'T12:00:00'));
  const homeRows=home.map(item=>(item.purchaseDate<today?`<small class="shopping-advice">未購入 ・ ${esc(item.purchaseDate)}の予定</small>`:'')+shoppingCardRow(item,forecasts.get(item.id),false)).join('');
  $('#homeShoppingList').innerHTML=home.length&&home.every(item=>item.purchased)?`<details><summary>購入済み ${home.length}件</summary>${homeRows}</details>`:homeRows;
  const dates=[...new Set(items.map(item=>item.purchaseDate))];
  $('#shoppingPlanList').innerHTML=dates.map(date=>`<div class="shopping-date"><h3>${esc(date)}</h3>${items.filter(item=>item.purchaseDate===date).map(item=>shoppingCardRow(item,forecasts.get(item.id),true)).join('')}</div>`).join('')||'<p class="muted">買い物予定はありません。</p>';
}

function startStockPurchase(item,quantity=''){
  switchTab('stock');
  $('#stockForm').reset();
  nset('stockN');
  $('#stockNBasis').value=100;
  $('#stockNSource').value='';
  $('#nExisting').value='';
  $('#stockName').value=item.name;
  const units=$('#stockUnit');
  if(!Array.from(units.options).some(option=>option.value===item.unit))units.add(new Option(item.unit,item.unit));
  units.value=item.unit;
  $('#stockQty').value=quantity;
  $('#stockDate').value=dateNow();
  $('#stockName').dispatchEvent(new Event('input'));
  stockKind();
  $('#stockForm').scrollIntoView({block:'start'});
  $('#stockQty').focus();
}

function initShoppingPlans(){
  let day=dateNow();
  const refreshDay=()=>{
    const today=dateNow();
    if(document.hidden||today===day)return;
    day=today;
    renderShoppingPlans();
    renderStockReminders();
  };
  document.addEventListener('visibilitychange',refreshDay);
  setInterval(refreshDay,60000);
  const dialog=$('#shoppingDialog');
  const form=$('#shoppingForm');
  let editing=null;
  const fields=['purchaseDate','name','qty','unit','useFrom','useUntil','packageQty','memo'];
  function open(item){
    editing=item?{id:item.id,expectedVersion:item.version}:null;
    const today=dateNow();
    const initial=item||{purchaseDate:today,useFrom:today,useUntil:today,unit:'g'};
    $('#shoppingTitle').textContent=editing?'買い物予定を編集':'買い物予定を追加';
    for(const field of fields)form.elements[field].value=initial[field]??'';
    $('#shoppingError').textContent='';
    dialog.showModal();
  }
  $('#shoppingAdd').onclick=()=>open(null);
  $('#homeShoppingManage').onclick=()=>{
    switchTab('plans');
    $('#shoppingPlansCard').scrollIntoView({block:'start'});
  };
  $('#shoppingCancel').onclick=()=>dialog.close();
  form.onsubmit=event=>{
    event.preventDefault();
    try{
      const next=structuredClone(db);
      saveShoppingItem(next,Object.fromEntries(new FormData(form)),editing||{});
      if(commit(next)){dialog.close();notice('買い物予定を保存しました');}
    }catch(error){$('#shoppingError').textContent=error.message;}
  };
  for(const selector of ['#shoppingPlanList','#homeShoppingList']){
    const list=$(selector);
    list.onchange=event=>{
      const id=event.target.dataset.shoppingDone;
      if(!id)return;
      const next=structuredClone(db);
      const item=shoppingItemsOf(next).find(plan=>plan.id===id&&!plan.deleted);
      if(!item)return;
      item.purchased=event.target.checked;
      item.version=uid();
      commit(next);
    };
    list.onclick=event=>{
      const button=event.target.closest('button');
      if(!button)return;
      const {shoppingEdit,shoppingRemove,shoppingStock}=button.dataset;
      const item=shoppingItemsOf().find(plan=>plan.id===(shoppingEdit||shoppingRemove||shoppingStock)&&!plan.deleted);
      if(!item)return;
      if(shoppingEdit&&!item.purchased)open(item);
      if(shoppingStock)startStockPurchase(item,item.qty);
      if(shoppingRemove&&!item.purchased&&confirm(item.name+'の買い物予定を削除しますか？')){
        const next=structuredClone(db);
        const index=next.shoppingPlans.findIndex(plan=>plan.id===item.id);
        next.shoppingPlans[index]={id:item.id,deleted:true,version:uid()};
        commit(next);
      }
    };
  }
}

function shareShoppingPlans(today){
  const forecasts=shoppingForecast(db,today);
  return shoppingItemsOf().filter(item=>!item.deleted).map(item=>({...item,forecast:forecasts.get(item.id)||null}));
}

function validShoppingState(state){
  if(state.shoppingPlans==null)return true;
  if(!Array.isArray(state.shoppingPlans))return false;
  const ids=new Set();
  try{
    for(const item of state.shoppingPlans){
      if(!item||typeof item.id!=='string'||!item.id||typeof item.version!=='string'||!item.version||ids.has(item.id))return false;
      ids.add(item.id);
      if(item.deleted===true)continue;
      if(typeof item.purchased!=='boolean')return false;
      shoppingDraft(item);
    }
  }catch{return false;}
  return true;
}
