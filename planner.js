/* Ver.9: plans are snapshots, never consume stock until explicitly recorded. */
'use strict';
const PLAN_MEALS=['朝食','昼食','夕食','間食','その他'];
const plansOf=(d=db)=>Array.isArray(d.plans)?d.plans:[];
function planDate(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const t=new Date(s+'T00:00:00Z');return Number.isFinite(+t)&&t.toISOString().slice(0,10)===s;}
function planShift(s,n){const d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function planIngredients(input,allowMissing=false){if(!Array.isArray(input)||!input.length||input.length>100)throw Error('材料を1〜100件指定してください');return input.map(i=>{if(!i||typeof i.name!=='string'||!i.name.trim()||typeof i.unit!=='string'||!i.unit.trim()||!Number.isFinite(Number(i.qty))||Number(i.qty)<=0)throw Error('材料・単位・分量を確認してください');if(!allowMissing&&!catalog().some(f=>foodKey(f)===foodKey(i)))throw Error('未登録食材：'+i.name+'（'+i.unit+'）');return {name:i.name,unit:i.unit,qty:Number(i.qty)};});}
function planValidate(p,allowMissing=false){if(!p||!planDate(p.date)||!PLAN_MEALS.includes(p.meal)||typeof p.name!=='string'||!p.name.trim()||p.name.length>200)throw Error('日付・食事区分・料理名を確認してください');if(p.batchId){let b=(db.batches||[]).find(b=>b.id===p.batchId);if(!b||!Number.isInteger(Number(p.servings))||Number(p.servings)<1||Number(p.servings)>100)throw Error('作り置きと食数を確認してください');return {date:p.date,meal:p.meal,name:p.name.trim(),memo:String(p.memo||'').slice(0,10000),batchId:b.id,servings:Number(p.servings),ingredients:[]};}return {date:p.date,meal:p.meal,name:p.name.trim(),memo:String(p.memo||'').slice(0,10000),ingredients:planIngredients(p.ingredients,allowMissing)};}
/* Preparation is encoded in the existing memo field so recipes and cloud commands remain compatible. */
function prepLines(memo){return [...new Set(String(memo||'').split(/\r?\n/).map(x=>x.trim()).filter(x=>/^事前準備[：:]/.test(x)).map(x=>x.replace(/^事前準備[：:]\s*/, '').trim()).filter(x=>x&&!/^(なし|不要|特になし)[。.]?$/.test(x)))];}
function prepTasks(plans) {
  return plans.filter(plan=>planStatus(plan)==='pending').flatMap(p=>prepLines(p.memo).map((line,i)=>({p,line,i})));
}
function renderHomePlans() {
  const plans=plansOf().filter(plan=>plan.date===dateNow());
  $('#homeMealList').innerHTML=PLAN_MEALS.filter(meal=>meal!=='その他'||plans.some(plan=>plan.meal===meal)).map(meal=>{
    const meals=plans.filter(plan=>plan.meal===meal);
    const rows=meals.map(plan=>{
      const status=planStatus(plan);
      const note=status==='done'?'記録済み':status==='skipped'?'スキップ':'';
      return `<li>${esc(plan.name)}${note?`<small>${note}</small>`:''}</li>`;
    }).join('');
    return `<div class="home-meal"><dt>${meal}</dt><dd>${rows?`<ul>${rows}</ul>`:'<span class="muted">予定なし</span>'}</dd></div>`;
  }).join('');
  const tasks=prepTasks(plans).filter(({p,line})=>!p.prepDone?.includes(line));
  $('#homePrep').hidden=!tasks.length;
  $('#homePrepCount').textContent=tasks.length?`事前準備 あと${tasks.length}件`:'';
  $('#homePrepLines').innerHTML=tasks.map(({line})=>`<li>${esc(line)}</li>`).join('');
}
function prepBlock(ps){const rows=prepTasks(ps);if(!rows.length)return '';return `<aside class="prep-panel" aria-label="事前準備"><h3>事前準備</h3>${rows.map(({p,line,i})=>`<label class="prep-task"><input type="checkbox" data-prep-id="${esc(p.id)}" data-prep-index="${i}" ${(p.prepDone||[]).includes(line)?'checked':''}><span><small>${esc(p.meal)}・${esc(p.name)}</small><span>${esc(line)}</span></span></label>`).join('')}</aside>`;}
function planStatus(p,d=db){if(p.recordIds?.some(id=>d.records.some(r=>r.id===id)))return 'done';return p.status==='skipped'?'skipped':'pending';}
function planParts(p){if(p.batchId){const b=(db.batches||[]).find(x=>x.id===p.batchId);if(!b)return {cost:null,nutrition:{values:{},missing:{}},warning:'作り置きが見つかりません'};const n=b.nutrition||{values:{},missing:{}};return {cost:Number(b.cost)*p.servings,nutrition:{values:Object.fromEntries(Object.entries(n.values||{}).map(([k,v])=>[k,v*p.servings])),missing:n.missing||{}},warning:b.remaining<p.servings?'作り置き不足':''};}const e=estimate(p.ingredients),q=quote(p.ingredients);return {cost:e.missing.length?null:Math.round(e.total),nutrition:nmeal(p.ingredients),warning:q.error||q.need?.join('、')||''};}
function planRecord(next,p,actual){return withDB(next,()=>{if(planStatus(p,next)!=='pending')throw Error('この予定は処理済みです');if(actual.date>dateNow())throw Error('未来の食事はまだ記録できません');const a=planValidate(actual,true);let ids=[];if(a.batchId){const b=(next.batches||[]).find(x=>x.id===a.batchId);if(!b||b.remaining<a.servings)throw Error('作り置きが不足しています');for(let i=0;i<a.servings;i++){const id=uid();ids.push(id);next.records.push({id,date:a.date,meal:a.meal,name:a.name,fund:'normal',cost:Math.round(b.cost),ingredients:[],used:[],nutrition:structuredClone(b.nutrition||{values:{},missing:{}}),batchId:b.id,mode:'direct',created:Date.now()});}b.remaining-=a.servings;}else{const q=quote(a.ingredients);if(q.error||q.need.length)throw Error(q.error||'在庫不足：'+q.need.join('、'));const id=uid();ids.push(id);next.records.push({id,date:a.date,meal:a.meal,name:a.name,fund:'normal',cost:Math.round(q.total),ingredients:structuredClone(a.ingredients),used:consume(a.ingredients),nutrition:nmeal(a.ingredients),mode:'recipe',created:Date.now()});}p.recordIds=ids;p.actual=structuredClone(a);p.status='done';return ids;});}
function planShopping(list){let totals=new Map(),batches=new Map();for(const p of list.filter(p=>planStatus(p)==='pending')){if(p.batchId){batches.set(p.batchId,(batches.get(p.batchId)||0)+Number(p.servings));continue;}for(const i of p.ingredients){let k=foodKey(i);totals.set(k,{...i,qty:(totals.get(k)?.qty||0)+Number(i.qty)});}}let missing=[];for(const i of totals.values()){if(db.fixedItems.some(f=>foodKey(f)===foodKey(i)))continue;let remaining=stockLots(i.name,i.unit).reduce((n,s)=>n+Number(s.remaining),0),short=i.qty-remaining;if(short>1e-8)missing.push({...i,qty:Number(short.toFixed(6)),needed:i.qty,remaining});}for(const [id,num] of batches){let b=(db.batches||[]).find(x=>x.id===id),remaining=Number(b?.remaining||0);if(num>remaining)missing.push({name:b?.name||'作り置き（不明）',unit:'食',qty:num-remaining,needed:num,remaining,batch:true,batchId:id});}return missing;}
let shoppingItems=[];
const shoppingKey='mogumogu-shopping-v1';
let shoppingChecked=new Set();
try{
  shoppingChecked=new Set(JSON.parse(sessionStorage.getItem(shoppingKey)||'[]'));
}catch{}
function shoppingLine(item) {
  return `${item.batch?'作り置き：':''}${item.name}　不足 ${item.qty}${item.unit}（必要 ${item.needed}${item.unit}／在庫 ${item.remaining}${item.unit}）`;
}
function shoppingText() {
  return shoppingItems.map(({item,key})=>(shoppingChecked.has(key)?'✓ ':'')+shoppingLine(item)).join('\n');
}
function renderShopping(items,end) {
  shoppingItems=items.map(item=>({item,key:JSON.stringify([planDay,end,item.batchId||null,item.name,item.unit,item.qty,item.needed,item.remaining])}));
  $('#planCopyShopping').disabled=!items.length;
  $('#planShopping').innerHTML=shoppingItems.map(({item,key},index)=>`<div class="row shopping-item"><label><input type="checkbox" data-shopping-check="${index}" ${shoppingChecked.has(key)?'checked':''}> ${esc(shoppingLine(item))}</label>${item.batch?'':`<button type="button" data-shopping-buy="${index}">購入を登録</button>`}</div>`).join('')||'<p class="muted">選択期間の未実施献立に必要な在庫は足りています。</p>';
}
function initShopping() {
  const list=$('#planShopping');
  list.onchange=event=>{
    if(!event.target.matches('[data-shopping-check]'))return;
    const {key}=shoppingItems[Number(event.target.dataset.shoppingCheck)];
    if(event.target.checked)shoppingChecked.add(key);
    else shoppingChecked.delete(key);
    try{sessionStorage.setItem(shoppingKey,JSON.stringify([...shoppingChecked].slice(-250)));}catch{}
  };
  list.onclick=event=>{
    const button=event.target.closest('[data-shopping-buy]');
    if(!button)return;
    const {item}=shoppingItems[Number(button.dataset.shoppingBuy)];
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
    $('#stockDate').value=dateNow();
    stockKind();
    $('#stockForm').scrollIntoView({block:'start'});
    $('#stockQty').focus();
  };
}
let planDay="",planEdit=null,planEating=false,planView='day';
function planRow(item={}){let div=document.createElement('div');div.className='ingredient';div.innerHTML=`<select aria-label="食材"></select><input type="number" min="0.001" step="any" aria-label="使用量" placeholder="使用量" value="${esc(item.qty??'')}"><button type="button" aria-label="材料を削除">×</button>`;addIngredientSearch(div,item.name?foodKey(item):'');div.querySelector('button').onclick=()=>{div.remove();planPreview();};div.addEventListener('input',planPreview);div.addEventListener('change',planPreview);$('#planRows').append(div);}
function planRead(){let p={date:$('#planEditDate').value,meal:$('#planMeal').value,name:$('#planName').value,memo:$('#planMemo').value};if($('#planType').value==='batch'){p.batchId=$('#planBatch').value;p.servings=Number($('#planServings').value);}else p.ingredients=$$('#planRows .ingredient').map(el=>{let k=el.querySelector('select').value,idx=k.lastIndexOf('|');return {name:idx>=0?k.slice(0,idx):'',unit:idx>=0?k.slice(idx+1):'',qty:Number(el.querySelector('input[type=number]').value)};});return p;}
function planTypeUI(){const batch=$('#planType').value==='batch';$('#planBatchFields').hidden=!batch;$('#planIngredientFields').hidden=batch;planPreview();}
function planPreview(){showIngredientPrices('#planRows',planRead().ingredients||[]);try{let p=planValidate(planRead(),true),v=planParts(p);$('#planPreview').textContent=(v.cost===null?'食費不明':money(v.cost))+' ／ '+nsummary(v.nutrition)+(v.warning?' ／ ⚠ '+v.warning:'');}catch(e){$('#planPreview').textContent=e.message;}}
function planOpen(p=null,eating=false){planEdit=p?.id||null;planEating=eating;$('#planEditor').hidden=false;$('#planEditorTitle').textContent=eating?'実際に食べた内容を確認':p?'献立を編集':'献立を追加';$('#planSubmit').textContent=eating?'食べた・記録する':'予定を保存';$('#planEditDate').value=p?.date||planDay;$('#planMeal').value=p?.meal||'朝食';$('#planName').value=p?.name||'';$('#planMemo').value=p?.memo||'';$('#planType').value=p?.batchId?'batch':'ingredients';$('#planRecipe').value='';$('#planBatch').value=p?.batchId||'';$('#planServings').value=p?.servings||1;$('#planRows').replaceChildren();(p?.ingredients?.length?p.ingredients:[{}]).forEach(planRow);planTypeUI();$('#planEditor').scrollIntoView({block:'start',behavior:'smooth'});}
function planClose(){$('#planEditor').hidden=true;planEdit=null;planEating=false;}
function planRender(){if(!$('#planList')||!planDay)return;const rs=$('#planRecipe'),bs=$('#planBatch'),rv=rs.value,bv=bs.value;rs.innerHTML='<option value="">レシピから選択</option>'+db.recipes.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');rs.value=rv;bs.innerHTML='<option value="">作り置きを選択</option>'+(db.batches||[]).map(b=>`<option value="${esc(b.id)}">${esc(b.name)}（残 ${b.remaining}食）</option>`).join('');bs.value=bv;$('#planDay').value=planDay;$('#planRangeLabel').textContent=planView==='week'?planDay+' 〜 '+planShift(planDay,6):planDay;const all=plansOf(),end=planView==='week'?planShift(planDay,6):planDay;let dates=Array.from({length:planView==='week'?7:1},(_,i)=>planShift(planDay,i));$('#planList').innerHTML=dates.map(d=>{const ps=all.filter(p=>p.date===d),records=db.records.filter(r=>r.date===d),pending=ps.filter(p=>planStatus(p)==='pending'),parts=pending.map(planParts),actual=naggregate([...records.map(nrecord),...(db.supplementLogs||[]).filter(s=>s.date===d).map(s=>({values:s.values}))]),forecast=naggregate([...records.map(nrecord),...(db.supplementLogs||[]).filter(s=>s.date===d).map(s=>({values:s.values})),...parts.map(x=>x.nutrition)]),spent=records.filter(r=>r.fund!=='savings').reduce((n,r)=>n+Number(r.cost),0),cost=parts.reduce((n,x)=>n+(x.cost||0),0),unknown=parts.some(x=>x.cost===null);return `<div class="card"><h2>${esc(d)} ${d===dateNow()?'（今日）':''}</h2>${prepBlock(ps)}<p>実績 ${money(spent)} ／ 未実施予定 ${money(cost)}${unknown?'＋不明':''} ／ 合計見込 ${money(spent+cost)}${unknown?'＋不明':''}（予算 ${money(budgetForMonth(db,d.slice(0,7)))}）</p><details><summary>栄養の実績・予定・目標</summary><div class="plan-table-wrap"><table class="plan-table"><thead><tr><th>栄養素</th><th>実績</th><th>見込</th><th>目標</th></tr></thead><tbody>${NUTRIENTS.map(([k,l,u])=>`<tr><td>${l} (${u})</td><td>${planNval(actual,k)}</td><td>${planNval(forecast,k)}</td><td>${nfmt(ntarget(k))}</td></tr>`).join('')}</tbody></table></div><small>見込＝記録済み＋未実施の予定。※は一部不明。食塩は上限目安。</small></details>${PLAN_MEALS.map(m=>`<div class="plan-meal"><h3>${m}</h3>${ps.filter(p=>p.meal===m).map(p=>{let s=planStatus(p),v=planParts(p);return `<div class="plan-item"><b>${esc(p.name)}</b> <small>${s==='done'?'✓ 記録済み':s==='skipped'?'未実施（スキップ）':'予定'}</small><p class="muted">${p.batchId?'作り置き '+p.servings+'食':(s==='pending'?ingredientPriceList(p.ingredients):p.ingredients.map(i=>esc(i.name)+' '+i.qty+esc(i.unit)).join('・'))}</p>${s==='pending'?`<p>${v.cost===null?'金額不明':money(v.cost)} ／ ${esc(nsummary(v.nutrition))}</p>${v.warning?`<p class="hint">⚠ ${esc(v.warning)}</p>`:''}`:''}${s==='pending'&&prepLines(p.memo).length?`<p class="prep-note">事前準備：${esc(prepLines(p.memo).join(' ／ '))}</p>`:''}${p.memo?`<details><summary>作り方・メモ</summary><p style="white-space:pre-wrap">${esc(p.memo)}</p></details>`:''}<div class="row">${s==='pending'?`<button class="primary" data-plan-action="eat" data-id="${esc(p.id)}">食べた</button><button data-plan-action="edit" data-id="${esc(p.id)}">変更・移動</button><button data-plan-action="skip" data-id="${esc(p.id)}">食べなかった</button><button class="danger" data-plan-action="delete" data-id="${esc(p.id)}">削除</button>`:s==='skipped'?`<button data-plan-action="restore" data-id="${esc(p.id)}">予定に戻す</button><button class="danger" data-plan-action="delete" data-id="${esc(p.id)}">削除</button>`:`<button data-plan-action="undo" data-id="${esc(p.id)}">食事記録を取り消す</button>`}${planRecipeSources(p).length?`<button data-plan-action="save-recipe" data-id="${esc(p.id)}">レシピとして保存</button>`:''}</div></div>`;}).join('')||'<p class="muted">予定なし</p>'}</div>`).join('')}</div>`;}).join('');renderShopping(planShopping(all.filter(p=>p.date>=planDay&&p.date<=end)),end);}
/* Ver.9.1: copy a planned or recorded meal to the recipe library without changing stock. */
function planRecipeSources(p,d=db){
  const sources=[];
  const add=(key,label,source,record=null)=>{
    if(!source)return;
    const batchId=record?.batchId||source.batchId;
    const b=batchId?(d.batches||[]).find(x=>x.id===batchId):null;
    const ingredients=batchId?b?.ingredients:record?.ingredients||source.ingredients;
    if(!Array.isArray(ingredients)||!ingredients.length)return;
    // Batch recipes always represent one serving, not the number consumed.
    sources.push({key,label:label+(batchId?'（作り置き1食分）':''),name:record?.name||source.name||p.name,
      ingredients:structuredClone(ingredients),memo:source.memo??p.memo??''});
  };
  if(planStatus(p,d)==='done'){
    const records=d.records.filter(r=>p.recordIds?.includes(r.id));
    if(records.length===1||records.length>1&&records.every(r=>r.batchId&&r.batchId===records[0].batchId))
      add('actual','実際に食べた材料・分量',p.actual||p,records[0]);
  }
  add('planned','献立の予定材料・分量',p);
  return sources;
}
function planRecipeDraft(source,name,memo){
  name=String(name||'').trim();
  if(!name||name.length>200)throw Error('レシピ名を1〜200文字で入力してください');
  return {name,ingredients:planIngredients(source.ingredients),memo:String(memo||'').slice(0,10000)};
}
function sameRecipe(a,b){
  const quantities=r=>{const m=new Map();for(const i of r.ingredients||[]){const k=foodKey(i);m.set(k,(m.get(k)||0)+Number(i.qty));}return [...m.entries()].sort((x,y)=>x[0].localeCompare(y[0]));};
  return a.name.trim()===b.name.trim()&&String(a.memo||'')===String(b.memo||'')&&JSON.stringify(quantities(a))===JSON.stringify(quantities(b));
}
function saveRecipe(next,draft,targetId){
  if(targetId&&!next.recipes.some(r=>r.id===targetId))throw Error('更新先が見つかりません。開き直してください');
  if(next.recipes.some(r=>r.id!==targetId&&sameRecipe(r,draft)))throw Error('同じ内容のレシピは既に保存されています');
  if(next.recipes.some(r=>r.id!==targetId&&r.name.trim()===draft.name))throw Error('同じ名前のレシピがあります。更新先を選ぶか、別の名前を入力してください');
  const recipe={...next.recipes.find(r=>r.id===targetId),...structuredClone(draft),id:targetId||uid()};
  if(targetId)next.recipes=next.recipes.map(r=>r.id===targetId?recipe:r);else next.recipes.push(recipe);
  return recipe;
}
let planRecipeDialogId=null,planRecipeDialogSources=[];
function planRecipeDialogPreview(resetFields=false){
  const source=planRecipeDialogSources.find(x=>x.key===$('#planSaveSource').value);
  if(!source)return;
  if(resetFields){$('#planSaveName').value=source.name;$('#planSaveMemo').value=source.memo;$('#planSaveTarget').value='';}
  $('#planSaveIngredients').innerHTML=ingredientPriceList(source.ingredients);
  const q=estimate(source.ingredients);
  $('#planSaveEstimate').textContent=(q.missing.length?'一部の単価が不明：'+q.missing.join('、'):'現在の材料費：約'+money(q.total))+' ／ '+nsummary(nmeal(source.ingredients));
  $('#planSaveError').textContent='';
}
function planRecipeDialogOpen(p){
  const sources=planRecipeSources(p);
  if(!sources.length){alert('保存できる材料情報がありません。');return;}
  planRecipeDialogId=p.id;planRecipeDialogSources=sources;
  $('#planSaveSource').replaceChildren(...sources.map(s=>new Option(s.label,s.key)));
  $('#planSaveTarget').replaceChildren(new Option('新しいレシピとして保存',''),...db.recipes.map(r=>new Option('更新：'+r.name,r.id)));
  planRecipeDialogPreview(true);
  $('#planSaveDialog').showModal();
}
function initPlanRecipeDialog(){
  $('#planSaveSource').onchange=()=>planRecipeDialogPreview(true);
  $('#planSaveTarget').onchange=()=>{const r=db.recipes.find(r=>r.id===$('#planSaveTarget').value);if(r)$('#planSaveName').value=r.name;else{const s=planRecipeDialogSources.find(x=>x.key===$('#planSaveSource').value);if(s)$('#planSaveName').value=s.name;}$('#planSaveError').textContent='';};
  $('#planSaveCancel').onclick=()=>$('#planSaveDialog').close();
  $('#planSaveForm').onsubmit=e=>{e.preventDefault();try{
    const p=plansOf().find(x=>x.id===planRecipeDialogId),source=planRecipeDialogSources.find(x=>x.key===$('#planSaveSource').value);
    const current=p&&planRecipeSources(p).find(x=>x.key===source?.key);
    if(!source||!current||JSON.stringify(current)!==JSON.stringify(source))throw Error('献立が変更されています。画面を閉じて開き直してください');
    const draft=planRecipeDraft(source,$('#planSaveName').value,$('#planSaveMemo').value),target=$('#planSaveTarget').value;
    const existing=db.recipes.find(r=>r.id===target);
    if(target&&(!existing||!confirm('「'+existing.name+'」のレシピを更新しますか？（過去の食事記録・献立・在庫は変更しません）')))return;
    const next=structuredClone(db);saveRecipe(next,draft,target);
    if(commit(next)){$('#planSaveDialog').close();notice(target?'レシピを更新しました':'レシピとして保存しました');}
  }catch(err){$('#planSaveError').textContent=err.message;}};
}
function planNval(n,k){return n.values[k]==null?'—':nfmt(n.values[k])+(n.missing?.[k]?'※':'');}
function planUndo(next,p){let rs=next.records.filter(r=>p.recordIds?.includes(r.id));if(!rs.length)throw Error('食事記録がありません');for(const r of rs){restored(next,r);if(r.batchId){let b=(next.batches||[]).find(x=>x.id===r.batchId);if(b)b.remaining++;}}next.records=next.records.filter(r=>!p.recordIds.includes(r.id));p.recordIds=[];p.status='pending';delete p.actual;}
function initPlanner(){planDay=dateNow();if(!$('#plans'))return;initPlanRecipeDialog();initShopping();$('#homeTodayPlan').onclick=()=>{planDay=dateNow();planView='day';$('#planView').value='day';switchTab('plans');$('#plans').scrollIntoView({block:'start'})};$('#planDay').onchange=()=>{if(planDate($('#planDay').value)){planDay=$('#planDay').value;planRender();}};$('#planToday').onclick=()=>{planDay=dateNow();planRender();};$('#planPrev').onclick=()=>{planDay=planShift(planDay,planView==='week'?-7:-1);planRender();};$('#planNext').onclick=()=>{planDay=planShift(planDay,planView==='week'?7:1);planRender();};$('#planView').onchange=()=>{planView=$('#planView').value;planRender();};$('#planAdd').onclick=()=>planOpen();$('#planCancel').onclick=planClose;$('#planAddRow').onclick=()=>planRow();$('#planType').onchange=planTypeUI;$('#planRecipe').onchange=()=>{let r=db.recipes.find(r=>r.id===$('#planRecipe').value);if(!r)return;$('#planName').value=r.name;$('#planMemo').value=r.memo||'';$('#planType').value='ingredients';$('#planRows').replaceChildren();r.ingredients.forEach(planRow);planTypeUI();};$('#planBatch').onchange=()=>{let b=(db.batches||[]).find(x=>x.id===$('#planBatch').value);if(b)$('#planName').value=b.name;planPreview();};$('#planForm').addEventListener('input',planPreview);$('#planForm').onsubmit=e=>{e.preventDefault();try{let a=planValidate(planRead(),true),next=structuredClone(db);next.plans=plansOf(next);let p=next.plans.find(x=>x.id===planEdit);if(planEdit&&(!p||planStatus(p,next)!=='pending'))throw Error('予定が変更されています');if(planEating){if(!p)throw Error('予定がありません');planRecord(next,p,a);}else if(p)Object.assign(p,a,{batchId:a.batchId||null,servings:a.servings||null,prepDone:p.date===a.date?(p.prepDone||[]).filter(line=>prepLines(a.memo).includes(line)):[]});else next.plans.push({...a,id:uid(),status:'pending'});const wasEating=planEating;if(commit(next)){planDay=a.date;planClose();planRender();if(wasEating)animate('eat');notice('保存しました');}}catch(err){alert(err.message);}};$('#planList').onchange=e=>{const el=e.target;if(!el.matches('[data-prep-id]'))return;const next=structuredClone(db),p=plansOf(next).find(x=>x.id===el.dataset.prepId);if(!p||planStatus(p,next)!=='pending')return;const line=prepLines(p.memo)[Number(el.dataset.prepIndex)];if(!line)return;let done=new Set(p.prepDone||[]);if(el.checked)done.add(line);else done.delete(line);p.prepDone=[...done];if(!commit(next))planRender();};$('#planList').onclick=e=>{let b=e.target.closest('[data-plan-action]');if(!b)return;let p=plansOf().find(p=>p.id===b.dataset.id);if(!p)return;let action=b.dataset.planAction;if(action==='save-recipe'){planRecipeDialogOpen(p);return;}if(action==='edit'||action==='eat'){planOpen(p,action==='eat');return;}let next=structuredClone(db),q=plansOf(next).find(x=>x.id===p.id);try{if(action==='delete'){if(!confirm('献立予定を削除しますか？'))return;next.plans=next.plans.filter(x=>x.id!==p.id);}else if(action==='skip')q.status='skipped';else if(action==='restore')q.status='pending';else if(action==='undo'){if(!confirm('実際の食事記録を取り消し、在庫を戻しますか？'))return;planUndo(next,q);}commit(next);}catch(err){alert(err.message);}};$('#planCopyShopping').onclick=async()=>{try{await navigator.clipboard.writeText(shoppingText());notice('買い物リストをコピーしました');}catch{notice('コピーできない場合はリストの文字を選択してください');}};planRender();}
