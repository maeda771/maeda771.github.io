/* Opt-in full database sync. The legacy sharing-only mode remains separate.
   Compare-and-swap revisions prevent silently replacing changes from another device. */
(() => {
'use strict';
const META='mogumogu-sync-v1', BACKUP='mogumogu-sync-recovery-v1';
let busy=false, timer, queued=false, client=null, session=null;
const el=id=>document.getElementById(id);
function getMeta(){try{return JSON.parse(localStorage.getItem(META)||'{}')||{};}catch{return {};}}
function putMeta(m){localStorage.setItem(META,JSON.stringify(m));}
const canon=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
async function digest(x){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canon(x))))).map(x=>x.toString(16).padStart(2,'0')).join('');}
const check=r=>{if(r.error)throw Error(r.error.message);return r.data;};
function status(t){el('syncStatus').textContent=t;}
function unlocked(){return !document.body.classList.contains('locked');}
function active(){return !!getMeta().enabled;}
function ui(){const m=getMeta();el('syncStart').disabled=busy||active();el('syncStop').disabled=busy||!active();el('syncNow').disabled=busy||!active();el('syncPull').disabled=busy||!session||!unlocked();el('syncPush').disabled=busy||!session||!unlocked();el('syncDelete').disabled=busy||!session||!unlocked();el('syncShare').checked=m.share!==false;el('syncShare').disabled=busy||!active();el('syncRecovery').disabled=!localStorage.getItem(BACKUP);el('syncAccount').textContent=session?.user?.email||'クラウド未ログイン';}
async function connect(){const ctx=await window.mogumoguCloud.context();client=ctx.client;session=ctx.session;if(!session)throw Error('先に上のクラウド設定でログインしてください');return session.user.id;}
function ensureOwner(owner){if(!unlocked()||!active()||getMeta().owner!==owner||session?.user?.id!==owner||window.mogumoguCloud.owner()!==owner)throw Error('同期が停止またはアカウントが変わりました');}
function localSafe(){let raw=localStorage.getItem(KEY);if(raw){let stored=JSON.parse(raw);stored.fixedItems=Array.isArray(stored.fixedItems)?stored.fixedItems:[];if(canon(stored)!==canon(db))throw Error('別のタブで編集されています。ページを再読み込みしてください');}return raw;}
function backup(raw){if(raw)localStorage.setItem(BACKUP,raw);}
function validateState(d){if(!valid(d)||!Array.isArray(d.fixedItems)|| (d.plans!=null&&!Array.isArray(d.plans))||(d.budgetHistory!=null&&!isBudgetHistory(d.budgetHistory))||!validPantryState(d)||!validShoppingState(d))throw Error('クラウドのデータ形式が不正です');return d;}
async function remote(owner){return check(await client.from('mogumogu_state').select('revision,payload,share_payload,updated_at').eq('user_id',owner).maybeSingle());}
function snapshot(){return structuredClone(db);}
function refreshAfterPull(){resetRecipe();resetRecord();planClose();$('#freezerStatus').value=db.sharePrefs?.freezer||'不明';$('#shareNotes').value=db.sharePrefs?.notes||'';nset('goalN',Object.fromEntries(NUTRIENTS.map(([k])=>[k,ntarget(k)])));nsearch();render();}
function checkPantrySync(candidate,source){
  if(!preservesPantryState(candidate,source))throw Error('買い物予定や保存・廃棄情報が欠けるため同期を停止しました。すべての端末を更新してください');
}
function checkBudgetSync(candidate,source) {
  if(!preservesBudgetHistory(candidate,source)){
    throw Error('予算変更履歴が欠けるため同期を停止しました。履歴のある端末から同期してください');
  }
}
async function adopt(row,owner,raw){
  const remoteState=validateState(row.payload);
  const meta=getMeta();
  checkBudgetSync(remoteState,db);
  checkPantrySync(remoteState,db);
  if(meta.owner===owner){checkBudgetSync(remoteState,meta);checkPantrySync(remoteState,meta.pantryBaseline);}
  const d=structuredClone(remoteState);
  const hash=await digest(remoteState);
  ensureOwner(owner);
  if(localSafe()!==raw)throw Error('同期中に端末データが変わりました。再試行してください');
  if(d.budgetHistory)d.budget=budgetForMonth(d,dateNow().slice(0,7));
  backup(raw);
  localStorage.setItem(KEY,JSON.stringify(d));
  db=d;
  putMeta({...getMeta(),owner,revision:row.revision,hash,share:row.share_payload!==null,budgetHistory:d.budgetHistory,pantryBaseline:pantrySyncBaseline(d)});
  if(canon(d)!==canon(remoteState))queued=true;
  refreshAfterPull();
}
async function upload(owner,row,raw,candidate=null){
  const current=snapshot(),d=candidate||current,m=getMeta();
  validateState(d);
  checkBudgetSync(d,row?.payload);
  checkPantrySync(d,row?.payload);
  if(m.owner===owner){checkBudgetSync(d,m);checkPantrySync(d,m.pantryBaseline);}
  const hash=await digest(d);
  ensureOwner(owner);
  if(localStorage.getItem(KEY)!==raw||canon(current)!==canon(db)){
    queued=true;
    throw Error('同期中に記録が変更されたため再試行します');
  }
  const revision=crypto.randomUUID();
  const updated_at=new Date().toISOString();
  const share_payload=m.share===false?null:{
    ...withDB(d,()=>shareData({days:30,savedPrefs:true})),baseRevision:revision,sharedAt:updated_at,
  };
  const body={revision,payload:d,share_payload,updated_at};
  const result=row
    ?check(await client.from('mogumogu_state').update(body).eq('user_id',owner).eq('revision',row.revision).select('revision,updated_at').maybeSingle())
    :check(await client.from('mogumogu_state').insert({user_id:owner,...body}).select('revision,updated_at').single());
  if(!result)throw Error('別端末の更新と競合しました。どちらのデータを使うか選択してください');
  ensureOwner(owner);
  if(candidate){
    // A command is written locally only after the server accepts the same revision.
    // Keep the old local baseline if a new edit arrived while the request was in flight.
    if(localStorage.getItem(KEY)!==raw||canon(current)!==canon(db)){
      throw Error('登録依頼の同期中に端末の記録が変わりました。クラウドと端末の内容を確認してください');
    }
    localStorage.setItem(KEY,JSON.stringify(d));
    db=d;
  }
  putMeta({...getMeta(),owner,revision:result.revision,hash,budgetHistory:d.budgetHistory,pantryBaseline:pantrySyncBaseline(d)});
  if(!candidate&&localStorage.getItem(KEY)!==raw)queued=true;
  if(candidate)refreshAfterPull();
  status('✅ クラウド同期済み：'+new Date(result.updated_at).toLocaleString('ja-JP'));
  return result;
}
function commandApply(next,cmd,revision){if(cmd.kind==='shopping')return applyShoppingCommand(next,cmd.payload,revision);return withDB(next,()=>{const p=cmd.payload;let entries=Array.isArray(p?.items)?p.items:[];if(!entries.length||entries.length>100)throw Error('登録対象は1〜100件です');if(cmd.kind==='recipes'){for(const r of entries){if(!r||typeof r.name!=='string'||!r.name.trim()||r.name.length>200)throw Error('レシピ名が不正です');let ingredients=planIngredients(r.ingredients);next.recipes.push({id:uid(),name:r.name.trim(),ingredients,memo:String(r.memo||'').slice(0,10000)});}}else if(cmd.kind==='plans'){next.plans=plansOf(next);for(const p of entries){let a=planValidate(p,true);if(p.id){let old=next.plans.find(x=>x.id===p.id);if(!old||planStatus(old,next)!=='pending')throw Error('変更できる未実施の予定がありません');Object.assign(old,a,{batchId:a.batchId||null,servings:a.servings||null});}else next.plans.push({...a,id:uid(),status:'pending'});}}else throw Error('非対応の登録種類です');});}
async function readCommands(owner,raw,revision){
  const rows=[];
  for(let offset=0;;offset+=500){
    const page=check(await client.from('mogumogu_commands').select('id,kind,payload,created_at')
      .eq('user_id',owner).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+499));
    rows.push(...page);
    if(page.length<500)break;
  }
  ensureOwner(owner);
  if(localSafe()!==raw){queued=true;return null;}
  const done=new Set(db.cloudCommandIds||[]);
  let next=structuredClone(db),applied=0;
  const errors=[];
  for(const command of rows){
    if(done.has(command.id))continue;
    const candidate=structuredClone(next);
    try{
      commandApply(candidate,command,revision);
      candidate.cloudCommandIds=[...(candidate.cloudCommandIds||[]),command.id];
      done.add(command.id);
      next=candidate;
      applied++;
    }catch(error){errors.push(`${command.kind}：${error.message}`);}
  }
  return applied||errors.length?{candidate:next,applied,errors}:null;
}
function showCommandResult(applied,errors){
  const messages=[];
  if(applied)messages.push(`ChatGPTから ${applied} 件の依頼を登録しました`);
  if(errors.length)messages.push('未登録の依頼：'+errors.join(' ／ '));
  el('syncCommands').textContent=messages.join(' ／ ');
}
async function run(mode='auto'){if(busy){queued=true;return;}if(!unlocked()||(!active()&&mode==='auto'))return;busy=true;ui();try{const owner=await connect();if(!unlocked())return;let m=getMeta();if(mode==='start'){if(m.enabled)return;putMeta({enabled:true,owner,share:true,revision:null,hash:null,budgetHistory:m.owner===owner?m.budgetHistory:undefined,pantryBaseline:m.owner===owner?m.pantryBaseline:undefined});window.mogumoguCloud.pauseLegacy();m=getMeta();}else if(!m.enabled){if(mode!=='delete')throw Error('まず同期を有効にしてください');}if(m.owner&&m.owner!==owner)throw Error('異なるクラウドアカウントです。同期を停止してから切り替えてください');let raw=localSafe(),row=await remote(owner);if(mode==='delete'){if(row){check(await client.from('mogumogu_state').delete().eq('user_id',owner).eq('revision',row.revision).select('revision'));}putMeta({});status('完全同期を停止しました。端末の記録は保持されています。相談用共有データは上の設定から削除できます。');return;}ensureOwner(owner);const hash=await digest(db);if(localStorage.getItem(KEY)!==raw){queued=true;return;}
if(mode==='pull'){if(!row)throw Error('クラウドに保存データがありません');await adopt(row,owner,raw);status('✅ クラウドのデータを読み込みました（以前の端末データは復元用に保存）');}
else if(mode==='push'){backup(raw);await upload(owner,row,raw);}
else if(!m.revision){if(row){if(hash===await digest(row.payload)){await adopt(row,owner,raw);status('✅ クラウドに接続しました');}else{status('⚠ 初回接続：端末とクラウドが異なります。「クラウドを読み込む」か「この端末を正本にする」を選択してください。');return;}}else{if(mode!=='start'){status('⚠ クラウド保存がありません。「この端末を正本にする」を選択してください。');return;}backup(raw);await upload(owner,null,raw);}}
else if(!row){status('⚠ クラウドの保存データが削除されています。自動で再作成しません。');return;}
else if(row.revision!==m.revision){if(hash!==m.hash){status('⚠ 端末とクラウドの両方が変更されています。上書きせず停止しました。必要なデータをバックアップし、正本を選んでください。');return;}await adopt(row,owner,raw);status('✅ 別端末の最新データを読み込みました');}
else if(hash!==m.hash||(m.share===false)!==(row.share_payload===null)||(m.share!==false&&(row.share_payload?.baseRevision!==row.revision||!row.share_payload?.sharedAt||row.share_payload?.end!==dateNow()))){await upload(owner,row,raw);}
else status('✅ 最新です：'+new Date(row.updated_at).toLocaleString('ja-JP'));
// Only import commands once a baseline is established. A successful CAS includes the applied IDs.
const baseline=getMeta();
raw=localSafe();
const commands=await readCommands(owner,raw,baseline.revision);
if(commands?.applied){
  el('syncCommands').textContent='登録依頼をクラウドで確認中…';
  try{
    const current=await remote(owner);
    if(!current||current.revision!==baseline.revision||localSafe()!==raw){
      throw Error('登録依頼の同期中に競合しました。再同期してください。');
    }
    await upload(owner,current,raw,commands.candidate);
    showCommandResult(commands.applied,commands.errors);
  }catch(error){
    el('syncCommands').textContent='登録結果を確定できませんでした。再同期して確認してください。';
    throw error;
  }
}else if(commands){
  showCommandResult(0,commands.errors);
}
}catch(e){status('⚠ '+e.message+'（端末内のデータは保持）');}finally{busy=false;ui();if(queued){queued=false;schedule();}}}
function schedule(){clearTimeout(timer);if(!active()||!unlocked())return;if(busy){queued=true;return;}timer=setTimeout(()=>run(),900);}
el('syncStart').onclick=()=>{if(confirm('食事・在庫・レシピ・栄養・献立など全データをクラウドに保存します。相談用データも自動共有します。初回は最新データのあるスマホから開始してください。よろしいですか？'))run('start');};el('syncNow').onclick=()=>run();el('syncStop').onclick=()=>{if(busy)return;putMeta({...getMeta(),enabled:false});clearTimeout(timer);status('完全同期を停止しました。端末・クラウドのデータは保持されています。');ui();};el('syncPull').onclick=()=>{if(confirm('端末のデータをクラウドの内容で置き換えます。現在の端末データは復元用に保存します。よろしいですか？'))run('pull');};el('syncPush').onclick=()=>{if(confirm('クラウドをこの端末の全データで置き換えます。他端末の変更が失われる場合があります。必ず最新端末で操作してください。よろしいですか？'))run('push');};el('syncDelete').onclick=()=>{if(confirm('クラウドの完全保存を削除し同期を停止します。端末内のデータは消しません。よろしいですか？'))run('delete');};el('syncShare').onchange=()=>{putMeta({...getMeta(),share:el('syncShare').checked});schedule();};el('syncRecovery').onclick=()=>{let raw=localStorage.getItem(BACKUP);if(!raw)return;let a=document.createElement('a'),url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));a.href=url;a.download='mogumogu-recovery-'+dateNow()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);};
window.mogumoguSync={schedule,active,stop:()=>{putMeta({...getMeta(),enabled:false});clearTimeout(timer);ui();},authChanged:()=>{session=null;ui();if(active())schedule();else if(window.mogumoguCloud.owner())setTimeout(()=>connect().then(ui).catch(()=>{}),0);}};
window.addEventListener('online',schedule);window.addEventListener('storage',e=>{if(e.key===META){ui();schedule();}if(e.key===KEY&&e.newValue&&e.newValue!==JSON.stringify(db))status('別のタブで変更されました。再読み込みしてください。');});document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});el('loginForm').addEventListener('submit',()=>queueMicrotask(schedule));setInterval(()=>{if(!document.hidden)schedule();},15000);ui();if(active())schedule();else if(localStorage.getItem('mogumogu-cloud-auth-v1'))connect().then(ui).catch(()=>{});
})();
