/* ===== 目標圖 =====（一張樹狀圖，今天要確認的直接在上面勾）
   資料在 db.goals = {next, list, log}，只存在瀏覽器和自己的 Google Drive
   - list：[{id, p:上一層的 id（最上層 null）, t:名字, links:[{n,u}], rep:每天做, after:[要先完成的 id], done:完成的日期}]
     同一層的順序 = 在 list 裡的順序
   - 畫面上全部共用一條直線：左邊是現在能做的，右邊是還沒開放的
   - now:true = 自己說現在就要做（前面的還沒完成也算）；now:false = 自己說之後再做；沒有 = 看前面的做完沒
   - mark:true = 只是標註（「這幾個都做完」的名字），不是要做的事：after 都完成就自動完成，畫面上跟 0/3 合成一格
   - xy:[離直線多遠, 高度] = 還沒接上的格子（p 是 null），畫在那個位置；接上去之後就拿掉，由樹狀圖自己排
   - log：{日期:[那天做到的每日目標 id]}
   狀態是算出來的：上面任何一層「完成／還沒到那一段／前面的還沒做完」，底下就跟著是；前面的做完會自己解鎖
   用到主程式的 db、$、icon、esc、save、docSoon、layout…，所以要等主程式呼叫 initGoals() 才開始 */
const GOAL_COLORS = ['#0d9488','#ca8a04','#8b5cf6','#2563eb','#db2777','#65a30d'];
let goalFresh = null;                                        // 剛新增、還沒寫名字的
let goalOpen = null, goalDrag = null;
let goalSel = new Set();                                     // 框選到的 id
// 這次拖的是哪些：抓的那個有被選到就是全部選到的（上層也選到的不重複算）
function goalMoving(){
  if(goalDrag==null) return [];
  const ids = goalSel.has(goalDrag) ? goalSel : new Set([goalDrag]);
  return db.goals.list.filter(n=>ids.has(n.id) && !goalUp(n).slice(1).some(u=>ids.has(u.id)));
}
function goalPick(ids){ goalSel = new Set(ids); $('gMap').querySelectorAll('.gp').forEach(p=>p.classList.toggle('sel', goalSel.has(+p.dataset.id))); $('gJoin').hidden = goalPicked().length<2; }
const goalPicked = () => db.goals.list.filter(n=>goalSel.has(n.id) && (n.p!=null || n.xy) && !goalDone(n) && !goalUp(n).slice(1).some(u=>goalSel.has(u.id)));

function normGoals(d){
  const g = d.goals ||= {};
  g.list = Array.isArray(g.list) ? g.list : []; g.log ||= {}; g.next ||= 1;
  const ids = new Set(g.list.map(n=>n.id));
  for(const n of g.list){
    if(!ids.has(n.p)) n.p = null;
    if(n.xy && (n.p!=null || !Array.isArray(n.xy) || !n.xy.every(Number.isFinite))) delete n.xy;
    n.t ||= ''; n.links ||= []; delete n.seq;
    n.after = (n.after||[]).filter(id=>ids.has(id) && id!==n.id);
    g.next = Math.max(g.next, n.id+1);
  }
  const by = new Map(g.list.map(n=>[n.id,n]));
  for(const n of g.list){
    const p = by.get(n.p);
    if(n.later){ if(p) n.now = false; delete n.later; }
    if(n.mark!==true) delete n.mark;
    if(!p || typeof n.now!=='boolean') delete n.now;
  }
  // 舊資料的「階段」：條件有寫字的變成一個目標，後面那段等它做完；沒寫字的那段改成「之後再做」
  for(const p of [...g.list]){
    let prev = null;
    (p.cuts||[]).forEach((c, i)=>{
      const kids = g.list.filter(k=>k.p===p.id && k.s===i+1); if(c.done) return;
      if(c.t){ prev = {id:g.next++, p:p.id, t:c.t, links:[], after:prev ? [prev.id] : []}; g.list.push(prev); }
      for(const k of kids) if(prev) k.after.push(prev.id); else k.now = false;
    });
    delete p.cuts;
  }
  for(const n of g.list) delete n.s;
}

/* ---- 關係和狀態 ---- */
const goalBy = id => db.goals.list.find(n=>n.id===id);
const goalKids = id => db.goals.list.filter(n=>n.p===id);
function goalUp(n){ const out=[]; for(; n; n = n.p==null ? null : goalBy(n.p)) out.push(n); return out; }   // 自己 → 最上層
function goalSub(n){ return [n, ...goalKids(n.id).flatMap(goalSub)]; }
// 底下的步驟完成幾個（每日目標沒有「做完」，不算）
const goalMark = n => !!n.mark && n.after.length>0 && !goalKids(n.id).length;
function goalCount(n){
  if(goalMark(n)) return {d:0, t:0};
  const k = goalKids(n.id);
  if(!k.length) return n.done ? {d:1, t:1} : n.rep ? {d:0, t:0} : {d:0, t:1};
  const s = k.map(goalCount).reduce((a,x)=>({d:a.d+x.d, t:a.t+x.t}), {d:0, t:0});
  return n.done ? {d:s.t, t:s.t} : s;
}
const goalDaily = n => !n.done && (!!n.rep || goalKids(n.id).some(goalDaily));   // 裡面還有每天在做的：不能算完成
const goalBusy = new Set();                                  // 正在算的標註（萬一繞一圈也不會停不下來）
function goalDone(n){
  if(n.done) return true;
  if(goalMark(n)){
    if(goalBusy.has(n)) return false;
    goalBusy.add(n); try{ return goalDeps(n).every(goalDone); } finally{ goalBusy.delete(n); }
  }
  if(n.rep || !goalKids(n.id).length) return false;
  const c = goalCount(n); return c.t>0 && c.d===c.t && !goalDaily(n);
}
const goalDeps = n => n.after.map(goalBy).filter(Boolean);
// 自己或底下有「現在就要做」的：前面沒做完也照樣打開
const goalForce = n => db.goals.list.some(x=>x.now===true && goalUp(x).includes(n));
const goalWaits = n => goalDeps(n).filter(x=>!goalDone(x));  // 原本要等的，不管有沒有硬打開
const goalWait = n => goalForce(n) ? [] : goalWaits(n);
// n 和它的上層裡，會擋住 n 的那幾個（到說了「現在就要做」的那層為止）
function goalBlocks(n){
  const out = []; if(!goalForce(n)) for(const u of goalUp(n)){ if(u.now===true) break; if(u.now===false || goalWaits(u).length) out.push(u); }
  return out;
}
function goalSetNow(n, on){
  if(on){ delete n.now; if(goalState(n)!=='now') n.now = true; }
  else { for(const x of goalSub(n)) if(x.now===true) delete x.now; if(goalState(n)==='now') n.now = false; }
}
function goalState(n){
  const up = goalUp(n);
  if(up.some(goalDone)) return 'done';
  const b = goalBlocks(n); return b.some(u=>u.now===false) ? 'later' : b.length ? 'lock' : 'now';
}
// x 要做完之前，得先做完哪些（包含自己）
function goalNeeds(x, seen = new Set()){
  if(seen.has(x)) return seen; seen.add(x);
  for(const y of goalKids(x.id)) goalNeeds(y, seen);
  for(const u of goalUp(x)) for(const y of goalDeps(u)) goalNeeds(y, seen);
  return seen;
}
const goalLoops = (n, dep) => { const s = goalNeeds(dep); return goalSub(n).some(x=>s.has(x)); };   // n 等 dep 會不會繞一圈
const goalLoose = n => !!goalUp(n).at(-1).xy;                // 還沒接上（或在還沒接上的格子裡面）
// 還沒接上的格子，只要前面或後面連到樹上的目標，就跟著搬到樹上、排在它旁邊
function goalSettle(){
  const L = db.goals.list, on = x=>x.p!=null && !goalLoose(x);
  for(let go = true; go;){
    go = false;
    for(const n of L){
      if(!n.xy) continue;
      const own = goalSub(n).map(x=>x.id), a = goalDeps(n).find(on), t = a || L.find(x=>on(x) && x.after.some(id=>own.includes(id))); if(!t) continue;
      n.p = t.p; delete n.xy;
      L.splice(L.indexOf(n), 1); L.splice(L.indexOf(t)+(a?1:0), 0, n); go = true; break;
    }
  }
}
// 改前後關係或位置：會互相等的話就不改
function goalTry(fn){
  const old = JSON.stringify(db.goals);
  fn(); goalSettle();
  if(db.goals.list.some(n=>goalDeps(n).some(x=>goalLoops(n, x)))){ db.goals = JSON.parse(old); toast(icon('warn',15)+' 會變成互相等待'); return false; }
  return true;
}
function goalNew(p, t){ const n = {id:db.goals.next++, p, t:t||'', links:[], after:[]}; db.goals.list.push(n); return n; }
function goalDel(n){
  const gone = new Set(goalSub(n).map(x=>x.id)), g = db.goals, pts = petTotal();
  g.list = g.list.filter(x=>!gone.has(x.id));
  // 刪掉的是標註：接在它後面的，改成直接等它原本等的那幾個
  for(const x of g.list) x.after = [...new Set(x.after.flatMap(id=>id===n.id && goalMark(n) ? n.after : [id]))].filter(id=>!gone.has(id));
  for(const k in g.log){ g.log[k] = g.log[k].filter(id=>!gone.has(id)); if(!g.log[k].length) delete g.log[k]; }
  for(const k in g.fail||{}){ g.fail[k] = g.fail[k].filter(id=>!gone.has(id)); if(!g.fail[k].length) delete g.fail[k]; }
  const lost = pts-petTotal(); if(lost>0){ g.pet ||= {}; g.pet.kept = (g.pet.kept||0)+lost; }   // 寵物（pet.js）不會因為刪目標變小
}
// 搬到 to 的裡面（in）、前面（up）、後面（down）
function goalMove(n, to, how){
  if(to && goalSub(n).includes(to)) return;
  goalTry(()=>{
    const L = db.goals.list; L.splice(L.indexOf(n), 1);
    n.p = how==='in' ? (to ? to.id : null) : to.p; delete n.xy; delete n.now;
    if(how==='in') L.push(n); else L.splice(L.indexOf(to)+(how==='down'?1:0), 0, n);
  });
}
// deps 都做完才做 n
function goalAfter(n, deps){
  return goalTry(()=>{
    const L = db.goals.list;
    // 在 deps 裡面、或在「也在等 deps」的目標裡面：搬出來，直接接在 deps 後面
    const u = goalUp(n).slice(1).filter(u=>u.p!=null && deps.some(d=>d===u || u.after.includes(d.id))).at(-1);
    n.after = [...new Set(deps.map(d=>d.id))]; delete n.now;
    if(u){ n.p = u.p; L.splice(L.indexOf(n), 1); L.splice(L.indexOf(u)+1, 0, n); }
    // 還在別的沒開放的目標裡面（deps 都不在那裡）：也搬出來，跟 deps 放在同一個目標裡，不然 deps 做完了它還是鎖著
    const d = deps.find(x=>x.p!=null && !goalLoose(x));
    if(d && goalBlocks(n).some(x=>x!==n && !deps.some(y=>goalUp(y).includes(x)))){ n.p = d.p; L.splice(L.indexOf(n), 1); L.splice(L.indexOf(d)+1, 0, n); }
  });
}
// 排在 to 的前面（up）／下面（down）。to 接在別人後面的話，n 也接在同一個後面，但還是屬於原本的 project
function goalBeside(n, to, how){
  if(!goalWait(to).length){
    const on = goalState(to), id = n.id; if(on!=='now') n.after = [];   // 排到現在要做的旁邊：前後關係留著，只是先做
    goalMove(n, to, how); if(on!=='done' && goalBy(id).p!=null) goalSetNow(goalBy(id), on==='now');
    return;
  }
  const old = goalWait(to);
  if((old.length!==goalWait(n).length || !old.every(x=>n.after.includes(x.id))) && !goalAfter(n, old)) return;
  const L = db.goals.list, a = goalBy(n.id), b = goalBy(to.id); L.splice(L.indexOf(a), 1); L.splice(L.indexOf(b)+(how==='down'?1:0), 0, a);
}
function goalTick(n, date){
  if(!n.rep || n.done){ if(n.done) delete n.done; else n.done = todayStr(); return; }
  const g = db.goals.log, l = g[date] || [];
  g[date] = l.includes(n.id) ? l.filter(id=>id!==n.id) : [...l, n.id];
  if(!g[date].length) delete g[date];
  goalUnfail(n, date);
}
/* 每天做的，今天沒做到：db.goals.fail[日期] = [id…]。和打勾只會有一個；分數和寵物不另外扣，就是沒做到 */
const goalFailed = (n, date) => !!n.rep && !n.done && !!db.goals.fail?.[date]?.includes(n.id);
function goalUnfail(n, date){
  const f = db.goals.fail; if(!f?.[date]) return;
  f[date] = f[date].filter(id=>id!==n.id); if(!f[date].length) delete f[date];
}
/* 昨天沒選的，今天還可以補選；再過一天就自動算失敗
   g.due = {d, ids}：最近一次存檔那天有哪些每天做的；g.ask：昨天的那一份（要補選的）
   只在存檔時寫進資料（goalRoll），光打開網頁不會改資料，才不會蓋掉別台的修改 */
