/**
 * `pnpm dev [--env <name>] [vite options]`
 *
 * Codegen for the selected Primitive environment, then the Vite dev server,
 * which answers `/__primitive/app.json` for that environment
 * (`primitiveBuild()` in vite.config.ts).
 */
import { spawn } from "node:child_process";

import { applyEnvArg } from "./env-arg.mjs";

const PREFIX = "[primitive-dev]";
const USAGE = "pnpm dev [--env <name>] [vite options]";

const viteArgs = applyEnvArg(PREFIX, USAGE);

/** Runs `command args` with this process's output, resolving to its exit status. */
function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit", env: process.env });
    child.on("error", (error) => {
      console.error(`${PREFIX} ${command}: ${error.message}`);
      resolve(1);
    });
    child.on("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    // Stop the child with this process (Ctrl-C, or a test stopping the server).
    for (const name of ["SIGINT", "SIGTERM"]) process.on(name, () => child.kill(name));
  });
}

const codegen = await run("pnpm", ["codegen"]);
if (codegen !== 0) process.exit(codegen);
process.exit(await run("vite", viteArgs));
