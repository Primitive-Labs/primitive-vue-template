function logError(context, error, extra) {
  const info = {
    context,
    message: (error && error.message) || String(error),
    name: error && error.name,
    stack: error && error.stack,
    extra,
  };
  try {
    console.error("[ServiceWorker][Error]", info);
  } catch {}
}

const STATE = {
  appId: null,
  userId: null,
  // token is cached separately in TOKEN_CACHE and refreshed once per minute
  cachePrefix: null,
  globalAdminAppId: null,
};

// Token cache: refresh once per minute instead of on every request
const TOKEN_CACHE = {
  token: null,
  lastFetched: 0,
  refreshIntervalMs: 60000, // 1 minute
};

// Track whether persisted state has been loaded
let stateLoadedPromise = null;

// Advances whenever the identity the worker acts for changes (app, user,
// cache name) or the client drops its token. A token read, or a request,
// started under an earlier identity never sends that token or touches that
// identity's cache once it is over.
let IDENTITY_GENERATION = 0;

// In-memory metadata example; persist to IndexedDB if you need SW restarts to keep state.
const BLOB_METADATA = new Map();

// IndexedDB helpers for persisting STATE across SW restarts
const IDB_CONFIG = {
  dbName: "js-bao-sw",
  storeName: "kv",
  stateKey: "STATE",
};

function openDb() {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(IDB_CONFIG.dbName, 1);
      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          if (!db.objectStoreNames.contains(IDB_CONFIG.storeName)) {
            db.createObjectStore(IDB_CONFIG.storeName);
          }
        } catch (e) {
          logError("idb.upgrade", e);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error || new Error("IndexedDB open failed"));
    } catch (e) {
      reject(e);
    }
  });
}

function idbGet(key) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(IDB_CONFIG.storeName, "readonly");
          const store = tx.objectStore(IDB_CONFIG.storeName);
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () =>
            reject(req.error || new Error("IndexedDB get failed"));
        } catch (e) {
          reject(e);
        }
      })
  );
}

function idbSet(key, value) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(IDB_CONFIG.storeName, "readwrite");
          const store = tx.objectStore(IDB_CONFIG.storeName);
          const req = store.put(value, key);
          req.onsuccess = () => resolve();
          req.onerror = () =>
            reject(req.error || new Error("IndexedDB put failed"));
        } catch (e) {
          reject(e);
        }
      })
  );
}

async function persistState() {
  try {
    const snapshot = {
      appId: STATE.appId,
      userId: STATE.userId,
      // Don't persist token - we fetch it from auth IDB on demand
      cachePrefix: STATE.cachePrefix,
      globalAdminAppId: STATE.globalAdminAppId,
      apiBaseUrl: STATE.apiBaseUrl,
    };
    await idbSet(IDB_CONFIG.stateKey, snapshot);
  } catch (e) {
    logError("persistState", e);
  }
}

// Helper: Open auth IndexedDB
function openAuthDb(appId, namespace = "default") {
  const dbName = `js-bao:auth:${appId}:${namespace}`;
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error || new Error("Auth DB open failed"));
    } catch (e) {
      reject(e);
    }
  });
}

// Helper: Read token from auth IndexedDB
async function getAuthTokenFromIDB(appId) {
  try {
    if (!appId) {
      return null;
    }

    const db = await openAuthDb(appId);

    // Read the "session" token from the "tokens" object store
    const token = await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction("tokens", "readonly");
        const store = tx.objectStore("tokens");
        const req = store.get("session");
        req.onsuccess = () => {
          const record = req.result;
          if (record && record.token) {
            // Check if token is expired
            const now = Date.now();
            if (record.expiresAt && record.expiresAt > now) {
              resolve(record.token);
            } else {
              resolve(null);
            }
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error || new Error("Token read failed"));
      } catch (e) {
        reject(e);
      }
    });

    db.close();
    return token;
  } catch {
    // Database doesn't exist or other error - return null
    return null;
  }
}

// Helper: Get cached token or refresh if stale
// A read that outlives an identity change answers null and caches nothing:
// what it read may be the previous user's token.
async function getCachedAuthToken() {
  const generation = IDENTITY_GENERATION;
  const now = Date.now();
  const isStale = now - TOKEN_CACHE.lastFetched > TOKEN_CACHE.refreshIntervalMs;

  if (!TOKEN_CACHE.token || isStale) {
    const token = await getAuthTokenFromIDB(STATE.appId);
    if (generation !== IDENTITY_GENERATION) return null;
    TOKEN_CACHE.token = token;
    TOKEN_CACHE.lastFetched = now;
  }

  return TOKEN_CACHE.token;
}

