/**
 * Reusable live probe for the rosebutton localhost bridge.
 *
 * Boots a configured bettermux tmux server on an isolated `-L` socket, launches
 * rosebutton's bridge against it with a scratch bearer token, exercises the
 * auth/health/clock/dictionary endpoints over loopback, validates every value
 * against the live tmux dictionary, and always cleans up bridge, tmux server,
 * socket and scratch files.
 */
import { execFile, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { normalizeBindingKey } from "../bootstrap/bindings.ts";
import { renderConfig } from "../bootstrap/config.ts";
import type { DictionarySummary, TmuxProbeRaw } from "../contracts.ts";
import { siblingDir } from "../paths.ts";
import { deriveCapabilities } from "../tmux/capabilities.ts";
import { parseDictionary } from "../tmux/dictionary.ts";
import { probeTmux } from "../tmux/probe.ts";

export interface BridgeHealth {
  ok: boolean;
  service: string;
  version: number;
  cdpUrl: string;
  evdev: { enabled: boolean; discoveryError: string | null; devices: unknown[] };
  sessions: number;
}

export interface BridgeClock {
  monoUs: number;
  realtimeUs: number;
  evdevClock: string;
  monotonicSource: string;
  realtimeSource: string;
}

export interface BridgeDictionaryError {
  section: string;
  message: string;
  code: string | number | null;
  signal: string | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

export interface BridgeDictionarySections {
  version: string;
  prefix: string;
  prefix2: string;
  listKeys: string;
  listCommands: string;
}

export interface BridgeDictionaryResponse {
  sections: BridgeDictionarySections;
  errors: BridgeDictionaryError[];
  usedProbe: boolean;
  probeSocket: string | null;
}

export interface BridgeProbeOptions {
  tmuxBin?: string;
  tmpdir?: string;
  socket?: string;
  nodeBin?: string;
  timeoutMs?: number;
}

export interface BridgeCleanupResult {
  bridgeExited: boolean;
  portClosed: boolean;
  tmuxServerGone: boolean;
  socketRemoved: boolean;
  filesRemoved: boolean;
  cleaned: boolean;
}

export interface BridgeCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface BridgeProbeResult {
  ok: boolean;
  service: "rosebutton-bridge";
  bridge_version: string;
  prefix: string;
  prefix2: string;
  listKeysLines: number;
  listCommandsLines: number;
  bettermux_bindings: number;
  bindingErrors: number;
  issueCount: number;
  errors: BridgeDictionaryError[];
  usedProbe: boolean;
  probeSocket: string | null;
  unauth_health_http: number;
  health: BridgeHealth;
  clock: BridgeClock;
  dictionary: BridgeDictionaryResponse;
  dictionarySummary: DictionarySummary;
  expected: { bettermux: number; prefixEntry: string | null };
  cleanup: BridgeCleanupResult;
  checks: BridgeCheck[];
}

type Env = Record<string, string | undefined>;

const MAX_TMUX_TMPDIR_BYTES = 90;
const MAX_SOCKET_PATH_BYTES = 107;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_CAPTURED_OUTPUT = 16 * 1024;
const SOCKET_NAME_RE = /^[A-Za-z0-9_-]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const FNM_NODE = join(homedir(), ".local/share/fnm/aliases/default/bin/node");

function sleep(ms: number): Promise<void> {
  const { promise, resolve: resolvePromise } = Promise.withResolvers<void>();
  setTimeout(resolvePromise, ms);
  return promise;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sanitizeText(text: string, secret: string): string {
  if (secret === "") return text;
  return text.split(secret).join("[redacted]");
}

function limitText(text: string, max = 400): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function appendCapped(current: string, chunk: string, max: number): string {
  const next = current + chunk;
  return next.length <= max ? next : next.slice(next.length - max);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined;
    return code !== "ESRCH";
  }
}

function errorCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return undefined;
  return "code" in error ? error.code : undefined;
}

function resolveNodeBin(option: string | undefined): string {
  if (option !== undefined && option.trim() !== "") return option.trim();
  const fromEnv = process.env.BETTERMUX_NODE_BIN;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return fromEnv.trim();
  if (existsSync(FNM_NODE)) return FNM_NODE;
  const versions: Record<string, string | undefined> = process.versions;
  return typeof versions.bun === "string" ? "node" : process.execPath;
}

function resolveExecutable(bin: string): string {
  if (isAbsolute(bin)) return bin;
  if (bin.includes("/")) return resolve(bin);
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (dir === "") continue;
    const candidate = join(dir, bin);
    if (existsSync(candidate)) return candidate;
  }
  return resolve(bin);
}

