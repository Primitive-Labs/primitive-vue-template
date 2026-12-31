/**
 * @module authCompletion
 *
 * Signing in waits for the member's profile, and a session can end during
 * that wait. What was loaded is used only for the member it was loaded for.
 *
 * Kept free of imports so tests outside the template can load it.
 */

/** A sign-in whose session ended before it finished: the member signs in again. */
export class SessionEndedError extends Error {
  constructor() {
    super("Your session ended before sign-in finished. Please sign in again.");
    this.name = "SessionEndedError";
  }
}

/** What `work` answers, or null once `ms` have passed. With no `ms`, it waits. */
export async function answeredWithin<T>(
  work: Promise<T>,
  ms?: number
): Promise<T | null> {
  if (ms === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The profile `read` answers, when it is `member`'s, else null. The client
 * shares a profile request that is still on its way, so just after a change of
 * account the first answer can be the last member's; the next is this one's.
 */
export async function readOwnProfile<
  T extends { userId: string; appId: string },
>(
  member: { userId: string; appId: string },
  read: () => Promise<T | null>
): Promise<T | null> {
  for (let reads = 0; reads < 2; reads += 1) {
    const profile = await read();
    if (!profile) return null;
    if (profile.userId === member.userId && profile.appId === member.appId) {
      return profile;
    }
  }
  return null;
}

/**
 * Load something for the signed-in member, then `commit` it, unless the client
 * no longer reports that member or a session ended meanwhile. Answers whether
 * it was committed.
 */
export async function completeForMember<T>(options: {
  /** The member the client reports now, or null. */
  member: () => string | null;
  /** How many sessions have ended: a change means this one may be over. */
  sessionsEnded: () => number;
  load: (userId: string) => Promise<T>;
  commit: (loaded: T, userId: string) => void;
}): Promise<boolean> {
  const userId = options.member();
  if (userId === null) return false;
  const endedBefore = options.sessionsEnded();
  const loaded = await options.load(userId);
  if (options.sessionsEnded() !== endedBefore) return false;
  if (options.member() !== userId) return false;
  options.commit(loaded, userId);
  return true;
}
