const CACHE_NAME = "budget-app-v6";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./supabase-auth.js",
  "./budget-sync.js",
  "./pwa.js",
  "./manifest.json",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL.filter((asset) => asset !== "./app.js"));
        const appScriptRequest = new Request(
          new URL("./app.js", self.registration.scope),
          { cache: "reload" },
        );
        await cache.add(appScriptRequest);
        try {
          const configResponse = await fetch("./supabase-config.js");
          if (configResponse.ok && configResponse.type === "basic") {
            await cache.put("./supabase-config.js", configResponse);
          }
        } catch (error) {
          console.warn("Supabase-konfigurationen kunde inte förladdas för offlinebruk.", error);
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith("budget-app-") && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  const isAppAsset = requestUrl.origin === self.location.origin;
  const isSupabaseClient = requestUrl.origin === "https://cdn.jsdelivr.net"
    && requestUrl.pathname.startsWith("/npm/@supabase/supabase-js@");
  if (!isAppAsset && !isSupabaseClient) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if ((response.ok && response.type === "basic") || response.type === "opaque") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      const cachedResponse = await caches.match(request);
      if (cachedResponse) return cachedResponse;

      if (request.mode === "navigate") {
        const appShellUrl = new URL("./index.html", self.registration.scope).href;
        const appShellResponse = await caches.match(appShellUrl);
        if (appShellResponse) return appShellResponse;
      }

      return Response.error();
    }
  })());
});
