/**
 * Image generation verification: PNG decoding via rosebuttonxxt's headless
 * `tools/png.mjs`, pixel uniformity checks, and opdomp sidecar provenance.
 */
import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { ImageCheck, ImageExpected, ImageVerifyResult } from "../contracts.ts";
import { loadSibling } from "../paths.ts";

/** Default model recorded by opdomp_image sidecars. */
export const DEFAULT_IMAGE_MODEL = "gpt-image-2.6-flare";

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

interface PngErrorInstance extends Error {
  code?: string;
}

interface PngModule {
  PngError: new (message?: string, code?: string) => PngErrorInstance;
  pngSize(buffer: Uint8Array): { width: number; height: number };
  readPng(buffer: Uint8Array): { width: number; height: number; rgba: Uint8Array };
  readPngPixel(
    buffer: Uint8Array,
    x: number,
    y: number,
  ): { width: number; height: number; rgba: [number, number, number, number] };
}

let pngModulePromise: Promise<PngModule> | undefined;

function loadPngModule(): Promise<PngModule> {
  if (pngModulePromise === undefined) {
    pngModulePromise = loadSibling<PngModule>("rosebuttonxxt", "tools/png.mjs").catch((error: unknown) => {
      pngModulePromise = undefined;
      throw error;
    });
  }
  return pngModulePromise;
}

/** Expected provenance fields a sidecar is checked against. */
export interface SidecarExpected {
  model?: string;
  prompt?: string;
}

/** Result of verifying a generation sidecar. */
export interface SidecarVerifyResult {
  checks: ImageCheck[];
  ok: boolean;
}

/** Input for verifyGeneratedImage; width/height default to 1024x1024. */
export interface VerifyGeneratedImageInput {
  pngPath: string;
  sidecarPath?: string;
  expected: ImageExpected;
  width?: number;
  height?: number;
}

const ISO_UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function fmt(value: unknown, max = 140): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function errorDetail(error: unknown, png?: PngModule): string {
  if (png !== undefined && error instanceof png.PngError) {
    return `${error.code ?? "ERR_PNG"}: ${error.message}`;
  }
  if (error instanceof Error) {
    if ("code" in error && typeof error.code === "string" && error.code !== "") {
      return `${error.code}: ${error.message}`;
    }
    return error.message;
  }
  return String(error);
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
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

function isIsoUtcSeconds(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_UTC_SECONDS.test(value)) return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, "Z") === value;
}

/**
 * Verify an opdomp_image `.generation.json` sidecar against its PNG artifact
 * and the expected generation parameters. Never throws on malformed or
 * mismatched sidecars; every assertion is recorded as an ImageCheck.
 */
