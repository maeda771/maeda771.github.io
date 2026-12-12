/* Ver.8: opt-in, authenticated, one-way sharing of a derived snapshot.
   The local database and backup format remain unchanged. No secret key. */
(() => {
  'use strict';
  const URL='https://alohrhfvbzbjddlqlrlz.supabase.co';
  const PUBLIC_KEY='sb_publishable_UjiGrXJLWEtO65DV_QNPOQ_neWtvCqT';
  const PREF='mogumogu-cloud-share-v1', DEVICE='mogumogu-cloud-device-v1';
  const sdk='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0';
  let client, loading, session, busy=false, again=false, timer, lastSent='', prefs={};
  const el=id=>document.getElementById(id);
  const status=s=>{el('cloudStatus').textContent=s;};
  try { prefs=JSON.parse(localStorage.getItem(PREF)||'{}')||{}; } catch { prefs={}; }
  function setPrefs(p){localStorage.setItem(PREF,JSON.stringify(p));prefs=p;}
  function device(){let id=localStorage.getItem(DEVICE);if(!id){id=crypto.randomUUID();localStorage.setItem(DEVICE,id);}return id;}
  function enabled(){return !!(session&&prefs.enabled&&prefs.owner===session.user.id);}
  function ui(){el('cloudLogin').hidden=!!session;el('cloudControls').hidden=!session;el('cloudAccount').textContent=session?session.user.email||'認証済み':'';el('cloudEnable').disabled=busy||enabled();el('cloudNow').disabled=busy||!enabled();el('cloudPause').disabled=busy||!enabled();el('cloudLogout').disabled=busy;el('cloudDelete').disabled=busy;}
  function check(result){if(result.error)throw new Error(result.error.message||'クラウド通信エラー');return result.data;}
  async function connect(){
    if(loading)return loading;
    if(client)return client;
    if(!loading)loading=(async()=>{
      if(!globalThis.supabase?.createClient)await new Promise((resolve,reject)=>{let script=document.createElement('script');script.src=sdk;script.onload=resolve;script.onerror=()=>{script.remove();reject(Error('クラウド用ライブラリを読み込めませんでした'));};document.head.append(script);});
      client=globalThis.supabase.createClient(URL,PUBLIC_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:'mogumogu-cloud-auth-v1'}});
      session=check(await client.auth.getSession()).session;
      client.auth.onAuthStateChange((_event,s)=>{session=s;ui();window.mogumoguSync?.authChanged();if(!s)status('クラウド未接続');else schedule();});
      ui();return client;
    })().catch(e=>{loading=null;client=null;throw e;});
    return loading;
  }
  function schedule(){clearTimeout(timer);if(busy){again=true;return;}if(window.mogumoguSync?.active()||!prefs.enabled||document.body.classList.contains('locked'))return;timer=setTimeout(()=>sync(false),700);}
  async function sync(force=false){
    if(busy){again=true;return;}
    if(window.mogumoguSync?.active()||!prefs.enabled||document.body.classList.contains('locked'))return;
    busy=true;ui();
    try{
      await connect();if(!enabled()){status('クラウドに再ログインしてください');return;}
      const owner=session.user.id, id=device();
      const raw=localStorage.getItem(KEY);
      let stored=raw?JSON.parse(raw):null;if(stored&&valid(stored))stored.fixedItems=Array.isArray(stored.fixedItems)?stored.fixedItems:[];
      if(raw&&JSON.stringify(stored)!==JSON.stringify(db))throw Error('別のタブで記録が変更されています。ページを再読み込みしてください。');
      const payload=shareData({days:30,savedPrefs:true});const serialized=JSON.stringify(payload);
      if(!force&&serialized===lastSent)return;
      status('自動共有中…');
      const row=check(await client.from('mogumogu_share').select('device_id,revision,updated_at').eq('user_id',owner).maybeSingle());
      if(window.mogumoguSync?.active()||!enabled()||session.user.id!==owner||document.body.classList.contains('locked'))return;
      if(localStorage.getItem(KEY)!==raw){again=true;return;}
      if(row&&row.device_id!==id){setPrefs({...prefs,enabled:false});throw Error('別の端末が共有元です。古いデータで上書きしないよう停止しました。');}
      const revision=crypto.randomUUID(), updated_at=new Date().toISOString();
      let result;
      if(row)result=check(await client.from('mogumogu_share').update({payload:{...payload,sharedAt:updated_at},revision,updated_at}).eq('user_id',owner).eq('device_id',id).eq('revision',row.revision).select('updated_at').maybeSingle());
      else result=check(await client.from('mogumogu_share').insert({user_id:owner,device_id:id,payload:{...payload,sharedAt:updated_at},revision,updated_at}).select('updated_at').single());
      if(!result)throw Error('共有中に更新が競合しました。再読み込みしてから再試行してください。');
      lastSent=serialized;status('✅ 自動共有済み：'+new Date(result.updated_at).toLocaleString('ja-JP'));
    }catch(e){status('⚠️ 共有できませんでした：'+e.message+'（端末内の記録は保持）');}
    finally{busy=false;ui();if(again){again=false;schedule();}}
  }
  el('cloudLoginForm').addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;busy=true;const button=e.submitter;if(button)button.disabled=true;status('ログイン中…');
    try{await connect();const data=check(await client.auth.signInWithPassword({email:el('cloudEmail').value.trim(),password:el('cloudPassword').value}));session=data.session;lastSent='';status(enabled()?'自動共有を再開します':'認証成功。自動共有はまだ開始していません。');}
    catch(err){status('ログインできませんでした：'+err.message);}finally{el('cloudPassword').value='';if(button)button.disabled=false;busy=false;ui();schedule();}
  });
  el('cloudEnable').onclick=()=>{if(window.mogumoguSync?.active()){status('完全同期を使用中です。共有設定は完全同期側で操作してください。');return;}if(busy||!session)return;if(!confirm('この端末の食事・栄養・在庫などの情報をクラウドへ自動共有しますか？（直近30日の食事記録を含みます）'))return;try{device();setPrefs({enabled:true,owner:session.user.id});lastSent='';ui();sync(true);}catch(e){status(e.message);}};
  el('cloudNow').onclick=()=>sync(true);
  el('cloudPause').onclick=()=>{if(busy)return;setPrefs({...prefs,enabled:false});clearTimeout(timer);lastSent='';ui();status('自動共有を停止しました。クラウドの既存データは残っています。');};
  el('cloudLogout').onclick=async()=>{if(busy)return;window.mogumoguSync?.stop();busy=true;ui();try{setPrefs({...prefs,enabled:false});clearTimeout(timer);lastSent='';check(await client.auth.signOut({scope:'local'}));session=null;status('ログアウトしました。既存の共有データは残っています。');}catch(e){status(e.message);}finally{busy=false;ui();}};
  el('cloudDelete').onclick=async()=>{if(window.mogumoguSync?.active()){status('完全同期側の相談用データ共有を停止してから削除してください。');return;}if(busy||!session||!confirm('クラウドの共有データを削除し、自動共有を停止しますか？端末内の記録は消えません。'))return;busy=true;ui();try{setPrefs({...prefs,enabled:false});clearTimeout(timer);lastSent='';check(await client.from('mogumogu_share').delete().eq('user_id',session.user.id));status('クラウドの共有データを削除しました。');}catch(e){status('削除できませんでした：'+e.message);}finally{busy=false;ui();}};
  window.mogumoguCloud={schedule,context:async()=>{await connect();return {client,session};},owner:()=>session?.user?.id,pauseLegacy:()=>{setPrefs({...prefs,enabled:false});clearTimeout(timer);lastSent='';ui();status('完全同期モードを使用中');}};
  window.addEventListener('online',schedule);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});
  el('loginForm').addEventListener('submit',()=>queueMicrotask(schedule));
  el('logoutButton').addEventListener('click',()=>clearTimeout(timer));
  window.addEventListener('storage',e=>{if(e.key===PREF){try{prefs=JSON.parse(e.newValue||'{}');}catch{prefs={};}ui();schedule();}});
  setInterval(schedule,60000);
  ui();if(prefs.enabled&&!document.body.classList.contains('locked')){status('クラウド接続を確認中…');schedule();}else if(localStorage.getItem('mogumogu-cloud-auth-v1'))connect().then(()=>{if(session&&!enabled())status('認証済み。自動共有は停止中です。');}).catch(e=>status(e.message));
})();