function runCapture(
  bin: string,
  args: string[],
  env: Env,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  const { promise, resolve: resolvePromise, reject: rejectPromise } = Promise.withResolvers<{
    stdout: string;
    stderr: string;
  }>();
  execFile(
    bin,
    args,
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env, windowsHide: true },
    (error, stdout, stderr) => {
      if (error !== null) {
        const stderrText = typeof stderr === "string" ? stderr.trim() : "";
        const message = stderrText !== "" ? stderrText : error.message;
        rejectPromise(new Error(`${bin} ${args.join(" ")} failed: ${message}`));
        return;
      }
      resolvePromise({
        stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
        stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
      });
    },
  );
  return promise;
}

function countNonEmptyLines(text: string): number {
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() !== "") count += 1;
  }
  return count;
}

function stripKeyQuotes(token: string): string {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if (first === '"' && last === '"') return token.slice(1, -1).replace(/\\(["\\])/g, "$1");
    if (first === "'" && last === "'") return token.slice(1, -1);
  }
  return token;
}

function extractExpected(lines: readonly string[]): { bettermux: number; prefixEntry: string | null } {
  let bettermux = 0;
  let prefixEntry: string | null = null;
  const tableRe = /^bind-key\s+(?:-r\s+)?-T\s+bettermux\s+/;
  const entryRe =
    /^bind-key\s+-T\s+prefix\s+("(?:[^"\\]|\\.)*"|'[^']*'|\S+)\s+switch-client\s+-T\s+bettermux\s*$/;
  for (const line of lines) {
    if (tableRe.test(line)) bettermux += 1;
    const match = entryRe.exec(line);
    if (match !== null) prefixEntry = stripKeyQuotes(match[1]!);
  }
  return { bettermux, prefixEntry };
}

function extractBridgeUrl(stdout: string): URL | null {
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^rosebutton bridge:\s*(.*)$/.exec(line);
    if (match === null) continue;
    const value = match[1]!.trim();
    if (value === "") continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("bridge printed an invalid URL");
    }
    if (
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      url.port === "" ||
      url.origin !== value
    ) {
      throw new Error(
        `bridge URL must be exactly http://127.0.0.1:<port> (got protocol=${url.protocol} host=${url.hostname})`,
      );
    }
    const port = Number.parseInt(url.port, 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error("bridge printed an invalid port");
    }
    return url;
  }
  return null;
}

function isDictionaryError(value: unknown): value is BridgeDictionaryError {
  return (
    isRecord(value) &&
    typeof value.section === "string" &&
    typeof value.message === "string" &&
    (value.code === null || typeof value.code === "string" || typeof value.code === "number") &&
    (value.signal === null || typeof value.signal === "string") &&
    typeof value.timedOut === "boolean" &&
    typeof value.stdout === "string" &&
    typeof value.stderr === "string"
  );
}

async function tcpAccepts(port: number, timeoutMs: number): Promise<boolean> {
  const { promise, resolve: resolvePromise } = Promise.withResolvers<boolean>();
  const socket = createConnection({ host: "127.0.0.1", port });
  let settled = false;
  const finish = (value: boolean): void => {
    if (settled) return;
    settled = true;
    socket.destroy();
    resolvePromise(value);
  };
  socket.setTimeout(timeoutMs);
  socket.once("connect", () => finish(true));
  socket.once("timeout", () => finish(false));
  socket.once("error", () => finish(false));
  return promise;
}

async function waitForPortClosed(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (!(await tcpAccepts(port, 250))) return true;
    if (Date.now() >= deadline) return false;
    await sleep(30);
  }
}

async function waitForProcessGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (processAlive(pid)) {
    if (Date.now() >= deadline) return false;
    await sleep(25);
  }
  return true;
}

async function waitForTmuxServerGone(
  bin: string,
  socketName: string,
  env: Env,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await runCapture(bin, ["-L", socketName, "-f", "/dev/null", "list-sessions"], env, 500);
    } catch {
      return true;
    }
    if (Date.now() >= deadline) return false;
    await sleep(30);
  }
}

/**
 * Equivalent of probeTmux used only when the caller's tmpdir is too deep for
 * probeTmux's own `bm-<pid>-<xx>` socket name (its socket path exceeds 107
 * bytes while our shorter name still fits inside the same TMUX_TMPDIR budget).
 * Collects the same raw sections on an isolated `-f /dev/null` server and
 * always kills it and unlinks its socket.
 */