export async function verifySidecar(input: {
  sidecarPath: string;
  pngPath: string;
  expected: SidecarExpected;
  /** Pre-read PNG bytes; when omitted the PNG is read from pngPath. */
  pngBytes?: Uint8Array;
}): Promise<SidecarVerifyResult> {
  const { sidecarPath, pngPath, expected } = input;
  const checks: ImageCheck[] = [];
  const done = (): SidecarVerifyResult => ({ checks, ok: checks.every((check) => check.ok) });
  const push = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };

  let raw: string;
  try {
    raw = await readFile(sidecarPath, "utf8");
  } catch (error) {
    push("sidecar.read", false, `cannot read ${sidecarPath}: ${errorDetail(error)}`);
    return done();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    push("sidecar.json", false, `invalid JSON: ${errorDetail(error)}`);
    return done();
  }

  if (!isPlainObject(parsed)) {
    push("sidecar.object", false, `expected JSON object, got ${fmt(parsed)}`);
    return done();
  }

  const doc = parsed;
  const request = isPlainObject(doc.request) ? doc.request : undefined;
  const output = isPlainObject(doc.output) ? doc.output : undefined;

  let pngModule: PngModule | undefined;
  let actualSha: string | undefined;
  let actualSize: number | undefined;
  let actualDims: { width: number; height: number } | undefined;
  let pngProblem = "unknown";
  try {
    const bytes = input.pngBytes ?? (await readFile(pngPath));
    actualSha = sha256Hex(bytes);
    actualSize = bytes.length;
    pngModule = await loadPngModule();
    actualDims = pngModule.pngSize(bytes);
  } catch (error) {
    pngProblem = errorDetail(error, pngModule);
  }

  const expectedModel = expected.model ?? DEFAULT_IMAGE_MODEL;

  push("sidecar.schema_version", doc.schema_version === 1, `expected 1, got ${fmt(doc.schema_version)}`);
  push("sidecar.kind", doc.kind === "image", `expected "image", got ${fmt(doc.kind)}`);
  push("sidecar.role", doc.role === "cover", `expected "cover", got ${fmt(doc.role)}`);
  push("sidecar.platform", doc.platform === null, `expected null, got ${fmt(doc.platform)}`);
  push("sidecar.provider", doc.provider === "amr", `expected "amr", got ${fmt(doc.provider)}`);
  push("sidecar.model", doc.model === expectedModel, `expected ${fmt(expectedModel)}, got ${fmt(doc.model)}`);

  if (expected.prompt !== undefined) {
    push(
      "sidecar.request.prompt",
      request?.prompt === expected.prompt,
      `expected ${fmt(expected.prompt)}, got ${fmt(request?.prompt)}`,
    );
  }
  push(
    "sidecar.request.references",
    deepEqual(request?.references, []),
    `expected [], got ${fmt(request?.references)}`,
  );
  push("sidecar.request.seed", request?.seed === null, `expected null, got ${fmt(request?.seed)}`);
  push(
    "sidecar.request.duration_seconds",
    request?.duration_seconds === null,
    `expected null, got ${fmt(request?.duration_seconds)}`,
  );

  const taskId = doc.provider_task_id;
  const taskIdOk = typeof taskId === "string" && /^mit_[a-z0-9]+$/i.test(taskId);
  push("sidecar.provider_task_id", taskIdOk, `expected /^mit_[a-z0-9]+$/i, got ${fmt(taskId)}`);

  const expectedName = basename(pngPath);
  push(
    "sidecar.output.name",
    output?.name === expectedName,
    `expected ${fmt(expectedName)}, got ${fmt(output?.name)}`,
  );
  push(
    "sidecar.output.sha256",
    actualSha !== undefined && output?.sha256 === actualSha,
    actualSha !== undefined
      ? `sidecar=${fmt(output?.sha256)} actual=${actualSha}`
      : `sidecar=${fmt(output?.sha256)} actual unavailable: ${pngProblem}`,
  );
  push(
    "sidecar.output.bytes",
    actualSize !== undefined && output?.bytes === actualSize,
    actualSize !== undefined
      ? `sidecar=${fmt(output?.bytes)} actual=${actualSize}`
      : `sidecar=${fmt(output?.bytes)} actual unavailable: ${pngProblem}`,
  );
  push(
    "sidecar.output.width",
    actualDims !== undefined && output?.width === actualDims.width,
    actualDims !== undefined
      ? `sidecar=${fmt(output?.width)} actual=${actualDims.width}`
      : `sidecar=${fmt(output?.width)} actual unavailable: ${pngProblem}`,
  );
  push(
    "sidecar.output.height",
    actualDims !== undefined && output?.height === actualDims.height,
    actualDims !== undefined
      ? `sidecar=${fmt(output?.height)} actual=${actualDims.height}`
      : `sidecar=${fmt(output?.height)} actual unavailable: ${pngProblem}`,
  );
  push(
    "sidecar.output.duration_seconds",
    output?.duration_seconds === null,
    `expected null, got ${fmt(output?.duration_seconds)}`,
  );
  push(
    "sidecar.output.postprocess",
    deepEqual(output?.postprocess, []),
    `expected [], got ${fmt(output?.postprocess)}`,
  );

  push("sidecar.synthetic", doc.synthetic === true, `expected true, got ${fmt(doc.synthetic)}`);
  push(
    "sidecar.evidence",
    doc.evidence === "empirically_tested",
    `expected "empirically_tested", got ${fmt(doc.evidence)}`,
  );
  push(
    "sidecar.opdomp",
    deepEqual(doc.opdomp, { tool: "opdomp_image", transport: "native" }),
    `expected {"tool":"opdomp_image","transport":"native"}, got ${fmt(doc.opdomp)}`,
  );

  const startedAt = doc.started_at;
  const finishedAt = doc.finished_at;
  const startedOk = isIsoUtcSeconds(startedAt);
  const finishedOk = isIsoUtcSeconds(finishedAt);
  push(
    "sidecar.started_at",
    startedOk,
    `expected YYYY-MM-DDTHH:MM:SSZ, got ${fmt(startedAt)}`,
  );
  push(
    "sidecar.finished_at",
    finishedOk,
    `expected YYYY-MM-DDTHH:MM:SSZ, got ${fmt(finishedAt)}`,
  );
  let orderOk = false;
  if (startedOk && finishedOk) {
    orderOk = Date.parse(finishedAt) >= Date.parse(startedAt);
  }
  push(
    "sidecar.timestamps_order",
    orderOk,
    `finished_at ${fmt(doc.finished_at)} >= started_at ${fmt(doc.started_at)}`,
  );

  return done();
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
      const delta = maxChannelDelta([r, g, b], target);
      if (delta > maxDelta) maxDelta = delta;
      if (delta <= tolerance) inTolerance += 1;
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
      `inToleranceFraction=${coverage} threshold=${MIN_COVERAGE} maxChannelDelta=${maxDelta} tolerance=${tolerance}`,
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
