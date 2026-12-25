/**
 * @module appJson
 *
 * Where the app gets its identity. The build holds no app id, API URL or
 * WebSocket URL: `pnpm build` writes them to `dist/__primitive/app.json`, and
 * whatever serves the app (Primitive hosting, a static host, the auth proxy in
 * `deploy-examples/`) answers that file on the app's own origin. The app
 * reads it once at start-up, before it creates its client:
 *
 * ```ts
 * const { appJson } = await loadAppJson();
 * // { appId, apiUrl, wsUrl, authProxyBaseUrl? }
 * ```
 *
 * The answer is checked here, once, so the rest of the start-up can trust it.
 * Anything else (a 404, an SPA fallback's HTML, a wrong shape) is an
 * `AppJsonError` whose reason names what was wrong. Each valid answer is kept
 * in local storage, and only a request that fails outright (the network, not
 * the origin) starts the app from it.
 *
 * Kept free of `@/` imports and `import.meta.env` so tests outside the
 * template can load it.
 */

/** Where the app reads its identity, on the page's own origin. */
export const APP_JSON_PATH = "/__primitive/app.json";

/** The local-storage key the last valid answer is kept under. */
export const APP_JSON_STORAGE_KEY = "primitive.app-json";

/** The identity the app starts with. */
export interface AppJson {
  /** The app's id. */
  appId: string;
  /** The API's base URL (`http:` or `https:`). */
  apiUrl: string;
  /** The WebSocket server's URL (`ws:` or `wss:`); derived from `apiUrl` when the answer has none. */
  wsUrl: string;
  /** The sign-in proxy's absolute base URL, when the origin has one in front of the app. */
  authProxyBaseUrl?: string;
}

/** The fields an answer may carry that the app reads, in the order they are checked. */
type AppJsonField = keyof AppJson;

/** Why the app cannot start: the origin did not answer a valid `app.json`. */
export class AppJsonError extends Error {
  /** The short reason, for the console line. Never holds the response body or a field's value. */
  readonly reason: string;
  /** The field that was wrong, when the answer had the wrong shape. */
  readonly field?: AppJsonField;

  constructor(reason: string, field?: AppJsonField) {
    super(`The app could not read ${APP_JSON_PATH}: ${reason}.`);
    this.name = "AppJsonError";
    this.reason = reason;
    this.field = field;
  }
}

/** Whether `value` parses as an absolute URL with one of `protocols`. */
function isUrlWith(value: string, protocols: readonly string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** The WebSocket URL of an API URL, as the auth proxy derives it: `https` → `wss`, `http` → `ws`. */
function wsUrlOf(apiUrl: string): string {
  return apiUrl.replace(
    /^http(s?):/i,
    (_match, secure: string) => `ws${secure}:`
  );
}

/**
 * Checks a parsed `app.json` and returns what the app reads from it.
 * `appId` and an `http(s)` `apiUrl` are required; `wsUrl` and
 * `authProxyBaseUrl` are checked when present. `environment` and unknown keys
 * are ignored. Throws an `AppJsonError` naming the first bad field, never its
 * value.
 */
export function parseAppJson(value: unknown): AppJson {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppJsonError("the answer is not a JSON object");
  }
  const record = value as Record<string, unknown>;
  const { appId, apiUrl, wsUrl, authProxyBaseUrl } = record;
  if (typeof appId !== "string" || appId.trim() === "") {
    throw new AppJsonError('the answer has no "appId" string', "appId");
  }
  if (typeof apiUrl !== "string" || apiUrl.trim() === "") {
    throw new AppJsonError('the answer has no "apiUrl" string', "apiUrl");
  }
  if (!isUrlWith(apiUrl, ["http:", "https:"])) {
    throw new AppJsonError(
      'the answer\'s "apiUrl" is not an http(s) URL',
      "apiUrl"
    );
  }
  if (
    wsUrl !== undefined &&
    (typeof wsUrl !== "string" || !isUrlWith(wsUrl, ["ws:", "wss:"]))
  ) {
    throw new AppJsonError('the answer\'s "wsUrl" is not a ws(s) URL', "wsUrl");
  }
  if (
    authProxyBaseUrl !== undefined &&
    (typeof authProxyBaseUrl !== "string" ||
      !isUrlWith(authProxyBaseUrl, ["http:", "https:"]))
  ) {
    throw new AppJsonError(
      'the answer\'s "authProxyBaseUrl" is not an absolute http(s) URL',
      "authProxyBaseUrl"
    );
  }
  const out: AppJson = {
    appId,
    apiUrl,
    wsUrl: wsUrl ?? wsUrlOf(apiUrl),
  };
  if (authProxyBaseUrl !== undefined) out.authProxyBaseUrl = authProxyBaseUrl;
  return out;
}

