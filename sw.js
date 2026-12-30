// 離線也能打開：先試網路（拿到最新版），沒網路才用快取。Google 的請求不經過這裡。
// GitHub Pages 的瀏覽器快取和它自己的伺服器快取都可能留著 10 分鐘前的舊檔：網址加上時間，每次都拿到真正的最新版
const CACHE = 'schedule-v5';
const fresh = u => { const x = new URL(u, location.href); x.searchParams.set('t', Date.now()); return x.href; };
const FILES = ['./', 'index.html', 'backup.js', 'sync.js', 'richtext.js', 'goals.js', 'pet.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e=>{
  e.waitUntil(caches.open(CACHE).then(c=>Promise.all(FILES.map(f=>fetch(fresh(f), {cache: 'no-store'}).then(r=>r.ok && c.put(f, r))))).catch(()=>{}));
  self.skipWaiting();
});
self.addEventListener('activate', e=>{
  e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('schedule-') && k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch', e=>{
  const req = e.request, url = new URL(req.url);
  if(req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(fresh(req.url), {cache: 'no-store'}).then(res=>{
      if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c=>c.put(req, copy)); }
      return res;
    }).catch(()=>caches.match(req, {ignoreSearch: true}).then(r=>r || caches.match('index.html')))
  );
});
