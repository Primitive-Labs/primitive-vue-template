// Environment and client configuration for the template app
import { allModels } from "@/models";
import type { JsBaoClientOptions } from "js-bao-wss-client";
import type { LogLevel } from "@/lib/logger";
import { APP_VERSION } from "@/lib/appUpdate";
import { getDatabaseConfig } from "./storage";
import {
  performanceReportingEnabled,
  withPerformanceReporting,
} from "./performanceReporting";
import {
  loadAppJson,
  refreshProxyOption,
  type AppJson,
  type LoadedAppJson,
} from "./appJson";

/**
 * Path on the app's own origin that renders the OAuth / magic-link callback.
 * Must stay in sync with the callback route in router/routes.ts.
 */
const DEFAULT_OAUTH_CALLBACK_PATH = "/oauth/callback";

/**
 * Resolve the OAuth redirect URI to an absolute URL, defaulting to a path on
 * the origin the app is actually served from.
 *
 * OAuth providers and magic-link emails require an absolute callback URL, but
 * hard-coding the host/port is a footgun: run the app on a different port (or
 * domain) than VITE_OAUTH_REDIRECT_URI and the callback points at the wrong
 * place while the server's CORS / redirect-URI checks fail. So:
 *   - unset, or a relative path like "/oauth/callback" -> resolved against
 *     window.location.origin, so it always tracks where the app is served;
 *   - an absolute URL -> honored as-is (escape hatch for a fixed callback).
 *
 * The result is always absolute, so every consumer (the client, which builds
 * emailed links and OAuth redirects from it, and the router's callback-path
 * derivation) can rely on it being a full URL. This is the single place the
 * app resolves the redirect URI — read it via `config.oauthRedirectUri`
 * everywhere else.
 */
export function resolveOauthRedirectUri(): string {
  const configured = import.meta.env.VITE_OAUTH_REDIRECT_URI?.trim();
  const value = configured || DEFAULT_OAUTH_CALLBACK_PATH;
  const origin =
    typeof window !== "undefined" ? window.location.origin : undefined;
  try {
    // An absolute `value` ignores the base; a relative path resolves against it.
    return new URL(value, origin).toString();
  } catch {
    // No origin available (SSR/tests) with a relative value: return as-is.
    return value;
  }
}

// Config shared between router, client, and logging. The identity fields
// start empty: the build holds no app identity, and `loadIdentity()` fills
// them from the origin's /__primitive/app.json before the client is created.
export const config = {
  /** The name the app shows: VITE_APP_NAME in .env, which `primitive init` sets. */
  appName: import.meta.env.VITE_APP_NAME || "Primitive Template App",
  appId: "",
  apiUrl: "",
  wsUrl: "",
  oauthRedirectUri: resolveOauthRedirectUri(),
  logLevel: import.meta.env.VITE_LOG_LEVEL,
  /** What the origin answered at /__primitive/app.json. */
  appJson: null as AppJson | null,
};

/**
 * Fill in the app's identity before the client is created: fetch
 * `/__primitive/app.json` from the page's own origin. Resolves with what the
 * app started from (the origin's answer, or the stored one when the request
 * failed outright); rejects with an `AppJsonError` when the origin does not
 * answer a valid file.
 */
export async function loadIdentity(): Promise<LoadedAppJson> {
  const loaded = await loadAppJson();
  config.appJson = loaded.appJson;
  config.appId = loaded.appJson.appId;
  config.apiUrl = loaded.appJson.apiUrl;
  config.wsUrl = loaded.appJson.wsUrl;
  return loaded;
}

/**
 * The client options `main.ts` hands `initializeAppClient`, once
 * `loadIdentity()` has run: the origin's identity, the callback URL, session storage and the refresh proxy, the log
 * level, the app's `package.json` version (`appVersion`), the generated models (`@/models`, rewritten by `pnpm codegen`
 * from `primitive/<env>/db3-types/`), where db3s are kept on the device
 * (`./storage.ts`), and `performanceReporting: true` when the project
 * answered yes in primitive/config.json (`./performanceReporting.ts`).
 */
export function getJsBaoConfig(): JsBaoClientOptions {
  // Sign-in goes through the origin's proxy when app.json names one, and to
  // the API directly when it does not.
  const refreshProxy = config.appJson
    ? refreshProxyOption(config.appJson)
    : undefined;
  const auth = {
    persistJwtInStorage: true,
    ...(refreshProxy ? { refreshProxy } : {}),
  };

  return withPerformanceReporting<JsBaoClientOptions>(
    {
      appId: config.appId,
      apiUrl: config.apiUrl,
      wsUrl: config.wsUrl,
      oauthRedirectUri: config.oauthRedirectUri,
      auth,
      logLevel: getLogLevel(),
      models: allModels,
      databaseConfig: getDatabaseConfig(),
      // The app's package.json version, stamped in by vite-plugins/appVersion.ts;
      // undefined when package.json has none.
      ...(APP_VERSION ? { appVersion: APP_VERSION } : {}),
    },
    performanceReportingEnabled()
  );
}

const VALID_LOG_LEVELS: LogLevel[] = ["debug", "info", "warn", "error", "none"];

/**
 * Returns the desired log level for the template app.
 *
 * This is the only place the template reads VITE_LOG_LEVEL. The client
 * options and the app's loggers (`src/lib/logger.ts`) read it from here.
 *
 * This factory is called once during bootstrap and is not reactive.
 */
export function getLogLevel(): LogLevel {
  const raw = config.logLevel;
  if (!raw || typeof raw !== "string") return "warn";

  const normalized = raw.toLowerCase().trim() as LogLevel;
  return VALID_LOG_LEVELS.includes(normalized) ? normalized : "warn";
}
