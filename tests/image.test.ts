import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { ImageCheck } from "../src/contracts.ts";
import {
  maxChannelDelta,
  samplePoints,
  sha256File,
  verifyGeneratedImage,
  verifySidecar,
} from "../src/image/verify.ts";
import { loadSibling } from "../src/paths.ts";

const WORKTREE = resolve(import.meta.dir, "..");
const TEST_SCRATCH = process.env.BETTERMUX_TEST_TMPDIR?.trim();
const TEST_TMP_ROOT = TEST_SCRATCH && TEST_SCRATCH !== ""
  ? TEST_SCRATCH
  : join(WORKTREE, "out", "test-tmp");
const SCRIPT_PATH = join(WORKTREE, "scripts", "verify-image.ts");
const PRIOR_DIR = "/home/vgpnk/Projects/rosebutton-agent/out/opdomp";
const ROUND2_DIR = "/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify";
const APPLE_FIXTURE = "/home/vgpnk/Projects/rosebutton-agent/eval/fixtures/apple.png";
const RED_PROMPT = "A solid pure red image (#FF0000) filling the entire canvas.";

type Rgba = [number, number, number, number];
type SidecarDoc = Record<string, any>;

interface PngApi {
  pngSize(buffer: Uint8Array): { width: number; height: number };
  readPng(buffer: Uint8Array): { width: number; height: number; rgba: Buffer };
  readPngPixel(
    buffer: Uint8Array,
    x: number,
    y: number,
  ): { width: number; height: number; rgba: Rgba };
  encodePng(options: { width: number; height: number; rgba: Buffer }): Buffer;
}

let tmpDir = "";
let pngApi: PngApi;
let noisyRedBytes: Buffer;
let noisyRedPath = "";
let flatGreenPath = "";
let boundary32Path = "";
let boundary33Path = "";
let coveragePath = "";
let smallRedPath = "";
let alphaBadPath = "";
let alphaHolePath = "";

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function makeImage(
  width: number,
  height: number,
  pixel: (x: number, y: number, index: number) => Rgba,
): Buffer {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const [r, g, b, a] = pixel(x, y, index);
      rgba[index * 4] = r;
      rgba[index * 4 + 1] = g;
      rgba[index * 4 + 2] = b;
      rgba[index * 4 + 3] = a;
    }
  }
  return pngApi.encodePng({ width, height, rgba });
}

function makeSidecar(pngPath: string, bytes: Buffer, width: number, height: number): SidecarDoc {
  return {
    schema_version: 1,
    kind: "image",
    role: "cover",
    platform: null,
    provider: "amr",
    model: "gpt-image-2.6-flare",
    request: {
      prompt: RED_PROMPT,
      negative_prompt: null,
      width: null,
      height: null,
      duration_seconds: null,
      seed: null,
      references: [],
      aspect_ratio: "1:1",
      resolution: "1K",
      quality: "low",
      output_format: "png",
      parameters: { complexity: "low", n: 1 },
    },
    provider_task_id: "mit_abc123def456",
    output: {
      name: basename(pngPath),
      sha256: sha256Hex(bytes),
      bytes: bytes.length,
      width,
      height,
      duration_seconds: null,
      postprocess: [],
    },
    synthetic: true,
    started_at: "2026-12-18T10:00:00Z",
    finished_at: "2026-12-18T10:00:25Z",
    evidence: "empirically_tested",
    opdomp: { tool: "opdomp_image", transport: "native" },
  };
}

async function writePair(
  name: string,
  bytes: Buffer,
  width: number,
  height: number,
  mutate?: (sidecar: SidecarDoc) => void,
): Promise<{ pngPath: string; sidecarPath: string }> {
  const pngPath = join(tmpDir, name);
  const sidecarPath = `${pngPath}.generation.json`;
  await writeFile(pngPath, bytes);
  const sidecar = makeSidecar(pngPath, bytes, width, height);
  mutate?.(sidecar);
  await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
  return { pngPath, sidecarPath };
}

