import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import type { Plugin } from "vite";

import { newBuildId, VERSION_FILE } from "./appVersion.ts";

/** The line of `public/sw.js` the build replaces with its list. */
export const SHELL_PLACEHOLDER = "const SHELL = null;";

const WORKER_FILE = "sw.js";
const DOCUMENT_FILE = "index.html";

/**
 * Whether the app's shell holds a file of the build. Left out: the worker,
 * `version.json` and the platform's own files, which must come from the
 * network; source maps, which only developer tools read; and files a host
 * reads or treats in its own way (dotfiles, `_headers`, other HTML pages),
 * since one file that does not download fails the worker's install.
 */
export function belongsToShell(file: string): boolean {
  if (file === DOCUMENT_FILE) return true;
  if (file === WORKER_FILE || file === VERSION_FILE) return false;
  if (file.startsWith("__primitive/")) return false;
  if (file.split("/").some((part) => part.startsWith("."))) return false;
  if (file === "_headers" || file === "_redirects") return false;
  return !file.endsWith(".map") && !file.endsWith(".html");
}

/** Every file under `dir`, relative to it, with forward slashes. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(resolve(dir).length + 1)
        .split(sep)
        .join("/")
    );
}

/** The path a browser requests `file` with. */
function pathOf(file: string): string {
  return encodeURI(`/${file}`).replace(/[?#]/g, encodeURIComponent);
}

/**
 * The app's shell for an offline launch.
 *
 * Every build stamps its id into the page
 * (`<meta name="primitive-build" content="...">`), the id `appVersion()`
 * writes to `version.json`. With the setting on, the build also replaces
 * `const SHELL = null;` in the built `sw.js` with its id and the files it
 * wrote, which the worker then stores. With it off, `sw.js` is left as it is
 * and the worker keeps nothing.
 */
export function offlineShell(options: { enabled: boolean }): Plugin {
  let buildId = "";
  let publicDir = "";
  let outDir = "";
  let emitted: string[] = [];
  return {
    name: "offline-shell",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      const stamped: unknown =
        config.define?.["import.meta.env.VITE_APP_BUILD_ID"];
      buildId =
        (typeof stamped === "string" && (JSON.parse(stamped) as string)) ||
        newBuildId();
      publicDir = config.publicDir && resolve(config.publicDir);
      outDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { name: "primitive-build", content: buildId },
          injectTo: "head",
        },
      ];
    },
    writeBundle(_options, bundle) {
      emitted = Object.keys(bundle);
    },
    // Runs once the bundle and `public/` are both in the output directory.
    closeBundle() {
      if (!options.enabled || emitted.length === 0) return;
      const worker = join(outDir, WORKER_FILE);
      const source = existsSync(worker) ? readFileSync(worker, "utf-8") : "";
      if (source.split(SHELL_PLACEHOLDER).length !== 2) {
        throw new Error(
          `offlineLaunch is on, and public/${WORKER_FILE} does not hold the line the build replaces exactly once: ` +
            `\`${SHELL_PLACEHOLDER}\`. Put it back, or turn the setting off in src/config/offlineLaunch.ts.`
        );
      }
      const files = [
        ...new Set([...emitted, ...(publicDir ? filesUnder(publicDir) : [])]),
      ]
        .filter(belongsToShell)
        .sort()
        .map(pathOf);
      const shell = { buildId, document: `/${DOCUMENT_FILE}`, files };
      writeFileSync(
        worker,
        source.replace(
          SHELL_PLACEHOLDER,
          () => `const SHELL = ${JSON.stringify(shell)};`
        )
      );
    },
  };
}
