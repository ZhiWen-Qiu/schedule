/* ===== 寵物 =====（目標頁角落的小惡魔，完成越多長越大；做太少會餓，餓太多天會死掉、要重養）
   分數是從目標算出來的：每日目標打勾一次 +1，完成一個目標 +5，取消打勾會扣回來
   吃飽 = 當天要確認的做到一半。連續 PET_LIFE 天沒吃飽就死掉（今天還沒過完，不算）；蛋不會餓
   db.goals.pet = {name, kept, last, prev, base, dead}
   - kept：已經刪掉的目標賺過的分數，整理目標不會讓牠縮水
   - last：最後一次吃飽的日期（prev：再前一次，今天取消打勾時退回去）
   - dead：死掉了，等人按「重新養」；base：重養時的總分，從那之後才算新的那隻的
   位置存在 layout.pet = [離右邊, 離下面]，每台裝置各自記 */
const PET_STAGES = [[0,'惡魔蛋'],[5,'快破殼了'],[15,'惡魔寶寶'],[60,'小惡魔'],[200,'惡魔少年'],[600,'大惡魔'],[1500,'魔王']];
const PET_LIFE = 5;
function petTotal(){                                         // 所有賺過的分數
  const g = db.goals; let s = g.pet?.kept||0;
  for(const k in g.log) s += g.log[k].length;
  for(const n of g.list) if(n.done && !goalMark(n)) s += 5;
  return s;
}
const petPoints = () => Math.max(0, petTotal()-(db.goals.pet?.base||0));
const petStage = p => PET_STAGES.findLastIndex(s=>p>=s[0]);
const petNeed = c => Math.ceil(c.all/2);                     // 今天做到幾個算吃飽
// 整天沒吃飽的有幾天（今天不算）
function petMissed(){
  const l = db.goals.pet?.last; if(!l || !petStage(petPoints())) return 0;
  return Math.max(0, Math.round((Date.parse(todayStr())-Date.parse(l))/864e5)-1-(goalAsks().length ? 1 : 0));   // 昨天的還可以補選：先不算
}
const petDead = () => !!db.goals.pet?.dead || petMissed()>=PET_LIFE;
// 每次存檔前記下今天有沒有吃飽（主程式的 save 會呼叫，跟那次修改算同一步，復原時一起退回去）
function petKeep(){
  if(!db.goals?.list) return;
  const p = db.goals.pet ||= {}, td = todayStr(), c = goalToday();
  goalRoll();
  // 昨天補選到一半以上：算昨天有吃飽
  const y = addDays(td, -1), ids = goalAskIds(), one = db.goals.list.filter(n=>n.done===y).length;
  if(!p.dead && p.last && p.last!==y && ids.length && ids.filter(id=>db.goals.log[y]?.includes(id)).length+one>=Math.ceil((ids.length+one)/2)){
    if(p.last<y) p.last = y; else if(p.last===td && (p.prev||'')<y) p.prev = y;
  }
  if(petDead()){ p.dead ||= td; return; }
  if(!p.last || !petStage(petPoints())) p.last = p.prev = addDays(td, -1);
  if(c.ok>=petNeed(c)){ if(p.last!==td){ p.prev = p.last; p.last = td; } }
  else if(p.last===td) p.last = p.prev || addDays(td, -1);
}
function petAgain(){
  const p = db.goals.pet ||= {}; delete p.dead; delete p.last; delete p.prev; p.base = petTotal();
  petSeen = null; save(); renderLife();
}
function petMood(){
  if(petDead()) return 'dead';
  const c = goalToday(), m = petMissed();
  if(c.all && c.ok>=c.all) return 'happy';
  if(c.ok>=petNeed(c)) return 'ok';
  return m>=3 ? 'weak' : m ? 'hungry' : c.ok ? 'ok' : 'sleep';
}

