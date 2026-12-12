'use strict';

const storageMethods=['常温','冷蔵','冷凍','不明'];
const stockRules=[
  [/冷凍|^(白ごはん|ディナーロール)$/,'冷凍',''],
  [/パスタ麺|乾燥パスタ|乾麺/,'常温',''],
  [/鶏.*肉|鶏胸|鶏むね|ひき肉|挽肉|ミンチ/,'冷蔵','meat'],
  [/生魚|刺身|生鮭|生サバ|生さば/,'冷蔵','fish'],
  [/牛乳/,'冷蔵','milk'],
  [/千切りキャベツ/,'冷蔵','cabbage'],
  [/豆腐/,'冷蔵','tofu'],
  [/ヨーグルト/,'冷蔵','yogurt'],
  [/缶詰|(?:サバ|さば|鯖|ツナ|いわし|イワシ|さんま|サンマ|コーン|トマト|鯛|明太子)缶/,'常温','can'],
];
const stockRule=name=>stockRules.find(([pattern])=>pattern.test(name));
const stockStorageDefault=name=>stockRule(name)?.[1]||'不明';
const stockNumber=value=>Number(Number(value).toFixed(8));

function stockOpening(lot,state=db){
  if(lot.opened)return lot.opened;
  let first=null;
  for(const record of [...state.records,...(state.batches||[])]){
    if(!planDate(record.date)||record.date<lot.date||record.date>dateNow())continue;
    if(record.used?.some(use=>use.stockId===lot.id&&Number(use.qty)>0)&&(!first||record.date<first))first=record.date;
  }
  return first?{date:first,kind:'estimated'}:null;
}

function markStockOpened(lot,date){
  if(!lot.opened&&planDate(date)&&date>=lot.date&&date<=dateNow())lot.opened=stockOpening(lot)||{date,kind:'estimated'};
}

function retainStockOpenings(current,next){
  const nextLots=new Map(next.stocks.map(lot=>[lot.id,lot]));
  for(const lot of current.stocks){
    const target=nextLots.get(lot.id);
    // A title edit can change neither a confirmed date nor the fact that the lot was opened.
    if(target&&!target.opened&&(lot.opened||Number(lot.remaining)<Number(lot.qty))){
      const opened=stockOpening(lot,current);
      if(opened)target.opened={...opened};
    }
  }
}

function moveStockStorage(state,id,method,date,quantity){
  const lot=state.stocks.find(item=>item.id===id);
  if(!lot||!storageMethods.includes(method)||!planDate(date)||date<lot.date||date>dateNow()
    ||date<(lot.storageHistory?.at(-1)?.date||lot.date)
    ||!Number.isFinite(quantity)||quantity<=0||quantity>Number(lot.remaining))throw Error('保存方法・日付・数量を確認してください');
  if((lot.storageMethod||'不明')===method)return;
  const opening=stockOpening(lot,state);
  let target=lot;
  if(quantity<Number(lot.remaining)){
    const rate=Number(lot.price)/Number(lot.qty);
    target={...structuredClone(lot),id:uid(),qty:quantity,remaining:quantity,price:rate*quantity};
    delete target.discardedQty;
    lot.remaining=stockNumber(Number(lot.remaining)-quantity);
    lot.qty=stockNumber(Number(lot.qty)-quantity);
    lot.price=rate*lot.qty;
    state.stocks.push(target);
  }
  if(opening)target.opened={...opening};
  const from=target.storageMethod||'不明';
  target.storageMethod=method;
  const beforeFreezing=method==='冷凍'&&stockNeedsStorageReview({...target,storageMethod:from},date,state);
  target.storageHistory=[...(target.storageHistory||[]),{date,from,to:method,...(beforeFreezing?{reviewBeforeFreeze:true}:{})}];
}

function discardRemaining(target,quantity){
  if(!target||!Number.isFinite(quantity)||quantity<=0||quantity>Number(target.remaining)
    ||stockNumber(quantity)<=0)throw Error('残量以内の数量を入力してください');
  target.remaining=stockNumber(Number(target.remaining)-quantity);
  target.discardedQty=stockNumber(Number(target.discardedQty||0)+quantity);
}

function restoreStockUse(lot,quantity){
  const capacity=Math.max(0,Number(lot.qty)-Number(lot.discardedQty||0));
  lot.remaining=Math.min(capacity,stockNumber(Number(lot.remaining)+Number(quantity)));
}

