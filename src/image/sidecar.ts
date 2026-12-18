/**
 * Verification of opdomp_image `.generation.json` sidecar provenance.
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { ImageCheck } from "../contracts.ts";
import { errorDetail, loadPngModule } from "./png.ts";
import type { PngModule } from "./png.ts";
import { deepEqual, fmt, isPlainObject, sha256Hex } from "./util.ts";

/** Default model recorded by opdomp_image sidecars. */
export const DEFAULT_IMAGE_MODEL = "gpt-image-2.6-flare";

const ISO_UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const MAX_SIDECAR_DURATION_MS = 300_000;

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

/** Input for verifySidecar; pngBytes may be supplied to avoid re-reading the PNG. */
export interface VerifySidecarInput {
  sidecarPath: string;
  pngPath: string;
  expected: SidecarExpected;
  pngBytes?: Uint8Array;
}

function isIsoUtcSeconds(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_UTC_SECONDS.test(value)) return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, "Z") === value;
}

/**
 * Verify an opdomp_image sidecar against its PNG artifact and the expected
 * generation parameters. Never throws on malformed or mismatched sidecars;
 * every assertion is recorded as an ImageCheck.
 */
export async function verifySidecar(input: VerifySidecarInput): Promise<SidecarVerifyResult> {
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
  const trailingNewline = raw.endsWith("\n");
  push(
    "sidecar.trailing_newline",
    trailingNewline,
    trailingNewline ? "ends with newline" : "missing trailing newline",
  );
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
  push(
    "sidecar.request.negative_prompt",
    request?.negative_prompt === null,
    `expected null, got ${fmt(request?.negative_prompt)}`,
  );
  push("sidecar.request.width", request?.width === null, `expected null, got ${fmt(request?.width)}`);
  push("sidecar.request.height", request?.height === null, `expected null, got ${fmt(request?.height)}`);
  if (request?.aspect_ratio !== undefined) {
    push(
      "sidecar.request.aspect_ratio",
      request.aspect_ratio === "1:1",
      `expected "1:1", got ${fmt(request.aspect_ratio)}`,
    );
  }
  if (request?.resolution !== undefined) {
    push(
      "sidecar.request.resolution",
      request.resolution === "1K",
      `expected "1K", got ${fmt(request.resolution)}`,
    );
  }
  if (request?.quality !== undefined) {
    push(
      "sidecar.request.quality",
      request.quality === "low",
      `expected "low", got ${fmt(request.quality)}`,
    );
  }
  if (request?.output_format !== undefined) {
    push(
      "sidecar.request.output_format",
      request.output_format === "png",
      `expected "png", got ${fmt(request.output_format)}`,
    );
  }
  if (request?.parameters !== undefined) {
    push(
      "sidecar.request.parameters",
      isPlainObject(request.parameters),
      `expected plain object, got ${fmt(request.parameters)}`,
    );
  }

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
  const sidecarBytes = output?.bytes;
  const sidecarBytesOk =
    typeof sidecarBytes === "number" &&
    Number.isInteger(sidecarBytes) &&
    sidecarBytes > 0 &&
    actualSize !== undefined &&
    sidecarBytes === actualSize;
  push(
    "sidecar.output.bytes",
    sidecarBytesOk,
    actualSize !== undefined
      ? `expected positive integer equal to actual=${actualSize}, got ${fmt(sidecarBytes)}`
      : `expected positive integer equal to actual, sidecar=${fmt(sidecarBytes)} actual unavailable: ${pngProblem}`,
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
  let durationBoundOk = false;
  let durationDetail = `cannot compare: started_at ${fmt(startedAt)} finished_at ${fmt(finishedAt)}`;
  if (startedOk && finishedOk) {
    const startedMs = Date.parse(startedAt);
    const finishedMs = Date.parse(finishedAt);
    const durationMs = finishedMs - startedMs;
    orderOk = finishedMs >= startedMs;
    durationBoundOk = orderOk && durationMs <= MAX_SIDECAR_DURATION_MS;
    durationDetail = `duration=${durationMs}ms max=${MAX_SIDECAR_DURATION_MS}ms (finished_at ${fmt(finishedAt)} >= started_at ${fmt(startedAt)})`;
  }
  push(
    "sidecar.timestamps_order",
    orderOk,
    startedOk && finishedOk
      ? `finished_at ${fmt(finishedAt)} >= started_at ${fmt(startedAt)}`
      : `cannot compare: started_at ${fmt(startedAt)} finished_at ${fmt(finishedAt)}`,
  );
  push("sidecar.duration_bound", durationBoundOk, durationDetail);

  return done();
}
