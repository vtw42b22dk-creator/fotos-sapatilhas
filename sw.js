const CACHE = "fotos-sapatilhas-v31";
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

function fetchComTempo(pedido, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("tempo")), ms);
    fetch(pedido).then((r) => {
      clearTimeout(t);
      resolve(r);
    }, (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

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
  if (url.pathname.includes("/api/") || url.pathname.includes("/anuncios/")) return;
  const redePrimeiro = /\.(js|css|html)$/.test(url.pathname) || url.pathname.endsWith("/");
  if (redePrimeiro) {
    event.respondWith(
      fetchComTempo(event.request, 5000).then((res) => {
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
