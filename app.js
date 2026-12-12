'use strict';
const KEY='mogumogu-v1', $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const dateNow=()=>{let d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const money=n=>'¥'+Math.round(Number(n)||0).toLocaleString('ja-JP');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`;
const fresh=()=>({stocks:[],fixedItems:[],recipes:[],records:[],budget:300});
function valid(d){return d&&Array.isArray(d.stocks)&&Array.isArray(d.recipes)&&Array.isArray(d.records)&&isBudgetAmount(Number(d.budget))}
let db;try{db=JSON.parse(localStorage.getItem(KEY));if(!valid(db))db=fresh()}catch{db=fresh()}
db.fixedItems=Array.isArray(db.fixedItems)?db.fixedItems:[];
let editingRecipe=null, editingRecord=null, copiedMealName=null;
let mode='ingredient',calendarMonth=dateNow().slice(0,7),selectedDay=dateNow(),petTimer;
function notice(message){$('#notice').textContent=message;clearTimeout(notice.timer);notice.timer=setTimeout(()=>$('#notice').textContent='',4500)}
function save(){try{localStorage.setItem(KEY,JSON.stringify(db));queueMicrotask(()=>{window.mogumoguCloud?.schedule();window.mogumoguSync?.schedule();});return true}catch(e){alert('保存できませんでした。ブラウザの保存容量や設定を確認してください。');return false}}
function commit(next){let old=db;retainStockOpenings(old,next);db=next;if(!save()){db=old;return false}render();return true}
function catalog(){let m=new Map();for(const s of db.stocks){let k=s.name+'|'+s.unit;if(!m.has(k))m.set(k,{name:s.name,unit:s.unit,fixed:false})}for(const s of db.fixedItems){m.set(s.name+'|'+s.unit,{name:s.name,unit:s.unit,fixed:true})}return [...m.values()].sort((a,b)=>a.name.localeCompare(b.name,'ja'))}
function foodKey(x){return x.name+'|'+x.unit}
function stockLots(name,unit){return db.stocks.filter(s=>s.name===name&&s.unit===unit&&Number(s.remaining)>0).sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.created||0)-(b.created||0))}
// Allocate each ingredient row against the same FIFO stock pool as the total.
function ingredientPrices(items,allowEstimate=true){
 const pools=new Map(),short=new Map(),missing=[],lines=[];let total=0;
 for(const i of items){const qty=Number(i.qty),key=foodKey(i);if(!i.name||!i.unit||!Number.isFinite(qty)||qty<=0){lines.push({cost:null,reason:'入力待ち'});continue;}
  if(!pools.has(key)){const fixed=db.fixedItems.find(x=>foodKey(x)===key);const lots=db.stocks.filter(x=>foodKey(x)===key).sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.created||0)-(b.created||0));pools.set(key,{fixed,lots:lots.map(l=>({left:Math.max(0,Number(l.remaining)||0),rate:Number(l.price)/Number(l.qty)}))});}
  const {fixed,lots}=pools.get(key);let left=qty,cost=0,reason='';
  if(fixed){const rate=Number(fixed.price);if(Number.isFinite(rate)&&rate>=0){cost=rate*qty;left=0;}else reason='単価不明';}
  else {for(const l of lots){if(left<=1e-8)break;if(!Number.isFinite(l.rate)||l.rate<0)continue;const n=Math.min(left,l.left);cost+=n*l.rate;l.left-=n;left-=n;}
   if(left>1e-8){const rate=lots.at(-1)?.rate;if(allowEstimate&&Number.isFinite(rate)&&rate>=0){cost+=left*rate;reason='在庫不足・概算';}else reason=lots.length?'在庫不足':'単価不明';}}
  if(left>1e-8){const prev=short.get(key)||0;short.set(key,prev+left);if(!allowEstimate||reason==='単価不明'||(reason==='在庫不足'))missing.push(i.name);}
  total+=cost;lines.push({cost:reason==='単価不明'||reason==='在庫不足'?null:cost,reason});
 }
 return {total,lines,missing:[...new Set(missing)],need:[...short].map(([k,n])=>{const i=items.find(x=>foodKey(x)===k);return `${i.name}（あと${Number(n.toFixed(3))}${i.unit}必要）`;})};
}
function quote(items){if(items.some(i=>!i.name||!i.unit||!Number.isFinite(Number(i.qty))||Number(i.qty)<=0))return {error:'食材と使用量を正しく入力してください'};const q=ingredientPrices(items,false);return {total:q.total,need:q.need};}
function ingredientPriceText(line){return !line||line.cost===null?(line?.reason||'入力待ち'):'約'+Number(line.cost.toFixed(1)).toLocaleString('ja-JP')+'円'+(line.reason?'（'+line.reason+'）':'');}
function showIngredientPrices(selector,items,allowEstimate=true){const lines=ingredientPrices(items,allowEstimate).lines;$$(selector+' .ingredient').forEach((el,index)=>{let out=el.querySelector('.ingredient-price');if(!out){out=document.createElement('small');out.className='ingredient-price';el.append(out);}out.textContent='材料費：'+ingredientPriceText(lines[index]);});}
function ingredientPriceList(items){const lines=ingredientPrices(items).lines;return items.map((i,index)=>`${esc(i.name)} ${esc(i.qty)}${esc(i.unit)}：${esc(ingredientPriceText(lines[index]))}`).join('<br>');}
function consume(items,date){const used=[];const totals=new Map();for(const i of items){let k=foodKey(i);totals.set(k,(totals.get(k)||0)+Number(i.qty))}for(const [key,qty] of totals){const i=items.find(i=>foodKey(i)===key);if(db.fixedItems.some(f=>foodKey(f)===key))continue;let left=qty;for(const lot of stockLots(i.name,i.unit)){const n=Math.min(left,Number(lot.remaining));lot.remaining=Number((lot.remaining-n).toFixed(8));markStockOpened(lot,date);used.push({stockId:lot.id,qty:n});left-=n;if(left<1e-8)break}}return used}
function switchTab(tab){
  $$('.app-content > section').forEach(section=>section.classList.toggle('hidden',section.id!==tab));
  for(const button of $$('[data-tab]')){
    const active=button.dataset.tab===tab;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  const more=$('#navMoreToggle');
  more.classList.toggle('active',!!$('#navMore .active'));
  if(more.getAttribute('aria-expanded')==='true'){
    const moveFocus=$('#navMore').contains(document.activeElement)&&more.getClientRects().length;
    more.setAttribute('aria-expanded','false');
    if(moveFocus)more.focus();
  }
  render();
  window.scrollTo(0,0);
}
function initNavigation(){
  const more=$('#navMoreToggle');
  const close=()=>more.setAttribute('aria-expanded','false');
  more.onclick=()=>more.setAttribute('aria-expanded',String(more.getAttribute('aria-expanded')!=='true'));
  document.addEventListener('click',event=>{
    if(!event.target.closest('.tabs'))close();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&more.getAttribute('aria-expanded')==='true'){
      close();
      more.focus();
    }
  });
  for(const button of $$('[data-tab], [data-goto]')){
    button.onclick=()=>switchTab(button.dataset.tab||button.dataset.goto);
  }
}
function taxAmount(price,rate){return Math.round(Number(price)*Number(rate))}
function taxPreview(){let v=$('#stockPrice').value;$('#taxPreview').textContent=v===''?'—':($('#stockKind').value==='fixed'?Number((Number(v)*Number($('#stockTax').value)).toFixed(4))+'円 / 単位':money(taxAmount(v,$('#stockTax').value)))}
function stockKind(){const fixed=$('#stockKind').value==='fixed';$('#stockQtyBox').classList.toggle('hidden',fixed);$('#stockDateBox').classList.toggle('hidden',fixed);$('#stockStorageBox').classList.toggle('hidden',fixed);$('#stockQty').required=!fixed;$('#stockDate').required=!fixed;$('#stockPriceLabel').textContent=fixed?'1単位あたりの金額（円）':'購入金額（円）';taxPreview()}
function renderStocks(){categorizedStocks()}
function ingredientOptions(select, selected, query) {
  select.innerHTML=groupedOptions(selected,false,true);
  const choices=Array.from(select.options).slice(1);
  const matching=query.trim().toLowerCase();
  for(const option of choices){
    if(option.value!==selected&&!option.value.slice(0,option.value.lastIndexOf('|')).toLowerCase().includes(matching))option.remove();
  }
  for(const group of select.querySelectorAll('optgroup')){
    if(!group.children.length)group.remove();
  }
  if(selected&&!choices.some(option=>option.value===selected)){
    select.add(new Option(selected.replace('|','（')+'） ※',selected));
  }
  if(!matching){
    const available=new Map(choices.map(option=>[option.value,option]));
    const recent=document.createElement('optgroup');
    recent.label='最近使った食材';
    const seen=new Set();
    const records=[...db.records].sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0));
    for(const record of records){
      for(const item of record.ingredients||[]){
        const key=foodKey(item);
        if(available.has(key)&&!seen.has(key)&&seen.size<5){
          recent.append(available.get(key));
          seen.add(key);
        }
      }
      if(seen.size===5)break;
    }
    if(recent.children.length)select.insertBefore(recent,select.children[1]||null);
  }
  select.value=selected;
}
function addIngredientSearch(row, selected) {
  const search=document.createElement('input');
  search.type='search';
  search.className='ingredient-search';
  search.placeholder='食材名で絞り込む';
  search.setAttribute('aria-label','食材名で絞り込む');
  const select=row.querySelector('select');
  search.onkeydown=event=>{
    if(event.key==='Enter'){event.preventDefault();select.focus();}
  };
  row.prepend(search);
  search.oninput=event=>{
    event.stopPropagation();
    ingredientOptions(select,select.value,search.value);
  };
  ingredientOptions(select,selected,'');
}

function addRow(target,selected='',qty=''){let el=document.createElement('div');el.className='ingredient';el.innerHTML=`<select class="ingName" aria-label="食材" required></select><input class="ingQty" type="number" min="0.001" step="any" placeholder="使用量" aria-label="使用量" value="${esc(qty)}" required><button type="button" aria-label="この食材を削除">×</button>`;el.querySelector('button').onclick=()=>{el.remove();preview()};el.querySelectorAll('select,input').forEach(x=>{x.addEventListener('input',preview);x.addEventListener('change',preview)});addIngredientSearch(el,selected);$(target).append(el);preview()}
function refreshRows(){for(const select of $$('.ingredient select')){
  ingredientOptions(select,select.value,select.closest('.ingredient').querySelector('.ingredient-search').value);
}}
function rows(selector){return $$(selector+' .ingredient').map(el=>{let key=el.querySelector('select').value;let pos=key.lastIndexOf('|');return {name:pos>=0?key.slice(0,pos):'',unit:pos>=0?key.slice(pos+1):'',qty:Number(el.querySelector('input[type=number]').value)}})}
function checkRows(items){if(!items.length||items.some(i=>!i.name||!i.unit||!(i.qty>0)))return false;return true}
function renderRecipes(){const query=$('#recipeSearch').value.trim().toLowerCase();const html=db.recipes.filter(r=>[r.name,...r.ingredients.map(i=>i.name)].some(name=>name.toLowerCase().includes(query))).map(r=>{let q=estimate(r.ingredients);return `<div class="item"><div class="info"><b>${esc(r.name)}</b><small>${ingredientPriceList(r.ingredients)}</small><small>${q.missing.length?'単価不明：'+esc(q.missing.join('、')):'現在の材料費：約'+money(q.total)}</small><small class="recipe-nutrition">${esc(ncompact(r.ingredients))}</small>${r.memo?`<small class="recipe-memo">${esc(r.memo)}</small>`:""}</div><div class="row"><button data-edit-recipe="${esc(r.id)}">編集</button><button data-use-recipe="${esc(r.id)}">食事に記録</button><button class="danger" data-delete-recipe="${esc(r.id)}">削除</button></div></div>`}).join('');$('#recipeList').innerHTML=html||'<div class="empty">'+(query?'該当するレシピがありません':'まだレシピはありません')+'</div>'}
function renderRecipeSelect(){const prev=$('#recordRecipe').value;$('#recordRecipe').innerHTML='<option value="">レシピを選択</option>'+db.recipes.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');if(db.recipes.some(r=>r.id===prev))$('#recordRecipe').value=prev}
function setMode(m){if(editingRecord&&db.records.find(r=>r.id===editingRecord)?.batchId&&m!=='direct'){alert('作り置きの記録は直接入力のまま編集してください');return}mode=m;$$('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===m));for(const name of ['ingredient','recipe','direct']){$('#'+name+'Fields').classList.toggle('hidden',name!==m);$$('#'+name+'Fields input,#'+name+'Fields select').forEach(x=>x.disabled=name!==m)}if(m==='ingredient'&&!$('#quickRows').children.length)addRow('#quickRows');preview()}
function restored(next,r){for(const u of r?.used||[]){const lot=next.stocks.find(s=>s.id===u.stockId);if(lot)restoreStockUse(lot,u.qty)}return next}
function withDB(next,fn){const old=db;db=next;try{return fn()}finally{db=old}}
function estimate(items){const q=ingredientPrices(items,true);return {total:q.total,missing:q.missing};}
function preview(){npreview();showIngredientPrices('#ingredientRows',rows('#ingredientRows'));const previous=db.records.find(r=>r.id===editingRecord);withDB(restored(structuredClone(db),previous),()=>{for(const selector of ['#quickRows','#mealRecipeRows'])showIngredientPrices(selector,rows(selector));});const ri=rows('#ingredientRows').filter(i=>i.name&&i.qty>0);const est=estimate(ri);$('#recipeCost').textContent=ri.length?'材料費の目安：'+money(est.total)+(est.missing.length?'（単価不明：'+est.missing.join('、')+'）':'')+' ／ 1日予算 '+money(budgetForMonth(db,dateNow().slice(0,7))):'材料と分量を入力すると金額が表示されます';let items=mode==='recipe'?rows('#mealRecipeRows'):rows('#quickRows');const out=mode==='recipe'?$('#recipePreview'):$('#quickPreview');if(!checkRows(items)){out.textContent='食材と使用量を入力してね';return}let old=db.records.find(r=>r.id===editingRecord);let q=withDB(restored(structuredClone(db),old),()=>quote(items));out.textContent=q.error||(q.need.length?'⚠ 在庫不足：'+q.need.join('、'):'税込の食費：約'+money(q.total)+(old&&JSON.stringify(items)===JSON.stringify(old.ingredients)?'（分量が同じ場合は記録済み '+money(old.cost)+' を維持）':''));}
function loadRows(target,items){$(target).innerHTML='';for(const i of items)addRow(target,foodKey(i),i.qty);if(!items.length&&target!=='#mealRecipeRows')addRow(target)}
function loadMealRecipe(){let r=db.recipes.find(r=>r.id===$('#recordRecipe').value);loadRows('#mealRecipeRows',r?.ingredients||[]);preview()}
function resetRecipe(){editingRecipe=null;$('#recipeName').value='';$('#recipeMemo').value='';$('#recipeHeading').textContent='レシピを保存';$('#recipeSave').textContent='レシピを保存';$('#recipeEditor').hidden=true;loadRows('#ingredientRows',[])}
function resetRecord(){editingRecord=null;copiedMealName=null;nset('directN');if($('#nRememberDirect'))$('#nRememberDirect').checked=false;if($('#nDirectPreset'))$('#nDirectPreset').value='';$('#fundSource').value='normal';fundHint();$('#recordHeading').textContent='食事を記録';$('#recordSave').textContent='この食事を記録する 🐾';$('#recordCancel').classList.add('hidden');$('#recordDate').value=dateNow();$('#directName').value='';$('#directPrice').value='';$('#recordRecipe').value='';$('#mealRecipeRows').innerHTML='';loadRows('#quickRows',[]);setMode('ingredient')}
function editRecord(id){const r=db.records.find(x=>x.id===id);if(!r)return;resetRecord();editingRecord=id;switchTab('records');$('#recordHeading').textContent='食事記録を編集';$('#recordSave').textContent='変更を保存';$('#recordCancel').classList.remove('hidden');$('#recordDate').value=r.date;$('#meal').value=r.meal;$('#fundSource').value=r.fund==='savings'?'savings':'normal';fundHint();if(r.mode==='direct'){setMode('direct');$('#directName').value=r.name;$('#directPrice').value=r.cost;nset('directN',r.nutrition?.values||{});$('#directNutrition').open=true}else{setMode('ingredient');loadRows('#quickRows',r.ingredients||[])}$('#recordForm').scrollIntoView({block:'start'});preview()}
function copyRecord(id) {
  const record=db.records.find(item=>item.id===id);
  if(!record||record.batchId)return;
  resetRecord();
  switchTab('records');
  $('#meal').value=record.meal;
  if(record.mode==='direct'){
    setMode('direct');
    $('#directName').value=record.name;
    $('#directPrice').value=record.cost;
    nset('directN',record.nutrition?.values||{});
    $('#directNutrition').open=true;
  }else{
    copiedMealName=record.mode==='recipe'?record.name:null;
    loadRows('#quickRows',record.ingredients||[]);
  }
  $('#recordForm').scrollIntoView({block:'start'});
  notice('食事の内容をコピーしました');
}
function renderRecords(){const month=$('#filterMonth').value;let list=[...db.records].filter(r=>!month||r.date.startsWith(month)).sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0));$('#recordList').innerHTML=list.map(r=>`<div class="item"><div class="info"><b>${esc(r.name)} — ${money(r.cost)}</b><small>${esc(r.date)}・${esc(r.meal)}・${r.fund==='savings'?'節約貯金・':''}${r.mode==='direct'?'直接入力':r.mode==='ingredient'?'食材から':'レシピから'}</small></div><div class="row"><button data-edit-record="${esc(r.id)}">編集</button>${!r.batchId&&(r.mode==='direct'||r.ingredients?.length)?`<button data-copy-record="${esc(r.id)}">内容をコピー</button>`:''}<button class="danger" data-delete-record="${esc(r.id)}">取り消す</button></div></div>`).join('')||'<div class="empty">この月の食事記録はありません</div>'}
function renderCalendar(){const [y,m]=calendarMonth.split('-').map(Number),start=new Date(y,m-1,1).getDay(),end=new Date(y,m,0).getDate();$('#calTitle').textContent=`${y}年${m}月`;let html=['日','月','火','水','木','金','土'].map(d=>`<div class="calhead">${d}</div>`).join('')+'<div class="calday blank"></div>'.repeat(start);for(let d=1;d<=end;d++){let day=calendarMonth+'-'+String(d).padStart(2,'0');let rs=db.records.filter(r=>r.date===day);let sum=rs.reduce((n,r)=>n+Number(r.cost),0);html+=`<button type="button" data-cal="${day}" aria-label="${day}${rs.length?' '+money(sum):' 記録なし'}" aria-pressed="${day===selectedDay}" class="calday ${day===dateNow()?'today':''} ${day===selectedDay?'selected':''}">${d}${rs.length?`<strong>${money(sum)}</strong>`:''}</button>`}$('#calendar').innerHTML=html;let selected=db.records.filter(r=>r.date===selectedDay);$('#calDetail').innerHTML=`<b>${esc(selectedDay)}</b>：${selected.length?selected.map(r=>`${r.fund==='savings'?'【贅沢】':''}${esc(r.meal)} ${esc(r.name)} ${money(r.cost)}`).join(' ／ '):'記録なし'}`}
function renderBudgetSettings(){
  const month=dateNow().slice(0,7);
  $('#dailyBudget').value=budgetForMonth(db,month);
  $('#budgetMigration').hidden=!!db.budgetHistory;
  $('#previousBudgetMonth').max=month;
  $('#currentBudgetMonth').max=month;
  const history=db.budgetHistory;
  const entries=isBudgetHistory(history)?Object.entries(history.changes).sort(([a],[b])=>b.localeCompare(a)):[];
  const rows=entries.map(([month,amount])=>`<div class="row"><time datetime="${month}">${month.replace('-','年')}月から</time><strong>${money(amount)}／日</strong></div>`);
  if(entries.length)rows.push(`<div class="row"><span>最初の変更より前</span><strong>${money(history.base)}／日</strong></div>`);
  $('#budgetHistoryList').innerHTML=rows.join('')||'<p class="muted">予算変更履歴はまだありません。</p>';
}
function renderMonthlyStats(){const data=monthlyStats(db,dateNow());$('#monthlyStats').innerHTML=data.map(r=>`<div class="monthly-row"><b>${r.month.slice(0,4)}年${Number(r.month.slice(5))}月 ${r.current?'（今日まで）':''}</b><div class="monthly-values"><div><small>食費合計</small><strong>${money(r.cost)}</strong></div><div><small>${r.balance<0?'予算超過':'節約額'}</small><strong class="${r.balance<0?'monthly-over':'monthly-good'}">${r.balance<0?'−':'+'}${money(Math.abs(r.balance))}</strong></div><div><small>1日平均</small><strong>${money(r.average)}</strong></div></div></div>`).join('')}
function renderHomeAmount(selector,amount) {
  const value=money(Math.abs(amount)).slice(1);
  $(selector).innerHTML=`${amount<0?'−':''}<span class="home-currency">¥</span>${value}`;
}
function renderHome(){let normal=db.records.filter(r=>r.fund!=="savings");let day=dateNow(),month=day.slice(0,7),todayRecords=normal.filter(r=>r.date===day),monthRecords=normal.filter(r=>r.date.startsWith(month)),todayCost=todayRecords.reduce((n,r)=>n+Number(r.cost),0),monthCost=monthRecords.reduce((n,r)=>n+Number(r.cost),0),budget=budgetForMonth(db,month),days=budgetMonthDays(month),elapsed=Number(day.slice(8)),toDate=normal.filter(r=>r.date>=month+'-01'&&r.date<=day).reduce((n,r)=>n+Number(r.cost),0),balance=budget*elapsed-toDate;const past=pastSavings(db,month);
  const spent=savingsSpent(db.records),remaining=past.total-spent;
  const date=new Date(day+'T12:00:00');
  $('#homeDate').textContent=new Intl.DateTimeFormat('ja-JP',{month:'long',day:'numeric',weekday:'short'}).format(date);
  renderHomeAmount('#pastSavings',remaining);
  $('#pastSavingsNote').textContent=`先月までの節約額 ${money(past.total)} ／ 贅沢に使用 ${money(spent)}`;
  renderLuxury();

  renderHomeAmount('#todayTotal',todayCost);
  const todayBalance=$('#todayRemaining');
  todayBalance.textContent=todayCost<=budget?'残り '+money(budget-todayCost):money(todayCost-budget)+' 超過';
  todayBalance.classList.toggle('over',todayCost>budget);
  $('#budgetText').textContent='1日の予算 '+money(budget);
  const dailyPercent=Math.max(0,Math.round(todayCost/budget*100));
  const gauge=$('#todayBudgetMeter');
  gauge.style.setProperty('--budget-progress',Math.min(100,dailyPercent)+'%');
  gauge.classList.toggle('over',todayCost>budget);
  gauge.removeAttribute('aria-hidden');
  gauge.setAttribute('role','img');
  gauge.setAttribute('aria-label',`今日の予算の${dailyPercent}%を使用`);
  $('#todayBudgetPercent').textContent=dailyPercent>999?'999%超':dailyPercent+'%';

  renderHomeAmount('#monthTotal',monthCost);
  $('#monthCount').textContent=monthRecords.length+'件';
  $('#monthBudget').textContent=money(budget*days);
  $('#monthBalance').textContent=(balance>=0?'+':'−')+money(Math.abs(balance));
  $('#monthBalance').classList.toggle('over',balance<0);
  $('#monthBalanceNote').textContent=balance>=0?'今日までの節約額':'今日までの予算超過';
  $('#monthBar').style.width=Math.min(monthCost/(budget*days)*100,100)+'%';
  $('#monthBar').classList.toggle('over',monthCost>budget*days);
  const monthLabel=`今月の食費 ${money(monthCost)} ／ 月予算 ${money(budget*days)}`;
  $('#monthBudgetMeter').setAttribute('aria-label',monthLabel);
  $('#monthSummary').textContent='今日までの予算 '+money(budget*elapsed);
  $('#recent').innerHTML=[...db.records].sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0)).slice(0,5).map(r=>`<div class="item"><div class="info"><b>${esc(r.name)}</b><small>${esc(r.date)}・${esc(r.meal)}${r.fund==='savings'?'・節約貯金':''}</small></div><b>${money(r.cost)}</b></div>`).join('')||'<div class="empty">まだ食事の記録がありません</div>';
  renderWeekChart();
  renderCalendar();
}
function renderWeekChart(){
  const today=dateNow();
  const start=planShift(today,-6);
  const totals=new Map();
  for(const record of db.records){
    if(record.date>=start&&record.date<=today)totals.set(record.date,(totals.get(record.date)||0)+Number(record.cost));
  }
  const scale=Math.max(1,...totals.values());
  if(!weekDay||weekDay<start||weekDay>today)weekDay=today;
  const label=date=>new Intl.DateTimeFormat('ja-JP',{month:'numeric',day:'numeric',weekday:'short',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'));
  $('#weekChart').innerHTML=Array.from({length:7},(_,index)=>{
    const date=planShift(start,index);
    const value=totals.get(date)||0;
    const caption=label(date);
    return `<button type="button" class="week-day" data-week-day="${date}" aria-pressed="${date===weekDay}" aria-label="${caption} ${money(value)}"><span class="week-track" aria-hidden="true"><span style="--bar-height:${Math.max(0,value/scale)*100}%"></span></span><span class="week-label" aria-hidden="true">${Number(date.slice(5,7))+'/'+Number(date.slice(8))}</span></button>`;
  }).join('');
  $('#weekDetail').textContent=`${label(weekDay)}の支出 ${money(totals.get(weekDay)||0)}`;
}
let weekDay='';

function renderLuxury(){const list=db.records.filter(r=>r.fund==='savings').sort((a,b)=>b.date.localeCompare(a.date));$('#luxuryHistory').innerHTML=list.length?'<small>贅沢の履歴</small>'+list.map(r=>`<div class="item"><div class="info"><b>${esc(r.name)} ${money(r.cost)}</b><small>${esc(r.date)}</small></div><button data-lux-edit="${esc(r.id)}">編集</button><button class="danger" data-lux-delete="${esc(r.id)}">取り消す</button></div>`).join(''):'';fundHint()}
function fundHint(){const old=db.records.find(r=>r.id===editingRecord);const balance=availableSavings(db,dateNow().slice(0,7))+(old?.fund==='savings'?Number(old.cost):0);$('#fundHint').textContent=$('#fundSource').value==='savings'?'使える節約貯金：'+money(Math.max(0,balance))+'（普段の予算には加算しません）':''}
function render(){renderStocks();renderRecipes();renderRecipeSelect();refreshRows();renderRecords();renderHome();renderHomePlans();renderShoppingPlans();renderStockReminders();renderMonthlyStats();preview();renderBudgetSettings();nrender();if(typeof planRender==='function')planRender()}
const petMotions={idle:[1,6,240],blink:[4,6,120],eat:['eat',6,260],run:[6,8,95],scratch:[0,6,170],rub:[0,6,220],happy:[10,5,150],ball:['ball',6,400],curious:[8,8,220],butterfly:[11,8,240]};
let petFrameTimer,petCurrent='idle'; const petImages={};
const petChoices=['blink','run','scratch','rub','happy','ball','butterfly','curious'];
for(const [sheet,count] of Object.values(petMotions)){for(let i=0;i<count;i++){const url=`assets/motions/${sheet}-${i}.png?v=5.2`;const img=new Image();img.src=url;petImages[url]=img;}}
function animate(type='happy'){
 if(petCurrent==='eat'&&type!=='eat'&&type!=='idle')return;
 const el=$('#pet'),img=el.querySelector('img'),stage=el.parentElement;
 clearTimeout(petTimer);clearInterval(petFrameTimer);petCurrent=type;
 el.className='pet sprite '+type;stage.dataset.motion=type;
 const [sheet,count,delay]=petMotions[type]||petMotions.idle;
 const sequence=type==='rub'?[0,1,2,3,2,3,2,1,0]:type==='eat'?[0,1,2,3,2,3,2,3,4,5,5]:type==='ball'?[0,1,2,3,4,3,2,5,5]:Array.from({length:count},(_,i)=>i);
 let frame=0;const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 function draw(){const url=`assets/motions/${sheet}-${sequence[frame]}.png?v=5.2`;if(petImages[url]?.complete&&petImages[url].naturalWidth)img.src=url;frame=(frame+1)%sequence.length;}
 draw();if(!reduced)petFrameTimer=setInterval(draw,delay);
 const duration={eat:2860,run:4400,walk:3200,ball:3600,curious:1760,butterfly:3840,rub:2600,scratch:1800,happy:1800,blink:850};
 if(type!=='idle')petTimer=setTimeout(()=>animate('idle'),duration[type]||1800);
}
window.addEventListener('load',()=>animate('idle'),{once:true});
function recordMeal(){let date=$('#recordDate').value,meal=$('#meal').value,name,cost,items=[],used=[];const old=db.records.find(r=>r.id===editingRecord);if(editingRecord&&!old){alert('元の記録がありません');return}if(!date)return;let next=restored(structuredClone(db),old);if(mode==='direct'){name=$('#directName').value.trim();cost=Number($('#directPrice').value);if(!name||$('#directPrice').value===''||!Number.isFinite(cost)||cost<0){alert('食事名と金額を入力してください');return}}else{items=rows(mode==='recipe'?'#mealRecipeRows':'#quickRows');let r=db.recipes.find(r=>r.id===$('#recordRecipe').value);name=mode==='recipe'?r?.name:(old?.mode==='recipe'?old.name:(copiedMealName||items.map(i=>i.name).join('・')));if(!name||!checkRows(items)){alert('食材と使用量を入力してください');return}const same=old&&JSON.stringify(items)===JSON.stringify(old.ingredients);if(same){cost=old.cost;used=old.used||[];next=structuredClone(db)}else{const q=withDB(next,()=>quote(items));if(q.error||q.need.length){alert(q.error||'在庫が足りません：'+q.need.join('、'));return}cost=q.total;used=withDB(next,()=>consume(items,date))}}const fund=$('#fundSource').value;const sameIngredients=old&&JSON.stringify(items)===JSON.stringify(old.ingredients);const nutrition=mode==='direct'?{values:nread('directN'),missing:old?.batchId?(old.nutrition?.missing||{}):{}}:sameIngredients&&old.nutrition?old.nutrition:nmeal(items);if(mode==='direct'&&$('#nRememberDirect').checked){next.directNutritionPresets={...(next.directNutritionPresets||{}),[name]:{cost,values:nutrition.values}}}const rec={id:old?.id||uid(),date,meal,name,fund,cost:Math.round(cost),ingredients:items,used,nutrition,...(old?.batchId?{batchId:old.batchId}:{}),mode:mode==='ingredient'&&old?.mode==='recipe'?'recipe':mode,created:old?.created||Date.now()};next.records=next.records.filter(r=>r.id!==rec.id);next.records.push(rec);if(fund==='savings'&&(date>dateNow()||availableSavings(next,dateNow().slice(0,7))<0)){alert('節約貯金の残高を超えています。または未来の日付です。');return}if(!commit(next))return;resetRecord();switchTab('home');if(!old){$('#dogMessage').textContent='もぐもぐ！ ごちそうさま 🐾';animate('eat')}notice(old?'食事記録を更新しました':'食事を記録しました！')}
function deleteRecord(id){let r=db.records.find(r=>r.id===id);if(!r||!confirm(`${r.name} の記録を取り消しますか？`))return;let next=restored(structuredClone(db),r);let rec=next.records.find(x=>x.id===id);if(rec.batchId){let b=(next.batches||[]).find(x=>x.id===rec.batchId);if(b)b.remaining++}next.records=next.records.filter(r=>r.id!==id);commit(next);notice('記録を取り消しました')}
function importLegacy(d){if(!valid(d))throw Error('データ形式が違います');d.fixedItems=Array.isArray(d.fixedItems)?d.fixedItems:[];return d}
const restoreBackupKey='mogumogu-before-restore-v1';
function downloadBackup(data,filename){
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  link.href=url;
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function restoreSyncMessage(){
  if(window.mogumoguSync?.active()){
    return '完全同期が有効です。クラウドと競合しない場合、復元した内容がクラウドへ同期されます。';
  }
  return '完全同期は停止中です。相談用の自動共有が有効な場合は、復元後の相談用データが送信されます。';
}
function initRestore(){
  const dialog=$('#restoreDialog');
  const download=$('#downloadBeforeRestore');
  download.hidden=!localStorage.getItem(restoreBackupKey);
  download.onclick=()=>{
    const backup=localStorage.getItem(restoreBackupKey);
    if(backup)downloadBackup(backup,`mogumogu-before-restore-${dateNow()}.json`);
  };
  let pending=null;
  $('#importFile').onchange=async event=>{
    const input=event.target;
    const file=input.files?.[0];
    if(!file)return;
    try{
      const next=importLegacy(JSON.parse(await file.text()));
      restoreBudgetHistory(next,db,dateNow().slice(0,7));
      if(!validPantryState(next)||!validShoppingState(next))throw Error('在庫・買い物予定の形式が違います');
      if(!preservesPantryState(next,db))throw Error('買い物予定や保存・廃棄情報が欠けるため、このバックアップは現在のデータに復元できません');
      for(const list of [next.records,next.recipes,next.stocks,next.fixedItems,next.plans||[]]){
        if(!Array.isArray(list)||list.some(item=>!item||typeof item!=='object'))throw Error('データ形式が違います');
      }
      if(next.records.some(item=>!planDate(item.date))
        ||next.recipes.some(item=>typeof item.name!=='string'||!Array.isArray(item.ingredients))
        ||next.plans?.some(item=>!planDate(item.date)||(!item.batchId&&!Array.isArray(item.ingredients)))){
        throw Error('食事記録・レシピ・献立の形式を確認してください');
      }
      const latest=next.records.map(item=>item.date).filter(planDate).sort().at(-1);
      const syncMessage=restoreSyncMessage();
      pending={next,raw:localStorage.getItem(KEY),state:JSON.stringify(db),syncMessage};
      $('#restoreSummary').textContent=`食事記録 ${next.records.length}件（最終記録日 ${latest||'なし'}）、献立 ${(next.plans||[]).length}件、レシピ ${next.recipes.length}件、在庫 ${next.stocks.length}件${next.budgetHistory?`、予算変更履歴 ${Object.keys(next.budgetHistory.changes).length}件`:''}`;
      $('#restoreSync').textContent=syncMessage;
      dialog.returnValue='cancel';
      dialog.showModal();
    }catch(error){alert('バックアップを読み込めませんでした：'+error.message);}
    finally{input.value='';}
  };
  dialog.onclose=()=>{
    const restore=pending;
    pending=null;
    if(dialog.returnValue!=='restore'||!restore)return;
    if(localStorage.getItem(KEY)!==restore.raw||JSON.stringify(db)!==restore.state||restoreSyncMessage()!==restore.syncMessage){
      alert('端末データか同期設定が変わりました。ファイルを選び直してください。');
      return;
    }
    try{localStorage.setItem(restoreBackupKey,restore.state);}
    catch{alert('復元前のデータを退避できませんでした。容量を確認してください。');return;}
    download.hidden=false;
    if(!commit(restore.next))return;
    resetRecipe();
    resetRecord();
    planClose();
    refreshRows();
    $('#freezerStatus').value=db.sharePrefs?.freezer||'不明';
    $('#shareNotes').value=db.sharePrefs?.notes||'';
    nset('goalN',Object.fromEntries(NUTRIENTS.map(([k])=>[k,ntarget(k)])));
    nsearch();
    notice('復元しました');
  };
}
function init(){$('#fundSource').onchange=fundHint;$('#luxuryStart').onclick=()=>{resetRecord();switchTab('records');setMode('direct');$('#fundSource').value='savings';fundHint()};$('#luxuryHistory').onclick=e=>{const b=e.target.closest('button');if(b?.dataset.luxEdit)editRecord(b.dataset.luxEdit);else if(b?.dataset.luxDelete)deleteRecord(b.dataset.luxDelete)};initNavigation();$('#stockDate').value=dateNow();$('#recordDate').value=dateNow();$('#filterMonth').value=dateNow().slice(0,7);$('#stockKind').onchange=stockKind;$('#stockTax').onchange=taxPreview;$('#stockPrice').oninput=taxPreview;$('#stockForm').onsubmit=e=>{e.preventDefault();let name=$('#stockName').value.trim(),fixed=$('#stockKind').value==='fixed',unit=$('#stockUnit').value,qty=Number($('#stockQty').value),price=Number($('#stockPrice').value),date=$('#stockDate').value;if(!name||!unit||$('#stockPrice').value===''||!Number.isFinite(price)||price<0||(!fixed&&(!(qty>0)||!date))){alert('入力内容を確認してください');return}let existing=catalog().filter(f=>f.name===name);if(existing.some(f=>f.unit!==unit||f.fixed!==fixed)){alert('同じ食材名は単位と管理方法を統一してください');return}const next=structuredClone(db),taxed=fixed?price*Number($('#stockTax').value):taxAmount(price,$('#stockTax').value);if(fixed){let item=next.fixedItems.find(f=>f.name===name&&f.unit===unit);if(item){if(!confirm(`${name} の単価を ${money(taxed)} に更新しますか？`))return;item.price=taxed}else next.fixedItems.push({id:uid(),name,unit,price:taxed})}else next.stocks.push({id:uid(),name,unit,qty,remaining:qty,price:taxed,date,created:Date.now(),storageMethod:$('#stockStorage').value||stockStorageDefault(name)});nsaveProfile(next,name,unit);nrecalculate(next,nkey({name,unit}));if(commit(next)){e.target.reset();$('#stockName').dispatchEvent(new Event('input'));nset('stockN');$('#stockNBasis').value=100;$('#stockNSource').value='';$('#stockDate').value=dateNow();stockKind();taxPreview();notice(`${name} を登録しました`)}};
$('#addRecipeRow').onclick=()=>addRow('#ingredientRows');$('#addQuickRow').onclick=()=>addRow('#quickRows');$('#recipeForm').onsubmit=e=>{e.preventDefault();let name=$('#recipeName').value.trim(),items=rows('#ingredientRows');if(!name||!checkRows(items)){alert('レシピ名・食材・使用量を入力してください');return}let next=structuredClone(db);try{saveRecipe(next,{name,ingredients:items,memo:$("#recipeMemo").value},editingRecipe)}catch(e){alert(e.message);return}if(commit(next)){resetRecipe();notice("レシピを保存しました")}};
$$('[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));$('#recordRecipe').onchange=loadMealRecipe;$('#recipeCancel').onclick=resetRecipe;$('#recipeSearch').oninput=renderRecipes;$('#recipeNew').onclick=()=>{resetRecipe();$('#recipeEditor').hidden=false;$('#recipeName').focus()};$('#recordCancel').onclick=resetRecord;$('#recordForm').onsubmit=e=>{e.preventDefault();recordMeal()};$('#filterMonth').onchange=renderRecords;
$('#weekChart').onclick=event=>{
  const button=event.target.closest('[data-week-day]');
  if(!button)return;
  weekDay=selectedDay=button.dataset.weekDay;
  calendarMonth=selectedDay.slice(0,7);
  renderWeekChart();
  renderCalendar();
  $('#weekChart [data-week-day="'+weekDay+'"]').focus({preventScroll:true});
};
$('#calPrev').onclick=()=>shiftMonth(-1);$('#calNext').onclick=()=>shiftMonth(1);$('#calendar').onclick=e=>{let b=e.target.closest('[data-cal]');if(b){selectedDay=b.dataset.cal;renderCalendar()}};
$('#saveBudget').onclick=()=>{
  const amount=Number($('#dailyBudget').value);
  if(!Number.isSafeInteger(amount)||amount<=0){alert('1円以上の整数を入力してください');return;}
  const month=dateNow().slice(0,7);
  if(amount===budgetForMonth(db,month))return;
  const next=structuredClone(db);
  setMonthlyBudget(next,month,amount);
  if(commit(next))notice('予算を保存しました');
};
$('#budgetMigrationForm').onsubmit=event=>{
  event.preventDefault();
  const month=dateNow().slice(0,7);
  const next=structuredClone(db);
  const previousFrom=$('#previousBudgetMonth').value;
  const previousAmount=Number($('#previousBudgetAmount').value);
  const currentFrom=$('#currentBudgetMonth').value;
  if(!importBudgetHistory(next,previousFrom,previousAmount,currentFrom,month)){
    alert('既存の履歴、適用月の順序、予算額を確認してください。');
    return;
  }
  if(!confirm(`${previousFrom}から ${money(previousAmount)}/日、${currentFrom}から ${money(next.budget)}/日として、節約貯金を再計算しますか？`))return;
  if(commit(next)){
    event.target.reset();
    $('#budgetHistoryPanel').open=true;
    notice('予算の履歴を復元しました');
  }
};
$('#exportData').onclick=()=>downloadBackup(JSON.stringify(db,null,2),`mogumogu-backup-${dateNow()}.json`);
initRestore();

$('#resetData').onclick=()=>{if(confirm('すべてのデータを削除します。元には戻せません。よろしいですか？')&&confirm('本当に削除しますか？')){if(commit(fresh())){nset('goalN',Object.fromEntries(NUTRIENTS.map(([k])=>[k,ntarget(k)])));nsearch();resetRecipe();resetRecord();$('#ingredientRows').innerHTML='';$('#quickRows').innerHTML='';addRow('#ingredientRows');addRow('#quickRows');notice('データを初期化しました')}}};
$('#stockList').onclick=e=>{
  const id=e.target.closest('[data-delete-fixed]')?.dataset.deleteFixed;
  const item=db.fixedItems.find(food=>food.id===id);
  if(!item||!confirm(`${item.name} の単価設定を削除しますか？`))return;
  const next=structuredClone(db);
  next.fixedItems=next.fixedItems.filter(food=>food.id!==id);
  commit(next);
};
$('#recipeList').onclick=e=>{let b=e.target.closest('button');if(!b)return;if(b.dataset.editRecipe){let r=db.recipes.find(r=>r.id===b.dataset.editRecipe);if(!r)return;editingRecipe=r.id;$("#recipeName").value=r.name;$("#recipeMemo").value=r.memo||"";$("#recipeHeading").textContent="レシピを編集";$("#recipeSave").textContent="変更を保存";$("#recipeEditor").hidden=false;loadRows("#ingredientRows",r.ingredients);$("#recipeForm").scrollIntoView({block:"start"})}else if(b.dataset.deleteRecipe){let r=db.recipes.find(r=>r.id===b.dataset.deleteRecipe);if(r&&confirm(`${r.name} を削除しますか？`)){let next=structuredClone(db);next.recipes=next.recipes.filter(x=>x.id!==r.id);commit(next)}}else if(b.dataset.useRecipe){resetRecord();switchTab('records');setMode('recipe');$('#recordRecipe').value=b.dataset.useRecipe;loadMealRecipe()}};
$('#recordList').onclick=e=>{let b=e.target.closest('button');if(b?.dataset.editRecord)editRecord(b.dataset.editRecord);else if(b?.dataset.copyRecord)copyRecord(b.dataset.copyRecord);else if(b?.dataset.deleteRecord)deleteRecord(b.dataset.deleteRecord)};
$('#pet').onclick=()=>animate(petChoices[Math.floor(Math.random()*petChoices.length)]);$('#pet').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#pet').click()}};
addRow('#ingredientRows');addRow('#quickRows');setMode('ingredient');stockKind();render();setInterval(()=>{if(petCurrent==='idle'&&document.visibilityState==='visible'&&$('#pet').getClientRects().length&&!matchMedia('(prefers-reduced-motion: reduce)').matches)animate(petChoices[Math.floor(Math.random()*petChoices.length)])},8500)}
function shiftMonth(n){let [y,m]=calendarMonth.split('-').map(Number),d=new Date(y,m-1+n,1);calendarMonth=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;selectedDay=calendarMonth+'-01';renderCalendar()}
initPantry();
initShoppingPlans();
init();
ninit();
initUpgrade();
initPlanner();

