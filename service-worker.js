const CACHE = "grimoire-pwa-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./offline.js",
  "./catalog.json",
  "./privacy.html",
  "./manifest.webmanifest",
  "./icons/grimoire-192.png",
  "./icons/grimoire-512.png",
  "./icons/grimoire-maskable-512.png",
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(name => name.startsWith("grimoire-pwa-") && name !== CACHE)
        .map(name => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (
      await caches.match(request) || await caches.match("./index.html")
    )));
    return;
  }

  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
