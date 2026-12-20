/* Service worker: makes the site installable and lets it open without internet.

   What it keeps on the phone: the public pages, styles, scripts, crest and photo.
   What it never keeps: member data (every request to Google Apps Script goes
   straight to the network) and the admin dashboard.

   After changing any page, bump VERSION so phones drop the old copies. */
const VERSION = "kaasc-v3";
const CORE = [
  "/",
  "/index.html",
  "/home.html",
  "/register.html",
  "/offline.html",
  "/style.css",
  "/home.css",
  "/config.js",
  "/common.js",
  "/theme.js",
  "/pwa.js",
  "/landing.js",
  "/christmas.js",
  "/christmas.css",
  "/home.js",
  "/gallery-home.js",
  "/register.js",
  "/kassclogo-web.png",
  "/bg.jpeg",
  "/icons/icon-192.png",
];
// Never cached: the admin dashboard always comes fresh from the server
const NEVER_CACHE = ["/admin.html", "/admin.js", "/collection.js", "/fund.js", "/gallery-admin.js"];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // registrations and admin saves: always the network
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) {
    // Google Fonts: keep a copy so the app looks right offline. Anything else
    // (Google Apps Script, the Sheet) is left alone: always live data.
    if (FONT_HOSTS.includes(url.hostname)) event.respondWith(staleWhileRevalidate(req));
    return;
  }
  if (NEVER_CACHE.includes(url.pathname)) {
    // Not saved, but show the friendly offline page instead of a browser error
    if (req.mode === "navigate") event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(networkFirst(req).catch(() => caches.match("/offline.html")));
    return;
  }
  if (/\.(png|jpe?g|svg|ico|webp)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }
  // Styles and scripts: the newest version when online, the saved one when offline
  event.respondWith(networkFirst(req));
});

/** Try the network and save a copy; if that fails, use the saved copy. */
async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

/** Answer from the saved copy straight away, and refresh it in the background. */
async function staleWhileRevalidate(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => { if (res.ok || res.type === "opaque") cache.put(req, res.clone()); return res; })
    .catch(() => hit);
  return hit || fresh;
}
