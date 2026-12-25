/* ===== Google Drive 同步 =====
   資料存在 Google Drive 的 appDataFolder（這個 app 專屬的隱藏資料夾，雲端硬碟裡看不到，也碰不到你其他的檔案）
   - 權杖只放在記憶體，大約 1 小時過期；過期或重新開啟後點雲朵按鈕重新連線
   - 蓋掉雲端之前會自動備份（backup.js）
   - 兩台裝置都改過：採用比較新的那份，另一份存成備份（設定裡可以還原） */
(function(){
const CLIENT_ID = '1057163427862-eggopprdrjhfisnkpdpsqjh5i60ju4kb.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE = 'schedule.json';
const META_KEY = 'schedule.sync', BACKUP_KEY = 'schedule.backup';
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const PULL_MS = 60*1000, PUSH_DELAY = 2500;

let meta = {};
try{ meta = JSON.parse(localStorage.getItem(META_KEY)) || {}; }catch(e){}
function saveMeta(){ try{ localStorage.setItem(META_KEY, JSON.stringify(meta)); }catch(e){} }

let hooks = null, tokenClient = null, token = null, tokenExp = 0;
let busy = false, again = false, pushTimer = null, state = 'off', lastErr = '';

function setState(s, err){ state = s; lastErr = err || ''; hooks && hooks.onStatus(s, lastErr, !!meta.dirty); }
const idleState = ()=> hasToken() ? 'ok' : (meta.connected ? 'login' : 'off');
const hasToken = ()=> !!token && Date.now() < tokenExp;

/* ---- 登入（Google Identity Services，權杖模式） ---- */
function loadGis(){
  if(window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  return new Promise((res, rej)=>{
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = ()=>res(); s.onerror = ()=>rej(new Error('無法載入 Google 登入'));
    document.head.appendChild(s);
  });
}
function initClient(){
  if(tokenClient || !(window.google && google.accounts && google.accounts.oauth2)) return;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID, scope: SCOPE,
    callback: r=>{
      if(r.error){ setState('error', r.error_description || r.error); return; }
      if(!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)){ setState('error', '沒有給 Google Drive 的權限'); return; }
      token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in||3600) - 60)*1000;
      meta.connected = true; saveMeta(); autoArmed = true;
      sync();
    },
    error_callback: e=>{ setState(idleState(), ''); if(e && e.type && e.type!=='popup_closed') hooks.toast('Google 登入失敗：'+e.type); },
  });
}
// 一定要在點擊當下直接呼叫（不能先 await），不然彈出視窗會被擋
function connect(){
  initClient();
  if(!tokenClient){ hooks.toast('Google 登入還在載入，等一下再按一次'); loadGis().then(initClient).catch(()=>{}); return; }
  // login_hint：瀏覽器登入好幾個 Google 帳號時，直接用上次那個，不用再選帳號
  tokenClient.requestAccessToken(meta.hint ? {prompt: '', login_hint: meta.hint} : {prompt: ''});
}
// 記下這次用的是哪個 Google 帳號（只存在這台裝置）
async function rememberAccount(){
  if(meta.hint) return;
  try{
    const r = await api(API+'/about?fields=user(emailAddress)');
    const email = (await r.json()).user?.emailAddress;
    if(email){ meta.hint = email; saveMeta(); }
  }catch(e){}
}
// 連過的裝置：重新打開或權杖過期後，第一次點畫面就自動重新連線（之前同意過，Google 視窗會自己關掉）
// 用 pointerup：手機上要「放開手指」才算使用者操作，彈出視窗才不會被擋
// 失敗或把視窗關掉的話，這次就不再自動試，改點雲朵
let autoArmed = true;
document.addEventListener('pointerup', e=>{
  if(!hooks || !autoArmed || !meta.connected || hasToken() || busy) return;
  if(e.target.closest && e.target.closest('#syncBtn,#setSync,#setDisc')) return;   // 這些按鈕自己會處理
  initClient();
  if(!tokenClient) return;   // Google 登入元件還沒載入好：先不要用掉這次機會，下次點再試
  autoArmed = false;
  connect();
}, true);
function disconnect(){
  if(token){ try{ google.accounts.oauth2.revoke(token, ()=>{}); }catch(e){} }
  token = null; tokenExp = 0; clearTimeout(pushTimer);
  meta = {}; saveMeta();     // 下次連線當成第一次同步（兩邊不同會先問）
  setState('off');
}

