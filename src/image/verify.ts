/**
 * Image generation verification: PNG decoding via rosebuttonxxt's headless
 * `tools/png.mjs`, pixel uniformity checks, and opdomp sidecar provenance.
 */
import { access, readFile } from "node:fs/promises";
import type { ImageCheck, ImageExpected, ImageVerifyResult } from "../contracts.ts";
import { errorDetail, loadPngModule } from "./png.ts";
import type { PngModule } from "./png.ts";
import { verifySidecar } from "./sidecar.ts";
import { clampInt, sha256Hex } from "./util.ts";

export { DEFAULT_IMAGE_MODEL, verifySidecar } from "./sidecar.ts";
export type { SidecarExpected, SidecarVerifyResult, VerifySidecarInput } from "./sidecar.ts";

const DEFAULT_TOLERANCE = 32;
const MEAN_TOLERANCE = 24;
const MIN_COVERAGE = 0.95;
const BASE_LAYOUT = [
  [512, 512],
  [128, 128],
  [896, 128],
  [128, 896],
  [896, 896],
  [512, 128],
  [128, 512],
  [512, 896],
  [896, 512],
] as const;

/** Input for verifyGeneratedImage; width/height default to 1024x1024. */
export interface VerifyGeneratedImageInput {
  pngPath: string;
  sidecarPath?: string;
  expected: ImageExpected;
  width?: number;
  height?: number;
}

/**
 * Sample coordinates for a (width, height) frame: the centre followed by eight
 * perimeter points, derived proportionally from the 1024x1024 layout and
 * clamped into bounds for other dimensions.
 */
export function samplePoints(width: number, height: number): Array<[number, number]> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`samplePoints needs positive integer dimensions, got ${width}x${height}`);
  }
  const scaleX = width / 1024;
  const scaleY = height / 1024;
  return BASE_LAYOUT.map(([x, y]) => [
    clampInt(Math.round(x * scaleX), 0, width - 1),
    clampInt(Math.round(y * scaleY), 0, height - 1),
  ]);
}

/** Maximum absolute per-channel delta over the RGB channels of two colours. */
export function maxChannelDelta(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  return Math.max(
    Math.abs((a[0] ?? 0) - (b[0] ?? 0)),
    Math.abs((a[1] ?? 0) - (b[1] ?? 0)),
    Math.abs((a[2] ?? 0) - (b[2] ?? 0)),
  );
}

/** Lowercase hex SHA-256 of a file's bytes. */
export async function sha256File(path: string): Promise<string> {
  return sha256Hex(await readFile(path));
}

/**
 * Verify a generated PNG end to end: decode it with rosebuttonxxt's reader,
 * check dimensions, sample pixels, scan the full frame, and verify its sidecar
 * (default `${pngPath}.generation.json`). Never throws for malformed inputs;
 * failures are recorded as ImageCheck entries.
 */