function stockReminder(lot,today,state=db,{upcomingLabel=true}={}){
  if(!(Number(lot.remaining)>0)||lot.date>today)return null;
  const method=lot.storageMethod||'不明';
  const rule=stockRule(lot.name);
  const opening=stockOpening(lot,state);
  const lastTransition=lot.storageHistory?.at(-1);
  const productDate=lot.productDate;
  const dateLabel=lot.productDateKind||'商品表示の期限';
  if(planDate(productDate)&&productDate<=today){
    const timing=productDate<today?'を過ぎています':'は今日です';
    return {kind:'check',reason:'product-date',message:`${dateLabel}（${productDate}）${timing}。保存条件と開封状態を確認してください。`};
  }
  if(method==='冷凍'){
    return lastTransition?.reviewBeforeFreeze
      ?{kind:'check',message:'冷凍前に確認が必要な状態でした。冷凍前の保存状態と商品表示を確認してください。'}:null;
  }
  if(upcomingLabel&&planDate(productDate)&&productDate===planShift(today,1)){
    return {kind:'check',reason:'product-date',message:dateLabel+'は明日です。記載された保存条件を確認してください。'};
  }
  if(method==='不明'&&(rule?.[1]==='冷蔵'||opening||productDate)){
    return {kind:'check',message:'保存状態が不明です。商品表示と実際の保存状態を確認してください。'};
  }
  if(lot.storageHistory?.some(event=>event.from==='冷凍'&&event.to!=='冷凍')){
    return {kind:'check',message:'冷凍から変更しました。解凍後の取り扱いと商品表示を確認してください。'};
  }
  if(method==='冷蔵'&&rule?.[1]==='冷蔵'&&lot.storageHistory?.some(event=>['不明','常温'].includes(event.from))){
    return {kind:'check',message:'冷蔵に変更する前の保存状態と商品表示を確認してください。'};
  }
  if(rule?.[1]==='冷蔵'&&method==='常温'){
    return {kind:'check',message:'通常は冷蔵する食材です。保存状態と商品表示を確認してください。'};
  }
  const type=rule?.[2];
  if(method!=='冷蔵'){
    if(opening&&type==='can')return {kind:'check',message:'開封後の缶詰です。清潔な別容器への移し替えと冷蔵状態を確認してください。'};
    return null;
  }
  // A valid package date takes priority when there is no opening record.
  if(!opening&&planDate(productDate))return null;
  let start=lot.date, first, last, basis;
  if(type==='meat'){first=1;last=2;basis='購入後1〜2日';}
  if(type==='fish'){first=1;last=1;basis='購入翌日';}
  if(opening&&['milk','yogurt','tofu','can','cabbage'].includes(type)){
    start=opening.date;
    if(type==='milk'){first=3;last=3;basis='開封後3日';}
    if(type==='tofu'){first=1;last=1;basis='開封当日〜翌日';}
    if(type==='yogurt'){
      const days=lot.yogurtGuideDays??(/明治.*ブルガリア|^ブルガリアヨーグルト/.test(lot.name)?2:null);
      if(days==null)return today>start?{kind:'check',message:'開封後の目安は商品ごとに異なります。メーカーの案内を確認してください。'}:null;
      first=days;last=days;basis=`商品別の開封後${days}日`;
    }
    if(type==='can'||type==='cabbage'){
      if(!lot.openedStorageConfirmed)return today>start?{kind:'check',message:type==='can'
        ?'開封後は清潔な別容器に移して冷蔵したか確認してください。'
        :'開封後は密閉して冷蔵したか確認してください。'}:null;
      first=1;last=type==='can'?2:1;
      basis=type==='can'?'移し替え・冷蔵後、開封から1〜2日':'密閉冷蔵で開封翌日（アプリ独自の目安）';
    }
  }
  if(first==null||today<planShift(start,first))return null;
  if(today>planShift(start,last))return {kind:'guide',reason:'use-guide',message:`使い切り目安（${basis}）を過ぎました。商品表示と保存状態を確認してください。`};
  return {kind:'soon',reason:'use-guide',message:`使い切り目安（${basis}）です。商品表示と保存状態を優先してください。`};
}

function stockNeedsStorageReview(lot,date,state){
  if(!lot.storageMethod||lot.storageMethod==='不明')return true;
  const reminder=stockReminder(lot,date,state,{upcomingLabel:false});
  return reminder?.kind==='check'||reminder?.kind==='guide';
}

function stockLotLabel(lot){
  const opening=stockOpening(lot);
  return [lot.storageMethod||'保存不明',
    opening?`${opening.kind==='confirmed'?'開封日':'開封推定'} ${opening.date}`:'',
    lot.productDate?`${lot.productDateKind||'商品表示'} ${lot.productDate}`:'',
  ].filter(Boolean).join(' ・ ');
}