/* ---- 打開 App 時自動連線一次（整頁跳到 Google 再馬上跳回來，不用點） ----
   彈出視窗一定要點了才能開，所以第一次改用「整頁跳轉」：之前同意過的話，Google 不會問任何東西，約一秒就帶著權杖跳回來。
   - 只在「連過的裝置」、「這個視窗第一次打開」時做一次；失敗（例如 Google 要你重新登入）就退回「點一下畫面連線」，不會一直跳
   - iPhone 的主畫面 App 跳出去會開到 Safari、回不來，所以 iPhone 不做這個，維持點一下
   - 權杖在網址的 # 後面（不會送到任何伺服器），一回來就立刻從網址拿掉 */
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', AUTO_KEY = 'schedule.autoAuth';
function redirectUri(){ return location.origin + location.pathname.replace(/index\.html$/, ''); }
function canAutoRedirect(){
  if(!/^https?:$/.test(location.protocol)) return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  return !ios;
}
function takeTokenFromUrl(){
  if(!/(^#|&)(access_token|error)=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);   // 馬上把權杖從網址拿掉
  let st = null;
  try{ st = sessionStorage.getItem(AUTO_KEY+'.state'); sessionStorage.removeItem(AUTO_KEY+'.state'); }catch(e){}
  if(!st || p.get('state') !== st) return;                                // 不是這個 App 發出去的，不收
  const tk = p.get('access_token');
  if(tk && (p.get('scope')||'').includes('drive.appdata')){
    token = tk; tokenExp = Date.now() + (Number(p.get('expires_in')||3600) - 60)*1000;
    meta.connected = true; saveMeta();
  }
}
function autoRedirect(){
  if(hasToken() || !meta.connected || !canAutoRedirect()) return false;
  try{
    if(sessionStorage.getItem(AUTO_KEY)) return false;                    // 這個視窗試過了 → 不再跳（避免一直跳來跳去）
    sessionStorage.setItem(AUTO_KEY, '1');
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem(AUTO_KEY+'.state', state);
    const q = new URLSearchParams({client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE,
      prompt: 'none', include_granted_scopes: 'true', state});
    if(meta.hint) q.set('login_hint', meta.hint);
    location.replace(AUTH + '?' + q);
    return true;
  }catch(e){ return false; }
}
takeTokenFromUrl();
const redirecting = autoRedirect();   // 要跳的話，趁畫面還沒畫出來就先跳

/* ---- Drive API ---- */
async function api(url, opts){
  opts = opts || {};
  const r = await fetch(url, {...opts, headers: {...(opts.headers||{}), Authorization: 'Bearer '+token}});
  if(r.status === 401){ token = null; const e = new Error('登入過期'); e.auth = true; throw e; }
  if(!r.ok){ const e = new Error('Google Drive 回應 '+r.status); e.status = r.status; throw e; }
  return r;
}
const drive = DriveFiles(api), bk = DriveBackup({name: 'schedule', api});
async function findFile(){
  if(meta.fileId) return;
  const q = encodeURIComponent("name='"+FILE+"' and trashed=false");
  const r = await api(API+'/files?spaces=appDataFolder&q='+q+'&orderBy=modifiedTime%20desc&fields=files(id)');
  const f = (await r.json()).files || [];
  if(f.length){ meta.fileId = f[0].id; saveMeta(); }
}
async function download(){
  const r = await api(API+'/files/'+meta.fileId+'?alt=media', {cache: 'no-store'});
  try{ return JSON.parse(await r.text()); }catch(e){ return null; }
}
async function upload(body){
  if(meta.fileId){
    await bk.guard(meta.fileId, new Blob([body]).size);
    await api(UP+'/files/'+meta.fileId+'?uploadType=media', {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body});
    return;
  }
  meta.fileId = (await drive.create(FILE, new Blob([body], {type: 'application/json'}), 'application/json')).id; saveMeta();
}

/* ---- 同步 ---- */
function backup(json, from){ try{ localStorage.setItem(BACKUP_KEY, JSON.stringify({json, from, at: Date.now()})); }catch(e){} }
function backupInfo(){ try{ const b = JSON.parse(localStorage.getItem(BACKUP_KEY)); return b && b.json ? {from: b.from, at: b.at} : null; }catch(e){ return null; } }

function applyRemote(remote){
  hooks.apply(JSON.stringify(remote.data));
  meta.remoteUpdated = remote.updated; meta.localUpdated = remote.updated; meta.dirty = false; saveMeta();
}
async function push(localJSON){
  const updated = Math.max(meta.localUpdated || Date.now(), (meta.remoteUpdated || 0) + 1);
  await upload('{"app":"schedule","v":'+hooks.v+',"updated":'+updated+',"data":'+localJSON+'}');
  meta.remoteUpdated = updated;
  if(hooks.get() === localJSON) meta.dirty = false; else again = true;   // 上傳途中又改了 → 再傳一次
  saveMeta();
}
const when = t => { const d = new Date(t); return (d.getMonth()+1)+'/'+d.getDate()+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); };

async function syncOnce(){
  await findFile();
  const localJSON = hooks.get();
  if(!meta.fileId){ await push(localJSON); return; }          // 雲端還沒有資料 → 傳上去
  let remote;
  try{ remote = await download(); }
  catch(e){ if(e.status !== 404) throw e; meta.fileId = null; saveMeta(); await push(localJSON); return; }
  if(remote && remote.v > hooks.v) throw new Error('雲端是新版的資料，請重新整理網頁');
  if(!remote || !remote.data || !remote.data.tasks){ if(hooks.isEmpty()) throw new Error('雲端的檔案讀不懂，沒有動它'); bk.force(); await push(localJSON); return; }
  if(remote.updated === meta.remoteUpdated){ if(meta.dirty) await push(localJSON); return; }   // 雲端沒變

  // 雲端被別台裝置改過
  const remoteJSON = JSON.stringify(remote.data);
  if(remoteJSON === localJSON){ meta.remoteUpdated = remote.updated; meta.dirty = false; saveMeta(); return; }
  if(meta.remoteUpdated == null){                               // 這台第一次同步
    if(hooks.isEmpty() || confirm('Google Drive 上已經有資料（最後更新 '+when(remote.updated)+'），和這台裝置的不一樣。\n\n確定：用雲端的資料取代這台裝置\n取消：用這台裝置的資料覆蓋雲端\n\n被取代的那份會存成備份，可以在設定裡還原。')){
      backup(localJSON, '這台裝置'); applyRemote(remote);
    } else { backup(remoteJSON, '雲端'); await push(localJSON); }
    return;
  }
  if(!meta.dirty){ if(!hooks.typing()) applyRemote(remote); return; }   // 只有雲端改 → 套用（正在打字就等下一次）
  // 兩邊都改了：比較新的贏
  if(remote.updated > (meta.localUpdated || 0)){
    backup(localJSON, '這台裝置'); applyRemote(remote);
    hooks.toast('兩邊都有修改，採用比較新的雲端版本；這台的版本存成備份');
  } else {
    backup(remoteJSON, '雲端'); await push(localJSON);
    hooks.toast('兩邊都有修改，採用比較新的這台版本；雲端舊版本存成備份');
  }
}
async function sync(){
  if(!hooks) return;
  if(busy){ again = true; return; }
  clearTimeout(pushTimer);
  if(!hasToken()){ setState(idleState()); return; }
  busy = true; setState('busy');
  try{
    rememberAccount();
    do{ again = false; await syncOnce(); } while(again);
    if(meta.fileId) await bk.guard(meta.fileId);   // 至少要有一份備份
    setState('ok');
  }catch(e){
    if(e.auth) setState('login');
    else if(!navigator.onLine || e instanceof TypeError) setState('error', '沒有網路，連上網路後會自動同步');
    else setState('error', e.message || String(e));
  }
  busy = false;
}

// 本機存檔時呼叫
function changed(){
  meta.dirty = true; meta.localUpdated = Date.now(); saveMeta();
  if(hasToken()){ clearTimeout(pushTimer); pushTimer = setTimeout(sync, PUSH_DELAY); }
  setState(state === 'busy' ? 'busy' : idleState(), lastErr);
}
function restoreBackup(){
  let b = null; try{ b = JSON.parse(localStorage.getItem(BACKUP_KEY)); }catch(e){}
  if(!b || !b.json) return;
  if(!confirm('用備份（'+b.from+'，'+when(b.at)+'）取代目前的資料？\n目前的資料會變成新的備份。')) return;
  const cur = hooks.get();
  hooks.apply(b.json);
  backup(cur, '還原前');
  changed();
}

async function openBackups(){
  if(!hasToken()){ connect(); return; }
  await sync();                       // 先把這台還沒上傳的改動存上去
  bk.open(restoreCloud, '目前的資料會先自動備份，再換成這一份。');
}
function restoreCloud(text){
  const d = JSON.parse(text); if(!d.data || !d.data.tasks) throw new Error('這份備份讀不懂');
  if(d.v > hooks.v) throw new Error('這是新版的備份，請重新整理網頁');
  const cur = hooks.get();
  hooks.apply(JSON.stringify(d.data)); backup(cur, '還原前'); changed();
  hooks.toast('已還原');
}

function init(h){
  hooks = h;
  if(redirecting) return;   // 正在跳去 Google，回來會重新載入
  setState(idleState());
  if(hasToken()) setTimeout(sync, 0);   // 自動連線成功帶回來的權杖：直接同步
  loadGis().then(initClient).catch(()=>{});
  setInterval(()=>{ if(document.visibilityState === 'visible' && hasToken()) sync(); }, PULL_MS);
  document.addEventListener('visibilitychange', ()=>{ if(hasToken()) sync(); });   // 切回來就拉、切走就推
  window.addEventListener('online', ()=>{ if(hasToken()) sync(); });
  window.addEventListener('offline', ()=>setState('error', '沒有網路，連上網路後會自動同步'));
}

window.Sync = {init, changed, connect, disconnect, sync, openBackups, backupNext: bk.force, restoreBackup, backupInfo,
  get state(){ return state; }, get connected(){ return !!meta.connected; }, get dirty(){ return !!meta.dirty; }, hasToken};
})();
