/**
 * PNG pixel access for the theme slice.
 *
 * Decoding goes through the vendored rosebuttonxxt `tools/png.mjs` (headless,
 * no DOM, MIT) imported statically from `vendor/rosebuttonxxt/`. `PngError`
 * failures are wrapped as `PNG <path>: <code>: <message>` with `code` preserved
 * on the thrown Error.
 */
import { readFileSync } from "node:fs";
// @ts-expect-error -- vendored plain-JS module ships without TypeScript declarations.
import * as vendoredPng from "../../vendor/rosebuttonxxt/tools/png.mjs";

export interface PngDimensions {
  width: number;
  height: number;
}

export interface PngPixelSample {
  width: number;
  height: number;
  rgba: [number, number, number, number];
}

export interface PngPaletteEntry {
  rgba: [number, number, number, number];
  count: number;
  fraction: number;
}

interface PngModule {
  PngError: new (message: string, code?: string) => Error & { code: string };
  pngSize(input: Buffer | Uint8Array): PngDimensions;
  readPng(input: Buffer | Uint8Array): { width: number; height: number; rgba: Buffer };
  readPngPixel(input: Buffer | Uint8Array, x: number, y: number): PngPixelSample;
  encodePng(options: { width: number; height: number; rgba: Buffer }): Buffer;
}

const png = vendoredPng as unknown as PngModule;

/** Encode 8-bit RGBA pixels as a deterministic PNG (re-exported from rosebuttonxxt). */
export const encodePng = png.encodePng;

function isPngError(error: unknown): error is Error & { code: string } {
  if (error instanceof png.PngError) return true;
  return error instanceof Error && error.name === "PngError" && "code" in error && typeof error.code === "string";
}

function wrapPngError(path: string, error: unknown): Error {
  if (!isPngError(error)) return error instanceof Error ? error : new Error(String(error));
  const { code } = error;
  return Object.assign(
    new Error(`PNG ${path}: ${code}: ${error.message}`, { cause: error }),
    { code },
  );
}

/** Read the PNG dimensions from the IHDR chunk without decoding pixels. */
export function readPngDimensions(path: string): PngDimensions {
  const buffer = readFileSync(path);
  try {
    const size = png.pngSize(buffer);
    return { width: size.width, height: size.height };
  } catch (error) {
    throw wrapPngError(path, error);
  }
}

/** Decode one pixel as 8-bit RGBA while still validating the whole PNG file. */
export function samplePngPixel(path: string, x: number, y: number): PngPixelSample {
  const buffer = readFileSync(path);
  try {
    const sample = png.readPngPixel(buffer, x, y);
    return {
      width: sample.width,
      height: sample.height,
      rgba: [sample.rgba[0], sample.rgba[1], sample.rgba[2], sample.rgba[3]],
    };
  } catch (error) {
    throw wrapPngError(path, error);
  }
}

/**
 * Count exact RGBA colours in one decoding pass.
 *
 * Fully transparent pixels (alpha 0) are skipped. Entries sort by count
 * descending, then by packed RGBA ascending (`#rrggbbaa` hex order). Fractions
 * divide by total image pixels; at most `maxColors` (default 8) entries return.
 */
export function pngPalette(path: string, maxColors = 8): PngPaletteEntry[] {
  const limit = Number.isFinite(maxColors) ? Math.floor(maxColors) : 0;
  if (limit <= 0) return [];

  const buffer = readFileSync(path);
  let decoded: { width: number; height: number; rgba: Buffer };
  try {
    decoded = png.readPng(buffer);
  } catch (error) {
    throw wrapPngError(path, error);
  }

  const total = decoded.width * decoded.height;
  const counts = new Map<number, number>();
  const { rgba } = decoded;
  for (let offset = 0; offset < rgba.length; offset += 4) {
    const key = rgba.readUInt32BE(offset);
    if ((key & 0xff) === 0) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([key, count]) => ({
      rgba: [(key >>> 24) & 0xff, (key >>> 16) & 0xff, (key >>> 8) & 0xff, key & 0xff],
      count,
      fraction: total > 0 ? count / total : 0,
    }));
}