function forgetToken() {
  TOKEN_CACHE.token = null;
  TOKEN_CACHE.lastFetched = 0;
  IDENTITY_GENERATION += 1;
}

async function loadPersistedState() {
  try {
    const saved = await idbGet(IDB_CONFIG.stateKey);
    if (!saved) {
      return;
    }
    // Assign only known fields to avoid prototype pollution
    if (typeof saved.appId !== "undefined") STATE.appId = saved.appId;
    if (typeof saved.userId !== "undefined") STATE.userId = saved.userId;
    // Don't load token from persisted state - we'll fetch it from auth IDB on each request
    if (typeof saved.cachePrefix !== "undefined")
      STATE.cachePrefix = saved.cachePrefix;
    if (typeof saved.globalAdminAppId !== "undefined")
      STATE.globalAdminAppId = saved.globalAdminAppId;
    if (typeof saved.apiBaseUrl !== "undefined")
      STATE.apiBaseUrl = saved.apiBaseUrl;
  } catch (e) {
    logError("loadPersistedState", e);
  }
}

// Ensure state is loaded, loading it if necessary
async function ensureStateLoaded() {
  if (!stateLoadedPromise) {
    stateLoadedPromise = loadPersistedState();
  }
  await stateLoadedPromise;
}

// A key the client sends as null clears the stored value: a signed-out
// client sends `userId: null` and `blobs.cachePrefix: null`. A change of
// user, or of app, drops the cached token.
function applyInit(payload) {
  const previousAppId = STATE.appId;
  const previousUserId = STATE.userId;
  const previousCachePrefix = STATE.cachePrefix;
  STATE.appId = payload.appId ?? STATE.appId;
  if ("userId" in payload) STATE.userId = payload.userId ?? null;
  if (payload.blobs && "cachePrefix" in payload.blobs) {
    STATE.cachePrefix = payload.blobs.cachePrefix ?? null;
  }
  STATE.globalAdminAppId = payload.globalAdminAppId ?? STATE.globalAdminAppId;
  STATE.apiBaseUrl = payload.apiBaseUrl ?? STATE.apiBaseUrl;
  if (
    STATE.appId !== previousAppId ||
    STATE.userId !== previousUserId ||
    STATE.cachePrefix !== previousCachePrefix
  ) {
    forgetToken();
  }
}

self.addEventListener("message", (event) => {
  const data = (event && event.data) ?? {};
  const type = data && data.type;
  const payload =
    data && typeof data.payload === "object" && data.payload !== null
      ? data.payload
      : {};
  if (!type) return;

  if (type === "jsBao:init") {
    // Applied once persisted state has loaded, so a late load cannot undo it.
    const applied = (async () => {
      await ensureStateLoaded();
      applyInit(payload);
      await persistState();
    })();
    try {
      if (event && typeof event.waitUntil === "function") {
        event.waitUntil(applied);
      }
    } catch (e) {
      logError("message.persistState.init", e);
    }
  } else if (type === "jsBao:tokenUpdated") {
    // A signed-out client sends `token: null`: forget the cached token.
    if (payload.token == null) forgetToken();
  } else if (type === "jsBao:db3BlobsDropped") {
    const dropped = dropDb3Copies(payload);
    try {
      if (event && typeof event.waitUntil === "function") {
        event.waitUntil(dropped);
      }
    } catch (e) {
      logError("message.db3BlobsDropped", e);
    }
  } else if (type === "jsBao:getState") {
    // Respond with current STATE (use cached token)
    const ports = event.ports;
    if (ports && ports[0]) {
      (async () => {
        const token = await getCachedAuthToken();
        ports[0].postMessage({
          type: "jsBao:stateResponse",
          payload: { ...STATE, token },
        });
      })();
    }
  }
});

// --- App shell ------------------------------------------------------------
//
// With `offlineLaunch` on (src/config/offlineLaunch.ts), the build replaces
// this line in `dist/sw.js` with its id and the files it wrote, and the worker
// keeps a copy of them, so the app opens with no network. `null` keeps none.
const SHELL = null;

const SHELL_CACHE_PREFIX = "primitive-shell:";
// Stored last: a cache without it is an unfinished install, never served.
const SHELL_COMPLETE = "/__primitive/shell-complete";

