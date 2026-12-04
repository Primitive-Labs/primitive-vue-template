import debounce from "lodash.debounce";
import type { ComputedRef, Ref } from "vue";
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  toRaw,
  unref,
  watch,
} from "vue";
import { getAppClient } from "../lib/client";
import { appBaseLogger } from "../lib/logger";

const logger = appBaseLogger.forScope("useJsBaoDataLoader");

type ModelClass = {
  subscribe: (cb: () => void) => () => void;
};

type MaybeRefBoolean = boolean | Ref<boolean> | ComputedRef<boolean>;
type MaybeRefQuery<Q> = Q | null | Ref<Q | null> | ComputedRef<Q | null>;

export interface UseJsBaoDataLoaderOptions<
  Data,
  Q extends Record<string, unknown> = Record<string, unknown>,
> {
  /**
   * Models to subscribe to: a change to any of them reloads. Each exposes
   * `subscribe(cb) => unsubscribe` (every generated model does, db3 records
   * included).
   */
  subscribeTo: ModelClass[];

  /**
   * Query params that the caller can interpret however they like.
   * Accepts a plain value, a ref, or a computed.
   * `null` disables query-driven reloads.
   */
  queryParams: MaybeRefQuery<Q>;

  /**
   * Readiness gate (e.g. "the db3 this view reads is open"). While `false`,
   * no loads run, `data` is `null` and `initialDataLoaded` is `false`.
   * Defaults to `true`.
   */
  ready?: MaybeRefBoolean;

  /**
   * The actual data loading function. Receives the current query params directly.
   */
  loadData: (queryParams: Q | null) => Promise<Data>;

  /**
   * Optional per-instance pause flag. While true, no loads run. A reload asked
   * for while paused (a model change, a db3 event, a query change, `reload()`)
   * is kept, and runs once when the flag goes back to false.
   */
  pauseUpdates?: MaybeRefBoolean;

  /**
   * Whether to reload when the app client reports that a db3 became ready
   * (`db3:ready`), was deleted or lost (`db3:gone`), or was evicted from the
   * local cache (`db3:evicted`): the records a view can read changed without
   * a model change.
   * @default true
   */
  reloadOnDb3Events?: MaybeRefBoolean;

  /**
   * Debounce delay (ms) for scheduled reloads.
   */
  debounceMs?: number;

  /**
   * Delay (ms) before `showSkeleton` flips to `true` while data is still
   * loading. If the load completes before this delay, the skeleton never
   * shows — useful to avoid skeleton flashes on warm SPA navigations where
   * local queries resolve in a few milliseconds. Defaults to 100ms.
   */
  skeletonDelayMs?: number;

  /**
   * Optional error handler.
   */
  onError?: (error: unknown) => void;
}

export interface UseJsBaoDataLoaderResult<Data> {
  /**
   * Latest successfully loaded data. Starts as `null`, and goes back to `null`
   * when `ready` becomes `false` or the query changes, until the next load
   * lands — so a view never shows one query's rows under another's.
   */
  data: Ref<Data | null>;

  /**
   * Becomes `true` after the first successful load while `ready` is `true`.
   * Reset back to `false` whenever `ready` becomes `false` or the query
   * changes.
   */
  initialDataLoaded: Ref<boolean>;

  /**
   * `true` while a load whose result the loader will publish is running.
   */
  isLoading: Ref<boolean>;

  /**
   * The error the latest load threw, or `null`. Cleared by the next
   * successful load, and when `ready` becomes `false` or the query changes.
   */
  error: Ref<unknown>;

  /**
   * Becomes `true` only after `skeletonDelayMs` has elapsed without a
   * successful load. Use this to gate skeletons — it suppresses the brief
   * skeleton flash on fast warm-cache loads. Resets when data loads or
   * when `ready` becomes `false`.
   */
  showSkeleton: Ref<boolean>;

  /**
   * Manually schedule a reload (subject to debounce, readiness, and pause).
   */
  reload: () => void;
}

function toBoolean(source: MaybeRefBoolean | undefined, defaultValue: boolean) {
  if (source === undefined) return defaultValue;
  return Boolean(unref(source));
}

function stableStringify(value: unknown): string {
  const seen = new WeakSet();
  const stringify = (val: unknown): unknown => {
    if (val && typeof val === "object") {
      if (seen.has(val)) return "[Circular]";
      seen.add(val);
      if (Array.isArray(val)) {
        return val.map(stringify);
      }
      const keys = Object.keys(val).sort();
      const obj: Record<string, unknown> = {};
      for (const k of keys) {
        obj[k] = stringify((val as Record<string, unknown>)[k]);
      }
      return obj;
    }
    return val;
  };
  try {
    return JSON.stringify(stringify(value));
  } catch {
    return "__non_serializable__";
  }
}

