const CACHE_NAME = "fuelconnect-v2";

const APP_SHELL = [
  "/fuelconnect-nigeria/",
  "/fuelconnect-nigeria/index.html",
  "/fuelconnect-nigeria/offline.html"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (
    event.request.method !== "GET" ||
    new URL(event.request.url).origin !== self.location.origin
  ) {
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const offlinePage = await caches.match(
          "/fuelconnect-nigeria/offline.html"
        );

        return offlinePage || new Response(
          "No Internet Connection. Please connect to the internet to use FuelConnect Nigeria.",
          {
            status: 503,
            headers: {
              "Content-Type": "text/plain; charset=utf-8"
            }
          }
        );
      })
    );
    return;
  }

  event.respondWith(fetch(event.request));
});
