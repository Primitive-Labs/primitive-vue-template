# Primitive Template App

A production-ready Vue starter built on the Primitive platform. Ships Vue 3 + TypeScript + Vite + Tailwind 4 + shadcn-vue + Pinia + vue-router, wired to the Primitive client (`js-bao-wss-client`, `js-bao`) with sign-in, onboarding, an app shell and one build that runs on Primitive hosting or any static host already in place. All of it is code in this app: change it like any other source.

For platform concepts and API reference (sign-in, databases, server functions, prompts, integrations, etc.), see the **Primitive Docs**: https://primitive-labs.github.io/primitive-docs-site/ — or use the CLI (see below).

## Install the Primitive CLI

The Primitive CLI (`primitive-admin`) is required for app setup, OAuth/origin configuration, and on-demand documentation. Install once, globally:

```bash
pnpm add -g primitive-admin   # or: npm install -g primitive-admin
primitive login
primitive whoami    # confirm app + server endpoint (the app this project's environment names)
```

Once a project exists, this template pins its own `primitive-admin` in `package.json`: run the `primitive` commands below as `pnpm exec primitive …` rather than bare, which runs whatever version is installed globally on this machine instead of this project's pin.

For platform documentation, query the CLI directly rather than searching elsewhere:

```bash
primitive guides list           # browse available topics
primitive guides get <topic>    # fetch a specific guide
```

## Quick Start

### 1. Create your app

```bash
primitive init my-app --platform web
```

This creates the app on the platform, scaffolds this template, writes `primitive/config.json` with a `dev` Primitive environment bound to the new app, and allows `http://localhost:5173` (CORS and the sign-in-link callback).

### 2. Run it

```bash
cd my-app
pnpm dev
```

Visit `http://localhost:5173` and sign in with the code from the email.

## What's Included

### Sign-in
- One email carries a 6-digit code and a sign-in link; passkeys (WebAuthn, with conditional UI) and Google sign-in — all on `LoginPage.vue` (`PrimitiveLogin.vue`)
- `/oauth/callback` (`PrimitiveSignInCallback.vue`): the page an emailed link or the Google redirect opens; an expired link offers a resend to the same address, from any tab
- The login page and the sidebar show the app's icon (`iconUrl` under `[app]` in `app.toml`), or the first letter of its name on `brandColor` (`AppIcon.vue`); put an `<img>` in its place for a fixed picture
- The client chooses the link's target and parses the callback (`emailSignInLinkTarget()`, `handleSignInCallback()`); `src/lib/signInState.ts` adds where to continue
- `/onboarding` (`PrimitiveOnboarding.vue`): a new user's name (required) and photo, then the passkey prompt where the app offers passkeys
- `EditProfile.vue` (name, avatar) and `PasskeyManagement.vue` from the user menu
- `/logout` (`PrimitiveLogout.vue`): removes the member's data from the device, and asks first when some edits are not on the server yet — see [Signing Out](#signing-out)
- The route guard (`src/router/primitiveRouter.ts`): `requireSignIn` per route, plus an optional `authCheck` that reads the signed-in `user` and returns `true` or a redirect

### Invitations
- `/invite/accept` (`InviteAcceptPage.vue`) handles platform-issued invitation links and shows the invitation preview: the app, the inviter and what it shares
- Signed-in invitees accept in one step, or sign out and use a different account
- Signed-out invitees have the token stashed in sessionStorage (`src/lib/inviteToken.ts`) and carried through every sign-in method by `userStore`; sign-in returns them to the page, which shows the invitation accepted (or accepts it then, after a passkey sign-in)
- The page's decisions live in `src/lib/inviteLanding.ts`

