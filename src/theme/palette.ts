/**
 * Deterministic sRGB palette helpers and theme derivation.
 *
 * All maths is local (no rosebuttonxxt colour-core internals): sRGB-encoded
 * channel mixing plus WCAG relative luminance and contrast ratio. Core has no
 * numeric luminance/contrast API, so these helpers mirror its derived rows on
 * opaque 8-bit sRGB inputs; contrast labels truncate to two decimals, never
 * rounding up to a WCAG threshold.
 */
import type { ThemeColor, ThemeModel, ThemeRoles } from "../contracts.ts";
import { themeColorFromRgba8, themeColorFromText } from "./color.ts";
import { readPngDimensions, samplePngPixel } from "./png.ts";

export type Rgb = [number, number, number];

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const FALLBACK_FG: Rgb = [245, 245, 245]; // #f5f5f5
const ALERT: Rgb = [230, 57, 70]; // #e63946
const ALERT_BRIGHT: Rgb = [255, 107, 107]; // #ff6b6b

/** WCAG 2.x linearisation of each 8-bit sRGB channel. */
const LINEAR_CHANNELS = Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
});

function byte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(255, Math.max(0, Math.round(value)));
}

function unit(value: number): number {
  if (!Number.isFinite(value)) return value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, value));
}

/** Linear sRGB-encoded mix: t=0 returns `a`, t=1 returns `b`, t clamped to 0..1. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = unit(t);
  return [
    byte(a[0] + (b[0] - a[0]) * k),
    byte(a[1] + (b[1] - a[1]) * k),
    byte(a[2] + (b[2] - a[2]) * k),
  ];
}

/** Darken toward black by `amount` (0..1). */
export function darken(rgb: Rgb, amount: number): Rgb {
  return mix(rgb, BLACK, amount);
}

/** Lighten toward white by `amount` (0..1). */
export function lighten(rgb: Rgb, amount: number): Rgb {
  return mix(rgb, WHITE, amount);
}

/** WCAG relative luminance of an 8-bit sRGB colour. */
export function relativeLuminance(rgb: Rgb): number {
  const r = LINEAR_CHANNELS[byte(rgb[0])]!;
  const g = LINEAR_CHANNELS[byte(rgb[1])]!;
  const b = LINEAR_CHANNELS[byte(rgb[2])]!;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio (1..21) between two 8-bit sRGB colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function formatContrast(ratio: number): string {
  // Truncate (not round) so a ratio below a threshold never displays as meeting it;
  // matches rosebuttonxxt derived.js `ratio()` while keeping fixed two-decimal width.
  const truncated = Math.floor(ratio * 100 + 1e-9) / 100;
  return `${truncated.toFixed(2)}:1`;
}

function deriveForeground(baseRgb: Rgb, bgRgb: Rgb): Rgb {
  if (contrastRatio(baseRgb, bgRgb) >= 7) return baseRgb;
  for (let step = 1; step <= 20; step += 1) {
    const candidate = lighten(baseRgb, step / 20);
    if (contrastRatio(candidate, bgRgb) >= 7) return candidate;
  }
  return FALLBACK_FG;
}

function deriveAlert(bgRgb: Rgb): Rgb {
  if (contrastRatio(ALERT, bgRgb) >= 4.5) return ALERT;
  if (contrastRatio(ALERT_BRIGHT, bgRgb) >= 4.5) return ALERT_BRIGHT;
  for (let step = 1; step <= 20; step += 1) {
    const candidate = lighten(ALERT_BRIGHT, step / 20);
    if (contrastRatio(candidate, bgRgb) >= 4.5) return candidate;
  }
  return WHITE;
}

function deriveMuted(baseRgb: Rgb, bgRgb: Rgb, fgRgb: Rgb): Rgb {
  const bgEqualsBase =
    baseRgb[0] === bgRgb[0] && baseRgb[1] === bgRgb[1] && baseRgb[2] === bgRgb[2];
  const initial = bgEqualsBase ? mix(baseRgb, fgRgb, 0.45) : mix(baseRgb, bgRgb, 0.45);
  if (contrastRatio(initial, bgRgb) >= 2) return initial;
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mix(initial, fgRgb, step / 20);
    if (contrastRatio(candidate, bgRgb) >= 2) return candidate;
  }
  return fgRgb;
}