/* ---- 畫 ---- */
const PET_INK = '#2a2433', PET_EDGE = '#a48fd0', PET_RED = '#e5405e';
function petFace(mood, y, d){
  const L = 60-d, R = 60+d, line = 'fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"';
  let h = '';
  if(mood==='sleep') h = '<path d="M'+(L-6)+' '+y+'q6 5 12 0M'+(R-6)+' '+y+'q6 5 12 0" '+line+'/>';
  else if(mood==='happy') h = '<path d="M'+(L-6)+' '+(y+3)+'q6 -9 12 0M'+(R-6)+' '+(y+3)+'q6 -9 12 0" '+line+'/>';
  else{
    const sad = mood==='hungry' || mood==='weak';
    const eye = x=>'<ellipse cx="'+x+'" cy="'+y+'" rx="7" ry="8" fill="#fff"/><ellipse cx="'+x+'" cy="'+(y+(sad?2:1))+'" rx="4.6" ry="5.4" fill="'+PET_RED+'"/><ellipse cx="'+x+'" cy="'+(y+(sad?2:1))+'" rx="2.4" ry="3.4" fill="#1a1520"/><circle cx="'+(x+2)+'" cy="'+(y-2.4)+'" r="2" fill="#fff"/>';
    h = '<g class="peteye">'+eye(L)+eye(R)+'</g>';
    if(sad) h += '<path d="M'+(L-8)+' '+(y-9)+'l12-4M'+(R+8)+' '+(y-9)+'l-12-4" stroke="'+PET_EDGE+'" stroke-width="2.4" stroke-linecap="round"/>';
    if(mood==='weak') h += '<path d="M'+(L-5)+' '+(y+8)+'q-4 6 0 8q4-2 0-8zM'+(R+5)+' '+(y+8)+'q-4 6 0 8q4-2 0-8z" fill="#7cc8ff"/>';
  }
  h += '<ellipse cx="'+(L-7)+'" cy="'+(y+10)+'" rx="4.6" ry="2.8" fill="#ff7f9c" opacity=".7"/><ellipse cx="'+(R+7)+'" cy="'+(y+10)+'" rx="4.6" ry="2.8" fill="#ff7f9c" opacity=".7"/>';
  const m = y+10, fang = '<path d="M62 '+(m+.6)+'l2.6 4.4 2-5z" fill="#fff"/>';
  if(mood==='happy') h += '<path d="M52 '+(m-1)+'q8 13 16 0z" fill="'+PET_RED+'"/>'+fang;
  else if(mood==='hungry' || mood==='weak') h += '<path d="M54 '+(m+4)+'q3-5 6-2t6-2" '+line+'/>'+(mood==='hungry' ? '<path d="M67 '+(m+3)+'q-3 6 0 8q3-2 0-8z" fill="#7cc8ff"/>' : '');
  else h += '<path d="M54 '+m+'q6 5 12 0" '+line+'/>'+(mood==='sleep' ? '' : fang);
  return h;
}
function petSvg(stage, mood){
  const O = 'stroke="'+PET_EDGE+'" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"', body = 'fill="'+PET_INK+'" '+O, red = 'fill="'+PET_RED+'" '+O;
  // 角：底窄、往外彎再往內勾，才不會像貓耳朵
  const horns = (x, y, k)=>[-1, 1].map(s=>{ const X = v=>60+s*(x+v*k), Y = v=>y+v*k; return '<path d="M'+X(-5)+' '+Y(4)+'C'+X(-4)+' '+Y(-6)+' '+X(9)+' '+Y(-8)+' '+X(3)+' '+Y(-21)+'C'+X(17)+' '+Y(-14)+' '+X(15)+' '+Y(2)+' '+X(6)+' '+Y(9)+'z" '+red+'/>'; }).join('');
  const wings = (k, y)=>[-1, 1].map(s=>{ const X = v=>60+s*(24+v*k), Y = v=>y+v*k; return '<path d="M'+X(0)+' '+Y(4)+'Q'+X(10)+' '+Y(-22)+' '+X(30)+' '+Y(-20)+'Q'+X(26)+' '+Y(-8)+' '+X(31)+' '+Y(4)+'Q'+X(23)+' '+Y(0)+' '+X(20)+' '+Y(9)+'Q'+X(13)+' '+Y(4)+' '+X(9)+' '+Y(14)+'Q'+X(5)+' '+Y(10)+' '+X(0)+' '+Y(12)+'z" fill="#59324f" '+O+'/>'; }).join('');
  const marks = '<path d="M44 58l4 6-4 6-4-6zM74 48l3.4 5-3.4 5-3.4-5zM68 78l5 7-5 7-5-7zM42 84l3 4.6-3 4.6-3-4.6z" fill="'+PET_RED+'" opacity=".85"/>';
  const shadow = '<ellipse cx="60" cy="110" rx="34" ry="5" fill="#000" opacity=".22"/>', wrap = h=>'<svg viewBox="-6 -10 132 126" aria-hidden="true">'+shadow+h+'</svg>';
  if(mood==='dead') return wrap('<path d="M36 110V74a24 24 0 0 1 48 0v36z" fill="#6d6a78" '+O+'/>'+'<path d="M60 66v24M51 75h18" stroke="#d5d0e0" stroke-width="4" stroke-linecap="round"/><path d="M28 110q3-9 6 0 2-7 5 0M80 110q3-8 6 0 2-6 5 0" fill="none" stroke="#4f9d63" stroke-width="2.4" stroke-linecap="round"/>'
    + '<g class="petghost"><path d="M46 38V20a14 14 0 0 1 28 0v18l-4.6-4-4.7 4-4.7-4-4.7 4-4.7-4z" fill="#f4f0ff" opacity=".92" '+O+'/><path d="M50 9q-5-3-4-9 6 1 9 6M70 9q5-3 4-9-6 1-9 6" '+red+'/><path d="M52 20q3 3 6 0M62 20q3 3 6 0" fill="none" stroke="#2a2433" stroke-width="2" stroke-linecap="round"/></g>');
  let h = '';
  if(stage===0) h = horns(12, 32, .55)+'<path d="M60 24C82 24 92 58 92 76A32 32 0 0 1 28 76C28 58 38 24 60 24z" '+body+'/>'+marks+(mood==='happy' ? petFace('happy', 62, 13) : '');
  else if(stage===1) h = horns(14, 36, .7)+'<circle cx="60" cy="56" r="26" '+body+'/>'+petFace(mood, 50, 12)
    + '<path d="M28 72l8 7 8-8 8 8 8-8 8 8 8-8 8 8 8-7v4A32 32 0 0 1 28 76z" fill="#3a3147" '+O+'/><path d="M46 88l3 4.6-3 4.6-3-4.6zM72 86l4 6-4 6-4-6z" fill="'+PET_RED+'" opacity=".85"/>';
  else{
    const big = stage>=3, y = big ? 48 : 68, r = big ? 28 : 31;
    if(stage>=6) h += '<g class="petglow"><circle cx="60" cy="62" r="58" fill="'+PET_RED+'" opacity=".2"/></g>';
    if(stage>=3) h += '<g class="petwing">'+wings(stage>=5 ? 1.12 : stage===4 ? .85 : .6, big ? 80 : 76)+'</g>';
    const tail = big ? 'M80 100C100 104 106 92 100 80' : 'M86 92C98 96 104 88 100 78', tx = 100, ty = big ? 80 : 78;
    h += '<g class="pettail"><path d="'+tail+'" fill="none" stroke="'+PET_EDGE+'" stroke-width="7" stroke-linecap="round"/><path d="'+tail+'" fill="none" stroke="'+PET_INK+'" stroke-width="3.6" stroke-linecap="round"/><path d="M'+tx+' '+(ty-13)+'l8 12q-8-3-16 1z" '+red+'/></g>';
    if(big) h += '<path d="M39 104C35 80 45 68 60 68s25 12 21 36c-1 6-41 6-42 0z" '+body+'/><ellipse cx="60" cy="93" rx="12" ry="12" fill="#4a3f5c"/>'
      + '<ellipse cx="49" cy="107" rx="8.5" ry="5" '+body+'/><ellipse cx="71" cy="107" rx="8.5" ry="5" '+body+'/><ellipse cx="38" cy="86" rx="4.6" ry="7.5" transform="rotate(24 38 86)" '+body+'/><ellipse cx="82" cy="86" rx="4.6" ry="7.5" transform="rotate(-24 82 86)" '+body+'/>';
    else h += '<ellipse cx="47" cy="99" rx="7.5" ry="4.6" '+body+'/><ellipse cx="73" cy="99" rx="7.5" ry="4.6" '+body+'/>';
    h += horns(big ? 18 : 16, y-r+6, stage>=5 ? 1.1 : big ? .9 : .7)+'<ellipse cx="60" cy="'+y+'" rx="'+(r+5)+'" ry="'+r+'" '+body+'/>'+petFace(mood, y+(big?-1:0), 15);
    if(stage>=4) h += '<path d="M49 75l11 6 11-6v13l-11-6-11 6z" '+red+'/><circle cx="60" cy="81" r="3.4" '+red+'/>';
    if(stage>=6) h += '<path d="M46 19l-3-17 9 7 8-11 8 11 9-7-3 17z" fill="#ffd23f" stroke="#b98412" stroke-width="2" stroke-linejoin="round"/><circle cx="60" cy="12" r="3" fill="'+PET_RED+'"/>';
  }
  return wrap('<g class="petbody">'+h+'</g>');
}

