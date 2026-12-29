const CACHE = "fotos-sapatilhas-v14";
const FICHEIROS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./fundo.jpg",
  "./exemplo.jpg",
  "./icon.png",
  "./manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHEIROS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  if (event.request.method !== "GET") return;
  const redePrimeiro = /\.(js|css|html)$/.test(url.pathname) || url.pathname.endsWith("/");
  if (redePrimeiro) {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copia = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copia));
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request))
  );
});