function stockLotControls(lots){
  const available=lots.filter(lot=>Number(lot.remaining)>0);
  return available.length?`<div class="lot-list">${available.map(lot=>`<div class="lot-row" id="lot-${esc(lot.id)}">
    <span><strong>${esc(lot.date)} ・ ${Number(lot.remaining)}${esc(lot.unit)}</strong><small>${esc(stockLotLabel(lot))}</small></span>
    <div class="row"><button type="button" data-lot-edit="${esc(lot.id)}">保存・編集</button><button type="button" class="danger" data-lot-discard="${esc(lot.id)}">廃棄</button></div>
  </div>`).join('')}</div>`:'';
}

function renderStockReminders(){
  const warnings=db.stocks.flatMap(lot=>{
    const reminder=stockReminder(lot,dateNow());
    return reminder?[{lot,reminder}]:[];
  });
  $('#homeStockReminders').hidden=!warnings.length;
  $('#stockReminderCount').textContent=warnings.length?`${warnings.length}件`:'';
  $('#stockReminderList').innerHTML=warnings.map(({lot,reminder})=>`<div class="item">
    <div class="info"><b>${esc(lot.name)}</b><small>${esc(stockLotLabel(lot))}</small><small>${esc(reminder.message)}</small></div>
    <button type="button" data-lot-edit="${esc(lot.id)}">保存を確認</button>
  </div>`).join('');
}

