#!/usr/bin/env bun
/**
 * End-to-end verification for the UFO sighting hatch wall (`ufo_sighting:1`).
 *
 * Checks the live implementation under `--impl` (default:
 * /fast/scratch/ufotmux/showcase/ufo):
 *   - config capacity contract (windowPaneCeiling 18, maxConcurrentL1 18,
 *     21:9 = 3 rows x 6 columns = 18, 16:9 = 3 x 5 = 15);
 *   - classifyGeometry / buildGridLayout math and rejections;
 *   - interactive omp argv preflight (acceptance + headless/indirect/cwd/substrate refusals);
 *   - an isolated open/status/launch/register/steer/peek/complete/remove wall
 *     lifecycle with fake interactive omp panes, socket isolation and overview gating;
 *   - capacity boundaries on isolated wall copies:
 *       18 live missions on 21:9 -> 19th is L1_CEILING_EXCEEDED (production config);
 *       raised L1 ceiling -> 19th 21:9 is CAP_EXCEEDED cap 18; 16th 16:9 is
 *       CAP_EXCEEDED cap 15; 19th fleet window is CAP_EXCEEDED cap 18
 *       (windowPaneCeiling);
 *   - optional `--live`: read-only verification of the running showcase wall
 *     (18 live interactive omp panes, 3x6 grid, hatch open, capacity 18).
 *
 * Usage:
 *   bun scripts/verify-wall.ts [--impl <dir>] [--scratch <dir>] [--live]
 *       [--live-state <dir>] [--skip-capacity] [--json] [--help]
 *
 * Exit codes: 0 = all checks pass, 1 = a check failed, 2 = usage/input error.
 * Scratch defaults to out/wall-tmp; never writes /tmp. Every isolated tmux
 * server uses a unique -L socket, TMUX_TMPDIR under scratch, -f /dev/null for
 * direct probes, and is killed + unlinked in finally.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_IMPL = "/fast/scratch/ufotmux/showcase/ufo";
const DEFAULT_LIVE_STATE = "/fast/scratch/ufotmux/showcase/ufo-state";
const DEFAULT_SCRATCH = path.join(REPO_ROOT, "out", "wall-tmp");
const REAL_TMUX =
  spawnSync("sh", ["-c", "command -v tmux"], { encoding: "utf8" }).stdout.trim() || "/usr/bin/tmux";

const USAGE = `Usage: bun scripts/verify-wall.ts [--impl <dir>] [--scratch <dir>] [--live]
       [--live-state <dir>] [--skip-capacity] [--json] [--help]

  --impl <dir>         ufo project root containing scripts/ufo-sighting and config/ufo.json
                       (default: ${DEFAULT_IMPL})
  --scratch <dir>      writable scratch root for isolated fixtures (default: ${DEFAULT_SCRATCH})
  --live               also verify the running ufo_sighting wall read-only
  --live-state <dir>   state directory for --live (default: ${DEFAULT_LIVE_STATE})
  --skip-capacity      skip the 18-pane capacity boundary fixtures (fast smoke)
  --json               print the full JSON report to stdout`;

interface CliOptions {
  impl: string;
  scratch: string;
  live: boolean;
  liveState: string;
  skipCapacity: boolean;
  json: boolean;
}

type ParsedCli = { ok: true; options: CliOptions } | { ok: false; error: string };

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const values = new Map<string, string>();
  const valueFlags: Record<string, true> = { "--impl": true, "--scratch": true, "--live-state": true };
  const boolFlags: Record<string, true> = { "--live": true, "--skip-capacity": true, "--json": true };
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") return { ok: false, error: "HELP" };
    if (seen.has(arg)) return { ok: false, error: `duplicate option: ${arg}` };
    if (Object.hasOwn(boolFlags, arg)) {
      seen.add(arg);
      continue;
    }
    if (Object.hasOwn(valueFlags, arg)) {
      seen.add(arg);
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        return { ok: false, error: `missing value for ${arg}` };
      }
      values.set(arg, value);
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `unknown option: ${arg}` };
    return { ok: false, error: `unexpected argument: ${arg}` };
  }
  const options: CliOptions = {
    impl: path.resolve(values.get("--impl") ?? DEFAULT_IMPL),
    scratch: path.resolve(values.get("--scratch") ?? DEFAULT_SCRATCH),
    live: seen.has("--live"),
    liveState: path.resolve(values.get("--live-state") ?? DEFAULT_LIVE_STATE),
    skipCapacity: seen.has("--skip-capacity"),
    json: seen.has("--json"),
  };
  return { ok: true, options };
}

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];

function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

interface WallGeometry {
  profile?: string;
  rows?: number;
  maxColumns?: number;
  cap?: number;
  physicalWidth?: number;
  physicalHeight?: number;
  ratio?: number;
  source?: string;
}

interface WallMission {
  id?: string;
  runId?: string;
  sessionId?: string;
  title?: string;
  status?: string;
  phase?: string;
  paneId?: string | null;
  panePid?: number | null;
  paneNumber?: string;
  substrate?: string;
  cwd?: string;
  steerCount?: number;
  lastSteerBytes?: number;
  dispatch?: { kind?: string; argv?: string[] };
}

interface WallWindow {
  name?: string;
  fleet?: string | null;
  activeMissions?: number;
  capacity?: number;
}

interface WallStatus {
  status?: string;
  hatch?: string;
  attachedClientCount?: number;
  missionCount?: number;
  completedMissionCount?: number;
  stoppedMissionCount?: number;
  staleMissionCount?: number;
  displayRefreshed?: boolean;
  capacity?: number | null;
  profile?: string | null;
  geometry?: WallGeometry | null;
  wallId?: string;
  l1Missions?: { ceiling?: number; active?: number; headroom?: number };
  windows?: WallWindow[];
  missions?: WallMission[];
  completed?: WallMission[];
  removed?: boolean;
  completedMission?: string;
  alreadyCompleted?: boolean;
  dryRun?: boolean;
}

interface WallError {
  code?: string;
  message?: string;
  details?: {
    profile?: string;
    fleet?: string | null;
    cap?: number;
    ceiling?: number;
    active?: number;
    headroom?: number;
  };
}

interface SteerResult {
  ok?: boolean;
  mission?: string;
  paneId?: string;
  steerCount?: number;
}

interface SteerLogEntry {
  source?: string;
  bytes?: number;
  sha256?: string;
  via?: string;
}

interface WallManifest {
  wallId?: string;
  registryRevision?: number;
  missions?: WallMission[];
}

interface GridRect {
  paneId: string;
  row: number;
  column: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface GridLayout {
  rows: number;
  rowCounts: number[];
  rectangles: GridRect[];
  strip: { paneId: string; left: number; top: number; width: number; height: number } | null;
  layout: string;
}

interface PreflightResult {
  argv: string[];
  substrate: string;
  cwd: string;
  nativeSessionId: string | null;
}

interface SurfaceResult {
  kind?: string;
  scriptDigest?: string;
  caps?: Record<string, { value?: number }>;
  verbs?: Record<string, unknown>;
  extras?: Array<{ name?: string }>;
  errors?: string[];
}

interface SightingModule {
  classifyGeometry(width: number, height: number): {
    profile: string;
    rows: number;
    maxColumns: number;
    cap: number;
    physicalWidth: number;
    physicalHeight: number;
    ratio: number;
  };
  buildGridLayout(options: {
    width: number;
    height: number;
    paneIds: string[];
    maxColumns: number;
    maxRows?: number;
    topStrip?: { paneId: string; height: number } | null;
  }): GridLayout;
  preflightArgvDispatch(spec: {
    argv: string[];
    substrate: string;
    cwd: string;
  }): PreflightResult;
  resolveTrigger(value: string): string | null;
}

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
  json: unknown;
}

// The wall CLI emits a JSON object whose fields are validated by the checks
// below; a non-object payload degrades to {} and fails them instead of throwing.
function asShape<T extends object>(value: unknown): Partial<T> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as unknown as Partial<T>)
    : {};
}

function thrownCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : "ERR";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseJsonOutput(stdout: string, stderr: string): unknown {
  for (const candidate of [stdout, stderr]) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) continue;
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // try the next stream
    }
  }
  return null;
}

function spawnResult(
  command: string,
  args: readonly string[],
  env: Record<string, string>,
  cwd?: string,
  timeout = 45_000,
): RunResult {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  return {
    status: result.status,
    stdout,
    stderr,
    error: result.error ? String(result.error.message) : null,
    json: parseJsonOutput(stdout, stderr),
  };
}

function fnmBinDir(): string {
  const home = process.env.HOME ?? homedir();
  return path.join(home, ".local", "share", "fnm", "aliases", "default", "bin");
}

function toolPath(): string {
  const base = process.env.PATH ?? "";
  const fnm = fnmBinDir();
  const parts = [fnm, base].flatMap((entry) => entry.split(path.delimiter)).filter(Boolean);
  for (const extra of ["/usr/bin", "/bin"]) {
    if (!parts.includes(extra)) parts.push(extra);
  }
  return [...new Set(parts)].join(path.delimiter);
}

/**
 * Start from a clean environment: strip every UFO_SIGHTING_* variable and
 * tmux/socket hints so ambient exports from a wall pane (or a previous test)
 * cannot steer an isolated fixture or a read-only live check.
 */
function sanitizedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("UFO_SIGHTING_")) continue;
    if (key === "TMUX" || key === "TMUX_PANE" || key === "TMUX_TMPDIR") continue;
    if (key === "NODE_COMPILE_CACHE") continue;
    env[key] = value;
  }
  env.PATH = toolPath();
  return env;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function uid(): number {
  return typeof process.getuid === "function" ? process.getuid() : 1000;
}

// ---------------------------------------------------------------------------
// Isolated wall fixture (copy of the real wall script family + pinned config)
// ---------------------------------------------------------------------------

interface FixtureOptions {
  name: string;
  maxConcurrentL1?: number;
  windowPaneCeiling?: number;
}

interface CleanupResult {
  socketRemoved: boolean;
  dirRemoved: boolean;
  leftoverPanePids: number[];
}

interface WallFixture {
  name: string;
  dir: string;
  project: string;
  shim: string;
  bin: string;
  stateDir: string;
  tmpdir: string;
  socket: string;
  socketPath: string;
  env: Record<string, string>;
  run(args: readonly string[], extraEnv?: Record<string, string>): RunResult;
  tmux(args: readonly string[]): RunResult;
  close(): CleanupResult;
}

let fixtureSequence = 0;

function makeFixture(scratchRoot: string, impl: string, options: FixtureOptions): WallFixture {
  const dir = path.join(scratchRoot, `${options.name}-${process.pid}-${++fixtureSequence}`);
  rmSync(dir, { recursive: true, force: true });
  const project = path.join(dir, "project");
  const scripts = path.join(project, "scripts");
  const config = path.join(project, "config");
  const bin = path.join(dir, "bin");
  const home = path.join(dir, "home");
  const xdg = path.join(dir, "xdg");
  const tmp = path.join(dir, "tmp");
  // Keep TMUX_TMPDIR short: tmux's socket path limit is 107 bytes and the
  // fixture directory name includes the pid/sequence suffix.
  const tmpdir = path.join(scratchRoot, "tmux-rt");
  const stateDir = path.join(dir, "state");
  for (const directory of [scripts, config, bin, home, xdg, tmp, tmpdir]) {
    mkdirSync(directory, { recursive: true });
  }
  chmodSync(tmpdir, 0o700);

  cpSync(path.join(impl, "scripts", "ufo-sighting"), path.join(scripts, "ufo-sighting"));
  cpSync(path.join(impl, "scripts", "ufo-sighting.mjs"), path.join(scripts, "ufo-sighting.mjs"));
  cpSync(path.join(impl, "scripts", "ufo-sighting-lib"), path.join(scripts, "ufo-sighting-lib"), {
    recursive: true,
  });
  chmodSync(path.join(scripts, "ufo-sighting"), 0o755);

  const sourceConfig = JSON.parse(readFileSync(path.join(impl, "config", "ufo.json"), "utf8"));
  if (options.maxConcurrentL1 !== undefined) {
    sourceConfig.sighting.dispatch.maxConcurrentL1 = options.maxConcurrentL1;
  }
  if (options.windowPaneCeiling !== undefined) {
    sourceConfig.sighting.windowPaneCeiling = options.windowPaneCeiling;
  }
  writeFileSync(path.join(config, "ufo.json"), `${JSON.stringify(sourceConfig, null, 2)}\n`);
  copyIfExists(
    path.join(impl, "config", "ephemeral-l1.machine.json"),
    path.join(config, "ephemeral-l1.machine.json"),
  );
  copyIfExists(
    path.join(impl, "config", "mission-nightcall.yml"),
    path.join(config, "mission-nightcall.yml"),
  );

  // Every tmux invocation in the fixture (wall script and direct probes) goes
  // through this wrapper so a user ~/.tmux.conf can never be loaded.
  writeFileSync(
    path.join(bin, "tmux"),
    `#!/usr/bin/env bash
for arg in "$@"; do
  if [[ "$arg" == "-f" ]]; then exec "${REAL_TMUX}" "$@"; fi
done
exec "${REAL_TMUX}" -f /dev/null "$@"
`,
  );
  chmodSync(path.join(bin, "tmux"), 0o755);

  // A tiny interactive omp stand-in: prints readiness, then echoes every
  // steered line back into the pane so peek observes it.
  writeFileSync(
    path.join(bin, "omp"),
    `#!/usr/bin/env bash
set -u
printf 'OMP_READY %s\\n' "$*"
while IFS= read -r line; do
  printf 'OMP_GOT:%s\\n' "$line"
done
`,
  );
  chmodSync(path.join(bin, "omp"), 0o755);

  // Fake terminal launcher: attaches a private tmux client in a pty on the
  // isolated socket, mirroring the production launcher's attach path.
  writeFileSync(
    path.join(bin, "launcher"),
    `#!/usr/bin/env bash
set -euo pipefail
[[ -n "\${UFO_SIGHTING_TMUX_SOCKET:-}" ]] || { echo "fixture launcher needs socket" >&2; exit 2; }
clients="$(tmux -L "$UFO_SIGHTING_TMUX_SOCKET" list-clients -t ufo_sighting -F '#{client_name}' 2>/dev/null || true)"
if [[ -z "$clients" ]]; then
  nohup script -qfec "TERM=xterm-256color $1" /dev/null >>"$UFO_SIGHTING_STATE_DIR/../client.log" 2>&1 &
fi
`,
  );
  chmodSync(path.join(bin, "launcher"), 0o755);
  writeFileSync(
    path.join(bin, "resolver"),
    `#!/usr/bin/env bash
printf 'Fake.desktop\\nfake-terminal\\n'
`,
  );
  chmodSync(path.join(bin, "resolver"), 0o755);

  const socket = `bv-${process.pid.toString(36)}-${fixtureSequence}`;
  const env = sanitizedEnv();
  env.HOME = home;
  env.XDG_CONFIG_HOME = xdg;
  env.TMPDIR = tmp;
  env.TMUX_TMPDIR = tmpdir;
  env.PATH = `${bin}${path.delimiter}${env.PATH}`;
  env.UFO_SIGHTING_STATE_DIR = stateDir;
  env.UFO_SIGHTING_TMUX_SOCKET = socket;
  env.UFO_SIGHTING_LAUNCHER = path.join(bin, "launcher");
  env.UFO_SIGHTING_TERMINAL_RESOLVER = path.join(bin, "resolver");
  env.UFO_SIGHTING_TEST_TERMINAL_PID = "4242";
  env.UFO_SIGHTING_ATTACH_TIMEOUT_MS = "5000";
  env.UFO_XBRD_SPARK_ROOT = path.join(dir, "spark");
  env.UFO_OMP_SESSIONS_ROOT = path.join(dir, "omp-sessions");
  env.NODE_COMPILE_CACHE = path.join(dir, "node-compile");

  const shim = path.join(scripts, "ufo-sighting");
  const socketPath = path.join(tmpdir, `tmux-${uid()}`, socket);
  if (Buffer.byteLength(socketPath, "utf8") > 107) {
    throw new Error(
      `fixture tmux socket path is ${Buffer.byteLength(socketPath, "utf8")} bytes (>107): ${socketPath}; use a shorter --scratch`,
    );
  }

  const run = (args: readonly string[], extraEnv: Record<string, string> = {}): RunResult => {
    const merged = { ...env, ...extraEnv };
    if (extraEnv.UFO_SIGHTING_TMUX_SOCKET === undefined && extraEnv.TMUX_TMPDIR === undefined) {
      merged.UFO_SIGHTING_TMUX_SOCKET = socket;
    }
    return spawnResult(shim, args, merged, project);
  };

  const tmux = (args: readonly string[]): RunResult =>
    spawnResult("tmux", ["-L", socket, "-f", "/dev/null", ...args], env, undefined, 15_000);

  const close = (): CleanupResult => {
    let panePids: number[] = [];
    const listed = tmux([
      "list-panes",
      "-t",
      "ufo_sighting",
      "-s",
      "-F",
      "#{pane_pid}",
    ]);
    if (listed.status === 0) {
      panePids = listed.stdout
        .split("\n")
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isSafeInteger(pid) && pid > 1);
    }
    spawnResult("tmux", ["-L", socket, "-f", "/dev/null", "kill-server"], env, undefined, 5_000);
    for (const pid of panePids) {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          process.kill(pid, 0);
          sleepSync(25);
        } catch {
          break;
        }
      }
    }
    const leftoverPanePids = panePids.filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
    if (existsSync(socketPath)) rmSync(socketPath, { force: true });
    // A pane exit schedules a detached `__reconcile --delay 100`; wait for it
    // to run and exit before removing the fixture tree once it is quiet.
    sleepSync(250);
    for (let attempt = 0; attempt < 3 && existsSync(dir); attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        // retry bounded
      }
      sleepSync(100);
    }
    return { socketRemoved: !existsSync(socketPath), dirRemoved: !existsSync(dir), leftoverPanePids };
  };

  return {
    name: options.name,
    dir,
    project,
    shim,
    bin,
    stateDir,
    tmpdir,
    socket,
    socketPath,
    env,
    run,
    tmux,
    close,
  };
}

