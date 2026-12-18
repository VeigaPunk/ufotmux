/**
 * Replay the spatial action planner's emitted argv against an isolated tmux server.
 *
 * Each invocation creates a unique child directory under `tempDir` and uses it as
 * `TMUX_TMPDIR` with a unique `-L` socket and `-f /dev/null`, stripping `TMUX` and
 * `TMUX_PANE` from the environment. The helper resets window/pane/layout/zoom and
 * copy-mode state before every case, verifies copy-mode branch/state transitions,
 * and never touches the default tmux server. Cleanup always kills the server,
 * verifies its process exited, removes the socket/run directory, and reports
 * `cleaned`.
 */
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  PaneRect,
  SpatialActionTarget,
  SpatialSnapshot,
  SpatialStick,
  SpatialTouch,
} from "../contracts.ts";
import { actionsForSnapshot } from "./actions.ts";
import type { SnapshotActionOptions } from "./actions.ts";
import { loadFixtureDir, snapshotFromFixture } from "./snapshot.ts";

export type SpatialReplayCategory =
  | "fixture"
  | "nav"
  | "dpad"
  | "stick-left-shoulder"
  | "stick-right-resize"
  | "stick-right-copy-mode"
  | "tilt"
  | "touch-token"
  | "touch-geometry"
  | "button";

export interface SpatialReplayCase {
  label: string;
  category?: SpatialReplayCategory;
  argv: string[];
}

export interface SpatialReplayFailure {
  label: string;
  argv: string[];
  status: number | null;
  stderr: string;
}

export interface SpatialReplayReport {
  ok: boolean;
  version: string;
  bin: string;
  checked: number;
  cleaned: boolean;
  failures: SpatialReplayFailure[];
}

export interface SpatialReplayOptions {
  bin: string;
  version: string;
  /** Short scratch directory; the helper creates and removes its own child under it. */
  tempDir: string;
  cases: readonly SpatialReplayCase[];
  timeoutMs?: number;
}

const MAX_SOCKET_PATH_BYTES = 107;

const FORBIDDEN_TOKENS: Readonly<Record<string, true>> = {
  "new-pane": true,
  "-d": true,
  "-S": true,
  "-C": true,
};

/** Layout names accepted by tmux 3.4; 3.7-only mirrored layouts are rejected. */
const SAFE_SELECT_LAYOUT_NAMES: Readonly<Record<string, true>> = {
  "even-horizontal": true,
  "even-vertical": true,
  "main-horizontal": true,
  "main-vertical": true,
  tiled: true,
};

function syntheticSnapshot(overrides: Partial<SpatialSnapshot> = {}): SpatialSnapshot {
  const stick = (dir = "none", magnitude = 0, x = 0, y = 0): SpatialStick => ({ dir, magnitude, x, y });
  return {
    window_ms: 200,
    transport: "usb",
    rate_hz: 250,
    reports: 50,
    pose: { pitch_deg: 0, roll_deg: 0, tilt: "flat face up" },
    nav: "none",
    dpad: "none",
    sticks: { left: stick(), right: stick() },
    touches: [],
    buttons: [],
    battery: null,
    ...overrides,
  };
}

function syntheticTouch(overrides: Partial<SpatialTouch> = {}): SpatialTouch {
  return {
    slot: 0,
    id: 1,
    raw_x: 100,
    raw_y: 100,
    norm_x: 100 / 1920,
    norm_y: 100 / 1080,
    cell_x: 0,
    cell_y: 0,
    zone: "top-left",
    ...overrides,
  };
}

/** Split a tmux command string into words, honoring quoted targets emitted by the planner. */
function splitTmuxCommand(input: string): string[] {
  const words: string[] = [];
  let current = "";
  let inWord = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote === '"') {
      if (ch === "\\" && i + 1 < input.length) {
        current += input[i + 1]!;
        i += 1;
        inWord = true;
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
        inWord = true;
      }
    } else if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
        inWord = true;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) {
        words.push(current);
        current = "";
        inWord = false;
      }
    } else {
      current += ch;
      inWord = true;
    }
  }
  if (inWord) words.push(current);
  return words;
}

function forbiddenTokenViolation(token: string): string | null {
  if (Object.hasOwn(FORBIDDEN_TOKENS, token)) return `forbidden token "${token}"`;
  // Catch clustered short options such as -dS even when the exact token is not listed.
  if (/^-[A-Za-z]+$/.test(token) && /[dSC]/.test(token.slice(1))) {
    return `forbidden flag "${token}"`;
  }
  return null;
}

