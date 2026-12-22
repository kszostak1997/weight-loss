/* Ledger service worker: lets the app open offline.

   The app is behind a login, so nothing is stored when this installs. sync.js
   stores the app files after the first successful sync, and logging out deletes
   them. Only complete, direct answers are kept, never the login page.        */
const CACHE = 'ledger-shell-2';
const SHELL = ['/', '/sync.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

/* network first, so a new version and the login check always apply when online */
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), path = url.pathname === '/index.html' ? '/' : url.pathname;
  if(e.request.method !== 'GET' || url.origin !== location.origin) return;
  const page = e.request.mode === 'navigate';
  if(!page && !SHELL.includes(path)) return;
  e.respondWith((async () => {
    let r = null;
    try{ r = await fetch(e.request); }catch(err){}
    if(r && r.status < 500){
      /* only refresh what is there already: after a logout nothing is stored again */
      if(r.ok && !r.redirected && SHELL.includes(path)){
        const copy = r.clone();
        e.waitUntil(caches.open(CACHE).then(async c => { if(await c.match(path)) await c.put(path, copy); }).catch(() => {}));
      }
      return r;
    }
    const stored = await caches.match(page ? '/' : path, { cacheName:CACHE });
    return stored || r || new Response('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Offline</title>' +
      '<p style="font:16px sans-serif;padding:24px">You are offline. Connect to the internet and log in to use Ledger.</p>', { status:503, headers:{ 'Content-Type':'text/html' } });
  })());
});
