#!/usr/bin/env bun
/**
 * Verification gate for the theme/emit slice.
 *
 * Covers:
 *  1. colour core targets (hex6/rgb/tmux notation + aliases);
 *  2. deterministic roles/contrast invariants across the colour corpus;
 *  3. real PNG pixel sampling via themeFromImage (4x4 fallback when absent);
 *  4. fixture capability gating on tmux 3.4 / 3.7 / 3.8;
 *  5. live isolated tmux 3.4 / 3.7 / 3.8 emit + readback + quote regression;
 *  6. omegag lightbar TOML emission and validation;
 *  7. rendered config option-name safety per fixture version.
 *
 * Usage: bun scripts/verify-theme.ts [--json]
 * Exit codes: 0 = all checks pass, 1 = verification failed.
 */
import { deepStrictEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";
import {
  contrastRatio,
  emitThemeLines,
  encodePng,
  lightbarRgb,
  relativeLuminance,
  samplePngPixel,
  themeColorFromRgba8,
  themeColorFromText,
  themeFromColor,
  themeFromImage,
} from "../src/theme/index.ts";
import {
  deriveCapabilities,
  gateOptionLines,
  parseDictionary,
  parseShowOptionNames,
  probeTmux,
  readFixtureRaw,
  type FixtureTmuxVersion,
  type TmuxProbeRaw,
} from "../src/tmux/index.ts";
import type { TmuxCapabilities } from "../src/contracts.ts";
import { extraOptionLines } from "../src/assemble.ts";
import { renderConfig } from "../src/bootstrap/config.ts";
import { emitOmegaGConfig } from "../src/omegag/config.ts";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const OUT = resolve(REPO_ROOT, "out");
const REPORT_PATH = join(OUT, "verify-theme.json");
const APPLE_PNG = "/home/vgpnk/Projects/rosebutton-agent/eval/fixtures/apple.png";
const TMUX_34_BIN = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const TMUX_37_BIN = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const SYSTEM_TMUX = "/usr/bin/tmux";
const SHORT_SCRATCH_ROOT = (() => {
  // probeTmux appends `tmux-<pid>-<2 chars>` (~15 bytes) to the temp root, and tmux
  // sockets add `tmux-<uid>/<name>`; pick the first candidate that stays within both limits.
  const candidates = [process.env.BETTERMUX_THEME_VERIFY_TMPDIR, join(OUT, "t")];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || candidate.trim() === "") continue;
    const root = resolve(candidate);
    const probeBytes = Buffer.byteLength(join(root, "p-3.7"), "utf8") + 16;
    const socketBytes = Buffer.byteLength(
      join(root, "r-3.7-1234567", "tmux-1000", "b38"),
      "utf8",
    );
    if (probeBytes <= 90 && socketBytes <= 107) return root;
  }
  return null;
})();

const CORPUS = [
  "#1e90ff",
  "#663399",
  "#c70904",
  "#000000",
  "#ffffff",
  "#6c6c6c",
  "#6d6d6d",
  "#767676",
  "#d90000",
  "#123456",
  "#800000",
  "#00ff00",
  "#ff8800",
  "#101010",
  "#202020",
] as const;

