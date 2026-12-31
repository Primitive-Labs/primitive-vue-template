import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import vueJsx from "@vitejs/plugin-vue-jsx";
import { primitiveBuild } from "primitive-admin/vite";
import { defineConfig } from "vite";
import vueDevTools from "vite-plugin-vue-devtools";

import { offlineLaunch } from "./src/config/offlineLaunch.ts";
import { appVersion } from "./vite-plugins/appVersion.ts";
import { offlineShell } from "./vite-plugins/offlineShell.ts";
import { sqlJsNodeBuiltins } from "./vite-plugins/sqlJsNodeBuiltins.ts";

// https://vite.dev/config/
export default defineConfig(() => {
  return {
    plugins: [
      vue(),
      vueJsx(),
      vueDevTools(),
      tailwindcss(),
      // The build holds no app identity. This plugin resolves the Primitive
      // environment from primitive/config.json (select it with
      // `pnpm build --env <name>`, PRIMITIVE_ENV, or `primitive env use`)
      // and writes it to __primitive/app.json in the output, which the app
      // reads at start-up (src/config/appJson.ts); `pnpm dev` answers the
      // same path.
      primitiveBuild(),
      // sql.js (the in-browser database engine) requires fs, path and crypto
      // on its Node branch only; keep them out of the browser bundle.
      sqlJsNodeBuiltins(),
      // Stamps package.json's version into the client (appVersion) and writes
      // version.json beside the bundle for the update banner. Stops the build
      // on a version the client would refuse.
      appVersion(),
      // Stamps the build id into the page and, with offlineLaunch on, lists
      // the app's files in sw.js, which keeps them for an offline launch.
      offlineShell({ enabled: offlineLaunch }),
    ],
    build: {
      // Vite's chunk-size advisory is off: the Primitive client alone is far
      // past Vite's generic 500 kB default, so the advisory would fire on
      // every build of a fresh app. To turn it back on, set this just above
      // your own app's main chunk (in kB, as `vite build` prints it), or
      // delete the line for Vite's default. As your app grows, prefer
      // code-splitting with a dynamic import() per route.
      chunkSizeWarningLimit: 100_000,
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        // In browser bundles the js-bao client uses native WebSocket; stub the
        // Node `ws` package out of the bundle. Under vitest the tests run in
        // Node and need the real `ws`, so skip the stub there.
        ...(process.env.VITEST
          ? {}
          : {
              ws: fileURLToPath(
                new URL("./src/ws-browser-stub.js", import.meta.url)
              ),
            }),
      },
    },
  };
});
