'use strict';
/* Service worker de TICAVI: permite instalar la web como aplicación.
   Los datos (/api, /qr) siempre vienen del servidor; solo se guarda la pantalla base para que la app abra. */
const CACHE = 'ticavi-v2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/qr/') || u.pathname.endsWith('.apk')) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || new Response('No hay conexión con el servidor de TICAVI. Revisa tu Wi-Fi.',
    { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
