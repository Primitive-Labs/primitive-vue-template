/**
 * @module userStore
 *
 * Pinia store for the signed-in user.
 *
 * The `useUserStore` provides reactive access to:
 * - Current user profile and authentication status
 * - Network connectivity status
 * - Authentication configuration (OAuth, passkey, email sign-in availability)
 * - Every sign-in method, the sign-in callback, profile and avatar, passkeys
 *
 * The client owns the sign-in rules: where an emailed link lands
 * (`emailSignInLinkTarget()`) and which URLs are callbacks
 * (`handleSignInCallback()`). The store adds the app's continuation bag
 * (`src/lib/signInState.ts`) and its state.
 *
 * It also owns what the app shows of a session: who is signed in with or
 * without the server, when a session is over (`sessionEnded`), what a sign-out
 * removes (`logout`), and the device check of an offline launch.
 */
import type {
  JsBaoClient,
  JsBaoEvents,
  StatusChangedEvent,
  UserProfile,
} from "js-bao-wss-client";
import {
  AUTH_CODES,
  AuthError,
  googleWebClientAvailable,
} from "js-bao-wss-client";
import { defineStore } from "pinia";
import { ref } from "vue";
import { offlineLaunch } from "../config/offlineLaunch";
import {
  answeredWithin,
  completeForMember,
  readOwnProfile,
  SessionEndedError,
} from "../lib/authCompletion";
import {
  classifyAuthConfigFailure,
  type AuthConfigFailure,
} from "../lib/authConfigFailure";
import { getAppClient, getAppClientOptions } from "../lib/client";
import {
  forget,
  launchGate,
  OFFLINE_LAUNCH_WAIT_MS,
  recall,
  remember,
  rememberable,
  shouldForget,
  shouldLock,
  verifyOnDevice,
  type RememberedPasskey,
} from "../lib/deviceUnlock";
import { getPendingInviteToken, settleInviteToken } from "../lib/inviteToken";
import { inviteTokenAfterSignIn } from "../lib/inviteLanding";
import { appBaseLogger } from "../lib/logger";
import { provisionalProfile } from "../lib/provisionalProfile";
import { emailSignInRedirect, readStateBag } from "../lib/signInState";
import { maySignOut, signOutMember } from "../lib/signOutGuard";
import { countUnsentEdits } from "../lib/unsentEdits";
export { AUTH_CODES, AuthError } from "js-bao-wss-client";
export type { UserProfile } from "js-bao-wss-client";

/**
 * Authentication configuration returned from the server.
 * Indicates which auth methods are available for the app.
 */
export interface AuthConfig {
  appId: string;
  name: string;
  /** App access mode: public, invite-only, or domain-restricted */
  mode: "public" | "invite-only" | "domain";
  /** Whether waitlist is enabled for invite-only apps */
  waitlistEnabled: boolean;
  /**
   * Whether THIS (browser) client can start Google sign-in: the provider is
   * enabled and the `web` client entry is usable (#2891). Google registers a
   * client per platform, so there is no single server-side flag to read — an
   * app configured only for iOS is not available here.
   */
  googleAvailable: boolean;
  /** Whether passkeys are fully configured (enabled + rpId + rpName) */
  hasPasskey: boolean;
  /**
   * Whether email sign-in is available (#2884). ONE flag: one request sends
   * one email carrying a code and, when a link can be issued, a link — so
   * there is no method to enable, choose, or fall back to.
   */
  emailSignInEnabled: boolean;
  /** The app's icon, an https URL; null when none is set. */
  iconUrl: string | null;
  /** The app's brand color, `#` and six hex digits; null when none is set. */
  brandColor: string | null;
}

/**
 * Result from requesting a sign-in email.
 */
export interface EmailSignInRequestResult {
  ok: boolean;
}

/**
 * What `handleSignInCallback()` reports to the callback page: where to
 * continue and the onboarding hints, or why the link did not sign anyone in.
 */
export type SignInCallbackOutcome =
  | {
      ok: true;
      /** Where to continue after onboarding: the link's bag, else "/". */
      continueUrl: string;
      /** True if this is a newly created user (first sign-in). */
      isNewUser: boolean;
      /** True if the server suggests adding a passkey. */
      promptAddPasskey: boolean;
    }
  | {
      ok: false;
      /** The auth error code, when the failure carried one. */
      errorCode?: string;
      errorMessage: string;
      /** True if the link had expired or was already used. */
      tokenExpiredOrUsed: boolean;
      /** The address the link was sent to, for a resend; from the link's bag. */
      email?: string;
      /** Where the link would have continued; from the link's bag, else "/". */
      continueUrl: string;
      sessionEnded: false;
    }
  | {
      ok: false;
      /** The link worked, but the session ended before sign-in finished. */
      sessionEnded: true;
      /** Where the link would have continued, else "/". */
      continueUrl: string;
    };

/**
 * Information about a registered passkey.
 */
export interface PasskeyInfo {
  passkeyId: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt?: string;
  /** The start of the credential's id, as the server shortens it. */
  credentialIdPreview?: string | null;
}

/**
 * Result from verifying an OTP code.
 */
export interface OtpVerifyResult {
  /** False when the session ended before sign-in finished: nobody is signed in */
  ok: boolean;
  /** User profile after successful verification */
  user?: {
    userId: string;
    email: string;
    name?: string;
  };
  /** True if this is a newly created user (first sign-in) */
  isNewUser?: boolean;
  /** True if user should be prompted to add a passkey */
  promptAddPasskey?: boolean;
}

type AuthFailedPayload = JsBaoEvents["auth-failed"];