/** The parts of the `app.json` response that decide whether it is usable. */
export interface AppJsonAnswer {
  /** The HTTP status. */
  status: number;
  /** The `Content-Type` header, or null when there was none. */
  contentType: string | null;
  /** The body as text. */
  body: string;
}

/** The answer parsed as JSON, and what the app reads from it. */
interface ReadAnswer {
  raw: Record<string, unknown>;
  appJson: AppJson;
}

function readAnswer(answer: AppJsonAnswer): ReadAnswer {
  if (answer.status !== 200) {
    throw new AppJsonError(`the request answered HTTP ${answer.status}`);
  }
  const notJson =
    "the answer is not JSON (a static host's page for a missing file looks like this)";
  if (answer.contentType && /html/i.test(answer.contentType))
    throw new AppJsonError(notJson);
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.body);
  } catch {
    throw new AppJsonError(notJson);
  }
  const appJson = parseAppJson(parsed);
  return { raw: parsed as Record<string, unknown>, appJson };
}

/**
 * Reads the `app.json` response: a status other than 200, a body that is not
 * JSON (an SPA fallback's `index.html`) and JSON of the wrong shape each give
 * an `AppJsonError` with its own reason. The body is never quoted.
 */
export function readAppJsonAnswer(answer: AppJsonAnswer): AppJson {
  return readAnswer(answer).appJson;
}

/** The part of `Storage` the loader uses. */
export type AppJsonStorage = Pick<Storage, "getItem" | "setItem">;

/** What `loadAppJson` started from. */
export interface LoadedAppJson {
  appJson: AppJson;
  /** `origin` for this load's answer; `stored` for an earlier one, used because the request failed. */
  source: "origin" | "stored";
  /** When the stored answer was received, for a `stored` start. */
  savedAt?: string;
}

/** The page's local storage, or null where there is none or reading it throws. */
function defaultStorage(): AppJsonStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function store(
  storage: AppJsonStorage | null,
  raw: Record<string, unknown>
): void {
  try {
    storage?.setItem(
      APP_JSON_STORAGE_KEY,
      JSON.stringify({ ...raw, savedAt: new Date().toISOString() })
    );
  } catch {
    // A blocked or full store only loses the fallback.
  }
}

function stored(storage: AppJsonStorage | null): LoadedAppJson | null {
  try {
    const text = storage?.getItem(APP_JSON_STORAGE_KEY);
    if (!text) return null;
    const value = JSON.parse(text) as Record<string, unknown>;
    const appJson = parseAppJson(value);
    const savedAt =
      typeof value.savedAt === "string" ? value.savedAt : undefined;
    return { appJson, source: "stored", ...(savedAt ? { savedAt } : {}) };
  } catch {
    return null;
  }
}

/**
 * Fetches and checks the origin's `app.json`: one uncached request to
 * `APP_JSON_PATH`, an absolute path, so a deep link reads the same file.
 * A valid answer is stored. When the request fails outright (the network,
 * not the origin), the stored answer is returned marked `stored`; with none,
 * it throws "the request failed". Any answer the origin does give that is
 * not a valid `app.json` throws, and the store is not read.
 */
export async function loadAppJson(
  options: { fetch?: typeof fetch; storage?: AppJsonStorage | null } = {}
): Promise<LoadedAppJson> {
  const fetchFn = options.fetch ?? fetch;
  const storage =
    options.storage === undefined ? defaultStorage() : options.storage;
  let response: Response;
  try {
    response = await fetchFn(APP_JSON_PATH, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  } catch {
    const fallback = stored(storage);
    if (fallback) return fallback;
    throw new AppJsonError("the request failed");
  }
  const { raw, appJson } = readAnswer({
    status: response.status,
    contentType: response.headers.get("content-type"),
    body: await response.text(),
  });
  store(storage, raw);
  return { appJson, source: "origin" };
}

/** The client's `auth.refreshProxy` option, or undefined for none. */
export type RefreshProxyOption =
  { baseUrl: string; passkey?: boolean } | undefined;

/**
 * The refresh proxy the client signs in through: the origin's proxy, with
 * passkey finish calls through it, when the answer names one; none (the API
 * directly) when it does not.
 */
export function refreshProxyOption(appJson: AppJson): RefreshProxyOption {
  return appJson.authProxyBaseUrl
    ? { baseUrl: appJson.authProxyBaseUrl, passkey: true }
    : undefined;
}

/** The text the page shows when the app cannot start. */
export function startupFailureMessage(error: unknown): string {
  const reason =
    error instanceof AppJsonError ? error.reason : "reading it failed";
  return [
    `This app reads its identity from ${APP_JSON_PATH} on its own origin, and this origin did not answer it: ${reason}.`,
    "",
    "`pnpm build` writes the file into dist/__primitive/. Deploy the whole dist/ directory, " +
      "or put the auth proxy in front of it (deploy-examples/).",
  ].join("\n");
}
