/**
 * @module provisionalProfile
 *
 * The profile of a member who is signed in while the server has not answered
 * and the device holds no copy of their profile. Its `properties` are empty
 * until the server answers.
 *
 * Kept free of imports so tests outside the template can load it.
 */
export function provisionalProfile(member: {
  userId: string;
  appId: string;
  /** The client's offline identity, when it has one. */
  identity: { email?: string; name?: string } | null;
}): {
  userId: string;
  email: string;
  name: string;
  appRole: string;
  appId: string;
  properties: Record<string, unknown>;
} {
  return {
    userId: member.userId,
    email: member.identity?.email ?? "",
    name: member.identity?.name ?? "",
    appRole: "member",
    appId: member.appId,
    properties: {},
  };
}