async function probeEquivalent(
  tmuxBin: string,
  tmpdir: string,
  realTmpdir: string,
  uid: number,
  timeoutMs: number,
): Promise<TmuxProbeRaw> {
  const socketName = `bp-${process.pid.toString(36)}-${randomBytes(4).toString("hex")}`;
  const env: Env = { ...process.env, TMUX_TMPDIR: tmpdir };
  delete env.TMUX;
  delete env.TMUX_PANE;
  const tmuxArgs = (...args: string[]) => ["-L", socketName, "-f", "/dev/null", ...args];
  const socketPaths = [...new Set([join(tmpdir, `tmux-${uid}`, socketName), join(realTmpdir, `tmux-${uid}`, socketName)])];

  let raw: TmuxProbeRaw | undefined;
  let serverStarted = false;
  let serverPid: number | null = null;
  let cleaned = true;
  try {
    const version = (await runCapture(tmuxBin, ["-V"], env, timeoutMs)).stdout.trim();
    serverStarted = true;
    await runCapture(
      tmuxBin,
      tmuxArgs("new-session", "-d", "-x", "80", "-y", "24", "-s", "bettermux-probe"),
      env,
      timeoutMs,
    );
    try {
      const pidOut = (await runCapture(tmuxBin, tmuxArgs("display-message", "-p", "#{pid}"), env, timeoutMs)).stdout.trim();
      if (/^\d+$/.test(pidOut)) serverPid = Number.parseInt(pidOut, 10);
    } catch {
      serverPid = null;
    }
    const [optionsGlobal, optionsWindow, optionsServer, commands, listKeys] = await Promise.all([
      runCapture(tmuxBin, tmuxArgs("show-options", "-g"), env, timeoutMs).then((r) => r.stdout),
      runCapture(tmuxBin, tmuxArgs("show-options", "-gw"), env, timeoutMs).then((r) => r.stdout),
      runCapture(tmuxBin, tmuxArgs("show-options", "-gs"), env, timeoutMs).then((r) => r.stdout),
      runCapture(tmuxBin, tmuxArgs("list-commands"), env, timeoutMs).then((r) => r.stdout),
      runCapture(tmuxBin, tmuxArgs("list-keys"), env, timeoutMs).then((r) => r.stdout),
    ]);
    raw = {
      version,
      optionsGlobal,
      optionsWindow,
      optionsServer,
      commands,
      listKeys,
      decrqssReplyHex: "",
      decrqm12ReplyHex: "",
    };
  } finally {
    if (serverStarted) {
      try {
        await runCapture(tmuxBin, tmuxArgs("kill-server"), env, 1500);
      } catch {
        // Server may already be gone.
      }
      if (!(await waitForTmuxServerGone(tmuxBin, socketName, env, 2000))) cleaned = false;
      if (serverPid !== null && !(await waitForProcessGone(serverPid, 800))) cleaned = false;
    }
    for (const socketPath of socketPaths) {
      try {
        unlinkSync(socketPath);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") cleaned = false;
      }
    }
    if (socketPaths.some((socketPath) => existsSync(socketPath))) cleaned = false;
  }
  if (raw === undefined) throw new Error("equivalent tmux probe failed to collect data");
  if (!cleaned) throw new Error("equivalent tmux probe did not clean up its isolated server");
  return raw;
}

interface CleanupState {
  tmuxBin: string;
  socketName: string;
  socketPaths: string[];
  tmuxEnv: Env | null;
  tmuxStarted: boolean;
  serverPid: number | null;
  child: ChildProcess | null;
  childExited: boolean;
  waitChildExit: (timeoutMs: number) => Promise<boolean>;
  port: number | null;
  tokenPath: string | null;
  confPath: string | null;
  shimDir: string | null;
  homeDir: string | null;
}

async function cleanupBridge(state: CleanupState): Promise<BridgeCleanupResult> {
  let bridgeExited = true;
  const child = state.child;
  if (child !== null && child.pid !== undefined) {
    if (!state.childExited && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Process may have exited between the check and the signal.
      }
    }
    let exited = await state.waitChildExit(2500);
    if (!exited) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      exited = await state.waitChildExit(1000);
    }
    bridgeExited = exited && !processAlive(child.pid);
  }

  const portClosed = state.port === null ? true : await waitForPortClosed(state.port, 3000);

  let tmuxServerGone = true;
  if (state.tmuxStarted && state.tmuxEnv !== null) {
    try {
      await runCapture(
        state.tmuxBin,
        ["-L", state.socketName, "-f", "/dev/null", "kill-server"],
        state.tmuxEnv,
        1500,
      );
    } catch {
      // Server may already be gone or never fully started.
    }
    let gone = await waitForTmuxServerGone(state.tmuxBin, state.socketName, state.tmuxEnv, 2500);
    if (gone && state.serverPid !== null) {
      gone = await waitForProcessGone(state.serverPid, 1000);
    }
    tmuxServerGone = gone;
  }

  let socketOk = true;
  for (const socketPath of state.socketPaths) {
    try {
      unlinkSync(socketPath);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") socketOk = false;
    }
  }
  const socketRemoved = socketOk && state.socketPaths.every((socketPath) => !existsSync(socketPath));
  // Best-effort removal of the now-empty tmux-<uid> directory; leave non-empty dirs alone.
  for (const dir of new Set(state.socketPaths.map((socketPath) => join(socketPath, "..")))) {
    try {
      rmdirSync(dir);
    } catch {
      // Missing or non-empty (e.g. concurrent sockets) — harmless.
    }
  }

  let filesOk = true;
  for (const file of [state.tokenPath, state.confPath]) {
    if (file === null) continue;
    try {
      rmSync(file, { force: true });
    } catch {
      filesOk = false;
    }
  }
  for (const dir of [state.shimDir, state.homeDir]) {
    if (dir === null) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      filesOk = false;
    }
  }
  const filesGone = [state.tokenPath, state.confPath, state.shimDir, state.homeDir].every(
    (path) => path === null || !existsSync(path),
  );
  const filesRemoved = filesOk && filesGone;

  const cleaned = bridgeExited && portClosed && tmuxServerGone && socketRemoved && filesRemoved;
  return { bridgeExited, portClosed, tmuxServerGone, socketRemoved, filesRemoved, cleaned };
}

