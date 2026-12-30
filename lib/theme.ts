/**
 * Turns a school's two chosen colours into the full palette the UI uses.
 * Values are "r g b" channel strings so Tailwind opacity modifiers
 * (bg-magenta/10) keep working — see tailwind.config.ts and globals.css.
 */
type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mix = (a: RGB, b: RGB, t: number): RGB =>
  [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const channels = (c: RGB) => c.join(" ");
const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

export function paletteVars(brandHex: string, accentHex: string): Record<string, string> {
  const brand = hexToRgb(brandHex) ?? [194, 24, 91];
  const accent = hexToRgb(accentHex) ?? [255, 123, 0];
  return {
    "--brand": channels(brand),
    "--brand-bright": channels(mix(brand, WHITE, 0.12)),
    "--brand-deep": channels(mix(brand, BLACK, 0.27)),
    "--brand-soft": channels(mix(brand, WHITE, 0.88)),
    "--accent": channels(accent),
    "--accent-2": channels(mix(accent, [255, 214, 0], 0.5)),
  };
}

/** True when white text is readable on this colour (for previews). */
export function isDark(hex: string): boolean {
  const c = hexToRgb(hex);
  if (!c) return true;
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 < 0.6;
}