const goalDues = () => db.goals.list.filter(n=>n.rep && !n.done && !goalLoose(n) && goalState(n)==='now').map(n=>n.id);
function goalAskIds(){                                       // 昨天有哪些每天做的
  const g = db.goals, td = todayStr(), y = addDays(td, -1);
  if(g.due?.d===td) return g.ask?.d===y ? g.ask.ids : [];
  if(g.due) return g.due.d<td ? g.due.ids : [];
  return g.log[y] || g.fail?.[y] ? goalDues() : [];          // 還沒有名單的舊資料：昨天有打過勾才問
}
const goalAsks = () => { const y = addDays(todayStr(), -1); return goalAskIds().map(goalBy).filter(n=>n && n.rep && !n.done && !goalTicked(n, y) && !goalFailed(n, y)); };
function goalRoll(){
  const g = db.goals, td = todayStr(), y = addDays(td, -1), ask = goalAskIds();
  if(g.due?.d>td) return;
  const lose = (d, ids)=>{ for(const id of ids){ const n = goalBy(id); if(n && n.rep && !n.done && !goalTicked(n, d) && !goalFailed(n, d)) goalFail(n, d); } };
  if(g.ask && g.ask.d<y) lose(g.ask.d, g.ask.ids);
  if(g.due) for(let d = g.due.d, i = 0; d<y && i<400; d = addDays(d, 1), i++) lose(d, g.due.ids);
  if(ask.length) g.ask = {d:y, ids:ask}; else delete g.ask;
  g.due = {d:td, ids:goalDues()};
}
function goalFail(n, date){
  if(goalFailed(n, date)) return goalUnfail(n, date);
  if(goalTicked(n, date)) goalTick(n, date);
  const f = db.goals.fail ||= {}; f[date] = [...(f[date]||[]), n.id];
}
const goalTicked = (n, date) => !!n.done || (!!n.rep && !!db.goals.log[date]?.includes(n.id));
const goalName = n => n.t || '…';

/* ---- 文字 → 目標 ----
   # 標題、## 小標題 = 上層；「現在能做的／之後要做的」= 底下那幾項的狀態；編號和縮排 = 一層一層；
   「● [名字](網址)」這種只有網址的 = 上一層的參考連結 */
