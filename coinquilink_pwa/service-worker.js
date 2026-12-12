const CACHE_NAME = 'coinquilink-pwa-v29';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './monopoly/board-data.js',
  './monopoly/rules-engine.js',
  './monopoly/net-sync.js',
  './monopoly/scene-3d.js',
  './monopoly/monopoly-ui.js',
  './monopoly/monopoly-styles.css',
  './monopoly/index.js',
  './life/life-data.js',
  './life/life-engine.js',
  './life/life-net-sync.js',
  './life/life-scene-3d.js',
  './life/life-ui.js',
  './life/life-styles.css',
  './life/index.js',
  './uno/uno-data.js',
  './uno/uno-engine.js',
  './uno/uno-net-sync.js',
  './uno/uno-scene-3d.js',
  './uno/uno-ui.js',
  './uno/uno-styles.css',
  './uno/index.js',
  './quiz/quiz-data.js',
  './quiz/quiz-engine.js',
  './quiz/quiz-net-sync.js',
  './quiz/quiz-ui.js',
  './quiz/quiz-styles.css',
  './quiz/index.js',
  './core/cloud-config.js',
  './core/realtime-room-adapter.js',
  './core/cloud-sync.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co')) return;

  // Navigazione pagina: Network-first con fallback immediato alla cache offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Risorse locali e font Google: Cache-first + aggiornamento in background
  if (url.origin === self.location.origin || url.hostname.includes('fonts.g') || url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'unpkg.com' || url.hostname === 'cdnjs.cloudflare.com') {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req)
          .then((res) => {
            if (res && (res.status === 200 || res.type === 'opaque')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || netFetch;
      })
    );
  }
});