/**
 * Assemble a theme from its source label and resolved base colour.
 *
 * `bg` is the base when its luminance is below 0.15, otherwise the base
 * darkened 70%. `fg` lightens toward white until it reaches 7:1 against `bg`
 * (falling back to `#f5f5f5`). `muted` mixes 45% of the base toward `bg`,
 * except when `bg` and the base have identical RGB (dark base where `bg` is
 * the base), where mixing toward `bg` would collapse `muted` onto `bg`; in
 * that case `muted` mixes 45% of the base toward `fg` instead. If the result
 * is still below 2:1 against `bg` (near the 0.15 luminance threshold), `muted`
 * is nudged toward `fg` until it reaches 2:1.
 * `accent` is the base, and `alert` starts at `#e63946` (then `#ff6b6b`, then
 * progressively lighter) until it reaches 4.5:1 against `bg`.
 */
function buildTheme(source: string, base: ThemeColor): ThemeModel {
  const baseRgb: Rgb = [base.rgb[0], base.rgb[1], base.rgb[2]];
  const bgIsBase = relativeLuminance(baseRgb) < 0.15;
  const bg = bgIsBase
    ? base
    : themeColorFromRgba8(...darken(baseRgb, 0.7));
  const bgRgb: Rgb = [bg.rgb[0], bg.rgb[1], bg.rgb[2]];

  const fgRgb = deriveForeground(baseRgb, bgRgb);
  const mutedRgb = deriveMuted(baseRgb, bgRgb, fgRgb);
  const alertRgb = deriveAlert(bgRgb);

  const roles: ThemeRoles = {
    bg,
    fg: themeColorFromRgba8(fgRgb[0], fgRgb[1], fgRgb[2]),
    accent: base,
    muted: themeColorFromRgba8(mutedRgb[0], mutedRgb[1], mutedRgb[2]),
    alert: themeColorFromRgba8(alertRgb[0], alertRgb[1], alertRgb[2]),
  };

  return {
    source,
    base,
    roles,
    contrast: {
      fgOnBg: formatContrast(contrastRatio(roles.fg.rgb, roles.bg.rgb)),
      accentOnBg: formatContrast(contrastRatio(roles.accent.rgb, roles.bg.rgb)),
    },
  };
}

/**
 * Derive a deterministic theme from a colour notation string.
 *
 * `bg` is the base itself when its luminance is below 0.15, otherwise the base
 * darkened 70%. `fg` lightens toward white until it reaches 7:1 against `bg`
 * (or falls back to `#f5f5f5`), `accent` is the base, `muted` mixes 45% of the
 * base toward `bg` (or toward `fg` when `bg` and the base have identical RGB,
 * so `muted` never collapses onto `bg`; if still below 2:1 it is nudged toward
 * `fg` until it reaches 2:1), and `alert` starts at `#e63946`
 * (then `#ff6b6b`, then progressively lighter) until it reaches 4.5:1
 * against `bg`. Contrast strings truncate to two decimals so values below 4.5/7
 * never round up across the threshold. Input alpha is projected away at the
 * opaque 8-bit `ThemeColor` boundary (matching rosebuttonxxt's tmux formatters).
 */
export function themeFromColor(input: string): ThemeModel {
  const base = themeColorFromText(input);
  return buildTheme(input, base);
}

/**
 * Derive a theme from one pixel of a PNG file.
 *
 * Without coordinates the centre pixel (`floor(width/2)`, `floor(height/2)`) is
 * sampled. Given coordinates must be integers inside the image bounds; anything
 * else throws a RangeError. `source` is `image:<path>` for the default centre
 * or `<path>@<x>,<y>` when explicit coordinates are supplied. The pixel's RGB
 * channels are used directly; alpha does not affect the derived theme because
 * `ThemeColor` carries no alpha channel (alpha is projected away at the opaque
 * 8-bit boundary).
 */
export function themeFromImage(pngPath: string, opts: { x?: number; y?: number } = {}): ThemeModel {
  const { width, height } = readPngDimensions(pngPath);
  const explicit = opts.x !== undefined || opts.y !== undefined;
  const x = opts.x ?? Math.floor(width / 2);
  const y = opts.y ?? Math.floor(height / 2);
  if (!Number.isInteger(x) || x < 0 || x >= width) {
    throw new RangeError(`themeFromImage: x=${x} is out of bounds for PNG ${width}x${height}`);
  }
  if (!Number.isInteger(y) || y < 0 || y >= height) {
    throw new RangeError(`themeFromImage: y=${y} is out of bounds for PNG ${width}x${height}`);
  }
  const sample = samplePngPixel(pngPath, x, y);
  const base = themeColorFromRgba8(sample.rgba[0], sample.rgba[1], sample.rgba[2], sample.rgba[3]);
  const source = explicit ? `${pngPath}@${x},${y}` : `image:${pngPath}`;
  return buildTheme(source, base);
}
