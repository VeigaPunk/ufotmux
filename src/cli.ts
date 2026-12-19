/**
 * Parent-owned CLI for the bettermux deliverable. Wires the eight slices
 * together; slices stay independent and are composed here.
 */
import { accessSync, constants, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import packageMetadata from "../package.json" with { type: "json" };
import type * as AutoresearchRunModule from "./autoresearch/run.ts";
import type * as BridgeModule from "./bridge/index.ts";
import type * as SpatialActionsModule from "./spatial/actions.ts";
import type * as SpatialModule from "./spatial/index.ts";
import type {
  InstallResult,
  SpatialActionTarget,
  SpatialSnapshot,
  ThemeEmitResult,
  ThemeModel,
  TmuxCapabilities,
} from "./contracts.ts";
import { extraOptionLines } from "./assemble.ts";
import {
  deriveCapabilities,
  gateOptionLines,
  parseDictionary,
  probeTmux,
  readFixtureRaw,
  type FixtureTmuxVersion,
} from "./tmux/index.ts";
import { applyConfigToServer, renderConfig } from "./bootstrap/index.ts";
import { emitOmegaGConfig } from "./omegag/index.ts";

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

interface ParseArgsOptions {
  /** Maximum number of positional arguments accepted (default 0). */
  maxPositionals?: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Load host-only modules selected at runtime. Literal static imports would make
 * their unavailable private siblings break `--help` and would pull them into public builds.
 */
async function importExtended<T>(specifier: string, capability: string): Promise<T> {
  try {
    return (await import(specifier)) as T;
  } catch (error) {
    throw new Error(
      `${capability} is an extended host-only capability and is not included in the public standalone bundle; use a full source checkout with its explicitly configured siblings (${errorMessage(error)})`,
    );
  }
}

class UsageError extends Error {}

class HelpRequested extends Error {}

function parseArgs(
  argv: readonly string[],
  valueFlags: readonly string[],
  booleanFlags: readonly string[],
  options: ParseArgsOptions = {},
): ParsedFlags {
  const flags: Record<string, string> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const name = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (booleanFlags.includes(name)) {
        if (eq >= 0) throw new UsageError(`--${name} takes no value`);
        if (booleans.has(name)) throw new UsageError(`duplicate option --${name}`);
        booleans.add(name);
        continue;
      }
      if (!valueFlags.includes(name)) throw new UsageError(`unknown option --${name}`);
      if (Object.hasOwn(flags, name)) throw new UsageError(`duplicate option --${name}`);
      if (eq >= 0) {
        const value = token.slice(eq + 1);
        if (value === "") throw new UsageError(`--${name} requires a value`);
        flags[name] = value;
      } else {
        const value = argv[index + 1];
        if (value === undefined || value === "" || value.startsWith("--")) {
          throw new UsageError(`--${name} requires a value`);
        }
        flags[name] = value;
        index += 1;
      }
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    positionals.push(token);
  }
  const maxPositionals = options.maxPositionals ?? 0;
  if (positionals.length > maxPositionals) {
    const extra = positionals[maxPositionals]!;
    throw new UsageError(
      maxPositionals === 0
        ? `unexpected argument ${JSON.stringify(extra)}`
        : `unexpected extra argument ${JSON.stringify(extra)} (at most ${maxPositionals} positional argument)`,
    );
  }
  if (help) throw new HelpRequested();
  return { flags, booleans, positionals };
}

function parseColorTriple(text: string): [number, number, number] {
  const hex = text.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) throw new UsageError(`--color must be rrggbb, got ${JSON.stringify(text)}`);
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function integerFlag(flag: string, raw: string, min: number, max?: number): number {
  const expected =
    max !== undefined
      ? `an integer ${min}..${max}`
      : min === 0
        ? "a non-negative integer"
        : min === 1
          ? "a positive integer"
          : `an integer >= ${min}`;
  if (!/^\d+$/.test(raw)) throw new UsageError(`${flag} must be ${expected}, got ${JSON.stringify(raw)}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || (max !== undefined && value > max)) {
    throw new UsageError(`${flag} must be ${expected}, got ${JSON.stringify(raw)}`);
  }
  return value;
}

function optionalIntegerFlag(
  flags: Record<string, string>,
  name: string,
  min: number,
  max?: number,
): number | undefined {
  const raw = flags[name];
  return raw === undefined ? undefined : integerFlag(`--${name}`, raw, min, max);
}

function assertReadableFile(label: string, path: string): void {
  let info;
  try {
    info = statSync(path);
  } catch (error) {
    throw new UsageError(`${label} ${JSON.stringify(path)} is not readable: ${errorMessage(error)}`);
  }
  if (!info.isFile()) throw new UsageError(`${label} ${JSON.stringify(path)} is not a regular file`);
  try {
    accessSync(path, constants.R_OK);
  } catch (error) {
    throw new UsageError(`${label} ${JSON.stringify(path)} is not readable: ${errorMessage(error)}`);
  }
}

function assertPngFile(path: string): void {
  let info;
  try {
    info = statSync(path);
  } catch (error) {
    throw new UsageError(`PNG not found: ${path} (${errorMessage(error)})`);
  }
  if (!info.isFile()) throw new UsageError(`PNG not found: ${path} (not a regular file)`);
}

function parseFixtureVersion(raw: string | undefined): FixtureTmuxVersion | undefined {
  if (raw === undefined) return undefined;
  if (raw === "3.4" || raw === "3.7" || raw === "3.8") return raw;
  throw new UsageError(`--fixture must be one of 3.4, 3.7 or 3.8, got ${JSON.stringify(raw)}`);
}

function validateTmuxBinFlag(tmuxBin: string): void {
  if (tmuxBin.trim() === "") throw new UsageError("--tmux-bin requires a non-empty value");
  if (!tmuxBin.includes("/")) return;
  let info;
  try {
    info = statSync(tmuxBin);
  } catch (error) {
    throw new UsageError(`--tmux-bin ${JSON.stringify(tmuxBin)} is not accessible: ${errorMessage(error)}`);
  }
  if (!info.isFile()) throw new UsageError(`--tmux-bin ${JSON.stringify(tmuxBin)} is not a regular file`);
  try {
    accessSync(tmuxBin, constants.X_OK);
  } catch (error) {
    throw new UsageError(`--tmux-bin ${JSON.stringify(tmuxBin)} is not executable: ${errorMessage(error)}`);
  }
}

function validateCapabilityFlags(flags: Record<string, string>): FixtureTmuxVersion | undefined {
  const fixture = parseFixtureVersion(flags.fixture);
  const tmuxBin = flags["tmux-bin"];
  if (fixture !== undefined && tmuxBin !== undefined) throw new UsageError("use either --fixture or --tmux-bin, not both");
  if (tmuxBin !== undefined) validateTmuxBinFlag(tmuxBin);
  return fixture;
}

async function loadCapabilitiesFromFlags(flags: Record<string, string>): Promise<{ caps: TmuxCapabilities; cleaned?: boolean }> {
  const fixture = validateCapabilityFlags(flags);
  const tmuxBin = flags["tmux-bin"];
  if (fixture !== undefined) {
    const raw = readFixtureRaw(fixture);
    const dictionary = await parseDictionary(raw);
    return { caps: deriveCapabilities(raw, dictionary) };
  }
  if (tmuxBin !== undefined) {
    const tempDir = flags["temp-dir"];
    let result;
    try {
      result = tempDir !== undefined ? await probeTmux(tmuxBin, { tempDir }) : await probeTmux(tmuxBin);
    } catch (error) {
      const message = errorMessage(error);
      if (/\bENOENT\b|\bEACCES\b|Executable not found in \$PATH/i.test(message)) throw new UsageError(message);
      if (/TMUX_TMPDIR path is|tmux socket path is|Could not create a unique tmux temp dir/.test(message)) {
        throw new UsageError(message);
      }
      throw error;
    }
    const dictionary = await parseDictionary(result.raw);
    const caps = deriveCapabilities(result.raw, dictionary);
    caps.tmux.bin = tmuxBin;
    return { caps, cleaned: result.cleaned };
  }
  throw new UsageError("one of --fixture <3.4|3.7|3.8> or --tmux-bin <path> is required");
}

async function resolveTheme(flags: Record<string, string>, positionals: string[]) {
  // Lazy loading is part of the public boundary: --help/probe never initialize optional slices.
  const { themeFromColor, themeFromImage } = await import("./theme/index.ts");
  const x = optionalIntegerFlag(flags, "x", 0);
  const y = optionalIntegerFlag(flags, "y", 0);
  const image = flags.image;
  const colorText = flags.color ?? positionals[0];
  let colorTheme: ThemeModel | undefined;
  if (colorText !== undefined) {
    try {
      colorTheme = themeFromColor(colorText);
    } catch (error) {
      throw new UsageError(errorMessage(error));
    }
  }
  if (image !== undefined) {
    assertReadableFile("--image", image);
    try {
      return themeFromImage(image, { x, y });
    } catch (error) {
      if (error instanceof RangeError) throw new UsageError(errorMessage(error));
      const code =
        typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
          ? error.code
          : undefined;
      if (code === "ENOENT" || code === "EACCES" || code === "EPERM" || code === "EISDIR") {
        throw new UsageError(`--image ${JSON.stringify(image)} is not readable: ${errorMessage(error)}`);
      }
      if (error instanceof Error && error.message.startsWith("PNG ")) throw new UsageError(errorMessage(error));
      throw error;
    }
  }
  if (colorTheme === undefined) throw new UsageError("provide a colour (or --color/--image)");
  return colorTheme;
}

async function commandProbe(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(argv, ["fixture", "tmux-bin", "temp-dir"], ["json"], { maxPositionals: 0 });
  const { caps, cleaned } = await loadCapabilitiesFromFlags(parsed.flags);
  const payload = { ...caps, cleaned: cleaned ?? null };
  if (parsed.booleans.has("json")) {
    io.stdout(JSON.stringify(payload, null, 2));
  } else {
    const rawVersion = caps.tmux.version.raw.trim();
    const versionLabel = /^tmux\s/.test(rawVersion) ? rawVersion : `tmux ${rawVersion}`;
    io.stdout(`${versionLabel}: ${caps.dictionary.bindings.length} bindings, ${caps.dictionary.bindingErrors} errors`);
    for (const [name, facet] of Object.entries(caps.facets)) {
      io.stdout(`  ${facet.supported ? "yes" : "no "} ${name}: ${facet.evidence[0] ?? ""}`);
    }
  }
  return 0;
}

async function commandTheme(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["image", "color", "x", "y", "fixture", "tmux-bin", "temp-dir"],
    ["json", "emit"],
    { maxPositionals: 1 },
  );
  validateCapabilityFlags(parsed.flags);
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  let emitted: ThemeEmitResult | undefined;
  if (parsed.booleans.has("emit")) {
    const { emitThemeLines } = await import("./theme/index.ts");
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
    { maxPositionals: 1 },
  );
  const apply = parsed.booleans.has("apply");
  validateCapabilityFlags(parsed.flags);
  if (apply) {
    if (parsed.flags.fixture !== undefined) {
      throw new UsageError(
        "--apply cannot be combined with --fixture; pass --tmux-bin <path> so probe and apply use the same binary",
      );
    }
    if (parsed.flags["tmux-bin"] === undefined) throw new UsageError("--apply requires --tmux-bin <path>");
    if (parsed.flags.tmpdir === undefined) throw new UsageError("--apply requires --tmpdir <absolute-dir>");
  }
  const tmpdirFlag = parsed.flags.tmpdir;
  if (tmpdirFlag !== undefined && (tmpdirFlag.trim() === "" || !isAbsolute(tmpdirFlag))) {
    throw new UsageError(`--tmpdir must be an absolute path, got ${JSON.stringify(tmpdirFlag)}`);
  }
  const socketFlag = parsed.flags.socket;
  if (socketFlag !== undefined && !/^[A-Za-z0-9_-]+$/.test(socketFlag)) {
    throw new UsageError(`--socket must match [A-Za-z0-9_-]+, got ${JSON.stringify(socketFlag)}`);
  }
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  const { emitThemeLines } = await import("./theme/index.ts");
  const { caps, cleaned } = await loadCapabilitiesFromFlags(parsed.flags);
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
  let install: InstallResult | undefined;
  if (apply) {
    const bin = parsed.flags["tmux-bin"]!;
    const tmpdir = parsed.flags.tmpdir!;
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
  else {
    io.stdout(`${payload.ok ? "OK" : "FAIL"} bettermux config (${config.lines.length} lines)${outPath ? ` -> ${outPath}` : ""}`);
    if (install !== undefined && !install.ok) {
      for (const error of install.errors) io.stderr(`install error: ${error}`);
    }
  }
  return payload.ok ? 0 : 1;
}

async function commandSpatial(argv: string[], io: CliIO): Promise<number> {
  const parsed = parseArgs(
    argv,
    ["fixture", "hex", "window-ms", "calibration", "session", "window", "previous-tilt"],
    ["json", "copy-mode", "in-copy-mode"],
    { maxPositionals: 1 },
  );
  const windowMs = optionalIntegerFlag(parsed.flags, "window-ms", 1);
  const fixture = parsed.flags.fixture ?? parsed.flags.hex ?? parsed.positionals[0];
  if (fixture === undefined) throw new UsageError("--fixture <hex-file> is required");
  assertReadableFile("--fixture", fixture);
  if (parsed.flags.calibration !== undefined) assertReadableFile("--calibration", parsed.flags.calibration);
  const { snapshotFromFixture } = await importExtended<typeof SpatialModule>("./spatial/index.ts", "spatial decode");
  const { actionsForSnapshot, formatTmuxArgv } = await importExtended<typeof SpatialActionsModule>(
    "./spatial/actions.ts",
    "spatial actions",
  );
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
    { maxPositionals: 1 },
  );
  const profiles = optionalIntegerFlag(parsed.flags, "profiles", 1, 5);
  const theme = await resolveTheme(parsed.flags, parsed.positionals);
  const { lightbarRgb } = await import("./theme/index.ts");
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
  const { runBridgeProbe } = await importExtended<typeof BridgeModule>("./bridge/index.ts", "bridge probing");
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
  const parsed = parseArgs(
    argv,
    ["png", "sidecar", "color", "tolerance", "width", "height", "model", "prompt"],
    ["json"],
    { maxPositionals: 0 },
  );
  const pngPath = parsed.flags.png;
  if (pngPath === undefined) throw new UsageError("--png <path> is required");
  const color = parseColorTriple(parsed.flags.color ?? "ff0000");
  const tolerance = optionalIntegerFlag(parsed.flags, "tolerance", 0, 255);
  const width = optionalIntegerFlag(parsed.flags, "width", 1);
  const height = optionalIntegerFlag(parsed.flags, "height", 1);
  assertPngFile(pngPath);
  const { verifyGeneratedImage } = await import("./image/index.ts");
  const result = await verifyGeneratedImage({
    pngPath,
    sidecarPath: parsed.flags.sidecar,
    expected: { color, tolerance, model: parsed.flags.model, prompt: parsed.flags.prompt },
    width,
    height,
  });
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
    { maxPositionals: 0 },
  );
  const iterations = optionalIntegerFlag(parsed.flags, "iterations", 1);
  const maxSeconds = optionalIntegerFlag(parsed.flags, "max-seconds", 1);
  let model: string | undefined;
  if (parsed.flags.model !== undefined) {
    model = parsed.flags.model.trim();
    if (model === "") throw new UsageError("--model must not be empty");
  }
  let directionFlag: "lower" | "higher" | undefined;
  if (parsed.flags.direction !== undefined) {
    if (parsed.flags.direction !== "lower" && parsed.flags.direction !== "higher") {
      throw new UsageError(`--direction must be lower or higher, got ${JSON.stringify(parsed.flags.direction)}`);
    }
    directionFlag = parsed.flags.direction;
  }
  const kindFlag = parsed.flags.kind;
  if (kindFlag !== undefined && kindFlag !== "colour" && kindFlag !== "decode") {
    throw new UsageError(`--kind must be colour or decode, got ${JSON.stringify(kindFlag)}`);
  }

  const summaryPath = parsed.flags.summary;
  if (summaryPath !== undefined) {
    const {
      evaluateAutoresearchEvidence,
      gitCommitsInRange,
      initialCommitOf,
      gitWorktreeStatus,
      parseAutoresearchSummary,
    } = await import("./autoresearch/verify.ts");
    let summaryText: string;
    try {
      summaryText = readFileSync(summaryPath, "utf8");
    } catch (error) {
      throw new UsageError(`cannot read summary ${summaryPath}: ${errorMessage(error)}`);
    }
    let summary;
    try {
      summary = parseAutoresearchSummary(summaryText);
    } catch (error) {
      throw new UsageError(errorMessage(error));
    }
    const commitsFrom = parsed.flags["commits-from"];
    let repoInitial: string | undefined;
    let commits;
    let worktreeDirty: string[] | undefined;
    if (commitsFrom !== undefined) {
      try {
        if (!existsSync(join(commitsFrom, ".git"))) {
          throw new Error(`${commitsFrom} is not a git repository root`);
        }
        repoInitial = initialCommitOf(commitsFrom);
        const fromRef = parsed.flags.from ?? repoInitial;
        commits = await gitCommitsInRange(commitsFrom, fromRef);
        worktreeDirty = await gitWorktreeStatus(commitsFrom);
      } catch (error) {
        throw new UsageError(`git evidence failed: ${errorMessage(error)}`);
      }
    }
    const direction = directionFlag ?? (summary.direction === "higher" ? "higher" : "lower");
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

  if (kindFlag === undefined) {
    throw new UsageError("provide --summary <path> or --kind colour|decode --dir <dir>");
  }
  const dir = parsed.flags.dir;
  if (dir === undefined || dir.trim() === "") throw new UsageError("live mode requires --dir <absent or empty dir>");
  const { runAutoresearchLoop } = await importExtended<typeof AutoresearchRunModule>(
    "./autoresearch/run.ts",
    "live autoresearch",
  );
  const run = await runAutoresearchLoop({
    kind: kindFlag,
    repoDir: dir,
    outDir: parsed.flags.out,
    iterations,
    maxSeconds,
    model,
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
  else {
    if (run.stdout.trim() !== "") io.stdout(run.stdout.trimEnd());
    if (run.stderr.trim() !== "") io.stderr(run.stderr.trimEnd());
    if (run.summaryPath !== undefined) io.stdout(`summary: ${run.summaryPath}`);
    if (run.verdict !== undefined) {
      io.stdout(`verdict: ${run.verdict.ok ? "ok" : "fail"} (improved=${run.verdict.improved ? "yes" : "no"})`);
      for (const check of run.verdict.checks) io.stdout(`  ${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
    }
    io.stdout(run.ok ? "autoresearch loop OK" : `autoresearch loop FAILED (exit ${run.exitCode})`);
  }
  return run.ok ? 0 : run.exitCode === 0 ? 1 : run.exitCode;
}

const USAGE = `Usage: bettermux <command> [options]
       bettermux <command> --help
       bettermux --version

Commands:
  probe    (--fixture <3.4|3.7|3.8> | --tmux-bin <path>) [--temp-dir DIR] [--json]
  bridge   [--tmux-bin <path>] [--tmpdir DIR] [--socket NAME] [--out FILE] [--node-bin PATH] [--json]
  theme    (<colour> | --color C | --image PNG) [--x N] [--y N]
           [--emit] [--fixture <3.4|3.7|3.8> | --tmux-bin <path>] [--temp-dir DIR] [--json]
  bootstrap (<colour> | --color C | --image PNG) [--x N] [--y N]
           (--fixture <3.4|3.7|3.8> | --tmux-bin <path>) [--temp-dir DIR]
           [--out FILE] [--entry-key K] [--table-name T] [--json]
           [--apply --tmux-bin <path> --tmpdir ABS_DIR [--socket NAME]]
  spatial  (<hex-file> | --fixture <hex-file> | --hex <hex-file>) [--calibration <hex-file>]
           [--window-ms N] [--session S] [--window W] [--previous-tilt CLASS]
           [--copy-mode] [--in-copy-mode] [--json]
  omegag   (<colour> | --color C | --image PNG) [--x N] [--y N]
           [--session S] [--window W] [--prefix C-Space] [--profiles N] [--out FILE] [--json]
  verify-image --png FILE [--sidecar FILE] [--color rrggbb] [--tolerance N]
           [--width N] [--height N] [--model M] [--prompt TEXT] [--json]
  verify-autoresearch --summary FILE [--commits-from DIR] [--from REF]
           [--direction lower|higher] [--require-commits] [--json]
  verify-autoresearch --kind colour|decode --dir DIR [--iterations N]
           [--max-seconds N] [--model ID] [--out DIR] [--rosebutton-agent DIR] [--json]

Notes:
  --fixture accepts only 3.4, 3.7 or 3.8 (except spatial, where it is a hex-file path).
  --x/--y are non-negative integers; --window-ms, --width, --height, --iterations and
  --max-seconds are positive integers; --tolerance is an integer 0..255; --profiles is
  an integer 1..5.
  probe/theme/bootstrap --temp-dir defaults to BETTERMUX_PROBE_TMPDIR or out/probe-tmp
  for live probes; theme --emit requires --fixture or --tmux-bin.
  bootstrap --apply requires --tmux-bin and an absolute --tmpdir, cannot be combined
  with --fixture; --socket defaults to bettermux-<pid> and must match [A-Za-z0-9_-]+.
  spatial defaults: --window-ms 200, --session main, --window <session>:0.
  omegag defaults: --session main, --window <session>:0, --profiles 2.
  verify-image --color defaults to ff0000, --sidecar to <png>.generation.json,
  --tolerance 32, --width/--height 1024.
  verify-autoresearch live defaults: --iterations 2, --max-seconds 300, --model @m_flash.

Exit codes:
  0  success
  1  domain failure (verification failed, apply failed, runtime error)
  2  usage, argument or input read error`;

export async function runCli(argv: string[], io: CliIO = DEFAULT_IO): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h") {
    io.stdout(USAGE);
    return 0;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    io.stdout(packageMetadata.version);
    return 0;
  }
  try {
    switch (command) {
      case "probe":
      case "bridge":
      case "theme":
      case "bootstrap":
      case "spatial":
      case "omegag":
      case "verify-image":
      case "verify-autoresearch":
        break;
      default:
        throw new UsageError(`unknown command ${JSON.stringify(command)}`);
    }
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
    }
  } catch (error) {
    if (error instanceof HelpRequested) {
      io.stdout(USAGE);
      return 0;
    }
    const message = errorMessage(error);
    if (error instanceof UsageError) {
      io.stderr(`bettermux: ${message}\n${USAGE}`);
      return 2;
    }
    io.stderr(`bettermux: ${message}`);
    return 1;
  }
  return 2;
}