function copyIfExists(source: string, target: string): void {
  if (existsSync(source)) cpSync(source, target);
}

function readManifest(fx: WallFixture): WallManifest {
  const parsed: unknown = JSON.parse(readFileSync(path.join(fx.stateDir, "manifest.json"), "utf8"));
  return asShape<WallManifest>(parsed) as WallManifest;
}

function waitForPeek(
  fx: WallFixture,
  mission: string,
  needle: string,
  timeoutMs = 4_000,
): { found: boolean; text: string } {
  const deadline = Date.now() + timeoutMs;
  let text = "";
  while (Date.now() < deadline) {
    const result = fx.run(["peek", "--mission", mission, "--lines", "30"]);
    if (result.status === 0) {
      text = result.stdout;
      if (text.includes(needle)) return { found: true, text };
    }
    sleepSync(50);
  }
  return { found: text.includes(needle), text };
}

function errorCode(result: RunResult): string | null {
  const body = asShape<WallError>(result.json);
  return typeof body.code === "string" ? body.code : null;
}

function describeError(result: RunResult): string {
  const body = asShape<WallError>(result.json);
  if (typeof body.code === "string") {
    return `${body.code}: ${typeof body.message === "string" ? body.message : ""}`;
  }
  return (result.stderr || result.stdout || result.error || "no output").trim().slice(0, 300);
}

// ---------------------------------------------------------------------------
// Static config, geometry and preflight checks
// ---------------------------------------------------------------------------

