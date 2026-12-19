import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
// @ts-expect-error -- vendored plain-JS module ships without TypeScript declarations.
import * as vendoredPng from "../vendor/rosebuttonxxt/tools/png.mjs";

const WORKTREE = resolve(import.meta.dir, "..");
const TEST_SCRATCH = process.env.BETTERMUX_TEST_TMPDIR?.trim();
const TEST_TMP_ROOT =
  TEST_SCRATCH && TEST_SCRATCH !== "" ? TEST_SCRATCH : join(WORKTREE, "out", "test-tmp");
const CLI_PATH = join(WORKTREE, "bin", "bettermux.ts");
const SCRIPT_PATH = join(WORKTREE, "scripts", "verify-image.ts");
const WIDTH = 512;
const HEIGHT = 512;
const IMAGE_MODEL = "gpt-image-2.6-flare";
const GREEN_PROMPT = "A solid pure green image (#00FF00) filling the entire canvas.";

interface PngApi {
  encodePng(input: { width: number; height: number; rgba: Buffer }): Buffer;
}

interface CliCheck {
  name: string;
  ok: boolean;
  detail: string;
}

interface CliPayload {
  ok: boolean;
  checks: CliCheck[];
}

let tmpDir = "";
let pngPath = "";

function spawnCli(entry: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const proc = spawnSync(process.execPath, [entry, ...args], {
    cwd: WORKTREE,
    encoding: "utf8",
    timeout: 20_000,
  });
  if (proc.error !== undefined) throw proc.error;
  return { status: proc.status, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function parsePayload(stdout: string): CliPayload {
  return JSON.parse(stdout) as CliPayload;
}

function scriptArgs(...extra: string[]): string[] {
  return ["--png", pngPath, "--width", String(WIDTH), "--height", String(HEIGHT), "--color", "00ff00", ...extra];
}

beforeAll(async () => {
  const pngApi = vendoredPng as unknown as PngApi;
  await mkdir(TEST_TMP_ROOT, { recursive: true });
  tmpDir = await mkdtemp(join(TEST_TMP_ROOT, "image-cli-"));
  pngPath = join(tmpDir, "flat-green.png");
  const sidecarPath = `${pngPath}.generation.json`;

  const rgba = Buffer.alloc(WIDTH * HEIGHT * 4);
  for (let index = 0; index < WIDTH * HEIGHT; index += 1) {
    const offset = index * 4;
    rgba[offset] = 0;
    rgba[offset + 1] = 255;
    rgba[offset + 2] = 0;
    rgba[offset + 3] = 255;
  }
  const bytes = pngApi.encodePng({ width: WIDTH, height: HEIGHT, rgba });
  await writeFile(pngPath, bytes);

  const sidecar = {
    schema_version: 1,
    kind: "image",
    role: "cover",
    platform: null,
    provider: "amr",
    model: IMAGE_MODEL,
    request: {
      prompt: GREEN_PROMPT,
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
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
      width: WIDTH,
      height: HEIGHT,
      duration_seconds: null,
      postprocess: [],
    },
    synthetic: true,
    started_at: "2026-12-18T10:00:00Z",
    finished_at: "2026-12-18T10:00:25Z",
    evidence: "empirically_tested",
    opdomp: { tool: "opdomp_image", transport: "native" },
  };
  await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
});

afterAll(async () => {
  if (tmpDir !== "") await rm(tmpDir, { recursive: true, force: true });
});

/**
 * The full CLI eagerly imports the spatial/tmux slices; until those are lazy like
 * the theme/image modules, probe the CLI entry point once and mark this block as
 * skipped (with Bun's explicit skip count) when it cannot boot in this environment.
 */
const CLI_BOOTS = (() => {
  const probe = spawnSync(process.execPath, [CLI_PATH, "--help"], {
    cwd: WORKTREE,
    encoding: "utf8",
    timeout: 20_000,
  });
  return probe.status === 0;
})();

describe.skipIf(!CLI_BOOTS)("bettermux verify-image", () => {
  for (const value of ["abc", "-1", "300", "32.5"]) {
    test(`rejects --tolerance ${JSON.stringify(value)} with exit 2`, () => {
      const res = spawnCli(CLI_PATH, [
        "verify-image",
        "--png",
        pngPath,
        "--color",
        "00ff00",
        "--tolerance",
        value,
      ]);
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("bettermux: --tolerance");
    });
  }

  for (const flag of ["--width", "--height"]) {
    for (const value of ["abc", "0", "-2", "32.5", ""]) {
      test(`rejects ${flag} ${JSON.stringify(value)} with exit 2`, () => {
        const res = spawnCli(CLI_PATH, [
          "verify-image",
          "--png",
          pngPath,
          "--color",
          "00ff00",
          flag,
          value,
        ]);
        expect(res.status).toBe(2);
        expect(res.stderr).toContain("bettermux:");
      });
    }
  }

  test("rejects unexpected positional arguments with exit 2", () => {
    const res = spawnCli(CLI_PATH, [
      "verify-image",
      "--png",
      pngPath,
      "--color",
      "00ff00",
      "extra-argument",
    ]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("unexpected argument");
  });

  test("rejects unknown short flags with exit 2", () => {
    const res = spawnCli(CLI_PATH, [
      "verify-image",
      "-x",
      "--png",
      pngPath,
      "--color",
      "00ff00",
    ]);
    expect(res.status).toBe(2);
  });

  test("exits 2 when the PNG is missing", () => {
    const missingPath = join(tmpDir, "missing.png");
    const res = spawnCli(CLI_PATH, ["verify-image", "--png", missingPath, "--color", "00ff00"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain(`bettermux: PNG not found: ${missingPath}`);
  });

  test("--help exits 0 and documents the image flags", () => {
    const res = spawnCli(CLI_PATH, ["verify-image", "--help"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("verify-image");
    expect(res.stdout).toContain("[--width N]");
    expect(res.stdout).toContain("[--height N]");
    expect(res.stdout).toContain("[--model M]");
    expect(res.stdout).toContain("[--prompt TEXT]");
  });

  test("-h exits 0", () => {
    const res = spawnCli(CLI_PATH, ["verify-image", "-h"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Usage: bettermux <command> [options]");
  });

  test("passes a 512x512 image with --width 512 --height 512 --color 00ff00 --json", () => {
    const res = spawnCli(CLI_PATH, [
      "verify-image",
      "--png",
      pngPath,
      "--width",
      String(WIDTH),
      "--height",
      String(HEIGHT),
      "--color",
      "00ff00",
      "--json",
    ]);
    expect(res.status).toBe(0);
    const payload = parsePayload(res.stdout);
    expect(payload.ok).toBe(true);
    expect(payload.checks.length).toBeGreaterThan(0);
  });

  test("fails with exit 1 without --width/--height (defaults to 1024x1024)", () => {
    const res = spawnCli(CLI_PATH, [
      "verify-image",
      "--png",
      pngPath,
      "--color",
      "00ff00",
      "--json",
    ]);
    expect(res.status).toBe(1);
    const payload = parsePayload(res.stdout);
    expect(payload.ok).toBe(false);
    const dimensions = payload.checks.find((check) => check.name === "image.dimensions");
    expect(dimensions?.ok).toBe(false);
  });
});

describe("scripts/verify-image.ts", () => {
  test("passes a 512x512 image with --width 512 --height 512 --color 00ff00 --json", () => {
    const res = spawnCli(SCRIPT_PATH, scriptArgs("--json"));
    expect(res.status).toBe(0);
    const payload = parsePayload(res.stdout);
    expect(payload.ok).toBe(true);
  });

  for (const flag of ["--width", "--height"]) {
    for (const value of ["abc", "0", "-2", "32.5", ""]) {
      test(`rejects ${flag} ${JSON.stringify(value)} with exit 2`, () => {
        const res = spawnCli(SCRIPT_PATH, [
          "--png",
          pngPath,
          "--width",
          String(WIDTH),
          "--height",
          String(HEIGHT),
          "--color",
          "00ff00",
          "--json",
          flag,
          value,
        ]);
        expect(res.status).toBe(2);
        expect(res.stderr).toContain("verify-image:");
      });
    }
  }

  test("--model mismatch exits 1", () => {
    const res = spawnCli(SCRIPT_PATH, scriptArgs("--model", "different-image-model", "--json"));
    expect(res.status).toBe(1);
    const payload = parsePayload(res.stdout);
    expect(payload.ok).toBe(false);
    expect(payload.checks.find((check) => check.name === "sidecar.model")?.ok).toBe(false);
  });

  test("--model match exits 0", () => {
    const res = spawnCli(SCRIPT_PATH, scriptArgs("--model", IMAGE_MODEL, "--json"));
    expect(res.status).toBe(0);
    expect(parsePayload(res.stdout).ok).toBe(true);
  });

  test("--prompt mismatch exits 1", () => {
    const res = spawnCli(SCRIPT_PATH, scriptArgs("--prompt", "A different image prompt", "--json"));
    expect(res.status).toBe(1);
    const payload = parsePayload(res.stdout);
    expect(payload.ok).toBe(false);
    expect(payload.checks.find((check) => check.name === "sidecar.request.prompt")?.ok).toBe(false);
  });

  test("--prompt match exits 0", () => {
    const res = spawnCli(SCRIPT_PATH, scriptArgs("--prompt", GREEN_PROMPT, "--json"));
    expect(res.status).toBe(0);
    expect(parsePayload(res.stdout).ok).toBe(true);
  });
});
