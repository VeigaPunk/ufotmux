/** Lazy loader and error formatting for rosebuttonxxt's headless PNG tools. */
import { loadSibling } from "../paths.ts";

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

let pngModulePromise: Promise<PngModule> | undefined;

/** Load (once) rosebuttonxxt `tools/png.mjs` from the sibling checkout. */
export function loadPngModule(): Promise<PngModule> {
  if (pngModulePromise === undefined) {
    pngModulePromise = loadSibling<PngModule>("rosebuttonxxt", "tools/png.mjs").catch((error: unknown) => {
      pngModulePromise = undefined;
      throw error;
    });
  }
  return pngModulePromise;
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
