/**
 * The `--env <name>` argument of `pnpm build` and `pnpm dev`.
 *
 * `--env <name>` (or `--env=<name>`) selects the Primitive environment for
 * the whole run: the scripts set `PRIMITIVE_ENV` for codegen and Vite alike,
 * so it wins over a `PRIMITIVE_ENV` already in the shell and over
 * `primitive env use`. Every other argument is passed on to Vite.
 */

/** Thrown for `--env` with no name; the message is the usage line. */
export class EnvArgError extends Error {}

/**
 * Splits `--env` out of `argv`. Returns the environment named (the last one
 * when `--env` is given more than once), how many times it was given, and
 * the remaining arguments in order. Throws an `EnvArgError` when `--env` has
 * no name.
 *
 * @param {string[]} argv
 * @param {string} usage The usage line for the error.
 * @returns {{ env: string | null, count: number, rest: string[] }}
 */
export function splitEnvArg(argv, usage) {
  let env = null;
  let count = 0;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let value;
    if (arg === "--env") {
      value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) value = "";
      else i += 1;
    } else if (arg.startsWith("--env=")) {
      value = arg.slice("--env=".length);
    } else {
      rest.push(arg);
      continue;
    }
    if (value.trim() === "") {
      throw new EnvArgError(`--env needs the name of a Primitive environment.\nUsage: ${usage}`);
    }
    env = value.trim();
    count += 1;
  }
  return { env, count, rest };
}

/**
 * Parses `process.argv` for a script: on a usage error prints it and exits 1;
 * otherwise sets `PRIMITIVE_ENV` when `--env` was given and returns the
 * arguments for Vite.
 *
 * @param {string} prefix The script's log prefix, e.g. `[primitive-build]`.
 * @param {string} usage
 * @returns {string[]}
 */
export function applyEnvArg(prefix, usage) {
  let parsed;
  try {
    parsed = splitEnvArg(process.argv.slice(2), usage);
  } catch (error) {
    if (!(error instanceof EnvArgError)) throw error;
    console.error(`${prefix} ${error.message}`);
    process.exit(1);
  }
  if (parsed.count > 1) {
    console.log(`${prefix} --env given more than once; using the last: "${parsed.env}".`);
  }
  if (parsed.env !== null) process.env.PRIMITIVE_ENV = parsed.env;
  return parsed.rest;
}
