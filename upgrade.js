'use strict';
const defaultGroups=['主食','肉類','魚介類','野菜・きのこ','果物','卵・乳製品','大豆・豆類','調味料','お菓子・飲料','その他','未分類'];
const groupsNow=()=>[...new Set([...(Array.isArray(db.foodGroups)?db.foodGroups:defaultGroups),'未分類'])];
const groupOf=f=>groupsNow().includes(db.foodPlacement?.[foodKey(f)]?.group)?db.foodPlacement[foodKey(f)].group:'未分類';
const remainingOf=f=>f.fixed?null:db.stocks.filter(s=>foodKey(s)===foodKey(f)).reduce((a,s)=>a+Number(s.remaining),0);
const remainingLabel=f=>f.fixed?'在庫管理なし':`残り ${Number(remainingOf(f).toFixed(3))}${f.unit}`;
const sortedFoods=g=>catalog().filter(f=>groupOf(f)===g).sort((a,b)=>(db.foodPlacement?.[foodKey(a)]?.order??1e9)-(db.foodPlacement?.[foodKey(b)]?.order??1e9));
let sortingFoods=false, collapsedGroups=new Set();
function groupedOptions(selected='',nutrition=false,showStatus=false){return '<option value="">'+(nutrition?'登録済み食材を選ぶ':'食材を選択')+'</option>'+groupsNow().map(g=>{let fs=sortedFoods(g);return fs.length?`<optgroup label="${esc(g)}">${fs.map(f=>`<option value="${esc(foodKey(f))}" ${foodKey(f)===selected?'selected':''}>${esc(f.name)}（${esc(remainingLabel(f))}）${(showStatus||nutrition)&&!nregistered(f)?' ※':''}</option>`).join('')}</optgroup>`:''}).join('')}
function moveFood(key,group,before=null){if(!catalog().some(f=>foodKey(f)===key)||!groupsNow().includes(group)||key===before)return;let next=structuredClone(db);next.foodPlacement={...(next.foodPlacement||{})};let keys=sortedFoods(group).map(foodKey).filter(k=>k!==key);let idx=before?keys.indexOf(before):-1;keys.splice(idx<0?keys.length:idx,0,key);keys.forEach((k,i)=>next.foodPlacement[k]={group,order:i});commit(next)}
function categorizedStocks(){let filter=$('#stockSearch').value.trim().toLowerCase();$('#stockSort').textContent=sortingFoods?'並べ替え完了':'並べ替え';$('#stockGroupTools').hidden=!sortingFoods;$('#stockList').innerHTML=groupsNow().map(g=>{let fs=sortedFoods(g).filter(f=>f.name.toLowerCase().includes(filter));if(!fs.length&&!sortingFoods)return '';return `<div class="food-group" data-group="${esc(g)}"><div class="sectionhead group-heading"><button type="button" data-fold="${esc(g)}">${collapsedGroups.has(g)&&!sortingFoods?'▸':'▾'} ${esc(g)} (${fs.length})</button>${sortingFoods?`<button data-group-up="${esc(g)}">↑</button><button data-group-down="${esc(g)}">↓</button>${g!=='未分類'?`<button data-group-remove="${esc(g)}">削除</button>`:''}`:''}</div>${collapsedGroups.has(g)&&!sortingFoods?'':fs.map(f=>{let lots=db.stocks.filter(s=>foodKey(s)===foodKey(f));return `<div class="item food-row" data-food="${esc(foodKey(f))}">${sortingFoods?'<button type="button" class="food-handle" aria-label="ドラッグして移動">☰</button>':''}<div class="info"><b>${esc(f.name)} <span class="pill">${esc(remainingLabel(f))}</span></b><small>${f.fixed?money(db.fixedItems.find(x=>foodKey(x)===foodKey(f)).price)+' / '+esc(f.unit):lots.map(s=>`${esc(s.date)}：${Number(s.remaining)}${esc(s.unit)}`).join(' ／ ')}</small>${sortingFoods?`<select class="food-move" aria-label="移動先">${groupsNow().map(x=>`<option ${x===g?'selected':''}>${esc(x)}</option>`).join('')}</select>`:''}</div>${sortingFoods?'':f.fixed?`<button class="danger" data-delete-fixed="${esc(db.fixedItems.find(x=>foodKey(x)===foodKey(f)).id)}">削除</button>`:`<button class="danger" data-delete-stock="${esc(f.name)}" data-unit="${esc(f.unit)}">削除</button>`}</div>`}).join('')}</div>`}).join('')||'<p class="muted">該当する食材がありません</p>'}
const nutrientRoles={energy:'肌・髪・身体の維持に必要なエネルギー',protein:'肌・髪・爪・筋肉の材料',fat:'細胞膜やホルモンの材料',carb:'脳や筋肉を動かすエネルギー源',fiber:'便通や腸内環境を支える',salt:'水分バランスに関係。過剰摂取に注意',potassium:'水分バランスと血圧の調整',calcium:'骨・歯・筋肉の健康',magnesium:'筋肉・神経・エネルギー代謝',phosphorus:'骨や細胞の構成',iron:'酸素運搬と正常な造血',zinc:'皮膚・髪の成長や細胞の生成',copper:'鉄の利用や色素の生成',manganese:'酵素や代謝の働き',iodine:'甲状腺ホルモンの材料',selenium:'抗酸化機能を支える',chromium:'栄養素の代謝に関与',molybdenum:'酵素の働きを支える',a:'皮膚や粘膜の健康維持',d:'骨と筋肉の健康',e:'抗酸化作用で細胞を守る',k:'骨と正常な血液凝固',b1:'糖質のエネルギー代謝',b2:'皮膚・粘膜とエネルギー代謝',niacin:'エネルギー代謝と皮膚の健康',b6:'たんぱく質の代謝',b12:'赤血球の生成と神経機能',folate:'細胞や赤血球の生成',pantothenic:'エネルギー代謝',biotin:'皮膚の健康と栄養素の代謝',c:'コラーゲン生成と鉄の吸収',omega3:'細胞膜の構成と正常な身体機能',omega6:'皮膚や細胞の健康'};
const beautyFilters={skin:['energy','protein','fat','a','b2','b6','c','e','zinc','biotin','omega3','omega6'],hair:['energy','protein','fat','iron','zinc','b6','biotin','omega3'],muscle:['energy','protein','carb','d','calcium','magnesium','iron','b1'],balance:['salt','potassium','fiber','magnesium']};
function decorateNutrition(){let overview=$('#nReport')?.dataset.view==='overview';let filter=$('#beautyFilter')?.value||'all';[...$('#nReport').children].forEach((el,i)=>{let k=NUTRIENTS[i]?.[0];if(!k)return;el.hidden=overview?!['energy','protein','fat','carb','fiber','salt'].includes(k):filter!=='all'&&!beautyFilters[filter]?.includes(k);let p=document.createElement('p');p.className='nutrient-role';p.textContent=nutrientRoles[k]||'';el.append(p)})}
function shareData(options={}){let days=Number(options.days??$('#shareDays').value),end=dateNow(),d=new Date(end+'T12:00:00');d.setDate(d.getDate()-days+1);let start=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;let records=db.records.filter(r=>r.date>=start&&r.date<=end).map(({id,date,meal,name,cost,ingredients,nutrition})=>({id,date,meal,name,cost,ingredients,nutrition:nutrition||null}));let supplements=(db.supplementLogs||[]).filter(r=>r.date>=start&&r.date<=end);return {format:'mogumogu-share-v1',start,end,budget:budgetForMonth(db,end.slice(0,7)),...(db.budgetHistory?{budgetHistory:structuredClone(db.budgetHistory)}:{}),freezer:options.savedPrefs?(db.sharePrefs?.freezer||'不明'):$('#freezerStatus').value,notes:options.savedPrefs?(db.sharePrefs?.notes||''):$('#shareNotes').value,targets:Object.fromEntries(NUTRIENTS.map(([k])=>[k,ntarget(k)])),nutrientUnits:Object.fromEntries(NUTRIENTS.map(([k,l,u])=>[k,{label:l,unit:u}])),foods:catalog().map(f=>({name:f.name,unit:f.unit,category:groupOf(f),remaining:remainingOf(f),pricePerUnit:estimate([{...f,qty:1}]).missing.length?null:estimate([{...f,qty:1}]).total,nutrition:nprofile(f)||null})),records,supplements,batches:(db.batches||[]).filter(b=>b.remaining>0),recipes:db.recipes,plans:typeof plansOf==='function'?plansOf().map(p=>({...p,status:planStatus(p)})):[],recipeImportExample:{name:'料理名',ingredients:[{name:'登録済み食材名',unit:'g',qty:100}],memo:'作り方'}}}
function downloadShare(){let a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(shareData(),null,2)],{type:'application/json'}));a.href=url;a.download=`mogumogu-share-${dateNow()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)}
function parseRecipes(raw){let p=JSON.parse(raw);let list=Array.isArray(p)?p:Array.isArray(p.recipes)?p.recipes:[p];if(!list.length||list.length>100)throw Error('レシピは1〜100件');return list.map(r=>{if(typeof r.name!=='string'||!r.name.trim()||!Array.isArray(r.ingredients)||!r.ingredients.length)throw Error('name と ingredients が必要です');let ingredients=r.ingredients.map(i=>{if(typeof i.name!=='string'||typeof i.unit!=='string'||!Number.isFinite(Number(i.qty))||Number(i.qty)<=0)throw Error('材料名・単位・数量を確認してください');if(!catalog().some(f=>foodKey(f)===foodKey(i)))throw Error('未登録食材：'+i.name+'（'+i.unit+'）。先に食材を登録してください');return {name:i.name,unit:i.unit,qty:Number(i.qty)}});return {name:r.name.trim(),ingredients,memo:typeof r.memo==='string'?r.memo:''}})}
function initRecipeImport(){
  const input=$('#recipeImportText');
  const output=$('#recipeImportResult');
  const save=$('#recipeImportSave');
  let drafts=[];
  function clear(){
    drafts=[];
    output.replaceChildren();
    save.disabled=true;
  }
  clear();
  input.oninput=clear;
  $('#recipeImportPreview').onclick=()=>{
    clear();
    try{
      const candidates=parseRecipes(input.value);
      const names=new Set();
      for(const draft of candidates){
        const row=document.createElement('div');
        row.className='space';
        const label=document.createElement('label');
        row.append(label);
        output.append(row);
        if(names.has(draft.name)){
          label.textContent=`${draft.name}：入力内の同名レシピ（スキップ）`;
          continue;
        }
        names.add(draft.name);
        const matches=db.recipes.filter(recipe=>recipe.name.trim()===draft.name);
        if(matches.some(recipe=>sameRecipe(recipe,draft))){
          label.textContent=`${draft.name}：登録済み（スキップ）`;
          continue;
        }
        const detail=draft.ingredients.map(i=>i.name+' '+i.qty+i.unit).join('、');
        const select=document.createElement('select');
        if(matches.length){
          label.textContent=`${draft.name}：同名で内容が異なります（${detail}）`;
          select.add(new Option('スキップ',''));
          for(const recipe of matches){
            const ingredients=recipe.ingredients.map(i=>i.name+' '+i.qty+i.unit).join('、');
            select.add(new Option('更新：'+ingredients+(recipe.memo?' ／ '+recipe.memo.slice(0,35):''),recipe.id));
          }
        }else{
          label.textContent=`${draft.name}：新規（${detail}）`;
          select.add(new Option('新規登録','new'));
          select.add(new Option('スキップ',''));
        }
        label.append(select);
        drafts.push({draft,select});
      }
      save.disabled=!drafts.length;
    }catch(error){
      clear();
      output.textContent=error.message;
    }
  };
  save.onclick=()=>{
    const selected=drafts.filter(({select})=>select.value);
    if(!selected.length){notice('登録・更新するレシピを選んでください');return;}
    const next=structuredClone(db);
    try{
      for(const {draft,select} of selected){
        const target=select.value==='new'?null:select.value;
        if(target&&!next.recipes.some(r=>r.id===target&&r.name.trim()===draft.name)){
          throw Error('更新先が変更されました。再度確認してください');
        }
        saveRecipe(next,draft,target);
      }
      if(!confirm(`${selected.length}件のレシピを登録・更新しますか？`)||!commit(next))return;
      input.value='';
      clear();
      output.textContent=`${selected.length}件を登録・更新しました`;
    }catch(error){notice(error.message);}
  };
}
function initUpgrade(){
 $('#stockSearch').oninput=categorizedStocks;$('#stockSort').onclick=()=>{sortingFoods=!sortingFoods;$('#stockSearch').value='';categorizedStocks()};
 $('#stockGroupAdd').onclick=()=>{let g=$('#stockGroupName').value.trim();if(!g||groupsNow().includes(g))return;let next=structuredClone(db);next.foodGroups=[...groupsNow().filter(x=>x!=='未分類'),g,'未分類'];commit(next);$('#stockGroupName').value=''};
 $('#stockList').addEventListener('click',e=>{let b=e.target.closest('button');if(!b)return;if(b.dataset.fold){let g=b.dataset.fold;collapsedGroups.has(g)?collapsedGroups.delete(g):collapsedGroups.add(g);categorizedStocks();return}let g=b.dataset.groupUp||b.dataset.groupDown||b.dataset.groupRemove;if(!g)return;let next=structuredClone(db),gs=groupsNow(),i=gs.indexOf(g);if(b.dataset.groupRemove){if(!confirm(g+'を削除し、食材を未分類に移しますか？'))return;gs.splice(i,1);next.foodPlacement={...(next.foodPlacement||{})};for(let f of sortedFoods(g))next.foodPlacement[foodKey(f)]={group:'未分類',order:1e9}}else{let j=i+(b.dataset.groupUp?-1:1);if(j<0||j>=gs.length)return;[gs[i],gs[j]]=[gs[j],gs[i]]}next.foodGroups=gs;commit(next)});
 $('#stockList').addEventListener('change',e=>{if(e.target.matches('.food-move'))moveFood(e.target.closest('[data-food]').dataset.food,e.target.value)});
 let drag=null;$('#stockList').addEventListener('pointerdown',e=>{let h=e.target.closest('.food-handle');if(!h)return;e.preventDefault();drag={key:h.closest('[data-food]').dataset.food,id:e.pointerId};h.setPointerCapture(e.pointerId);h.classList.add('dragging')});
 $('#stockList').addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;$$('.drop-highlight').forEach(x=>x.classList.remove('drop-highlight'));document.elementFromPoint(e.clientX,e.clientY)?.closest('.food-row,.group-heading')?.classList.add('drop-highlight');if(e.clientY<70)window.scrollBy(0,-15);if(e.clientY>innerHeight-70)window.scrollBy(0,15)});
 $('#stockList').addEventListener('pointerup',e=>{if(!drag||drag.id!==e.pointerId)return;let t=document.elementFromPoint(e.clientX,e.clientY),g=t?.closest('[data-group]')?.dataset.group,b=t?.closest('[data-food]')?.dataset.food,key=drag.key;drag=null;$$('.dragging,.drop-highlight').forEach(x=>x.classList.remove('dragging','drop-highlight'));if(g)moveFood(key,g,b)});$('#stockList').addEventListener('pointercancel',()=>{drag=null;$$('.dragging,.drop-highlight').forEach(x=>x.classList.remove('dragging','drop-highlight'))});
 $('#beautyFilter').onchange=nreport;
 $('#shareCopy').onclick=async()=>{let s=JSON.stringify(shareData(),null,2);$('#shareOutput').value=s;try{await navigator.clipboard.writeText(s);notice('相談用データをコピーしました')}catch{$('#shareOutput').focus();$('#shareOutput').select();notice('表示したデータをコピーしてください')}};$('#shareDownload').onclick=downloadShare;$('#shareNative').onclick=nativeShare;$('#headerShare').onclick=()=>{switchTab('settings');$('#manualShareCard').scrollIntoView({block:'start'});};
 $('#freezerStatus').value=db.sharePrefs?.freezer||'不明';$('#shareNotes').value=db.sharePrefs?.notes||'';for(let id of ['freezerStatus','shareNotes'])$('#'+id).onchange=()=>{let next=structuredClone(db);next.sharePrefs={freezer:$('#freezerStatus').value,notes:$('#shareNotes').value};commit(next)};

 initRecipeImport();
 initNutritionTabs();categorizedStocks();nreport();
}

async function nativeShare(){const file=new File([JSON.stringify(shareData(),null,2)],`mogumogu-share-${dateNow()}.json`,{type:'application/json'});try{if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:'もぐもぐ相談データ'});return}}catch(e){if(e.name==='AbortError')return;notice('共有できなかったためファイルを保存します');downloadShare();return}notice('このブラウザではファイル共有非対応のため保存します');downloadShare()}
function initNutritionTabs(){const buttons=$$('[data-n-view]');function choose(v){buttons.forEach(b=>{b.classList.toggle('active',b.dataset.nView===v);b.setAttribute('aria-pressed',String(b.dataset.nView===v))});$$('[data-n-panel]').forEach(p=>p.hidden=!p.dataset.nPanel.split(' ').includes(v));$('#nReport').dataset.view=v;$('#nBeautyControls').hidden=v==='overview';if(v==='overview'||v==='detail')nreport()}buttons.forEach(b=>b.onclick=()=>choose(b.dataset.nView));choose('overview')}