export async function verifyGeneratedImage(input: VerifyGeneratedImageInput): Promise<ImageVerifyResult> {
  const { pngPath, expected } = input;
  const tolerance = expected.tolerance ?? DEFAULT_TOLERANCE;
  const target: [number, number, number] = [expected.color[0], expected.color[1], expected.color[2]];
  const expectedWidth = input.width ?? 1024;
  const expectedHeight = input.height ?? 1024;

  const checks: ImageCheck[] = [];
  const metrics: ImageVerifyResult["metrics"] = {};
  const push = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };
  const result = (): ImageVerifyResult => ({
    ok: checks.every((check) => check.ok),
    checks,
    metrics,
  });

  let bytes: Uint8Array;
  try {
    bytes = await readFile(pngPath);
  } catch (error) {
    push("file.read", false, `cannot read ${pngPath}: ${errorDetail(error)}`);
    return result();
  }
  metrics.bytes = bytes.length;
  metrics.sha256 = sha256Hex(bytes);
  push("file.read", true, `${bytes.length} bytes`);

  let png: PngModule;
  try {
    png = await loadPngModule();
  } catch (error) {
    push("png.module", false, `cannot load rosebuttonxxt/tools/png.mjs: ${errorDetail(error)}`);
    return result();
  }

  let decoded: { width: number; height: number; rgba: Uint8Array } | undefined;
  let decodeError = "";
  try {
    decoded = png.readPng(bytes);
  } catch (error) {
    decodeError = errorDetail(error, png);
  }

  if (decoded === undefined) {
    push("png.decode", false, decodeError || "PNG decode failed");
  } else {
    const width = decoded.width;
    const height = decoded.height;
    const rgba = decoded.rgba;
    metrics.width = width;
    metrics.height = height;

    let sizeOk = false;
    let sizeDetail = "";
    try {
      const header = png.pngSize(bytes);
      sizeOk = header.width === width && header.height === height;
      sizeDetail = `pngSize=${header.width}x${header.height}, readPng=${width}x${height}`;
    } catch (error) {
      sizeDetail = `pngSize failed: ${errorDetail(error, png)}`;
    }
    push("png.decode", true, `${width}x${height}, rgba=${rgba.length} bytes`);
    push("png.size", sizeOk, sizeDetail);

    push(
      "image.dimensions",
      width === expectedWidth && height === expectedHeight,
      `expected ${expectedWidth}x${expectedHeight}, actual ${width}x${height}`,
    );

    const samples = samplePoints(width, height);
    if (expected.center !== undefined) {
      samples[0] = [
        clampInt(Math.round(expected.center[0]), 0, width - 1),
        clampInt(Math.round(expected.center[1]), 0, height - 1),
      ];
    }

    for (let index = 0; index < samples.length; index += 1) {
      const [x, y] = samples[index]!;
      const offset = (y * width + x) * 4;
      const pixel: [number, number, number, number] = [
        rgba[offset] ?? 0,
        rgba[offset + 1] ?? 0,
        rgba[offset + 2] ?? 0,
        rgba[offset + 3] ?? 0,
      ];
      const delta = maxChannelDelta(pixel, target);
      const alphaOk = pixel[3] === 255;
      push(
        `pixel[${x},${y}]`,
        delta <= tolerance && alphaOk,
        `rgba=[${pixel.join(",")}] delta=${delta} tolerance=${tolerance}${alphaOk ? "" : ` alpha=${pixel[3]}`}`,
      );
      if (index === 0) metrics.center = pixel;
    }

    const totalPixels = width * height;
    let inTolerance = 0;
    let maxDelta = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let index = 0; index < totalPixels; index += 1) {
      const offset = index * 4;
      const r = rgba[offset] ?? 0;
      const g = rgba[offset + 1] ?? 0;
      const b = rgba[offset + 2] ?? 0;
      const a = rgba[offset + 3] ?? 0;
      const delta = maxChannelDelta([r, g, b], target);
      if (delta > maxDelta) maxDelta = delta;
      if (delta <= tolerance && a === 255) inTolerance += 1;
      sumR += r;
      sumG += g;
      sumB += b;
    }
    const coverage = totalPixels > 0 ? inTolerance / totalPixels : 0;
    const mean: [number, number, number] = [sumR / totalPixels, sumG / totalPixels, sumB / totalPixels];
    metrics.maxChannelDelta = maxDelta;
    metrics.inToleranceFraction = coverage;
    metrics.mean = mean;

    push(
      "coverage",
      coverage >= MIN_COVERAGE,
      `inToleranceFraction=${coverage} threshold=${MIN_COVERAGE} maxChannelDelta=${maxDelta} tolerance=${tolerance} (opaque alpha=255 required)`,
    );
    const meanDelta = maxChannelDelta(mean, target);
    push(
      "mean",
      meanDelta <= MEAN_TOLERANCE,
      `mean=[${mean.map((value) => value.toFixed(2)).join(",")}] target=[${target.join(",")}] maxMeanDelta=${meanDelta.toFixed(2)} tolerance=${MEAN_TOLERANCE}`,
    );
  }

  const sidecarPath = input.sidecarPath ?? `${pngPath}.generation.json`;
  let sidecarExists = true;
  try {
    await access(sidecarPath);
  } catch {
    sidecarExists = false;
  }
  if (!sidecarExists) {
    push("sidecar.exists", false, `missing sidecar: ${sidecarPath}`);
  } else {
    const sidecar = await verifySidecar({
      sidecarPath,
      pngPath,
      expected: { model: expected.model, prompt: expected.prompt },
      pngBytes: bytes,
    });
    checks.push(...sidecar.checks);
  }

  return result();
}
