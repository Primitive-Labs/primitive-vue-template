/**
 * @module deviceUnlock
 *
 * The device check of an offline launch: with `offlineLaunch` on, a member
 * restored without the server unlocks the app with the passkey this device
 * holds. The passkey's id is remembered when they sign in with it or create
 * it; a member with none remembered is not asked.
 *
 * The check is a screen in the app, not encryption: it does not protect the
 * data stored in the browser from someone who can read its files.
 *
 * Kept free of imports so tests outside the template can load it.
 */

/** The passkey remembered for a member on this device. */
export interface RememberedPasskey {
  credentialId: string;
  rpId: string;
}

/**
 * The storage the entries are in, read inside each call: a browser that denies
 * storage can throw on `localStorage` itself.
 */
type EntryStorage = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
interface Member {
  appId: string;
  userId: string;
}

/** The most an offline launch waits for a connection before it locks. */
export const OFFLINE_LAUNCH_WAIT_MS = 3000;

const entryKey = ({ appId, userId }: Member) =>
  `primitive:device-unlock:${appId}:${userId}`;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * The id of the passkey a ceremony answered with, when it lives on this device
 * (`platform`): one on a phone or a security key cannot unlock the app here.
 */
export function rememberable(credential: unknown): string | null {
  if (!credential || typeof credential !== "object") return null;
  const { id, authenticatorAttachment } = credential as Record<string, unknown>;
  return authenticatorAttachment === "platform" ? text(id) : null;
}

/** Remember the member's passkey. A browser that refuses storage remembers none. */
export function remember(
  storage: EntryStorage,
  member: Member,
  passkey: RememberedPasskey
): void {
  try {
    storage().setItem(entryKey(member), JSON.stringify(passkey));
  } catch {}
}

/** The member's remembered passkey, or null: none, or an entry that cannot be read. */
export function recall(
  storage: EntryStorage,
  member: Member
): RememberedPasskey | null {
  try {
    const entry: unknown = JSON.parse(
      storage().getItem(entryKey(member)) ?? "null"
    );
    if (!entry || typeof entry !== "object") return null;
    const fields = entry as Record<string, unknown>;
    const credentialId = text(fields.credentialId);
    const rpId = text(fields.rpId);
    return credentialId && rpId ? { credentialId, rpId } : null;
  } catch {
    return null;
  }
}

export function forget(storage: EntryStorage, member: Member): void {
  try {
    storage().removeItem(entryKey(member));
  } catch {}
}

/** Whether the server's shortened id (`abcd...`) is the start of `credentialId`. */
export function matchesPreview(credentialId: string, preview: string): boolean {
  const start = preview.replace(/\.\.\.$/, "");
  return start.length > 0 && credentialId.startsWith(start);
}

/**
 * Whether deleting the passkey listed with `preview` forgets the remembered
 * one. With no preview to compare, it does: asking for a passkey that is gone
 * would keep the member out, and forgetting only skips the check.
 */
export function shouldForget(
  credentialId: string,
  preview: string | null | undefined
): boolean {
  return !preview || matchesPreview(credentialId, preview);
}

export interface LaunchGateInput {
  /** The `offlineLaunch` setting. */
  enabled: boolean;
  /** The member was restored at start-up, not signed in on this page. */
  restored: boolean;
  /** A passkey is remembered for them. */
  remembered: boolean;
  /** The browser can ask for a passkey. */
  supported: boolean;
  /** The client restored them without a token: the server was not reached. */
  offlineIdentity: boolean;
  connected: boolean;
}

/**
 * What a launch does: `open`, `locked`, or `wait` for the connection a member
 * with a stored token may still get.
 */
export type LaunchGate = "open" | "locked" | "wait";

export function launchGate(input: LaunchGateInput): LaunchGate {
  if (!input.enabled || !input.restored) return "open";
  if (!input.remembered || !input.supported) return "open";
  if (input.connected) return "open";
  return input.offlineIdentity ? "locked" : "wait";
}

/**
 * Whether the launch locks. `wait` ends at the connection or after
 * `OFFLINE_LAUNCH_WAIT_MS`; a session that ended meanwhile has nothing to lock.
 */
export async function shouldLock(options: {
  gate: () => LaunchGate;
  wait: () => Promise<void>;
  sessionEnded: () => boolean;
}): Promise<boolean> {
  let gate = options.gate();
  if (gate === "wait") {
    await options.wait();
    gate = options.gate();
  }
  return gate !== "open" && !options.sessionEnded();
}

const BASE64URL =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The bytes of an unpadded base64url string, as WebAuthn writes ids. */
function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Math.floor((value.length * 6) / 8));
  let bits = 0;
  let held = 0;
  let at = 0;
  for (const char of value) {
    held = ((held << 6) | BASE64URL.indexOf(char)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (held >> bits) & 0xff;
    }
  }
  return bytes;
}

/** The authenticator data's flags byte, and its "user verified" bit. */
const FLAGS_AT = 32;
const USER_VERIFIED = 0x04;

/**
 * Ask this device for the remembered passkey: true once it answered with that
 * passkey and verified the member (fingerprint, face or device PIN). Needs no
 * network: nothing is sent to the server, which is not reachable. Aborting
 * `signal` takes the browser's prompt down, and the answer is then false.
 */
export async function verifyOnDevice(
  options: RememberedPasskey & {
    /** `navigator.credentials.get`. */
    get: (options: CredentialRequestOptions) => Promise<Credential | null>;
    signal?: AbortSignal;
    randomBytes?: (length: number) => Uint8Array<ArrayBuffer>;
  }
): Promise<boolean> {
  const {
    get,
    signal,
    randomBytes = (length) => crypto.getRandomValues(new Uint8Array(length)),
  } = options;
  const id = base64UrlBytes(options.credentialId);
  try {
    const credential = await get({
      signal,
      publicKey: {
        challenge: randomBytes(32),
        rpId: options.rpId,
        allowCredentials: [
          { type: "public-key", id, transports: ["internal"] },
        ],
        userVerification: "required",
      },
    });
    if (!credential) return false;
    const { rawId, response } = credential as PublicKeyCredential;
    const answered = new Uint8Array(rawId);
    const { authenticatorData } = response as AuthenticatorAssertionResponse;
    const flags = new Uint8Array(authenticatorData)[FLAGS_AT] ?? 0;
    return (
      answered.length === id.length &&
      answered.every((byte, index) => byte === id[index]) &&
      (flags & USER_VERIFIED) !== 0
    );
  } catch {
    return false;
  }
}
