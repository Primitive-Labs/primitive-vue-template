---
name: primitive-platform
description: >
  Fetches the Primitive platform's agent guides and applies them. MUST be used whenever the user
  is writing or reviewing code that uses js-bao, js-bao-wss-client, primitive-functions,
  JsBaoClient (Swift), or any Primitive platform feature (databases, server functions,
  prompts, integrations, blobs, authentication, users/groups), and before running any `primitive`
  CLI command. All development guidance lives in the guides this skill fetches; after writing or
  modifying code that touches Primitive APIs, it cross-references the code against those guides
  and corrects mistakes. Use this skill even if the user doesn't explicitly ask for it. Also use it
  when something looks like a platform bug or missing platform capability, to record the platform
  feedback in the app's PRIMITIVE-FEEDBACK.md. Also trigger whenever the user wants to upgrade or
  update the app to a newer platform version — bumping js-bao, js-bao-wss-client, JsBaoClient or
  the primitive CLI, or moving an app off the retired `primitive-app` / `swift-primitive-app`
  libraries — which follows the "Upgrading Platform Libraries" workflow below.
allowed-tools: Bash, Read, Edit, Write, Glob, Grep, Agent
---

# Primitive Platform

Everything about how to build on Primitive — APIs, configuration, the CLI, patterns and
pitfalls — lives in the **agent guides** the `primitive` CLI serves. This skill tells you how to
get the right guides and when to read them. It deliberately teaches nothing about the platform
itself: never write Primitive code, answer a Primitive question, or run a Primitive command from
memory or from this file. Fetch the guide.

Every `primitive` command below is shorthand: inside a project that pins the CLI — a
`package.json` dependency, run as `pnpm exec primitive …`, or a build-script wrapper like the
Swift template's `scripts/codegen.sh --run-cli …` — run it through that wrapper, never a bare
`primitive`, so your commands resolve the same CLI the project's own build does, rather than a
third, unrelated copy. That is not always the project's pin: the Swift wrapper's resolution
prefers an installed `primitive` over its pin, so on a machine that has one installed, run the
version or range `.primitive-cli-version` names with
`npx -y "primitive-admin@$(cat .primitive-cli-version)" <args…>`, from the app's root folder
where that file is, or `PRIMITIVE_CLI` set to a matching install.

## Getting the guides

`primitive guides` works anywhere, inside a Primitive project or not.

```bash
primitive guides list                  # every topic: description, keywords, use cases, variants
primitive guides get <topic> --language <ts|swift> --platform <web|ios|macos>
primitive guides get <topic>           # the topic's default variant
```

- **Which topics.** Read the `list` output and fetch every guide whose topic the task touches.
  A feature usually spans several (a server function that writes a database and runs a prompt
  needs all three guides). Fetch them BEFORE writing code.
- **Which variant.** Pass the project's language and platform. A `Package.swift`,
  `*.xcodeproj`, or `project.yml` means `--language swift` with `--platform ios` or `macos`; a
  web app with `package.json` and `js-bao-wss-client` means `--language ts --platform web`. The
  `COMBINATIONS` column of `list` shows what each guide offers. The flags never fail: an unknown
  value or unavailable combination falls back to the default variant, so pass your best guess,
  or omit them when you can't tell. `--language` accepts `typescript`/`javascript`/`js` for `ts`.
- **Which channel.** Outside a project the CLI serves the production guides. Inside a project it
  serves the guides matching the server the project's current environment points at, so an app
  on the alpha environment reads the alpha guides. The version follows the installed
  `js-bao-wss-client`.
- **Freshness.** Guides are cached under `~/.primitive/guides/` for 24 hours. After upgrading the
  CLI or the libraries, pass `--refresh` on the first `list` and `get`.
- **Where to start.** `configuration` covers projects, environments, and pushing config;
  `databases` covers storing and partitioning data; `inspecting-and-debugging` covers reading a
  running app. For a CLI command you have not used, fetch the guide for its feature first.

## Writing code

1. Fetch the guides for every feature the change touches.
2. Follow them exactly: method names, argument order, lifecycle, configuration shapes, and the
   follow-up steps they name (codegen, pushing config, typechecking).
