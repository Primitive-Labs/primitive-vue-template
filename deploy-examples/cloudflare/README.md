# Deploy to Cloudflare Workers

`worker.js` puts the Primitive auth proxy in front of `dist/`: the app signs
in through the Worker's origin, with the refresh token in an `HttpOnly`
cookie, and every other path is a file of the build. Run every command below
from the app's root unless it says otherwise.

## What you need first

- A Cloudflare account, and Wrangler logged in to it:

  ```bash
  cd deploy-examples/cloudflare
  pnpm install                    # installs Wrangler in this directory only
  pnpm exec wrangler login
  cd ../..
  ```

- The Worker's name: `name` in `wrangler.toml`. `primitive init` set it from
  the app's name. Change it before the first deploy if you want another one;
  it becomes part of the origin.

## Deploy

```bash
pnpm build
cd deploy-examples/cloudflare
pnpm exec wrangler deploy
```

`pnpm build` writes `dist/` for the selected Primitive environment (`dev` in
a new app). To deploy another environment you have added, build it with
`pnpm build --env <name>` and use the same `--env <name>` in the trust step
below. `wrangler deploy` uploads `worker.js` and `../../dist`. To serve
another environment, build for it and deploy again.

## Find the origin

`wrangler deploy` prints the Worker's URL:
`https://<name>.<your-subdomain>.workers.dev`. To use your own domain, add it
under **Workers & Pages → your Worker → Settings → Domains & Routes** in the
Cloudflare dashboard, or as a `routes` entry in `wrangler.toml`. Check the
origin answers the app:

```bash
curl https://<origin>/__primitive/app.json
# the build's appId, apiUrl and wsUrl, and authProxyBaseUrl: "https://<origin>/__primitive"
```

## Add the trust entries

The app refuses requests from an origin it does not list. In
`primitive/<env>/app.toml` for the environment you built:

```toml
[cors]
allowedOrigins = ["https://<origin>"]

[auth]
emailRedirectUris = ["https://<origin>/oauth/callback"]
```

Add the origin to the existing arrays rather than replacing them. With Google
sign-in, also add `https://<origin>/oauth/callback` to the Google web client's
redirect URIs. Then push that environment's settings:

```bash
primitive config push --only app                 # the selected environment
primitive --env <name> config push --only app    # the environment you built with --env <name>
```

## Count sign-in limits per user

Primitive limits failed sign-ins per address, and every request through this
Worker reaches it from Cloudflare's address, so without this step 20 failures
in an hour refuse sign-in for all your users. Store one secret in two places,
the app and the Worker:

```bash
SECRET="pap_$(openssl rand -hex 32)"
primitive secrets set PRIMITIVE_AUTH_PROXY_SECRET --value "$SECRET"    # add --env <name> for another environment
cd deploy-examples/cloudflare
printf %s "$SECRET" | pnpm exec wrangler secret put PRIMITIVE_AUTH_PROXY_SECRET
cd ../..
```

The value must be `pap_` followed by at least 32 characters. To rotate it, run
the same commands again. To turn it off, delete it in both places:

```bash
primitive secrets delete PRIMITIVE_AUTH_PROXY_SECRET
cd deploy-examples/cloudflare
pnpm exec wrangler secret delete PRIMITIVE_AUTH_PROXY_SECRET
```

A change takes up to about two minutes to apply everywhere. Until both places
hold the same value, all users share one count again.

## Preview a branch

Run a branch against a child app (an environment like any other) on a preview
URL, without touching the live Worker:

```bash
pnpm build --env feature-x
cd deploy-examples/cloudflare
pnpm exec wrangler versions upload --preview-alias feature-x
cd ../..
primitive apps children add-preview-origin feature-x <preview-origin>
```

`wrangler versions upload` prints the preview origin
(`https://feature-x-<name>.<your-subdomain>.workers.dev`). The last command
lets the child app trust it.

## Roll back

```bash
cd deploy-examples/cloudflare
pnpm exec wrangler deployments list
pnpm exec wrangler rollback <version-id>
```

A rollback serves an earlier upload of both `worker.js` and `dist/`, including
its `__primitive/app.json`.