// Module-scoped lifecycle flags and resources
let initStarted = false;
// The client whose events the store follows, from the first one it gets.
let followed: JsBaoClient | null = null;
// How many sessions have ended. A wait that began before the last one ended
// (a profile on its way, an unlock) no longer applies.
let sessionsEnded = 0;
// Whether `currentUser` is the server's: loaded by a sign-in or a start that
// waited for it, or read since the page connected. Until then it is read again.
let profileFromServer = false;
// The store's reads of the profile the server has not answered yet.
const profileReads = new Set<Promise<unknown>>();
// Who the lock screen is for, and the passkey it asks for.
let lock: { userId: string; passkey: RememberedPasskey } | null = null;
// The unlock the browser is asking about now: aborting it takes its prompt down.
let unlockPrompt: AbortController | null = null;
// The sign-out under way: until it settles the client still holds the member
// who is leaving, and their data.
let signOutInProgress: Promise<void> | null = null;
// The relying party of each passkey ceremony started, by its challenge token.
const ceremonyRpIds = new Map<string, string>();
// The shortened credential id of every passkey listed on this page. Never
// emptied: a passkey keeps its id, and a late list can be another member's.
const passkeyPreviews = new Map<string, string | null | undefined>();
// De-duplicates concurrent loadAuthConfig() calls. Lazily fetched on first
// access so we don't pay the round trip on cold loads where the user is
// already authenticated and never sees the login UI. A sign-out empties it:
// what an earlier load answers then is dropped.
let authConfigPromise: Promise<void> | null = null;
// Ensures completeAuthentication() runs exactly once per login. The
// auth-success event can fire synchronously during a verify or a callback,
// starting a concurrent call that races the explicit one; the guard
// serialises them so isAuthenticated is set once the profile is loaded.
let completeAuthPromise: Promise<boolean> | null = null;

/** Where remembered passkeys are kept; read only inside `deviceUnlock`'s calls. */
const deviceStorage = () => localStorage;

