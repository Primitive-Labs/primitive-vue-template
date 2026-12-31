/**
 * Register the app's service worker (`public/sw.js`) and wait until it
 * controls the page, so the first view's `<img>` and `<video>` blob
 * downloads go through it and carry the signed-in user's auth.
 *
 * It registers the worker on every page load, so a reload picks up a new one.
 * It answers `true` at once when the page is already controlled (every visit
 * after the first), `true` on the next `controllerchange` otherwise, or
 * `false` once `timeoutMs` has passed. It answers `false` without throwing
 * when the browser has no service workers or registration fails, so the app
 * always mounts.
 *
 * Kept free of imports so tests outside the template can load it.
 */
export async function ensureServiceWorkerControl(
  options: { scriptUrl?: string; timeoutMs?: number } = {}
): Promise<boolean> {
  const { scriptUrl = "/sw.js", timeoutMs = 3000 } = options;
  const container =
    typeof navigator === "undefined"
      ? undefined
      : (navigator.serviceWorker as ServiceWorkerContainer | undefined);
  if (!container) return false;
  if (container.controller) {
    // Not awaited: the page has its worker, and offline there is no other.
    void refreshRegistration(container, scriptUrl);
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (controlled: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      container.removeEventListener("controllerchange", onControllerChange);
      resolve(controlled);
    };
    const onControllerChange = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    container.addEventListener("controllerchange", onControllerChange);
    const failed = (error: unknown) => {
      console.error("[SW] registration failed", error);
      finish(false);
    };
    try {
      container
        .register(scriptUrl)
        .then(() => {
          if (container.controller) finish(true);
        })
        .catch(failed);
    } catch (error) {
      failed(error);
    }
  });
}

/** Register the worker again, and look for a new one. */
async function refreshRegistration(
  container: ServiceWorkerContainer,
  scriptUrl: string
): Promise<void> {
  let registration: ServiceWorkerRegistration;
  try {
    registration = await container.register(scriptUrl);
  } catch (error) {
    console.error("[SW] registration failed", error);
    return;
  }
  try {
    await registration.update();
  } catch (error) {
    console.debug("[SW] no update: the worker could not be fetched", error);
  }
}