function initPantry(){
  const lotDialog=$('#lotDialog'),discardDialog=$('#discardDialog');
  let selectedLot=null,lotSnapshot=null,discardTarget=null;
  function openLot(id){
    const lot=db.stocks.find(item=>item.id===id);
    if(!lot)return;
    selectedLot=id;
    lotSnapshot=JSON.stringify(lot);
    $('#lotTitle').textContent=lot.name+'の保存・編集';
    $('#lotCurrent').textContent=`残り ${lot.remaining}${lot.unit} ・ ${stockLotLabel(lot)}`;
    $('#lotMethod').value=lot.storageMethod||'不明';
    $('#lotMoveDate').value=dateNow();
    $('#lotMoveDate').min=lot.date;
    $('#lotMoveDate').max=dateNow();
    $('#lotPartial').checked=false;
    $('#lotMoveQtyWrap').hidden=true;
    $('#lotMoveQty').value='';
    $('#lotMoveQty').max=lot.remaining;
    $('#lotOpening').value=lot.opened?.kind==='confirmed'?lot.opened.date:'';
    $('#lotOpening').min=lot.date;
    $('#lotOpening').max=dateNow();
    $('#lotProductDate').value=lot.productDate||'';
    $('#lotProductDateKind').value=lot.productDateKind||'';
    const type=stockRule(lot.name)?.[2];
    $('#lotYogurtGuideWrap').hidden=type!=='yogurt';
    $('#lotYogurtGuideDays').value=lot.yogurtGuideDays??'';
    $('#lotOpenedStorageWrap').hidden=!['can','cabbage'].includes(type);
    $('#lotOpenedStorageText').textContent=type==='can'?'清潔な別容器に移して冷蔵した':'密閉して冷蔵した';
    $('#lotOpenedStorage').checked=lot.openedStorageConfirmed===true;
    $('#lotPurchasePrice').value=Number(lot.price);
    $('#lotPurchaseQty').value=Number(lot.qty);
    $('#lotEditError').textContent='';
    lotDialog.showModal();
  }
  $('#lotPartial').onchange=()=>{$('#lotMoveQtyWrap').hidden=!$('#lotPartial').checked;};
  $('#lotForm').onsubmit=event=>{
    event.preventDefault();
    const next=structuredClone(db),lot=next.stocks.find(item=>item.id===selectedLot);
    if(!lot||JSON.stringify(lot)!==lotSnapshot){$('#lotEditError').textContent='在庫が更新されています。開き直してください';return;}
    const opening=$('#lotOpening').value,productDate=$('#lotProductDate').value;
    const productDateKind=productDate?$('#lotProductDateKind').value||null:null;
    const yogurtInput=$('#lotYogurtGuideDays').value;
    const yogurtGuideDays=yogurtInput===''?null:Number(yogurtInput);
    const openedStorageConfirmed=$('#lotOpenedStorage').checked;
    const guidanceChanged=productDateKind!==(lot.productDateKind??null)
      ||yogurtGuideDays!==(lot.yogurtGuideDays??null)||openedStorageConfirmed!==(lot.openedStorageConfirmed===true);
    const openingChanged=opening!==(lot.opened?.kind==='confirmed'?lot.opened.date:'');
    const method=$('#lotMethod').value;
    const partial=$('#lotPartial').checked;
    const quantity=partial?Number($('#lotMoveQty').value):Number(lot.remaining);
    const originalQty=Number(lot.qty);
    const newQty=Number($('#lotPurchaseQty').value),newPrice=Number($('#lotPurchasePrice').value);
    try{
      if(opening&&(opening<lot.date||opening>dateNow()||!planDate(opening)))throw Error('開封日を確認してください');
      if(productDate&&!planDate(productDate))throw Error('商品表示の期限を確認してください');
      if(yogurtGuideDays!=null&&(!Number.isInteger(yogurtGuideDays)||yogurtGuideDays<1||yogurtGuideDays>365))throw Error('メーカーの目安は1〜365日の整数で入力してください');
      if(!Number.isFinite(newQty)||newQty<=0||newQty<originalQty-Number(lot.remaining)||$('#lotPurchasePrice').value===''||!Number.isFinite(newPrice)||newPrice<0)throw Error('購入時の数量・金額を確認してください');
      if(partial&&(method===(lot.storageMethod||'不明')||openingChanged||guidanceChanged||productDate!==(lot.productDate||'')||newQty!==originalQty||newPrice!==Number(lot.price))){
        throw Error('一部の保存方法を変えるときは、保存方法と移す数量だけを変更してください');
      }
      if(newQty!==originalQty)lot.remaining=stockNumber(Number(lot.remaining)+newQty-originalQty);
      lot.qty=newQty;
      lot.price=newPrice;
      if(opening)lot.opened={date:opening,kind:'confirmed'};
      else if(openingChanged)lot.opened={date:lot.opened.date,kind:'estimated'};
      if(productDate)lot.productDate=productDate;
      else if(Object.hasOwn(lot,'productDate'))lot.productDate=null;
      if(productDateKind||Object.hasOwn(lot,'productDateKind'))lot.productDateKind=productDateKind;
      if(yogurtGuideDays!=null||Object.hasOwn(lot,'yogurtGuideDays'))lot.yogurtGuideDays=yogurtGuideDays;
      if(openedStorageConfirmed||Object.hasOwn(lot,'openedStorageConfirmed'))lot.openedStorageConfirmed=openedStorageConfirmed;
      if(method!==(lot.storageMethod||'不明'))moveStockStorage(next,selectedLot,method,$('#lotMoveDate').value,partial?quantity:Number(lot.remaining));
      if(commit(next)){lotDialog.close();notice('在庫を更新しました');}
    }catch(error){$('#lotEditError').textContent=error.message;}
  };
  function openDiscard(kind,id){
    const target=(kind==='lot'?db.stocks:db.batches||[]).find(item=>item.id===id);
    if(!(target?.remaining>0))return;
    discardTarget={kind,id,remaining:Number(target.remaining)};
    $('#discardTitle').textContent=target.name+'を廃棄';
    $('#discardCurrent').textContent=`残り ${target.remaining}${kind==='lot'?target.unit:'食'}`;
    $('#discardType').value='all';
    $('#discardQtyWrap').hidden=true;
    $('#discardQty').value='';
    $('#discardQty').step=kind==='lot'?'any':'1';
    $('#discardQty').max=target.remaining;
    $('#discardError').textContent='';
    discardDialog.showModal();
  }
  $('#discardType').onchange=()=>{$('#discardQtyWrap').hidden=$('#discardType').value!=='part';};
  $('#discardForm').onsubmit=event=>{
    event.preventDefault();
    const {kind,id,remaining}=discardTarget;
    const next=structuredClone(db);
    const target=(kind==='lot'?next.stocks:next.batches||[]).find(item=>item.id===id);
    const quantity=$('#discardType').value==='all'?remaining:Number($('#discardQty').value);
    try{
      if(Number(target?.remaining)!==remaining)throw Error('残量が変更されています。開き直してください');
      if(kind==='batch'&&!Number.isInteger(quantity))throw Error('食数を整数で入力してください');
      discardRemaining(target,quantity);
      if(commit(next)){discardDialog.close();notice('残量を更新しました');}
    }catch(error){$('#discardError').textContent=error.message;}
  };
  for(const id of ['lotDialog','discardDialog'])$(`#${id} [data-close-dialog]`).onclick=()=>$('#'+id).close();
  $('#stockStorage').options[0].textContent='食材の初期値を使用';
  $('#stockName').addEventListener('input',()=>{
    $('#stockStorage').options[0].textContent='初期値：'+stockStorageDefault($('#stockName').value.trim());
  });
  document.addEventListener('click',event=>{
    const edit=event.target.closest('[data-lot-edit]');
    const lot=event.target.closest('[data-lot-discard]');
    const batch=event.target.closest('[data-batch-discard]');
    if(edit)openLot(edit.dataset.lotEdit);
    if(lot)openDiscard('lot',lot.dataset.lotDiscard);
    if(batch)openDiscard('batch',batch.dataset.batchDiscard);
  });
}