function makeCheckMap(checks: ImageCheck[]): Map<string, ImageCheck> {
  return new Map(checks.map((check) => [check.name, check]));
}

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const proc = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: WORKTREE,
    encoding: "utf8",
    timeout: 15_000,
  });
  return { status: proc.status, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function chunkTypes(bytes: Uint8Array): string[] {
  const types: string[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length =
      ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
    const type = Buffer.from(bytes.subarray(offset + 4, offset + 8)).toString("latin1");
    types.push(type);
    offset += 12 + length;
  }
  return types;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

function insertAncillaryChunk(png: Buffer, type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);
  const chunk = Buffer.concat([header, data, crc]);
  // Insert immediately after the IHDR chunk (signature 8 + IHDR 25 bytes).
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

beforeAll(async () => {
  pngApi = await loadSibling<PngApi>("rosebuttonxxt", "tools/png.mjs");
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  tmpDir = await mkdtemp(join(TEST_TMP_ROOT, "run-"));

  noisyRedBytes = makeImage(1024, 1024, (_x, _y, index) => {
    const noise = ((index * 37 + 11) % 21) - 10;
    const r = Math.max(0, Math.min(255, 255 + noise));
    const g = (index * 13 + 5) % 7;
    const b = (index * 7 + 3) % 5;
    return [r, g, b, 255];
  });
  noisyRedPath = (await writePair("noisy-red.png", noisyRedBytes, 1024, 1024)).pngPath;

  const flatGreenBytes = makeImage(1024, 1024, () => [0, 255, 0, 255]);
  flatGreenPath = (await writePair("flat-green.png", flatGreenBytes, 1024, 1024)).pngPath;

  const boundary32Bytes = makeImage(1024, 1024, (x, y) =>
    x === 512 && y === 512 ? [223, 0, 0, 255] : [255, 0, 0, 255],
  );
  boundary32Path = (await writePair("boundary-32.png", boundary32Bytes, 1024, 1024)).pngPath;

  const boundary33Bytes = makeImage(1024, 1024, (x, y) =>
    x === 512 && y === 512 ? [222, 0, 0, 255] : [255, 0, 0, 255],
  );
  boundary33Path = (await writePair("boundary-33.png", boundary33Bytes, 1024, 1024)).pngPath;

  const coverageBytes = makeImage(1024, 1024, (x) => (x < 102 ? [222, 0, 0, 255] : [255, 0, 0, 255]));
  coveragePath = (await writePair("low-coverage.png", coverageBytes, 1024, 1024)).pngPath;

  const smallRedBytes = makeImage(512, 512, () => [255, 0, 0, 255]);
  smallRedPath = (await writePair("small-red-512.png", smallRedBytes, 512, 512)).pngPath;

  const alphaBadBytes = makeImage(1024, 1024, (x, y) =>
    x === 512 && y === 512 ? [255, 0, 0, 254] : [255, 0, 0, 255],
  );
  alphaBadPath = (await writePair("alpha-bad.png", alphaBadBytes, 1024, 1024)).pngPath;

  const alphaHoleBytes = makeImage(1024, 1024, (x) => (x < 60 ? [255, 0, 0, 0] : [255, 0, 0, 255]));
  alphaHolePath = (await writePair("alpha-hole.png", alphaHoleBytes, 1024, 1024)).pngPath;
});

afterAll(async () => {
  if (tmpDir !== "") await rm(tmpDir, { recursive: true, force: true });
  try {
    await rmdir(TEST_TMP_ROOT);
  } catch {
    // other test artifacts may already occupy the shared tmp root
  }
});

describe("pure helpers", () => {
  test("samplePoints uses the 1024 layout with centre first", () => {
    expect(samplePoints(1024, 1024)).toEqual([
      [512, 512],
      [128, 128],
      [896, 128],
      [128, 896],
      [896, 896],
      [512, 128],
      [128, 512],
      [512, 896],
      [896, 512],
    ]);
  });

  test("samplePoints scales proportionally and clamps tiny frames", () => {
    expect(samplePoints(512, 512)).toEqual([
      [256, 256],
      [64, 64],
      [448, 64],
      [64, 448],
      [448, 448],
      [256, 64],
      [64, 256],
      [256, 448],
      [448, 256],
    ]);
    expect(samplePoints(1, 1)).toEqual(Array.from({ length: 9 }, () => [0, 0]));
    expect(() => samplePoints(0, 10)).toThrow(RangeError);
    expect(() => samplePoints(10, -1)).toThrow(RangeError);
  });

  test("maxChannelDelta compares RGB channels only", () => {
    expect(maxChannelDelta([255, 0, 0], [223, 0, 0])).toBe(32);
    expect(maxChannelDelta([0, 0, 0], [10, 20, 30])).toBe(30);
    expect(maxChannelDelta([255, 0, 0, 255], [255, 0, 0, 0])).toBe(0);
  });

  test("sha256File matches node:crypto", async () => {
    const fromFile = await sha256File(noisyRedPath);
    expect(fromFile).toBe(sha256Hex(noisyRedBytes));
    expect(fromFile).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("verifySidecar", () => {
  test("valid sidecar passes and honours model/prompt expectations", async () => {
    const sidecarPath = `${noisyRedPath}.generation.json`;
    const baseline = await verifySidecar({
      sidecarPath,
      pngPath: noisyRedPath,
      expected: {},
    });
    expect(baseline.ok).toBe(true);
    expect(baseline.checks.length).toBeGreaterThan(15);
    expect(baseline.checks.every((check) => check.ok)).toBe(true);
    expect(baseline.checks.some((check) => check.name === "sidecar.request.prompt")).toBe(false);
    expect(baseline.checks.some((check) => check.name === "sidecar.output.sha256")).toBe(true);

    const withPrompt = await verifySidecar({
      sidecarPath,
      pngPath: noisyRedPath,
      expected: { prompt: RED_PROMPT },
    });
    expect(withPrompt.ok).toBe(true);

    const wrongPrompt = await verifySidecar({
      sidecarPath,
      pngPath: noisyRedPath,
      expected: { prompt: "a totally different prompt" },
    });
    expect(wrongPrompt.ok).toBe(false);
    expect(makeCheckMap(wrongPrompt.checks).get("sidecar.request.prompt")?.ok).toBe(false);

    const wrongModel = await verifySidecar({
      sidecarPath,
      pngPath: noisyRedPath,
      expected: { model: "some-other-model" },
    });
    expect(wrongModel.ok).toBe(false);
    expect(makeCheckMap(wrongModel.checks).get("sidecar.model")?.ok).toBe(false);
  });

  test("each invalid sidecar field is reported as a failed check", async () => {
    const mutations: Array<[string, (sidecar: SidecarDoc) => void, string]> = [
      ["schema_version", (s) => (s.schema_version = 2), "sidecar.schema_version"],
      ["kind", (s) => (s.kind = "video"), "sidecar.kind"],
      ["role", (s) => (s.role = "clip"), "sidecar.role"],
      ["platform", (s) => (s.platform = "youtube"), "sidecar.platform"],
      ["provider", (s) => (s.provider = "other"), "sidecar.provider"],
      ["model", (s) => (s.model = "gpt-image-2"), "sidecar.model"],
      ["prompt", (s) => (s.request.prompt = "wrong"), "sidecar.request.prompt"],
      ["references", (s) => (s.request.references = [{ name: "a.png", sha256: "" }]), "sidecar.request.references"],
      ["request.seed", (s) => (s.request.seed = 7), "sidecar.request.seed"],
      [
        "request.duration_seconds",
        (s) => (s.request.duration_seconds = 5),
        "sidecar.request.duration_seconds",
      ],
      [
        "request.negative_prompt",
        (s) => (s.request.negative_prompt = "text, border"),
        "sidecar.request.negative_prompt",
      ],
      ["request.width", (s) => (s.request.width = 1024), "sidecar.request.width"],
      ["request.height", (s) => (s.request.height = 1024), "sidecar.request.height"],
      ["request.aspect_ratio", (s) => (s.request.aspect_ratio = "16:9"), "sidecar.request.aspect_ratio"],
      ["request.resolution", (s) => (s.request.resolution = "2K"), "sidecar.request.resolution"],
      ["request.quality", (s) => (s.request.quality = "high"), "sidecar.request.quality"],
      ["request.output_format", (s) => (s.request.output_format = "jpeg"), "sidecar.request.output_format"],
      ["request.parameters non-object", (s) => (s.request.parameters = "flat"), "sidecar.request.parameters"],
      ["provider_task_id", (s) => (s.provider_task_id = "task_123"), "sidecar.provider_task_id"],
      ["provider_task_id null", (s) => (s.provider_task_id = null), "sidecar.provider_task_id"],
      ["output.name", (s) => (s.output.name = "other.png"), "sidecar.output.name"],
      ["output.sha256 altered", (s) => (s.output.sha256 = "0".repeat(64)), "sidecar.output.sha256"],
      ["output.bytes altered", (s) => (s.output.bytes = s.output.bytes + 1), "sidecar.output.bytes"],
      ["output.bytes zero", (s) => (s.output.bytes = 0), "sidecar.output.bytes"],
      ["output.width altered", (s) => (s.output.width = 512), "sidecar.output.width"],
      ["output.height altered", (s) => (s.output.height = 2048), "sidecar.output.height"],
      [
        "output.duration_seconds",
        (s) => (s.output.duration_seconds = 1),
        "sidecar.output.duration_seconds",
      ],
      ["output.postprocess", (s) => (s.output.postprocess = ["crop"]), "sidecar.output.postprocess"],
      ["synthetic missing", (s) => delete s.synthetic, "sidecar.synthetic"],
      ["evidence", (s) => (s.evidence = "assumed"), "sidecar.evidence"],
      ["opdomp tool", (s) => (s.opdomp.tool = "generate_image"), "sidecar.opdomp"],
      ["opdomp extra key", (s) => (s.opdomp.jobId = "job-1"), "sidecar.opdomp"],
      ["started_at format", (s) => (s.started_at = "2026-12-18 10:00:00"), "sidecar.started_at"],
      ["finished_at format", (s) => (s.finished_at = "2026-12-18T10:00:25+00:00"), "sidecar.finished_at"],
      [
        "started_at impossible date",
        (s) => {
          s.started_at = "2026-02-30T10:00:00Z";
          s.finished_at = "2026-02-30T10:00:10Z";
        },
        "sidecar.started_at",
      ],
      ["finished_at impossible date", (s) => (s.finished_at = "2026-04-31T10:00:25Z"), "sidecar.finished_at"],
      [
        "timestamps order",
        (s) => {
          s.started_at = "2026-12-18T10:00:30Z";
          s.finished_at = "2026-12-18T10:00:25Z";
        },
        "sidecar.timestamps_order",
      ],
      [
        "duration bound",
        (s) => {
          s.started_at = "2026-12-18T10:00:00Z";
          s.finished_at = "2026-12-18T10:06:00Z";
        },
        "sidecar.duration_bound",
      ],
      ["request missing", (s) => (s.request = null), "sidecar.request.references"],
    ];

    for (let index = 0; index < mutations.length; index += 1) {
      const [label, mutate, expectedCheck] = mutations[index]!;
      const sidecar = makeSidecar(noisyRedPath, noisyRedBytes, 1024, 1024);
      mutate(sidecar);
      const sidecarPath = join(tmpDir, `mutation-${index}.generation.json`);
      await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
      const result = await verifySidecar({
        sidecarPath,
        pngPath: noisyRedPath,
        expected: { prompt: RED_PROMPT },
      });
      expect(result.ok, label).toBe(false);
      const check = makeCheckMap(result.checks).get(expectedCheck);
      expect(check, `${label} -> ${expectedCheck}`).toBeDefined();
      expect(check?.ok, label).toBe(false);
    }

    const equalTimes = makeSidecar(noisyRedPath, noisyRedBytes, 1024, 1024);
    equalTimes.finished_at = equalTimes.started_at;
    const equalPath = join(tmpDir, "equal-times.generation.json");
    await writeFile(equalPath, `${JSON.stringify(equalTimes, null, 2)}\n`);
    const equalResult = await verifySidecar({
      sidecarPath: equalPath,
      pngPath: noisyRedPath,
      expected: { prompt: RED_PROMPT },
    });
    expect(equalResult.ok).toBe(true);
  });

  test("requires a trailing newline and tolerates omitted optional request fields", async () => {
    const noNewline = makeSidecar(noisyRedPath, noisyRedBytes, 1024, 1024);
    const noNewlinePath = join(tmpDir, "no-newline.generation.json");
    await writeFile(noNewlinePath, JSON.stringify(noNewline, null, 2));
    const noNewlineResult = await verifySidecar({
      sidecarPath: noNewlinePath,
      pngPath: noisyRedPath,
      expected: { prompt: RED_PROMPT },
    });
    expect(noNewlineResult.ok).toBe(false);
    const noNewlineChecks = makeCheckMap(noNewlineResult.checks);
    expect(noNewlineChecks.get("sidecar.trailing_newline")?.ok).toBe(false);
    expect(noNewlineChecks.get("sidecar.request.quality")?.ok).toBe(true);

    const legacy = makeSidecar(noisyRedPath, noisyRedBytes, 1024, 1024);
    delete legacy.request.aspect_ratio;
    delete legacy.request.resolution;
    delete legacy.request.quality;
    delete legacy.request.output_format;
    delete legacy.request.parameters;
    const legacyPath = join(tmpDir, "legacy-no-options.generation.json");
    await writeFile(legacyPath, `${JSON.stringify(legacy, null, 2)}\n`);
    const legacyResult = await verifySidecar({
      sidecarPath: legacyPath,
      pngPath: noisyRedPath,
      expected: { prompt: RED_PROMPT },
    });
    expect(legacyResult.ok).toBe(true);
    const legacyNames = new Set(legacyResult.checks.map((check) => check.name));
    expect(legacyNames.has("sidecar.request.aspect_ratio")).toBe(false);
    expect(legacyNames.has("sidecar.request.resolution")).toBe(false);
    expect(legacyNames.has("sidecar.request.quality")).toBe(false);
    expect(legacyNames.has("sidecar.request.output_format")).toBe(false);
    expect(legacyNames.has("sidecar.request.parameters")).toBe(false);
  });

  test("malformed JSON and unreadable sidecars fail without throwing", async () => {
    const malformedPath = join(tmpDir, "malformed.generation.json");
    await writeFile(malformedPath, "{ not valid json");
    const malformed = await verifySidecar({
      sidecarPath: malformedPath,
      pngPath: noisyRedPath,
      expected: {},
    });
    expect(malformed.ok).toBe(false);
    expect(makeCheckMap(malformed.checks).get("sidecar.json")?.ok).toBe(false);

    const missing = await verifySidecar({
      sidecarPath: join(tmpDir, "does-not-exist.generation.json"),
      pngPath: noisyRedPath,
      expected: {},
    });
    expect(missing.ok).toBe(false);
    expect(makeCheckMap(missing.checks).get("sidecar.read")?.ok).toBe(false);
  });
});

describe("verifyGeneratedImage", () => {
  test("synthetic noisy red passes with matching sidecar", async () => {
    const result = await verifyGeneratedImage({
      pngPath: noisyRedPath,
      expected: { color: [255, 0, 0], tolerance: 32, prompt: RED_PROMPT },
    });
    expect(result.ok).toBe(true);
    expect(result.checks.every((check) => check.ok)).toBe(true);
    expect(result.metrics.width).toBe(1024);
    expect(result.metrics.height).toBe(1024);
    expect(result.metrics.bytes).toBe(noisyRedBytes.length);
    expect(result.metrics.sha256).toBe(sha256Hex(noisyRedBytes));
    expect(result.metrics.maxChannelDelta).toBeLessThanOrEqual(10);
    expect(result.metrics.inToleranceFraction).toBe(1);
    expect(result.metrics.mean![0]).toBeGreaterThan(245);
    expect(result.metrics.mean![1]).toBeLessThan(6);
    expect(result.metrics.mean![2]).toBeLessThan(4);
    expect(result.metrics.center).toEqual(pngApi.readPngPixel(noisyRedBytes, 512, 512).rgba);
    expect(result.metrics.center![3]).toBe(255);
  });

  test("accepts an ancillary caBX (C2PA) chunk", async () => {
    const caBXData = Buffer.from(Array.from({ length: 64 }, (_, index) => (index * 17 + 3) % 256));
    const withCaBX = insertAncillaryChunk(noisyRedBytes, "caBX", caBXData);
    expect(chunkTypes(withCaBX)).toContain("caBX");
    const decoded = pngApi.readPng(withCaBX);
    expect(decoded.width).toBe(1024);
    expect(decoded.height).toBe(1024);
    expect(decoded.rgba.length).toBe(1024 * 1024 * 4);
    const pair = await writePair("with-cabx.png", withCaBX, 1024, 1024);
    const result = await verifyGeneratedImage({
      pngPath: pair.pngPath,
      expected: { color: [255, 0, 0], tolerance: 32, prompt: RED_PROMPT },
    });
    expect(result.ok).toBe(true);
    expect(result.metrics.center).toEqual(pngApi.readPngPixel(noisyRedBytes, 512, 512).rgba);
  });

  test("encodePng strips ancillary caBX chunks without mutating source bytes", () => {
    const caBXData = Buffer.from(Array.from({ length: 64 }, (_, index) => (index * 17 + 3) % 256));
    const withCaBX = insertAncillaryChunk(noisyRedBytes, "caBX", caBXData);
    expect(chunkTypes(withCaBX)).toContain("caBX");
    const sourceBefore = Buffer.from(withCaBX);
    const sourceShaBefore = sha256Hex(withCaBX);
    const decoded = pngApi.readPng(withCaBX);
    const rgbaBefore = Buffer.from(decoded.rgba);
    const expectedCenter = pngApi.readPngPixel(noisyRedBytes, 512, 512).rgba;
    const encoded = pngApi.encodePng({ width: decoded.width, height: decoded.height, rgba: decoded.rgba });
    expect(chunkTypes(encoded)).toEqual(["IHDR", "IDAT", "IEND"]);
    expect(pngApi.readPngPixel(encoded, 512, 512).rgba).toEqual(expectedCenter);
    expect(decoded.rgba.equals(rgbaBefore)).toBe(true);
    expect(sha256Hex(withCaBX)).toBe(sourceShaBefore);
    expect(withCaBX.equals(sourceBefore)).toBe(true);
  });

  test("flat green fails for a red target and passes for a green target", async () => {
    const redTarget = await verifyGeneratedImage({
      pngPath: flatGreenPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(redTarget.ok).toBe(false);
    const checks = makeCheckMap(redTarget.checks);
    expect(checks.get("coverage")?.ok).toBe(false);
    expect(checks.get("mean")?.ok).toBe(false);
    expect(checks.get("pixel[512,512]")?.ok).toBe(false);

    const greenTarget = await verifyGeneratedImage({
      pngPath: flatGreenPath,
      expected: { color: [0, 255, 0], tolerance: 32 },
    });
    expect(greenTarget.ok).toBe(true);
  });

  test("tolerance boundary is inclusive at 32 and rejects 33", async () => {
    const tolerance32 = await verifyGeneratedImage({
      pngPath: boundary32Path,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(tolerance32.ok).toBe(true);

    const tolerance31 = await verifyGeneratedImage({
      pngPath: boundary32Path,
      expected: { color: [255, 0, 0], tolerance: 31 },
    });
    expect(tolerance31.ok).toBe(false);
    expect(makeCheckMap(tolerance31.checks).get("pixel[512,512]")?.ok).toBe(false);
    expect(makeCheckMap(tolerance31.checks).get("coverage")?.ok).toBe(true);
    expect(makeCheckMap(tolerance31.checks).get("mean")?.ok).toBe(true);

    const recentered = await verifyGeneratedImage({
      pngPath: boundary32Path,
      expected: { color: [255, 0, 0], tolerance: 31, center: [0, 0] },
    });
    expect(recentered.ok).toBe(true);
    expect(recentered.metrics.center).toEqual([255, 0, 0, 255]);

    const delta33 = await verifyGeneratedImage({
      pngPath: boundary33Path,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(delta33.ok).toBe(false);
    expect(makeCheckMap(delta33.checks).get("pixel[512,512]")?.ok).toBe(false);
    expect(delta33.metrics.maxChannelDelta).toBe(33);
  });

  test("too much off-target noise fails coverage while mean stays within tolerance", async () => {
    const result = await verifyGeneratedImage({
      pngPath: coveragePath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(result.ok).toBe(false);
    const checks = makeCheckMap(result.checks);
    expect(checks.get("coverage")?.ok).toBe(false);
    expect(checks.get("mean")?.ok).toBe(true);
    for (const check of result.checks) {
      if (check.name.startsWith("pixel[")) expect(check.ok).toBe(true);
    }
    expect(result.metrics.inToleranceFraction).toBeCloseTo(922 / 1024, 10);
    expect(result.metrics.maxChannelDelta).toBe(33);
  });

  test("wrong dimensions fail the dimensions check", async () => {
    const result = await verifyGeneratedImage({
      pngPath: smallRedPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(result.ok).toBe(false);
    expect(result.metrics.width).toBe(512);
    expect(result.metrics.height).toBe(512);
    expect(makeCheckMap(result.checks).get("image.dimensions")?.ok).toBe(false);
    const sidecarChecks = result.checks.filter((check) => check.name.startsWith("sidecar."));
    expect(sidecarChecks.length).toBeGreaterThan(0);
    expect(sidecarChecks.every((check) => check.ok)).toBe(true);
  });

  test("non-255 alpha at a sample fails even when RGB matches", async () => {
    const result = await verifyGeneratedImage({
      pngPath: alphaBadPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(result.ok).toBe(false);
    expect(makeCheckMap(result.checks).get("pixel[512,512]")?.ok).toBe(false);
    expect(makeCheckMap(result.checks).get("coverage")?.ok).toBe(true);
    expect(makeCheckMap(result.checks).get("mean")?.ok).toBe(true);
  });

  test("non-opaque pixels outside sample points fail coverage while mean stays within tolerance", async () => {
    const result = await verifyGeneratedImage({
      pngPath: alphaHolePath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(result.ok).toBe(false);
    const checks = makeCheckMap(result.checks);
    expect(checks.get("coverage")?.ok).toBe(false);
    expect(checks.get("mean")?.ok).toBe(true);
    expect(checks.get("coverage")?.detail).toContain("opaque");
    for (const check of result.checks) {
      if (check.name.startsWith("pixel[")) expect(check.ok).toBe(true);
    }
    expect(result.metrics.inToleranceFraction).toBeCloseTo((1024 * 1024 - 60 * 1024) / (1024 * 1024), 10);
  });

  test("passes a 512x512 frame when expected dimensions are supplied", async () => {
    const result = await verifyGeneratedImage({
      pngPath: smallRedPath,
      width: 512,
      height: 512,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(result.ok).toBe(true);
    expect(makeCheckMap(result.checks).get("image.dimensions")?.ok).toBe(true);
    expect(result.metrics.width).toBe(512);
    expect(result.metrics.height).toBe(512);
  });

  test("missing sidecar and malformed JSON sidecar fail cleanly", async () => {
    const noSidecar = await writePair("no-sidecar.png", noisyRedBytes, 1024, 1024);
    await rm(noSidecar.sidecarPath);
    const missing = await verifyGeneratedImage({
      pngPath: noSidecar.pngPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(missing.ok).toBe(false);
    expect(makeCheckMap(missing.checks).get("sidecar.exists")?.ok).toBe(false);

    const malformed = await writePair("malformed-png.png", noisyRedBytes, 1024, 1024);
    await writeFile(malformed.sidecarPath, "{ broken");
    const badJson = await verifyGeneratedImage({
      pngPath: malformed.pngPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(badJson.ok).toBe(false);
    expect(makeCheckMap(badJson.checks).get("sidecar.json")?.ok).toBe(false);
  });

  test("truncated PNG and bad CRC fail decode without throwing", async () => {
    const truncatedBytes = noisyRedBytes.subarray(0, noisyRedBytes.length - 12);
    const truncated = await writePair("truncated.png", Buffer.from(truncatedBytes), 1024, 1024);
    const truncatedResult = await verifyGeneratedImage({
      pngPath: truncated.pngPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(truncatedResult.ok).toBe(false);
    expect(makeCheckMap(truncatedResult.checks).get("png.decode")?.ok).toBe(false);

    const corrupt = Buffer.from(noisyRedBytes);
    const idatIndex = corrupt.indexOf(Buffer.from("IDAT", "latin1"));
    expect(idatIndex).toBeGreaterThan(0);
    corrupt[idatIndex + 5] = (corrupt[idatIndex + 5] ?? 0) ^ 0xff;
    const corruptPath = join(tmpDir, "bad-crc.png");
    await writeFile(corruptPath, corrupt);
    const corruptResult = await verifyGeneratedImage({
      pngPath: corruptPath,
      expected: { color: [255, 0, 0], tolerance: 32 },
    });
    expect(corruptResult.ok).toBe(false);
    const decodeCheck = makeCheckMap(corruptResult.checks).get("png.decode");
    expect(decodeCheck?.ok).toBe(false);
    expect(decodeCheck?.detail).toContain("ERR_PNG_CRC");
  });

  test("expected prompt/model mismatch flows through to sidecar checks", async () => {
    const wrongPrompt = await verifyGeneratedImage({
      pngPath: noisyRedPath,
      expected: { color: [255, 0, 0], tolerance: 32, prompt: "not the recorded prompt" },
    });
    expect(wrongPrompt.ok).toBe(false);
    expect(makeCheckMap(wrongPrompt.checks).get("sidecar.request.prompt")?.ok).toBe(false);

    const wrongModel = await verifyGeneratedImage({
      pngPath: noisyRedPath,
      expected: { color: [255, 0, 0], tolerance: 32, model: "some-other-model" },
    });
    expect(wrongModel.ok).toBe(false);
    expect(makeCheckMap(wrongModel.checks).get("sidecar.model")?.ok).toBe(false);
  });
});

describe("scripts/verify-image.ts CLI", () => {
  test("prints JSON and exits 0 on a passing image", () => {
    const run = runCli(["--png", noisyRedPath, "--color", "ff0000", "--json"]);
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      ok: boolean;
      checks: ImageCheck[];
      metrics: { sha256?: string; width?: number; height?: number };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.metrics.sha256).toBe(sha256Hex(noisyRedBytes));
    expect(parsed.metrics.width).toBe(1024);
    expect(parsed.metrics.height).toBe(1024);
    expect(parsed.checks.every((check) => check.ok)).toBe(true);
  });

  test("prints a human summary and accepts explicit sidecar/tolerance", () => {
    const sidecarPath = `${noisyRedPath}.generation.json`;
    const run = runCli([
      "--png",
      noisyRedPath,
      "--sidecar",
      sidecarPath,
      "--color",
      "ff0000",
      "--tolerance",
      "32",
    ]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("ok: yes");
    expect(run.stdout).toContain("PASS sidecar.output.sha256");
    expect(run.stdout).toContain("image:");
  });

  test("exits 1 on pixel failure and missing explicit sidecar", () => {
    const failRun = runCli(["--png", flatGreenPath, "--color", "ff0000", "--json"]);
    expect(failRun.status).toBe(1);
    const parsed = JSON.parse(failRun.stdout) as { ok: boolean };
    expect(parsed.ok).toBe(false);

    const missingSidecar = runCli([
      "--png",
      noisyRedPath,
      "--sidecar",
      join(tmpDir, "missing.generation.json"),
      "--color",
      "ff0000",
      "--json",
    ]);
    expect(missingSidecar.status).toBe(1);
    const sidecarParsed = JSON.parse(missingSidecar.stdout) as { ok: boolean; checks: ImageCheck[] };
    expect(sidecarParsed.ok).toBe(false);
    expect(makeCheckMap(sidecarParsed.checks).get("sidecar.exists")?.ok).toBe(false);
  });

  test("exits 2 on usage errors and missing PNG path", () => {
    const usageCases: string[][] = [
      [],
      ["--png", noisyRedPath],
      ["--png", noisyRedPath, "--color", "nothex"],
      ["--png", noisyRedPath, "--color", "ff0000", "--tolerance", "abc"],
      ["--png", noisyRedPath, "--color", "ff0000", "--tolerance", "300"],
      ["--png", noisyRedPath, "--color", "ff0000", "--bogus"],
      ["--png", noisyRedPath, "--color", "ff0000", "extra"],
      ["--png", noisyRedPath, "--color"],
      ["--png", noisyRedPath, "--png", noisyRedPath, "--color", "ff0000"],
    ];
    for (const args of usageCases) {
      const run = runCli(args);
      expect(run.status, JSON.stringify(args)).toBe(2);
      expect(run.stderr.length, JSON.stringify(args)).toBeGreaterThan(0);
    }

    const missingFile = runCli(["--png", join(tmpDir, "nope.png"), "--color", "ff0000"]);
    expect(missingFile.status).toBe(2);
    expect(missingFile.stderr).toContain("PNG not found");
  });
});

describe("prior generated artifacts", () => {
  const priorCases: Array<{
    pngPath: string;
    label: string;
    color: [number, number, number];
    center: [number, number, number];
    hasCaBX: boolean;
    expectedSha256?: string;
    exactCenter?: Rgba;
  }> = [
    {
      pngPath: join(PRIOR_DIR, "red-1024.png"),
      label: "red-1024.png",
      color: [255, 0, 0],
      center: [248, 2, 2],
      hasCaBX: true,
    },
    {
      pngPath: join(PRIOR_DIR, "image-1797333472793-40e0c410.png"),
      label: "image-1797333472793-40e0c410.png",
      color: [0, 0, 255],
      center: [0, 2, 253],
      hasCaBX: false,
    },
    {
      pngPath: join(ROUND2_DIR, "red-square.png"),
      label: "red-square.png",
      color: [255, 0, 0],
      center: [246, 2, 3],
      hasCaBX: true,
      expectedSha256: "af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1",
      exactCenter: [246, 2, 3, 255],
    },
  ];

  for (const prior of priorCases) {
    const pngPath = prior.pngPath;
    const sidecarPath = `${pngPath}.generation.json`;
    const present = existsSync(pngPath) && existsSync(sidecarPath);
    const priorTest = present ? test : test.skip;
    priorTest(`verifies prior artifact ${prior.label}`, async () => {
      const bytes = await readFile(pngPath);
      const shaBefore = sha256Hex(bytes);
      const decoded = pngApi.readPng(bytes);
      expect(decoded.width).toBe(1024);
      expect(decoded.height).toBe(1024);
      if (prior.hasCaBX) {
        expect(chunkTypes(bytes)).toContain("caBX");
        const reencoded = pngApi.encodePng({
          width: decoded.width,
          height: decoded.height,
          rgba: decoded.rgba,
        });
        expect(chunkTypes(reencoded)).not.toContain("caBX");
      }
      if (prior.exactCenter !== undefined) {
        expect(pngApi.readPngPixel(bytes, 512, 512).rgba).toEqual(prior.exactCenter);
      }
      const result = await verifyGeneratedImage({
        pngPath,
        sidecarPath,
        expected: { color: prior.color, tolerance: 32 },
      });
      expect(result.ok).toBe(true);
      expect(result.metrics.width).toBe(1024);
      expect(result.metrics.height).toBe(1024);
      expect(result.metrics.center).toBeDefined();
      for (let channel = 0; channel < 3; channel += 1) {
        expect(Math.abs((result.metrics.center?.[channel] ?? 0) - prior.center[channel]!)).toBeLessThanOrEqual(4);
      }
      expect(result.metrics.center?.[3]).toBe(255);
      if (prior.exactCenter !== undefined) {
        expect(result.metrics.center).toEqual(prior.exactCenter);
      }
      if (prior.expectedSha256 !== undefined) {
        expect(result.metrics.sha256).toBe(prior.expectedSha256);
        expect(shaBefore).toBe(prior.expectedSha256);
      }
      expect(sha256Hex(await readFile(pngPath))).toBe(shaBefore);
    });
  }

  const appleTest = existsSync(APPLE_FIXTURE) ? test : test.skip;
  appleTest("decodes real C2PA fixture apple.png", async () => {
    const bytes = await readFile(APPLE_FIXTURE);
    const shaBefore = sha256Hex(bytes);
    expect(bytes.length).toBe(1_400_083);
    expect(chunkTypes(bytes)).toContain("caBX");
    const decoded = pngApi.readPng(bytes);
    expect(decoded.width).toBe(1024);
    expect(decoded.height).toBe(1024);
    const rgbaBefore = Buffer.from(decoded.rgba);
    const reencoded = pngApi.encodePng({
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
    });
    expect(chunkTypes(reencoded)).not.toContain("caBX");
    expect(decoded.rgba.equals(rgbaBefore)).toBe(true);
    expect(pngApi.readPngPixel(reencoded, 512, 512).rgba).toEqual([199, 9, 4, 255]);
    expect(pngApi.readPngPixel(bytes, 512, 512).rgba).toEqual([199, 9, 4, 255]);
    expect(sha256Hex(await readFile(APPLE_FIXTURE))).toBe(shaBefore);
  });
});