export const useUserStore = defineStore("user", () => {
  const logger = appBaseLogger.forScope("userStore");

  /**
   * The currently authenticated user's profile, or null if not authenticated.
   */
  const currentUser = ref<UserProfile | null>(null);

  /**
   * Whether the user has a valid session right now.
   *
   * This is a live reactive signal, not a one-time gate — it can transition
   * in both directions at any time after initialization:
   * - `false → true`: returning user during initialize(), sign-in callback, code, passkey
   * - `true → false`: session expiry (auth-failed event), a sign-out here or in another tab
   *
   * Components inside AppLayout can assume this is true (the layout gates on it).
   * Components outside AppLayout should watch this reactively.
   */
  const isAuthenticated = ref(false);

  /**
   * Whether a sign-out here is still removing the member's data.
   * `isAuthenticated` turns false when it ends; until then the router and
   * AppLayout already show none of the app, and the login page waits.
   */
  const isSigningOut = ref(false);

  /**
   * Whether the app was opened offline and waits for the member to unlock it
   * with this device's passkey. `App.vue` shows the lock instead of the app
   * while it is. The member is signed in: `isAuthenticated` stays true.
   */
  const deviceLocked = ref(false);

  /**
   * Whether the app has network connectivity.
   */
  const isOnline = ref(false);

  /**
   * Whether the store has completed initialization (one-way: once true, stays true).
   *
   * After this is true, event listeners are registered, auth config is loaded,
   * and the store's reactive state is meaningful. Does NOT imply the user is
   * authenticated — check `isAuthenticated` for that.
   *
   * Used by the router guard to catch developer errors (navigating to protected
   * routes before the store is ready).
   */
  const isInitialized = ref(false);

  /**
   * Authentication configuration from the server.
   * Indicates which auth methods (OAuth, passkey, email sign-in) are available.
   */
  const authConfig = ref<AuthConfig | null>(null);

  /**
   * Set when {@link loadAuthConfig} fails to fetch the auth configuration
   * (e.g. the server is unreachable, or this app's origin / redirect URI is
   * not registered for the app server-side and gets rejected by CORS).
   *
   * When this is non-null, `authConfig` is null and no sign-in methods can be
   * shown, so login pages should surface this message instead of rendering a
   * blank form.
   */
  const authConfigError = ref<string | null>(null);

  /**
   * Why the auth configuration did not load: `offline` when the server was not
   * reached, `blocked` when it was and refused this app's origin. Null exactly
   * when `authConfigError` is.
   */
  const authConfigFailure = ref<AuthConfigFailure | null>(null);

  // ---------------------------------------------------------------------------
  // The session
  // ---------------------------------------------------------------------------

  /** The member the client holds, restored offline included, or null. */
  const memberOf = (client: JsBaoClient): string | null =>
    signOutMember({
      authenticated: client.isAuthenticated(),
      userId: client.getUserId(),
      offlineIdentity: client.getOfflineIdentity(),
    });

  /** Take the lock down, with the browser's prompt when it is still asking. */
  const openLock = (): void => {
    deviceLocked.value = false;
    unlockPrompt?.abort();
  };

  /**
   * The session is over: the server rejected it, or someone signed out.
   * Changes only what the app shows. It asks the client for nothing, so a
   * rejected session keeps the member's data for their next sign-in.
   */
  const sessionEnded = (): void => {
    dropPending();
    isAuthenticated.value = false;
    currentUser.value = null;
  };

  /** Whatever still waits for this session's answers no longer applies. */
  const dropPending = (): void => {
    sessionsEnded += 1;
    completeAuthPromise = null;
    profileFromServer = false;
    openLock();
  };

  /**
   * The client reported the end of a session. During `logout()` here the store
   * turns signed out when that ends, not on the client's events at its start:
   * `App.vue` goes to the login page at that moment, and logout()'s caller may
   * have somewhere better.
   */
  const onClientSessionEnded = (): void => {
    if (!isSigningOut.value) sessionEnded();
  };

  /**
   * Follow the client's events. Every start and sign-in calls it, because the
   * first client can fail to start (offline, with nobody signed in). The
   * listeners stay through a sign-out, for whoever signs in next.
   */
  const follow = (client: JsBaoClient): void => {
    if (followed === client) return;
    followed = client;
    const eventLogger = logger.forScope("events");

    const netSnapshot = client.getNetworkStatus();
    isOnline.value = netSnapshot.isOnline;
    eventLogger.debug("Network status:", netSnapshot);

    client.on("status", ({ status, net }: StatusChangedEvent) => {
      eventLogger.debug("JsBaoClient status:", status, net);
      isOnline.value = !!net?.isOnline;
      if (status === "connected") onConnected(client);
    });

    // `on` takes a sync listener; the promises discarded here belong to
    // functions that catch their own failures.
    client.on("auth-success", () => {
      eventLogger.debug("Event Received: auth-success");
      // The same member's token was renewed, or someone signed in.
      const same =
        !isSigningOut.value &&
        isAuthenticated.value &&
        currentUser.value?.userId === memberOf(client);
      void (same ? refreshProfile(client) : completeAfterAuthSuccess());
    });

    // Update state but let the app handle navigation: App.vue watches
    // isAuthenticated and goes to login when it turns false.
    client.on("auth-failed", ({ message }: AuthFailedPayload) => {
      eventLogger.debug("Event Received: auth-failed:", message);
      // Reported too when the client gives up connecting but keeps the
      // session: the member is still signed in.
      if (!client.isAuthenticated()) onClientSessionEnded();
    });

    // A sign-out here or in another of the app's tabs.
    client.on("auth:logout", onClientSessionEnded);

    // Every other end of a session, such as `client.setToken(null)`.
    client.on("auth:state", () => {
      if (memberOf(client) === null) onClientSessionEnded();
    });
  };

  /** The server accepted the connection: nothing is offline any more. */
  const onConnected = (client: JsBaoClient): void => {
    openLock();
    void refreshProfile(client);
    // Menu items read the auth config; an offline start did not get it.
    if (authConfigFailure.value) void loadAuthConfig();
  };

  const completeAfterAuthSuccess = async (): Promise<void> => {
    try {
      await completeAuthentication();
    } catch (e: unknown) {
      logger.error("Completing authentication failed:", e);
    }
  };

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  /**
   * Initialize the user store. `main.ts` calls it once during bootstrap.
   *
   * Apps should watch `isAuthenticated` to handle sign-out events and redirect
   * to login as needed.
   */
  const initialize = async (): Promise<void> => {
    const initLogger = logger.forScope("initialize");
    if (initStarted) {
      initLogger.debug("Already initialized; skipping");
      return;
    }
    initStarted = true;

    // Initialize Auth and UserProfile
    try {
      initLogger.debug("Initialization started");
      const client = await getAppClient();

      // Auth config is loaded lazily on first read via loadAuthConfig().
      // Pages that render the login UI call it explicitly; passive
      // consumers (e.g., menu items) read `authConfig.value` and treat
      // null as "feature unavailable until loaded".

      follow(client);

      // Initialize authentication state
      const alreadyAuthenticated = client.isAuthenticated();
      initLogger.debug("Authentication state:", alreadyAuthenticated);

      if (alreadyAuthenticated) {
        // Side by side: a server that does not answer is waited for once.
        await Promise.all([
          completeAuthentication({
            profileWaitMs: offlineLaunch ? OFFLINE_LAUNCH_WAIT_MS : undefined,
          }),
          lockOfflineLaunch(client),
        ]);
      }

      // initialization complete
      isInitialized.value = true;
      initLogger.debug("Initialization complete");
    } catch (error) {
      initLogger.warn("Initialization error:", error);
      isInitialized.value = true;
    }
  };

  // ---------------------------------------------------------------------------
  // Auth: helpers and actions
  // ---------------------------------------------------------------------------

  /**
   * Lazily fetch the app's auth configuration (OAuth providers, passkey
   * support, email sign-in availability, access mode).
   *
   * Called by login-related pages on mount. Other pages may call it if they
   * need auth-config-derived UI (e.g., a "Manage Passkeys" menu item) —
   * they should still null-guard `authConfig.value` because the load is async.
   *
   * Idempotent: concurrent callers share the same in-flight promise, and
   * subsequent calls after a successful load return immediately.
   */
  const loadAuthConfig = async (): Promise<void> => {
    if (authConfig.value !== null) return;
    if (authConfigPromise) return authConfigPromise;
    const cfgLogger = logger.forScope("loadAuthConfig");
    const isDropped = () => authConfigPromise !== load;
    const load: Promise<void> = (async () => {
      try {
        const client = await getAppClient();
        await signOutInProgress;
        // A client that could not start offline may find a session only now.
        if (client.isAuthenticated() && !isAuthenticated.value) {
          await completeAfterAuthSuccess();
        }
        const config = await client.getAuthConfig();
        if (isDropped()) return;
        authConfig.value = {
          appId: config.appId,
          name: config.name,
          mode: config.mode as "public" | "invite-only" | "domain",
          waitlistEnabled: config.waitlistEnabled,
          // The SAME predicate `login()` re-checks below, computed once from
          // the client map. Before #2891 the button read `hasOAuth` and
          // `login()` gated on `hasWebOAuth`, so a native-only configuration
          // rendered a Google button that threw on click.
          googleAvailable: googleWebClientAvailable(config),
          hasPasskey: config.hasPasskey,
          emailSignInEnabled: config.emailSignInEnabled,
          iconUrl: config.iconUrl ?? null,
          brandColor: config.brandColor ?? null,
        };
        authConfigError.value = null;
        authConfigFailure.value = null;
        cfgLogger.debug("Auth config loaded:", authConfig.value);
      } catch (e: unknown) {
        cfgLogger.warn("Failed to fetch auth config:", e);
        // Surface the failure so login pages can show a clear message instead
        // of a blank form. With the server reachable, the most common cause is
        // a config mismatch: this app's origin / redirect URI is not registered
        // for the app server-side, so the server rejects the request via CORS.
        const failure = await classifyAuthConfigFailure({
          onLine: navigator.onLine,
          probe: reachApi,
        });
        if (isDropped()) return;
        authConfigFailure.value = failure;
        authConfigError.value =
          failure === "offline"
            ? "We couldn't reach the server. Check your internet connection, then try again."
            : "We couldn't load sign-in options from the Primitive server. The request was blocked or failed — most often because the address this app is served from isn't listed in this Primitive app's CORS Allowed Origins on the server.";
        authConfigPromise = null;
      }
    })();
    authConfigPromise = load;
    return load;
  };

  /**
   * Reach the API in a way CORS does not apply to: any answer resolves, and
   * only a server that is not there rejects.
   */
  const reachApi = async (): Promise<unknown> => {
    const { apiUrl } = getAppClientOptions() ?? {};
    if (!apiUrl) return undefined;
    return fetch(apiUrl, {
      mode: "no-cors",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
  };

  /**
   * Initiate the OAuth login flow.
   *
   * @param continueURL - Optional URL to redirect to after successful login
   * @throws Error if OAuth is not available
   */
  const login = async (continueURL?: string): Promise<void> => {
    const client = await getAppClient();
    const googleAvailable = await client.checkOAuthAvailable();
    if (!googleAvailable) throw new Error("OAuth is not available");
    const inviteToken = getPendingInviteToken() ?? undefined;
    await client.startOAuthFlow(continueURL, { inviteToken });
  };

  // ---------------------------------------------------------------------------
  // Email sign-in and the sign-in callback
  // ---------------------------------------------------------------------------

  /**
   * Request ONE email sign-in email: it carries a 6-digit code and, when the
   * client has a link target the app allow-lists, a sign-in link. The user
   * finishes with either.
   *
   * The link target is the client's (`emailSignInLinkTarget()`); the store
   * adds the app's continuation bag to it — where to continue, the address
   * (for a resend from another tab) and a pending invite token. With no
   * target the email carries the code alone.
   *
   * @param email - Email address to sign in
   * @param bag - Where to continue after sign-in
   * @throws AuthError if the request fails (e.g. INVITATION_REQUIRED, DOMAIN_NOT_ALLOWED)
   */
  const requestEmailSignIn = async (
    email: string,
    bag: { continueUrl?: string } = {}
  ): Promise<EmailSignInRequestResult> => {
    const emailLogger = logger.forScope("requestEmailSignIn");
    emailLogger.debug("Requesting email sign-in for:", email);

    try {
      const client = await getAppClient();
      const redirectUri = emailSignInRedirect(client.emailSignInLinkTarget(), {
        continueUrl: bag.continueUrl ?? "/",
        email,
        inviteToken: getPendingInviteToken() ?? undefined,
      });
      await client.emailSignInRequest(email, { redirectUri });
      emailLogger.debug("Email sign-in request successful");
      return { ok: true };
    } catch (err: unknown) {
      emailLogger.error("Email sign-in request failed:", err);
      throw err;
    }
  };

  /**
   * Finish a sign-in from the page an emailed link or an OAuth redirect
   * opened. The client applies the callback grammar and signs the user in;
   * this reports where to continue, or why the link did not sign anyone in.
   */
  const handleSignInCallback = async (): Promise<SignInCallbackOutcome> => {
    const callbackLogger = logger.forScope("handleSignInCallback");
    const inviteToken = getPendingInviteToken() ?? undefined;
    let continueUrl = "/";

    try {
      const client = await getAppClient();
      const result = await client.handleSignInCallback(undefined, {
        inviteToken,
      });
      continueUrl = result.continueUrl ?? "/";
      // A link opened in another tab has no pending token; the bag carried it.
      const carried = inviteTokenAfterSignIn(inviteToken, result.state);
      if (carried) settleInviteToken(carried);
      callbackLogger.debug("Signed in", {
        method: result.method,
        isNewUser: result.isNewUser,
      });

      await finishSignIn();

      return {
        ok: true,
        continueUrl,
        isNewUser: result.isNewUser ?? false,
        promptAddPasskey: result.promptAddPasskey ?? false,
      };
    } catch (err: unknown) {
      callbackLogger.error("Sign-in callback failed:", err);
      if (err instanceof SessionEndedError) {
        return { ok: false, sessionEnded: true, continueUrl };
      }
      const errorCode = err instanceof AuthError ? err.code : undefined;
      const errorMessage =
        err instanceof Error ? err.message : "Authentication failed";
      const message = errorMessage.toLowerCase();
      const tokenExpiredOrUsed =
        errorCode === AUTH_CODES.TOKEN_EXPIRED ||
        (errorCode === AUTH_CODES.INVALID_TOKEN &&
          !message.startsWith("sign-in callback refused")) ||
        message.includes("expired") ||
        message.includes("already used") ||
        message.includes("already been used");
      // A failed link is not handed back decoded, so read the app's own bag
      // for the address to resend to and where to go back.
      const bag = readStateBag(window.location.search);
      return {
        ok: false,
        errorCode,
        errorMessage,
        tokenExpiredOrUsed,
        email: bag?.email,
        continueUrl: bag?.continueUrl ?? "/",
        sessionEnded: false,
      };
    }
  };

  // ---------------------------------------------------------------------------
  // Finishing email sign-in with the code half of the email (#2884)
  // ---------------------------------------------------------------------------

  /**
   * Verify a one-time code and authenticate the user.
   *
   * @param email - Email address the code was sent to
   * @param code - The 6-digit code from the email
   * @returns Result with user info
   * @throws AuthError if verification fails (e.g., INVALID_TOKEN, OTP_MAX_ATTEMPTS)
   */
  const verifyOtp = async (
    email: string,
    code: string
  ): Promise<OtpVerifyResult> => {
    const otpLogger = logger.forScope("verifyOtp");
    otpLogger.debug("Verifying OTP for:", email);

    try {
      const client = await getAppClient();
      const inviteToken = getPendingInviteToken() ?? undefined;
      // Cast result to include promptAddPasskey which is returned by the API
      // but not yet in the public types (isNewUser is already surfaced).
      const result = (await client.otpVerify(email, code, { inviteToken })) as {
        user: { userId: string; email: string; name?: string };
        isNewUser?: boolean;
        promptAddPasskey?: boolean;
      };
      if (inviteToken) settleInviteToken(inviteToken);

      otpLogger.debug("OTP verified successfully", {
        userId: result.user.userId,
        isNewUser: result.isNewUser,
        promptAddPasskey: result.promptAddPasskey,
      });

      // Signed out, here or in another tab, while the profile loaded.
      if (!(await completeAuthentication())) return { ok: false };

      return {
        ok: true,
        user: result.user,
        isNewUser: result.isNewUser,
        promptAddPasskey: result.promptAddPasskey,
      };
    } catch (err: unknown) {
      otpLogger.error("OTP verification failed:", err);
      throw err;
    }
  };

  // ---------------------------------------------------------------------------
  // Passkey Authentication
  // ---------------------------------------------------------------------------

  /**
   * Sign in using a passkey credential.
   * Uses the WebAuthn API via @simplewebauthn/browser.
   *
   * @param credential - The credential from startAuthentication()
   * @param challengeToken - The challenge token from passkeyAuthStart()
   * @returns Object containing isNewUser flag if this is the user's first sign-in
   */
  const signInWithPasskey = async (
    credential: unknown,
    challengeToken: string
  ): Promise<{ isNewUser?: boolean }> => {
    const passkeyLogger = logger.forScope("signInWithPasskey");
    passkeyLogger.debug("Signing in with passkey");

    try {
      const client = await getAppClient();
      const result = await client.passkeyAuthFinish(credential, challengeToken);
      const { userId } = result.user;

      passkeyLogger.debug("Passkey sign-in successful", {
        userId,
        isNewUser: result.isNewUser,
      });

      // Before the wait for the profile: the client has stored the session, so
      // a page closed during that wait still opens locked offline.
      if (memberOf(client) === userId) {
        rememberPasskey(client, userId, credential, challengeToken);
      }
      await finishSignIn();

      return { isNewUser: result.isNewUser };
    } catch (err: unknown) {
      passkeyLogger.error("Passkey sign-in failed:", err);
      throw err;
    }
  };

  /**
   * Start the passkey authentication flow.
   * Returns options to pass to startAuthentication().
   *
   * @returns Authentication options and challenge token
   */
  const startPasskeyAuth = async (): Promise<{
    options: unknown;
    challengeToken: string;
  }> => {
    const passkeyLogger = logger.forScope("startPasskeyAuth");
    passkeyLogger.debug("Starting passkey authentication");

    const client = await getAppClient();
    const result = await client.passkeyAuthStart();
    const { rpId } = result.options as { rpId?: string };
    if (rpId) ceremonyRpIds.set(result.challengeToken, rpId);
    passkeyLogger.debug("Passkey auth options received");
    return result;
  };

  /**
   * Register a new passkey for the current user.
   *
   * @param credential - The credential from startRegistration()
   * @param challengeToken - The challenge token from passkeyRegisterStart()
   * @param deviceName - Human-readable name for this passkey
   * @returns Result indicating success
   */
  const registerPasskey = async (
    credential: unknown,
    challengeToken: string,
    deviceName?: string
  ): Promise<{ success: boolean }> => {
    const passkeyLogger = logger.forScope("registerPasskey");
    passkeyLogger.debug("Registering passkey", { deviceName });

    try {
      const client = await getAppClient();
      const inviteToken = getPendingInviteToken() ?? undefined;
      // Whose passkey it is: someone else can be signed in when the answer comes.
      const userId = memberOf(client);
      const endedBefore = sessionsEnded;
      const result = await client.passkeyRegisterFinish(
        credential,
        challengeToken,
        deviceName,
        { inviteToken }
      );
      if (inviteToken) settleInviteToken(inviteToken);
      if (
        userId !== null &&
        sessionsEnded === endedBefore &&
        memberOf(client) === userId
      ) {
        rememberPasskey(client, userId, credential, challengeToken);
      }
      passkeyLogger.debug("Passkey registered successfully");
      return result;
    } catch (err: unknown) {
      passkeyLogger.error("Passkey registration failed:", err);
      throw err;
    }
  };

  /**
   * Start the passkey registration flow.
   * Returns options to pass to startRegistration().
   *
   * @returns Registration options and challenge token
   */
  const startPasskeyRegistration = async (): Promise<{
    options: unknown;
    challengeToken: string;
  }> => {
    const passkeyLogger = logger.forScope("startPasskeyRegistration");
    passkeyLogger.debug("Starting passkey registration");

    const client = await getAppClient();
    const result = await client.passkeyRegisterStart();
    const { rp } = result.options as { rp?: { id?: string } };
    if (rp?.id) ceremonyRpIds.set(result.challengeToken, rp.id);
    passkeyLogger.debug("Passkey registration options received");
    return result;
  };

  /**
   * List all passkeys registered for the current user.
   *
   * @returns Array of passkey information
   */
  const listPasskeys = async (): Promise<PasskeyInfo[]> => {
    const passkeyLogger = logger.forScope("listPasskeys");
    passkeyLogger.debug("Listing passkeys");

    try {
      const client = await getAppClient();
      const result = await client.passkeyList();
      passkeyLogger.debug("Passkeys retrieved", {
        count: result.passkeys.length,
      });
      const passkeys: PasskeyInfo[] = result.passkeys;
      for (const { passkeyId, credentialIdPreview } of passkeys) {
        passkeyPreviews.set(passkeyId, credentialIdPreview);
      }
      return passkeys;
    } catch (err: unknown) {
      passkeyLogger.error("Failed to list passkeys:", err);
      throw err;
    }
  };

  /**
   * Delete a passkey.
   *
   * @param passkeyId - ID of the passkey to delete
   * @returns Result indicating success
   */
  const deletePasskey = async (
    passkeyId: string
  ): Promise<{ success: boolean }> => {
    const passkeyLogger = logger.forScope("deletePasskey");
    passkeyLogger.debug("Deleting passkey", { passkeyId });

    try {
      const client = await getAppClient();
      // Whose passkey it is: someone else can be signed in when the answer comes.
      const userId = memberOf(client);
      const result = await client.passkeyDelete(passkeyId);
      passkeyLogger.debug("Passkey deleted successfully");
      if (userId !== null) {
        const member = { appId: client.getAppId(), userId };
        const passkey = recall(deviceStorage, member);
        const preview = passkeyPreviews.get(passkeyId);
        if (passkey && shouldForget(passkey.credentialId, preview)) {
          forget(deviceStorage, member);
        }
      }
      return result;
    } catch (err: unknown) {
      passkeyLogger.error("Failed to delete passkey:", err);
      throw err;
    }
  };

  /**
   * Rename a passkey.
   *
   * @param passkeyId - ID of the passkey to rename
   * @param newDeviceName - New name for the passkey
   * @returns The updated passkey info
   */
  const renamePasskey = async (
    passkeyId: string,
    newDeviceName: string
  ): Promise<PasskeyInfo> => {
    const passkeyLogger = logger.forScope("renamePasskey");
    passkeyLogger.debug("Renaming passkey", { passkeyId, newDeviceName });

    try {
      const client = await getAppClient();
      const result = await client.passkeyUpdate(passkeyId, {
        deviceName: newDeviceName,
      });
      passkeyLogger.debug("Passkey renamed successfully");
      return result.passkey;
    } catch (err: unknown) {
      passkeyLogger.error("Failed to rename passkey:", err);
      throw err;
    }
  };

  // ---------------------------------------------------------------------------
  // The device check of an offline launch
  // ---------------------------------------------------------------------------

  /** Remember the passkey a ceremony just used, when this device can unlock with it. */
  const rememberPasskey = (
    client: JsBaoClient,
    userId: string,
    credential: unknown,
    challengeToken: string
  ): void => {
    if (!offlineLaunch) return;
    const credentialId = rememberable(credential);
    if (!credentialId) return;
    remember(
      deviceStorage,
      { appId: client.getAppId(), userId },
      {
        credentialId,
        rpId: ceremonyRpIds.get(challengeToken) ?? window.location.hostname,
      }
    );
  };

  /**
   * Lock the app when it opened without the server for a member whose passkey
   * this device remembers. Runs before the app mounts.
   */
  const lockOfflineLaunch = async (client: JsBaoClient): Promise<void> => {
    const userId = memberOf(client);
    if (!userId) return;
    const passkey = offlineLaunch
      ? recall(deviceStorage, { appId: client.getAppId(), userId })
      : null;
    lock = passkey && { userId, passkey };
    const endedBefore = sessionsEnded;
    deviceLocked.value = await shouldLock({
      gate: () =>
        launchGate({
          enabled: offlineLaunch,
          restored: true,
          remembered: passkey !== null,
          supported: "PublicKeyCredential" in window,
          offlineIdentity:
            client.getOfflineIdentity() !== null && !client.getToken(),
          connected: client.getNetworkStatus().connected === true,
        }),
      wait: () => connectionOrTimeout(client, OFFLINE_LAUNCH_WAIT_MS),
      sessionEnded: () =>
        sessionsEnded !== endedBefore || memberOf(client) !== userId,
    });
  };

  /** Resolves at the connection, at the end of the session, or after `ms`. */
  const connectionOrTimeout = (
    client: JsBaoClient,
    ms: number
  ): Promise<void> =>
    new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        client.off("status", onStatus);
        client.off("auth-failed", onSession);
        client.off("auth:state", onSession);
        resolve();
      };
      const onStatus = ({ status }: StatusChangedEvent) => {
        if (status === "connected") finish();
      };
      const onSession = () => {
        if (memberOf(client) === null) finish();
      };
      const timer = setTimeout(finish, ms);
      client.on("status", onStatus);
      client.on("auth-failed", onSession);
      client.on("auth:state", onSession);
    });

  /**
   * Ask this device for the member's passkey and open the app once it verified
   * them. Call it from a click: browsers ask for a passkey only then. The
   * browser stops asking when the lock comes down meanwhile. Answers whether
   * the app is open.
   */
  const unlockDevice = async (): Promise<boolean> => {
    if (!deviceLocked.value || !lock) return !deviceLocked.value;
    const { userId, passkey } = lock;
    const endedBefore = sessionsEnded;
    const prompt = new AbortController();
    unlockPrompt = prompt;
    const verified = await verifyOnDevice({
      ...passkey,
      get: (options) => navigator.credentials.get(options),
      signal: prompt.signal,
    });
    if (unlockPrompt === prompt) unlockPrompt = null;
    const sameSession =
      sessionsEnded === endedBefore &&
      followed !== null &&
      memberOf(followed) === userId;
    if (verified && sameSession) openLock();
    return !deviceLocked.value;
  };

  // ---------------------------------------------------------------------------
  // Profile Management
  // ---------------------------------------------------------------------------

  /**
   * Supported content types for avatar upload.
   */
  type AvatarContentType =
    "image/png" | "image/jpeg" | "image/gif" | "image/webp";

  /** Maximum avatar file size in bytes (1MB server limit) */
  const MAX_AVATAR_SIZE = 1 * 1024 * 1024;

  /** Maximum dimension for avatar images */
  const MAX_AVATAR_DIMENSION = 1024;

  /**
   * Resize an image to fit within the server's size limit.
   * Uses canvas to progressively reduce quality/dimensions until under limit.
   *
   * @param imageData - Original image as Blob or File
   * @param contentType - The MIME type of the image
   * @returns Resized image blob (or original if already small enough)
   */
  const resizeAvatarImage = async (
    imageData: Blob | File,
    contentType: AvatarContentType
  ): Promise<Blob> => {
    const resizeLogger = logger.forScope("resizeAvatarImage");

    // If already under limit, return as-is
    if (imageData.size <= MAX_AVATAR_SIZE) {
      resizeLogger.debug("Image already under size limit", {
        size: imageData.size,
      });
      return imageData;
    }

    resizeLogger.debug("Resizing image", {
      originalSize: imageData.size,
      targetSize: MAX_AVATAR_SIZE,
    });

    // Load image into an Image element
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = URL.createObjectURL(imageData);
    });

    // Clean up object URL
    URL.revokeObjectURL(img.src);

    // Calculate new dimensions (maintain aspect ratio)
    let { width, height } = img;
    if (width > MAX_AVATAR_DIMENSION || height > MAX_AVATAR_DIMENSION) {
      const ratio = Math.min(
        MAX_AVATAR_DIMENSION / width,
        MAX_AVATAR_DIMENSION / height
      );
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    // Create canvas and draw resized image
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to get canvas context");
    }
    ctx.drawImage(img, 0, 0, width, height);

    // For JPEG/WebP, progressively reduce quality until under limit
    // For PNG/GIF, just use the resized dimensions
    const outputType = contentType === "image/gif" ? "image/png" : contentType;
    let quality = 0.9;
    let blob: Blob | null = null;

    while (quality >= 0.1) {
      blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, outputType, quality);
      });

      if (blob && blob.size <= MAX_AVATAR_SIZE) {
        resizeLogger.debug("Image resized successfully", {
          originalSize: imageData.size,
          newSize: blob.size,
          quality,
          dimensions: `${width}x${height}`,
        });
        return blob;
      }

      // Reduce quality for next iteration
      quality -= 0.1;
    }

    // If still too large after quality reduction, reduce dimensions further
    let scale = 0.8;
    while (scale >= 0.2) {
      const scaledWidth = Math.round(width * scale);
      const scaledHeight = Math.round(height * scale);

      canvas.width = scaledWidth;
      canvas.height = scaledHeight;
      ctx.drawImage(img, 0, 0, scaledWidth, scaledHeight);

      blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, outputType, 0.8);
      });

      if (blob && blob.size <= MAX_AVATAR_SIZE) {
        resizeLogger.debug("Image resized with dimension reduction", {
          originalSize: imageData.size,
          newSize: blob.size,
          dimensions: `${scaledWidth}x${scaledHeight}`,
        });
        return blob;
      }

      scale -= 0.1;
    }

    // Last resort: return the smallest we could get
    if (blob) {
      resizeLogger.warn("Could not resize image under limit, using smallest", {
        size: blob.size,
      });
      return blob;
    }

    throw new Error("Failed to resize image");
  };

  /**
   * Update the current user's profile (name and/or avatar URL).
   * The profile state (`currentUser`) updates automatically via client events.
   *
   * @param data - Profile fields to update
   * @returns The updated user profile
   */
  const updateProfile = async (data: {
    name?: string;
    avatarUrl?: string | null;
  }): Promise<UserProfile | null> => {
    const profileLogger = logger.forScope("updateProfile");
    profileLogger.debug("Updating profile", data);

    try {
      const client = await getAppClient();
      const session = sessionsEnded;
      const updatedProfile = await client.me.update(data);
      profileLogger.debug("Profile updated successfully", updatedProfile);

      // Update local state immediately (client also emits meUpdated event)
      if (
        session === sessionsEnded &&
        updatedProfile?.userId === currentUser.value?.userId
      ) {
        currentUser.value = updatedProfile;
        profileFromServer = true;
      }

      return updatedProfile;
    } catch (err: unknown) {
      profileLogger.error("Failed to update profile:", err);
      throw err;
    }
  };

  /**
   * Upload an avatar image for the current user.
   * Automatically resizes the image if it exceeds the server's 1MB limit.
   * After upload, the profile's avatarUrl is automatically updated.
   *
   * @param imageData - The image as a Blob or File
   * @param contentType - The MIME type of the image
   * @returns The new avatar URL
   */
  const uploadAvatar = async (
    imageData: Blob | File,
    contentType: AvatarContentType
  ): Promise<string> => {
    const avatarLogger = logger.forScope("uploadAvatar");
    avatarLogger.debug("Uploading avatar", {
      size: imageData.size,
      contentType,
    });

    try {
      // Resize image if needed to fit server limit
      const resizedImage = await resizeAvatarImage(imageData, contentType);

      // Determine output content type (GIF becomes PNG after resize)
      const outputContentType =
        contentType === "image/gif" && resizedImage !== imageData
          ? "image/png"
          : contentType;

      avatarLogger.debug("Uploading resized avatar", {
        originalSize: imageData.size,
        resizedSize: resizedImage.size,
        contentType: outputContentType,
      });

      const client = await getAppClient();
      const session = sessionsEnded;
      const result = await client.me.uploadAvatar(
        resizedImage,
        outputContentType
      );
      avatarLogger.debug("Avatar uploaded successfully", {
        avatarUrl: result.avatarUrl,
      });

      // Refresh the profile to get updated avatarUrl
      const updatedProfile = await client.me.get({ refreshNetwork: true });
      if (
        session === sessionsEnded &&
        updatedProfile?.userId === currentUser.value?.userId
      ) {
        currentUser.value = updatedProfile;
      }

      return result.avatarUrl;
    } catch (err: unknown) {
      avatarLogger.error("Failed to upload avatar:", err);
      throw err;
    }
  };

  /**
   * Get a suggested device name based on the current browser/platform.
   *
   * @returns Suggested device name string
   */
  const getSuggestedDeviceName = (): string => {
    if (typeof navigator === "undefined") return "Unknown Device";

    const ua = navigator.userAgent;
    let browser = "Browser";
    let os = "Device";

    // Detect browser
    if (ua.includes("Chrome") && !ua.includes("Edg")) {
      browser = "Chrome";
    } else if (ua.includes("Safari") && !ua.includes("Chrome")) {
      browser = "Safari";
    } else if (ua.includes("Firefox")) {
      browser = "Firefox";
    } else if (ua.includes("Edg")) {
      browser = "Edge";
    }

    // Detect OS
    if (ua.includes("iPhone")) {
      os = "iPhone";
    } else if (ua.includes("iPad")) {
      os = "iPad";
    } else if (ua.includes("Mac OS")) {
      os = "Mac";
    } else if (ua.includes("Windows")) {
      os = "Windows";
    } else if (ua.includes("Android")) {
      os = "Android";
    } else if (ua.includes("Linux")) {
      os = "Linux";
    }

    return `${browser} on ${os}`;
  };

  /**
   * The member's profile, from this device when it has one, else from the
   * server. A member restored offline may have neither: theirs holds what the
   * client knows, with empty `properties`, until the server answers.
   */
  const loadProfile = async (
    client: JsBaoClient,
    userId: string,
    profileWaitMs?: number
  ): Promise<{
    profile: UserProfile;
    source: "device" | "server" | "none";
  }> => {
    const authLogger = logger.forScope("loadProfile");
    try {
      const stored = await client.me.get({ waitForLoad: "local" });
      if (stored?.userId === userId) {
        return { profile: stored, source: "device" };
      }
      // No token means the server was not reached: asking would only wait.
      if (client.getToken()) {
        // Not the read's own `serverTimeoutMs`: the client reads the profile
        // at its start too, and a read that joins that one takes its timeout.
        const profile = await answeredWithin(
          profileFromNetwork(client, userId),
          profileWaitMs
        );
        if (profile) return { profile, source: "server" };
      }
    } catch (e: unknown) {
      authLogger.warn("Failed to fetch profile after authentication:", e);
    }
    return {
      profile: provisionalProfile({
        userId,
        appId: client.getAppId(),
        identity: client.getOfflineIdentity(),
      }),
      source: "none",
    };
  };

  /** The member's profile as the server has it, never another member's. */
  const profileFromNetwork = (
    client: JsBaoClient,
    userId: string
  ): Promise<UserProfile | null> => {
    const read = readOwnProfile({ userId, appId: client.getAppId() }, () =>
      client.me.get({ waitForLoad: "network" })
    );
    profileReads.add(read);
    const answered = () => profileReads.delete(read);
    void read.then(answered, answered);
    return read;
  };

  /**
   * Replace a profile the device had with the server's, once it answers. One
   * read before the page is connected is shown, and read again once it is: the
   * profile can have changed in between.
   */
  const refreshProfile = async (client: JsBaoClient): Promise<void> => {
    if (profileFromServer || !isAuthenticated.value || isSigningOut.value) {
      return;
    }
    const connected = client.getNetworkStatus().connected === true;
    try {
      await completeForMember({
        member: () => memberOf(client),
        sessionsEnded: () => sessionsEnded,
        load: async (userId) => {
          // The client answers a read with the request still on its way, which
          // is older than the connection: wait for that one to be over.
          if (connected) await Promise.allSettled(profileReads);
          return profileFromServer ? null : profileFromNetwork(client, userId);
        },
        commit: (profile) => {
          if (!profile || profileFromServer) return;
          currentUser.value = profile;
          profileFromServer = connected;
        },
      });
    } catch (e: unknown) {
      logger.warn("Reading the profile from the server failed:", e);
    }
  };

  /**
   * Complete the authentication flow: load the profile, then set the
   * authenticated state, so watchers on isAuthenticated see a current user.
   * A session that ended while the profile loaded stays ended, and one that is
   * signing out is over. Answers whether the member is signed in.
   *
   * This is the single entry point for all auth paths to finalize
   * authentication; every sign-in method calls it instead of setting
   * isAuthenticated directly.
   *
   * @param options.profileWaitMs - The most to wait for a profile the device
   *   does not have; the app then opens with what the client knows.
   */
  const completeAuthentication = async (
    options: { profileWaitMs?: number } = {}
  ): Promise<boolean> => {
    if (completeAuthPromise) {
      return completeAuthPromise;
    }

    const completion = (async () => {
      const authLogger = logger.forScope("completeAuthentication");
      authLogger.debug("Completing authentication flow");
      const client = await getAppClient();
      follow(client);
      await signOutInProgress;

      const completed = await completeForMember({
        member: () => memberOf(client),
        sessionsEnded: () => sessionsEnded,
        load: (userId) => loadProfile(client, userId, options.profileWaitMs),
        commit: ({ profile, source }) => {
          currentUser.value = profile;
          profileFromServer = source === "server";
          isAuthenticated.value = true;
        },
      });
      authLogger.debug("Authentication complete", { completed });
      // Without a token the server cannot be asked yet.
      if (client.getToken()) void refreshProfile(client);
      return completed;
    })();
    completeAuthPromise = completion;

    try {
      return await completion;
    } finally {
      // A session that ended meanwhile already made room for the next one.
      if (completeAuthPromise === completion) completeAuthPromise = null;
    }
  };

  /** Complete a sign-in the member just made; throws when it did not last. */
  const finishSignIn = async (): Promise<void> => {
    if (!(await completeAuthentication())) throw new SessionEndedError();
  };

  /** The member signed in now, restored offline included, or null for nobody. */
  const signedInMember = async (): Promise<string | null> => {
    try {
      return memberOf(await getAppClient());
    } catch {
      // The client could not start, which it does for anyone it can restore.
      return null;
    }
  };

  /**
   * How many edits on this device the server does not have: what signing out
   * would lose. Null when they could not be counted.
   */
  const unsentEdits = (): Promise<number | null> =>
    countUnsentEdits(async () => (await getAppClient()).db3.stored());

  /**
   * Sign the member out and remove their data from this device: databases,
   * files, unsent edits, offline access and the remembered passkey. The app's
   * own files stay. Ask first when `unsentEdits()` is not zero.
   *
   * With nobody signed in, or someone other than `startedAs`, it removes
   * nothing: a session the server rejected keeps its member's data.
   *
   * `isSigningOut` is true, and the promise pending, until their data is gone;
   * `isAuthenticated` turns false then.
   *
   * @param redirectTo - Optional URL to redirect to when signing out fails
   * @param options.startedAs - The member the sign-out was asked for
   */
  const logout = async (
    redirectTo?: string,
    options: { startedAs?: string | null } = {}
  ): Promise<void> => {
    // A client that could not start has nobody signed in.
    const client = await getAppClient().catch(() => null);
    if (signOutInProgress) return signOutInProgress;
    const userId = client && memberOf(client);
    if (!client || userId === null) {
      sessionEnded();
      return;
    }
    if (!maySignOut({ startedAs: options.startedAs, now: userId })) return;

    isSigningOut.value = true;
    dropPending();
    signOutInProgress = signOut(client, userId, redirectTo).finally(() => {
      signOutInProgress = null;
      isSigningOut.value = false;
    });
    return signOutInProgress;
  };

  const signOut = async (
    client: JsBaoClient,
    userId: string,
    redirectTo?: string
  ): Promise<void> => {
    // The next sign-in loads the options again; the login page waits for the
    // sign-out to finish before it does.
    authConfigPromise = null;
    authConfig.value = null;
    authConfigError.value = null;
    authConfigFailure.value = null;
    forget(deviceStorage, { appId: client.getAppId(), userId });
    let signedOut = true;
    try {
      await client.logout({
        wipeLocal: true,
        revokeOffline: true,
        clearOfflineIdentity: true,
      });
    } catch (e: unknown) {
      logger.warn("Logout error:", e);
      signedOut = !client.isAuthenticated();
      if (redirectTo) window.location.href = redirectTo;
    }
    if (signedOut) sessionEnded();
  };

  return {
    // state
    currentUser,
    isAuthenticated,
    isSigningOut,
    deviceLocked,
    isOnline,
    isInitialized,
    authConfig,
    authConfigError,
    authConfigFailure,

    // actions
    initialize,
    loadAuthConfig,
    login,
    signedInMember,
    unsentEdits,
    logout,

    // the device check of an offline launch
    unlockDevice,

    // email sign-in (#2884) — one request, one email, both credentials
    requestEmailSignIn,
    // the page an emailed link or an OAuth redirect opens
    handleSignInCallback,

    // finishing the sign-in: the code half of the same email
    verifyOtp,

    // passkey
    startPasskeyAuth,
    signInWithPasskey,
    startPasskeyRegistration,
    registerPasskey,
    listPasskeys,
    deletePasskey,
    renamePasskey,
    getSuggestedDeviceName,

    // profile
    updateProfile,
    uploadAvatar,
  };
});