3. Never guess an API. If the guide you have does not answer the question, fetch the related
   guides it links before inventing anything. If none does, it is a platform gap: see "The
   platform feedback doc" below.
   Never use a rule set to control access: rule sets and the `primitive rule-sets` commands are
   deprecated, and no rule set is evaluated. Use the `access-control` guide's models instead.
   `config push` refuses any file under `rule-sets/`; delete them, and `config push --prune`
   removes the rule sets an app stores.
4. Before running a `primitive` command that changes server state, read the `Env | App | Server`
   header every command prints and confirm it names the environment you intend. The
   `configuration` guide explains projects and environments.
   If the change needs a `config push` to test and that environment is shared — with other
   developers, live users, or the user's own work in another worktree — recommend a child app
   instead, and follow the `configuration` guide's "Child apps" workflow.
5. A plain `primitive login` holds the default scope, which cannot delete apps other than
   `internal` ones (every child app is `internal`), cannot delete databases or change roles,
   and cannot write to an app whose protection level is `protected`. In a project it is pinned
   to the project's apps on that server. When a command is refused with a 403, act on its
   `code`, not on the command it prints:
   - `INSUFFICIENT_SCOPE`: it prints the exact `primitive login …` command that grants the
     missing scope (a missing `admin` prints `primitive login --step-up --scope … --app <id>`).
     Ask the user to run it (a step-up opens the browser), then retry once.
   - `PROTECTED_APP_STEP_UP_REQUIRED`: the app is protected. Ask the user to run the printed
     `primitive login --step-up --scope … --app <id>` command, then retry once. Never lower the
     app's `protection` to get past it.
   - `APP_NOT_PINNED`: the login's pins do not reach the app or route the command named. First
     confirm the command targets the app you intended (`primitive whoami` shows the pins); only
     then ask the user to run the `primitive -e <env> login` the error names, or the printed
     command. Never ask for `primitive login --app all` to get around a pin.
   - `PROTECTION_OWNER_ONLY` or `PROTECTION_FIXED_ON_CHILD`: the push changes a protection level
     this login may not change. Unless the user asked for the change, restore the `protection`
     line that `primitive config pull --only app` writes.

   If a command says *Your login predates scoped sessions*, ask the user to run
   `primitive login`. An unattended run uses a CI session the user creates with
   `primitive auth sessions create` and passes in `PRIMITIVE_TOKEN`; never create one yourself.
   The `configuration` guide has the details.

## Reviewing code (automatic, after every change)

After writing or modifying code that touches Primitive, review it without being asked:

1. **Identify the features touched.** Imports from `js-bao`, `js-bao-wss-client`,
   `primitive-functions`, or `JsBaoClient`; files in the project's configuration tree; model
   definitions and schemas. An import from `primitive-app` or `PrimitiveApp` means the app has
   not migrated off a retired library: report it, and point at the `changelog` guide's
   retirement entry (Step 6 of "Upgrading Platform Libraries").
2. **Fetch those guides** in the project's language and platform.
3. **Compare the code against them.** API usage, lifecycle, access and authorization, anything
   the guide warns against, and any follow-up step the guide requires that the change skipped.
4. **Fix what's wrong.** Cite the guide section, edit the file (don't just suggest), and name any
   command the user still needs to run. If nothing is wrong, say so briefly.

## When the user is starting a new feature

1. Run `primitive guides list` and pick every relevant topic.
2. Fetch those guides in the project's language and platform. In an app that still uses
   `primitive-app` or `PrimitiveApp`, build on the client and the app's own code rather than
   the retired library, and suggest the migration (Step 6 of the upgrade workflow).
3. Recommend a data model from the guides. If requirements are ambiguous, ask clarifying
   questions first: a data model is much easier to get right up front than to migrate.
4. Outline the implementation, citing the guide patterns it follows.
5. Write the code, then review it as above.

## When the user asks "How do I…?"

1. Find the topic with `primitive guides list`, then fetch it.
2. Answer from the guide, with its examples. Don't guess or invent APIs.
3. Point the user at the guide for more: `primitive guides get <topic>`.

## When the user is moving an app's data to another app

Fetch `primitive guides get databases` and follow its export and import steps. Never run an
export or import from memory: the guide has the commands, the order they run in, and what
does not travel.

## Upgrading Platform Libraries

