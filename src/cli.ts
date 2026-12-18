/**
 * Parent-owned CLI for the bettermux deliverable. Wires the eight slices
 * together; slices stay independent and are composed here.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { ImageExpected, SpatialActionTarget, SpatialSnapshot, TmuxCapabilities } from "./contracts.ts";
import { extraOptionLines } from "./assemble.ts";
import {
  deriveCapabilities,
  gateOptionLines,
  parseDictionary,
  probeTmux,
  readFixtureRaw,
  type FixtureTmuxVersion,
} from "./tmux/index.ts";
import { emitThemeLines, lightbarRgb, themeFromColor, themeFromImage } from "./theme/index.ts";
import { applyConfigToServer, renderConfig } from "./bootstrap/index.ts";
import { snapshotFromFixture } from "./spatial/index.ts";
import { actionsForSnapshot, formatTmuxArgv } from "./spatial/actions.ts";
import { emitOmegaGConfig, validateOmegaGAction } from "./omegag/index.ts";
import { verifyGeneratedImage, type VerifyGeneratedImageInput } from "./image/index.ts";
import { runBridgeProbe } from "./bridge/index.ts";
import {
  evaluateAutoresearchEvidence,
  gitCommitsInRange,
  initialCommitOf,
  gitWorktreeStatus,
  parseAutoresearchSummary,
  runAutoresearchLoop,
} from "./autoresearch/index.ts";

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const DEFAULT_IO: CliIO = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
};

interface ParsedFlags {
  flags: Record<string, string>;
  booleans: Set<string>;
  positionals: string[];
}

function parseArgs(argv: readonly string[], valueFlags: readonly string[], booleanFlags: readonly string[]): ParsedFlags {
  const flags: Record<string, string> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    if (booleanFlags.includes(name)) {
      if (eq >= 0) throw new UsageError(`--${name} takes no value`);
      booleans.add(name);
      continue;
    }
    if (!valueFlags.includes(name)) throw new UsageError(`unknown option --${name}`);
    if (eq >= 0) {
      flags[name] = token.slice(eq + 1);
    } else {
      const value = argv[index + 1];
      if (value === undefined || value === "") throw new UsageError(`--${name} requires a value`);
      flags[name] = value;
      index += 1;
    }
  }
  return { flags, booleans, positionals };
}

class UsageError extends Error {}

function parseColorTriple(text: string): [number, number, number] {
  const hex = text.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new UsageError(`--color must be rrggbb, got ${JSON.stringify(text)}`);
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function parsePositiveIntegerFlag(flag: string, text: string): number {
  if (!/^\d+$/.test(text)) {
    throw new UsageError(`${flag} must be a positive integer, got ${JSON.stringify(text)}`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new UsageError(`${flag} must be a positive integer, got ${JSON.stringify(text)}`);
  }
  return value;
}

function parseToleranceFlag(text: string): number {
  if (!/^\d+$/.test(text)) {
    throw new UsageError(`--tolerance must be an integer 0-255, got ${JSON.stringify(text)}`);
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new UsageError(`--tolerance must be an integer 0-255, got ${JSON.stringify(text)}`);
  }
  return value;
}

async function loadCapabilitiesFromFlags(flags: Record<string, string>): Promise<{ caps: TmuxCapabilities; cleaned?: boolean }> {
  const fixture = flags.fixture as FixtureTmuxVersion | undefined;
  const tmuxBin = flags["tmux-bin"];
  if (fixture !== undefined && tmuxBin !== undefined) throw new UsageError("use either --fixture or --tmux-bin, not both");
  if (fixture !== undefined) {
    const raw = readFixtureRaw(fixture);
    const dictionary = await parseDictionary(raw);
    return { caps: deriveCapabilities(raw, dictionary) };
  }
  if (tmuxBin !== undefined) {
    const tempDir = flags["temp-dir"];
    const result = await probeTmux(tmuxBin, tempDir === undefined ? {} : { tempDir });
    const dictionary = await parseDictionary(result.raw);
    const caps = deriveCapabilities(result.raw, dictionary);
    caps.tmux.bin = tmuxBin;
    return { caps, cleaned: result.cleaned };
  }
  throw new UsageError("one of --fixture <3.4|3.7|3.8> or --tmux-bin <path> is required");
}

async function resolveTheme(flags: Record<string, string>, positionals: string[]) {
  const image = flags.image;
  const colorText = flags.color ?? positionals[0];
  if (image !== undefined) {
    const x = flags.x !== undefined ? Number(flags.x) : undefined;
    const y = flags.y !== undefined ? Number(flags.y) : undefined;
    return themeFromImage(image, { x, y });
  }
  if (colorText === undefined) throw new UsageError("provide a colour (or --color/--image)");
  return themeFromColor(colorText);
}

async function commandProbe(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, ["fixture", "tmux-bin", "temp-dir"], ["json"]);
  const { caps, cleaned } = await loadCapabilitiesFromFlags(parsed.flags);
  const payload = cleaned === undefined ? caps : { ...caps, cleaned };
  if (parsed.booleans.has("json")) {
    io.stdout(JSON.stringify(payload, null, 2));
  } else {
    const v = caps.tmux.version.raw.trim();
    const label = /^tmux\b/i.test(v) ? v : `tmux ${v}`;
    io.stdout(`${label}: ${caps.dictionary.bindings.length} bindings, ${caps.dictionary.bindingErrors} errors`);
    for (const [name, facet] of Object.entries(caps.facets)) {
      io.stdout(`  ${facet.supported ? "yes" : "no "} ${name}: ${facet.evidence[0] ?? ""}`);
    }
  }
  return 0;
}

async function commandTheme(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, ["image", "color", "x", "y", "fixture", "tmux-bin"], ["json", "emit"]);
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  let emitted: ReturnType<typeof emitThemeLines> | undefined;
  if (parsed.booleans.has("emit")) {
    const { caps } = await loadCapabilitiesFromFlags(parsed.flags);
    emitted = emitThemeLines(theme, caps);
  }
  if (parsed.booleans.has("json")) {
    io.stdout(JSON.stringify(emitted === undefined ? { ok: true, theme } : { ok: true, theme, emitted }, null, 2));
  } else {
    io.stdout(`base ${theme.base.hex6} tmux=${theme.base.tmuxColour} fg=${theme.roles.fg.hex6} bg=${theme.roles.bg.hex6}`);
    io.stdout(`contrast fgOnBg=${theme.contrast.fgOnBg} accentOnBg=${theme.contrast.accentOnBg}`);
    if (emitted !== undefined) io.stdout(emitted.lines.join("\n"));
  }
  return 0;
}

async function commandBootstrap(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["fixture", "tmux-bin", "temp-dir", "color", "image", "x", "y", "out", "tmpdir", "socket", "entry-key", "table-name"],
    ["json", "apply"],
  );
  // The default cwd-relative `out/probe-tmp` can push the temporary TMUX_TMPDIR
  // past tmux's ~107-byte Unix socket limit in deep worktrees. When applying to
  // an explicit --tmpdir, reuse it as the probe root unless --temp-dir is given.
  if (parsed.flags["temp-dir"] === undefined && parsed.flags.tmpdir !== undefined) {
    parsed.flags["temp-dir"] = parsed.flags.tmpdir;
  }
  const { caps, cleaned } = await loadCapabilitiesFromFlags(parsed.flags);
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  const optionResult = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
  const themeResult = emitThemeLines(theme, caps);
  const emitterSkipped = new Map<string, { name: string; reason: string }>();
  for (const entry of [...themeResult.skipped, ...optionResult.skipped]) {
    if (!emitterSkipped.has(entry.name)) emitterSkipped.set(entry.name, entry);
  }
  const config = renderConfig({
    capabilities: caps,
    dictionary: caps.dictionary,
    themeLines: themeResult.lines,
    optionLines: extraOptionLines(optionResult.lines, themeResult.lines),
    skipped: [...emitterSkipped.values()],
    entryKey: parsed.flags["entry-key"],
    tableName: parsed.flags["table-name"],
  });
  const skippedByName = new Map<string, { name: string; reason: string }>();
  for (const entry of [...themeResult.skipped, ...optionResult.skipped, ...config.skipped]) {
    if (!skippedByName.has(entry.name)) skippedByName.set(entry.name, entry);
  }
  const skipped = [...skippedByName.values()];
  const outPath = parsed.flags.out;
  if (outPath !== undefined) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, config.conf, "utf8");
  }
  let install: Awaited<ReturnType<typeof applyConfigToServer>> | undefined;
  if (parsed.booleans.has("apply")) {
    const bin = parsed.flags["tmux-bin"] ?? "tmux";
    const tmpdir = parsed.flags.tmpdir;
    if (tmpdir === undefined) throw new UsageError("--apply requires --tmpdir");
    const socket = parsed.flags.socket ?? `bettermux-${process.pid}`;
    install = await applyConfigToServer({ bin, socket, tmpdir, conf: config.conf });
  }
  const payload = {
    ok: install === undefined ? true : install.ok,
    outPath: outPath ?? null,
    conf: config.conf,
    lines: config.lines,
    conflicts: config.conflicts,
    skipped,
    install: install ?? null,
    cleaned: cleaned ?? null,
  };
  if (parsed.booleans.has("json")) io.stdout(JSON.stringify(payload, null, 2));
  else io.stdout(`${payload.ok ? "OK" : "FAIL"} bettermux config (${config.lines.length} lines)${outPath ? ` -> ${outPath}` : ""}`);
  return payload.ok ? 0 : 1;
}

async function commandSpatial(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["fixture", "hex", "window-ms", "calibration", "session", "window", "previous-tilt", "copy-mode", "in-copy-mode"],
    ["json"],
  );
  const fixture = parsed.flags.fixture ?? parsed.flags.hex ?? parsed.positionals[0];
  if (fixture === undefined) throw new UsageError("--fixture <hex-file> is required");
  const windowMs = parsed.flags["window-ms"] !== undefined ? Number(parsed.flags["window-ms"]) : undefined;
  const snapshot: SpatialSnapshot = await snapshotFromFixture(fixture, {
    windowMs,
    calibrationPath: parsed.flags.calibration,
  });
  const target: SpatialActionTarget = {
    session: parsed.flags.session ?? "main",
    window: parsed.flags.window ?? `${parsed.flags.session ?? "main"}:0`,
  };
  const plan = actionsForSnapshot(snapshot, target, {
    previousTiltClass: parsed.flags["previous-tilt"] ?? null,
    inCopyMode: parsed.booleans.has("copy-mode") || parsed.booleans.has("in-copy-mode"),
  });
  const payload = { ok: true, target, snapshot, actions: plan.actions, held: plan.held };
  if (parsed.booleans.has("json")) io.stdout(JSON.stringify(payload, null, 2));
  else {
    io.stdout(`${snapshot.transport} ${snapshot.reports} reports ${snapshot.rate_hz.toFixed(1)} Hz`);
    io.stdout(`pose pitch=${snapshot.pose.pitch_deg.toFixed(2)} roll=${snapshot.pose.roll_deg.toFixed(2)} tilt=${snapshot.pose.tilt}`);
    io.stdout(`nav=${snapshot.nav} touches=${snapshot.touches.length} buttons=${snapshot.buttons.join(",") || "none"}`);
    for (const action of plan.actions) io.stdout(`  ${formatTmuxArgv(action)}  # ${action.reason}`);
  }
  return 0;
}

async function commandOmegaG(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["color", "image", "x", "y", "session", "window", "prefix", "out", "profiles"],
    ["json"],
  );
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  const profiles = parsed.flags.profiles !== undefined ? Number(parsed.flags.profiles) : undefined;
  const result = emitOmegaGConfig({
    session: parsed.flags.session,
    window: parsed.flags.window,
    prefix: parsed.flags.prefix,
    theme,
    lightbar: lightbarRgb(theme),
    profiles,
  });
  const outPath = parsed.flags.out;
  if (outPath !== undefined) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, result.toml, "utf8");
  }
  const payload = { ok: true, outPath: outPath ?? null, toml: result.toml, warnings: result.warnings };
  if (parsed.booleans.has("json")) io.stdout(JSON.stringify(payload, null, 2));
  else {
    if (outPath !== undefined) io.stdout(`wrote ${outPath}`);
    io.stdout(result.toml);
    for (const warning of result.warnings) io.stderr(`warning: ${warning}`);
  }
  return 0;
}

async function commandBridge(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, ["tmux-bin", "tmpdir", "socket", "out", "node-bin"], ["json"]);
  const result = await runBridgeProbe({
    tmuxBin: parsed.flags["tmux-bin"],
    tmpdir: parsed.flags.tmpdir,
    socket: parsed.flags.socket,
    nodeBin: parsed.flags["node-bin"],
  });
  const outPath = parsed.flags.out;
  if (outPath !== undefined) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }
  if (parsed.booleans.has("json")) {
    io.stdout(JSON.stringify(result, null, 2));
  } else {
    for (const check of result.checks) io.stdout(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
    io.stdout(
      `bridge ${result.bridge_version} prefix=${result.prefix} listKeysLines=${result.listKeysLines} bettermux=${result.bettermux_bindings} errors=${result.errors.length} usedProbe=${result.usedProbe}`,
    );
    io.stdout(result.ok ? "bridge live dictionary OK" : "bridge live dictionary FAILED");
  }
  return result.ok ? 0 : 1;
}

async function commandVerifyImage(argv: string[], io: CliIO): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    io.stdout(USAGE);
    return 0;
  }
  const parsed = parseArgs(argv, ["png", "sidecar", "color", "tolerance", "width", "height", "model", "prompt"], ["json"]);
  if (parsed.positionals.length > 0) {
    throw new UsageError(`unexpected argument: ${parsed.positionals[0]}`);
  }
  const pngPath = parsed.flags.png;
  if (pngPath === undefined) throw new UsageError("--png <path> is required");
  const color = parseColorTriple(parsed.flags.color ?? "ff0000");
  const expected: ImageExpected = { color };
  if (parsed.flags.tolerance !== undefined) expected.tolerance = parseToleranceFlag(parsed.flags.tolerance);
  if (parsed.flags.model !== undefined) expected.model = parsed.flags.model;
  if (parsed.flags.prompt !== undefined) expected.prompt = parsed.flags.prompt;
  const input: VerifyGeneratedImageInput = { pngPath, expected };
  if (parsed.flags.sidecar !== undefined) input.sidecarPath = parsed.flags.sidecar;
  if (parsed.flags.width !== undefined) input.width = parsePositiveIntegerFlag("--width", parsed.flags.width);
  if (parsed.flags.height !== undefined) input.height = parsePositiveIntegerFlag("--height", parsed.flags.height);

  try {
    const info = await stat(pngPath);
    if (!info.isFile()) throw new Error("not a regular file");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    io.stderr(`bettermux: PNG not found: ${pngPath} (${reason})`);
    return 2;
  }

  const result = await verifyGeneratedImage(input);
  if (parsed.booleans.has("json")) io.stdout(JSON.stringify(result, null, 2));
  else {
    for (const check of result.checks) io.stdout(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
    io.stdout(result.ok ? "image verify OK" : "image verify FAILED");
  }
  return result.ok ? 0 : 1;
}

async function commandVerifyAutoresearch(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["summary", "commits-from", "from", "direction", "kind", "dir", "iterations", "max-seconds", "model", "out", "rosebutton-agent"],
    ["json", "require-commits"],
  );
  let explicitDirection: "lower" | "higher" | undefined;
  if (parsed.flags.direction !== undefined) {
    if (parsed.flags.direction !== "lower" && parsed.flags.direction !== "higher") {
      throw new UsageError("--direction must be lower or higher");
    }
    explicitDirection = parsed.flags.direction;
  }
  const summaryPath = parsed.flags.summary;
  if (summaryPath !== undefined) {
    const summary = parseAutoresearchSummary(readFileSync(summaryPath, "utf8"));
    const direction =
      explicitDirection ?? (summary.direction === "higher" ? "higher" : "lower");
    const commitsFrom = parsed.flags["commits-from"];
    const repoInitial = commitsFrom !== undefined ? initialCommitOf(commitsFrom) : undefined;
    const commits = commitsFrom !== undefined
      ? await gitCommitsInRange(commitsFrom, parsed.flags.from ?? repoInitial!)
      : undefined;
    const worktreeDirty = commitsFrom !== undefined ? await gitWorktreeStatus(commitsFrom) : undefined;
    const verdict = evaluateAutoresearchEvidence({
      summary,
      commits,
      worktreeDirty,
      initialCommit: repoInitial,
      direction,
      requireCommits: parsed.booleans.has("require-commits") || commits !== undefined,
    });
    const payload = { ok: verdict.ok, verdict, summary };
    if (parsed.booleans.has("json")) io.stdout(JSON.stringify(payload, null, 2));
    else {
      for (const check of verdict.checks) io.stdout(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
      io.stdout(verdict.ok ? "autoresearch evidence OK" : "autoresearch evidence FAILED");
    }
    return verdict.ok ? 0 : 1;
  }
  const kind = parsed.flags.kind;
  const dir = parsed.flags.dir;
  if (kind !== "colour" && kind !== "decode") throw new UsageError("provide --summary <path> or --kind colour|decode --dir <dir>");
  if (dir === undefined) throw new UsageError("live mode requires --dir <absent or empty dir>");
  const run = await runAutoresearchLoop({
    kind,
    repoDir: dir,
    outDir: parsed.flags.out,
    iterations: parsed.flags.iterations !== undefined ? Number(parsed.flags.iterations) : undefined,
    maxSeconds: parsed.flags["max-seconds"] !== undefined ? Number(parsed.flags["max-seconds"]) : undefined,
    model: parsed.flags.model,
    rosebuttonAgentDir: parsed.flags["rosebutton-agent"],
  });
  const payload = {
    ok: run.ok,
    exitCode: run.exitCode,
    summaryPath: run.summaryPath ?? null,
    summary: run.summary ?? null,
    verdict: run.verdict ?? null,
    stdout: run.stdout,
    stderr: run.stderr,
  };
  if (parsed.booleans.has("json")) io.stdout(JSON.stringify(payload, null, 2));
  else io.stdout(run.ok ? "autoresearch loop OK" : `autoresearch loop FAILED (exit ${run.exitCode})`);
  return run.ok ? 0 : 1;
}

const USAGE = `Usage: bettermux <command> [options]

Commands:
  probe    --fixture <3.4|3.7|3.8> | --tmux-bin <path> [--temp-dir DIR] [--json]
  bridge   [--tmux-bin <path>] [--tmpdir DIR] [--socket NAME] [--out FILE] [--node-bin PATH] [--json]
  theme    <colour> | --image PNG [--emit --fixture 3.7] [--json]
  bootstrap --fixture <ver> | --tmux-bin <path> [--temp-dir DIR] [--color C | --image PNG]
            [--out FILE] [--apply --tmpdir DIR --socket NAME] [--entry-key K] [--table-name T] [--json]
  spatial  --fixture <hex-file> [--session S] [--window W] [--window-ms N] [--copy-mode] [--json]
  omegag   <colour> | --image PNG [--prefix C-Space] [--out FILE] [--json]
  verify-image --png FILE [--sidecar FILE] --color rrggbb [--tolerance 32] [--width N] [--height N] [--model M] [--prompt TEXT] [--json]
  verify-autoresearch --summary FILE [--commits-from DIR] [--direction lower|higher] [--require-commits] [--json] |
            --kind colour|decode --dir DIR --iterations N --max-seconds N --model @m_flash [--json]`;

export async function runCli(argv: string[], io: CliIO = DEFAULT_IO): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h") {
    io.stdout(USAGE);
    return 0;
  }
  try {
    switch (command) {
      case "probe":
        return await commandProbe(rest, io);
      case "bridge":
        return await commandBridge(rest, io);
      case "theme":
        return await commandTheme(rest, io);
      case "bootstrap":
        return await commandBootstrap(rest, io);
      case "spatial":
        return await commandSpatial(rest, io);
      case "omegag":
        return await commandOmegaG(rest, io);
      case "verify-image":
        return await commandVerifyImage(rest, io);
      case "verify-autoresearch":
        return await commandVerifyAutoresearch(rest, io);
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof UsageError) {
      io.stderr(`bettermux: ${message}\n${USAGE}`);
      return 2;
    }
    io.stderr(`bettermux: ${message}`);
    return 1;
  }
}
