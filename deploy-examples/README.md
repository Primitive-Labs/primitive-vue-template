# Deployment examples

`pnpm build` writes one `dist/` that runs on any host. Primitive hosting is one
way to serve it (`primitive hosting deploy dist`); each directory here is
another, for a host you run yourself.

| Directory | Host |
|---|---|
| [`cloudflare/`](cloudflare/README.md) | Cloudflare Workers, with the auth proxy in front of `dist/` |

## The host contract

Whatever serves the app must:

1. **Serve every file of `dist/` at its path**, including
   `dist/__primitive/app.json` at `/__primitive/app.json`. The app reads its
   identity (app ID, API URL, WebSocket URL) from that file on every load,
   before it calls the API. Without it the app shows a page naming the file
   and stops.
2. **Answer any other path with `dist/index.html`** (a single-page fallback),
   so a deep link such as `/projects/42` opens the app.
3. **Serve `/.well-known/apple-app-site-association` as `application/json`**
   when the build has one (an environment with `iosAppId`), and nothing at that
   path when it has none.
4. **Serve `/sw.js` so that browsers check it again** (`Cache-Control: no-cache`,
   or no long `max-age`). It names the files of the build it came with. When the
   app opens offline (`src/config/offlineLaunch.ts`), the page at `/` must also
   keep the `<meta name="primitive-build">` tag the build wrote.
5. **Be trusted by the app.** Add the origin to `[cors].allowedOrigins` and
   `<origin>/oauth/callback` to `[auth].emailRedirectUris` in
   `primitive/<env>/app.toml` (and to the Google web client's redirect URIs if
   the app uses Google sign-in), then run `primitive config push --only app`.

A static host meets the contract with its own files and fallback setting; the
app then calls the API directly. A host that runs code can also mount the auth
proxy, `createAuthProxy` from `js-bao-wss-client/auth-proxy`, in front of the
files. Its `/__primitive/app.json` then adds `authProxyBaseUrl`, and sign-in
and refresh go through the origin, with the refresh token in an `HttpOnly`
cookie.

Two limits apply to any host you run yourself:

- **A build is for one Primitive environment.** Build with
  `pnpm build --env <name>` for each environment you deploy.
- **Nothing checks the schema at deploy time.** Push the environment's
  configuration (`primitive config push`) before you deploy a build that needs
  it.

## Adding a host

Add a directory beside `cloudflare/` with:

- `README.md` with the same sections, in this order: What you need first,
  Deploy, Find the origin, Add the trust entries, Preview a branch, Roll back.
  Give the host's own commands, starting from `pnpm build`.
- The host's configuration, reading `../../dist`.
- Its tooling as the directory's own dependency (`package.json`), so the app's
  `package.json` names no host and deleting the directory removes the host
  completely.
