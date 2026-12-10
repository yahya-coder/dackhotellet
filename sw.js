// Gör att appen startar utan nät: nätet först, senast hämtade filen som reserv.
const C = "dh-v2";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(["./", "index.html", "styles.css", "app.js", "backend.js", "config.js"])).catch(() => {})); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (!(u.origin === location.origin || u.hostname === "esm.sh" || u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com")) return;
  e.respondWith(fetch(r).then((res) => { const cp = res.clone(); caches.open(C).then((c) => c.put(r, cp)); return res; }).catch(() => caches.match(r).then((m) => m || caches.match("index.html"))));
});
