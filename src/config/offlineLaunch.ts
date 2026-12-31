/**
 * Whether the app opens with no network.
 *
 * `true`: the build lists the app's files in the service worker, which keeps
 * a copy of them on the device, and a signed-in member's app opens on the data
 * stored there. A member whose passkey this device remembers unlocks the app
 * with it first (`src/lib/deviceUnlock.ts`).
 *
 * `false`: opening the app needs the network. An app that is already open
 * works offline either way.
 *
 * Read by the app and by `vite.config.ts`, so a change takes effect with the
 * next build. `pnpm dev` never keeps the app's files.
 */
export const offlineLaunch: boolean = false;