function targetViolation(tokens: readonly string[]): string | null {
  let found = false;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== "-t") continue;
    found = true;
    const value = tokens[i + 1];
    if (value === undefined || value === "" || value.startsWith("-")) {
      return "-t has no explicit target value";
    }
  }
  return found ? null : "action has no explicit -t target";
}

function selectLayoutViolation(tokens: readonly string[]): string | null {
  const start = tokens.findIndex((token) => token === "select-layout" || token === "selectl");
  if (start === -1) return null;
  for (let i = start + 1; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === "-t") {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    if (!Object.hasOwn(SAFE_SELECT_LAYOUT_NAMES, token)) {
      return `invalid select-layout token "${token}"`;
    }
  }
  return null;
}

/** Extract the branch command strings from an `if-shell` argv. */
function ifShellBranches(argv: readonly string[]): string[] {
  if (argv[0] !== "if-shell" && argv[0] !== "if") return [];
  const positional: string[] = [];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-t") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1 && !/\s/.test(arg)) continue;
    positional.push(arg);
  }
  return positional.slice(1);
}

/**
 * Validate one emitted action against the cross-version replay contract: explicit
 * non-empty `-t` targets, no 3.7-only/unsafe tokens (including inside if-shell
 * branches), and only 3.4-supported select-layout names. Returns human-readable
 * violations; empty means safe to replay.
 */
export function spatialReplayViolations(argv: readonly string[]): string[] {
  if (argv.length === 0 || typeof argv[0] !== "string" || argv[0] === "") {
    return ["empty command"];
  }
  const violations: string[] = [];
  const topTarget = targetViolation(argv);
  if (topTarget !== null) violations.push(topTarget);
  for (const token of argv) {
    if (typeof token !== "string" || token === "") {
      violations.push("empty argv token");
      continue;
    }
    const forbidden = forbiddenTokenViolation(token);
    if (forbidden !== null) violations.push(forbidden);
  }
  const layout = selectLayoutViolation(argv);
  if (layout !== null) violations.push(layout);

  for (const branch of ifShellBranches(argv)) {
    const tokens = splitTmuxCommand(branch);
    if (tokens.length === 0) continue;
    const nestedTarget = targetViolation(tokens);
    if (nestedTarget !== null) violations.push(`branch ${JSON.stringify(branch)}: ${nestedTarget}`);
    for (const token of tokens) {
      const forbidden = forbiddenTokenViolation(token);
      if (forbidden !== null) violations.push(`branch ${JSON.stringify(branch)}: ${forbidden}`);
    }
    const nestedLayout = selectLayoutViolation(tokens);
    if (nestedLayout !== null) violations.push(`branch ${JSON.stringify(branch)}: ${nestedLayout}`);
  }
  return violations;
}

