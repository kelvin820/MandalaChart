// Offline shell for the installed app. The build replaces __BUILD__ with a hash of
// the client files, so each release gets a fresh cache and old ones are removed.
// Data never goes through here: /api/ and shared pages always hit the network.
const VERSION = "__BUILD__";
const CACHE = "mandala-shell-" + VERSION;
const SHELL = [
  "/",
  "/app.js",
  "/theme.css",
  "/style.css",
  "/brand/creator.js",
  "/brand/mandala.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // One missing file must not block the rest of the shell.
      Promise.all(SHELL.map((path) => cache.add(path).catch(() => undefined))),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mandala-shell-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const bypass = (url) => url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/");

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || bypass(url)) return;
  if (request.mode === "navigate") {
    // Pages: always try the network first so a new release shows at once.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            const key = url.pathname.startsWith("/worlds") ? "/worlds/" : "/";
            caches.open(CACHE).then((cache) => cache.put(key, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          const key = url.pathname.startsWith("/worlds") ? "/worlds/" : "/";
          return (await cache.match(key)) ?? (await cache.match("/")) ?? Response.error();
        }),
    );
    return;
  }
  // Scripts, styles, fonts and images: answer from the cache, refresh in the background.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const fresh = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached ?? Response.error());
      if (cached) {
        event.waitUntil(fresh.then(() => undefined));
        return cached;
      }
      return fresh;
    }),
  );
});
