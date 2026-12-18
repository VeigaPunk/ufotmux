#!/usr/bin/env bun
/**
 * Verify a generated PNG and its opdomp sidecar.
 *
 *   bun scripts/verify-image.ts --png <path> [--sidecar <path>] --color <rrggbb>
 *       [--tolerance 32] [--width N] [--height N] [--model M] [--prompt TEXT]
 *       [--json]
 *
 * Exit codes: 0 = all checks pass, 1 = verification failed, 2 = usage/path error.
 */
import { stat } from "node:fs/promises";
import type { ImageExpected, ImageVerifyResult } from "../src/contracts.ts";
import { verifyGeneratedImage, type VerifyGeneratedImageInput } from "../src/image/verify.ts";

const USAGE =
  "Usage: bun scripts/verify-image.ts --png <path> [--sidecar <path>] --color <rrggbb> [--tolerance 32] [--width N] [--height N] [--model M] [--prompt TEXT] [--json]";

/** Parsed CLI options. */
export interface CliOptions {
  pngPath: string;
  sidecarPath?: string;
  color: [number, number, number];
  tolerance: number;
  json: boolean;
  width?: number;
  height?: number;
  model?: string;
  prompt?: string;
}

type ParsedDimension = { ok: true; value: number } | { ok: false; error: string };

function parseDimension(flag: string, raw: string): ParsedDimension {
  if (!/^\d+$/.test(raw)) {
    return { ok: false, error: `invalid ${flag} value: ${raw} (expected positive integer)` };
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { ok: false, error: `invalid ${flag} value: ${raw} (expected positive integer)` };
  }
  return { ok: true, value };
}

/** Result of strict argument parsing. */
export type ParsedCli = { ok: true; options: CliOptions } | { ok: false; error: string };

/** Strictly parse CLI arguments; rejects unknown flags, duplicates, and bad values. */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  const values = new Map<string, string>();
  const valueFlags: Record<string, true> = {
    "--png": true,
    "--sidecar": true,
    "--color": true,
    "--tolerance": true,
    "--width": true,
    "--height": true,
    "--model": true,
    "--prompt": true,
  };
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--json") {
      if (json) return { ok: false, error: "duplicate option: --json" };
      json = true;
      continue;
    }
    if (Object.hasOwn(valueFlags, arg)) {
      if (values.has(arg)) return { ok: false, error: `duplicate option: ${arg}` };
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { ok: false, error: `missing value for ${arg}` };
      }
      values.set(arg, value);
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `unknown option: ${arg}` };
    return { ok: false, error: `unexpected argument: ${arg}` };
  }

  const pngPath = values.get("--png");
  if (pngPath === undefined) return { ok: false, error: "--png <path> is required" };

  const colorArg = values.get("--color");
  if (colorArg === undefined) return { ok: false, error: "--color <rrggbb> is required" };
  const colorMatch = /^#?([0-9a-fA-F]{6})$/.exec(colorArg);
  if (colorMatch === null) {
    return { ok: false, error: `invalid --color value: ${colorArg} (expected rrggbb)` };
  }
  const hex = colorMatch[1]!;
  const color: [number, number, number] = [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];

  let tolerance = 32;
  const toleranceArg = values.get("--tolerance");
  if (toleranceArg !== undefined) {
    if (!/^\d+$/.test(toleranceArg)) {
      return { ok: false, error: `invalid --tolerance value: ${toleranceArg} (expected 0-255)` };
    }
    tolerance = Number(toleranceArg);
    if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) {
      return { ok: false, error: `invalid --tolerance value: ${toleranceArg} (expected 0-255)` };
    }
  }

  let width: number | undefined;
  const widthArg = values.get("--width");
  if (widthArg !== undefined) {
    const parsed = parseDimension("--width", widthArg);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    width = parsed.value;
  }

  let height: number | undefined;
  const heightArg = values.get("--height");
  if (heightArg !== undefined) {
    const parsed = parseDimension("--height", heightArg);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    height = parsed.value;
  }

  const options: CliOptions = { pngPath, color, tolerance, json };
  const sidecarPath = values.get("--sidecar");
  if (sidecarPath !== undefined) options.sidecarPath = sidecarPath;
  if (width !== undefined) options.width = width;
  if (height !== undefined) options.height = height;
  const model = values.get("--model");
  if (model !== undefined) options.model = model;
  const prompt = values.get("--prompt");
  if (prompt !== undefined) options.prompt = prompt;
  return { ok: true, options };
}

/** Render a human-readable verification summary. */
export function formatSummary(pngPath: string, result: ImageVerifyResult): string {
  const metrics = result.metrics;
  const lines: string[] = [];
  lines.push(`image: ${pngPath}`);
  lines.push(`ok: ${result.ok ? "yes" : "no"}`);
  if (metrics.sha256 !== undefined) lines.push(`sha256: ${metrics.sha256}`);
  if (metrics.bytes !== undefined) lines.push(`bytes: ${metrics.bytes}`);
  if (metrics.width !== undefined && metrics.height !== undefined) {
    lines.push(`dimensions: ${metrics.width}x${metrics.height}`);
  }
  if (metrics.center !== undefined) lines.push(`center: [${metrics.center.join(", ")}]`);
  if (metrics.maxChannelDelta !== undefined) lines.push(`maxChannelDelta: ${metrics.maxChannelDelta}`);
  if (metrics.inToleranceFraction !== undefined) {
    lines.push(`inToleranceFraction: ${metrics.inToleranceFraction}`);
  }
  if (metrics.mean !== undefined) {
    lines.push(`mean: [${metrics.mean.map((value) => value.toFixed(2)).join(", ")}]`);
  }
  for (const check of result.checks) {
    lines.push(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
  }
  return lines.join("\n");
}

/** Run the CLI and return its exit code. */
export async function runCli(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }

  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    console.error(`verify-image: ${parsed.error}`);
    console.error(USAGE);
    return 2;
  }
  const { options } = parsed;

  try {
    const info = await stat(options.pngPath);
    if (!info.isFile()) throw new Error("not a regular file");
  } catch (error) {
    console.error(
      `verify-image: PNG not found: ${options.pngPath} (${error instanceof Error ? error.message : String(error)})`,
    );
    return 2;
  }

  try {
    const expected: ImageExpected = { color: options.color, tolerance: options.tolerance };
    if (options.model !== undefined) expected.model = options.model;
    if (options.prompt !== undefined) expected.prompt = options.prompt;
    const input: VerifyGeneratedImageInput = { pngPath: options.pngPath, expected };
    if (options.sidecarPath !== undefined) input.sidecarPath = options.sidecarPath;
    if (options.width !== undefined) input.width = options.width;
    if (options.height !== undefined) input.height = options.height;
    const result = await verifyGeneratedImage(input);
    console.log(options.json ? JSON.stringify(result, null, 2) : formatSummary(options.pngPath, result));
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error(`verify-image: unexpected error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