/**
 * Reactive data-loading composable with subscriptions and debounced reloads.
 *
 * This helper centralizes a common pattern in the app:
 * - Wait until `ready` is true.
 * - Load data (optionally based on reactive `queryParams`).
 * - Reload on model changes and on the client's db3 events. A change that
 *   arrives while a load runs lets that load land, then runs one more load
 *   for all the changes made during it, so a busy model still shows rows.
 *
 * ```ts
 * const { data, showSkeleton } = useJsBaoDataLoader({
 *   subscribeTo: [Note],
 *   queryParams: null,
 *   loadData: async () => (await Note.query({})).data,
 * });
 * ```
 *
 * @param options Configuration describing what to load, when to load, and what to watch.
 * @returns A `{ data, initialDataLoaded, isLoading, error, showSkeleton, reload }`
 *   bundle for consumption in components.
 */
export function useJsBaoDataLoader<
  Data,
  Q extends Record<string, unknown> = Record<string, unknown>,
>(options: UseJsBaoDataLoaderOptions<Data, Q>): UseJsBaoDataLoaderResult<Data> {
  const {
    subscribeTo,
    queryParams,
    ready,
    loadData,
    pauseUpdates,
    reloadOnDb3Events = true,
    debounceMs = 50,
    skeletonDelayMs = 100,
    onError,
  } = options;

  const data = ref(null) as Ref<Data | null>;
  const initialDataLoaded = ref(false);
  const isLoading = ref(false);
  const lastError = ref<unknown>(null);
  // A reload was asked for while paused. Ending the pause runs it, once.
  let reloadPendingWhilePaused = false;
  // True once the skeleton-delay timer fires while a load is in flight. Only
  // relevant once `ready`; see `showSkeleton` below.
  const skeletonDelayElapsed = ref(false);
  // What the rows on screen answer: bumped when the query changes or `ready`
  // goes false, and a load started under an older generation lands nothing.
  let loadGeneration = 0;
  // The generation of the load running now, or `null`. One load runs at a
  // time: a change that arrives while it reads does not drop it (on a model
  // that changes faster than one load takes, nothing would ever land), it asks
  // for one more load after it instead.
  let inFlightGeneration: number | null = null;
  // A reload was asked for while a load was running. That load's end runs it,
  // once, however many arrived.
  let reloadAfterInFlight = false;

  const loadInFlight = () => inFlightGeneration === loadGeneration;
  // The scope that created the loader was disposed: nothing loads again.
  let disposed = false;

  let skeletonTimer: ReturnType<typeof setTimeout> | null = null;

  const armSkeletonTimer = (): void => {
    if (skeletonTimer !== null) return;
    if (initialDataLoaded.value) return;
    skeletonTimer = setTimeout(() => {
      skeletonTimer = null;
      if (!initialDataLoaded.value) skeletonDelayElapsed.value = true;
    }, skeletonDelayMs);
  };

  const disarmSkeletonTimer = (): void => {
    if (skeletonTimer !== null) {
      clearTimeout(skeletonTimer);
      skeletonTimer = null;
    }
    skeletonDelayElapsed.value = false;
  };

  const isReady = computed(() => toBoolean(ready, true));

  // Whether consumers should render a loading skeleton. This owns the full
  // loading model so templates can just check `showSkeleton`:
  //  - loaded             → never show
  //  - not ready yet      → show immediately (the dominant initial-load wait,
  //                         which the delay timer does not cover because no
  //                         load runs until `ready`)
  //  - ready, loading     → show only after the delay timer fires, so fast
  //                         warm reloads don't flash a skeleton
  const showSkeleton = computed(() => {
    if (initialDataLoaded.value) return false;
    if (!isReady.value) return true;
    return skeletonDelayElapsed.value;
  });
  const isPaused = computed(() => toBoolean(pauseUpdates, false));

  const queryValue = computed<Q | null>(() => unref(queryParams) ?? null);

  const querySignature = computed(() => {
    const value = queryValue.value;
    return value === null ? null : stableStringify(value);
  });

  const performLoad = async (reason: string) => {
    if (disposed) return;
    if (!isReady.value) {
      logger.debug("loadData skipped: not ready", {
        reason,
        queryParams: toRaw(queryValue.value),
      });
      return;
    }
    if (isPaused.value) {
      logger.debug("loadData skipped: paused; it runs when the pause ends", {
        reason,
        queryParams: toRaw(queryValue.value),
      });
      reloadPendingWhilePaused = true;
      return;
    }
    if (loadInFlight()) {
      reloadAfterInFlight = true;
      return;
    }

    logger.debug("loadData start", {
      reason,
      queryParams: toRaw(queryValue.value),
    });
    if (!initialDataLoaded.value) armSkeletonTimer();
    const generation = loadGeneration;
    inFlightGeneration = generation;
    isLoading.value = true;
    try {
      const result = await loadData(queryValue.value);
      if (generation !== loadGeneration) {
        logger.debug(
          "loadData result dropped: the query changed or ready went false",
          { reason }
        );
        return;
      }
      data.value = result;
      lastError.value = null;
      isLoading.value = false;
      initialDataLoaded.value = true;
      disarmSkeletonTimer();
      logger.debug("loadData success", {
        reason,
        queryParams: toRaw(queryValue.value),
        data: result,
      });
    } catch (error) {
      if (generation !== loadGeneration) {
        // The query changed or `ready` went false while this load ran: nobody
        // is waiting for it any more, and reporting its failure would put the
        // caller into an error state over a read it no longer shows.
        logger.debug(
          "loadData error dropped: the query changed or ready went false",
          { reason, error }
        );
        return;
      }
      lastError.value = error;
      isLoading.value = false;
      if (onError) {
        try {
          onError(error);
        } catch (handlerError) {
          logger.warn("onError handler threw", { handlerError });
        }
      }
      logger.error("loadData error", {
        reason,
        queryParams: toRaw(queryValue.value),
        error,
      });
    } finally {
      if (inFlightGeneration === generation) inFlightGeneration = null;
      if (generation === loadGeneration && reloadAfterInFlight) {
        // Every change that arrived while this load ran is coalesced into one
        // more load, which starts now: the load itself was the wait.
        reloadAfterInFlight = false;
        void performLoad("Changed while loading");
      }
    }
  };

  const runScheduledLoad = debounce((reason: string) => {
    logger.debug("Reload scheduled", { reason });
    void performLoad(reason);
  }, debounceMs);

  const scheduleReload = (reason: string) => {
    if (isPaused.value) {
      // Kept, not dropped: the pause ending runs one reload for every change
      // that arrived meanwhile.
      reloadPendingWhilePaused = true;
      return;
    }
    if (loadInFlight()) {
      // The load running now lands, and one more runs when it ends: it may
      // have read before this change.
      reloadAfterInFlight = true;
      return;
    }
    runScheduledLoad(reason);
  };

  /**
   * Forget what is shown: the rows belong to a query or a db3 the view no
   * longer reads. Any load in flight or scheduled is retired with them.
   */
  const clearData = () => {
    runScheduledLoad.cancel();
    loadGeneration++;
    reloadAfterInFlight = false;
    data.value = null;
    lastError.value = null;
    isLoading.value = false;
    initialDataLoaded.value = false;
  };

  const reload = () => {
    scheduleReload("Manual");
  };

  const unsubscribeFns: Array<() => void> = [];

  const unsubscribeAll = () => {
    while (unsubscribeFns.length) {
      try {
        unsubscribeFns.pop()!();
      } catch {
        // Ignore unsubscribe errors
      }
    }
  };

  // Subscribed at once, not in `onMounted`: a loader created outside a
  // component (a Pinia store, an `effectScope`) runs no lifecycle hooks. The
  // scope it was created in owns the subscriptions; a component's scope is
  // disposed when it unmounts.
  for (const model of subscribeTo) {
    try {
      const unsubscribe = model.subscribe(() => {
        // #3023 — deliberately NOT gated on the first load having finished.
        // The initial sync of a db3 opened with an empty local replica
        // lands while that load is still reading, so a gate here left the
        // view on the empty result with nothing left to move it.
        if (!isReady.value) return;
        scheduleReload("Subscribed models changed");
      });
      unsubscribeFns.push(unsubscribe);
    } catch (error) {
      logger.warn("Failed to subscribe to model", { error });
    }
  }

  // Reload when a db3 this view may read becomes ready, gone or evicted.
  if (toBoolean(reloadOnDb3Events, true)) {
    void (async () => {
      try {
        const client = await getAppClient();
        // The scope may have been disposed while the client was resolving.
        if (disposed) return;
        for (const event of ["db3:ready", "db3:gone", "db3:evicted"] as const) {
          const handler = () => {
            if (!isReady.value) return;
            scheduleReload(`Client event ${event}`);
          };
          client.on(event, handler);
          unsubscribeFns.push(() => client.off(event, handler));
        }
        logger.debug("Subscribed to the client's db3 events");
      } catch (error) {
        logger.warn("Failed to subscribe to the client's db3 events", {
          error,
        });
      }
    })();
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
      runScheduledLoad.cancel();
      disarmSkeletonTimer();
      unsubscribeAll();
    });
  }

  watch(
    isReady,
    (ready) => {
      if (!ready) {
        logger.debug("ready became false; resetting state");
        clearData();
        disarmSkeletonTimer();
        return;
      }

      logger.debug("ready became true; scheduling initial load");
      scheduleReload("Became ready");
    },
    { immediate: true }
  );

  // Synchronous, so every resume is seen: a batched watcher misses a pause
  // that begins and ends in one turn (no net change by flush time), and the
  // change asked for during it would stay pending until some later resume.
  watch(
    isPaused,
    (paused) => {
      if (paused || !reloadPendingWhilePaused) return;
      reloadPendingWhilePaused = false;
      if (!isReady.value) return;
      logger.debug("updates resumed; reloading what changed while paused");
      scheduleReload("Resumed after a change while paused");
    },
    { flush: "sync" }
  );

  watch(querySignature, (signature) => {
    if (signature === null) {
      logger.debug("queryParams disabled (null)");
      return;
    }
    if (!isReady.value) {
      logger.debug("queryParams changed but not ready; ignoring", {
        signature,
      });
      return;
    }

    // The rows on screen answer the previous query.
    clearData();
    logger.debug("queryParams changed; scheduling reload", { signature });
    scheduleReload("Queries changed");
  });

  return {
    data,
    initialDataLoaded,
    isLoading,
    error: lastError,
    showSkeleton,
    reload,
  };
}