/** The cache key of a path of this app: an absolute URL. */
function shellKey(path) {
  return new URL(path, self.location.origin).toString();
}

/** This build's shell cache, or null when no install of it has finished. */
async function completeShell() {
  const name = SHELL_CACHE_PREFIX + SHELL.buildId;
  if (!(await caches.has(name))) return null;
  const cache = await caches.open(name);
  return (await cache.match(shellKey(SHELL_COMPLETE))) ? cache : null;
}

/** The attributes of one tag, quoted or not; the first of a name counts. */
function attributesOf(tag) {
  const attributes = new Map();
  for (const [, name, double, single, bare] of tag.matchAll(
    /([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  )) {
    const key = name.toLowerCase();
    if (!attributes.has(key)) attributes.set(key, double ?? single ?? bare);
  }
  return attributes;
}

/** Whether `html` carries the id tag of this build, however the host rewrote it. */
function isThisBuild(html) {
  return (html.match(/<meta\b[^>]*>/gi) ?? []).map(attributesOf).some(
    (tag) => tag.get("name") === "primitive-build" && tag.get("content") === SHELL.buildId
  );
}

/**
 * Fetch one file of this build and store it. A host that lacks the file may
 * answer the app's HTML page with 200, and a deploy may land mid-install: both
 * are failures, so a shell only ever holds the files of one build.
 */
async function storeShellFile(cache, path) {
  const isDocument = path === SHELL.document;
  const response = await fetch(shellKey(path), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  const [mediaType] = (response.headers.get("Content-Type") ?? "").split(";");
  const isHtml = mediaType.trim().toLowerCase() === "text/html";
  if (isHtml && !isDocument) throw new Error(`${path} answered an HTML page`);
  const body = isDocument ? await response.text() : await response.arrayBuffer();
  if (isDocument && !isThisBuild(body)) {
    throw new Error(`${path} is not the page of build ${SHELL.buildId}`);
  }
  // A plain copy: a browser refuses a redirected response for a navigation
  // (hosts redirect /index.html to /). The body is already decoded, and the
  // path alone is the key.
  const headers = new Headers(response.headers);
  for (const name of ["Content-Encoding", "Content-Length", "Vary"]) headers.delete(name);
  await cache.put(
    shellKey(isDocument ? "/" : path),
    new Response(body, { status: response.status, statusText: response.statusText, headers })
  );
}

/**
 * Store this build's files. Rejects when any of them cannot be stored, which
 * fails the install: the worker in charge, and its shell, stay as they were.
 */
async function installShell() {
  if (await completeShell()) return;
  const name = SHELL_CACHE_PREFIX + SHELL.buildId;
  try {
    const cache = await caches.open(name);
    // Every write settles before a failure removes the cache.
    const results = await Promise.allSettled(
      SHELL.files.map((path) => storeShellFile(cache, path))
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    await cache.put(shellKey(SHELL_COMPLETE), new Response(""));
  } catch (e) {
    logError("installShell", e, { buildId: SHELL.buildId });
    await caches.delete(name);
    throw e;
  }
}

/** Delete the shells of other builds: all of them when this build keeps none. */
async function deleteOtherShells() {
  const own = SHELL && SHELL_CACHE_PREFIX + SHELL.buildId;
  for (const name of await caches.keys()) {
    if (name.startsWith(SHELL_CACHE_PREFIX) && name !== own) await caches.delete(name);
  }
}

/** The path a request is stored under in the shell, or null when it is not the shell's. */
function shellPath(request, url) {
  if (!SHELL || request.method !== "GET" || url.origin !== self.location.origin) return null;
  const path = url.pathname;
  if (path.startsWith("/__primitive/") || path.startsWith("/.well-known/")) return null;
  if (path === "/sw.js" || path === "/version.json") return null;
  if (request.mode === "navigate" || path === SHELL.document) return "/";
  return SHELL.files.includes(path) ? path : null;
}

/** The network's answer, whatever its status; the stored copy only when there is none. */
async function networkThenShell(request, path) {
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await completeShell();
    const stored = cache && (await cache.match(shellKey(path)));
    if (stored) return stored;
    throw error;
  }
}

// Not named `skipWaiting`: a worker's top-level function would replace the
// browser's own.
function takeOverNow() {
  try {
    self.skipWaiting();
  } catch (e) {
    logError("install", e);
  }
}

self.addEventListener("install", (event) => {
  if (SHELL) event.waitUntil(installShell().then(takeOverNow));
  else takeOverNow();
});

self.addEventListener("activate", (event) => {
  try {
    event.waitUntil(
      (async () => {
        try {
          await deleteOtherShells();
        } catch (e) {
          logError("activate.deleteOtherShells", e);
        }
        await self.clients.claim();
      })()
    );
  } catch (e) {
    logError("activate.claim", e);
  }
});

self.addEventListener("error", (e) => logError("error", e));

self.addEventListener("unhandledrejection", (e) =>
  logError("unhandledrejection", e.reason)
);

// Periodic token refresh (every minute)
try {
  setInterval(async () => {
    if (STATE.appId) {
      await getCachedAuthToken();
    }
  }, 60000);
} catch {}

self.addEventListener("fetch", (event) => {
  try {
    const url = new URL(event.request.url);

    // Quick pre-check: blob downloads, of a document, of a database (db3) or
    // of a bucket, are proxied; the rest is the app shell's, or the browser's
    if (!isBlobDownload(url.pathname)) {
      const path = shellPath(event.request, url);
      if (path !== null) event.respondWith(networkThenShell(event.request, path));
      return;
    }

    event.respondWith(
      (async () => {
        // Load state if not already loaded
        await ensureStateLoaded();

        const apiOrigin = STATE.apiBaseUrl ?? self.location.origin;

        if (url.origin !== apiOrigin) return fetch(event.request);

        if (!STATE.appId) return fetch(event.request);
        const family = blobFamily(url.pathname, `/app/${STATE.appId}/api/`);
        if (!family) return fetch(event.request);

        return handleProxy(event.request, family);
      })()
    );
  } catch (e) {
    logError("Error in fetch.listener", e);
  }
});

function isBlobDownload(pathname) {
  return (
    (pathname.includes("/api/documents/") ||
      pathname.includes("/api/db3/") ||
      pathname.includes("/api/blob-buckets/")) &&
    pathname.includes("/blobs/") &&
    pathname.endsWith("/download")
  );
}

async function currentToken() {
  return getCachedAuthToken();
}

// --- Blob downloads -------------------------------------------------------
//
// Document blobs are served cache-first. db3 and bucket blobs follow the
// cache rules the JS client follows, over the same Cache store: a copy is
// served as stored for 30 minutes, then revalidated with one conditional GET
// before it is served while online. 304 keeps it, 200 replaces it, 403 or 404
// removes it; anything else, or no network, serves the copy. The time a copy
// was stored or last confirmed is the `X-Blob-Confirmed-At` header of its
// cache entry, so a copy either side confirmed is fresh for the other.

const CONFIRMED_AT = "X-Blob-Confirmed-At";
// An upload still in the client's queue: never revalidated or removed here.
const UPLOAD_PENDING = "X-Blob-Upload-Pending";
const MAX_AGE_MS = 30 * 60 * 1000;
const MAX_CACHED_BYTES = 10 * 1024 * 1024;
// How many times the client reported each db3 lost: a request started before
// a drop stores nothing when it finishes.
const DB3_DROPS = new Map();

/** "documents", "db3" or "bucket" for a blob download path of this app, else null. */
function blobFamily(pathname, api) {
  if (!pathname.includes("/blobs/") || !pathname.endsWith("/download")) return null;
  if (pathname.startsWith(`${api}documents/`)) return "documents";
  if (pathname.startsWith(`${api}db3/`)) return "db3";
  if (pathname.startsWith(`${api}blob-buckets/`)) return "bucket";
  return null;
}

function db3IdOf(pathname) {
  const match = /\/api\/db3\/([^/]+)\/blobs\//.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function hasSignedInUser() {
  return Boolean(STATE.userId || STATE.cachePrefix);
}

function blobCacheName() {
  return STATE.cachePrefix ?? `js-bao-blobs:${STATE.appId}:${STATE.userId}`;
}

/** The request sent upstream: the page's headers, the token when given, the tenant header. */
function upstreamRequest(request, url, token, options = {}) {
  const headers = options.headers ?? new Headers(request.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (STATE.globalAdminAppId) {
    headers.set("X-Global-Admin-App-Id", STATE.globalAdminAppId);
  }
  return new Request(url.toString(), {
    method: options.method ?? request.method,
    headers,
    redirect: request.redirect,
    cache: "no-store",
    credentials: "omit",
    mode: "cors",
  });
}

/** Who the worker acts for now: a request keeps the identity it started under. */
function currentIdentity() {
  return {
    generation: IDENTITY_GENERATION,
    signedIn: hasSignedInUser(),
    cacheName: blobCacheName(),
  };
}

/** A signed-out request: forwarded with no token, and no cache read or written. */
async function forwardSignedOut(request, upstreamUrl, family, metadata) {
  const upstream = await fetch(upstreamRequest(request, upstreamUrl, null));
  return upstream.status === 200
    ? blobAnswer(stripDisposition(upstream), family, metadata)
    : upstream;
}

async function handleProxy(request, family, attempt = 0) {
  // Load state if not already loaded
  await ensureStateLoaded();

  if (!STATE.appId) {
    return fetch(request);
  }

  const requestUrl = new URL(request.url);
  const apiBase = STATE.apiBaseUrl
    ? new URL(STATE.apiBaseUrl)
    : new URL(requestUrl.origin);
  // `retainLocal=false` asks that no copy be kept. The parameter is the
  // worker's alone: it is never sent upstream and is not part of the key.
  const noCopy = requestUrl.searchParams.get("retainLocal") === "false";
  const upstreamUrl = new URL(
    `${requestUrl.pathname}${requestUrl.search}`,
    apiBase.origin
  );
  if (upstreamUrl.searchParams.has("retainLocal")) {
    upstreamUrl.searchParams.delete("retainLocal");
  }

  const canonicalKey = buildCanonicalKey(apiBase.origin, requestUrl.pathname);
  const metadata = extractDispositionMetadata(requestUrl);
  if (metadata) {
    BLOB_METADATA.set(canonicalKey, metadata);
  }
  const effectiveMetadata = metadata ?? BLOB_METADATA.get(canonicalKey) ?? null;

  // A db3 or bucket download that carries its own Authorization was started
  // for that user (the JS client's own read): forwarded with that header, and
  // no cache read or written, so it never meets this worker's user's copies.
  if (family !== "documents" && request.headers.has("Authorization")) {
    return fetch(upstreamRequest(request, upstreamUrl, null));
  }

  // No signed-in user: forward with no token, and read and write no cache.
  const identity = currentIdentity();
  if (!identity.signedIn) {
    return forwardSignedOut(request, upstreamUrl, family, effectiveMetadata);
  }

  // Use cached auth token (refreshed once per minute)
  const token = await currentToken();

  // The identity changed while the token was read: this request starts again
  // as the new one, and never sends this token or uses this cache.
  const current = () => identity.generation === IDENTITY_GENERATION;
  const restart = () =>
    attempt < 2
      ? handleProxy(request, family, attempt + 1)
      : forwardSignedOut(request, upstreamUrl, family, effectiveMetadata);
  if (!current()) return restart();

  if (family !== "documents") {
    return handleCachedBlob(request, family, {
      token,
      upstreamUrl,
      canonicalKey,
      metadata: effectiveMetadata,
      identity,
      noCopy,
      current,
      restart,
    });
  }

  // A documents download sent with fetch cache mode `no-store` stores
  // nothing. The client's own read that keeps no copy (`no-store` with the
  // client's Authorization) is forwarded with the token and reads no copy
  // either; a page's own `no-store` request is still served a copy present.
  const noStore = request.cache === "no-store";
  if (noStore && request.headers.has("Authorization")) {
    return fetch(upstreamRequest(request, upstreamUrl, token));
  }

  const cache = await caches.open(identity.cacheName);
  const canonicalRequest = new Request(canonicalKey, { method: "GET" });

  const cached = await cache.match(canonicalRequest);
  if (!current()) return restart();
  if (cached) {
    return blobAnswer(cached, family, effectiveMetadata);
  }

  const upstream = await fetch(upstreamRequest(request, upstreamUrl, token));
  if (!upstream.ok || request.method !== "GET") {
    logError("[ServiceWorker] handleProxy upstream not ok: ", { upstream });
    return upstream;
  }

  const sanitized = stripDisposition(upstream);
  if (current() && !noCopy && !noStore) {
    try {
      await cache.put(canonicalRequest, sanitized.clone());
    } catch (err) {
      logError("[SW] Failed to write blob cache entry", err);
    }
  }

  return blobAnswer(sanitized, family, effectiveMetadata);
}

/** A db3 or bucket download, under the cache rules. */
async function handleCachedBlob(request, family, ctx) {
  const { token, upstreamUrl, canonicalKey, metadata, identity, noCopy, current, restart } = ctx;
  const db3Id = family === "db3" ? db3IdOf(new URL(canonicalKey).pathname) : null;
  const dropsAtStart = db3Id ? DB3_DROPS.get(db3Id) ?? 0 : 0;
  // Nothing is stored once the db3 was dropped or the identity changed.
  const mayStore = () =>
    current() && !(db3Id !== null && (DB3_DROPS.get(db3Id) ?? 0) !== dropsAtStart);

  // A HEAD is forwarded with the token and stores nothing.
  if (request.method !== "GET") {
    return fetch(upstreamRequest(request, upstreamUrl, token));
  }
  // The client's own revalidation or forced download (fetch cache mode
  // `no-store`): forwarded, answered as the server answered, no cache read or write.
  if (request.cache === "no-store") {
    return fetch(upstreamRequest(request, upstreamUrl, token));
  }

  const cache = await caches.open(identity.cacheName);
  const canonicalRequest = new Request(canonicalKey, { method: "GET" });
  const cached = await cache.match(canonicalRequest);
  if (!current()) return restart();

  if (!cached) {
    const upstream = await fetch(upstreamRequest(request, upstreamUrl, token));
    if (upstream.status !== 200) return upstream;
    const sanitized = stripDisposition(upstream);
    if (!noCopy) await keepCopy(cache, canonicalRequest, sanitized, mayStore);
    return blobAnswer(sanitized, family, metadata);
  }

  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!isStale(cached.headers, Date.now()) || offline || !token) {
    return blobAnswer(cached, family, metadata);
  }

  // Concurrent requests for one stale copy share one conditional GET; each
  // builds its own answer from the outcome.
  const settled = await sharedRevalidation(
    `${identity.generation}\n${identity.cacheName}\n${canonicalKey}`,
    () =>
      revalidateCopy(request, cache, canonicalRequest, cached.clone(), {
        token,
        canonicalKey,
        current,
        mayStore,
      })
  );
  if (settled.kind === "replaced" || settled.kind === "removed") {
    const response = new Response(settled.body.slice(0), {
      status: settled.status,
      statusText: settled.statusText,
      headers: settled.headers,
    });
    return settled.kind === "replaced" ? blobAnswer(response, family, metadata) : response;
  }
  // Confirmed (304), or nothing decided: the copy is served.
  return blobAnswer(cached, family, metadata);
}

/** Revalidations in flight, by identity, cache and canonical key. */
const REVALIDATIONS = new Map();

function sharedRevalidation(key, run) {
  const running = REVALIDATIONS.get(key);
  if (running) return running;
  const promise = run().finally(() => {
    if (REVALIDATIONS.get(key) === promise) REVALIDATIONS.delete(key);
  });
  REVALIDATIONS.set(key, promise);
  return promise;
}

/**
 * One conditional GET of a stale copy (the canonical URL, the token, the
 * copy's etag, no Range), applied to the cache. 304 restarts its clock, 200
 * replaces it, 403 or 404 removes it. No answer, any other status, or a 200
 * whose body breaks off keeps the copy as it was. The outcome carries the
 * bytes, so every request sharing it can answer from them.
 */
async function revalidateCopy(request, cache, canonicalRequest, cached, { token, canonicalKey, current, mayStore }) {
  const headers = new Headers();
  const etag = cached.headers.get("ETag");
  if (etag) headers.set("If-None-Match", etag);
  let answer;
  try {
    answer = await fetch(
      upstreamRequest(request, new URL(canonicalKey), token, { method: "GET", headers })
    );
  } catch {
    return { kind: "keep" };
  }

  if (answer.status === 304) {
    await keepCopy(cache, canonicalRequest, cached, mayStore, cached);
    return { kind: "confirmed" };
  }
  if (answer.status === 200) {
    let body;
    try {
      body = await answer.arrayBuffer();
    } catch {
      // The connection failed after the headers: nothing was decided.
      return { kind: "keep" };
    }
    const fresh = stripDisposition(
      new Response(body, { status: 200, statusText: answer.statusText, headers: answer.headers })
    );
    const outcome = {
      kind: "replaced",
      status: 200,
      statusText: fresh.statusText,
      headers: new Headers(fresh.headers),
      body,
    };
    await keepCopy(cache, canonicalRequest, fresh, mayStore);
    return outcome;
  }
  if (answer.status === 403 || answer.status === 404) {
    const body = await answer.arrayBuffer().catch(() => new ArrayBuffer(0));
    if (current()) {
      try {
        // An upload queued under this id while the request ran owns the entry now.
        if (!(await heldByUpload(cache, canonicalRequest))) {
          await cache.delete(canonicalRequest);
          console.info("[ServiceWorker] blob cache entry removed", {
            status: answer.status,
            key: canonicalKey,
          });
        }
      } catch {}
    }
    return {
      kind: "removed",
      status: answer.status,
      statusText: answer.statusText,
      headers: new Headers(answer.headers),
      body,
    };
  }
  // 401, 429, 5xx and anything else cannot decide: the copy is served and
  // its time is not restarted.
  try {
    await answer.body?.cancel();
  } catch {}
  return { kind: "keep" };
}

/** Whether a copy must be revalidated before it is served. */
function isStale(headers, now) {
  if (headers.get(UPLOAD_PENDING)) return false;
  const confirmedAt = headers.get(CONFIRMED_AT);
  // Stored before the cache rules: left as it is until the client marks it.
  if (confirmedAt === null) return false;
  const at = Number(confirmedAt);
  return !Number.isFinite(at) || now - at >= MAX_AGE_MS;
}

/** Whether the entry under `key` is now a queued upload's, which these rules never touch. */
async function heldByUpload(cache, key) {
  const entry = await cache.match(key);
  return Boolean(entry && entry.headers.get(UPLOAD_PENDING));
}

/** Whether two cache entries are the same stored copy. */
function sameCopy(a, b) {
  return ["ETag", CONFIRMED_AT, UPLOAD_PENDING, "Content-Length"].every(
    (name) => a.headers.get(name) === b.headers.get(name)
  );
}

/**
 * Read `response`'s body through a reader, giving up once more than
 * `limit` bytes have arrived: answers the bytes, or null (the read is
 * cancelled) when the body is over the limit. Holds at most the limit plus
 * one chunk.
 */
async function readWithin(response, limit) {
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      // Not awaited: a clone's cancel settles only once the page's copy of
      // the body is read too, and the page's response waits on this.
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

/** The over-limit answer: keep nothing, and drop the entry under `key` unless a queued upload holds it. */
async function dropOverLimit(cache, key, mayStore) {
  if (!mayStore()) return;
  try {
    if (!(await heldByUpload(cache, key))) await cache.delete(key);
  } catch {}
}

/**
 * Store `response` as the confirmed copy now, unless it is over 10 MB, or
 * `mayStore()` says its db3 was dropped or the identity changed meanwhile.
 * A declared `Content-Length` over 10 MB is not read at all; any other body
 * is read and counted, and dropped once it passes 10 MB. An entry a queued
 * upload wrote meanwhile is left as it is; with `expected` (a 304's copy),
 * so is an entry that is no longer that copy.
 */
async function keepCopy(cache, key, response, mayStore, expected) {
  const length = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(length) && length > MAX_CACHED_BYTES) {
    await dropOverLimit(cache, key, mayStore);
    return;
  }
  if (!mayStore()) return;
  try {
    const headers = new Headers(response.headers);
    headers.delete("Content-Disposition");
    headers.delete(UPLOAD_PENDING);
    headers.set(CONFIRMED_AT, String(Date.now()));
    const body = await readWithin(response.clone(), MAX_CACHED_BYTES);
    if (body === null) {
      await dropOverLimit(cache, key, mayStore);
      return;
    }
    const now = await cache.match(key);
    if (now && now.headers.get(UPLOAD_PENDING)) return;
    if (expected && (!now || !sameCopy(now, expected))) return;
    if (!mayStore()) return;
    await cache.put(key, new Response(body, { status: 200, headers }));
    // The db3 was dropped, or the identity changed, while this was written:
    // what was written goes.
    if (!mayStore()) await cache.delete(key);
  } catch (err) {
    logError("[SW] Failed to write blob cache entry", err);
  }
}

/**
 * Remove the cached blobs of each dropped db3 from the cache the message
 * names (the current user's when it names none). An entry marked
 * upload-pending stays, and so does one stored before the cache rules (neither
 * header), which may be an upload an older client queued: the client, which
 * knows its queue, removes it when it is not.
 */
async function dropDb3Copies({ db3Ids, appId, cacheName } = {}) {
  const ids = Array.isArray(db3Ids)
    ? db3Ids.filter((id) => typeof id === "string" && id)
    : [];
  // Counted before any wait, so a request already running sees it.
  for (const id of ids) DB3_DROPS.set(id, (DB3_DROPS.get(id) ?? 0) + 1);
  if (ids.length === 0) return;
  await ensureStateLoaded();
  // The cache of the user who lost the db3, which the message names; an
  // older client names none, and means the worker's current user.
  const named = typeof cacheName === "string" && cacheName ? cacheName : null;
  const app = named && typeof appId === "string" && appId ? appId : STATE.appId;
  if (!app || (!named && !hasSignedInUser())) return;
  let removed = 0;
  try {
    const cache = await caches.open(named ?? blobCacheName());
    const prefixes = ids.map(
      (id) => `/app/${app}/api/db3/${encodeURIComponent(id)}/blobs/`
    );
    for (const key of await cache.keys()) {
      const path = new URL(key.url).pathname;
      if (!prefixes.some((prefix) => path.startsWith(prefix))) continue;
      const entry = await cache.match(key);
      if (!entry || entry.headers.get(UPLOAD_PENDING)) continue;
      if (entry.headers.get(CONFIRMED_AT) === null) continue;
      if (await cache.delete(key)) removed += 1;
    }
  } catch (e) {
    logError("dropDb3Copies", e);
  }
  console.info("[ServiceWorker] db3 blob cache entries dropped", { db3Ids: ids, removed });
}

/** Whether a bucket blob of `contentType` may be answered inline (the server's rule). */
function isInlineSafeType(contentType) {
  const raw = String(contentType ?? "");
  const essence = raw.split(";")[0].trim();
  if (raw.includes(",") || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(essence)) {
    return false;
  }
  const type = essence.toLowerCase();
  return (
    (type.startsWith("image/") && type !== "image/svg+xml") ||
    type.startsWith("audio/") ||
    type.startsWith("video/")
  );
}

/**
 * The answer the page gets: never the bookkeeping headers. A bucket blob is
 * `inline` only when asked for and of an inline-safe type, else
 * `attachment`, and always `nosniff`; other blobs take the query's disposition.
 */
function blobAnswer(response, family, metadata) {
  const headers = new Headers(response.headers);
  headers.delete(CONFIRMED_AT);
  headers.delete(UPLOAD_PENDING);
  const plain = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  if (family !== "bucket") return applyDisposition(plain, metadata);
  headers.set(
    "Content-Disposition",
    metadata?.disposition === "inline" && isInlineSafeType(headers.get("Content-Type"))
      ? "inline"
      : "attachment"
  );
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(plain.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildCanonicalKey(origin, pathname) {
  return new URL(pathname, origin).toString();
}

function extractDispositionMetadata(url) {
  const disposition = url.searchParams.get("disposition");
  if (!disposition) return null;
  const attachmentFilename =
    url.searchParams.get("attachmentFilename") ?? undefined;
  return { disposition, attachmentFilename };
}

function stripDisposition(response) {
  const headers = new Headers(response.headers);
  headers.delete("Content-Disposition");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function applyDisposition(response, metadata) {
  if (!metadata) return response;

  const headers = new Headers(response.headers);
  headers.delete("Content-Disposition");

  if (metadata.disposition === "inline") {
    headers.set("Content-Disposition", "inline");
  } else if (metadata.disposition === "attachment") {
    const filename = metadata.attachmentFilename;
    if (filename) {
      headers.set(
        "Content-Disposition",
        `attachment; filename="${sanitizeAsciiFilename(filename)}"; filename*=UTF-8''${encodeRFC5987(filename)}`
      );
    } else {
      headers.set("Content-Disposition", "attachment");
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function sanitizeAsciiFilename(filename) {
  return filename.replace(/["\\]/g, "_");
}

function encodeRFC5987(value) {
  return encodeURIComponent(value)
    .replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    )
    .replace(/%(7C|60|5E)/g, (_, hex) => `%${hex.toLowerCase()}`);
}

// Global error hooks for extra robustness
try {
  self.addEventListener("error", (event) => {
    logError("global.error", (event && event.error) || event);
  });
  self.addEventListener("unhandledrejection", (event) => {
    logError("global.unhandledrejection", (event && event.reason) || event);
  });
} catch {}

// Load state on script startup
stateLoadedPromise = (async () => {
  try {
    await loadPersistedState();
  } catch (e) {
    logError("script.loadPersistedState", e);
  }
})();