function goalImport(text){
  const lines = text.replace(/\r/g,'').replace(/\t/g,'    ').split('\n').filter(l=>l.trim()).map(l=>{
    const m = l.match(/^(\s*)(?:(\d{1,3}\.|[a-z]\.|[ivx]{2,5}\.|[-*•●○■])\s+)?(?:(#{1,6})\s+)?(.*)$/);
    return {d:Math.floor(m[1].length/4), m:m[2]||'', h:m[2] ? 0 : (m[3]||'').length, body:m[4].trim()};
  });
  const heads = []; let items = [], later = false, made = 0;
  const put = (p, t, links)=>{
    let n = goalKids(p ? p.id : null).find(x=>x.t===t);     // 同一層同名的就用原本的，重複匯入不會多一份
    if(!n){ n = goalNew(p ? p.id : null, t); made++; if(/每天|每日|飲食|^(不|多|少|早)/.test(t)) n.rep = true; n.fresh = true; }
    addLinks(n, links); return n;
  };
  const addLinks = (n, links)=>{ for(const l of links) if(!n.links.some(x=>x.u===l.u)) n.links.push(l); };
  lines.forEach((l, i)=>{
    const links = [];
    const t = l.body.replace(/\[([^\[\]]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>"']+/g, (a, n, u)=>{
      u ||= a; links.push({n:n ? n.replace(/ - Google .*$/, '') : u.split('/')[2], u}); return ' '; }).replace(/\s*-{2,}>\s*/g, ' → ').replace(/\s+/g, ' ').trim();
    if(l.h){
      while(heads.length && heads.at(-1).h>=l.h) heads.pop();
      heads.push({h:l.h, n:put(heads.at(-1)?.n, t || links[0]?.n || '…', links)}); items = []; later = false; return;
    }
    const st = t.match(/^(現在|目前|之後|以後|未來)(能|可以|要|想)?做的[:：]?$/);
    if(st){ later = !/現在|目前/.test(st[1]); items = []; return; }
    items.length = Math.min(items.length, l.d);
    const p = items.at(-1) || heads.at(-1)?.n;
    if(!t && !links.length) return;
    if(!t && p && !/^\w/.test(l.m) && !(lines[i+1]?.d>l.d && !lines[i+1].h)){ addLinks(p, links); return; }
    const n = put(p, t || links[0].n, links);
    if(later && !items.length && n.fresh && p){ n.now = false; }
    items.push(n);
  });
  for(const n of db.goals.list) delete n.fresh;
  save(); renderLife();
  toast(icon('tree',15)+' +'+made);
}

/* ---- 只存／只讀目標（不會動到行程、備忘錄） ---- */
function goalExport(){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({app:'schedule-goals', v:DATA_V, goals:db.goals})], {type:'application/json'}));
  a.download = 'goals-'+todayStr()+'.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 1e4);
}
function goalRead(text){
  let d; try{ d = JSON.parse(text); }catch(e){ return goalImport(text); }   // 不是 JSON = 一般文字檔
  if(d?.app!=='schedule-goals' || !Array.isArray(d.goals?.list)){ alert('這不是目標的檔案'); return; }
  if(d.v>DATA_V){ alert('這是新版的檔案，請重新整理網頁再讀'); return; }
  if(db.goals.list.length && !confirm('用這個檔案取代目前的 '+db.goals.list.length+' 個目標？\n行程、備忘錄不會動到。')) return;
  db.goals = d.goals; normGoals(db);
  for(const t of [db, ...db.sheets.map(x=>x.data).filter(Boolean)].flatMap(x=>x.tasks)) if(t.goal!=null && goalBy(t.goal)?.t!==t.gn) delete t.goal;   // 換了一整份：編號對不上的不要連錯
  layout.gFold = []; saveLayout(); save(); renderLife();
  toast(icon('tree',15)+' '+db.goals.list.length);
}

/* ---- 今天 ---- */
function goalColor(root){ return root.xy ? '#8b93a3' : GOAL_COLORS[goalKids(null).filter(n=>!n.xy).indexOf(root) % GOAL_COLORS.length]; }
const goalHost = u => { try{ return new URL(u).hostname.replace(/^www\./, ''); }catch(e){ return u; } };
const goalLinks = n => { const h = n.links.map(l=>safeUrl(l.u) ? '<a draggable="false" href="'+esc(l.u)+'" target="_blank" rel="noopener" title="'+esc(l.n||l.u)+'">'+icon('link',12)+'<span>'+esc(l.n||goalHost(l.u))+'</span></a>' : '').join(''); return h && '<span class="gls">'+h+'</span>'; };
const goalBox = (n, on) => '<button class="gck'+(n.rep?' rep':'')+(on?' on':'')+'" data-g="tick" title="'+(n.rep?'今天做到了':'完成')+'">'+(on ? icon('check',12) : n.rep ? icon('repeat',10) : '')+'</button>'
  + (n.rep && !n.done ? (f=>'<button class="gck rep no'+(f?' on':'')+'" data-g="fail" title="'+(f?'取消失敗':'今天失敗')+'">'+icon('x',11)+'</button>')(goalFailed(n, todayStr())) : '');
function goalToday(){                                        // 今天要確認的有幾個、確認了幾個
  const td = todayStr(), L = db.goals.list.filter(n=>!goalLoose(n) && (n.done===td || ((n.rep || !goalKids(n.id).length) && goalState(n)==='now')));
  return {all:L.length, ok:L.filter(n=>goalTicked(n, td)).length, no:L.filter(n=>goalFailed(n, td)).length};
}
function renderToday(){
  const {all, ok, no} = goalToday();
  $('gToday').innerHTML = all ? '今天 <b>'+ok+'</b>/ '+all+(no ? '<span class="gno" title="今天失敗了幾個">'+icon('x',12)+no+'</span>' : '')+'<span class="lifebar"><i style="width:'+ok/all*100+'%"></i><i class="no" style="width:'+no/all*100+'%"></i></span>' : '';
}

/* ---- 樹狀圖 ---- */
const goalFold = ()=> layout.gFold ||= [];
function goalShown(p){
  return goalKids(p).filter(n=>!(layout.gNow && goalState(n)!=='now' && !goalSub(n).some(x=>goalState(x)==='now')));
}
function goalPill(n, root){
  const mark = goalMark(n);
  const all = goalKids(n.id), fold = all.length && goalFold().includes(n.id), st = goalState(n), c = goalCount(n), td = todayStr();
  const wait = goalWait(n);
  const tip = st==='done' ? '完成' : wait.length ? '先完成：'+wait.map(goalName).join('、') : st==='lock' ? '「'+goalName(goalBlocks(n)[0])+'」還不能開始' : '';
  return '<div class="gp '+st+(mark?' mark':'')+(n.xy?' free':root?' root':'')+(goalSel.has(n.id)?' sel':'')+(goalFailed(n, td)?' fail':n.rep && !n.done && goalTicked(n, td)?' ok':'')+'" data-id="'+n.id+'" data-k="n'+n.id+'" draggable="'+!isMob()+'"'+(tip ? ' title="'+esc(tip)+'"' : '')+'>'
    + '<div class="gr">'
    + (mark ? '<span class="gcnt">'+(n.after.length>1 ? goalDeps(n).filter(goalDone).length+'/'+n.after.length : (c=>c.d+'/'+c.t)(goalCount(goalBy(n.after[0]))))+'</span>' : '')
    + (mark ? '' : st==='lock' || st==='later' ? ''
      : all.length && !n.rep ? (c.t ? '<span class="gring" style="--v:'+c.d/c.t*100+'%" title="'+c.d+' / '+c.t+'"></span>' : '') : goalLoose(n) ? '' : goalBox(n, goalTicked(n, td)))
    + '<span class="gt" data-g="open">'+esc(goalName(n))+'</span>'+(n.rep && (st==='later'||st==='lock') ? '<span class="gi" title="每天">'+icon('repeat',12)+'</span>' : '')
    + (n.rep && !n.done && db.goals.list.some(x=>x.after.includes(n.id)) ? '<button class="ib" data-g="end" title="整個完成了，不用再每天做；後面的可以開始">'+icon('checkc',14)+'</button>' : '')
    + (mark ? '' : '<button class="ib gadd" data-g="add" title="新增下一層（按住拉到另一格：放進這裡面）">'+icon('plus',13)+'</button>')+((n.p!=null || n.xy) && !goalDone(n) ? '<button class="ib gadd nx" data-g="next" title="按住拉到另一格：做完這個，才做那個（點一下：新增一個）"></button>' : '')
    + (all.length ? '<button class="ib" data-g="fold" title="'+(fold?'展開':'收起')+'">'+(fold ? '<small>'+all.length+'</small>' : '')+icon(fold?'chevr':'chevl',13)+'</button>' : '')
    + '</div>'+goalLinks(n)+'</div>';
}
/* 一個目標和它底下的：現在能做的接在右邊；要之後再做的收到直線上的一個小點，再往右接（.glater）
   回傳 {h, ends}：ends = 最右邊的那幾格，後面的線從那裡接過去 */
let goalBehind = new Map();                                    // 等別人的目標 → 畫在哪個葉子後面
function goalHosts(){
  const see = new Set(), walk = n=>{ see.add(n.id); if(!goalFold().includes(n.id)) goalShown(n.id).forEach(walk); };
  goalShown(null).forEach(walk); goalBehind = new Map();
  // 等好幾個的時候，先選也在同一個上層裡的（上層自己還沒開放的話）；都沒有就選哪個都可以，一定要接在某一個後面
  const fits = (n, w)=>goalBlocks(n).filter(u=>u!==n).every(u=>!(u.now===false || goalWaits(u).some(x=>!n.after.includes(x.id))) || goalUp(w).includes(u));
  const L = db.goals.list.filter(n=>n.p!=null && see.has(n.id) && !goalDone(n) && goalWait(n).some(w=>see.has(w.id))), all = new Set(L);
  const deep = n=>all.has(n) ? 1+Math.max(...goalWait(n).map(deep)) : /now|done/.test(goalState(n)) ? 0 : 1;       // 等好幾個：畫在最右邊的那個後面，一樣遠就選中間的
  for(const n of L){
    const vis = goalWait(n).filter(x=>see.has(x.id)), ok = vis.filter(x=>fits(n, x)), w = ok.length ? ok : vis, max = Math.max(...w.map(deep)), far = w.filter(x=>deep(x)===max);
    if(far.length) goalBehind.set(n.id, far[far.length-1>>1].id);
  }
}
/* 只看現在的時候，後面還有事的地方留一個淡淡的影子：下一件的名字，和後面總共還有幾件 */
let goalPeek = {next:new Map(), kids:new Map(), top:[]};       // next：目標 → [[在等誰, 後面的]…]；kids：目標 → 底下之後才做的；top：整個都還沒開始的
function goalPeeks(){
  goalPeek = {next:new Map(), kids:new Map(), top:[]}; if(!layout.gNow) return;
  const see = new Set(), walk = n=>{ see.add(n.id); if(!goalFold().includes(n.id)) goalShown(n.id).forEach(walk); }; goalShown(null).forEach(walk);
  const up = n=>n.p==null ? null : goalBy(n.p), hid = n=>!see.has(n.id) && !goalDone(n);
  const seen = n=>{ let x = n; while(x && !see.has(x.id)) x = up(x); return x; };   // 畫面上最近的那一格上層
  const inFold = n=>{ const x = seen(n); return !!x && x!==n && goalFold().includes(x.id); };
  const at = n=>see.has(n.id) ? n : inFold(n) ? seen(n) : null;                    // 收起來的算在上層；其他沒畫出來的，算在它自己的影子後面
  const L = db.goals.list.filter(n=>hid(n) && !inFold(n)), got = new Map();
  for(const n of L){ const w = [...new Set(goalWait(n).map(at).filter(Boolean))]; if(w.length) got.set(n.id, w); }
  for(const n of L){
    const w = got.get(n.id);
    if(w){
      if(got.has(n.p)) continue;                               // 上層已經留影子了
      const h = w.at(-1).id, key = w.map(x=>x.id).sort().join(), l = goalPeek.next.get(h) || [], g = l.find(x=>x[0]===key);
      if(g) g[1].push(n); else l.push([key, [n]]); goalPeek.next.set(h, l);
    } else if(!goalWait(n).length){
      if(n.p==null) goalPeek.top.push(n); else if(see.has(n.p)) goalPeek.kids.set(n.p, [...(goalPeek.kids.get(n.p)||[]), n]);
    }
  }
}
function goalGhost(l, key, col){
  const all = new Set(), q = [...l];                          // 後面全部：下一層，還有等它們的
  while(q.length){ const n = q.pop(); if(all.has(n) || goalDone(n)) continue; all.add(n); q.push(...goalKids(n.id), ...db.goals.list.filter(x=>x.after.includes(n.id))); }
  const L = [...all].sort((a, b)=>l.includes(b)-l.includes(a)), more = L.length-1;
  return '<button class="gpeek" data-g="peek" data-to="'+l[0].id+'" data-k="'+key+'" style="--c:'+col+'" title="之後：'+esc(L.slice(0, 8).map(goalName).join('、')+(L.length>8 ? '…' : ''))+'（點一下全部顯示）"><span>'+esc(goalName(l[0]))+'</span>'+(more ? '<b>+'+more+'</b>' : '')+'</button>';
}
let goalTail = new Map();                                    // 目標 → 線從哪幾格接出去（有下一層就是下一層的最右邊）
let goalEdges = [];                                          // [從, 到, 顏色, 是不是收攏到邊界]
function goalNode(n, root){
  const key = 'n'+n.id, col = goalColor(goalUp(n).at(-1)), fold = goalFold().includes(n.id);
  const kids = fold ? [] : goalShown(n.id).filter(k=>!goalBehind.has(k.id));
  // 同一段的目標；在等別的目標的，前面多一格鎖，寫在等誰
  const group = (list, from)=>{
    let h = '', ends = []; const wait = new Map();
    const one = k=>{ const x = goalNode(k); ends.push(...x.ends); return x.h; };
    for(const k of list){
      const w = goalDone(k) ? [] : goalWait(k);
      if(w.length){ const t = w.map(goalName).join('、'); wait.set(t, [...(wait.get(t)||[]), k]); continue; }
      goalEdges.push([from, 'n'+k.id, col]); h += one(k);
    }
    for(const [t, l] of wait){
      const w = 'w'+l[0].id; goalEdges.push([from, w, col]);
      h += '<div class="glater"><div class="gcut"><div class="gcb" data-k="'+w+'" title="先完成這些"><span class="gi">'+icon('lock',13)+'</span><span>'+esc(t)+'</span></div></div><div class="grest"><div class="gst">'
        + l.map(k=>{ goalEdges.push([w, 'n'+k.id, col]); return one(k); }).join('')+'</div></div></div>';
    }
    return {h, ends};
  };
  // 這個現在能做，但底下有些要之後：收到直線上的一個小點，再往右接
  const off = goalState(n)==='now' ? kids.filter(k=>!/now|done/.test(goalState(k)) && !goalWait(k).length) : [];
  const now = group(kids.filter(k=>!off.includes(k)), key);
  let h = now.h, ends = now.ends, next = '';
  const pk = fold ? null : goalPeek.kids.get(n.id);
  const tip = !h && n.p!=null && !!(off.length || pk);        // 底下只剩「之後」的：自己就是現在要做的，一樣靠齊直線，底下的直接接在後面
  if(tip && off.length){ const g = group(off, key); next += g.h; ends.push(...g.ends); }
  else if(off.length){
    const k = 'h'+n.id; goalEdges.push([key, k, col]); const g = group(off, k); ends.push(...g.ends);
    h += '<div class="glater"><div class="gcut"><div class="gcb dot" data-k="'+k+'"></div></div><div class="grest"><div class="gst">'+g.h+'</div></div></div>';
  }
  if(pk && tip){ const g = 'pk'+n.id; goalEdges.push([key, g, col, false, false, true]); next += goalGhost(pk, g, col); }
  else if(pk){
    const k = 'h'+n.id, g = 'pk'+n.id; goalEdges.push([key, k, col], [k, g, col, false, false, true]);
    h += '<div class="glater"><div class="gcut"><div class="gcb dot" data-k="'+k+'"></div></div><div class="grest"><div class="gst">'+goalGhost(pk, g, col)+'</div></div></div>';
  }
  // 做完這個才做的，直接接在後面。要等好幾個（或這個有好幾個下一層）：線先收到一個合併節點，再往後
  if(!ends.length) ends = [key];
  goalTail.set(n.id, ends);
  const sets = new Map(), after = [];
  for(const k of db.goals.list) if(goalBehind.get(k.id)===n.id){ const w = [...k.after].sort().join(); sets.set(w, [...(sets.get(w)||[]), k]); }
  for(const [w, all] of sets){
    const deps = w.split(',').map(x=>goalBy(+x)), l = all.filter(k=>!goalMark(k));
    for(const k of all) if(goalMark(k)){                     // 標註自己就是合併的那一格
      const o = goalNode(k); next += o.h; after.push(...o.ends);
      for(const d of deps) goalEdges.push(['@'+d.id, 'n'+k.id, goalColor(goalUp(d).at(-1)), true]);
    }
    if(!l.length) continue;
    const join = deps.length>1 || ends.length>1;
    const cnt = deps.length>1 ? {d:deps.filter(goalDone).length, t:deps.length} : goalCount(n), jk = 'j'+n.id+'-'+w;
    let x = '';
    for(const k of l){
      const c = goalColor(goalUp(k).at(-1)), o = goalNode(k); x += o.h; after.push(...o.ends);
      if(join) goalEdges.push([jk, 'n'+k.id, c]); else goalEdges.push(tip && off.length ? ['@'+n.id, 'n'+k.id, c, true] : [key, 'n'+k.id, c]);
    }
    if(join) for(const d of deps) goalEdges.push(['@'+d.id, jk, goalColor(goalUp(d).at(-1)), true]);
    next += join ? '<div class="gjoin"><span class="gdot" data-g="name" data-k="'+jk+'" data-w="'+w+'" title="'+esc(deps.map(goalName).join('、'))+' 都完成之後（點一下：寫上名字）">'+cnt.d+'/'+cnt.t+'</span><div class="gaf">'+x+'</div></div>' : x;
  }
  for(const [w, l] of goalPeek.next.get(n.id)||[]){
    const k = 'pn'+n.id+'-'+w; next += goalGhost(l, k, goalColor(goalUp(l[0]).at(-1)));
    for(const d of w.split(',')) goalEdges.push(['@'+d, k, goalColor(goalUp(goalBy(+d)).at(-1)), true, false, true]);
  }
  if(after.length) ends = after;
  return {h:'<div class="gn" style="--c:'+col+'">'+goalPill(n, root)+(h ? '<div class="gk">'+h+'</div>' : '')+(next ? '<div class="gaf">'+next+'</div>' : '')+'</div>', ends};
}
function renderMap(){
  if(goalDrag!=null) return;                                 // 正在拖：不要重畫
  const empty = !db.goals.list.length, m = $('gMap');
  $('gNow').classList.toggle('on', !!layout.gNow); $('gNow').innerHTML = icon(layout.gNow ? 'eyeoff' : 'eye');
  $('gJoin').hidden = goalPicked().length<2;
  goalEdges = []; goalTail = new Map(); goalHosts(); goalPeeks();
  m.innerHTML = empty
    ? '<div class="gempty">'
      + '<button class="ib" data-g="file" title="從文字檔做成目標圖">'+icon('upload',26)+'</button><button class="ib" data-g="root" title="新增目標">'+icon('plus',26)+'</button></div>'
    : '<div class="gtree"><div class="gz now" title="現在能做的">'+'現在</div><div class="gz late" title="之後">'+'之後</div><svg></svg>'+goalShown(null).filter(n=>!n.xy).map(n=>goalNode(n, true).h).join('')+(goalPeek.top.length ? goalGhost(goalPeek.top, 'ptop', goalColor(goalUp(goalPeek.top[0]).at(-1))) : '')
      + '<button class="groot" data-g="root" title="新增一個最上層的目標（還沒接上的格子拉到這裡，也會變成最上層）">'+icon('plus',15)+'新增</button>'
      + goalShown(null).filter(n=>n.xy).map(n=>{ for(const d of goalWait(n)) goalEdges.push(['@'+d.id, 'n'+n.id, goalColor(goalUp(d).at(-1)), false, true]);
          return '<div class="gfree" style="left:max(8px,calc(var(--x) + '+n.xy[0]+'px));top:'+Math.max(0, n.xy[1])+'px">'+goalNode(n).h+'</div>'; }).join('')+'</div>';
  drawLines();
}
const GOAL_GAP = 38, GOAL_EDGE = 20;                        // 兩欄的空隙、葉子離直線多遠
const goalCurve = (x, y, X, Y)=>{ const d = Math.max(40, Math.abs(X-x)/2); return 'M'+x+' '+y+'C'+(x+d)+' '+y+' '+(X-d)+' '+Y+' '+X+' '+Y; };
let goalX = 0;                                               // 共用那條直線的位置
function drawLines(){
  const tree = $('gMap').querySelector('.gtree'); if(!tree || !tree.offsetParent) return;
  if(isMob()){                                               // 從電腦的寬度縮成手機：把電腦排的位置清掉
    for(const e of tree.querySelectorAll('.gout,.groot,[style*="margin-left"]')){ e.classList.remove('gout'); e.style.left = e.style.top = e.style.marginLeft = e.style.marginTop = ''; }
    tree.style.minWidth = tree.style.minHeight = ''; return;
  }
  // 先量最寬的一列到哪裡，直線放在那裡；再把每一列往右推：葉子的右緣靠齊直線，「之後」的小點壓在直線上
  const now = e=>!e.closest('.glater,.gaf,.gfree'), rows = [...tree.querySelectorAll('.glater')].filter(e=>now(e.parentElement));
  const leaves = [...tree.querySelectorAll('.gk > .gn, .gtree > .gn')].filter(e=>now(e) && !e.querySelector(':scope > .gk'));
  for(const e of [...rows, ...leaves]) e.style.marginLeft = '';
  // 直線右邊的（.gout）不佔左邊的高度：左邊由上往下緊密排，右邊自己排，不重疊，盡量靠近接出去的那一格
  const rest = rows.map(e=>e.querySelector(':scope > .grest')), behind = [...tree.querySelectorAll('.gaf')].filter(e=>now(e.parentElement)), out = [...rest, ...behind];
  for(const e of out){ e.classList.add('gout'); e.style.left = e.style.top = ''; }
  tree.style.minWidth = tree.style.minHeight = '';
  const o = tree.getBoundingClientRect(), right = e=>e.getBoundingClientRect().right-o.left;
  const at = [...rows.map(e=>{ const c = e.firstElementChild.getBoundingClientRect(); return [e, c.left+c.width/2-o.left]; }), ...leaves.map(e=>[e, right(e.firstElementChild)+GOAL_EDGE])];
  goalX = Math.max(...at.map(x=>x[1]), ...[...tree.querySelectorAll('.gp')].filter(now).map(e=>right(e)+GOAL_EDGE));
  for(const [e, x] of at) e.style.marginLeft = goalX-x+'px';
  const box = e=>{ const b = e.getBoundingClientRect(); return {l:b.left-o.left, r:b.right-o.left, t:b.top-o.top, h:b.height}; };
  const X = Math.max(goalX+GOAL_GAP-GOAL_EDGE, ...rows.map(e=>right(e.querySelector('.gcb'))+GOAL_GAP));   // 右邊的第一欄
  for(const e of rest) e.style.left = X-GOAL_GAP-box(e.parentElement).l+'px';
  for(const e of behind) e.style.left = Math.max(X, ...rest.filter(x=>e.parentElement.contains(x)).map(x=>box(x).r+GOAL_GAP))-box(e.parentElement).l+'px';
  const put = [];                                            // 一群一群排：會疊到的併成一群，整群放在平均起來最近的高度
  for(const it of out.map(e=>{ const p = box(e.parentElement), h = box(e).h; return {e, p, h, y:p.t+p.h/2-h/2}; }).sort((a,b)=>a.y+a.h/2-b.y-b.h/2)){
    let g = {it:[[it, 0]], sum:it.y, h:it.h}; const top = g=>Math.max(34, g.sum/g.it.length);
    while(put.length && top(put.at(-1))+put.at(-1).h+14 > top(g)){
      const a = put.pop(), d = a.h+14; g = {it:[...a.it, ...g.it.map(([x, y])=>[x, y+d])], sum:a.sum+g.sum-d*g.it.length, h:d+g.h};
    }
    g.top = top(g); put.push(g);
  }
  for(const g of put) for(const [x, y] of g.it) x.e.style.top = g.top+y-x.p.t+'px';
  // 要等好幾個的：一定畫在它們全部的右邊，線才不會倒著彎回來
  for(let i=0, ch=true; ch && i<30; i++){
    ch = false; const K = new Map([...tree.querySelectorAll('.gout [data-k]')].map(e=>[e.dataset.k, e]));
    for(const [p, q, , end] of goalEdges){
      const e = end && K.get(q); if(!e) continue;
      const r = Math.max(...(p[0]==='@' ? goalTail.get(+p.slice(1))||[] : [p]).map(k=>K.get(k)).filter(Boolean).map(x=>box(x).r)), d = r+GOAL_GAP-box(e).l;
      if(d<=1 || !Number.isFinite(d)) continue;
      let x = e; while(x.parentElement && !x.parentElement.matches('.gaf,.gst')) x = x.parentElement;
      x.style.marginLeft = (parseFloat(x.style.marginLeft)||0)+d+'px'; ch = true;
    }
  }
  tree.style.minWidth = 'max(100%,'+Math.max(goalX+240, ...out.map(e=>box(e).r+30))+'px)';
  tree.style.minHeight = 'max(100%,'+Math.max(0, ...put.map(g=>g.top+g.h+18))+'px)';
  tree.style.setProperty('--x', goalX+'px');
  // 「＋ 新增」不要被放在左邊的空格子蓋住：往下讓
  const add = tree.querySelector('.groot');
  if(add){
    add.style.marginTop = ''; const g = box(add), W = add.offsetWidth;
    const low = [...tree.querySelectorAll('.gfree')].map(box).filter(b=>b.l<g.l+W && b.r>g.l && b.t+b.h>g.t-8).sort((a, b)=>a.t-b.t).reduce((y, b)=>b.t<y+g.h+8 ? Math.max(y, b.t+b.h+12) : y, g.t);
    if(low>g.t) add.style.marginTop = low-g.t+'px';
  }
  tree.classList.toggle('only', !!layout.gNow);
  const pos = new Map();
  for(const e of tree.querySelectorAll('[data-k]')){ const r = e.getBoundingClientRect(); pos.set(e.dataset.k, {l:r.left-o.left, r:r.right-o.left, y:(r.top+r.bottom)/2-o.top, out:!!e.closest('.gout')}); }
  let h = '';
  const E = goalEdges.flatMap(([p, ...x])=>p[0]==='@' ? (goalTail.get(+p.slice(1))||[]).map(t=>[t, ...x]) : [[p, ...x]]);
  for(const [p, q, col, end, free, dim] of E){
    const a = pos.get(p), b = pos.get(q); if(!a || !b) continue;
    if(free){ h += '<path d="'+goalCurve(a.r, a.y, b.l, b.y)+'" stroke="'+col+'" opacity=".6"/>'; continue; }
    // 彎的部分只在兩欄中間的空隙，其他都走直的，線才不會穿過別格
    const late = end || (!a.out && b.out), x0 = late ? Math.max(a.r, b.l-GOAL_GAP) : a.r, x1 = late ? b.l : Math.min(b.l, a.r+GOAL_GAP), m = (x0+x1)/2;
    h += '<path d="M'+a.r+' '+a.y+'H'+x0+'C'+m+' '+a.y+' '+m+' '+b.y+' '+x1+' '+b.y+'H'+b.l+'" stroke="'+col+'" opacity=".5"'+(dim ? ' stroke-dasharray="2 5"' : '')+'/>';
  }
  tree.querySelector(':scope > svg').innerHTML = h;
}

/* ---- 一個目標的內容 ---- */
function openGoal(id){ goalOpen = id; $('goalPop').hidden = false; renderGoalPop(); if(!isMob() || !goalBy(id).t) $('gName').focus(); }
function closeGoal(){
  const n = goalBy(goalOpen); goalOpen = null; $('goalPop').hidden = true; document.activeElement?.blur();
  if(n){
    n.links = n.links.filter(l=>l.u);
    if(goalFresh===n.id && !n.t && !n.links.length && !goalKids(n.id).length) goalDel(n);   // 剛新增又沒寫字的就不留
    goalFresh = null;
  }
  docFlush(); save(); renderLife();
}
function goalOptions(ok, first){
  return '<option value="">'+first+'</option>'+goalKids(null).map(r=>{
    const walk = (n, d)=>(ok(n) ? '<option value="'+n.id+'">'+'　'.repeat(d)+esc(goalName(n))+'</option>' : '')+goalKids(n.id).map(k=>walk(k, d+1)).join('');
    return walk(r, 0);
  }).join('');
}
/* ---- 排進時間表 ----
   時間表的格子裡放的是任務，所以每個排進去的目標會有一個連動的任務 t.goal = 目標 id（每份時間表各一個）
   t.gn／t.gd／t.gg = 上次同步時的名字、任務完成、目標完成：哪邊跟上次不一樣，就是哪邊剛改過 */
function goalTask(n){
  let t = db.tasks.find(t=>t.goal===n.id);
  if(!t) db.tasks.push(t = {id:db.nextId++, done:false, order:endOrder(2), name:goalName(n), level:2, dlEv:null, dl:null, spent:0, est:null, groups:[], ico:null, short:null, after:[], afterEvs:[], afterAt:null, goal:n.id, gn:n.t, gd:false, gg:goalDone(n)});
  else if(t.done && !goalDone(n)) t.done = t.gd = false;     // 每天做的：上次打勾完成了，再排一次就重新打開
  return t;
}
function goalSync(){                                         // 每次存檔前（主程式的 save）
  let ch = false; const td = todayStr();
  for(const t of db.tasks){
    if(t.goal==null) continue;
    const n = goalBy(t.goal); if(!n || goalMark(n)){ for(const k of ['goal','gn','gd','gg']) delete t[k]; continue; }
    if(n.t!==t.gn){ t.gn = n.t; if(n.t) t.name = n.t; ch = true; }
    if(!!t.done!==t.gd){                                     // 任務打勾 → 目標完成；每天做的只算今天
      t.gd = !!t.done; ch = true;
      if(n.rep && !n.done){ if(goalTicked(n, td)!==t.gd) goalTick(n, td); }
      else if(!goalKids(n.id).length){ if(t.gd) n.done ||= td; else delete n.done; }
    } else if(goalDone(n)!==t.gg){ t.done = t.gd = goalDone(n); if(t.done) clearFutureOf(t.id); ch = true; }
    t.gg = goalDone(n);
  }
  if(ch) queueMicrotask(render);
}
// 接下來排在哪幾格
function goalCells(n){
  const t = db.tasks.find(t=>t.goal===n.id), td = todayStr(); if(!t) return [];
  return Object.keys(db.assign).filter(k=>k>=td && cellTasks(k).includes(t.id)).sort();
}
const goalSlots = date => { const now = nowIdx()%STRIDE; return layoutAt(date).map((x, i)=>'<option value="'+i+'"'+(date===todayStr() && i===now ? ' selected' : '')+'>'+rangeText(x)+'</option>').join(''); };
function renderGoalPop(){
  if(goalOpen==null) return;
  const n = goalBy(goalOpen); if(!n){ goalOpen = null; $('goalPop').hidden = true; return; }
  const sub = goalSub(n), up = goalUp(n);
  const btn = (a, ic, txt, tip, on)=>'<button class="gbtn'+(on?' on':'')+'" data-e="'+a+'"'+(on==null ? '' : ' aria-pressed="'+!!on+'"')+' title="'+tip+'">'+icon(ic)+txt+'</button>';
  const row = (name, body)=>'<div class="gline"><span class="glab">'+name+'</span>'+body+'</div>';
  const x = (a, i, tip)=>'<button class="ib" data-e="'+a+'" data-v="'+i+'" title="'+tip+'">'+icon('x')+'</button>';
  $('goalBox').innerHTML = '<input id="gName" data-e="t" placeholder="目標名字" value="'+esc(n.t)+'">'
    + '<div class="gbtns">'+(goalMark(n) ? '' : btn('done', 'checkc', n.rep ? '整個完成' : '完成', n.rep ? '不用再每天做了' : '做完了', !!n.done)+btn('rep', 'repeat', '每天做', '每天重新打勾', !!n.rep))
      + (n.after.length && !sub[1] ? btn('mark', 'join', '只是標註', '不是要做的事，只是「前面這幾個都做完」的名字；都做完就自動完成', !!n.mark) : '')
      + (n.p!=null && !goalMark(n) && !goalLoose(n) && !goalDone(n) ? btn('now', 'check', '現在要做', '關掉 = 之後再做', goalState(n)==='now') : '')
      + (n.xy ? btn('top', 'tree', '變成最上層', '變成和其他最上層的目標同一級') : '')+'</div>'
    + row('屬於', '<select data-e="p">'+goalOptions(x=>!sub.includes(x), n.xy ? '（還沒接上）' : '（最上層）')+'</select>')
    + row('要先完成', '<span class="gchips">'+n.after.map(id=>'<button class="chip" data-e="unafter" data-v="'+id+'" title="移除">'+esc(goalName(goalBy(id)))+' ×</button>').join('')
      + '<select data-e="after">'+goalOptions(x=>!up.includes(x) && !n.after.includes(x.id) && !goalDone(x) && !goalLoops(n, x), n.after.length ? '再加一個…' : '不用等，現在就能做')+'</select></span>')
    + (goalMark(n) || goalDone(n) ? '' : row('時間表', '<span class="gchips">'+goalCells(n).map(k=>{ const [d, s] = k.split('|'); return '<button class="chip" data-e="unplan" data-v="'+k+'" title="從時間表移除">'+label(d)+' '+sName(d, +s)+' ×</button>'; }).join('')
      + '<input type="date" id="gDay" value="'+todayStr()+'" min="'+todayStr()+'" max="2999-12-31"><select id="gSlot">'+goalSlots(todayStr())+'</select>'+btn('plan', 'calendar', '排進去', '排進時間表的這一格')+'</span>'))
    + n.links.map((l, i)=>row('連結', '<input data-e="ln" data-v="'+i+'" placeholder="顯示的名字" value="'+esc(l.n||'')+'"><input type="url" data-e="lu" data-v="'+i+'" placeholder="https://" value="'+esc(l.u)+'">'+x('unlink', i, '移除連結'))).join('')
    + '<div class="gbtns">'+btn('link', 'link', '加連結', '加一個網址')+(goalMark(n) ? '' : btn('add', 'plus', '加下一層', '在這個目標裡面加一個小目標'))+((n.p!=null || n.xy) && !goalDone(n) ? btn('next', 'toend', '加後續', '做完這個之後要做的') : '')+'</div>'
    + '<div class="gbtns end">'+btn('del', 'trash', '刪除', '刪除這個目標')+'<span class="spacer"></span><button class="primary" data-e="close" title="Enter 或 Esc">好了</button></div>';
  $('goalBox').querySelector('[data-e=p]').value = n.p ?? '';
}
function goalEdit(e, a, v){
  const n = goalBy(goalOpen); if(!n) return;
  if(a==='close') return closeGoal();
  if(a==='add'){ const p = n.id; closeGoal(); if(goalBy(p)) addGoal(p); return; }
  if(a==='next'){ const id = n.id; closeGoal(); if(goalBy(id)) addNext([goalBy(id)]); return; }
  if(a==='del'){
    const c = goalSub(n).length-1; if(c && !confirm('刪除「'+goalName(n)+'」和底下 '+c+' 個？')) return;
    goalDel(n); return closeGoal();
  }
  if(a==='plan'){ const d = $('gDay').value; if(!d || !$('gDay').validity.valid) return; addTask(d+'|'+$('gSlot').value, goalTask(n).id); save(); render(); return renderGoalPop(); }
  if(a==='unplan'){ const t = db.tasks.find(t=>t.goal===n.id); if(t) removeTask(v, t.id); save(); render(); return renderGoalPop(); }
  if(a==='done'){ if(n.done) delete n.done; else n.done = todayStr(); }
  else if(a==='mark'){ if(n.mark) delete n.mark; else { n.mark = true; delete n.rep; delete n.done; delete n.now; } }
  else if(a==='now') goalSetNow(n, goalState(n)!=='now');
  else if(a==='rep'){ if(n.rep) delete n.rep; else n.rep = true; }
  else if(a==='after'){ if(v) goalAfter(n, [...n.after, +v].map(goalBy)); }
  else if(a==='unafter') n.after = n.after.filter(id=>id!==+v);
  else if(a==='top') goalMove(n, null, 'in');
  else if(a==='p') goalMove(n, v ? goalBy(+v) : null, 'in');
  else if(a==='link') n.links.push({n:'', u:''});
  else if(a==='unlink') n.links.splice(+v, 1);
  else return;
  save(); renderLife();
  renderGoalPop();
  if(a==='link') [...$('goalBox').querySelectorAll('[data-e=lu]')].at(-1).focus();
}
function nameJoin(w){                                         // 幫 0/3 的小圓圈取名字：變成一個標註，後面的改接在它後面
  const deps = w.split(',').map(x=>goalBy(+x)), at = deps.find(d=>d.p!=null), L = db.goals.list; if(!at) return;
  const l = L.filter(k=>!goalMark(k) && [...k.after].sort().join()===w), n = goalNew(at.p); n.mark = true; n.after = deps.map(d=>d.id);
  for(const k of l) k.after = [n.id];
  L.splice(L.indexOf(n), 1); L.splice(L.indexOf(l[0]), 0, n);
  renderMap(); openGoal(n.id); goalFresh = n.id;
}
function addNext(L, xy, mark){                                     // 做完 L 之後的新目標（L 都還沒接上的話，它也先放在旁邊）
  const on = L.find(x=>x.p!=null), n = goalNew(on ? on.p : null); if(!on) n.xy = xy || [L[0].xy[0]+190, L[0].xy[1]];
  if(mark) n.mark = true;
  goalAfter(n, L); goalPick([]);
  layout.gFold = goalFold().filter(x=>x!==goalBy(n.id).p); renderMap(); openGoal(n.id); goalFresh = n.id;
}
function addGoal(p){ const n = goalNew(p); if(p!=null) layout.gFold = goalFold().filter(x=>x!==p); renderMap(); openGoal(n.id); goalFresh = n.id; }
function addFree(x, y){                                      // 空格子：先放著，之後再拉線
  const n = goalNew(null); n.xy = [Math.round(x-goalX), Math.round(y)]; save(); renderLife(); goalPick([n.id]);
}

function renderGoals(){ renderToday(); renderMap(); renderPet(); if(!$('goalBox').contains(document.activeElement) || !document.activeElement.matches('input')) renderGoalPop(); }

function initGoals(){
  const act = e=>{
    const b = e.target.closest('[data-g]'); if(!b) return;
    const a = b.dataset.g, id = +b.closest('[data-id]')?.dataset.id, n = goalBy(id);
    if(a==='root') return addGoal(null);
    if(a==='save') return goalExport();
    if(a==='file') return $('gFile').click();
    if(a==='name') return nameJoin(b.dataset.w);
    if(a==='peek'){ layout.gNow = false; saveLayout(); renderMap(); return m.querySelector('.gp[data-id="'+b.dataset.to+'"]')?.scrollIntoView({block:'center', inline:'center', behavior:'smooth'}); }
    if(!n) return;
    if(a==='end'){ n.done = todayStr(); save(); return renderLife(); }
    if(a==='open' && (e.ctrlKey || e.metaKey || e.shiftKey)){ const x = new Set(goalSel); x.delete(id) || x.add(id); return goalPick(x); }
    if(a==='open') return openGoal(id);
    if(a==='add') return addGoal(id);
    if(a==='next') return addNext([n]);
    if(a==='fold'){ const f = goalFold(); layout.gFold = f.includes(id) ? f.filter(x=>x!==id) : [...f, id]; saveLayout(); return renderMap(); }
    if(a==='tick'){ goalTick(n, todayStr()); save(); renderLife(); }
    if(a==='fail'){ goalFail(n, todayStr()); save(); renderLife(); }
  };
  $('goals').addEventListener('click', act);
  $('gJoin').onclick = ()=>addNext(goalPicked(), null, true);
  $('gFree').onclick = ()=>{ const t = m.querySelector('.gtree'); if(!t) return addGoal(null); const o = t.getBoundingClientRect(), r = m.getBoundingClientRect(); addFree(Math.max(goalX+40, r.left-o.left+r.width*.6), r.top-o.top+50); };
  $('gNow').onclick = ()=>{ layout.gNow = !layout.gNow; saveLayout(); renderMap(); };
  $('gFoldAll').onclick = ()=>{ layout.gFold = goalFold().length ? [] : db.goals.list.filter(n=>n.p!=null && goalKids(n.id).length).map(n=>n.id); saveLayout(); renderMap(); };
  $('gFile').onchange = async e=>{ const f = e.target.files[0]; e.target.value = ''; if(f) goalRead(await f.text()); };

  const box = $('goalBox');
  $('goalPop').onclick = e=>{
    if(e.target.id==='goalPop') return closeGoal();
    const b = e.target.closest('button[data-e]'); if(b) goalEdit(e, b.dataset.e, b.dataset.v);
  };
  box.addEventListener('change', e=>{ if(e.target.id==='gDay'){ if(e.target.value) $('gSlot').innerHTML = goalSlots(e.target.value); return; } if(e.target.id==='gSlot') return; if(e.target.matches('select')) goalEdit(e, e.target.dataset.e, e.target.value); });
  box.addEventListener('input', e=>{
    const n = goalBy(goalOpen), {e:a, v} = e.target.dataset; if(!n) return;
    if(a==='t') n.t = e.target.value; else if(a==='ln') n.links[v].n = e.target.value; else if(a==='lu') n.links[v].u = e.target.value.trim(); else return;
    docSoon(); renderToday(); renderMap();
  });
  box.addEventListener('keydown', e=>{ if(e.key==='Enter' && !e.isComposing && e.target.matches('input')){ e.preventDefault(); closeGoal(); } });

  // 拖曳：放在別的目標：上下緣或兩格中間 = 換順序，右半邊 = 接在它後面（做完它才做），左半邊 = 放進去；直線左邊的不會變成「之後」：有下一層的 = 放進去，沒有的 = 換順序；直線右邊 = 接在那一列後面
  const m = $('gMap'), clear = ()=>m.querySelectorAll('.d-in,.d-up,.d-down,.d-next,.d-top').forEach(x=>x.classList.remove('d-in','d-up','d-down','d-next','d-top'));
  // 放在哪：{el, to, how, tip}。tip = 拖的時候跟著滑鼠的字，先說放開會怎樣
  const q = n => '「'+goalName(n)+'」', kids = p => p.parentElement.querySelector(':scope > .gk');
  const inTop = x=>{ const add = m.querySelector('.groot')?.getBoundingClientRect().left, R = [...m.querySelectorAll('.gp.root,.groot')].map(p=>p.getBoundingClientRect()).filter(r=>r.left<add+9).map(r=>r.right); return !!R.length && x<=Math.max(...R); };   // 最上層那一欄
  const spot = e=>{
    const D = goalMoving(), p = e.target.closest('.gp'); if(!D.length) return null;
    const own = D.flatMap(goalSub);
    const next = (el, to, w)=>{                              // 接在後面；放在選到的那幾個上面 = 全部做完之後
      const S = goalPicked(), deps = w || (S.length>1 && S.includes(to) ? S : [to]);
      if(deps.some(d=>own.includes(d) || (!w && goalDone(d)) || D.some(n=>goalUp(n).includes(d) ? d.p==null : goalLoops(n, d)))) return null;
      return {el, deps:deps.map(d=>d.id), how:'next', tip:deps.length>1 ? '這 '+deps.length+' 個都做完之後' : '做完'+q(deps[0])+'之後'};
    };
    const dot = e.target.closest('.gdot'); if(dot) return next(dot, null, dot.dataset.w.split(',').map(x=>goalBy(+x)));
    const over = p && goalBy(+p.dataset.id);                 // 還沒接上的格子：在空白處就只是搬位置
    if(D.every(n=>n.xy) && (!p || own.includes(over))){      // 拉到最左邊那一欄 = 變成最上層
      if(e.target.closest('.groot') || inTop(e.clientX)) return {el:m.querySelector('.groot'), how:'top', tip:'變成最上層的目標'};
      return {el:tip, how:'free', tip:'放在這裡'};
    }
    const left = el=>!el.closest('.gout,.gfree');             // 直線左邊 = 現在要做的
    const pre = el=>left(el) && D.some(n=>n.p!=null && goalState(n)!=='now') ? '現在做，' : '';
    const side = (el, to, up)=>({el, to, how:up?'up':'down', tip:pre(el)+'排在'+q(to)+(up?'上面':'下面')});
    if(p){
      const to = goalBy(+p.dataset.id), r = p.getBoundingClientRect(), y = (e.clientY-r.top)/r.height; if(own.includes(to)) return null;
      const S = goalPicked(), all = S.length>1 && S.includes(to);
      if(!to.xy && (y<.28 || y>.72 || (left(p) && !all && !goalKids(to.id).length))) return side(p, to, y<.5);
      if(left(p) && !all) return {el:p, to, how:'in', now:true, tip:pre(p)+'放進'+q(to)+'裡面'};
      return goalMark(to) || (e.clientX-r.left)/r.width>.5 ? next(p, to) : {el:p, to, how:'in', tip:'放進'+q(to)+'裡面'};
    }
    // 上下兩格中間的空隙：看離哪一格近
    let near = null, best = 40;
    for(const g of m.querySelectorAll('.gp')){
      const r = g.getBoundingClientRect(), d = Math.max(r.top-e.clientY, e.clientY-r.bottom); if(e.clientX<r.left-20 || e.clientX>r.right+8 || d>=best) continue;
      const to = goalBy(+g.dataset.id); if(!own.includes(to) && !to.xy){ best = d; near = side(g, to, e.clientY<r.top); }
    }
    if(near) return near;
    const tree = m.querySelector('.gtree'); if(!tree || layout.gNow) return null;
    const late = e.clientX-tree.getBoundingClientRect().left > goalX;
    if(late){                                                // 直線右邊：接在同一列的葉子後面
      const row = [...tree.querySelectorAll('.gk > .gn')].find(g=>{ const r = g.getBoundingClientRect(); return e.clientY>=r.top-4 && e.clientY<=r.bottom+4 && !g.closest('.glater,.gaf,.gfree') && !kids(g.firstElementChild); });
      const t = row && next(row.firstElementChild, goalBy(+row.firstElementChild.dataset.id)); if(t) return t;
    }
    const L = D.filter(n=>n.p!=null && !goalLoose(n) && !goalDone(n) && !goalMark(n) && late===(goalState(n)==='now')); if(!L.length) return null;
    return {el:tree.querySelector(late ? '.gz.late' : '.gz.now'), how:'line', late, ids:L.map(n=>n.id), tip:late ? '之後再做' : '現在就能做'};
  };
  const tip = $('gTip'), say = (e, t)=>{ tip.hidden = !t; if(t){ const c = goalMoving().length; tip.textContent = t.tip+(c>1 && !wiring ? '（'+c+' 個）' : ''); tip.style.left = Math.min(e.clientX+14, innerWidth-tip.offsetWidth-8)+'px'; tip.style.top = e.clientY+18+'px'; } };
  m.addEventListener('dragstart', e=>{ const p = e.target.closest?.('.gp'); if(!p) return; if(wiring) return e.preventDefault(); goalDrag = +p.dataset.id; grab = [e.clientX+m.scrollLeft, e.clientY+m.scrollTop]; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', '');
    const ids = goalMoving().filter(n=>!goalMark(n) && !goalDone(n)).map(n=>n.id); if(ids.length) gDrag = {kind:'goal', ids, from:null};   // 也可以放到旁邊的時間表
  });
  m.addEventListener('dragover', e=>{ clear(); const t = spot(e); say(e, t); if(t){ e.preventDefault(); e.dataTransfer.dropEffect = 'move'; t.el.classList.add('d-'+t.how); } });
  m.addEventListener('drop', e=>{
    const t = spot(e), ids = t?.ids || goalMoving().map(n=>n.id); goalDrag = null; clear(); tip.hidden = true; if(!t) return;
    e.preventDefault();
    if(t.how==='down') ids.reverse();                        // 一個一個插在同一個下面：倒著插，順序才不會反
    const to = t.to?.id;                                     // 每次都重新找：goalTry 復原時 db.goals 會換掉
    for(const id of ids){
      const n = goalBy(id);
      if(t.how==='free'){ n.xy = [Math.round(n.xy[0]+e.clientX+m.scrollLeft-grab[0]), Math.max(0, Math.round(n.xy[1]+e.clientY+m.scrollTop-grab[1]))]; continue; }
      if(t.how==='top'){ goalMove(n, null, 'in'); continue; }
      if(t.how==='next'){ goalAfter(n, t.deps.map(goalBy)); continue; }
      if(t.how==='line'){ goalSetNow(n, !t.late); continue; }      // 過線：只換現在／之後
      if(t.how==='up' || t.how==='down'){ goalBeside(n, goalBy(to), t.how); continue; }
      goalMove(n, goalBy(to), t.how); if(t.now && goalState(goalBy(to))==='now') goalSetNow(goalBy(id), true);
    }
    save(); renderLife();
  });
  m.addEventListener('dragend', ()=>{ goalDrag = null; clear(); tip.hidden = true; });
  m.addEventListener('dragleave', e=>{ if(!m.contains(e.relatedTarget)){ clear(); tip.hidden = true; } });
  // 拉線：按住 ＋（放進裡面）或右邊的小點（做完之後）拉到另一格；放在空白處 = 在那邊新增一個；已經連著的再拉一次 = 拿掉
  let wiring = false, grab = [0, 0];
  const wire = (n, how, e)=>{
    const el = document.elementFromPoint(e.clientX, e.clientY), p = el?.closest('.gp'); if(!m.contains(el)) return null;
    if(!p) return {how:'new', tip:'新增：'+(how==='add' ? q(n)+'裡面' : '做完'+q(n)+'之後')};
    const to = goalBy(+p.dataset.id), no = {el:p, tip:'不能接在這裡'}; if(to===n) return null;
    if(how==='add') return goalUp(n).includes(to) || to.p===n.id ? no : {el:p, to, how:'in', tip:q(to)+'放進'+q(n)+'裡面'};
    if(to.after.includes(n.id)) return {el:p, to, how:'cut', tip:'拿掉這條線'};
    if((to.p==null && !to.xy) || (goalUp(to).includes(n) ? n.p==null : goalLoops(to, n))) return no;
    return {el:p, to, how:'next', tip:'做完'+q(n)+'之後，才做'+q(to)};
  };
  m.addEventListener('pointerdown', e=>{
    const b = e.target.closest('.gadd'), tree = m.querySelector('.gtree'); if(!b || e.button || isMob()) return;
    const id = +b.closest('.gp').dataset.id, how = b.dataset.g, r = b.closest('.gp').getBoundingClientRect(), o = tree.getBoundingClientRect(), x0 = r.right-o.left, y0 = (r.top+r.bottom)/2-o.top, sx = e.clientX, sy = e.clientY;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('stroke', 'var(--accent)'); path.setAttribute('stroke-width', 2.5);
    let moved = false; wiring = true;
    const move = e=>{
      if(!moved && Math.hypot(e.clientX-sx, e.clientY-sy)<5) return;
      if(!moved){ moved = true; tree.querySelector(':scope > svg').append(path); }
      const o = tree.getBoundingClientRect(), t = wire(goalBy(id), how, e); path.setAttribute('d', goalCurve(x0, y0, e.clientX-o.left, e.clientY-o.top));
      clear(); if(t?.how && t.el) t.el.classList.add('d-in'); say(e, t);
    };
    const end = e=>{
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      path.remove(); clear(); tip.hidden = true; setTimeout(()=>{ wiring = false; }, 0);
      const n = goalBy(id), t = moved && e.type==='pointerup' && n && wire(n, how, e); if(!t || !t.how) return;
      const o = tree.getBoundingClientRect();
      if(t.how==='new') return how==='add' ? addGoal(id) : addNext([n], [Math.round(e.clientX-o.left-goalX), Math.round(e.clientY-o.top-14)]);
      if(t.how==='in'){ goalMove(t.to, n, 'in'); layout.gFold = goalFold().filter(x=>x!==id); }
      else if(t.how==='cut') t.to.after = t.to.after.filter(x=>x!==id);
      else goalAfter(t.to, [...goalDeps(t.to), n]);
      save(); renderLife();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  m.addEventListener('dblclick', e=>{                        // 空白處點兩下：放一個空格子
    const tree = m.querySelector('.gtree'); if(!tree || isMob() || e.target.closest('.gp,.gcb,.gdot,.gpeek,button,a')) return;
    if(inTop(e.clientX)) return addGoal(null);               // 最左邊那一欄：直接新增最上層的
    const o = tree.getBoundingClientRect(); addFree(e.clientX-o.left-12, e.clientY-o.top-14);
  });
  // 框選：在空白處按住拉一個框；點一下空白處或 Esc 取消，Ctrl+點 加減一個，Delete 刪掉選到的
  m.addEventListener('pointerdown', e=>{
    const tree = m.querySelector('.gtree');
    if(e.button || isMob() || !tree || e.target.closest('.gp,.gcb,button,a') || e.offsetX>e.target.clientWidth && e.target===m || e.offsetY>e.target.clientHeight && e.target===m) return;
    e.preventDefault(); document.activeElement?.blur?.();
    const at = e=>{ const o = tree.getBoundingClientRect(); return [e.clientX-o.left, e.clientY-o.top]; }, [x0, y0] = at(e), keep = e.ctrlKey || e.metaKey || e.shiftKey ? [...goalSel] : [];
    const band = document.createElement('div'); band.id = 'gBand'; let moved = false;
    const move = e=>{
      const r = m.getBoundingClientRect(), edge = (v, a, b)=>v<a+24 ? -14 : v>b-24 ? 14 : 0;
      if(moved) m.scrollBy(edge(e.clientX, r.left, r.right), edge(e.clientY, r.top, r.bottom));
      const [x, y] = at(e); if(!moved && Math.hypot(x-x0, y-y0)<5) return;
      if(!moved){ moved = true; tree.append(band); }
      const l = Math.min(x, x0), t = Math.min(y, y0), w = Math.abs(x-x0), h = Math.abs(y-y0), o = tree.getBoundingClientRect();
      band.style.cssText = 'left:'+l+'px;top:'+t+'px;width:'+w+'px;height:'+h+'px';
      goalPick([...keep, ...[...tree.querySelectorAll('.gp')].filter(p=>{ const b = p.getBoundingClientRect(); return b.right-o.left>l && b.left-o.left<l+w && b.bottom-o.top>t && b.top-o.top<t+h; }).map(p=>+p.dataset.id)]);
    };
    const end = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); band.remove(); if(!moved) goalPick(keep); };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  document.addEventListener('keydown', e=>{
    if($('goals').hidden || layout.page || !goalSel.size || !$('goalPop').hidden || e.target.closest?.('input,textarea,select')) return;
    if(e.key==='Escape' || e.key==='Delete') e.stopImmediatePropagation();   // 時間表也有選取，不要兩邊一起刪
    if(e.key==='Escape') goalPick([]);
    else if(e.key==='Delete'){
      const L = db.goals.list.filter(n=>goalSel.has(n.id)), c = new Set(L.flatMap(goalSub)).size;
      if(!confirm('刪除選到的 '+c+' 個目標（包含底下的）？')) return;
      for(const n of L) if(goalBy(n.id)) goalDel(n);
      goalPick([]); save(); renderLife();
    }
  });
  initPet();
  // 點到別的地方就取消選取（時間表在旁邊，Delete 才不會刪錯）
  document.addEventListener('pointerdown', e=>{ if(goalSel.size && !e.target.closest?.('#goals,#goalPop')) goalPick([]); }, true);
  new ResizeObserver(drawLines).observe(m);
}
