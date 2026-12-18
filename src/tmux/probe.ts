import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TmuxProbeRaw } from "../contracts";

export interface ProbeOptions {
  tempDir?: string;
  timeoutMs?: number;
}

export interface ProbeResult {
  raw: TmuxProbeRaw;
  cleaned: boolean;
}

type Env = Record<string, string | undefined>;

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_TMUX_TMPDIR_BYTES = 90;
const MAX_SOCKET_PATH_BYTES = 107;
const CURSOR_POLL_MS = 3000;
// Conservative fixed-width suffix estimate for default fallback selection before mkdir.
const ESTIMATED_SUFFIX_BYTES = 12;

const CURSOR_SCRIPT = String.raw`import os, select, sys, time, tty

def drain(fd):
    while True:
        ready, _, _ = select.select([fd], [], [], 0)
        if not ready:
            return
        try:
            if not os.read(fd, 4096):
                return
        except OSError:
            return

def read_reply(fd, end, timeout):
    deadline = time.monotonic() + timeout
    data = bytearray()
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        ready, _, _ = select.select([fd], [], [], min(remaining, 0.05))
        if not ready:
            continue
        chunk = os.read(fd, 4096)
        if not chunk:
            break
        data.extend(chunk)
        if data.endswith(end):
            break
    return bytes(data)

def main():
    out_path = sys.argv[1]
    fd = sys.stdin.fileno()
    try:
        tty.setraw(fd)
    except Exception:
        pass
    results = []
    for query, end in ((b"\x1bP$q q\x1b\\", b"\x1b\\"), (b"\x1b[?12$p", b"$y")):
        drain(fd)
        os.write(1, query)
        results.append(read_reply(fd, end, 0.35))
    with open(out_path, "w") as handle:
        for reply in results:
            handle.write(reply.hex() + "\n")
        handle.flush()

if __name__ == "__main__":
    main()
`;

