import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router/routes";
import { config, getJsBaoConfig, loadIdentity } from "./config/envConfig";
import {
  AppJsonError,
  startupFailureMessage,
  type LoadedAppJson,
} from "./config/appJson";
import { initializeAppClient } from "./lib/client";
import { ensureServiceWorkerControl } from "./serviceWorkerControl";
import { useUserStore } from "./stores/userStore";
import "./style.css";

async function bootstrap() {
  // Register the service worker now: it adds the user's auth to blob
  // downloads, so a blob's `downloadUrl` works as an `<img>` source. The app
  // mounts once it controls the page (or after a short wait), so the first
  // view's images go through it on a first visit too.
  const controlled = ensureServiceWorkerControl();
  // The app's identity, from /__primitive/app.json on this origin: fetched
  // beside the service worker's wait rather than after it.
  const identity = loadIdentity();

  let loaded: LoadedAppJson;
  try {
    loaded = await identity;
  } catch (error) {
    showStartupFailure(error);
    return;
  }
  if (loaded.source === "stored") {
    console.warn(
      `[primitive] app.json: the request failed; started from the answer stored ${loaded.savedAt ? `at ${loaded.savedAt}` : "earlier"}.`
    );
  }

  // Create Vue app and Pinia
  const app = createApp(App);
  const pinia = createPinia();
  app.use(pinia);

  // The app's client: created on first use from these options
  initializeAppClient(getJsBaoConfig());

  // Initialize user store (handles auth state)
  const userStore = useUserStore();
  await userStore.initialize();

  // Set browser tab title from config
  document.title = config.appName;

  // Install router and mount
  app.use(router);
  await controlled;
  app.mount("#app");
}

/**
 * The origin did not answer the app's identity: say so on the page, as text,
 * and stop before any API request.
 */
function showStartupFailure(error: unknown): void {
  const reason =
    error instanceof AppJsonError ? error.reason : "reading it failed";
  console.error(`[primitive] app.json: ${reason}`);
  const root = document.getElementById("app");
  if (root) {
    root.style.cssText =
      "max-width: 40rem; margin: 4rem auto; padding: 0 1rem; font: 16px/1.5 system-ui, sans-serif; white-space: pre-wrap;";
    root.textContent = startupFailureMessage(error);
  }
}

// Top-level entry: nothing can await it. A failed bootstrap is left to surface
// as an unhandled rejection so a broken start fails loudly.
void bootstrap();
