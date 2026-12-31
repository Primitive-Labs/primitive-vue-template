/**
 * @module unsentEdits
 *
 * How many edits on this device the server does not have yet: what a sign-out,
 * which removes the member's local data, would lose.
 *
 * Kept free of imports so tests outside the template can load it.
 */

/**
 * The pending writes of every database stored for the member
 * (`client.db3.stored()`), or `null` when the store could not be read, which
 * is not the same as none.
 */
export async function countUnsentEdits(
  stored: () => Promise<ReadonlyArray<{ pendingWrites: number }>>
): Promise<number | null> {
  try {
    const databases = await stored();
    return databases.reduce((sum, { pendingWrites }) => sum + pendingWrites, 0);
  } catch {
    return null;
  }
}

/**
 * What to ask before a sign-out that would lose `unsentEdits`, or null when
 * there is nothing to lose and no reason to ask.
 */
export function signOutQuestion(unsentEdits: number | null): string | null {
  if (unsentEdits === 0) return null;
  if (unsentEdits === null) {
    return "We couldn't check whether this device has edits that aren't on the server yet.";
  }
  return unsentEdits === 1
    ? "1 edit on this device isn't on the server yet."
    : `${unsentEdits} edits on this device aren't on the server yet.`;
}
