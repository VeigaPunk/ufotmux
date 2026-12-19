/** Loader and error formatting for the vendored rosebuttonxxt headless PNG tools (MIT). */
// @ts-expect-error -- vendored plain-JS module ships without TypeScript declarations.
import * as vendoredPng from "../../vendor/rosebuttonxxt/tools/png.mjs";

/** Shape of the exports used from rosebuttonxxt `tools/png.mjs`. */
export interface PngModule {
  PngError: new (message?: string, code?: string) => Error & { code?: string };
  pngSize(buffer: Uint8Array): { width: number; height: number };
  readPng(buffer: Uint8Array): { width: number; height: number; rgba: Uint8Array };
  readPngPixel(
    buffer: Uint8Array,
    x: number,
    y: number,
  ): { width: number; height: number; rgba: [number, number, number, number] };
}

const png = vendoredPng as unknown as PngModule;

/** Return the statically vendored rosebuttonxxt `tools/png.mjs` module. */
export function loadPngModule(): Promise<PngModule> {
  return Promise.resolve(png);
}

/** Format an error, prefixing PngError / errno codes when present. */
export function errorDetail(error: unknown, png?: PngModule): string {
  if (png !== undefined && error instanceof png.PngError) {
    return `${error.code ?? "ERR_PNG"}: ${error.message}`;
  }
  if (error instanceof Error) {
    if ("code" in error && typeof error.code === "string" && error.code !== "") {
      if (error.message.startsWith(`${error.code}:`)) return error.message;
      return `${error.code}: ${error.message}`;
    }
    return error.message;
  }
  return String(error);
}
