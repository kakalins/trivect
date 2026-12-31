// Service worker do Trivect: deixa o app abrir sem internet e guarda os mapas já vistos.
// Ao publicar uma versão nova, mude VERSION.
const VERSION = 'trivect-v0.6.0';
const TILE_CACHE = 'trivect-tiles-v1';
const TILE_MAX = 5000;

const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'vendor/fonts/outfit-latin-400-normal.woff2', 'vendor/fonts/outfit-latin-500-normal.woff2', 'vendor/fonts/outfit-latin-600-normal.woff2', 'vendor/fonts/outfit-latin-700-normal.woff2',
  'js/app.js', 'js/db.js', 'js/geo.js', 'js/recorder.js', 'js/types.js', 'js/voice.js',
  'js/photos.js', 'js/routes.js', 'js/analysis.js',
  'js/health.js', 'js/detect.js', 'js/askvoice.js', 'js/healthexport.js', 'js/guide.js', 'js/bioimport.js', 'js/nautical.js', 'js/video3d.js', 'js/weather.js',
  'vendor/fflate/fflate.js',
  'vendor/exifr/exifr.js', 'vendor/giro/viewer.js', 'vendor/mp4muxer/mp4-muxer.min.js',
  'vendor/maplibre/maplibre-gl.js', 'vendor/maplibre/maplibre-gl.css',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
  'vendor/leaflet/images/marker-icon.png', 'vendor/leaflet/images/marker-icon-2x.png',
  'vendor/leaflet/images/marker-shadow.png',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k.startsWith('trivect-v') && k !== VERSION).map((k) => caches.delete(k)))));
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

const isTile = (u) => /(^|\.)tile\.openstreetmap\.org$|(^|\.)tile\.opentopomap\.org$|(^|\.)arcgisonline\.com$|(^|\.)openseamap\.org$|^s3\.amazonaws\.com$/.test(u.hostname);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (isTile(url)) { e.respondWith(tile(req)); return; }
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(VERSION).then((c) => c.match(req, { ignoreSearch: true }))
        .then((hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('index.html') : Response.error())))
    );
  }
});

let puts = 0;
async function tile(req) {
  const c = await caches.open(TILE_CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) {
      await c.put(req, res.clone());
      if (++puts % 100 === 0) trim(c);
    }
    return res;
  } catch (err) {
    return new Response('', { status: 504 });
  }
}
async function trim(c) {
  const keys = await c.keys();
  if (keys.length <= TILE_MAX) return;
  for (const k of keys.slice(0, keys.length - TILE_MAX)) await c.delete(k);
}
