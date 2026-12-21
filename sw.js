/* Taxtile service worker.

   Its only job is to let the installed app open without a network — your
   figures already live in localStorage, so once the shell is cached the app
   works on a plane, on the bus, anywhere.

   It is deliberately NETWORK-FIRST. A cache-first worker is faster by a few
   milliseconds and would have you staring at last week's app.js every time
   something is deployed; this way the network wins whenever there is one and
   the cache is only ever a fallback. Nothing here is worth a stale app.

   It never touches Google. Sign-in and Drive must always go to the network. */

'use strict';

const CACHE = 'taxtile-shell-v5';

/* The files the app cannot open without. */
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'invoices.js',
  'budget.js',
  'sync.js',
  'files.js',
  'bills.js',
  'receipts.js',
  'dashboard.js',
  'logo.svg',
  'favicon.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  /* One missing file must not fail the whole install, so they go in
     one at a time and a failure is simply skipped. */
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(url => cache.add(url).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(n => n !== CACHE).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Google, and anything else

  e.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      /* Keep the shell current for the next time there is no network.
         Opaque or failed responses are not worth storing. */
      if (fresh && fresh.ok && fresh.type === 'basic') {
        const cache = await caches.open(CACHE);
        cache.put(req, fresh.clone());
      }
      return fresh;
    } catch (err) {
      const hit = await caches.match(req);
      if (hit) return hit;

      /* A deep link opened offline still has a shell to show. */
      if (req.mode === 'navigate') {
        const shell = await caches.match('index.html') || await caches.match('./');
        if (shell) return shell;
      }
      throw err;
    }
  })());
});

/* The page asks for this after it has loaded a new version of itself. */
self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});