/** Collect representative emitted actions from real fixtures and synthetic edge snapshots. */
export async function buildSpatialReplayCases(
  target: SpatialActionTarget = { session: "main", window: "main:0" },
): Promise<SpatialReplayCase[]> {
  const cases: SpatialReplayCase[] = [];
  const seen = new Set<string>();
  const add = (
    category: SpatialReplayCategory,
    label: string,
    snapshot: SpatialSnapshot,
    opts: SnapshotActionOptions = {},
  ): void => {
    for (const action of actionsForSnapshot(snapshot, target, opts).actions) {
      const key = `${category}\u0000${JSON.stringify(action.argv)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cases.push({ label, category, argv: action.argv });
    }
  };

  const fixtureDir = loadFixtureDir();
  for (const file of readdirSync(fixtureDir).filter((name) => name.endsWith(".hex") && name !== "calibration.hex").sort()) {
    add("fixture", `fixture ${file}`, await snapshotFromFixture(join(fixtureDir, file)));
  }

  for (const nav of ["up", "down", "left", "right", "up-left", "up-right", "down-left", "down-right"]) {
    add("nav", `nav ${nav}`, syntheticSnapshot({ nav }));
  }
  for (const dpad of ["up", "down", "left", "right", "up-left", "up-right", "down-left", "down-right"]) {
    add("dpad", `dpad ${dpad}`, syntheticSnapshot({ dpad }));
  }

  const leftShoulderCases: { label: string; buttons: string[]; left: SpatialStick }[] = [
    { label: "left stick shoulder up step 1", buttons: ["shoulder.l1"], left: { dir: "up", magnitude: 0.3, x: 0, y: 0.3 } },
    { label: "left stick shoulder right step 2", buttons: ["shoulder.r1"], left: { dir: "right", magnitude: 0.5, x: 0.5, y: 0 } },
    { label: "left stick shoulder down step 3", buttons: ["shoulder.l1"], left: { dir: "down", magnitude: 0.75, x: 0, y: -0.75 } },
    { label: "left stick shoulder left step 4", buttons: ["shoulder.r1"], left: { dir: "left", magnitude: 1, x: -1, y: 0 } },
    { label: "left stick shoulder up step 5", buttons: ["shoulder.l1"], left: { dir: "up", magnitude: 1.5, x: 0, y: 1.5 } },
  ];
  for (const item of leftShoulderCases) {
    add(
      "stick-left-shoulder",
      item.label,
      syntheticSnapshot({
        buttons: item.buttons,
        sticks: { left: item.left, right: { dir: "none", magnitude: 0, x: 0, y: 0 } },
      }),
    );
  }

  const rightSticks: Record<string, SpatialStick> = {
    up: { dir: "up", magnitude: 0.5, x: 0, y: 0.5 },
    down: { dir: "down", magnitude: 0.5, x: 0, y: -0.5 },
    left: { dir: "left", magnitude: 0.5, x: -0.5, y: 0 },
    right: { dir: "right", magnitude: 0.5, x: 0.5, y: 0 },
  };
  for (const dir of ["up", "down", "left", "right"] as const) {
    add(
      "stick-right-resize",
      `right stick resize ${dir}`,
      syntheticSnapshot({
        sticks: { left: { dir: "none", magnitude: 0, x: 0, y: 0 }, right: rightSticks[dir]! },
      }),
    );
  }
  for (const dir of ["up", "down"] as const) {
    add(
      "stick-right-copy-mode",
      `right stick copy scroll ${dir}`,
      syntheticSnapshot({
        sticks: { left: { dir: "none", magnitude: 0, x: 0, y: 0 }, right: rightSticks[dir]! },
      }),
      { inCopyMode: true },
    );
  }

  for (const [label, pitch_deg, roll_deg, tilt] of [
    ["nose-up", 60, 0, "nose up 60 deg"],
    ["nose-down", -60, 0, "nose down 60 deg"],
    ["tilted-left", 0, -45, "tilted left 45 deg"],
    ["tilted-right", 0, 45, "tilted right 45 deg"],
    ["on-side", 0, 120, "on its side 120 deg"],
    ["upside-down", -180, 180, "upside down"],
  ] as const) {
    add("tilt", `tilt ${label}`, syntheticSnapshot({ pose: { pitch_deg, roll_deg, tilt } }));
  }

  for (const [zone, cell_x, cell_y] of [
    ["top-left", 0, 0],
    ["top", 1, 0],
    ["top-right", 2, 0],
    ["left", 0, 1],
    ["center", 1, 1],
    ["right", 2, 1],
    ["bottom-left", 0, 2],
    ["bottom", 1, 2],
    ["bottom-right", 2, 2],
  ] as const) {
    add("touch-token", `touch ${zone}`, syntheticSnapshot({ touches: [syntheticTouch({ zone, cell_x, cell_y })] }));
  }
  // Matches the live `main:0` tiled layout (3 panes: %0 top-left, %2 top-right, %3 bottom).
  const paneRects: PaneRect[] = [
    { id: "%0", left: 0, top: 0, width: 59, height: 19 },
    { id: "%2", left: 60, top: 0, width: 60, height: 19 },
    { id: "%3", left: 0, top: 20, width: 120, height: 20 },
  ];
  for (const [zone, cell_x, cell_y] of [
    ["top-left", 0, 0],
    ["top", 1, 0],
    ["top-right", 2, 0],
    ["left", 0, 1],
    ["center", 1, 1],
    ["right", 2, 1],
    ["bottom-left", 0, 2],
    ["bottom", 1, 2],
    ["bottom-right", 2, 2],
  ] as const) {
    add("touch-geometry", `touch geometry ${zone}`, syntheticSnapshot({ touches: [syntheticTouch({ zone, cell_x, cell_y })] }), {
      paneRects,
      windowSize: { width: 120, height: 40 },
    });
  }

  for (const button of [
    "dpad.up",
    "dpad.down",
    "dpad.left",
    "dpad.right",
    "shoulder.l1",
    "shoulder.r1",
    "stick.l3",
    "touchpad.click",
    "face.bottom",
    "face.right",
    "face.left",
    "face.top",
  ]) {
    add("button", `button ${button}`, syntheticSnapshot({ buttons: [button] }));
  }

  return cases;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    return code !== "ESRCH";
  }
}

/** Execute every case's argv on an isolated tmux server and record failures. */
export function replaySpatialCommands(opts: SpatialReplayOptions): SpatialReplayReport {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  mkdirSync(opts.tempDir, { recursive: true });
  const runDir = mkdtempSync(join(opts.tempDir, "r"));
  const runName = basename(runDir);
  const socket = `s-${runName.slice(1, 5)}`;
  const socketPath = join(runDir, `tmux-${uid}`, socket);
  if (Buffer.byteLength(socketPath, "utf8") > MAX_SOCKET_PATH_BYTES) {
    rmSync(runDir, { recursive: true, force: true });
    throw new Error(`spatial replay socket path exceeds ${MAX_SOCKET_PATH_BYTES} bytes: ${socketPath}`);
  }

  const env: Record<string, string | undefined> = { ...process.env, TMUX_TMPDIR: runDir };
  delete env.TMUX;
  delete env.TMUX_PANE;
  const timeoutMs = opts.timeoutMs ?? 3000;
  const failures: SpatialReplayFailure[] = [];
  let checked = 0;
  let cleaned = false;

  const tm = (args: string[], limitMs = timeoutMs): SpawnSyncReturns<string> =>
    spawnSync(opts.bin, ["-L", socket, "-f", "/dev/null", ...args], {
      env,
      encoding: "utf8",
      timeout: limitMs,
    });
  const fail = (label: string, argv: string[], result: SpawnSyncReturns<string>): void => {
    failures.push({
      label,
      argv,
      status: result.status,
      stderr: (result.stderr ?? "").trim() || (result.error?.message ?? ""),
    });
  };
  const failState = (label: string, argv: string[], detail: string): void => {
    failures.push({ label, argv, status: null, stderr: detail });
  };
  const runRequired = (label: string, args: string[]): boolean => {
    const result = tm(args);
    if (result.status !== 0) {
      fail(label, args, result);
      return false;
    }
    return true;
  };
  const queryState = (
    target: string,
    format: string,
  ): { ok: boolean; value: string; result: SpawnSyncReturns<string> } => {
    const result = tm(["display-message", "-p", "-t", target, format], Math.min(timeoutMs, 1500));
    return { ok: result.status === 0, value: result.stdout.trim(), result };
  };
  const stateMatches = (
    item: SpatialReplayCase,
    target: string,
    format: string,
    expected: string,
    phase: string,
  ): boolean => {
    const state = queryState(target, format);
    if (!state.ok) {
      fail(`${item.label} (${phase})`, item.argv, state.result);
      return false;
    }
    if (state.value !== expected) {
      failState(
        `${item.label} (${phase})`,
        item.argv,
        `expected ${format}=${expected}, got ${state.value === "" ? "<empty>" : state.value}`,
      );
      return false;
    }
    return true;
  };

  let serverStarted = false;
  let serverPid: number | null = null;

  try {
    const start = tm(["new-session", "-d", "-s", "main", "-x", "120", "-y", "40"]);
    if (start.status !== 0) {
      fail("server setup", ["new-session", "-d", "-s", "main", "-x", "120", "-y", "40"], start);
    } else {
      serverStarted = true;
      const pidResult = tm(["display-message", "-p", "-t", "main:0", "#{pid}"]);
      const pidText = pidResult.stdout.trim();
      if (pidResult.status !== 0 || !/^\d+$/.test(pidText)) {
        fail("server setup", ["display-message", "-p", "-t", "main:0", "#{pid}"], pidResult);
      } else {
        serverPid = Number(pidText);
      }
    }

    let ready = serverStarted && serverPid !== null;
    const setup: string[][] = [
      ["new-window", "-t", "main:1"],
      ["select-window", "-t", "main:0"],
      ["split-window", "-h", "-t", "main:0"],
      ["split-window", "-v", "-t", "main:0"],
    ];
    if (ready) {
      for (const args of setup) {
        const result = tm(args);
        if (result.status !== 0) {
          fail("server setup", args, result);
          ready = false;
          break;
        }
      }
    }

    if (ready) {
      for (const item of opts.cases) {
        const violations = spatialReplayViolations(item.argv);
        if (violations.length > 0) {
          failures.push({
            label: `${item.label} (invariant)`,
            argv: item.argv,
            status: null,
            stderr: violations.join("; "),
          });
          continue;
        }
        checked += 1;

        if (
          !runRequired(`${item.label} (reset window)`, ["select-window", "-t", "main:0"]) ||
          !runRequired(`${item.label} (reset copy-mode)`, ["copy-mode", "-q", "-t", "main:0"]) ||
          !runRequired(`${item.label} (reset active pane)`, ["select-pane", "-t", "%0"]) ||
          !runRequired(`${item.label} (reset pane copy-mode)`, ["copy-mode", "-q", "-t", "%0"])
        ) {
          continue;
        }
        const zoom = queryState("main:0", "#{window_zoomed_flag}");
        if (!zoom.ok) {
          fail(`${item.label} (reset zoom inspect)`, item.argv, zoom.result);
          continue;
        }
        if (zoom.value !== "0") {
          if (!runRequired(`${item.label} (reset zoom)`, ["resize-pane", "-Z", "-t", "main:0"])) continue;
        }
        if (!runRequired(`${item.label} (reset layout)`, ["select-layout", "-t", "main:0", "tiled"])) continue;

        const tIndex = item.argv.indexOf("-t");
        const target = tIndex >= 0 ? item.argv[tIndex + 1] : undefined;
        if (target === undefined || target === "") continue;
        const command = item.argv[0]!;

        if (command === "if-shell" || command === "if") {
          // First run: pane not in copy mode, so the false branch (copy-mode) must execute.
          if (!stateMatches(item, target, "#{pane_in_mode}", "0", "before if-shell")) continue;
          const first = tm(item.argv);
          if (first.status !== 0) {
            fail(item.label, item.argv, first);
            continue;
          }
          if (!stateMatches(item, target, "#{pane_in_mode}", "1", "after if-shell false branch")) continue;
          // Second run: pane now in copy mode, so the true branch (send-keys -X) must execute.
          const second = tm(item.argv);
          if (second.status !== 0) {
            fail(`${item.label} (second run)`, item.argv, second);
            continue;
          }
          stateMatches(item, target, "#{pane_in_mode}", "1", "after if-shell true branch");
          continue;
        }

        if (command === "send-keys" && item.argv.includes("-X")) {
          if (!runRequired(`${item.label} (enter copy-mode)`, ["copy-mode", "-t", target])) continue;
          if (!stateMatches(item, target, "#{pane_in_mode}", "1", "after enter copy-mode")) continue;
          const result = tm(item.argv);
          if (result.status !== 0) {
            fail(item.label, item.argv, result);
            continue;
          }
          stateMatches(item, target, "#{pane_in_mode}", "1", "after copy-mode scroll");
          continue;
        }

        if (command === "copy-mode" && item.argv.includes("-q")) {
          if (!runRequired(`${item.label} (enter copy-mode for exit)`, ["copy-mode", "-t", target])) continue;
          if (!stateMatches(item, target, "#{pane_in_mode}", "1", "before copy-mode exit")) continue;
          const result = tm(item.argv);
          if (result.status !== 0) {
            fail(item.label, item.argv, result);
            continue;
          }
          stateMatches(item, target, "#{pane_in_mode}", "0", "after copy-mode exit");
          continue;
        }

        if (command === "copy-mode") {
          const result = tm(item.argv);
          if (result.status !== 0) {
            fail(item.label, item.argv, result);
            continue;
          }
          stateMatches(item, target, "#{pane_in_mode}", "1", "after copy-mode enter");
          continue;
        }

        const result = tm(item.argv);
        if (result.status !== 0) {
          fail(item.label, item.argv, result);
          continue;
        }
        if (command === "resize-pane" && item.argv.includes("-Z")) {
          stateMatches(item, target, "#{window_zoomed_flag}", "1", "after resize-pane -Z");
        }
      }
    }
  } finally {
    try {
      tm(["kill-server"], Math.min(timeoutMs, 1500));
    } catch {
      // Server may already be gone; cleanup continues.
    }
    let serverGone = false;
    const deadline = Date.now() + Math.min(timeoutMs, 2000);
    while (true) {
      const probe = tm(["list-sessions"], Math.min(timeoutMs, 500));
      const reachable = probe.status === 0;
      const alive = serverPid !== null && processAlive(serverPid);
      if (!reachable && !alive) {
        serverGone = true;
        break;
      }
      if (Date.now() >= deadline) break;
      sleepSync(20);
    }
    if (serverStarted && serverPid === null) serverGone = false;
    if (!serverGone && serverPid !== null && processAlive(serverPid)) {
      try {
        process.kill(serverPid, "SIGTERM");
      } catch {
        // Ignore; final process probe below decides cleaned.
      }
      const sigDeadline = Date.now() + 500;
      while (Date.now() < sigDeadline) {
        if (!processAlive(serverPid)) {
          serverGone = true;
          break;
        }
        sleepSync(20);
      }
    }
    try {
      rmSync(socketPath, { force: true });
      rmSync(runDir, { recursive: true, force: true });
    } catch {
      // Reported through `cleaned` below.
    }
    cleaned = serverGone && !existsSync(socketPath) && !existsSync(runDir);
  }

  return {
    ok: failures.length === 0 && cleaned,
    version: opts.version,
    bin: opts.bin,
    checked,
    cleaned,
    failures,
  };
}
