// 離線也能打開：先試網路（拿到最新版），沒網路才用快取。Google 的請求不經過這裡。
// cache:'no-cache'：GitHub Pages 讓瀏覽器把檔案快取 10 分鐘，這裡強制每次都跟伺服器確認有沒有新版
const CACHE = 'schedule-v4';
const FILES = ['./', 'index.html', 'backup.js', 'sync.js', 'richtext.js', 'goals.js', 'pet.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f, {cache: 'no-cache'})))).catch(()=>{}));
  self.skipWaiting();
});
self.addEventListener('activate', e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('schedule-') && k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch', e=>{
  const req = e.request, url = new URL(req.url);
  if(req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req.mode === 'navigate' ? req.url : req, {cache: 'no-cache'}).then(res=>{
      if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c=>c.put(req, copy)); }
      return res;
    }).catch(()=>caches.match(req, {ignoreSearch: true}).then(r=>r || caches.match('index.html')))
  );
});
