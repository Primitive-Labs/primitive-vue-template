/**
 * `pnpm build [--env <name>] [vite build options]`
 *
 * One build for every host: codegen for the selected Primitive environment,
 * then the type check and the Vite build side by side. The build holds no
 * app identity; `primitiveBuild()` (vite.config.ts) writes it to
 * `dist/__primitive/app.json`, beside `build.json` and, when the environment
 * has `iosAppId`, `.well-known/apple-app-site-association`.
 *
 * Exits with the first non-zero status of the three steps.
 */
import { spawn } from "node:child_process";

import { applyEnvArg } from "./env-arg.mjs";

const PREFIX = "[primitive-build]";
const USAGE = "pnpm build [--env <name>] [vite build options]";

const viteArgs = applyEnvArg(PREFIX, USAGE);

/** Runs `command args` with this process's output, resolving to its exit status. */
function run(command, args) {
  console.log(`$ ${[command, ...args].join(" ")}`);
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit", env: process.env });
    child.on("error", (error) => {
      console.error(`${PREFIX} ${command}: ${error.message}`);
      resolve(1);
    });
    child.on("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

const codegen = await run("pnpm", ["codegen"]);
if (codegen !== 0) process.exit(codegen);

const [typeCheck, viteBuild] = await Promise.all([
  run("vue-tsc", ["--build"]),
  run("vite", ["build", ...viteArgs]),
]);
process.exit(typeCheck !== 0 ? typeCheck : viteBuild);
