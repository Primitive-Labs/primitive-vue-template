/**
 * @module signOutGuard
 *
 * Who a sign-out signs out. Signing out removes the member's data from the
 * device, so it needs a member who is signed in now: a session the server
 * ended keeps its data for the member's next sign-in.
 *
 * Kept free of imports so tests outside the template can load it.
 */

/** The member the client holds, restored offline included, or null for nobody. */
export function signOutMember(client: {
  authenticated: boolean;
  userId: string | null;
  offlineIdentity: { userId: string } | null;
}): string | null {
  const offline = client.offlineIdentity?.userId ?? null;
  return client.authenticated ? (client.userId ?? offline) : offline;
}

/**
 * Whether a sign-out may go ahead: someone is signed in, and it is the member
 * it was asked for (`startedAs`), when that was recorded.
 */
export function maySignOut(options: {
  startedAs?: string | null;
  now: string | null;
}): boolean {
  if (options.now === null) return false;
  return options.startedAs === undefined || options.startedAs === options.now;
}
