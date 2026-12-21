// Offline support: cache the app shell and engines on first use; network first for the shell so updates arrive.
const CACHE = 'lamplit-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const heavy = /\/engines\/|\.woff2$/.test(url.pathname); // big and rarely changing: cache first
  // the page itself is one entry, whatever link (?play=…) or address (/ or index.html) opened it
  const key = req.mode === 'navigate' ? url.origin + url.pathname.replace(/\/$/, '/index.html') : req;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(key);
    if (heavy && hit) return hit;
    try {
      // always ask the server whether there is something newer: the host lets browsers reuse files for a while (GitHub Pages:
      // 10 minutes), which would show the old version, or a mix of both, right after an update
      let res = await (heavy ? fetch(req) : fetch(req.url, { cache: 'no-cache' }));
      if (!heavy && res.ok) { // the same for the copy an open tab keeps in memory
        const headers = new Headers(res.headers); headers.set('cache-control', 'no-cache');
        res = new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      }
      if (res.ok) c.put(key, res.clone());
      return res;
    } catch (err) {
      if (hit) return hit;
      throw err;
    }
  }));
});
