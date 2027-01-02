// Keeps a copy of what the site has loaded, for when there is no connection. The network always comes first,
// so a new version of the site shows up at once. The full-strength engine has its own store (see src/engine.ts).
const STORE = 'tabiya-site', BASICS = ['./', 'data/openings.json', 'data/book.json', 'data/courses.json', 'data/popular.json', 'data/ideas.json', 'engine/stockfish.js', 'engine/stockfish.wasm'];
const skip = (url) => url.origin !== location.origin || url.pathname.includes('stockfish-full');

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(STORE).then((c) => Promise.allSettled(BASICS.map((u) => c.add(u))))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || skip(url)) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.status === 200) { const copy = r.clone(); e.waitUntil(caches.open(STORE).then((c) => c.put(e.request, copy)).catch(() => {})); }
      return r;
    } catch (x) {
      const kept = await (await caches.open(STORE)).match(e.request, { ignoreSearch: true, ignoreVary: true });
      if (kept) return kept;
      throw x;
    }
  })());
});
// The page names the files it runs on: they were loaded before this script, and older versions of them can go.
self.addEventListener('message', (e) => {
  const files = (e.data?.files ?? []).filter((u) => !skip(new URL(u)));
  if (!files.length) return;
  e.waitUntil(caches.open(STORE).then(async (c) => {
    for (const r of await c.keys()) if (r.url.includes('/assets/') && !files.includes(r.url)) await c.delete(r);
    await Promise.allSettled(files.map(async (u) => (await c.match(u, { ignoreVary: true })) || c.add(u)));
  }));
});