### Offline
- An app that is already open keeps working without a connection. Opening it without one is a setting, off by default, with a passkey check on the device — see [Offline Launch](#offline-launch)

### Layout & chrome
- `AppLayout.vue` — collapsible sidebar (`AppSidebar.vue`) + content area for signed-in routes
- `LoginLayout.vue` — split layout for auth pages (login form + marketing carousel)
- `PrimitiveUserMenu`, `PrimitiveMobileTabBar`, `PrimitiveLoadingGate`, `PrimitiveLogoSpinner`, `DeleteConfirmationDialog` shared components
- `AppUpdateBanner` and `AppUpdateGate`: tell users a newer build exists, and stop a build that is no longer supported — see [App Versions and Updates](#app-versions-and-updates)

### UI kit
- shadcn-vue components under `src/components/ui/`: avatar, button, card, carousel, dialog, dropdown-menu, input, label, separator, sheet, sidebar, skeleton, tooltip (add more with `pnpm dlx shadcn-vue@latest add <name>`)
- Tailwind 4 with `tw-animate-css`; the design tokens are in `src/style.css`

### Data
- No data model ships: declare a db3 type in `primitive/<env>/db3-types/` and `pnpm codegen` generates its models (see [Adding a Database Type](#adding-a-database-type))
- `useJsBaoDataLoader` composable: loads a view's data and reloads on model changes and when a db3 becomes ready, gone or evicted
- db3s are kept on the device, in the browser's origin-private file system (OPFS), so they survive a reload and open offline; a second tab reaches the same copy. `src/config/storage.ts` wires up the storage engine, its worker and its tab-sharing broker, with nothing to configure

### Tests
- `pnpm test` runs vitest in Node, signed in as your test account (`src/tests/support/signIn.ts`); `src/tests/example.spec.ts` is the starting point — see [Tests](#tests)

### Deploy
- One build, `pnpm build`, for every host: the app reads its identity from `/__primitive/app.json` on its own origin — see [Deploying](#deploying)
- Primitive hosting via `primitive hosting deploy dist`; other hosts from `deploy-examples/` (Cloudflare Workers ships)

## Project Structure

```
deploy-examples/    One directory per host, each with its own README (cloudflare/)
primitive/
└── dev/db3-types/  Your db3 type files (one per type)
scripts/            build.mjs and dev.mjs (`pnpm build` / `pnpm dev`), codegen, child apps
src/
├── assets/         Static images
├── components/
│   ├── auth/       Login / logout / sign-in callback / onboarding / profile / passkeys
│   ├── shared/     User menu, loading gate, mobile tab bar, etc.
│   ├── ui/         shadcn-vue components
│   └── AppSidebar.vue
├── composables/    useJsBaoDataLoader
├── config/         appJson.ts — reads the app's identity at start-up; envConfig.ts — the client options; storage.ts — where db3s are kept on the device; offlineLaunch.ts — the offline launch setting
├── layouts/        AppLayout, LoginLayout
├── lib/            client, signInState, inviteToken, inviteLanding, logger, routeOrUrl, utils
├── models/         Generated by `pnpm codegen`: index.ts (allModels) + one directory per db3 type
├── pages/          HomePage, LoginPage, InviteAcceptPage, NotFoundPage
├── router/         routes.ts (createPrimitiveRouter), primitiveRouter.ts
├── stores/         userStore (sign-in, sign-out, profile, passkeys, device check)
├── tests/          example.spec.ts + support/signIn.ts
└── main.ts
```

## Adding a Database Type

1. Declare the type in `primitive/<env>/db3-types/<type>.toml` (beside `primitive/config.json`):

   ```toml
   [type]
   name = "notes"

   [models.notes]
   class_name = "Note"

   [models.notes.fields.id]
   type = "id"
   auto_assign = true
   indexed = true
   required = true

   [models.notes.fields.title]
   type = "string"
   ```

2. `primitive config push` to create the type on the platform.
3. `pnpm codegen` generates `src/models/notes/` and adds its models to `allModels` in `src/models/index.ts`, which the client is initialized with.
4. Import the models from `@/models/notes` and read them in a view with `useJsBaoDataLoader`.

Generated files are committed; never edit them. For field options, records and access: `primitive guides get databases`.

### Choosing which types the client generates

`pnpm codegen` generates every type file of the selected environment, or of the environment `"codegenEnvironment"` in `primitive/config.json` names: an app whose environment trees are copies of one another sets it so every build generates the same files. When some types are opened only by server functions, name the ones this client uses in a `bao-codegen.json` beside `package.json`:

```json
{ "types": ["notes", "contacts"] }
```

A name is a type file's name without `.toml`. The next `pnpm codegen` removes the generated `src/models/<type>/` of every type left out, and the client refuses to create or open a database of one (see [Defaults](#defaults)). Select the type that declares a model a selected type names in `[type] models`, or that model gets no class. Every selected type must exist in each environment the app builds or deploys for: codegen stops on a name with no type file. `{ "types": [] }` generates no models.

### Defaults

Two settings keep the app to the database types it declares:

- **Known types only.** `pnpm codegen` generates with `--known-types-only`, so the client refuses to create or open a database of a type this app was not generated with (`INVALID_ARGUMENT` with `details.reason` `"unknown-type"` on create, `DB3_TYPE_UNKNOWN_TO_CLIENT` on open). Pass `allowUnknownType: true` to let one database through, or set `knownTypesOnly` to `false` at the top of `scripts/codegen.mjs` to turn it off.
- **Untyped databases for admins.** `primitive init` set `untypedDb3Create = "admins"` on the app, so a member's `client.db3.create` without a `type` is refused with `DB3_CREATE_ROLE_REQUIRED`. Remove the line from `primitive/<env>/app.toml` and run `primitive config push --only app` to let members create untyped databases.

## Available Scripts

| Script | What it does |
|---|---|
| `pnpm dev [--env <name>]` | Run codegen, then start the Vite dev server, which answers `/__primitive/app.json` for the environment |
| `pnpm build [--env <name>]` | Run codegen, type-check, and build `dist/` for the environment, with its `__primitive/app.json`; other arguments go to `vite build` |
| `pnpm test` | Run codegen, then the `src/tests/` specs under vitest, signed in as `PRIMITIVE_TEST_EMAIL` |
| `pnpm preview` | Serve the production build locally |
| `pnpm codegen` | Regenerate the models from `primitive/<env>/db3-types/` and the function invokers from `functions/` |
| `pnpm type-check` | `vue-tsc --build` |
| `pnpm lint` | ESLint with `--fix --cache`, using the type-aware `recommendedTypeChecked` preset (unhandled promises, `async` without `await`, redundant assertions); findings are fixed in source, not suppressed. Also warns on every use of a deprecated platform API |
| `pnpm format` / `pnpm format:check` | Prettier write / check |
| `pnpm child:up <slug> [--port <n>]` | Create or resume a child app for this line of work, run `scripts/child-app-init`, push the tree into it, allow the dev port and select it (see below) |
| `pnpm child:down <slug> [--skip-teardown]` | Run `scripts/child-app-teardown`, then delete the child app |
| `pnpm clean` / `pnpm clean-modules` | Remove `dist/` / `node_modules` + lockfile |

## Tests

`pnpm test` runs the `.spec.ts` files under `src/tests/` with vitest in Node,
against the app's Primitive server. `signIn()` from `src/tests/support/signIn.ts`
signs your test account in as the app's client (`src/lib/client.ts`) and
returns it, so a spec can call the client directly or test code under
`src/lib/` that awaits `getAppClient()`:

```ts
const { client, email } = await signIn();
const profile = await client.me.get();
// A src/lib function that awaits getAppClient() runs as the test user too.
expect(await myEmail()).toBe(profile?.email);
await signOut(client);
```

`signOut()` disconnects the app's client; a later `signIn()` in the same file
signs in a new one.

### One-time setup

The test account signs in with the fixed code `000000`, which works only for a
`+primitivetest` address whose base your app lists in `testAccountBaseEmails`.
Add your base address to `primitive/<env>/app.toml`:

```toml
[app]
testAccountBaseEmails = ["you@yourdomain.com"]
```

then `primitive config push`. Any `you+primitivetest-<suffix>@yourdomain.com`
now signs in with `000000` (no email is sent) and is provisioned on first
sign-in; the bare base address is never a test account. Use a stable suffix per
machine or CI project so runs reuse one test user. An invite-only app admits
the address only once it is invited: `primitive users invite <app-id> <address>`.

### Running

```bash
PRIMITIVE_TEST_EMAIL="you+primitivetest-ci@yourdomain.com" pnpm test
```

Without `PRIMITIVE_TEST_EMAIL` the run fails, naming the variable.

`pnpm test` runs codegen first, which copies sql.js's wasm to
`public/sql-wasm.wasm` for the test client's database engine. A run that skips
it (`pnpm exec vitest run src/tests/<spec>.spec.ts` in a fresh checkout) fails
in `signIn()`, naming the file: run `pnpm codegen` once, or go through
`pnpm test`, which also takes a file filter (`pnpm test src/tests/<spec>.spec.ts`).

To run against another environment, pass vitest's `--mode` and keep a matching
`.env.<mode>` file — **without a `--` separator**:

```bash
PRIMITIVE_TEST_EMAIL="you+primitivetest-ci@yourdomain.com" pnpm test --mode staging
```

> `pnpm test -- --mode staging` does **not** work. vitest discards every argument
> after a bare `--`, so the mode flag (and any positional test filter) is
> dropped and the run silently loads the default `.env` — the suite passes
> green against the wrong backend and writes test data there. Log
> `import.meta.env.MODE` and `import.meta.env.VITE_API_URL` from a test if you
> need to confirm which environment a run used.

For CI systems that consume JUnit output:

```bash
PRIMITIVE_TEST_EMAIL="..." pnpm test --reporter=junit --outputFile=test-results.xml
```

### Gotchas

- `signIn()` takes the app ID and server URLs from the selected Primitive
  environment in `primitive/config.json` (`resolvePrimitiveEnv()` from
  `primitive-admin/vite`). Point a run at a different backend with
  `primitive env use <name>` or `PRIMITIVE_ENV=<name> pnpm test`; vitest
  `--mode` selects the `.env.<mode>` file for app behavior only.
- The test session lives about 30 minutes; split a longer suite.
- `signIn()` starts the app's client with its own options, which keep db3s in
  memory, rather than the app's client options: Node has no browser storage.
  If a spec imports `src/config/envConfig.ts`, it gets the storage options as
  plain URL strings and starts no worker.

## Configuration

Two files, two different jobs.

### Identity: `primitive/config.json`

The backend URL and app ID are typed **once**, here. `primitive init` writes
it, and every `primitive` command reads it. The build holds none of it:
`pnpm build` writes the selected environment's app ID, API URL and WebSocket
URL to `dist/__primitive/app.json`, and the app reads that file from its own
origin at start-up (`src/config/appJson.ts`), before it creates its client.
`pnpm dev` answers the same path.

```bash
primitive env list                 # what this project knows about
primitive env use prod             # point THIS machine at one
primitive env add alpha --api-url https://alpha.primitiveapi.com --app-id app_...
pnpm build --env alpha             # one build for another environment
```

`--env` beats `PRIMITIVE_ENV` and `primitive env use`. `primitive env use`
writes `.primitive/local.json`, which is gitignored — your choice of backend
never shows up as a file change. The committed `defaultEnvironment` stays the
team default a fresh clone resolves.

Name entries after the backend/app pair they point at (`prod`, `prod-test`,
`alpha`), not after a build stage.

### App behavior: `.env` files

The template ships `.env`. It carries no identity:

| Variable | Purpose |
|---|---|
| `VITE_APP_NAME` | The name the app shows: login page, browser tab, update messages. `primitive init` sets it |
| `VITE_OAUTH_REDIRECT_URI` | OAuth callback URL — must match what's configured with the OAuth provider and the Primitive admin |
| `VITE_LOG_LEVEL` | One of `debug`, `info`, `warn`, `error` |
| `VITE_BASE_URL` | Public base URL — used to generate links (e.g. invitation URLs) |

Do not set `VITE_APP_ID`, `VITE_API_URL` or `VITE_WS_URL`: the app does not
read them, and a build fails if its scripts would contain the app ID.

## Child Apps for Parallel Work

When several agents or git worktrees work on this app at once, give each line
of work its own child app — a copy of the selected environment's app that
shares its `primitive/<env>/` tree — so a `config push` from one branch never
reaches the others. With the parent environment selected:

```bash
pnpm child:up feature-x --port 5174
pnpm dev --port 5174
# ... work, push, test ...
pnpm child:down feature-x
```

`child:up` creates the child (or attaches or resumes one that exists), checks
that it is the environment it acts on, runs your `scripts/child-app-init`,
pushes the tree into it, allows `http://localhost:<port>` (default 5173) and
selects it. Rerun it to resume an interrupted run. `child:down` runs your
`scripts/child-app-teardown`, then deletes the child and its local state, and
selects the parent again when the child was selected.

The template ships neither hook: what a fresh child needs is your app's call.
Add them as executable files:

- `scripts/child-app-init` — seed the child: test users, databases, its own
  config vars (`primitive config set vars KEY=value`). It runs before the first
  push and on every `child:up`, so make it safe to repeat.
- `scripts/child-app-teardown` — revoke or delete anything the child created
  outside the platform (third-party connections, webhooks). Deleting the child
  doesn't reach those, so this is your app's responsibility;
  `child:down --skip-teardown` skips the hook and leaves them behind.

Both run from the project root with `PRIMITIVE_ENV` (the child), `CHILD_APP_ID`,
`CHILD_APP_SLUG` and `PARENT_ENV` set, and the init hook also gets
`CHILD_APP_PORT` (the `--port` value); address the child through
`PRIMITIVE_ENV`, not the selected environment. A slug must not be the name of
a committed environment. See `primitive guides get configuration` ("Child
apps") for the rest of the workflow.

## Optional: Set Up Git

```bash
cd my-app
git init
git add .
git commit -m "Initial commit from the Primitive template"
```

Then create a repo on GitHub (without README/.gitignore/license) and:

```bash
git remote add origin https://github.com/your-username/my-app.git
git branch -M main
git push -u origin main
```

## Sign-In Methods

`primitive init` leaves a new app ready for email sign-in from
`http://localhost:5173`: the email carries a code, and a link to
`/oauth/callback` because init put that URL in the app's
`[auth].emailRedirectUris`. Everything else is a setting in
`primitive/<env>/app.toml`, then `primitive config push`:

- **Email links on another origin** (a deployed site, another port): add that
  origin's `/oauth/callback` to `[auth].emailRedirectUris` and the origin to
  `[cors].allowedOrigins`. A link target missing from a non-empty list is
  refused; with the list empty the email carries the code alone.
- **Passkeys**: `passkeyEnabled = true` under `[auth]` and a relying-party
  entry for your domain in `[auth.passkeys]` (`primitive guides get
  authentication`). The login form then offers passkeys, onboarding asks new
  users to add one, and the user menu shows Manage Passkeys.
- **Google**: below.

## Setting Up Google Sign-In

Google OAuth is optional. Disable it by removing the OAuth section in your Primitive app config; otherwise:

### 1. Configure a Google OAuth client

In the [Google Cloud Console OAuth page](https://console.cloud.google.com/auth/clients):
- **Authorized JavaScript origins**: `http://localhost:5173` (and your production domain)
- **Authorized redirect URIs**: `http://localhost:5173/oauth/callback` (and your production callback)

Note the **Client ID** and **Client Secret**.

### 2. Register them with Primitive

**Via CLI:**

```bash
primitive apps oauth set-google --client-id YOUR_CLIENT_ID --client-secret YOUR_CLIENT_SECRET
primitive apps origins add http://localhost:5173
primitive apps origins add https://your-production-domain.com
```

**Via dashboard:** open your app at https://admin.primitiveapi.com/login → Google OAuth section → enable, paste credentials, add origins/callback URLs.

## App Versions and Updates

The app's version is the `version` in `package.json`. Every build (`pnpm dev`,
`pnpm build`) stamps it into the client as `appVersion`,
and the app's client version policy in `primitive/<env>/app.toml` decides what
users of that version see:

```toml
[clients.web]
latest = "1.4.0"         # below it: a dismissible "new version" banner
minRecommended = "1.2"   # below it: the banner recommends updating
minRequired = "1.0"      # below it: a full-screen gate with a Reload button
```

Push it with `primitive config push`. Raise `version` in `package.json` with
each release you want users to move to. A version is one to three
dot-separated numbers of up to six digits each, such as `1.4.2`; anything else
(`1.0.0-beta.1`, `v1.2`) stops the build with a message naming the value.

Every build also writes `version.json` beside the bundle, with the version, a
build id and the build time. The banner reads it from the page's origin when it
mounts, each time the page returns to the foreground and hourly, and shows the
"new version" banner when the origin serves a different build from the one the
page is running, even with no policy. `pnpm dev` writes no file and runs
no check.

- **The banner** (`src/components/shared/AppUpdateBanner.vue`) sits at the
  bottom of the screen with Reload and Dismiss. A dismissal lasts, across
  reloads, until a new reason appears: a raised `latest` or `minRecommended`,
  or another build on the origin.
- **The gate** (`src/components/shared/AppUpdateGate.vue`) covers the page
  while the version is below `minRequired` or the server refuses it, and goes
  away by itself when that changes. It cannot be dismissed.

Both reload the page; `updateUrl` is not used on the web. To remove either,
delete its file and its two lines (the import and the tag) in `src/App.vue`.

## Offline Launch

Off by default: opening the app needs a connection, and an app that is already
open works without one. To let the app open without a connection too, set this in
`src/config/offlineLaunch.ts`, then build and deploy:

```ts
export const offlineLaunch: boolean = true;
```

A member who has opened the deployed app once since then can open it offline, as
long as they were online within the past 7 days. They see their databases as this device last had them, and what they edit is sent
when the connection returns. Someone who is not signed in gets the login page,
which says it is offline and tries again.

`pnpm build` lists the app's files in `dist/sw.js`, and the service worker keeps
a copy of them. It uses the copy only when the network gives no answer, so
members online always get the build you deployed. A new build replaces the copy
once all its files have downloaded. Turning the setting off and deploying removes
it. `pnpm dev` keeps no copy: test an offline launch with `pnpm build` and
`pnpm preview`.

### The device check

A member who opens the app offline unlocks it with the passkey on this device
(fingerprint, face or device PIN). The app also opens as soon as the connection
returns.

- **Who is asked.** Members who signed in with a passkey kept on this device, or
  created one here, while the setting was on. Members who use only an emailed
  code or Google are not asked. After you turn the setting on, members who are
  already signed in are not asked until they next sign in with a passkey or
  create one.
- **It is a screen, not encryption.** It keeps someone who picks up the device
  out of the app. It does not protect the data in the browser's storage from
  someone who can read the browser's files.
- **A deleted passkey.** Deleting it in the app's Manage Passkeys ends the check
  on this device. A member who removed it from the device's own settings cannot
  unlock offline: they connect to open the app, then delete the passkey in
  Manage Passkeys.

The rules are in `src/lib/deviceUnlock.ts` and the screen is
`src/components/auth/DeviceUnlock.vue`.

### Gotchas

- **Keep `const SHELL = null;` in `public/sw.js`.** The build replaces that line
  with the file list, and stops when the setting is on and the line is missing.
- **Every file in `public/` must download with a plain `GET`.** One that does not
  answer with success keeps the new copy from being stored. Dotfiles,
  `_headers`, `_redirects`, source maps and other `.html` pages are left out.
- **A profile can be provisional offline.** When the device has no copy of the
  member's profile, `currentUser.properties` is empty until the server
  answers. An `authCheck` that grants more reads the real values once connected.
- **An app left open without a connection for more than about four minutes may
  stay offline** after the connection returns. Reload it to reconnect.

## Signing Out

Signing out removes the member's data from this device: their databases, edits
that were not sent, offline access and the remembered passkey. When some
edits are not on the server yet, or the app could not check, it asks first. Use
`src/components/auth/SignOutConfirm.vue` with `userStore.unsentEdits()` wherever
you add another sign-out, and pass the member you asked:

```ts
const startedAs = await userStore.signedInMember();
// ...ask when `await userStore.unsentEdits()` is not 0...
await userStore.logout(undefined, { startedAs });
```

When the server ends a session (it expired, or was revoked), the app goes to the
login page and removes nothing. The member's edits are sent when they sign in
again.

## Deploying

`pnpm build` writes one `dist/` that runs on any host. Choose where it goes:

```bash
pnpm build                       # or: pnpm build --env prod
```

- **Primitive hosting** serves it at `https://<slug>.primitive.app`:

  ```bash
  primitive hosting deploy dist --slug my-app     # first publish: claims the slug, lists the entries app.toml needs
  primitive hosting deploy dist                   # later publishes
  ```

  The first publish holds the slug and stops until the app trusts its origin:
  add the entries it prints to `primitive/<env>/app.toml`, then run the push
  and the deploy it prints. Hosting answers `/__primitive/app.json` for the app
  the slug belongs to, so one build runs as whichever app it is published to,
  and sign-in goes through the origin's proxy (the refresh token stays in an
  `HttpOnly` cookie).
- **Another host** follows `deploy-examples/<host>/README.md`. A static host
  serves `dist/` as it is, `__primitive/app.json` included, and the app calls
  the API directly. A host that runs code can put the auth proxy in front of
  it, as `deploy-examples/cloudflare/` does. Add the host's origin to
  `[cors].allowedOrigins` and its `/oauth/callback` to
  `[auth].emailRedirectUris` in `primitive/<env>/app.toml`, then
  `primitive config push --only app`.

### Gotchas

- **Deploy the whole `dist/`.** Without `__primitive/app.json` the app shows a
  page naming the file and stops before any API request.