async function staticChecks(impl: string, scratch: string, mod: SightingModule): Promise<void> {
  const implConfig = JSON.parse(readFileSync(path.join(impl, "config", "ufo.json"), "utf8"));
  const sighting = implConfig.sighting;
  check(
    "config-production-caps",
    sighting.windowPaneCeiling === 18 &&
      sighting.dispatch.maxConcurrentL1 === 18 &&
      sighting.dispatch.globalRunnerCeiling === 1056 &&
      sighting.layouts["21:9"]?.rows === 3 &&
      sighting.layouts["21:9"]?.columns === 6 &&
      sighting.layouts["16:9"]?.rows === 3 &&
      sighting.layouts["16:9"]?.columns === 5 &&
      sighting.tmuxSession === "ufo_sighting" &&
      sighting.tmuxWindow === 1 &&
      sighting.autoOpenWall === true,
    `windowPaneCeiling=${sighting.windowPaneCeiling} maxConcurrentL1=${sighting.dispatch.maxConcurrentL1} runnerCeiling=${sighting.dispatch.globalRunnerCeiling} 21:9=${sighting.layouts["21:9"]?.rows}x${sighting.layouts["21:9"]?.columns} 16:9=${sighting.layouts["16:9"]?.rows}x${sighting.layouts["16:9"]?.columns}`,
  );

  const repoConfigPath = path.join(REPO_ROOT, "config", "ufo.json");
  const repoConfig = existsSync(repoConfigPath)
    ? JSON.parse(readFileSync(repoConfigPath, "utf8"))
    : null;
  const repoSighting = repoConfig?.sighting;
  check(
    "repo-config-aligned",
    repoSighting?.windowPaneCeiling === sighting.windowPaneCeiling &&
      repoSighting?.dispatch?.maxConcurrentL1 === sighting.dispatch.maxConcurrentL1 &&
      repoSighting?.dispatch?.globalRunnerCeiling === sighting.dispatch.globalRunnerCeiling &&
      repoSighting?.tmuxSession === sighting.tmuxSession &&
      repoSighting?.tmuxWindow === sighting.tmuxWindow &&
      repoSighting?.autoOpenWall === sighting.autoOpenWall &&
      repoSighting?.layouts?.["21:9"]?.rows === 3 &&
      repoSighting?.layouts?.["21:9"]?.columns === 6 &&
      repoSighting?.layouts?.["16:9"]?.rows === 3 &&
      repoSighting?.layouts?.["16:9"]?.columns === 5,
    repoSighting
      ? `repo windowPaneCeiling=${repoSighting.windowPaneCeiling} maxConcurrentL1=${repoSighting.dispatch?.maxConcurrentL1} runnerCeiling=${repoSighting.dispatch?.globalRunnerCeiling} session=${repoSighting.tmuxSession}:${repoSighting.tmuxWindow} autoOpen=${repoSighting.autoOpenWall} layouts=${JSON.stringify(repoSighting.layouts)}`
      : "config/ufo.json missing in repo",
  );

  const g219 = mod.classifyGeometry(2560, 1080);
  const g219wide = mod.classifyGeometry(3440, 1440);
  const g169 = mod.classifyGeometry(1920, 1080);
  check(
    "geometry-profiles",
    g219.profile === "21:9" &&
      g219.rows === 3 &&
      g219.maxColumns === 6 &&
      g219.cap === 18 &&
      g219wide.profile === "21:9" &&
      g219wide.cap === 18 &&
      g169.profile === "16:9" &&
      g169.rows === 3 &&
      g169.maxColumns === 5 &&
      g169.cap === 15,
    `2560x1080=${JSON.stringify({ profile: g219.profile, rows: g219.rows, maxColumns: g219.maxColumns, cap: g219.cap })} 3440x1440 cap=${g219wide.cap} 1920x1080=${JSON.stringify({ profile: g169.profile, cap: g169.cap })}`,
  );

  const boundary21 = mod.classifyGeometry(3700, 1800);
  const boundary16 = mod.classifyGeometry(3699, 1800);
  check(
    "geometry-boundary",
    boundary21.profile === "21:9" && boundary16.profile === "16:9",
    `3700x1800=${boundary21.profile} 3699x1800=${boundary16.profile} boundary=37/18`,
  );

  const paneIds = Array.from({ length: 18 }, (_, index) => `%${index}`);
  const grid18 = mod.buildGridLayout({
    width: 160,
    height: 45,
    paneIds,
    maxColumns: 6,
  });
  const gridLive = mod.buildGridLayout({
    width: 341,
    height: 63,
    paneIds,
    maxColumns: 6,
    topStrip: { paneId: "%overview", height: 23 },
  });
  const widths = grid18.rectangles.map((r) => r.width);
  const heights = grid18.rectangles.map((r) => r.height);
  const liveTops = [...new Set(gridLive.rectangles.map((r) => r.top))];
  const liveLefts = [...new Set(gridLive.rectangles.map((r) => r.left))];
  check(
    "grid-21:9-18-panes",
    grid18.rowCounts.join(",") === "6,6,6" &&
      grid18.rows === 3 &&
      grid18.rectangles.length === 18 &&
      Math.max(...widths) - Math.min(...widths) <= 1 &&
      Math.max(...heights) - Math.min(...heights) <= 1 &&
      gridLive.rowCounts.join(",") === "6,6,6" &&
      gridLive.rectangles.length === 18 &&
      liveTops.length === 3 &&
      liveLefts.length === 6 &&
      gridLive.strip?.height === 23 &&
      /^[0-9a-f]{4},341x63/.test(gridLive.layout) &&
      /^[0-9a-f]{4},160x45/.test(grid18.layout),
    `160x45 rows=${grid18.rowCounts.join("/")} widths=${Math.min(...widths)}-${Math.max(...widths)} heights=${Math.min(...heights)}-${Math.max(...heights)}; 341x63+strip23 rows=${gridLive.rowCounts.join("/")} tops=${liveTops.join(",")} lefts=${liveLefts.join(",")}`,
  );

  const layoutRejections: string[] = [];
  try {
    mod.buildGridLayout({ width: 341, height: 63, paneIds: [...paneIds, "%18"], maxColumns: 6 });
  } catch (error) {
    layoutRejections.push(thrownCode(error));
  }
  try {
    mod.buildGridLayout({ width: 12, height: 30, paneIds, maxColumns: 6 });
  } catch (error) {
    layoutRejections.push(thrownCode(error));
  }
  check(
    "grid-rejections",
    layoutRejections.join(",") === "CAP_EXCEEDED,LAYOUT_TOO_SMALL",
    `19 panes -> ${layoutRejections[0] ?? "accepted"}; narrow grid -> ${layoutRejections[1] ?? "accepted"}`,
  );

  check(
    "hatch-trigger",
    mod.resolveTrigger("open the hatch") === "open" &&
      mod.resolveTrigger("  OPEN   UFO SIGHTING ") === "open" &&
      mod.resolveTrigger("i wanna see the ufos") === "open" &&
      mod.resolveTrigger("open the hatch now") === null,
    "canonical triggers resolve to open; trailing text rejected",
  );

  const surfaceResult = spawnResult(
    path.join(impl, "scripts", "ufo-sighting"),
    ["surface", "--json"],
    sanitizedEnv(),
    impl,
  );
  const surface = asShape<SurfaceResult>(surfaceResult.json);
  const requiredVerbs = ["open", "launch", "status", "steer", "peek", "complete", "remove"];
  check(
    "wall-surface-contract",
    surfaceResult.status === 0 &&
      surface.kind === "sighting-surface-v1" &&
      /^sha256:[0-9a-f]{64}$/.test(surface.scriptDigest ?? "") &&
      surface.caps?.windowPaneCeiling?.value === 18 &&
      surface.caps?.maxConcurrentL1?.value === 18 &&
      surface.caps?.globalRunnerCeiling?.value === 1056 &&
      surface.caps?.completedHistoryRows?.value === 50 &&
      requiredVerbs.every((verb) => surface.verbs !== undefined && Object.hasOwn(surface.verbs, verb)) &&
      surface.extras?.some((extra) => extra.name === "register") === true &&
      surface.errors?.includes("L1_CEILING_EXCEEDED") === true &&
      surface.errors?.includes("CAP_EXCEEDED") === true &&
      surface.errors?.includes("INVALID_TMUX_SOCKET") === true,
    `kind=${surface.kind} digest=${String(surface.scriptDigest).slice(0, 18)} caps=${surface.caps?.windowPaneCeiling?.value}/${surface.caps?.maxConcurrentL1?.value}/${surface.caps?.globalRunnerCeiling?.value} verbs=${Object.keys(surface.verbs ?? {}).length} extras=${surface.extras?.length} errors=${surface.errors?.length}`,
  );

  const preflightCwd = path.join(scratch, "preflight-cwd");
  mkdirSync(preflightCwd, { recursive: true });
  const showcaseArgv = [
    "omp",
    "--cwd",
    preflightCwd,
    "--session-dir",
    path.join(scratch, "preflight-sessions"),
    "--no-title",
    "--no-lsp",
    "--motion",
    "reduced",
    "--max-fps",
    "15",
    "--model",
    "@m_flash",
    "--config",
    path.join(impl, "config", "mission-nightcall.yml"),
    "--config",
    path.join(impl, "..", "bounds.yml"),
  ];
  let accepted: PreflightResult | null = null;
  let acceptError = "";
  try {
    accepted = mod.preflightArgvDispatch({ argv: showcaseArgv, substrate: "omp", cwd: preflightCwd });
  } catch (error) {
    acceptError = `${thrownCode(error)}: ${errorMessage(error)}`;
  }
  check(
    "preflight-interactive-accepted",
    accepted !== null &&
      accepted.substrate === "omp" &&
      accepted.cwd === preflightCwd &&
      accepted.nativeSessionId === null &&
      accepted.argv.length === showcaseArgv.length,
    accepted
      ? `substrate=${accepted.substrate} argv=${accepted.argv.length} interactive`
      : `rejected: ${acceptError}`,
  );

  const expectedErrors = (spec: { argv: string[]; substrate: string; cwd: string }, code: string): string => {
    try {
      mod.preflightArgvDispatch(spec);
      return "ACCEPTED";
    } catch (error) {
      return thrownCode(error) === code ? "OK" : `${thrownCode(error)}: ${errorMessage(error)}`;
    }
  };
  const headless = [
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "-p"], substrate: "omp", cwd: preflightCwd }, "HEADLESS_MISSION_REJECTED"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--print"], substrate: "omp", cwd: preflightCwd }, "HEADLESS_MISSION_REJECTED"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--mode", "json"], substrate: "omp", cwd: preflightCwd }, "HEADLESS_MISSION_REJECTED"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--mode=rpc-ui"], substrate: "omp", cwd: preflightCwd }, "HEADLESS_MISSION_REJECTED"),
  ];
  check(
    "preflight-headless-rejected",
    headless.every((value) => value === "OK"),
    `-p/--print/--mode json/rpc-ui -> ${headless.join(", ")}`,
  );

  const nonDurable = [
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--no-session"], substrate: "omp", cwd: preflightCwd }, "INVALID_OMP_DISPATCH"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--continue"], substrate: "omp", cwd: preflightCwd }, "INVALID_OMP_DISPATCH"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--resume", "not-a-uuid"], substrate: "omp", cwd: preflightCwd }, "INVALID_OMP_DISPATCH"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--resume", "12345678-1234-4234-8234-123456789abc"], substrate: "omp", cwd: preflightCwd }, "INVALID_OMP_DISPATCH"),
  ];
  check(
    "preflight-non-durable-rejected",
    nonDurable.every((value) => value === "OK"),
    `--no-session/--continue/bad resume -> ${nonDurable.join(", ")}`,
  );

  const indirect = [
    expectedErrors({ argv: ["bash", "-c", `omp --cwd ${preflightCwd}`], substrate: "omp", cwd: preflightCwd }, "INDIRECT_OMP_DISPATCH"),
    expectedErrors({ argv: ["env", "omp", "--cwd", preflightCwd], substrate: "omp", cwd: preflightCwd }, "INDIRECT_OMP_DISPATCH"),
    expectedErrors({ argv: ["sh", "-c", `exec omp --cwd ${preflightCwd}`], substrate: "omp", cwd: preflightCwd }, "INDIRECT_OMP_DISPATCH"),
  ];
  check(
    "preflight-indirect-rejected",
    indirect.every((value) => value === "OK"),
    `bash -c/env/sh -c omp -> ${indirect.join(", ")}`,
  );

  const guards = [
    expectedErrors({ argv: ["omp", "--cwd", "/"], substrate: "omp", cwd: preflightCwd }, "OMP_RESUME_MISMATCH"),
    expectedErrors({ argv: ["omp", "--cwd", path.join(preflightCwd, "missing")], substrate: "omp", cwd: preflightCwd }, "INVALID_CWD"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd], substrate: "opencode", cwd: preflightCwd }, "OPENCODE_SUBSTRATE_MISMATCH"),
    expectedErrors({ argv: ["omp", "--cwd", preflightCwd, "--cwd", preflightCwd], substrate: "omp", cwd: preflightCwd }, "INVALID_OMP_DISPATCH"),
  ];
  check(
    "preflight-guards",
    guards.every((value) => value === "OK"),
    `cwd mismatch/missing cwd/substrate mismatch/duplicate --cwd -> ${guards.join(", ")}`,
  );
}

// ---------------------------------------------------------------------------
// Isolated lifecycle mechanics fixture
// ---------------------------------------------------------------------------