function runTmux(
  binPath: string,
  args: string[],
  env: Env,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  const { promise, resolve: resolvePromise, reject: rejectPromise } = Promise.withResolvers<{
    stdout: string;
    stderr: string;
  }>();
  execFile(
    binPath,
    args,
    { encoding: "utf8", timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env, windowsHide: true },
    (error, stdout, stderr) => {
      if (error !== null) {
        const stderrText = typeof stderr === "string" ? stderr.trim() : "";
        const message = stderrText !== "" ? stderrText : error.message;
        rejectPromise(new Error(`tmux ${args.join(" ")} failed: ${message}`));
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

function pythonAvailable(): boolean {
  const result = spawnSync("python3", ["-c", "import sys"], { timeout: 1500, stdio: "ignore" });
  return result.status === 0;
}

function randomSuffix(): string {
  // Keep the isolated TMUX_TMPDIR + socket path compact enough for deep worktrees:
  // `tmux-<pid36><rand3>/tmux-<uid>/bm-<pid36><rand3>`.
  const value = randomBytes(3).readUIntBE(0, 3) % 46656;
  return `${process.pid.toString(36)}${value.toString(36).padStart(3, "0")}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function sleep(ms: number): Promise<void> {
  const { promise, resolve: resolvePromise } = Promise.withResolvers<void>();
  setTimeout(resolvePromise, ms);
  return promise;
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

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processAlive(pid)) return true;
    await sleep(20);
  }
  return !processAlive(pid);
}

async function waitForServerGone(
  binPath: string,
  socketName: string,
  env: Env,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await runTmux(binPath, ["-L", socketName, "-f", "/dev/null", "list-sessions"], env, 500);
    } catch {
      return true;
    }
    if (Date.now() >= deadline) return false;
    await sleep(25);
  }
}

async function cleanupIsolatedServer(
  binPath: string,
  socketName: string,
  socketPath: string,
  canonicalTmpDir: string,
  tmuxTmpDir: string,
  env: Env,
  timeoutMs: number,
  serverPid: number | null,
  serverStarted: boolean,
): Promise<boolean> {
  let ok = true;
  try {
    await runTmux(
      binPath,
      ["-L", socketName, "-f", "/dev/null", "kill-server"],
      env,
      Math.min(timeoutMs, 1500),
    );
  } catch {
    // Server may already be gone; cleanup continues.
  }
  // Check reachability while the socket file still exists; after unlink a live orphan would
  // look indistinguishable from a dead server.
  let serverGone = await waitForServerGone(binPath, socketName, env, 700);
  if (serverGone && serverStarted) {
    // A started server must have its PID verified gone; reachability alone after unlink is not enough.
    serverGone = serverPid === null ? false : await waitForProcessExit(serverPid, 600);
  }
  try {
    unlinkSync(socketPath);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code !== "ENOENT") ok = false;
  }
  try {
    rmSync(canonicalTmpDir, { recursive: true, force: true });
    if (tmuxTmpDir !== canonicalTmpDir) rmSync(tmuxTmpDir, { recursive: true, force: true });
  } catch {
    ok = false;
  }
  const filesGone =
    !existsSync(socketPath) && !existsSync(canonicalTmpDir) && !existsSync(tmuxTmpDir);
  return ok && serverGone && filesGone;
}

function worstCasePaths(tempRoot: string, uid: number): { tmuxTmpDir: string; socketPath: string } {
  const suffix = "x".repeat(ESTIMATED_SUFFIX_BYTES);
  const tmuxTmpDir = join(tempRoot, `tmux-${suffix}`);
  return { tmuxTmpDir, socketPath: join(tmuxTmpDir, `tmux-${uid}`, `bm-${suffix}`) };
}

function defaultTempRootCandidates(): string[] {
  const rawCandidates = [join(process.cwd(), "out", "probe-tmp")];
  const xdgRuntime = process.env.XDG_RUNTIME_DIR;
  if (xdgRuntime !== undefined && xdgRuntime.trim() !== "") {
    rawCandidates.push(join(xdgRuntime, "bettermux-probe"));
  }
  rawCandidates.push(join(tmpdir(), "bettermux-probe"));
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const raw of rawCandidates) {
    const candidate = resolve(raw);
    if (!seen.has(candidate)) {
      seen.add(candidate);
      candidates.push(candidate);
    }
  }
  return candidates;
}

function selectTempRoot(explicitInput: string | undefined): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  if (explicitInput !== undefined) {
    const root = resolve(explicitInput);
    const previewTmpDir = join(root, `tmux-${randomSuffix()}`);
    const previewBytes = Buffer.byteLength(previewTmpDir, "utf8");
    if (previewBytes > MAX_TMUX_TMPDIR_BYTES) {
      throw new Error(
        `TMUX_TMPDIR path is ${previewBytes} bytes, exceeding the ${MAX_TMUX_TMPDIR_BYTES}-byte limit: ${previewTmpDir}`,
      );
    }
    return root;
  }
  const rejected: string[] = [];
  for (const root of defaultTempRootCandidates()) {
    const worst = worstCasePaths(root, uid);
    const tmuxBytes = Buffer.byteLength(worst.tmuxTmpDir, "utf8");
    const socketBytes = Buffer.byteLength(worst.socketPath, "utf8");
    if (tmuxBytes <= MAX_TMUX_TMPDIR_BYTES && socketBytes <= MAX_SOCKET_PATH_BYTES) return root;
    rejected.push(`${root} (tmux tmpdir ${tmuxBytes}B, socket ${socketBytes}B)`);
  }
  throw new Error(
    `No default probe temporary directory fits tmux limits: TMUX_TMPDIR path is limited to ${MAX_TMUX_TMPDIR_BYTES} bytes and tmux socket path is limited to ${MAX_SOCKET_PATH_BYTES} bytes; candidates: ${rejected.join("; ")}; pass --temp-dir <short-dir> or set BETTERMUX_PROBE_TMPDIR`,
  );
}

function removeEmptyDir(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Best-effort removal of a probe-created temp root; non-empty or missing dirs are expected.
  }
}

/**
 * Probe a tmux binary on a fresh isolated server (`TMUX_TMPDIR`, unique `-L` socket,
 * `-f /dev/null`). Never touches the default tmux server; always kills the server, unlinks
 * the socket and removes the temporary socket directory.
 */
export async function probeTmux(binPath: string, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const envTempRoot = process.env.BETTERMUX_PROBE_TMPDIR;
  const explicitTempRoot =
    opts.tempDir ??
    (envTempRoot !== undefined && envTempRoot.trim() !== "" ? envTempRoot : undefined);
  const tempRoot = selectTempRoot(explicitTempRoot);
  const tempRootExisted = existsSync(tempRoot);
  mkdirSync(tempRoot, { recursive: true });
  const createdTempRoot = !tempRootExisted;

  let suffix = "";
  let tmuxTmpDir = "";
  for (let attempt = 0; attempt < 16 && tmuxTmpDir === ""; attempt += 1) {
    const candidateSuffix = randomSuffix();
    const candidateDir = join(tempRoot, `t-${candidateSuffix}`);
    try {
      mkdirSync(candidateDir);
      suffix = candidateSuffix;
      tmuxTmpDir = candidateDir;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (code !== "EEXIST") throw error;
    }
  }
  if (tmuxTmpDir === "") {
    if (createdTempRoot) removeEmptyDir(tempRoot);
    throw new Error(`Could not create a unique tmux temp dir under ${tempRoot}`);
  }
  const canonicalTmpDir = realpathSync(tmuxTmpDir);
  const canonicalBytes = Buffer.byteLength(canonicalTmpDir, "utf8");
  if (canonicalBytes > MAX_TMUX_TMPDIR_BYTES) {
    rmSync(tmuxTmpDir, { recursive: true, force: true });
    if (createdTempRoot) removeEmptyDir(tempRoot);
    throw new Error(
      `TMUX_TMPDIR path is ${canonicalBytes} bytes, exceeding the ${MAX_TMUX_TMPDIR_BYTES}-byte limit: ${canonicalTmpDir}`,
    );
  }

  const socketName = `b-${suffix}`;
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const socketPath = join(canonicalTmpDir, `tmux-${uid}`, socketName);
  const socketBytes = Buffer.byteLength(socketPath, "utf8");
  if (socketBytes > MAX_SOCKET_PATH_BYTES) {
    rmSync(tmuxTmpDir, { recursive: true, force: true });
    if (createdTempRoot) removeEmptyDir(tempRoot);
    throw new Error(
      `tmux socket path is ${socketBytes} bytes, exceeding the ${MAX_SOCKET_PATH_BYTES}-byte limit: ${socketPath}`,
    );
  }

  const env: Env = { ...process.env, TMUX_TMPDIR: canonicalTmpDir };
  delete env.TMUX;
  delete env.TMUX_PANE;
  const tmuxArgs = (...args: string[]) => ["-L", socketName, "-f", "/dev/null", ...args];

  let cleaned = false;
  let raw: TmuxProbeRaw | undefined;
  let serverPid: number | null = null;
  let serverStarted = false;
  try {
    const version = (await runTmux(binPath, ["-V"], env, timeoutMs)).stdout.trim();
    await runTmux(
      binPath,
      tmuxArgs("new-session", "-d", "-x", "80", "-y", "24", "-s", "bettermux-probe"),
      env,
      timeoutMs,
    );
    serverStarted = true;
    try {
      const pidOutput = (
        await runTmux(binPath, tmuxArgs("display-message", "-p", "#{pid}"), env, timeoutMs)
      ).stdout.trim();
      if (/^\d+$/.test(pidOutput)) serverPid = Number.parseInt(pidOutput, 10);
    } catch {
      serverPid = null;
    }

    let cursorStarted = false;
    const scriptPath = join(canonicalTmpDir, "cursor-probe.py");
    const outPath = join(canonicalTmpDir, "cursor-probe.txt");
    if (!pythonAvailable()) {
      throw new Error("python3 is required to probe tmux cursor protocol replies");
    }
    writeFileSync(scriptPath, CURSOR_SCRIPT, "utf8");
    try {
      await runTmux(
        binPath,
        tmuxArgs(
          "new-session",
          "-d",
          "-s",
          "bettermux-cursor",
          `python3 ${shellQuote(scriptPath)} ${shellQuote(outPath)}`,
        ),
        env,
        timeoutMs,
      );
      cursorStarted = true;
    } catch (error) {
      throw new Error(
        `cursor probe session failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const [optionsGlobal, optionsWindow, optionsServer, commands, listKeys] = await Promise.all([
      runTmux(binPath, tmuxArgs("show-options", "-g"), env, timeoutMs).then((r) => r.stdout),
      runTmux(binPath, tmuxArgs("show-options", "-gw"), env, timeoutMs).then((r) => r.stdout),
      runTmux(binPath, tmuxArgs("show-options", "-gs"), env, timeoutMs).then((r) => r.stdout),
      runTmux(binPath, tmuxArgs("list-commands"), env, timeoutMs).then((r) => r.stdout),
      runTmux(binPath, tmuxArgs("list-keys"), env, timeoutMs).then((r) => r.stdout),
    ]);

    let decrqssReplyHex = "";
    let decrqm12ReplyHex = "";
    if (cursorStarted) {
      const deadline = Date.now() + CURSOR_POLL_MS;
      let cursorOutputReady = false;
      while (Date.now() < deadline) {
        if (existsSync(outPath)) {
          const content = readFileSync(outPath, "utf8");
          if ((content.match(/\n/g) ?? []).length >= 2) {
            const lines = content.split(/\r?\n/);
            decrqssReplyHex = (lines[0] ?? "").trim();
            decrqm12ReplyHex = (lines[1] ?? "").trim();
            cursorOutputReady = true;
            break;
          }
        }
        await sleep(25);
      }
      if (!cursorOutputReady) {
        throw new Error(`cursor probe produced no result within ${CURSOR_POLL_MS}ms`);
      }
    }

    raw = {
      version,
      optionsGlobal,
      optionsWindow,
      optionsServer,
      commands,
      listKeys,
      decrqssReplyHex,
      decrqm12ReplyHex,
    };
  } finally {
    cleaned = await cleanupIsolatedServer(
      binPath,
      socketName,
      socketPath,
      canonicalTmpDir,
      tmuxTmpDir,
      env,
      timeoutMs,
      serverPid,
      serverStarted,
    );
    if (createdTempRoot) removeEmptyDir(tempRoot);
  }

  if (raw === undefined) throw new Error("probeTmux failed to collect probe data");
  return { raw, cleaned };
}
