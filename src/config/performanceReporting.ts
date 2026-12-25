// Whether this app's client reports request timings to its performance
// reports. `primitive init` asks and writes the answer as
// "performanceReporting" in primitive/config.json; the build
// (`primitiveBuild()` from primitive-admin/vite) defines it as the constant
// below. Change it in primitive/config.json, then restart the dev server or
// rebuild.

/** Defined at build time from primitive/config.json; undefined in a build without the plugin. */
declare const __PRIMITIVE_PERFORMANCE_REPORTING__: boolean | undefined;

/** True when the project answered yes; false when it answered no or the build defined nothing. */
export function performanceReportingEnabled(): boolean {
  return (
    typeof __PRIMITIVE_PERFORMANCE_REPORTING__ !== "undefined" &&
    __PRIMITIVE_PERFORMANCE_REPORTING__ === true
  );
}

/**
 * `options` with `performanceReporting: true` added when `on`, and as they
 * are otherwise. Generic over the options type, so it compiles against a
 * client that declares the option and one that does not.
 */
export function withPerformanceReporting<T extends object>(
  options: T,
  on: boolean
): T {
  return on ? { ...options, performanceReporting: true } : options;
}