function mechanicsChecks(scratch: string, impl: string): void {
  const fx = makeFixture(scratch, impl, { name: "mechanics" });
  let cleanup: CleanupResult | null = null;
  try {
    const openRes = fx.run(["open", "--geometry", "2560x1080"]);
    const open = asShape<WallStatus>(openRes.json);
    check(
      "wall-open-hatch",
      openRes.status === 0 &&
        open?.status === "attached" &&
        open?.hatch === "open" &&
        open?.attachedClientCount === 1 &&
        open?.profile === "21:9" &&
        open?.capacity === 18 &&
        open?.missionCount === 0 &&
        open?.geometry?.cap === 18 &&
        open?.geometry?.rows === 3 &&
        open?.geometry?.maxColumns === 6,
      `status=${open?.status} hatch=${open?.hatch} clients=${open?.attachedClientCount} profile=${open?.profile} cap=${open?.capacity} geometry=${JSON.stringify(open?.geometry ?? null)}`,
    );

    const lite = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
    check(
      "wall-status-lite",
      lite?.status === "attached" &&
        lite?.hatch === "open" &&
        lite?.attachedClientCount === 1 &&
        lite?.missionCount === 0 &&
        lite?.capacity === 18 &&
        lite?.displayRefreshed === false &&
        lite?.l1Missions?.ceiling === 18 &&
        lite?.windows?.[0]?.capacity === 18,
      `status=${lite?.status} hatch=${lite?.hatch} displayRefreshed=${lite?.displayRefreshed} l1ceiling=${lite?.l1Missions?.ceiling} windowCap=${lite?.windows?.[0]?.capacity}`,
    );

    const invalidSocket = fx.run(["status"], { UFO_SIGHTING_TMUX_SOCKET: "bad/sock" });
    const manifestPath = path.join(fx.stateDir, "manifest.json");
    const stateMode = statSync(fx.stateDir).mode & 0o777;
    const manifestMode = existsSync(manifestPath) ? statSync(manifestPath).mode & 0o777 : -1;
    check(
      "socket-isolation",
      existsSync(fx.socketPath) &&
        stateMode === 0o700 &&
        manifestMode === 0o600 &&
        invalidSocket.status === 2 &&
        errorCode(invalidSocket) === "INVALID_TMUX_SOCKET",
      `socket=${fx.socketPath} exists=${existsSync(fx.socketPath)} stateMode=${stateMode.toString(8)} manifestMode=${manifestMode.toString(8)} invalidSocket=${describeError(invalidSocket)}`,
    );

    const launchRes = fx.run([
      "launch",
      "--run-id",
      "OmpA",
      "--session-id",
      "OmpASession",
      "--title",
      "Interactive A",
      "--cwd",
      fx.project,
      "--geometry",
      "2560x1080",
      "--no-open",
      "--",
      "omp",
      "--cwd",
      fx.project,
      "--session-dir",
      path.join(fx.dir, "sessions-a"),
      "--model",
      "@m_flash",
    ]);
    const launch = asShape<WallStatus>(launchRes.json);
    const missionA = launch.missions?.find((mission) => mission.runId === "OmpA");
    check(
      "wall-launch-interactive-omp",
      launchRes.status === 0 &&
        launch?.status === "attached" &&
        launch?.hatch === "open" &&
        launch?.missionCount === 1 &&
        missionA?.paneNumber === "1-of-1" &&
        /^%\d+$/.test(missionA?.paneId ?? "") &&
        launch?.missions?.[0]?.substrate === "omp",
      `missionCount=${launch?.missionCount} pane=${missionA?.paneId} number=${missionA?.paneNumber} status=${launch?.status}`,
    );

    const headlessRes = fx.run([
      "launch",
      "--run-id",
      "HeadlessRefused",
      "--session-id",
      "HeadlessRefusedSession",
      "--cwd",
      fx.project,
      "--no-open",
      "--",
      "omp",
      "--cwd",
      fx.project,
      "--print",
    ]);
    const afterHeadless = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
    check(
      "preflight-launch-refusal-no-row",
      headlessRes.status === 2 &&
        errorCode(headlessRes) === "HEADLESS_MISSION_REJECTED" &&
        afterHeadless?.missionCount === 1,
      `exit=${headlessRes.status} code=${errorCode(headlessRes)} missionCount=${afterHeadless?.missionCount}`,
    );

    const ready = waitForPeek(fx, "OmpA", "OMP_READY");
    check(
      "wall-peek-launch-ready",
      ready.found,
      ready.found ? "peek observed OMP_READY from launched interactive omp pane" : `timeout; tail=${ready.text.slice(-120)}`,
    );

    const steerRes = fx.run(["steer", "--mission", "OmpA", "--text", "hello wall"]);
    const steer = asShape<SteerResult>(steerRes.json);
    const got = waitForPeek(fx, "OmpA", "OMP_GOT:hello wall");
    const steerLogPath = path.join(fx.stateDir, "steers", "OmpA.jsonl");
    let logLine = "";
    let logEntry: Partial<SteerLogEntry> | null = null;
    try {
      logLine = readFileSync(steerLogPath, "utf8").trim().split("\n").at(-1) ?? "";
      logEntry = asShape<SteerLogEntry>(JSON.parse(logLine));
    } catch {
      logEntry = null;
    }
    const expectedSha = createHash("sha256").update("hello wall", "utf8").digest("hex");
    const manifestAfterSteer = readManifest(fx);
    const rowA = manifestAfterSteer.missions?.find((mission) => mission.runId === "OmpA");
    check(
      "wall-steer-peek",
      steerRes.status === 0 &&
        steer?.ok === true &&
        steer?.steerCount === 1 &&
        got.found &&
        logEntry?.source === "l0" &&
        logEntry?.bytes === 10 &&
        logEntry?.sha256 === expectedSha &&
        logEntry?.via === "text" &&
        !logLine.includes("hello wall") &&
        rowA?.steerCount === 1 &&
        rowA?.lastSteerBytes === 10,
      `steerCount=${steer?.steerCount} peekGOT=${got.found} logBytes=${logEntry?.bytes} sha=${String(logEntry?.sha256).slice(0, 12)} hashOnly=${!logLine.includes("hello wall")} manifestSteerCount=${rowA?.steerCount}`,
    );

    const split = fx.tmux([
      "split-window",
      "-d",
      "-t",
      "ufo_sighting:1",
      "-P",
      "-F",
      "#{pane_id}",
      "-c",
      fx.project,
      path.join(fx.bin, "omp"),
      "--cwd",
      fx.project,
    ]);
    const pane2 = split.stdout.trim();
    const registerArgs = [
      "register",
      "--run-id",
      "OmpB",
      "--session-id",
      "OmpBSession",
      "--pane-id",
      pane2,
      "--title",
      "Interactive B",
      "--cwd",
      fx.project,
      "--geometry",
      "2560x1080",
      "--",
      "omp",
      "--cwd",
      fx.project,
    ];
    const registerRes = fx.run(registerArgs);
    const register = asShape<WallStatus>(registerRes.json);
    const repeatRegister = fx.run(registerArgs);
    const repeatRegisterBody = asShape<WallStatus>(repeatRegister.json);
    const readyB = waitForPeek(fx, "OmpB", "OMP_READY");
    check(
      "wall-register-idempotent",
      split.status === 0 &&
        /^%\d+$/.test(pane2) &&
        registerRes.status === 0 &&
        register.missionCount === 2 &&
        register.missions?.find((m) => m.runId === "OmpB")?.paneNumber === "2-of-2" &&
        register.missions?.find((m) => m.runId === "OmpA")?.paneNumber === "1-of-2" &&
        repeatRegister.status === 0 &&
        repeatRegisterBody.missionCount === 2 &&
        readyB.found,
      `pane=${pane2} missionCount=${register.missionCount} repeatCount=${repeatRegisterBody.missionCount} readyB=${readyB.found} positions=${register.missions?.map((m) => `${m.runId}:${m.paneNumber}`).join(",")}`,
    );

    const paneListFormat =
      "#{pane_id}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{@ufo_position}\t#{@ufo_overview}";
    const beforeForce = fx.tmux(["list-panes", "-t", "ufo_sighting:1", "-F", paneListFormat]);
    const overviewBefore = beforeForce.stdout
      .split("\n")
      .filter(Boolean)
      .some((line) => line.split("\t")[6] === "dashboard");
    const forcedStatus = fx.run(["status"], { UFO_SIGHTING_OVERVIEW_FORCE: "1" });
    const afterForce = fx.tmux(["list-panes", "-t", "ufo_sighting:1", "-F", paneListFormat]);
    const forcedRows = afterForce.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [id, left, top, width, height, position, overview] = line.split("\t");
        return {
          id,
          left: Number(left),
          top: Number(top),
          width: Number(width),
          height: Number(height),
          position,
          overview,
        };
      });
    const overview = forcedRows.find((row) => row.overview === "dashboard");
    const missions = forcedRows.filter((row) => row.overview !== "dashboard");
    check(
      "overview-force-gate",
      beforeForce.status === 0 &&
        !overviewBefore &&
        forcedStatus.status === 0 &&
        overview !== undefined &&
        missions.length === 2 &&
        missions.every((row) => row.top >= overview.top + overview.height),
      `beforeDashboard=${overviewBefore} afterPanes=${forcedRows.length} overview=${overview ? `${overview.width}x${overview.height}@${overview.left},${overview.top}` : "none"} missions=${missions.length}`,
    );

    const multilineSteer = fx.run(["steer", "--mission", "OmpA", "--text", "line1\nline2"]);
    const missingPeek = fx.run(["peek", "--mission", "NoSuchMission"]);
    check(
      "wall-typed-errors",
      multilineSteer.status === 2 &&
        errorCode(multilineSteer) === "INVALID_STEER_TEXT" &&
        missingPeek.status === 2 &&
        errorCode(missingPeek) === "MISSION_NOT_FOUND",
      `multiline=${describeError(multilineSteer)} missing=${describeError(missingPeek)}`,
    );

    const revisionBeforeDryRun = readManifest(fx).registryRevision;
    const dryRun = asShape<WallStatus>(fx.run(["complete", "--mission", "OmpA", "--dry-run"]).json);
    const afterDryRun = readManifest(fx);
    const dryRunRow = afterDryRun.missions?.find((mission) => mission.runId === "OmpA");
    const completeRes = fx.run(["complete", "--mission", "OmpA", "--note", "done"]);
    const complete = asShape<WallStatus>(completeRes.json);
    const completeAgain = fx.run(["complete", "--mission", "OmpA", "--note", "ignored"]);
    const completeAgainBody = asShape<WallStatus>(completeAgain.json);
    const completedRow = complete.completed?.find((mission) => mission.runId === "OmpA");
    check(
      "wall-complete-dry-run",
      dryRun.dryRun === true &&
        dryRunRow?.status === "running" &&
        afterDryRun.registryRevision === revisionBeforeDryRun,
      `dryRun=${dryRun.dryRun} rowStatus=${dryRunRow?.status} revision=${revisionBeforeDryRun}->${afterDryRun.registryRevision}`,
    );
    check(
      "wall-complete",
      completeRes.status === 0 &&
        complete.alreadyCompleted === false &&
        complete.missionCount === 1 &&
        complete.completedMissionCount === 1 &&
        completedRow?.phase === "completed" &&
        completeAgain.status === 0 &&
        completeAgainBody.alreadyCompleted === true,
      `completed=${complete.completedMissionCount} live=${complete.missionCount} rowPhase=${completedRow?.phase} repeat=${completeAgainBody.alreadyCompleted}`,
    );

    const removeRes = fx.run(["remove", "--mission", "OmpB"]);
    const remove = asShape<WallStatus>(removeRes.json);
    check(
      "wall-remove",
      removeRes.status === 0 &&
        remove.removed === true &&
        remove.missionCount === 0 &&
        remove.completedMissionCount === 1,
      `removed=${remove.removed} live=${remove.missionCount} completed=${remove.completedMissionCount}`,
    );
  } catch (error) {
    check(
      "wall-mechanics-suite",
      false,
      `unexpected error: ${errorMessage(error)}`,
    );
  } finally {
    cleanup = fx.close();
    check(
      "mechanics-cleanup",
      cleanup.socketRemoved && cleanup.dirRemoved && cleanup.leftoverPanePids.length === 0,
      `socketRemoved=${cleanup.socketRemoved} dirRemoved=${cleanup.dirRemoved} leftoverPids=${cleanup.leftoverPanePids.join(",") || "none"}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Capacity boundary fixtures
// ---------------------------------------------------------------------------

function launchMany(
  fx: WallFixture,
  count: number,
  prefix: string,
  geometry: string,
  extraArgs: readonly string[] = [],
): RunResult {
  let last: RunResult = { status: null, stdout: "", stderr: "", error: null, json: null };
  for (let index = 1; index <= count; index += 1) {
    last = fx.run([
      "launch",
      "--run-id",
      `${prefix}${index}`,
      "--session-id",
      `${prefix}Session${index}`,
      "--title",
      `${prefix} ${index}`,
      "--geometry",
      geometry,
      "--no-open",
      ...extraArgs,
      "--",
      "sleep",
      "60",
    ]);
    if (last.status !== 0) return last;
  }
  return last;
}

function parsePaneGrid(fx: WallFixture): {
  rows: Array<{ top: number; panes: Array<{ id: string; left: number; top: number; width: number; height: number; position: string; dead: boolean }> }>;
  total: number;
} {
  const result = fx.tmux([
    "list-panes",
    "-t",
    "ufo_sighting:1",
    "-F",
    "#{pane_id}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{@ufo_position}\t#{pane_dead}\t#{@ufo_overview}",
  ]);
  const panes = result.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, left, top, width, height, position, dead, overview] = line.split("\t");
      return {
        id: id!,
        left: Number(left),
        top: Number(top),
        width: Number(width),
        height: Number(height),
        position: position ?? "",
        dead: dead === "1",
        overview: overview ?? "",
      };
    })
    .filter((pane) => pane.overview !== "dashboard");
  const byTop = new Map<number, typeof panes>();
  for (const pane of panes) {
    const row = byTop.get(pane.top) ?? [];
    row.push(pane);
    byTop.set(pane.top, row);
  }
  const rows = [...byTop.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([top, row]) => ({
      top,
      panes: row.sort((a, b) => a.left - b.left),
    }));
  return { rows, total: panes.length };
}

function gridBalanced(
  panes: Array<{ left: number; width: number; height: number }>,
): boolean {
  if (panes.length === 0) return false;
  const widths = panes.map((p) => p.width);
  const heights = panes.map((p) => p.height);
  return (
    Math.max(...widths) - Math.min(...widths) <= 1 &&
    Math.max(...heights) - Math.min(...heights) <= 1 &&
    panes.every((pane, index) => index === 0 || pane.left > panes[index - 1]!.left)
  );
}

function capacityChecks(scratch: string, impl: string, skip: boolean): void {
  if (skip) {
    check("capacity-suite", true, "skipped: --skip-capacity");
    return;
  }

  // Production-config wall: 18 missions succeed on 21:9; 19th hits the
  // global L1 ceiling (gate order: L1 -> window/layout -> runner).
  {
    const fx = makeFixture(scratch, impl, { name: "ceiling18" });
    let cleanup: CleanupResult | null = null;
    try {
      const open = fx.run(["open", "--geometry", "2560x1080"]);
      const last = launchMany(fx, 18, "Cap", "2560x1080");
      const status = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
      const extra = fx.run([
        "launch",
        "--run-id",
        "Cap19",
        "--session-id",
        "Cap19Session",
        "--geometry",
        "2560x1080",
        "--no-open",
        "--",
        "sleep",
        "60",
      ]);
      const extraDetails = asShape<WallError>(extra.json).details;
      const manifest = readManifest(fx);
      const grid = parsePaneGrid(fx);
      const gridOk =
        grid.total === 18 &&
        grid.rows.length === 3 &&
        grid.rows.every((row) => row.panes.length === 6 && gridBalanced(row.panes)) &&
        grid.rows.every((row, index) => row.panes.every((pane, i) => pane.position === `${index * 6 + i + 1}-of-18`)) &&
        grid.rows.every((row) => row.panes.every((pane) => !pane.dead));
      check(
        "capacity-production-l1-18",
        open.status === 0 &&
          last.status === 0 &&
          status?.status === "attached" &&
          status?.hatch === "open" &&
          status?.missionCount === 18 &&
          status?.capacity === 18 &&
          status?.profile === "21:9" &&
          status?.l1Missions?.ceiling === 18 &&
          status?.l1Missions?.active === 18 &&
          status?.l1Missions?.headroom === 0 &&
          status?.windows?.[0]?.capacity === 18 &&
          extra.status === 2 &&
          errorCode(extra) === "L1_CEILING_EXCEEDED" &&
          extraDetails?.ceiling === 18 &&
          extraDetails?.active === 18 &&
          extraDetails?.headroom === 0 &&
          (manifest.missions?.filter((mission) => mission.status === "running").length ?? 0) === 18,
        `status=${status?.status} hatch=${status?.hatch} missionCount=${status?.missionCount} l1=${status?.l1Missions?.ceiling}/${status?.l1Missions?.active}/${status?.l1Missions?.headroom} 19th=${extra.status}/${errorCode(extra)}/${JSON.stringify(extraDetails ?? null)} rows=${grid.rows.map((row) => row.panes.length).join("x")} gridOk=${gridOk}`,
      );
      check(
        "layout-21:9-3x6",
        gridOk,
        `panes=${grid.total} rows=${grid.rows.map((row) => row.panes.length).join("x")} rowWidths=${grid.rows.map((row) => `${Math.min(...row.panes.map((p) => p.width))}-${Math.max(...row.panes.map((p) => p.width))}`).join(",")} rowHeights=${grid.rows.map((row) => `${Math.min(...row.panes.map((p) => p.height))}-${Math.max(...row.panes.map((p) => p.height))}`).join(",")}`,
      );
    } catch (error) {
      check("capacity-production-l1-18", false, `unexpected error: ${errorMessage(error)}`);
    } finally {
      cleanup = fx.close();
      check(
        "ceiling18-cleanup",
        cleanup.socketRemoved && cleanup.dirRemoved && cleanup.leftoverPanePids.length === 0,
        `socketRemoved=${cleanup.socketRemoved} dirRemoved=${cleanup.dirRemoved} leftoverPids=${cleanup.leftoverPanePids.join(",") || "none"}`,
      );
    }
  }

  // Raised L1 ceiling (64) exposes the per-window/layout gates while staying
  // under the global runner ceiling: 21:9 cap 18, 16:9 cap 15, fleet window
  // pane ceiling 18.
  const raised = { maxConcurrentL1: 64 };
  {
    const fx = makeFixture(scratch, impl, { name: "cap-21x9-18", ...raised });
    let cleanup: CleanupResult | null = null;
    try {
      const last = launchMany(fx, 18, "Wall", "2560x1080");
      const status = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
      const extra = fx.run([
        "launch",
        "--run-id",
        "Wall19",
        "--session-id",
        "Wall19Session",
        "--geometry",
        "2560x1080",
        "--no-open",
        "--",
        "sleep",
        "60",
      ]);
      const extraDetails = asShape<WallError>(extra.json).details;
      check(
        "capacity-21:9-cap-18",
        last.status === 0 &&
          status.profile === "21:9" &&
          status.capacity === 18 &&
          status.l1Missions?.ceiling === 64 &&
          status.l1Missions?.active === 18 &&
          extra.status === 2 &&
          errorCode(extra) === "CAP_EXCEEDED" &&
          extraDetails?.profile === "21:9" &&
          extraDetails?.fleet === null &&
          extraDetails?.cap === 18,
        `active=${status.l1Missions?.active}/${status.l1Missions?.ceiling} cap=${status.capacity} 19th=${extra.status}/${errorCode(extra)}/${JSON.stringify(extraDetails ?? null)}`,
      );
    } catch (error) {
      check("capacity-21:9-cap-18", false, `unexpected error: ${errorMessage(error)}`);
    } finally {
      cleanup = fx.close();
      check(
        "cap219-cleanup",
        cleanup.socketRemoved && cleanup.dirRemoved && cleanup.leftoverPanePids.length === 0,
        `socketRemoved=${cleanup.socketRemoved} dirRemoved=${cleanup.dirRemoved} leftoverPids=${cleanup.leftoverPanePids.join(",") || "none"}`,
      );
    }
  }

  {
    const fx = makeFixture(scratch, impl, { name: "cap-16x9-15", ...raised });
    let cleanup: CleanupResult | null = null;
    try {
      const last = launchMany(fx, 15, "Wide", "1920x1080");
      const status = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
      const extra = fx.run([
        "launch",
        "--run-id",
        "Wide16",
        "--session-id",
        "Wide16Session",
        "--geometry",
        "1920x1080",
        "--no-open",
        "--",
        "sleep",
        "60",
      ]);
      const extraDetails = asShape<WallError>(extra.json).details;
      check(
        "capacity-16:9-cap-15",
        last.status === 0 &&
          status.profile === "16:9" &&
          status.capacity === 15 &&
          status.l1Missions?.active === 15 &&
          extra.status === 2 &&
          errorCode(extra) === "CAP_EXCEEDED" &&
          extraDetails?.profile === "16:9" &&
          extraDetails?.fleet === null &&
          extraDetails?.cap === 15,
        `active=${status.l1Missions?.active} cap=${status.capacity} 16th=${extra.status}/${errorCode(extra)}/${JSON.stringify(extraDetails ?? null)}`,
      );
    } catch (error) {
      check("capacity-16:9-cap-15", false, `unexpected error: ${errorMessage(error)}`);
    } finally {
      cleanup = fx.close();
      check(
        "cap169-cleanup",
        cleanup.socketRemoved && cleanup.dirRemoved && cleanup.leftoverPanePids.length === 0,
        `socketRemoved=${cleanup.socketRemoved} dirRemoved=${cleanup.dirRemoved} leftoverPids=${cleanup.leftoverPanePids.join(",") || "none"}`,
      );
    }
  }

  {
    const fx = makeFixture(scratch, impl, { name: "cap-fleet-18", ...raised });
    let cleanup: CleanupResult | null = null;
    try {
      const last = launchMany(fx, 18, "Fleet", "1920x1080", ["--fleet", "alpha"]);
      const status = asShape<WallStatus>(fx.run(["status", "--lite"]).json);
      const fleetWindow = status.windows?.find((window) => window.fleet === "alpha");
      const defaultWindow = status.windows?.find((window) => window.fleet === null);
      const extra = fx.run([
        "launch",
        "--run-id",
        "Fleet19",
        "--session-id",
        "Fleet19Session",
        "--geometry",
        "1920x1080",
        "--no-open",
        "--fleet",
        "alpha",
        "--",
        "sleep",
        "60",
      ]);
      const extraDetails = asShape<WallError>(extra.json).details;
      check(
        "capacity-fleet-windowPaneCeiling-18",
        last.status === 0 &&
          fleetWindow?.capacity === 18 &&
          fleetWindow?.activeMissions === 18 &&
          defaultWindow?.capacity === 15 &&
          defaultWindow?.activeMissions === 0 &&
          extra.status === 2 &&
          errorCode(extra) === "CAP_EXCEEDED" &&
          extraDetails?.profile === "fleet" &&
          extraDetails?.fleet === "alpha" &&
          extraDetails?.cap === 18,
        `alpha=${fleetWindow?.activeMissions}/${fleetWindow?.capacity} default=${defaultWindow?.activeMissions}/${defaultWindow?.capacity} 19th=${extra.status}/${errorCode(extra)}/${JSON.stringify(extraDetails ?? null)}`,
      );
    } catch (error) {
      check("capacity-fleet-windowPaneCeiling-18", false, `unexpected error: ${errorMessage(error)}`);
    } finally {
      cleanup = fx.close();
      check(
        "fleet-cleanup",
        cleanup.socketRemoved && cleanup.dirRemoved && cleanup.leftoverPanePids.length === 0,
        `socketRemoved=${cleanup.socketRemoved} dirRemoved=${cleanup.dirRemoved} leftoverPids=${cleanup.leftoverPanePids.join(",") || "none"}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Read-only live wall verification
// ---------------------------------------------------------------------------

function liveChecks(impl: string, liveState: string, mod: SightingModule): void {
  const manifestPath = path.join(liveState, "manifest.json");
  if (!existsSync(manifestPath)) {
    check("live-wall-manifest", false, `manifest not found: ${manifestPath}`);
    return;
  }
  const manifest = asShape<WallManifest>(JSON.parse(readFileSync(manifestPath, "utf8"))) as WallManifest;
  const liveEnv = sanitizedEnv();
  liveEnv.UFO_SIGHTING_STATE_DIR = liveState;
  // Read-only live verification must not write the shared advisory status cache.
  liveEnv.UFO_SIGHTING_STATUS_CACHE = "off";
  const statusResult = spawnResult(path.join(impl, "scripts", "ufo-sighting"), ["status", "--lite"], liveEnv, impl);
  const status = asShape<WallStatus>(statusResult.json);
  if (statusResult.status !== 0 || status.status === undefined) {
    check("live-wall-status", false, `status failed: ${describeError(statusResult)}`);
    return;
  }
  check(
    "live-wall-status",
    status.status === "attached" &&
      status.hatch === "open" &&
      status.attachedClientCount === 1 &&
      status.missionCount === 18 &&
      status.staleMissionCount === 0 &&
      status.capacity === 18 &&
      status.profile === "21:9" &&
      status.geometry?.rows === 3 &&
      status.geometry?.maxColumns === 6 &&
      status.geometry?.cap === 18 &&
      status.l1Missions?.ceiling === 18 &&
      status.l1Missions?.active === 18 &&
      status.l1Missions?.headroom === 0 &&
      status.windows?.[0]?.capacity === 18 &&
      status.wallId === manifest.wallId,
    `status=${status.status} hatch=${status.hatch} clients=${status.attachedClientCount} missions=${status.missionCount} cap=${status.capacity} profile=${status.profile} geometry=${status.geometry?.rows}x${status.geometry?.maxColumns} l1=${status.l1Missions?.ceiling}/${status.l1Missions?.active}/${status.l1Missions?.headroom} wallId=${String(status.wallId).slice(0, 8)}`,
  );

  const paneFormat = [
    "#{pane_id}",
    "#{pane_left}",
    "#{pane_top}",
    "#{pane_width}",
    "#{pane_height}",
    "#{pane_dead}",
    "#{pane_pid}",
    "#{pane_tty}",
    "#{@ufo_sighting_mission}",
    "#{@ufo_position}",
    "#{@ufo_overview}",
  ].join("\t");
  const panesResult = spawnResult("tmux", ["-f", "/dev/null", "list-panes", "-t", "ufo_sighting:1", "-F", paneFormat], liveEnv);
  if (panesResult.status !== 0) {
    check("live-walled-panes", false, `tmux list-panes failed: ${describeError(panesResult)}`);
    return;
  }
  const allPanes = panesResult.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [id, left, top, width, height, dead, pid, tty, missionId, position, overview] = line.split("\t");
      return {
        id: id!,
        left: Number(left),
        top: Number(top),
        width: Number(width),
        height: Number(height),
        dead: dead === "1",
        pid: Number(pid),
        tty: tty ?? "",
        missionId: missionId ?? "",
        position: position ?? "",
        overview: overview ?? "",
      };
    });
  const missionPanes = allPanes.filter((pane) => pane.missionId !== "");
  const overviewPanes = allPanes.filter((pane) => pane.overview === "dashboard");
  const rowsMap = new Map<number, typeof missionPanes>();
  for (const pane of missionPanes) {
    const row = rowsMap.get(pane.top) ?? [];
    row.push(pane);
    rowsMap.set(pane.top, row);
  }
  const rows = [...rowsMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([top, row]) => ({ top, panes: row.sort((a, b) => a.left - b.left) }));
  const positions = new Set(missionPanes.map((pane) => pane.position));
  const expectedPositions = Array.from({ length: 18 }, (_, i) => `${i + 1}-of-18`);
  const gridOk =
    missionPanes.length === 18 &&
    rows.length === 3 &&
    rows.every((row) => row.panes.length === 6) &&
    rows.every((row) => {
      const widths = row.panes.map((p) => p.width);
      return (
        Math.max(...widths) - Math.min(...widths) <= 1 &&
        row.panes.every((pane, i) => i === 0 || pane.left > row.panes[i - 1]!.left)
      );
    }) &&
    rows.every((row, index) =>
      index === 0 || rows[index - 1]!.panes.every((pane) => pane.top + pane.height <= row.top),
    ) &&
    expectedPositions.every((position) => positions.has(position)) &&
    allPanes.every((pane) => !pane.dead) &&
    allPanes.length === missionPanes.length + overviewPanes.length;
  check(
    "live-walled-18-pane-grid",
    gridOk,
    `missionPanes=${missionPanes.length} overview=${overviewPanes.length} totalPanes=${allPanes.length} rows=${rows.map((row) => row.panes.length).join("x")} rowTops=${rows.map((row) => row.top).join(",")} rowHeights=${rows.map((row) => `${Math.min(...row.panes.map((p) => p.height))}-${Math.max(...row.panes.map((p) => p.height))}`).join(",")} positions=${[...positions].slice(0, 2).join(",")}..${[...positions].slice(-1)[0]}`,
  );

  // Map live missions in the manifest to panes and their direct child omp process.
  const running = (manifest.missions ?? []).filter(
    (mission) => mission.status === "running" || mission.status === "starting",
  );
  const manifestByPane = new Map<string, WallMission>();
  for (const mission of running) {
    if (mission.paneId) manifestByPane.set(mission.paneId, mission);
  }
  const paneIdsMatch =
    running.length === 18 &&
    missionPanes.length === 18 &&
    missionPanes.every((pane) => manifestByPane.get(pane.id)?.id === pane.missionId);

  const psResult = spawnResult("ps", ["-eo", "pid=,ppid=,args="], liveEnv);
  const childrenByParent = new Map<number, Array<{ pid: number; args: string }>>();
  if (psResult.status === 0) {
    for (const line of psResult.stdout.split("\n")) {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (!match) continue;
      const pid = Number(match[1]);
      const ppid = Number(match[2]);
      const args = match[3]!;
      const list = childrenByParent.get(ppid) ?? [];
      list.push({ pid, args });
      childrenByParent.set(ppid, list);
    }
  }
  let exactChildren = 0;
  let ttyPanes = 0;
  let interactivePanes = 0;
  const childFailures: string[] = [];
  for (const pane of missionPanes) {
    const mission = manifestByPane.get(pane.id);
    if (!mission) {
      childFailures.push(`${pane.id}:no-manifest-row`);
      continue;
    }
    if (pane.tty.startsWith("/dev/pts/")) ttyPanes += 1;
    const argv = mission.dispatch?.argv ?? [];
    const expected = argv.join(" ");
    const children = childrenByParent.get(pane.pid) ?? [];
    const hit = children.find((child) => child.args === expected);
    if (hit) exactChildren += 1;
    else childFailures.push(`${mission.runId}:children=${children.length}`);
    const headless =
      argv.includes("-p") ||
      argv.includes("--print") ||
      argv.includes("--no-session") ||
      argv.includes("--continue") ||
      argv.some((arg, index) => arg === "--mode" && ["json", "rpc", "rpc-ui"].includes(argv[index + 1] ?? "")) ||
      argv.some((arg) => /^--mode=(json|rpc|rpc-ui)$/.test(arg));
    if (!headless && argv[0] === "omp") interactivePanes += 1;
  }
  check(
    "live-walled-18-omp-processes",
    paneIdsMatch &&
      exactChildren === 18 &&
      ttyPanes === 18 &&
      interactivePanes === 18 &&
      childFailures.length === 0,
    `paneIdMatch=${paneIdsMatch} exactOmpArgv=${exactChildren}/18 ttyPanes=${ttyPanes}/18 interactiveArgv=${interactivePanes}/18 failures=${childFailures.slice(0, 3).join(",") || "none"}`,
  );

  let preflightOk = 0;
  const preflightErrors: string[] = [];
  for (const mission of running) {
    try {
      const checked = mod.preflightArgvDispatch({
        argv: mission.dispatch?.argv ?? [],
        substrate: mission.substrate ?? "omp",
        cwd: mission.cwd ?? "",
      });
      if (checked.substrate === "omp" && checked.nativeSessionId === null) preflightOk += 1;
    } catch (error) {
      preflightErrors.push(`${mission.runId}:${thrownCode(error)}`);
    }
  }
  check(
    "live-walled-preflight-18",
    preflightOk === 18 && preflightErrors.length === 0,
    `accepted=${preflightOk}/18 errors=${preflightErrors.slice(0, 3).join(",") || "none"}`,
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<number> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (!parsed.ok) {
    if (parsed.error === "HELP") {
      console.log(USAGE);
      return 0;
    }
    console.error(`verify-wall: ${parsed.error}`);
    console.error(USAGE);
    return 2;
  }
  const options = parsed.options;
  if (!existsSync(path.join(options.impl, "scripts", "ufo-sighting.mjs"))) {
    console.error(`verify-wall: ufo-sighting implementation not found under ${options.impl}`);
    return 2;
  }
  mkdirSync(options.scratch, { recursive: true });

  // Runtime-selected --impl module: the path is a CLI argument, so a static
  // import cannot name it; its exported surface is SightingModule.
  const mod = (await import(pathToFileURL(path.join(options.impl, "scripts", "ufo-sighting.mjs")).href)) as SightingModule;

  await staticChecks(options.impl, options.scratch, mod);
  mechanicsChecks(options.scratch, options.impl);
  capacityChecks(options.scratch, options.impl, options.skipCapacity);
  if (options.live) liveChecks(options.impl, options.liveState, mod);

  const failed = checks.filter((entry) => !entry.ok);
  const report = {
    schema: "bettermux-verify-wall-v1",
    impl: options.impl,
    scratch: options.scratch,
    live: options.live,
    ok: failed.length === 0,
    total: checks.length,
    failed: failed.length,
    checks,
  };
  try {
    const outDir = path.join(REPO_ROOT, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "wall-verify.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // best-effort report file
  }
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const entry of checks) {
      console.log(`${entry.ok ? "PASS" : "FAIL"} ${entry.name}: ${entry.detail}`);
    }
    console.log(
      `\n${checks.length - failed.length}/${checks.length} checks passed${failed.length > 0 ? ` — ${failed.length} FAILED` : ""}`,
    );
  }
  return failed.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main();
}
