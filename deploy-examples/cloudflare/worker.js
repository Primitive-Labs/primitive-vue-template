/**
 * The app's Cloudflare Worker: the Primitive auth proxy in front of `dist/`.
 *
 * - `/__primitive/app.json` answers the build's identity plus
 *   `authProxyBaseUrl`, so the app signs in through this origin.
 * - `/__primitive/auth/*`, `/__primitive/oauth/*` and `/__primitive/passkey/*`
 *   go to the Primitive API, with the refresh token in an `HttpOnly` cookie
 *   on this origin.
 * - Everything else is a file of `dist/`, with `index.html` for any other
 *   path (`wrangler.toml` sets the single-page fallback).
 *
 * The app it serves is the one the build wrote to `dist/__primitive/app.json`:
 * build for another Primitive environment and redeploy to serve that one.
 *
 * With the secret `PRIMITIVE_AUTH_PROXY_SECRET` set, on this Worker and as an
 * app secret, sign-in rate limits count each browser's own address. Without
 * it, every user signing in through this Worker shares one count.
 */
import { createAuthProxy } from "js-bao-wss-client/auth-proxy";

const APP_JSON = "/__primitive/app.json";
const ASSOCIATION = "/.well-known/apple-app-site-association";

/** The build's own `app.json`, read from the assets; throws when the build has none. */
async function buildAppJson(env, request) {
  const answer = await env.ASSETS.fetch(new URL(APP_JSON, request.url));
  const type = answer.headers.get("content-type") ?? "";
  if (!answer.ok || !type.includes("json")) {
    throw new Error(`the build's ${APP_JSON} is missing: deploy the whole dist/ that pnpm build wrote`);
  }
  return answer.json();
}

/**
 * The association file as JSON, which Apple requires, when it is the
 * build's own file; a 404 when the assets answered the single-page fallback,
 * so Apple never reads `index.html` as the document. A 304 (the client's
 * cached copy is current) passes through unchanged.
 */
async function association(asset) {
  if (asset.status === 304) return asset;
  const type = asset.headers.get("content-type") ?? "";
  if (!asset.ok || type.includes("text/html")) return new Response("Not found", { status: 404 });
  const headers = new Headers(asset.headers);
  headers.set("content-type", "application/json");
  return new Response(asset.body, { status: asset.status, headers });
}

export default {
  async fetch(request, env) {
    const proxy = createAuthProxy({
      // Runs only for a path the proxy owns.
      app: () => buildAppJson(env, request),
      // Sent only when both are set. Cloudflare sets cf-connecting-ip itself, so a browser cannot choose it.
      edge: { token: env.PRIMITIVE_AUTH_PROXY_SECRET, clientAddress: request.headers.get("cf-connecting-ip") },
    });
    const answer = await proxy(request);
    if (answer) return answer;

    const asset = await env.ASSETS.fetch(request);
    const { pathname } = new URL(request.url);
    if (pathname === ASSOCIATION && (request.method === "GET" || request.method === "HEAD")) {
      return association(asset);
    }
    return asset;
  },
};