function cleanupDetail(cleanup: BridgeCleanupResult): string {
  return [
    `bridgeExited=${cleanup.bridgeExited}`,
    `portClosed=${cleanup.portClosed}`,
    `tmuxServerGone=${cleanup.tmuxServerGone}`,
    `socketRemoved=${cleanup.socketRemoved}`,
    `filesRemoved=${cleanup.filesRemoved}`,
  ].join(" ");
}

/**
 * Adapt a bridge `/tmux/dictionary` response to the raw tmux probe shape and
 * parse it with the shared dictionary parser. Rejects empty sections explicitly
 * (the parser alone can succeed on empty text) and never mutates `response`.
 */
export async function parseBridgeDictionary(
  response: BridgeDictionaryResponse,
): Promise<{ summary: DictionarySummary; bettermuxBindings: number }> {
  if (!isRecord(response)) throw new Error("bridge dictionary response is not an object");
  const sections = response.sections;
  if (!isRecord(sections)) throw new Error("bridge dictionary response has no sections");
  const { version, prefix, prefix2, listKeys, listCommands } = sections;
  if (
    typeof version !== "string" ||
    typeof prefix !== "string" ||
    typeof prefix2 !== "string" ||
    typeof listKeys !== "string" ||
    typeof listCommands !== "string"
  ) {
    throw new Error("bridge dictionary sections must be strings");
  }
  if (listKeys.trim() === "") throw new Error("bridge dictionary listKeys is empty");
  if (listCommands.trim() === "") throw new Error("bridge dictionary listCommands is empty");

  const raw: TmuxProbeRaw = {
    version,
    optionsGlobal: "",
    optionsWindow: "",
    optionsServer: "",
    commands: listCommands,
    listKeys,
    decrqssReplyHex: "",
    decrqm12ReplyHex: "",
    prefix,
    prefix2,
  };
  const summary = await parseDictionary(raw);
  const bettermuxBindings = summary.tables["bettermux"] ?? 0;
  return { summary, bettermuxBindings };
}

/**
 * Run the full live bridge probe. Always cleans up bridge, tmux server, socket
 * and scratch files, including on failure.
 */
