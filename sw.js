const CACHE = "fotos-sapatilhas-v33";
const FICHEIROS = ["./", "index.html", "styles.css", "nucleo.js", "sync.js", "app.js", "tique.js", "fundo.jpg", "exemplo.jpg", "icon.png", "manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHEIROS.map((f) => new Request(f, { cache: "reload" })))));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const velhas = (await caches.keys()).filter((k) => k.startsWith("fotos-sapatilhas-") && k !== CACHE);
    await Promise.all(velhas.map((k) => caches.delete(k)));
    await self.clients.claim();
    // As páginas até à v32 não se atualizam sozinhas e continuavam a repor anúncios antigos.
    if (velhas.some((k) => Number(k.split("-v")[1]) < 33)) {
      for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url).catch(() => {});
    }
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/versao.json")) return;
  if (/\.(js|css|html|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch(url.href, { cache: "no-store", signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) cache.put(url.origin + url.pathname, res.clone());
        return res;
      } catch (e) {
        return (await cache.match(url.origin + url.pathname)) || Response.error();
      }
    })());
    return;
  }
  event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
});
