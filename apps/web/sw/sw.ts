/// <reference lib="webworker" />
// Service worker de la v2 (portée /v2/) : rend l'application installable et
// lui donne un démarrage hors ligne. Construit par vite.config.ts, qui y
// injecte la liste des fichiers du build (__PRECACHE__) et sa version.
//
// - Pages (navigation) : réseau d'abord, repli sur la coque en cache.
// - /v2/assets/* (noms hachés, immuables) : cache d'abord.
// - Polices Google : cache d'abord (elles ne changent pas).
// - API en lecture : réseau d'abord, repli sur la dernière réponse vue —
//   de quoi relire une bible ou une partie dans le métro. Jamais les flux
//   (SSE), jamais les écritures, jamais l'authentification.
declare const __PRECACHE__: string[];
declare const __VERSION__: string;

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL = `lf2-shell-${__VERSION__}`;
const RUNTIME = "lf2-runtime";
const API = "lf2-api";
const FONTS = "lf2-fonts";
const KEEP = new Set([SHELL, RUNTIME, API, FONTS]);
const BASE = new URL("./", sw.location.href).pathname; // « /v2/ »

sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(__PRECACHE__.map((p) => BASE + p)))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("lf2-") && !KEEP.has(k)).map((k) => caches.delete(k)));
      await sw.clients.claim();
    })(),
  );
});

// La déconnexion efface les réponses d'API gardées (pas de données d'un
// compte visibles hors ligne par le suivant).
sw.addEventListener("message", (event) => {
  if (event.data === "lf:signout") event.waitUntil(caches.delete(API));
});

async function networkFirst(req: Request, cacheName: string, fallback?: string): Promise<Response> {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) void cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = (await cache.match(req)) ?? (fallback ? await caches.match(fallback) : undefined);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req: Request, cacheName: string): Promise<Response> {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") void (await caches.open(cacheName)).put(req, res.clone());
  return res;
}

sw.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(req, FONTS));
    return;
  }
  if (url.origin !== sw.location.origin) return;

  if (req.mode === "navigate") {
    if (!url.pathname.startsWith(BASE)) return;
    event.respondWith(networkFirst(req, RUNTIME, BASE + "index.html"));
    return;
  }

  if (url.pathname.startsWith(BASE + "assets/")) {
    event.respondWith(cacheFirst(req, RUNTIME));
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    const stream = req.headers.get("accept")?.includes("text/event-stream");
    if (stream || url.pathname.startsWith("/api/auth/") && url.pathname !== "/api/auth/me") return;
    if (req.headers.get("upgrade")) return;
    event.respondWith(
      networkFirst(req, API).catch(
        () =>
          new Response(JSON.stringify({ error: "offline" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    return;
  }

  if (url.pathname.startsWith(BASE)) event.respondWith(networkFirst(req, RUNTIME));
});