export async function runBridgeProbe(options: BridgeProbeOptions = {}): Promise<BridgeProbeResult> {
  const tmuxBin = options.tmuxBin ?? "tmux";
  const tmpdirInput = options.tmpdir ?? join(process.cwd(), "out", "bridge-tmp");
  if (!isAbsolute(tmpdirInput)) throw new Error(`tmpdir must be an absolute path: ${tmpdirInput}`);
  const tmpdir = resolve(tmpdirInput);
  mkdirSync(tmpdir, { recursive: true });
  if (!statSync(tmpdir).isDirectory()) throw new Error(`tmpdir is not a directory: ${tmpdir}`);
  const realTmpdir = realpathSync(tmpdir);

  for (const root of [tmpdir, realTmpdir]) {
    const preview = join(root, `tmux-${process.pid}-zz`);
    const bytes = Buffer.byteLength(preview, "utf8");
    if (bytes > MAX_TMUX_TMPDIR_BYTES) {
      throw new Error(
        `TMUX_TMPDIR path would be ${bytes} bytes, exceeding the ${MAX_TMUX_TMPDIR_BYTES}-byte probe budget: ${root}`,
      );
    }
  }

  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const socketPathsFor = (name: string): string[] => [
    ...new Set([join(tmpdir, `tmux-${uid}`, name), join(realTmpdir, `tmux-${uid}`, name)]),
  ];

  let socketName = "";
  if (options.socket !== undefined) {
    if (!SOCKET_NAME_RE.test(options.socket)) {
      throw new Error(`socket name must match [A-Za-z0-9_-]+: ${options.socket}`);
    }
    const paths = socketPathsFor(options.socket);
    for (const socketPath of paths) {
      const bytes = Buffer.byteLength(socketPath, "utf8");
      if (bytes > MAX_SOCKET_PATH_BYTES) {
        throw new Error(
          `tmux socket path is ${bytes} bytes, exceeding the ${MAX_SOCKET_PATH_BYTES}-byte limit: ${socketPath}`,
        );
      }
      if (existsSync(socketPath)) throw new Error(`tmux socket already exists: ${socketPath}`);
    }
    socketName = options.socket;
  } else {
    for (let attempt = 0; attempt < 16 && socketName === ""; attempt += 1) {
      const candidate = `bm-${process.pid.toString(36)}-${randomBytes(4).toString("hex")}`;
      const paths = socketPathsFor(candidate);
      const overBudget = paths.find((p) => Buffer.byteLength(p, "utf8") > MAX_SOCKET_PATH_BYTES);
      if (overBudget !== undefined) {
        throw new Error(
          `tmux socket path is ${Buffer.byteLength(overBudget, "utf8")} bytes, exceeding the ${MAX_SOCKET_PATH_BYTES}-byte limit: ${overBudget}`,
        );
      }
      if (!paths.some((p) => existsSync(p))) socketName = candidate;
    }
    if (socketName === "") throw new Error(`could not choose a unique tmux socket name under ${tmpdir}`);
  }
  const socketPaths = socketPathsFor(socketName);

  const nodeBin = resolveNodeBin(options.nodeBin);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`timeoutMs must be a positive finite number: ${timeoutMs}`);
  }
  const rosebuttonDir = siblingDir("rosebutton");
  const bridgeScript = join(rosebuttonDir, "bridge", "server.mjs");
  if (!existsSync(bridgeScript)) throw new Error(`rosebutton bridge script not found: ${bridgeScript}`);

  const probeSocketFits = [tmpdir, realTmpdir].every((root) => {
    const probeSocketPath = join(root, `tmux-${process.pid}-zz`, `tmux-${uid}`, `bm-${process.pid}-zz`);
    return Buffer.byteLength(probeSocketPath, "utf8") <= MAX_SOCKET_PATH_BYTES;
  });

  const state: CleanupState = {
    tmuxBin,
    socketName,
    socketPaths,
    tmuxEnv: null,
    tmuxStarted: false,
    serverPid: null,
    child: null,
    childExited: false,
    waitChildExit: async () => false,
    port: null,
    tokenPath: null,
    confPath: null,
    shimDir: null,
    homeDir: null,
  };

  let token = "";
  let thrownError: unknown = null;
  let checks: BridgeCheck[] = [];
  let pending: Omit<BridgeProbeResult, "cleanup" | "ok"> | null = null;
  let cleanupResult: BridgeCleanupResult | null = null;

  const check = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };

  try {
    let probeRaw: TmuxProbeRaw;
    if (probeSocketFits) {
      const probed = await probeTmux(tmuxBin, { tempDir: tmpdir });
      if (!probed.cleaned) throw new Error("probeTmux did not clean up its temporary tmux server");
      probeRaw = probed.raw;
    } else {
      probeRaw = await probeEquivalent(tmuxBin, tmpdir, realTmpdir, uid, Math.min(timeoutMs, 10000));
    }
    const liveSummary = await parseDictionary(probeRaw);
    const capabilities = deriveCapabilities(probeRaw, liveSummary);
    const config = renderConfig({
      capabilities,
      dictionary: liveSummary,
      themeLines: [],
      optionLines: [],
    });
    const expected = extractExpected(config.lines);

    const runId = `${process.pid}-${randomBytes(4).toString("hex")}`;
    const confPath = join(tmpdir, `bettermux-${runId}.conf`);
    writeFileSync(confPath, config.conf, { encoding: "utf8", mode: 0o600 });
    chmodSync(confPath, 0o600);
    state.confPath = confPath;

    const tmuxEnv: Env = { ...process.env, TMUX_TMPDIR: tmpdir };
    delete tmuxEnv.TMUX;
    delete tmuxEnv.TMUX_PANE;
    state.tmuxEnv = tmuxEnv;
    const startupTimeout = Math.min(Math.max(timeoutMs, 5000), 20000);
    state.tmuxStarted = true;
    await runCapture(
      tmuxBin,
      ["-L", socketName, "-f", confPath, "new-session", "-d", "-s", "bettermux-bridge"],
      tmuxEnv,
      startupTimeout,
    );
    try {
      const pidOut = (
        await runCapture(tmuxBin, ["-L", socketName, "display-message", "-p", "#{pid}"], tmuxEnv, startupTimeout)
      ).stdout.trim();
      if (/^\d+$/.test(pidOut)) state.serverPid = Number.parseInt(pidOut, 10);
    } catch {
      state.serverPid = null;
    }

    const shimDir = join(tmpdir, `bin-${runId}`);
    const homeDir = join(tmpdir, `home-${runId}`);
    mkdirSync(shimDir);
    mkdirSync(join(homeDir, ".config"), { recursive: true });
    state.shimDir = shimDir;
    state.homeDir = homeDir;
    symlinkSync(resolveExecutable(tmuxBin), join(shimDir, "tmux"));

    const tokenPath = join(tmpdir, `token-${runId}`);
    state.tokenPath = tokenPath;
    const bridgeEnv: Env = {
      ...process.env,
      TMUX_TMPDIR: tmpdir,
      TMPDIR: tmpdir,
      PATH: `${shimDir}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
      HOME: homeDir,
      XDG_CONFIG_HOME: join(homeDir, ".config"),
    };
    delete bridgeEnv.TMUX;
    delete bridgeEnv.TMUX_PANE;
    delete bridgeEnv.ROSEBUTTON_TOKEN;
    delete bridgeEnv.ROSEBUTTON_TOKEN_FILE;

    const bridgeArgs = [
      "--port",
      "0",
      "--evdev",
      "off",
      "--no-public-origins",
      "--token-file",
      tokenPath,
      "--tmux-socket",
      socketName,
    ];
    const child = spawn(nodeBin, [bridgeScript, ...bridgeArgs], {
      cwd: tmpdir,
      env: bridgeEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    state.child = child;

    let spawnError: Error | null = null;
    let exitInfo: { code: number | null; signal: string | null } | null = null;
    state.waitChildExit = async (waitMs: number): Promise<boolean> => {
      const deadline = Date.now() + waitMs;
      while (!state.childExited) {
        if (Date.now() >= deadline) return false;
        await sleep(20);
      }
      return true;
    };

    child.once("error", (error) => {
      spawnError = error instanceof Error ? error : new Error(String(error));
      state.childExited = true;
    });
    child.once("exit", (code, signal) => {
      exitInfo = { code, signal };
      state.childExited = true;
    });

    let stdoutBuf = "";
    let stderrBuf = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuf = appendCapped(stdoutBuf, chunk, MAX_CAPTURED_OUTPUT);
    });
    child.stderr?.on("data", (chunk: string) => {
      stderrBuf = appendCapped(stderrBuf, chunk, MAX_CAPTURED_OUTPUT);
    });

    const urlDeadline = Date.now() + timeoutMs;
    let bridgeUrl: URL | null = null;
    while (Date.now() < urlDeadline) {
      bridgeUrl = extractBridgeUrl(stdoutBuf);
      if (bridgeUrl !== null) break;
      if (spawnError !== null) throw new Error(`failed to start bridge: ${spawnError.message}`);
      if (exitInfo !== null) {
        const status = exitInfo.code ?? exitInfo.signal ?? "unknown";
        const stderr = limitText(stderrBuf.trim());
        throw new Error(`bridge exited before printing URL (${status})${stderr ? `: ${stderr}` : ""}`);
      }
      await sleep(25);
    }
    if (bridgeUrl === null) {
      const stderr = limitText(stderrBuf.trim());
      throw new Error(`timed out after ${timeoutMs}ms waiting for bridge URL${stderr ? `: ${stderr}` : ""}`);
    }
    const port = Number.parseInt(bridgeUrl.port, 10);
    state.port = port;

    const tokenDeadline = Date.now() + Math.min(timeoutMs, 5000);
    while (token === "" && Date.now() < tokenDeadline) {
      if (existsSync(tokenPath)) {
        const mode = statSync(tokenPath).mode & 0o777;
        if (mode !== 0o600) {
          throw new Error(`bridge token file mode is ${mode.toString(8)}, expected 600`);
        }
        const text = readFileSync(tokenPath, "utf8");
        if (!TOKEN_RE.test(text)) throw new Error("bridge token file has unexpected format");
        token = text;
        break;
      }
      if (exitInfo !== null) {
        const status = exitInfo.code ?? exitInfo.signal ?? "unknown";
        throw new Error(`bridge exited before writing token file (${status})`);
      }
      await sleep(25);
    }
    if (token === "") throw new Error(`timed out after ${timeoutMs}ms waiting for bridge token file`);

    const base = `http://127.0.0.1:${port}`;
    const authHeaders = { Authorization: `Bearer ${token}` };

    const fetchJson = async (path: string, headers: Record<string, string>): Promise<unknown> => {
      let response: Response;
      try {
        response = await fetch(`${base}${path}`, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new Error(`GET ${path} failed: ${sanitizeText(errorMessage(error), token)}`);
      }
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw new Error(`reading GET ${path} response failed: ${sanitizeText(errorMessage(error), token)}`);
      }
      if (response.status !== 200) {
        throw new Error(
          `GET ${path} returned HTTP ${response.status}: ${sanitizeText(limitText(text.trim()), token)}`,
        );
      }
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error(`GET ${path} returned invalid JSON`);
      }
    };

    let unauthStatus = 0;
    try {
      const unauthResponse = await fetch(`${base}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(timeoutMs),
      });
      unauthStatus = unauthResponse.status;
      await unauthResponse.text().catch(() => "");
    } catch (error) {
      throw new Error(`unauthenticated GET /health failed: ${sanitizeText(errorMessage(error), token)}`);
    }

    const healthRaw = await fetchJson("/health", authHeaders);
    if (
      !isRecord(healthRaw) ||
      typeof healthRaw.ok !== "boolean" ||
      typeof healthRaw.service !== "string" ||
      typeof healthRaw.version !== "number" ||
      !isRecord(healthRaw.evdev) ||
      typeof healthRaw.evdev.enabled !== "boolean"
    ) {
      throw new Error("bridge /health response has unexpected shape");
    }
    const healthDevices = Array.isArray(healthRaw.evdev.devices) ? healthRaw.evdev.devices : [];
    const health: BridgeHealth = {
      ok: healthRaw.ok,
      service: healthRaw.service,
      version: healthRaw.version,
      cdpUrl: typeof healthRaw.cdpUrl === "string" ? healthRaw.cdpUrl : "",
      evdev: {
        enabled: healthRaw.evdev.enabled,
        discoveryError: typeof healthRaw.evdev.discoveryError === "string" ? healthRaw.evdev.discoveryError : null,
        devices: healthDevices,
      },
      sessions: typeof healthRaw.sessions === "number" ? healthRaw.sessions : 0,
    };

    const clockRaw = await fetchJson("/clock", authHeaders);
    if (
      !isRecord(clockRaw) ||
      typeof clockRaw.monoUs !== "number" ||
      typeof clockRaw.realtimeUs !== "number" ||
      typeof clockRaw.evdevClock !== "string"
    ) {
      throw new Error("bridge /clock response has unexpected shape");
    }
    const clock: BridgeClock = {
      monoUs: clockRaw.monoUs,
      realtimeUs: clockRaw.realtimeUs,
      evdevClock: clockRaw.evdevClock,
      monotonicSource: typeof clockRaw.monotonicSource === "string" ? clockRaw.monotonicSource : "",
      realtimeSource: typeof clockRaw.realtimeSource === "string" ? clockRaw.realtimeSource : "",
    };

    const dictRaw = await fetchJson("/tmux/dictionary", authHeaders);
    if (!isRecord(dictRaw) || !isRecord(dictRaw.sections)) {
      throw new Error("bridge /tmux/dictionary response has unexpected shape");
    }
    const dictSections = dictRaw.sections;
    const { version: rawVersion, prefix: rawPrefix, prefix2: rawPrefix2, listKeys: rawListKeys, listCommands: rawListCommands } = dictSections;
    if (
      typeof rawVersion !== "string" ||
      typeof rawPrefix !== "string" ||
      typeof rawPrefix2 !== "string" ||
      typeof rawListKeys !== "string" ||
      typeof rawListCommands !== "string"
    ) {
      throw new Error("bridge /tmux/dictionary sections must be strings");
    }
    if (
      !Array.isArray(dictRaw.errors) ||
      !dictRaw.errors.every(isDictionaryError) ||
      typeof dictRaw.usedProbe !== "boolean" ||
      !(dictRaw.probeSocket === null || typeof dictRaw.probeSocket === "string")
    ) {
      throw new Error("bridge /tmux/dictionary response has unexpected shape");
    }
    const dictionary: BridgeDictionaryResponse = {
      sections: {
        version: rawVersion,
        prefix: rawPrefix,
        prefix2: rawPrefix2,
        listKeys: rawListKeys,
        listCommands: rawListCommands,
      },
      errors: dictRaw.errors,
      usedProbe: dictRaw.usedProbe,
      probeSocket: dictRaw.probeSocket,
    };

    const sections = dictionary.sections;
    const bridgeVersion = sections.version.trim();
    const prefixText = sections.prefix.trim();
    const prefix2Text = sections.prefix2.trim();
    const listKeysLines = countNonEmptyLines(sections.listKeys);
    const listCommandsLines = countNonEmptyLines(sections.listCommands);
    const liveVersion = probeRaw.version.trim();

    let parseError: string | null = null;
    let parsed: { summary: DictionarySummary; bettermuxBindings: number } | null = null;
    try {
      parsed = await parseBridgeDictionary(dictionary);
    } catch (error) {
      parseError = errorMessage(error);
    }
    const summary: DictionarySummary = parsed?.summary ?? {
      version: bridgeVersion,
      prefix: null,
      prefix2: null,
      bindings: [],
      tables: {},
      bindingErrors: 0,
      issueCount: 0,
      hasMoveTable: false,
    };
    const bettermuxBindings = parsed?.bettermuxBindings ?? 0;

    const prefixEntry = expected.prefixEntry;
    const prefixEntryPresent =
      prefixEntry !== null &&
      prefixEntry !== "" &&
      summary.bindings.some((binding) => {
        if (binding.table !== "prefix") return false;
        const keys = [binding.key, binding.canonicalKey].filter(
          (key): key is string => typeof key === "string" && key !== "",
        );
        const matchesKey = keys.some(
          (key) => normalizeBindingKey(key) === normalizeBindingKey(prefixEntry),
        );
        const command = typeof binding.command === "string" ? binding.command : "";
        return matchesKey && command.includes("switch-client") && command.includes("bettermux");
      });

    checks = [];
    check("unauth_health_http", unauthStatus === 401, `HTTP ${unauthStatus}`);
    check("health_ok", health.ok === true, `ok=${String(health.ok)}`);
    check(
      "health_service",
      health.service === "rosebutton-bridge",
      `service=${health.service}`,
    );
    check("health_version", health.version === 1, `version=${String(health.version)}`);
    check(
      "health_evdev_off",
      health.evdev.enabled === false,
      `evdev.enabled=${String(health.evdev.enabled)}`,
    );
    check(
      "clock_safe_ints",
      Number.isSafeInteger(clock.monoUs) &&
        Number.isSafeInteger(clock.realtimeUs) &&
        clock.monoUs > 0 &&
        clock.realtimeUs > 0,
      `monoUs=${String(clock.monoUs)} realtimeUs=${String(clock.realtimeUs)}`,
    );
    check(
      "clock_evdev_realtime",
      clock.evdevClock === "realtime",
      `evdevClock=${clock.evdevClock}`,
    );
    check(
      "dictionary_errors_empty",
      dictionary.errors.length === 0,
      `errors=${dictionary.errors.length}`,
    );
    check("used_probe_false", dictionary.usedProbe === false, `usedProbe=${String(dictionary.usedProbe)}`);
    check(
      "probe_socket_null",
      dictionary.probeSocket === null,
      `probeSocket=${dictionary.probeSocket === null ? "null" : "set"}`,
    );
    check(
      "bridge_version_matches_tmux",
      bridgeVersion !== "" && bridgeVersion === liveVersion,
      `bridge=${bridgeVersion || "(empty)"} live=${liveVersion}`,
    );
    check("prefix_nonempty", prefixText !== "", `prefix=${prefixText || "(empty)"}`);
    check("prefix2_nonempty", prefix2Text !== "", `prefix2=${prefix2Text || "(empty)"}`);
    check(
      "list_keys_nonempty",
      sections.listKeys.trim() !== "" && listKeysLines > 0,
      `lines=${listKeysLines}`,
    );
    check(
      "list_commands_nonempty",
      sections.listCommands.trim() !== "" && listCommandsLines > 0,
      `lines=${listCommandsLines}`,
    );
    check(
      "dictionary_parse",
      parseError === null && parsed !== null,
      parseError ?? `bindings=${summary.bindings.length}`,
    );
    check(
      "binding_errors_zero",
      parseError === null && summary.bindingErrors === 0,
      `bindingErrors=${summary.bindingErrors}`,
    );
    check(
      "issue_count_zero",
      parseError === null && summary.issueCount === 0,
      `issueCount=${summary.issueCount}`,
    );
    check(
      "bettermux_bindings_expected",
      expected.bettermux > 0 && bettermuxBindings === expected.bettermux,
      `bettermux=${bettermuxBindings} expected=${expected.bettermux}`,
    );
    check(
      "prefix_entry_present",
      prefixEntryPresent,
      `expected=${prefixEntry ?? "(none)"}`,
    );

    pending = {
      service: "rosebutton-bridge",
      bridge_version: bridgeVersion,
      prefix: prefixText,
      prefix2: prefix2Text,
      listKeysLines,
      listCommandsLines,
      bettermux_bindings: bettermuxBindings,
      bindingErrors: summary.bindingErrors,
      issueCount: summary.issueCount,
      errors: dictionary.errors,
      usedProbe: dictionary.usedProbe,
      probeSocket: dictionary.probeSocket,
      unauth_health_http: unauthStatus,
      health,
      clock,
      dictionary,
      dictionarySummary: summary,
      expected,
      checks,
    };
  } catch (error) {
    thrownError = error;
  } finally {
    cleanupResult = await cleanupBridge(state);
  }

  if (thrownError !== null) {
    throw new Error(sanitizeText(errorMessage(thrownError), token));
  }
  if (pending === null || cleanupResult === null) {
    throw new Error("bridge probe did not produce a result");
  }
  const finalChecks: BridgeCheck[] = [
    ...pending.checks,
    { name: "cleanup_cleaned", ok: cleanupResult.cleaned, detail: cleanupDetail(cleanupResult) },
  ];
  const ok = finalChecks.every((entry) => entry.ok) && cleanupResult.cleaned;
  return { ...pending, checks: finalChecks, cleanup: cleanupResult, ok };
}
