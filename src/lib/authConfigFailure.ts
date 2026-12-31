/**
 * @module authConfigFailure
 *
 * Why the sign-in options did not load. The browser reports a refused origin
 * (CORS) and an unreachable server with the same error, so the login page
 * asks again in a way CORS does not apply to: an answer of any kind means the
 * server is there and refused this origin.
 *
 * Kept free of imports so tests outside the template can load it.
 */

/** `offline`: the server was not reached. `blocked`: it was, and refused this origin. */
export type AuthConfigFailure = "offline" | "blocked";

export async function classifyAuthConfigFailure(options: {
  /** `navigator.onLine`: false is certain, true is not. */
  onLine: boolean;
  /** Reaches the API in a way CORS does not block; rejects when it cannot. */
  probe: () => Promise<unknown>;
}): Promise<AuthConfigFailure> {
  if (!options.onLine) return "offline";
  try {
    await options.probe();
    return "blocked";
  } catch {
    return "offline";
  }
}