function shareStockLots(today){
  return db.stocks.filter(lot=>Number(lot.remaining)>0).map(lot=>({
    id:lot.id,name:lot.name,unit:lot.unit,purchasedOn:lot.date,remaining:Number(lot.remaining),
    storageMethod:lot.storageMethod||'不明',storageHistory:lot.storageHistory||[],
    productDate:lot.productDate||null,productDateKind:lot.productDateKind||null,yogurtGuideDays:lot.yogurtGuideDays??null,openedStorageConfirmed:lot.openedStorageConfirmed===true,opened:stockOpening(lot),reminder:stockReminder(lot,today),
  }));
}

function validPantryState(state){
  if(!state||!Array.isArray(state.stocks))return false;
  return state.stocks.every(lot=>lot&&typeof lot==='object'
    &&(lot.storageMethod==null||storageMethods.includes(lot.storageMethod))
    &&(lot.opened==null||(planDate(lot.opened.date)&&['confirmed','estimated'].includes(lot.opened.kind)))
    &&(lot.storageHistory==null||(Array.isArray(lot.storageHistory)&&lot.storageHistory.every(event=>event&&planDate(event.date)&&storageMethods.includes(event.from)&&storageMethods.includes(event.to))))
    &&(lot.productDate==null||planDate(lot.productDate))
    &&(lot.productDateKind==null||['消費期限','賞味期限'].includes(lot.productDateKind))
    &&(lot.yogurtGuideDays==null||(Number.isInteger(lot.yogurtGuideDays)&&lot.yogurtGuideDays>=1&&lot.yogurtGuideDays<=365))
    &&(lot.openedStorageConfirmed==null||typeof lot.openedStorageConfirmed==='boolean')
    &&(lot.discardedQty==null||(Number.isFinite(lot.discardedQty)&&lot.discardedQty>=0)))
    &&(state.batches==null||(Array.isArray(state.batches)&&state.batches.every(batch=>batch&&
      (batch.discardedQty==null||(Number.isFinite(batch.discardedQty)&&batch.discardedQty>=0)))));
}

const protectedLotFields=['storageMethod','opened','productDate','productDateKind','yogurtGuideDays','openedStorageConfirmed','storageHistory','discardedQty'];

function pantrySyncBaseline(state){
  return {
    stocks:state.stocks.filter(lot=>protectedLotFields.some(field=>Object.hasOwn(lot,field)))
      .map(lot=>Object.fromEntries(['id',...protectedLotFields].filter(field=>Object.hasOwn(lot,field)).map(field=>[field,lot[field]]))),
    batches:(state.batches||[]).filter(batch=>batch.discardedQty>0).map(({id,discardedQty})=>({id,discardedQty})),
    shoppingPlans:shoppingItemsOf(state).map(({id,deleted})=>({id,deleted:deleted===true})),
  };
}

function preservesPantryState(candidate,source){
  if(!source)return true;
  const lots=new Map((candidate.stocks||[]).map(item=>[item.id,item]));
  const batches=new Map((candidate.batches||[]).map(item=>[item.id,item]));
  const plans=new Map(shoppingItemsOf(candidate).map(item=>[item.id,item]));
  return (source.stocks||[]).every(item=>{
    const next=lots.get(item.id);
    const fields=protectedLotFields.filter(field=>Object.hasOwn(item,field));
    return fields.every(field=>next&&Object.hasOwn(next,field))
      &&(!item.storageHistory?.length||next.storageHistory?.length>=item.storageHistory.length)
      &&(!(item.discardedQty>0)||next.discardedQty>=item.discardedQty);
  })&&(source.batches||[]).every(item=>!(item.discardedQty>0)||batches.get(item.id)?.discardedQty>=item.discardedQty)
    &&shoppingItemsOf(source).every(item=>plans.has(item.id)&&(!item.deleted||plans.get(item.id).deleted));
}
