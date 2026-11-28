// Оболочка приложения кешируется, чтобы значок открывался и без интернета.
// Фото сюда не попадают — они в IndexedDB. Меняете файлы — поднимите VERSION.
const VERSION = 'v4';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Сначала кеш, сеть — в фоне. Раньше было наоборот, и при плохой связи
// (сеть есть, но не отвечает) запрос висел без ограничения времени:
// приложение «не открывалось», пока браузер не сдастся. Обновление
// приходит со второго запуска.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((cached) => {
      const net = fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(() => cached || Response.error());
      if (cached) {
        e.waitUntil(net.catch(() => {}));
        return cached;
      }
      return net;
    })
  );
});
