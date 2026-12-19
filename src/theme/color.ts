/**
 * Theme colour adapter over the vendored rosebuttonxxt colour core (MIT).
 *
 * The core module is bundled in `vendor/rosebuttonxxt/` and imported statically
 * so the theme slice runs in a clean clone with no sibling checkout or env
 * override. It is called once per conversion via `formatAll`, reading the rows
 * bettermux needs by id.
 *
 * `ThemeColor` is opaque 8-bit sRGB: alpha in text/RGBA8 input is projected
 * away (matching rosebuttonxxt's `tmux-colour`/`tmux-rgb` rows), not composited.
 */
import type { ThemeColor } from "../contracts.ts";
// @ts-expect-error -- vendored plain-JS module ships without TypeScript declarations.
import * as vendoredColorCore from "../../vendor/rosebuttonxxt/src/color/index.js";

interface ColorRow {
  id: string;
  label: string;
  family: string;
  familyId: string;
  text: string;
  inGamut: boolean;
  mapped: boolean;
}

type ParseResult =
  | { ok: true; color: unknown; notation: string }
  | { ok: false; error: { kind: string; message: string } };

interface ColorCore {
  parseColor(text: string): ParseResult;
  fromRgba8(r: number, g: number, b: number, a?: number): unknown;
  formatAll(color: unknown): ColorRow[];
  registry: readonly unknown[];
}

const MAX_TEXT_LENGTH = 1024;

const colorCore = vendoredColorCore as unknown as ColorCore;

function requireRow(rows: Map<string, ColorRow>, id: string): string {
  const row = rows.get(id);
  if (row === undefined || row.text === "") {
    throw new Error(`rosebuttonxxt produced no ${id} notation for this color`);
  }
  return row.text;
}

function themeColorFromParsed(color: unknown): ThemeColor {
  const rows = new Map(colorCore.formatAll(color).map((row) => [row.id, row]));
  const hexRow = requireRow(rows, "hex6");
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hexRow);
  if (match === null) {
    throw new Error(`rosebuttonxxt produced an invalid hex6 notation: ${JSON.stringify(hexRow)}`);
  }
  return {
    hex6: hexRow.toLowerCase(),
    rgb: [
      Number.parseInt(match[1]!, 16),
      Number.parseInt(match[2]!, 16),
      Number.parseInt(match[3]!, 16),
    ],
    tmuxColour: requireRow(rows, "tmux-colour"),
    tmuxRgb: requireRow(rows, "tmux-rgb"),
  };
}

/**
 * Parse any rosebuttonxxt colour notation into the plain `ThemeColor` contract.
 *
 * Guards non-string input and the 1024-character input cap, then throws an
 * Error carrying the core's error kind and message when parsing fails. Alpha is
 * projected away because `ThemeColor` is opaque; translucent inputs yield the
 * same `ThemeColor` as their unpremultiplied opaque RGB.
 */
export function themeColorFromText(text: string): ThemeColor {
  if (typeof text !== "string") {
    const kind = text === null ? "null" : typeof text;
    throw new TypeError(`themeColorFromText: expected a string color, got ${kind}`);
  }
  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(
      `themeColorFromText: color text is ${text.length} characters; the limit is ${MAX_TEXT_LENGTH}`,
    );
  }
  const parsed = colorCore.parseColor(text);
  if (!parsed.ok) {
    throw new Error(`themeColorFromText: ${parsed.error.kind}: ${parsed.error.message}`);
  }
  return themeColorFromParsed(parsed.color);
}

const RGBA_CHANNELS = ["r", "g", "b", "a"] as const;

type RgbaChannel = (typeof RGBA_CHANNELS)[number];

function describeRgbaValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

function requireRgbaChannel(channel: RgbaChannel, value: unknown): asserts value is number {
  if (typeof value !== "number") {
    const kind = value === null ? "null" : typeof value;
    throw new TypeError(
      `themeColorFromRgba8: channel ${channel} must be a number, got ${kind} (${describeRgbaValue(value)})`,
    );
  }
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(
      `themeColorFromRgba8: channel ${channel} must be a finite integer in 0..255, got ${String(value)}`,
    );
  }
}

/**
 * Build a `ThemeColor` from 8-bit sRGB channels.
 *
 * Each of `r`, `g`, `b` and `a` must be a primitive number that is a finite
 * integer in 0..255: any other type (`string`, `null`, `undefined`, objects,
 * etc.) throws `TypeError`, and any invalid numeric value (NaN, Infinity,
 * fractions, negatives, values above 255) throws `RangeError`. `a` defaults to
 * opaque 255 when omitted.
 *
 * Alpha is validated but dropped by the `ThemeColor` contract: its formats
 * carry no alpha channel, so `a` values 0..255 (0, 128 and 255 included) all
 * produce the same `hex6` and tmux notation.
 */
export function themeColorFromRgba8(r: number, g: number, b: number, a = 255): ThemeColor {
  // With a default parameter, an explicit `undefined` fourth argument becomes
  // 255; read the raw argument so explicit `undefined` is still rejected.
  const alphaValue: unknown = arguments.length >= 4 ? arguments[3] : 255;
  const channels: readonly unknown[] = [r, g, b, alphaValue];
  for (const [index, channel] of RGBA_CHANNELS.entries()) {
    requireRgbaChannel(channel, channels[index]);
  }
  return themeColorFromParsed(colorCore.fromRgba8(r, g, b, alphaValue as number));
}

/**
 * Build a tmux style colour token for the fg or bg slot.
 *
 * Truecolor (default) emits `fg=#rrggbb` / `bg=#rrggbb`; 256-colour emits
 * `fg=colourN` / `bg=colourN`.
 */
export function tmuxStyleToken(
  color: ThemeColor,
  slot: "fg" | "bg" = "fg",
  truecolor = true,
): string {
  if (slot !== "fg" && slot !== "bg") {
    throw new Error(`tmuxStyleToken: slot must be "fg" or "bg", got ${JSON.stringify(slot)}`);
  }
  return truecolor ? `${slot}=${color.hex6}` : `${slot}=${color.tmuxColour}`;
}

/**
 * Whether `text` is a colour token tmux accepts: `#rrggbb` (either case) or
 * `colour<N>` / `color<N>` with N in 0..255. Rejects short/alpha hex, names
 * such as `none`, and out-of-range indices such as `colour256`.
 */
export function isValidTmuxColourToken(text: string): boolean {
  if (typeof text !== "string") return false;
  if (/^#[0-9a-fA-F]{6}$/.test(text)) return true;
  const match = /^colou?r(\d{1,3})$/i.exec(text);
  return match !== null && Number(match[1]) <= 255;
}
