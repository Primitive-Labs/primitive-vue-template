/**
 * The app's icon and brand colour (`iconUrl` and `brandColor` under `[app]` in
 * app.toml), checked before the page draws them: `components/shared/AppIcon.vue`
 * is what draws them. Imports nothing.
 */

/** `value` when it is an icon to load: an absolute `https:` URL with no username or password; otherwise null. */
export function iconUrlOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  if (!/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    const plain =
      url.hostname !== "" && url.username === "" && url.password === "";
    return plain ? value : null;
  } catch {
    return null;
  }
}

/** `value` in lowercase when it is a colour: `#` and six hex digits; otherwise null. */
export function brandColorOf(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
    : null;
}

/** White or black, whichever is easier to read on `color` (as `brandColorOf` returns it). */
export function letterOn(color: string): "#ffffff" | "#000000" {
  const channel = (at: number) => {
    const v = parseInt(color.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  // WCAG relative luminance, then the contrast of white and of black against it.
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.05
    ? "#ffffff"
    : "#000000";
}

/** The first character of the app's name as a capital; "?" when the name is empty. */
export function initialOf(name: string): string {
  const [first] = name.trim();
  return first ? first.toUpperCase() : "?";
}