const checks: Check[] = [];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  try {
    deepStrictEqual(actual, expected);
  } catch {
    throw new Error(
      `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function assertRangeError(fn: () => unknown, label: string): void {
  try {
    fn();
  } catch (error) {
    if (error instanceof RangeError) return;
    throw new Error(
      `${label}: expected RangeError, got ${error instanceof Error ? error.name : typeof error}`,
    );
  }
  throw new Error(`${label}: expected RangeError but nothing was thrown`);
}

async function runCheck(name: string, fn: () => string | Promise<string>): Promise<void> {
  try {
    const detail = await fn();
    checks.push({ name, ok: true, detail });
  } catch (error) {
    checks.push({ name, ok: false, detail: errorMessage(error) });
  }
}

async function colorCoreCheck(): Promise<string> {
  const blue = {
    hex6: "#1e90ff",
    rgb: [30, 144, 255],
    tmuxColour: "colour33",
    tmuxRgb: "fg=#1e90ff",
  };
  assertEqual(themeColorFromText("#1e90ff"), blue, 'themeColorFromText("#1e90ff")');
  assertEqual(
    themeColorFromRgba8(199, 9, 4),
    {
      hex6: "#c70904",
      rgb: [199, 9, 4],
      tmuxColour: "colour160",
      tmuxRgb: "fg=#c70904",
    },
    "themeColorFromRgba8(199,9,4)",
  );
  assertEqual(themeColorFromRgba8(30, 144, 255), blue, "themeColorFromRgba8(30,144,255)");
  const indexed = {
    hex6: "#5f5f87",
    rgb: [95, 95, 135],
    tmuxColour: "colour60",
    tmuxRgb: "fg=#5f5f87",
  };
  assertEqual(themeColorFromText("colour60"), indexed, 'themeColorFromText("colour60")');
  assertEqual(themeColorFromText("color60"), indexed, 'themeColorFromText("color60") alias');
  return "#1e90ff -> #1e90ff/colour33/fg=#1e90ff; rgba8(199,9,4) -> #c70904/colour160/fg=#c70904; rgba8(30,144,255) -> #1e90ff/colour33; colour60/color60 -> #5f5f87/colour60";
}

async function rolesCheck(): Promise<string> {
  for (const input of CORPUS) {
    const first = themeFromColor(input);
    const second = themeFromColor(input);
    assertEqual(second, first, `themeFromColor(${input}) determinism`);
    assertEqual(first.roles.accent, first.base, `${input}: accent must equal base`);
    const bgLuminance = relativeLuminance(first.roles.bg.rgb);
    assert(bgLuminance < 0.15, `${input}: bg luminance ${bgLuminance.toFixed(4)} >= 0.15`);

    const truncate2 = (ratio: number): string => (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2);
    const fgContrast = contrastRatio(first.roles.fg.rgb, first.roles.bg.rgb);
    assert(fgContrast >= 4.5, `${input}: fg contrast ${fgContrast.toFixed(3)} < 4.5`);
    const expectedFg = `${truncate2(fgContrast)}:1`;
    assert(
      first.contrast.fgOnBg === expectedFg,
      `${input}: fgOnBg ${JSON.stringify(first.contrast.fgOnBg)} != ${JSON.stringify(expectedFg)}`,
    );
    assert(
      /^\d+\.\d{2}:1$/.test(first.contrast.fgOnBg),
      `${input}: fgOnBg ${JSON.stringify(first.contrast.fgOnBg)} is not a 2-decimal label`,
    );
    const accentContrast = contrastRatio(first.roles.accent.rgb, first.roles.bg.rgb);
    assert(
      first.contrast.accentOnBg === `${truncate2(accentContrast)}:1`,
      `${input}: accentOnBg ${JSON.stringify(first.contrast.accentOnBg)} != ${JSON.stringify(`${truncate2(accentContrast)}:1`)}`,
    );

    const alertContrast = contrastRatio(first.roles.alert.rgb, first.roles.bg.rgb);
    assert(alertContrast >= 4.5, `${input}: alert contrast ${alertContrast.toFixed(3)} < 4.5`);

    assert(
      first.roles.muted.hex6 !== first.roles.bg.hex6,
      `${input}: muted collapsed onto bg (${first.roles.muted.hex6})`,
    );
    const mutedContrast = contrastRatio(first.roles.muted.rgb, first.roles.bg.rgb);
    assert(mutedContrast >= 2, `${input}: muted contrast ${mutedContrast.toFixed(3)} < 2`);
  }

  const pinned = themeFromColor("#1e90ff");
  assert(pinned.roles.bg.hex6 === "#092b4d", `pinned bg=${pinned.roles.bg.hex6}`);
  assert(pinned.roles.fg.hex6 === "#78bcff", `pinned fg=${pinned.roles.fg.hex6}`);
  assert(pinned.roles.muted.hex6 === "#1563af", `pinned muted=${pinned.roles.muted.hex6}`);
  assert(pinned.roles.alert.hex6 === "#ff6b6b", `pinned alert=${pinned.roles.alert.hex6}`);
  assertEqual(
    pinned.contrast,
    { fgOnBg: "7.12:1", accentOnBg: "4.43:1" },
    "pinned #1e90ff contrast",
  );
  return `${CORPUS.length}/${CORPUS.length} corpus inputs deterministic; accent=base; bg lum<0.15; fg>=4.5 with truncated 2dp+:1; alert>=4.5; muted!=bg and >=2:1; #1e90ff pinned bg=#092b4d fg=#78bcff muted=#1563af alert=#ff6b6b contrast=7.12:1/4.43:1`;
}

function solidRgba(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Buffer {
  const buffer = Buffer.alloc(width * height * 4);
  for (let offset = 0; offset < buffer.length; offset += 4) {
    buffer[offset] = rgba[0];
    buffer[offset + 1] = rgba[1];
    buffer[offset + 2] = rgba[2];
    buffer[offset + 3] = rgba[3];
  }
  return buffer;
}

function makeFallbackPng(): { path: string; dir: string } {
  const dir = join(OUT, "theme-verify-tmp", `image-fallback-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "fallback-4x4.png");
  writeFileSync(
    path,
    encodePng({ width: 4, height: 4, rgba: solidRgba(4, 4, [199, 9, 4, 255]) }),
  );
  return { path, dir };
}

function cleanupFallbackImage(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  try {
    rmdirSync(join(OUT, "theme-verify-tmp"));
  } catch {
    // parent still holds other temp dirs
  }
}

async function imageCheck(): Promise<string> {
  const real = existsSync(APPLE_PNG);
  let path = APPLE_PNG;
  let fallbackDir: string | null = null;
  if (!real) {
    const fallback = makeFallbackPng();
    path = fallback.path;
    fallbackDir = fallback.dir;
  }
  try {
    const x = real ? 512 : 2;
    const y = real ? 512 : 2;
    const sample = samplePngPixel(path, x, y);
    if (real) {
      assert(sample.width === 1024 && sample.height === 1024, `apple dims=${sample.width}x${sample.height}, expected 1024x1024`);
      assertEqual(sample.rgba, [199, 9, 4, 255], "apple centre rgba");
    } else {
      assert(sample.width === 4 && sample.height === 4, `fallback dims=${sample.width}x${sample.height}, expected 4x4`);
      assertEqual(sample.rgba, [199, 9, 4, 255], "fallback centre rgba");
    }

    const theme = themeFromImage(path);
    assert(theme.base.hex6 === "#c70904", `themeFromImage base=${theme.base.hex6}, expected #c70904`);
    const expected = themeFromColor("#c70904");
    assertEqual(theme.roles, expected.roles, "themeFromImage roles vs themeFromColor(#c70904)");
    assertEqual(theme.contrast, expected.contrast, "themeFromImage contrast vs themeFromColor(#c70904)");
    assert(theme.source === `image:${path}`, `source=${JSON.stringify(theme.source)} expected image:${path}`);

    const explicit = themeFromImage(path, { x, y });
    assert(
      explicit.source === `${path}@${x},${y}`,
      `explicit source=${JSON.stringify(explicit.source)} expected ${path}@${x},${y}`,
    );
    assertEqual(explicit.base, theme.base, "explicit sample base");
    assertEqual(explicit.roles, theme.roles, "explicit sample roles");

    const core = `base=#c70904 roles/contrast match themeFromColor("#c70904") source=image:<path> explicit=<path>@${x},${y}`;
    if (real) {
      return `real PNG apple.png dims=1024x1024 pixel(512,512)=199,9,4,255 ${core}`;
    }
    return `fallback: apple.png absent; generated 4x4 PNG dims=4x4 pixel(2,2)=199,9,4,255 ${core}`;
  } finally {
    if (fallbackDir !== null) cleanupFallbackImage(fallbackDir);
  }
}

async function imageCoordsCheck(): Promise<string> {
  const real = existsSync(APPLE_PNG);
  let path = APPLE_PNG;
  let fallbackDir: string | null = null;
  if (!real) {
    const fallback = makeFallbackPng();
    path = fallback.path;
    fallbackDir = fallback.dir;
  }
  try {
    const width = real ? 1024 : 4;
    const height = real ? 1024 : 4;
    const cases: { x?: number; y?: number }[] = [
      { x: width },
      { y: height },
      { x: -1 },
      { y: -1 },
      { x: 1.5 },
      { y: 2.5 },
      { x: width + 2, y: 0 },
    ];
    for (const opts of cases) {
      assertRangeError(
        () => themeFromImage(path, opts),
        `themeFromImage(${JSON.stringify(opts)})`,
      );
    }
    return `${cases.length} out-of-bounds/non-integer coordinate cases throw RangeError (${real ? "apple.png" : "fallback 4x4 PNG"})`;
  } finally {
    if (fallbackDir !== null) cleanupFallbackImage(fallbackDir);
  }
}

function fixtureOptionNameSet(raw: TmuxProbeRaw): Set<string> {
  return new Set([
    ...parseShowOptionNames(raw.optionsGlobal),
    ...parseShowOptionNames(raw.optionsWindow),
    ...parseShowOptionNames(raw.optionsServer),
  ]);
}

async function emitFixtureCheck(version: FixtureTmuxVersion): Promise<string> {
  const raw = readFixtureRaw(version);
  const dictionary = await parseDictionary(raw);
  const caps = deriveCapabilities(raw, dictionary);
  const theme = themeFromColor("#1e90ff");
  const result = emitThemeLines(theme, caps);
  const skippedNames = result.skipped.map((entry) => entry.name);

  if (version === "3.4") {
    assert(result.lines.length === 6, `emitted lines=${result.lines.length}, expected 6`);
    assert(
      !result.lines.some((line) => line.includes("prompt-")),
      `3.4 must not emit prompt-* lines: ${result.lines.join(" | ")}`,
    );
    assertEqual(
      skippedNames,
      ["prompt-cursor-style", "prompt-cursor-colour", "prompt-command-cursor-colour"],
      "3.4 skipped names",
    );
  } else if (version === "3.7") {
    assert(result.lines.length === 8, `emitted lines=${result.lines.length}, expected 8`);
    assert(result.lines.includes("set -g prompt-cursor-style block"), "3.7 missing prompt-cursor-style");
    assert(
      result.lines.includes('set -g prompt-cursor-colour "#78bcff"'),
      "3.7 missing prompt-cursor-colour",
    );
    assert(
      !result.lines.some((line) => line.includes("prompt-command-cursor-colour")),
      "3.7 must not emit prompt-command-cursor-colour",
    );
    assertEqual(skippedNames, ["prompt-command-cursor-colour"], "3.7 skipped names");
  } else {
    assert(result.lines.length === 9, `emitted lines=${result.lines.length}, expected 9`);
    assert(result.lines.includes("set -g prompt-cursor-style block"), "3.8 missing prompt-cursor-style");
    assert(
      result.lines.includes('set -g prompt-cursor-colour "#78bcff"'),
      "3.8 missing prompt-cursor-colour",
    );
    assert(
      result.lines.includes('set -g prompt-command-cursor-colour "#78bcff"'),
      "3.8 missing prompt-command-cursor-colour",
    );
    assertEqual(skippedNames, [], "3.8 skipped names");
  }

  const baseNames = [
    "status-style",
    "pane-border-style",
    "pane-active-border-style",
    "message-style",
    "cursor-colour",
    "cursor-style",
  ];
  const expectedNames =
    version === "3.4"
      ? baseNames
      : version === "3.7"
        ? [...baseNames, "prompt-cursor-style", "prompt-cursor-colour"]
        : [
            ...baseNames,
            "prompt-cursor-style",
            "prompt-cursor-colour",
            "prompt-command-cursor-colour",
          ];
  const emittedOptionNames = result.lines.map((line) => {
    const match = /^set -g ([A-Za-z0-9_-]+) /.exec(line);
    assert(match !== null, `tmux ${version}: unparseable emitted line: ${line}`);
    return match[1]!;
  });
  assertEqual(emittedOptionNames, expectedNames, `tmux ${version}: emitted option names`);
  for (const skippedName of skippedNames) {
    assert(
      !emittedOptionNames.includes(skippedName),
      `tmux ${version}: skipped option ${skippedName} was emitted`,
    );
  }

  const known = fixtureOptionNameSet(raw);
  for (const line of result.lines) {
    const match = /^set -g ([A-Za-z0-9_-]+) (.*)$/.exec(line);
    assert(match !== null, `tmux ${version}: unparseable emitted line: ${line}`);
    const name = match[1]!;
    assert(known.has(name), `tmux ${version}: option ${name} not present in fixture option lists`);
    if (line.includes("#")) {
      const value = match[2]!;
      assert(
        value.startsWith('"') && value.endsWith('"'),
        `tmux ${version}: # line not double-quoted: ${line}`,
      );
      const tokens = line.match(/#[0-9A-Za-z]+/g) ?? [];
      assert(tokens.length > 0, `tmux ${version}: line with # lacks colour tokens: ${line}`);
      for (const token of tokens) {
        assert(
          /^#[0-9a-f]{6}$/.test(token),
          `tmux ${version}: colour token ${JSON.stringify(token)} is not #rrggbb in ${line}`,
        );
      }
    }
  }

  for (const input of CORPUS) {
    const themed = emitThemeLines(themeFromColor(input), caps);
    const messageLine = themed.lines.find((line) => line.startsWith("set -g message-style "));
    assert(messageLine !== undefined, `tmux ${version}: missing message-style for ${input}`);
    const match = /^set -g message-style "bg=(#[0-9a-f]{6}),fg=(#[0-9a-f]{6})"$/.exec(
      messageLine,
    );
    assert(
      match !== null,
      `tmux ${version}: message-style shape invalid for ${input}: ${messageLine}`,
    );
    const bg = themeColorFromText(match[1]!).rgb;
    const fg = themeColorFromText(match[2]!).rgb;
    const ratio = contrastRatio(bg, fg);
    assert(
      ratio >= 4.5,
      `tmux ${version}: message-style contrast ${ratio.toFixed(3)} < 4.5 for ${input}`,
    );
  }

  return `tmux ${version}: lines=${result.lines.length} skipped=${skippedNames.length}[${skippedNames.join(",") || "none"}] fixture option names valid quoted #rrggbb tokens message-style contrast ${CORPUS.length}/${CORPUS.length} >=4.5`;
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
}

function runTmuxSync(
  binPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  input?: string,
): RunResult {
  const result = spawnSync(binPath, args, {
    encoding: "utf8",
    env,
    input,
    timeout: 5000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : String(result.stdout ?? ""),
    stderr: typeof result.stderr === "string" ? result.stderr : String(result.stderr ?? ""),
    error: result.error ? result.error.message : null,
  };
}

function tmuxVersionOutput(binPath: string): { ok: boolean; version: string; message: string } {
  const result = spawnSync(binPath, ["-V"], { encoding: "utf8", timeout: 5000 });
  if (result.error) return { ok: false, version: "", message: result.error.message };
  if (result.status !== 0) {
    const stderr = typeof result.stderr === "string" ? result.stderr.trim() : "";
    return { ok: false, version: "", message: `rc=${result.status} ${stderr}`.trim() };
  }
  const stdout = typeof result.stdout === "string" ? result.stdout.trim() : String(result.stdout ?? "").trim();
  return { ok: true, version: stdout, message: "" };
}

function parseEmittedLine(line: string): { name: string; value: string } | null {
  const match = /^set -g ([A-Za-z0-9_-]+)\s+(.*)$/.exec(line);
  if (match === null) return null;
  let value = match[2]!.trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1);
  }
  return { name: match[1]!, value };
}

async function probeWithDir(
  binPath: string,
  dir: string,
): Promise<{ raw: TmuxProbeRaw; cleaned: boolean }> {
  try {
    const result = await probeTmux(binPath, { tempDir: dir });
    return { raw: result.raw, cleaned: result.cleaned };
  } finally {
    try {
      rmdirSync(dir);
    } catch {
      // shared parent still holds another run's probe dir; probeTmux already removed ours
    }
    try {
      rmdirSync(dirname(dir));
    } catch {
      // parent not empty
    }
  }
}

async function liveCheck(version: FixtureTmuxVersion): Promise<string> {
  const fixedPath =
    version === "3.4" ? TMUX_34_BIN : version === "3.7" ? TMUX_37_BIN : SYSTEM_TMUX;
  const pathCandidates = (process.env.PATH ?? "")
    .split(":")
    .filter((entry) => entry !== "")
    .map((entry) => join(entry, "tmux"));
  const candidates =
    version === "3.8"
      ? [...new Set([SYSTEM_TMUX, ...pathCandidates])]
      : [fixedPath];
  const existing = candidates.filter((candidate) => existsSync(candidate));
  if (existing.length === 0) {
    return `skipped: ${fixedPath} absent`;
  }

  const versionRe = new RegExp(`^tmux\\s+${version.replace(".", "\\.")}(?:\\D|$)`);
  const seenVersions: string[] = [];
  let bin: string | null = null;
  let versionRaw = "";
  for (const candidate of existing) {
    const check = tmuxVersionOutput(candidate);
    if (!check.ok) {
      seenVersions.push(`${candidate}: ${check.message}`);
      continue;
    }
    seenVersions.push(`${candidate}: ${check.version}`);
    if (versionRe.test(check.version)) {
      bin = candidate;
      versionRaw = check.version;
      break;
    }
  }
  if (bin === null) {
    throw new Error(`expected tmux ${version}, found [${seenVersions.join("; ")}]`);
  }

  const failures: string[] = [];
  const note = (condition: unknown, message: string): void => {
    if (!condition) failures.push(message);
  };

  const runDirName = `run-${version}-${process.pid}`;
  const socketName = `b${version.replace(".", "")}`;
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  let tmpdir = join(OUT, "theme-verify-tmp", runDirName);
  let runTmpLabel = `out/theme-verify-tmp/${runDirName}`;
  if (Buffer.byteLength(join(tmpdir, `tmux-${uid}`, socketName), "utf8") > 107) {
    if (SHORT_SCRATCH_ROOT === null) {
      throw new Error(`isolated tmux socket path exceeds 107 bytes under ${tmpdir}`);
    }
    tmpdir = join(SHORT_SCRATCH_ROOT, `r-${version}-${process.pid}`);
    runTmpLabel = `fallback(${tmpdir})[socket-limit]`;
    if (Buffer.byteLength(join(tmpdir, `tmux-${uid}`, socketName), "utf8") > 107) {
      throw new Error(`fallback tmux socket path still exceeds 107 bytes under ${tmpdir}`);
    }
  }
  rmSync(tmpdir, { recursive: true, force: true });
  mkdirSync(tmpdir, { recursive: true });
  const socketPath = join(tmpdir, `tmux-${uid}`, socketName);
  const env: NodeJS.ProcessEnv = { ...process.env, TMUX_TMPDIR: tmpdir };
  delete env.TMUX;
  delete env.TMUX_PANE;
  const commonArgs = ["-L", socketName, "-f", "/dev/null"];
  const tmux = (args: string[], input?: string): RunResult =>
    runTmuxSync(bin!, [...commonArgs, ...args], env, input);

  const detailParts: string[] = [`bin=${bin}`, `-V=${versionRaw}`, `runTmp=${runTmpLabel}`];
  let actualSocketPath = socketPath;
  let cleanupAsserted = false;

  try {
    let probeResult: { raw: TmuxProbeRaw; cleaned: boolean };
    const mandatedProbeDir = join(OUT, "theme-verify-tmp", `probe-${version}`);
    try {
      probeResult = await probeWithDir(bin, mandatedProbeDir);
      detailParts.push(`probeTmp=out/theme-verify-tmp/probe-${version}`);
    } catch (error) {
      const message = errorMessage(error);
      if (
        /TMUX_TMPDIR path is \d+ bytes, exceeding the 90-byte limit/.test(message) &&
        SHORT_SCRATCH_ROOT !== null
      ) {
        const fallbackProbeDir = join(SHORT_SCRATCH_ROOT, `p-${version}`);
        probeResult = await probeWithDir(bin, fallbackProbeDir);
        detailParts.push(`probeTmp=fallback(${fallbackProbeDir})[90-byte-limit]`);
      } else {
        throw error;
      }
    }

    const dictionary = await parseDictionary(probeResult.raw);
    const caps: TmuxCapabilities = deriveCapabilities(probeResult.raw, dictionary);
    caps.tmux.bin = bin;
    note(probeResult.cleaned === true, `probeTmux cleaned=${probeResult.cleaned}`);
    const expectedPromptCursor = version !== "3.4";
    const expectedPromptCommandColour = version === "3.8";
    note(
      caps.facets.prompt_cursor_options?.supported === expectedPromptCursor,
      `prompt_cursor_options=${caps.facets.prompt_cursor_options?.supported}, expected ${expectedPromptCursor}`,
    );
    note(
      caps.facets.prompt_command_cursor_colour?.supported === expectedPromptCommandColour,
      `prompt_command_cursor_colour=${caps.facets.prompt_command_cursor_colour?.supported}, expected ${expectedPromptCommandColour}`,
    );
    const [expectedMajor, expectedMinor] = version.split(".").map(Number) as [number, number];
    note(
      caps.tmux.version.major === expectedMajor && caps.tmux.version.minor === expectedMinor,
      `probed version ${caps.tmux.version.raw} does not match ${version}`,
    );

    const theme = themeFromColor("#1e90ff");
    const themeResult = emitThemeLines(theme, caps);
    const optionResult = gateOptionLines(caps, {
      cursorStyle: "block",
      cursorColour: theme.roles.accent.hex6,
    });
    const extra = extraOptionLines(optionResult.lines, themeResult.lines);
    const lines = [...themeResult.lines, ...extra];
    const skippedNames = [
      ...new Set([
        ...themeResult.skipped.map((entry) => entry.name),
        ...optionResult.skipped.map((entry) => entry.name),
      ]),
    ];
    const emittedNames = new Set(
      lines
        .map((line) => parseEmittedLine(line)?.name)
        .filter((name): name is string => name !== undefined),
    );
    for (const name of skippedNames) {
      note(!emittedNames.has(name), `skipped option ${name} was emitted`);
    }
    detailParts.push(
      `caps[prompt_cursor_options=${caps.facets.prompt_cursor_options?.supported},prompt_command_cursor_colour=${caps.facets.prompt_command_cursor_colour?.supported}]`,
    );

    const start = tmux(["new-session", "-d", "-s", "s"]);
    note(
      start.status === 0 && start.error === null,
      `new-session rc=${start.status} error=${start.error ?? "none"} stderr=${start.stderr.trim()}`,
    );

    if (start.status === 0) {
      const socketInfo = tmux(["display-message", "-p", "#{socket_path}"]);
      if (socketInfo.status === 0 && socketInfo.stdout.trim() !== "") {
        actualSocketPath = socketInfo.stdout.trim();
      }
      note(
        resolve(actualSocketPath).startsWith(resolve(tmpdir) + "/"),
        `socket path ${actualSocketPath} is outside isolated TMUX_TMPDIR ${tmpdir}`,
      );

      let applied = 0;
      let readbacks = 0;
      for (const line of lines) {
        const result = tmux(["source-file", "-"], `${line}\n`);
        if (result.status === 0 && result.error === null) {
          applied += 1;
        } else {
          failures.push(
            `source failed rc=${result.status} error=${result.error ?? "none"} line=${line} stderr=${result.stderr.trim()}`,
          );
        }
        if (/invalid|error/i.test(result.stderr)) {
          failures.push(`source stderr for ${line}: ${result.stderr.trim()}`);
        }
        const parsed = parseEmittedLine(line);
        if (parsed === null) {
          failures.push(`unparseable emitted line: ${line}`);
          continue;
        }
        const read = tmux(["show-options", "-gv", parsed.name]);
        if (read.status !== 0 || read.error !== null) {
          failures.push(
            `show-options -gv ${parsed.name} rc=${read.status} error=${read.error ?? "none"} stderr=${read.stderr.trim()}`,
          );
          continue;
        }
        const value = read.stdout.trim();
        if (value === parsed.value) {
          readbacks += 1;
        } else {
          failures.push(
            `readback ${parsed.name}=${JSON.stringify(value)} expected ${JSON.stringify(parsed.value)}`,
          );
        }
      }
      detailParts.push(`lines=${lines.length}`);
      detailParts.push(`readback=${readbacks}/${lines.length}`);
      if (applied !== lines.length) {
        failures.push(`applied ${applied}/${lines.length} lines`);
      }

      let skippedAbsent = 0;
      for (const name of skippedNames) {
        const read = tmux(["show-options", "-gv", name]);
        if (read.status !== 0) {
          skippedAbsent += 1;
        } else {
          failures.push(`skipped option ${name} unexpectedly exists (rc=${read.status})`);
        }
      }
      detailParts.push(`skippedAbsent=${skippedAbsent}/${skippedNames.length}`);

      const sentinel = tmux(["source-file", "-"], 'set -g cursor-colour "#123456"\n');
      note(sentinel.status === 0, `quoted sentinel source rc=${sentinel.status} stderr=${sentinel.stderr.trim()}`);
      const sentinelRead = tmux(["show-options", "-gv", "cursor-colour"]);
      note(
        sentinelRead.status === 0 && sentinelRead.stdout.trim() === "#123456",
        `sentinel readback=${JSON.stringify(sentinelRead.stdout.trim())} expected "#123456"`,
      );
      const unquoted = tmux(["source-file", "-"], "set -g cursor-colour #78bcff\n");
      note(
        unquoted.status !== 0 && unquoted.status !== null,
        `unquoted #78bcff line should fail, got rc=${unquoted.status}`,
      );
      const unchanged = tmux(["show-options", "-gv", "cursor-colour"]);
      note(
        unchanged.status === 0 && unchanged.stdout.trim() === "#123456",
        `unquoted line changed cursor-colour to ${JSON.stringify(unchanged.stdout.trim())}`,
      );
      const quoted = tmux(["source-file", "-"], 'set -g cursor-colour "#78bcff"\n');
      note(quoted.status === 0, `quoted source rc=${quoted.status} stderr=${quoted.stderr.trim()}`);
      const quotedRead = tmux(["show-options", "-gv", "cursor-colour"]);
      note(
        quotedRead.status === 0 && quotedRead.stdout.trim() === "#78bcff",
        `quoted readback=${JSON.stringify(quotedRead.stdout.trim())} expected "#78bcff"`,
      );
      detailParts.push("quoteRegression=ok");
    }
  } catch (error) {
    failures.push(errorMessage(error));
  } finally {
    const kill = tmux(["kill-server"]);
    void kill;
    try {
      if (existsSync(actualSocketPath)) unlinkSync(actualSocketPath);
    } catch {
      // rmSync below removes the private socket directory regardless
    }
    let socketGone = false;
    let dirGone = false;
    try {
      rmSync(tmpdir, { recursive: true, force: true });
      socketGone = !existsSync(actualSocketPath) && !existsSync(socketPath);
      dirGone = !existsSync(tmpdir);
      cleanupAsserted = socketGone && dirGone;
    } catch (error) {
      failures.push(`cleanup error: ${errorMessage(error)}`);
    }
    if (!cleanupAsserted) {
      failures.push(`cleanup failed socketGone=${socketGone} dirGone=${dirGone}`);
    } else {
      detailParts.push("cleanup=ok(socket absent,tmpdir removed)");
    }
    try {
      rmdirSync(dirname(tmpdir));
    } catch {
      // parent still holds other temp dirs
    }
    try {
      rmdirSync(join(OUT, "t"));
    } catch {
      // parent still holds other temp dirs
    }
    try {
      rmdirSync(join(OUT, "theme-verify-tmp"));
    } catch {
      // parent still holds other temp dirs
    }
  }

  if (failures.length > 0) {
    throw new Error(failures.join("; "));
  }
  return detailParts.join(" ");
}

function parseToml(text: string): Record<string, unknown> {
  if ("Bun" in globalThis && typeof globalThis.Bun === "object" && globalThis.Bun !== null) {
    const bun = globalThis.Bun;
    if (
      "TOML" in bun &&
      typeof bun.TOML === "object" &&
      bun.TOML !== null &&
      "parse" in bun.TOML &&
      typeof bun.TOML.parse === "function"
    ) {
      return bun.TOML.parse(text) as Record<string, unknown>;
    }
  }
  const result = spawnSync(
    "python3",
    ["-c", "import sys, json, tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))"],
    { input: text, encoding: "utf8", timeout: 5000 },
  );
  if (result.status !== 0) {
    throw new Error(`python3 tomllib failed: ${String(result.stderr ?? "").trim()}`);
  }
  return JSON.parse(String(result.stdout)) as Record<string, unknown>;
}

function assertLightbarSection(toml: string, rgb: [number, number, number]): void {
  const lines = toml.split(/\r?\n/);
  const starts = lines
    .map((line, index) => ({ line, index }))
    .filter((entry) => /^\[lightbar\]$/.test(entry.line));
  assert(starts.length === 1, `expected exactly one [lightbar] table, got ${starts.length}`);
  const start = starts[0]!.index;
  const section: string[] = [];
  for (let index = start + 1; index < lines.length && !lines[index]!.startsWith("["); index += 1) {
    section.push(lines[index]!);
  }
  const body = section.join("\n");
  assert(new RegExp(`^r = ${rgb[0]}$`, "m").test(body), `[lightbar] r line missing for ${rgb.join(",")}`);
  assert(new RegExp(`^g = ${rgb[1]}$`, "m").test(body), `[lightbar] g line missing for ${rgb.join(",")}`);
  assert(new RegExp(`^b = ${rgb[2]}$`, "m").test(body), `[lightbar] b line missing for ${rgb.join(",")}`);
}

async function omegagCheck(): Promise<string> {
  const blue = themeFromColor("#1e90ff");
  const fromBlue = emitOmegaGConfig({ theme: blue });
  assertEqual(fromBlue.warnings, [], "omegag #1e90ff warnings");
  assertEqual(
    parseToml(fromBlue.toml).lightbar,
    { r: 30, g: 144, b: 255 },
    "omegag #1e90ff lightbar",
  );
  assertLightbarSection(fromBlue.toml, [30, 144, 255]);

  const red = themeFromColor("#c70904");
  const fromRed = emitOmegaGConfig({ theme: red });
  assertEqual(fromRed.warnings, [], "omegag #c70904 warnings");
  assertEqual(
    parseToml(fromRed.toml).lightbar,
    { r: 199, g: 9, b: 4 },
    "omegag #c70904 lightbar",
  );
  assertLightbarSection(fromRed.toml, [199, 9, 4]);

  const override = emitOmegaGConfig({ theme: blue, lightbar: [1, 2, 3] });
  assertEqual(override.warnings, [], "omegag explicit lightbar warnings");
  assertEqual(
    parseToml(override.toml).lightbar,
    { r: 1, g: 2, b: 3 },
    "omegag explicit lightbar override",
  );
  assertLightbarSection(override.toml, [1, 2, 3]);

  const invalid = emitOmegaGConfig({ theme: blue, lightbar: [300, 0, 0] });
  assertEqual(
    invalid.warnings,
    ["invalid lightbar rgb; ignoring"],
    "omegag invalid lightbar warnings",
  );
  assertEqual(
    parseToml(invalid.toml).lightbar,
    { r: 30, g: 144, b: 255 },
    "omegag invalid lightbar fallback",
  );
  assertLightbarSection(invalid.toml, [30, 144, 255]);

  const copy = lightbarRgb(blue);
  assertEqual(copy, [30, 144, 255], "lightbarRgb value");
  copy[0] = 0;
  copy[1] = 0;
  copy[2] = 0;
  assertEqual(blue.base.rgb, [30, 144, 255], "lightbarRgb copy isolation (base unchanged)");
  assertEqual(blue.roles.accent.rgb, [30, 144, 255], "lightbarRgb copy isolation (accent unchanged)");

  return `strict TOML parse + anchored [lightbar] lines: #1e90ff -> r=30,g=144,b=255; #c70904 -> r=199,g=9,b=4; explicit [1,2,3] override; invalid [300,0,0] warns "invalid lightbar rgb; ignoring" and falls back to theme; lightbarRgb returns isolated copy`;
}

async function optionNamesCheck(): Promise<string> {
  const parts: string[] = [];
  for (const version of ["3.4", "3.7", "3.8"] as const) {
    const raw = readFixtureRaw(version);
    const dictionary = await parseDictionary(raw);
    const caps = deriveCapabilities(raw, dictionary);
    const theme = themeFromColor("#1e90ff");
    const themeResult = emitThemeLines(theme, caps);
    const optionResult = gateOptionLines(caps, {
      cursorStyle: "block",
      cursorColour: theme.roles.accent.hex6,
    });
    const extra = extraOptionLines(optionResult.lines, themeResult.lines);
    const config = renderConfig({
      capabilities: caps,
      dictionary,
      themeLines: themeResult.lines,
      optionLines: extra,
    });
    const known = fixtureOptionNameSet(raw);
    const names = [...config.conf.matchAll(/^set -g ([A-Za-z0-9_-]+)/gm)].map(
      (match) => match[1]!,
    );
    const invalid = names.filter((name) => !known.has(name));
    assert(
      invalid.length === 0,
      `tmux ${version}: option names missing from fixture: ${invalid.join(",")}`,
    );
    const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
    assert(
      duplicates.length === 0,
      `tmux ${version}: duplicate set -g names: ${[...new Set(duplicates)].join(",")}`,
    );
    const themedStyleLines = config.conf
      .split("\n")
      .filter((line) => /^set -g /.test(line))
      .filter((line) => /theme[a-z]+/i.test(line));
    assert(
      themedStyleLines.length === 0,
      `tmux ${version}: theme token in style lines: ${themedStyleLines.join(" | ")}`,
    );
    parts.push(`${version}: rows=${config.lines.length} options=${names.length}`);
  }
  return parts.join("; ");
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");

  await runCheck("color-core", colorCoreCheck);
  await runCheck("roles", rolesCheck);
  await runCheck("theme-from-image", imageCheck);
  await runCheck("theme-from-image-coords", imageCoordsCheck);
  for (const version of ["3.4", "3.7", "3.8"] as const) {
    await runCheck(`emit-fixture-${version}`, () => emitFixtureCheck(version));
  }
  for (const version of ["3.4", "3.7", "3.8"] as const) {
    await runCheck(`live-${version}`, () => liveCheck(version));
  }
  await runCheck("omegag-lightbar", omegagCheck);
  await runCheck("option-names", optionNamesCheck);

  const failedChecks = checks.filter((check) => !check.ok);
  const report = {
    schema: "bettermux-verify-theme-v1",
    ok: failedChecks.length === 0,
    total: checks.length,
    failed: failedChecks.length,
    checks,
  };

  try {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch (error) {
    console.error(`verify-theme: failed to write ${REPORT_PATH}: ${errorMessage(error)}`);
    return 1;
  }

  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const check of checks) {
      console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
    }
    console.log(
      `\n${checks.length - failedChecks.length}/${checks.length} checks passed${failedChecks.length > 0 ? ` — ${failedChecks.length} FAILED` : ""}`,
    );
  }
  return report.ok ? 0 : 1;
}

const code = await main();
process.exitCode = code;