/* ---- 放在頁面上 ---- */
// 昨天沒選的：打開資料時列出來，選完的先留在上面（選錯可以改），關掉才收起來
let petAsk = null;
function petAskHtml(){
  const y = addDays(todayStr(), -1); if(petAsk?.d!==y) petAsk = {d:y, ids:[]};
  petAsk.ids = [...new Set([...petAsk.ids, ...goalAsks().map(n=>n.id)])];
  const L = petAsk.ids.map(goalBy).filter(n=>n && n.rep && !n.done); if(!L.length) return '';
  return '<div class="petask"><b>昨天有做到嗎？</b>'+L.map(n=>{ const ok = goalTicked(n, y), no = goalFailed(n, y);
    return '<div class="'+(ok?'ok':no?'fail':'')+'" data-id="'+n.id+'" style="--c:'+goalColor(goalUp(n).at(-1))+'"><span>'+esc(goalName(n))+'</span><button class="gck rep'+(ok?' on':'')+'" data-y="tick" title="昨天做到了">'+icon('check',12)+'</button><button class="gck rep no'+(no?' on':'')+'" data-y="fail" title="昨天失敗">'+icon('x',11)+'</button></div>'; }).join('')
    + '<small>今天沒選的，明天自動算失敗</small></div>';
}
let petSeen = null;                                          // 上一次畫的分數：變多了才慶祝
function petPop(txt){                                        // 從頭上冒出來的小字
  const s = document.createElement('span'); s.className = 'petup'; s.textContent = txt; s.style.left = 25+Math.random()*50+'%';
  $('pet').append(s); setTimeout(()=>s.remove(), 1300);
}
function petJump(){ const b = $('petArt'); b.classList.remove('jump'); void b.offsetWidth; b.classList.add('jump'); }
function renderPet(){
  const p = petPoints(), s = petStage(p), next = PET_STAGES[s+1], from = PET_STAGES[s][0], pct = next ? (p-from)/(next[0]-from) : 1, mood = petMood(), miss = petMissed(), dead = mood==='dead';
  const el = $('pet'), key = s+mood, c = goalToday(), need = petNeed(c)-c.ok, name = db.goals.pet?.name;
  if(el.dataset.key!==key){ el.dataset.key = key; $('petArt').innerHTML = petSvg(s, mood); el.className = mood; }
  el.style.setProperty('--size', dead ? '96px' : Math.round(70+(s+pct)*11)+'px');
  $('petArt').title = dead ? (name||'小惡魔')+'餓死了' : (name || PET_STAGES[s][1])+(miss ? '：餓了 '+miss+' 天' : '');
  if(document.activeElement!==$('petName')) $('petName').value = name||'';
  const ask = goalAsks().length; $('petAsk').hidden = !ask || dead; $('petAsk').textContent = '昨天？ '+ask;
  if($('petCard').hidden) petAsk = null;
  $('petInfo').innerHTML = (dead ? '' : petAskHtml())+(dead
    ? '<b>餓死了…</b><small>連續 '+PET_LIFE+' 天沒吃飽，長到「'+PET_STAGES[s][1]+'」</small><button class="primary" id="petNew">重新養一顆蛋</button>'
    : '<b>'+PET_STAGES[s][1]+'</b><span class="lifebar"><i style="width:'+pct*100+'%"></i></span><span>'+(next ? '再 '+(next[0]-p)+' 分長大' : '長到最大了')+'</span>'
      + (!s ? '' : (miss ? '<span class="petwarn">餓了 '+miss+' 天，再 '+(PET_LIFE-miss)+' 天會餓死</span>' : '')+'<span>'+(need>0 ? '今天再完成 '+need+' 個就吃飽' : '今天吃飽了')+'</span>')
      + '<small>每日目標 +1，完成一個目標 +5<br>目前 '+p+' 分</small>');
  if(petSeen!=null && p>petSeen && !dead && !$('goals').hidden){
    petJump(); petPop('+'+(p-petSeen)); petPop('♥');
    if(s>petStage(petSeen)){ for(let i=0;i<6;i++) setTimeout(petPop, i*120, '✦'); toast('長大了：'+PET_STAGES[s][1]); }
  }
  petSeen = p; petPlace();
}
function petPlace(){
  const el = $('pet'), [r, b] = layout.pet || [30, isMob() ? 78 : 30];
  el.style.right = Math.max(4, Math.min(innerWidth-80, r))+'px'; el.style.bottom = Math.max(4, Math.min(innerHeight-110, b))+'px';
}
function initPet(){
  const el = $('pet'), art = $('petArt'), info = $('petCard');
  // 按一下：摸摸牠＋看資料；按住拖：換位置
  art.addEventListener('pointerdown', e=>{
    if(e.button) return; e.preventDefault(); art.setPointerCapture(e.pointerId);
    const r = parseFloat(el.style.right), b = parseFloat(el.style.bottom), x = e.clientX, y = e.clientY; let moved = false;
    const move = e=>{ if(!moved && Math.hypot(e.clientX-x, e.clientY-y)<5) return; moved = true; layout.pet = [Math.round(r+x-e.clientX), Math.round(b+y-e.clientY)]; petPlace(); };
    const end = e=>{
      art.removeEventListener('pointermove', move); art.removeEventListener('pointerup', end); art.removeEventListener('pointercancel', end);
      if(moved){ layout.pet = [parseFloat(el.style.right), parseFloat(el.style.bottom)]; saveLayout(); }
      else if(e.type==='pointerup'){ info.hidden = !info.hidden; if(!petDead()){ petJump(); petPop('♥'); } }
    };
    art.addEventListener('pointermove', move); art.addEventListener('pointerup', end); art.addEventListener('pointercancel', end);
  });
  $('petAsk').onclick = ()=>{ info.hidden = false; renderPet(); };
  info.addEventListener('click', e=>{
    if(e.target.id==='petNew'){ petAgain(); info.hidden = true; }
    const b = e.target.closest('[data-y]'); if(!b || !petAsk) return;
    const n = goalBy(+b.closest('[data-id]').dataset.id), y = petAsk.d; if(!n) return;
    if(b.dataset.y==='tick') goalTick(n, y); else goalFail(n, y);
    save(); renderLife();
  });
  $('petName').addEventListener('input', e=>{ (db.goals.pet ||= {}).name = e.target.value; docSoon(); });
  $('petName').addEventListener('keydown', e=>{ if((e.key==='Enter' && !e.isComposing) || e.key==='Escape'){ e.stopPropagation(); e.target.blur(); info.hidden = true; } });
  $('petName').addEventListener('blur', docFlush);
  document.addEventListener('pointerdown', e=>{ if(!info.hidden && !el.contains(e.target)){ info.hidden = true; renderPet(); } });
  addEventListener('resize', petPlace);
}