When the user asks to upgrade the app to a newer platform version, follow this workflow.
An upgrade is not just a version bump: after the libraries move, workarounds built for old
platform bugs should come out, the starter template the app was scaffolded from has usually
moved too, and new platform capabilities should be considered. The refreshed guides are the
source of truth for what the platform can do now.

The first upgrade after the starter templates folded the app libraries in is also a
migration: an app on `primitive-app` (web) or `swift-primitive-app` (iOS) moves onto the
template's own code in Step 6. A library is retired when the `changelog` guide's **Breaking**
entries say so (`primitive guides get changelog --refresh`); npm may also mark the package
deprecated, but the changelog is the rule. Moving `js-bao-wss-client` or `JsBaoClient` forward
while keeping a retired library is not a path the platform tests (the frozen Swift library
can stop building against a newer client, and `primitive-app`'s peer range may refuse it), so
the choice is to migrate, or to stay on the whole old set for now. Never pin back or suppress
to keep both.

The backend is upgraded by the platform team, not by the app — the app only chooses which
environment it points at (see the `configuration` guide). A library upgrade against the production environment
needs no server-side changes.

### 1. Snapshot the current state

Snapshot each client the app has (an app with a web and an iOS client snapshots both):

- **Web.** Read `package.json` and note the installed versions of the platform packages:
  `js-bao`, `js-bao-wss-client`, and `primitive-admin` (the CLI, which is also a dev
  dependency: the template's build imports `primitive-admin/vite`). Check what's available:
  `pnpm view <pkg> dist-tags` for each. Compare the target tag's version against what's
  installed — a dist-tag can lag (or even point behind another tag), so confirm the upgrade
  actually moves forward before proceeding.
- **iOS.** Note the `JsBaoClient` package's `branch:` in `Package.swift` (and in `project.yml`
  when the app has one): `main` is production, `alpha` is alpha. Note the revision it is
  pinned to in `Package.resolved`, and the version in `.primitive-cli-version`.
- **Retired libraries.** A dependency the `changelog` guide's **Breaking** entries retire
  (`primitive-app` in `package.json`; the `PrimitiveApp` or `PrimitiveAppTesting` products of
  `swift-primitive-app` in `Package.swift` or `project.yml`) is never bumped. Note it for
  Step 6, which removes it. `pnpm view <pkg> deprecated` may confirm a retired npm package.
- Locate the app's platform feedback doc (convention below). Note its upgrade stamp and
  the tracked workarounds — Step 5 revisits each one.

### 2. Upgrade the CLI first

```bash
pnpm add -g primitive-admin@latest   # pnpm preferred; use npm if that's how the CLI was installed
```

Upgrading the CLI first matters for two reasons:

- The CLI bundles this skill and silently refreshes the installed copy on its next run.
  After upgrading, **re-read this skill file** — the guidance itself may have changed.
- The CLI serves the guides, and guides are cached at `~/.primitive/guides/` with a
  24-hour TTL. Nothing invalidates that cache when packages update, so after any upgrade
  pass `--refresh` on the first `primitive guides list` / `primitive guides get` calls
  (or clear the cache: `rm -rf ~/.primitive/guides`). Otherwise you may be reading
  yesterday's guides against today's libraries.

### 3. Upgrade the app's libraries

Web, with pnpm by default (use npm only if the app already uses npm):

```bash
pnpm add js-bao@latest js-bao-wss-client@latest   # the packages the app uses
pnpm add -D primitive-admin@latest                # the CLI the build imports from
```

iOS:

```bash
swift package update   # moves JsBaoClient to the newest commit on its branch
```

An iOS app built through Xcode also needs its project's packages updated: Xcode resolves
from its own copy of `Package.resolved`, so run Xcode's package update, or the template's
`scripts/sync-xcode-pins.sh`, which copies the root pin into the project (the template's
build scripts run it before every `xcodebuild`). Then set `.primitive-cli-version` to the
installed CLI's version (`primitive --version`). That file is only the codegen phase's
fallback: the phase runs `PRIMITIVE_CLI` when it is set, then an installed `primitive`, and
only when neither exists `npx` with the version the file pins.

A retired library stays where it is until Step 6 removes it.

Upgrade the libraries **before** fetching guides: the guides system selects its version
channel from the *installed* `js-bao-wss-client` major, so fetching first returns guides
for the old version.
Then refetch the guides for every feature area the app uses, passing `--refresh` on the
first call (and `--language swift` for an iOS app).

### 4. Fix breaking changes, then scan for deprecated API use

Run the app's typecheck/build. For every error, consult the refreshed guide for that
feature area and migrate the code to the current API — don't pin back or suppress. A
major version bump means breaking changes are expected; treat the migration as part of
the upgrade, not an optional follow-up.

Some errors mean a retired library, not an API change: `Cannot find module 'primitive-app'`
or a typecheck error on its exports (web), `no such module 'PrimitiveApp'`, or a frozen
`PrimitiveApp` that no longer builds against the updated `JsBaoClient` (iOS). Those are
the migration. Do Step 6 first, then come back here.

Once it builds, find every platform API the app still uses that the platform has
deprecated. A deprecated surface works today and is removed in a later major, so this
is the moment to warn the user, not the moment it breaks. Each surface marks its
deprecations where the toolchain already looks, so the scan is a lint or a build, not
a grep:

- **TypeScript (web) apps.** Every deprecated member of the platform packages carries
  a `@deprecated` note in its typings, and the `@typescript-eslint/no-deprecated` lint
  rule reports each use together with that note. The Vue starter template enables it
  for `src/`, so `pnpm lint` in an app on the current template lists them. An app
  whose lint config predates the rule reports nothing: pull the template's
  `eslint.config.ts` forward first (Step 6 covers the rest of the template; take that
  one file now), then lint.
- **Swift apps.** The client marks deprecations with `@available(*, deprecated,
  message:)`, so the compiler reports each use as a warning that names the
  replacement. Build the app and read the `is deprecated` warnings for the app's own
  sources, not its dependencies.
- **The configuration tree.** A deprecated key or spelling in the app's `primitive/`
  TOML is reported when the tree is pushed; the `configuration` guide explains how to
  check a tree without applying it. When the upgrade changes the tree and the
  environment it is pushed to is shared — with other developers, live users, or the
  user's own work in another worktree — push it to a child app first and verify it
  there, following the `configuration` guide's "Child apps" workflow; push to the
  shared environment once the upgrade is merged.

A surface an earlier scan reported as deprecated may since have been removed, and a
removed surface is not a lint warning but a build error, a refused request or a
refused push; the `changelog` guide's **Breaking** entries name each removal and its
replacement (collection `contextId`, for one, is now a resource metadata category
stamped with `initialMetadata` and read in rules as `md.self.<category>.<key>`).

Report every hit to the user as a list: file and line, the deprecated API, and the
replacement its note names (the `changelog` guide has the entry that deprecated it
and what replaced it). Don't migrate them unasked — some replacements change
behavior — but say which ones are a mechanical rename and offer to do those in the
same upgrade. A use the app keeps on purpose gets a lint suppression with the reason
beside it, so the next upgrade's scan does not report it again.

### 5. Retire resolved workarounds

For each workaround tracked in the feedback doc, re-test the underlying platform
behavior against the upgraded libraries (a small repro, or the app test that covers it).
If the platform now behaves correctly, remove the workaround code and move the item to
Resolved. If not, keep it and note the version it was last checked against. Stale
workarounds are a real cost — they mask platform behavior and confuse later readers —
so default to removing them the moment they're unnecessary.

### 6. Adopt template updates

When Step 1 found a retired library, this step is the upgrade. The `changelog` guide's
**Breaking** entry for the retirement lists the migration for each platform; follow it
rather than diffing file by file. In outline: the app moves to the template's client setup
(`src/lib/client.ts`), auth store and sign-in pages on the web, or to the template's
`AppState` and `AuthModel` with their views on iOS; `primitive-app/vite` becomes
`primitive-admin/vite`; the dev tools go; the in-app test groups move to plain vitest or
XCTest with the template's sign-in helper; and the dependency is dropped. The entry holds
the details. Then run the baseline diff below for everything else.

The migration replaces the library's starter pieces only. Where the app itself uses
something the template no longer has — user prefs, theming, group-aware routing, its root
document, its own data model — that use stays: the app changed it, so ask (the third case
below).

The app was scaffolded by `primitive init` from a starter template —
`Primitive-Labs/primitive-vue-template` for web apps, `Primitive-Labs/primitive-swift-template`
for iOS. Those templates keep moving with the platform: config, setup, and wiring fixes
land there and never reach an app generated months earlier. Scan the template the app came
from (both, if the app has a web and an iOS client) and pull forward what applies. Fetch
the branch matching the channel you're upgrading to — `main` for production, `alpha` for
alpha:

```bash
# Vue
curl -sL https://github.com/Primitive-Labs/primitive-vue-template/archive/refs/heads/main.tar.gz \
  | tar -xz -C /tmp
# Swift
gh api repos/Primitive-Labs/primitive-swift-template/tarball/main > /tmp/swift-template.tgz
```

Then compare the template against the app file by file:

- **The app never changed it → move it over.** Where the app still carries the template's
  version unchanged, take the newer one. That includes files the template has added since
  the app was scaffolded. No need to ask.
- **The app removed it → leave it removed.** A file or block the app deleted was deleted
  on purpose. Never restore it.
- **Both changed it → ask.** Where the app has its own edits to something the template
  also changed, don't overwrite. Say what the template's change does and why it landed,
  then ask whether to merge it in. Ask once per coherent change, not per hunk.

Telling those three cases apart needs a baseline: the template commit the app last synced
from, recorded in the feedback doc (below). With it, diff baseline→template to see what
the template changed and baseline→app to see what the app changed; only files in both
sets need a question. Without a stamp you can't tell an app edit from a template edit, so
treat every differing file as "ask" — and record the stamp this time.

### 7. Adopt and suggest new features

Re-run `primitive guides list` (topics appear and grow over time) and skim the refreshed
guides for the app's feature areas. Compare against what the app actually does:

- Where a new platform capability clearly replaces app-level code (less code, same
  behavior), adopt it as part of the upgrade.
- Where a capability opens something new but needs a product decision, don't build it —
  report it as a suggestion with a pointer to the relevant guide section.

### 8. Verify and stamp

Run the app's tests, apply the post-change review above to everything modified, and
update the feedback doc's upgrade stamp (date, channel, versions, and the template
commit synced in Step 6). Versions are the web packages' versions, or for iOS the
`JsBaoClient` branch and the revision `Package.resolved` now pins; an app with both
clients lists both. If the upgrade changed the configuration tree and the
environment is shared, verify against the child app from Step 4, not the shared
environment; the `configuration` guide's "Child apps" workflow covers applying the
merged tree to the parent and deleting the child.

### The platform feedback doc

Convention: a `PRIMITIVE-FEEDBACK.md` at the app root tracks the app's relationship to the
platform — when it was last upgraded, which workarounds exist for platform problems, and
what the app found missing or broken. This is what makes upgrades mechanical instead of
archaeological, and it is also how platform feedback reaches the platform team: **the
platform team reads this document. No issue is filed from an app.** If the app doesn't
have one, create it the first time there is something to record:

```markdown
# Platform Feedback

## Upgrade stamp
- Last upgraded: 2026-07-21
- Channel: production
- Versions: js-bao-wss-client 3.5.0, js-bao 0.12.0, primitive-admin 1.1.0
- Versions (iOS): JsBaoClient main @ a1d82eb
- Template: primitive-vue-template @ main 0f1c2d3

## Open items
- Symptom or missing capability. Evidence: `POST /app/x/api/databases` returns 500
  (error text below). Workaround: `src/lib/foo.ts:42` (retry loop). Remove when: the
  create returns 201 on the first call.

## Resolved
- Symptom. Workaround removed 2026-07-21.
```

**When something looks like a platform problem** — a bug in js-bao, the client library,
the CLI, or a capability the platform doesn't have — rather than a problem in the user's
app, write it into this document under **Open items**. That is the whole of what to do
with it; help the user work around the problem in the app, and record:

- **The symptom**: one line, what goes wrong or what is missing.
- **The evidence**: the exact call, config, or command and the verbatim error or
  response, in a fenced block if it is more than a line. Precision here is what lets the
  platform team reproduce it.
- **The workaround location**: `file:line` of the code the app carries because of it.
- **The condition for removing the workaround**: the observable platform behavior that
  means the workaround can come out. A later upgrade re-tests exactly this (Step 5).

Entries sometimes carry a platform issue number (Primitive-Labs members add them); items
without one are just as useful — the document is the feedback channel, not the tracker.
