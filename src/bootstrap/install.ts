/**
 * Apply a rendered bettermux config to an isolated tmux server and verify the
 * result, cleaning up the server, socket, temporary config, and any empty
 * `tmux-<uid>` directory created by this apply in `finally`.
 *
 * Never targets the user's default tmux server: every invocation passes an
 * explicit `-L <socket>` and an explicit `TMUX_TMPDIR`, and strips `TMUX`.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { InstallResult } from "../contracts.ts";
import { normalizeBindingKey } from "./bindings.ts";

/** Input for {@link applyConfigToServer}. */
export interface ApplyConfigOptions {
  /** tmux binary path (absolute/relative path) or the literal `"tmux"`. */
  bin: string;
  /** tmux socket name; must match `/^[A-Za-z0-9_-]+$/`. */
  socket: string;
  /** Absolute scratch directory used as `TMUX_TMPDIR` (created with `mkdir -p`). */
  tmpdir: string;
  /** Configuration text written to a temporary `.conf` file and loaded once with `source-file`. */
  conf: string;
  /** Per-command timeout in milliseconds (default 5000). */
  timeoutMs?: number;
}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  failure: string | null;
}

interface ParsedBind {
  table: string;
  key: string;
  repeat: boolean;
  command: string;
}

interface ExpectedBinding {
  key: string;
  command: string;
  repeat: boolean;
}

interface ExpectedOption {
  name: string;
  value: string;
}

const SOCKET_RE = /^[A-Za-z0-9_-]+$/;
const ERROR_TEXT_RE = /invalid option|unknown command|error/i;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_SOCKET_PATH_BYTES = 100;

function trimOutput(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Run one tmux/custom process without a shell and capture output/exit. */
function runTmux(bin: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<RunResult> {
  const { promise, resolve: resolveRun } = Promise.withResolvers<RunResult>();
  try {
    execFile(
      bin,
      args,
      { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => {
        const out = typeof stdout === "string" ? stdout : String(stdout ?? "");
        const errText = typeof stderr === "string" ? stderr : String(stderr ?? "");
        if (!error) {
          resolveRun({ code: 0, stdout: out, stderr: errText, failure: null });
          return;
        }
        const anyErr = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
        const code = typeof anyErr.code === "number" ? anyErr.code : null;
        const timedOut = anyErr.killed === true;
        let failure: string | null = null;
        if (timedOut) {
          failure = `timed out after ${timeoutMs}ms`;
        } else if (code === null) {
          failure = anyErr.message || String(anyErr.code ?? "spawn failed");
        }
        resolveRun({ code, stdout: out, stderr: errText, failure });
      },
    );
  } catch (error) {
    resolveRun({
      code: null,
      stdout: "",
      stderr: "",
      failure: error instanceof Error ? error.message : String(error),
    });
  }
  return promise;
}

/**
 * Split a tmux config/list-keys line into tokens, honoring quotes and backslash
 * escapes. When `stopAtComment` is true, an unquoted `#` at token start begins
 * a tmux config comment and the rest of the line is ignored.
 */
function splitTmuxTokens(line: string, stopAtComment = false): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    while (i < n && /\s/.test(line[i]!)) i++;
    if (i >= n) break;
    let token = "";
    let quote: string | null = null;
    while (i < n) {
      const ch = line[i]!;
      if (quote !== null) {
        if (ch === "\\" && i + 1 < n) {
          token += line[i + 1]!;
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
          i++;
          continue;
        }
        token += ch;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === "\\" && i + 1 < n) {
        token += line[i + 1]!;
        i += 2;
        continue;
      }
      if (stopAtComment && token === "" && ch === "#") return tokens;
      if (/\s/.test(ch)) break;
      token += ch;
      i++;
    }
    tokens.push(token);
  }
  return tokens;
}

/** Parse a `bind-key`/`bind` config or `list-keys` line into table/key/repeat/command. */
function parseBindLine(line: string): ParsedBind | null {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return null;
  const tokens = splitTmuxTokens(trimmed);
  if (tokens.length < 3) return null;
  if (tokens[0] !== "bind-key" && tokens[0] !== "bind") return null;

  let table = "prefix";
  let repeat = false;
  let i = 1;
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (token === "--") {
      i++;
      break;
    }
    if (!token.startsWith("-") || token === "-") break;
    if (token === "-T") {
      if (i + 1 >= tokens.length) return null;
      table = tokens[i + 1]!;
      i += 2;
      continue;
    }
    if (token.startsWith("-T") && token.length > 2) {
      table = token.slice(2);
      i++;
      continue;
    }
    if (token === "-N") {
      if (i + 1 >= tokens.length) return null;
      i += 2;
      continue;
    }
    if (token.startsWith("-N") && token.length > 2) {
      i++;
      continue;
    }
    if (/^-[A-Za-z]+$/.test(token)) {
      if (token.includes("r")) repeat = true;
      if (token.includes("n")) table = "root";
      i++;
      continue;
    }
    return null;
  }
  if (i >= tokens.length) return null;
  const key = tokens[i]!;
  const command = tokens.slice(i + 1).join(" ");
  return { table, key, repeat, command };
}

/** Compare an expected binding with its live counterpart; returns null on match. */
function compareBinding(entry: ExpectedBinding, live: ParsedBind | undefined): string | null {
  if (live === undefined) return "not applied";
  const expectedCommand = splitTmuxTokens(entry.command).join(" ");
  const liveCommand = splitTmuxTokens(live.command).join(" ");
  if (liveCommand !== expectedCommand) {
    return `command mismatch (expected ${JSON.stringify(expectedCommand)}, got ${JSON.stringify(liveCommand)})`;
  }
  if (live.repeat !== entry.repeat) {
    return `repeat mismatch (expected ${entry.repeat ? "-r" : "no -r"}, got ${live.repeat ? "-r" : "no -r"})`;
  }
  return null;
}

/** Index live bindings from `list-keys` output by normalized key. */
function indexLiveBindings(stdout: string, table: string): Map<string, ParsedBind> {
  const live = new Map<string, ParsedBind>();
  for (const line of stdout.split(/\r?\n/)) {
    const parsed = parseBindLine(line);
    if (parsed === null || parsed.table !== table) continue;
    const normalized = normalizeBindingKey(parsed.key);
    if (!live.has(normalized)) live.set(normalized, parsed);
  }
  return live;
}

/** Infer the custom key table used by a rendered config (defaults to `bettermux`). */
function inferTableName(conf: string): string {
  for (const line of conf.split(/\r?\n/)) {
    const parsed = parseBindLine(line);
    if (parsed !== null && parsed.table !== "prefix" && parsed.table !== "root") {
      return parsed.table;
    }
  }
  return "bettermux";
}

/** Collect expected table bindings and prefix-table entries from a rendered config. */
function collectExpectedBindings(
  conf: string,
  tableName: string,
): { tableEntries: ExpectedBinding[]; prefixEntries: ExpectedBinding[] } {
  const tableEntries: ExpectedBinding[] = [];
  const seenTableKeys = new Set<string>();
  const prefixEntries: ExpectedBinding[] = [];
  for (const line of conf.split(/\r?\n/)) {
    const parsed = parseBindLine(line);
    if (parsed === null) continue;
    const entry: ExpectedBinding = { key: parsed.key, command: parsed.command, repeat: parsed.repeat };
    if (parsed.table === tableName) {
      const normalized = normalizeBindingKey(parsed.key);
      if (!seenTableKeys.has(normalized)) {
        seenTableKeys.add(normalized);
        tableEntries.push(entry);
      }
    } else if (parsed.table === "prefix") {
      prefixEntries.push(entry);
    }
  }
  return { tableEntries, prefixEntries };
}

/** Collect exact `set -g <name> <value>` option assignments from a rendered config. */
function collectExpectedOptions(conf: string): ExpectedOption[] {
  const byName = new Map<string, string>();
  for (const line of conf.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const tokens = splitTmuxTokens(trimmed, true);
    if (tokens.length < 4) continue;
    if (tokens[0] !== "set" || tokens[1] !== "-g") continue;
    const name = tokens[2]!;
    byName.set(name, tokens.slice(3).join(" "));
  }
  return [...byName.entries()].map(([name, value]) => ({ name, value }));
}

/**
 * Write `conf` to a temp file, start an isolated tmux server with `-f /dev/null`,
 * load the config once via `source-file`, verify every `set -g` option through
 * `show-options -gv`, and verify the bettermux key table with
 * `list-keys -T <table>` plus any prefix entry bindings against the full
 * `list-keys -T prefix` table (commands and repeat flags compared token-wise).
 *
 * Validation failures (bad socket name, relative tmpdir, over-long socket path,
 * pre-existing socket, invalid bin) return `{ok: false, applied: [], errors: [...]}`
 * before any file or process is created. On success, `applied` lists the table
 * binding keys verified in the live server in config order; `errors` lists
 * non-zero exits, error stderr, option readback failures, missing or mismatched
 * bindings, or cleanup failures. The server is killed and checked dead, the
 * socket and temporary config file are unlinked, and an empty `tmux-<uid>`
 * directory created by this apply is removed in `finally`.
 */
export async function applyConfigToServer(input: ApplyConfigOptions): Promise<InstallResult> {
  const errors: string[] = [];
  const applied: string[] = [];

  if (typeof input.socket !== "string" || !SOCKET_RE.test(input.socket)) {
    errors.push(`invalid socket name: ${JSON.stringify(input.socket)} (must match [A-Za-z0-9_-]+)`);
  }
  if (typeof input.tmpdir !== "string" || input.tmpdir.trim() === "" || !isAbsolute(input.tmpdir)) {
    errors.push(`invalid tmpdir: ${JSON.stringify(input.tmpdir)} (must be an absolute path)`);
  }
  if (typeof input.conf !== "string") {
    errors.push("invalid conf: must be a string");
  }
  if (typeof input.bin !== "string" || input.bin === "") {
    errors.push("invalid bin: empty");
  } else if (input.bin !== "tmux" && (!input.bin.includes("/") || !existsSync(input.bin))) {
    errors.push(`invalid bin: ${JSON.stringify(input.bin)} (must be "tmux" or an existing path)`);
  }

  const tmpdir = typeof input.tmpdir === "string" ? input.tmpdir : "";
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const tmuxDir = join(tmpdir, `tmux-${uid}`);
  let socketPath = "";
  if (errors.length === 0) {
    socketPath = join(tmuxDir, input.socket);
    const bytes = Buffer.byteLength(socketPath, "utf8");
    if (bytes > MAX_SOCKET_PATH_BYTES) {
      errors.push(
        `socket path too long: ${bytes} bytes > ${MAX_SOCKET_PATH_BYTES} (${socketPath})`,
      );
    } else if (existsSync(socketPath)) {
      errors.push(`socket already in use: ${socketPath}`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, applied: [], errors };
  }

  const tmuxDirExisted = existsSync(tmuxDir);
  const timeoutMs = typeof input.timeoutMs === "number" && input.timeoutMs > 0 ? input.timeoutMs : DEFAULT_TIMEOUT_MS;
  const env: NodeJS.ProcessEnv = { ...process.env, TMUX_TMPDIR: tmpdir };
  delete env.TMUX;
  delete env.TMUX_PANE;

  const tableName = inferTableName(input.conf);
  const expected = collectExpectedBindings(input.conf, tableName);
  const expectedOptions = collectExpectedOptions(input.conf);
  let confPath = "";
  let attemptedStart = false;
  let serverStarted = false;
  let cleaned = false;

  try {
    mkdirSync(tmpdir, { recursive: true });
    confPath = join(tmpdir, `bettermux-${process.pid}-${randomBytes(6).toString("hex")}.conf`);
    writeFileSync(confPath, input.conf, { encoding: "utf8", mode: 0o600 });

    attemptedStart = true;
    const start = await runTmux(
      input.bin,
      ["-L", input.socket, "-f", "/dev/null", "new-session", "-d", "-s", "bettermux-install"],
      env,
      timeoutMs,
    );
    if (start.failure !== null) {
      errors.push(`new-session: ${start.failure}`);
    }
    if (start.code !== null && start.code !== 0) {
      errors.push(`new-session exited ${start.code}: ${trimOutput(start.stderr) || "no stderr"}`);
    }
    if (start.stderr.trim() !== "" && ERROR_TEXT_RE.test(start.stderr)) {
      errors.push(`new-session stderr: ${trimOutput(start.stderr)}`);
    }

    serverStarted = start.failure === null && start.code === 0;
    if (serverStarted) {
      const validate = await runTmux(
        input.bin,
        ["-L", input.socket, "source-file", confPath],
        env,
        timeoutMs,
      );
      if (validate.failure !== null) {
        errors.push(`source-file: ${validate.failure}`);
      }
      if (validate.code !== null && validate.code !== 0) {
        errors.push(`source-file exited ${validate.code}: ${trimOutput(validate.stderr) || "no stderr"}`);
      }
      if (validate.stderr.trim() !== "" && ERROR_TEXT_RE.test(validate.stderr)) {
        errors.push(`source-file stderr: ${trimOutput(validate.stderr)}`);
      }

      for (const option of expectedOptions) {
        const show = await runTmux(
          input.bin,
          ["-L", input.socket, "show-options", "-gv", option.name],
          env,
          timeoutMs,
        );
        if (show.failure !== null) {
          errors.push(`option ${option.name}: invalid option (${show.failure})`);
        } else if (show.code !== 0) {
          const detail = trimOutput(show.stderr) || trimOutput(show.stdout) || "no stderr";
          errors.push(`option ${option.name}: invalid option (show-options exited ${show.code}: ${detail})`);
        } else if (show.stderr.trim() !== "" && ERROR_TEXT_RE.test(show.stderr)) {
          errors.push(`option ${option.name}: invalid option (stderr: ${trimOutput(show.stderr)})`);
        } else if (show.stdout.trim() !== option.value) {
          errors.push(
            `option ${option.name}: invalid option value (expected ${JSON.stringify(option.value)}, got ${JSON.stringify(show.stdout.trim())})`,
          );
        }
      }

      const list = await runTmux(input.bin, ["-L", input.socket, "list-keys", "-T", tableName], env, timeoutMs);
      if (list.failure !== null) {
        errors.push(`list-keys: ${list.failure}`);
      }
      if (list.code !== null && list.code !== 0) {
        errors.push(`list-keys exited ${list.code}: ${trimOutput(list.stderr) || "no stderr"}`);
      }
      if (list.stderr.trim() !== "" && ERROR_TEXT_RE.test(list.stderr)) {
        errors.push(`list-keys stderr: ${trimOutput(list.stderr)}`);
      }

      let liveKeys = indexLiveBindings(list.stdout, tableName);
      if (
        list.failure === null &&
        list.code === 0 &&
        list.stdout.trim() === "" &&
        expected.tableEntries.length > 0
      ) {
        // tmux 3.7 omits output for `list-keys -T <table>` when the table has a single binding.
        const all = await runTmux(input.bin, ["-L", input.socket, "list-keys"], env, timeoutMs);
        if (all.failure !== null) {
          errors.push(`list-keys: ${all.failure}`);
        }
        if (all.code !== null && all.code !== 0) {
          errors.push(`list-keys exited ${all.code}: ${trimOutput(all.stderr) || "no stderr"}`);
        }
        if (all.stderr.trim() !== "" && ERROR_TEXT_RE.test(all.stderr)) {
          errors.push(`list-keys stderr: ${trimOutput(all.stderr)}`);
        }
        liveKeys = indexLiveBindings(all.stdout, tableName);
      }
      const liveCount = liveKeys.size;
      if (liveCount === 0) {
        errors.push(`list-keys -T ${tableName}: table has no bindings after apply`);
      }
      for (const entry of expected.tableEntries) {
        const live = liveKeys.get(normalizeBindingKey(entry.key));
        const problem = compareBinding(entry, live);
        if (problem === null) {
          applied.push(entry.key);
        } else if (problem === "not applied") {
          errors.push(`binding not applied: ${tableName} ${entry.key}`);
        } else {
          errors.push(`binding ${tableName} ${entry.key}: ${problem}`);
        }
      }
      if (expected.tableEntries.length === 0 && liveCount > 0) {
        for (const parsed of liveKeys.values()) applied.push(parsed.key);
      }

      if (expected.prefixEntries.length > 0) {
        const prefixList = await runTmux(
          input.bin,
          ["-L", input.socket, "list-keys", "-T", "prefix"],
          env,
          timeoutMs,
        );
        if (prefixList.failure !== null) {
          errors.push(`list-keys -T prefix: ${prefixList.failure}`);
        }
        if (prefixList.code !== null && prefixList.code !== 0) {
          errors.push(
            `list-keys -T prefix exited ${prefixList.code}: ${trimOutput(prefixList.stderr) || "no stderr"}`,
          );
        }
        if (prefixList.stderr.trim() !== "" && ERROR_TEXT_RE.test(prefixList.stderr)) {
          errors.push(`list-keys -T prefix stderr: ${trimOutput(prefixList.stderr)}`);
        }
        const livePrefix = indexLiveBindings(prefixList.stdout, "prefix");
        for (const entry of expected.prefixEntries) {
          const live = livePrefix.get(normalizeBindingKey(entry.key));
          const problem = compareBinding(entry, live);
          if (problem === null) continue;
          if (problem === "not applied") {
            errors.push(`prefix binding not applied: ${entry.key}`);
          } else {
            errors.push(`prefix binding ${entry.key}: ${problem}`);
          }
        }
      }

      if (errors.length === 0 && applied.length === 0) {
        errors.push("no bindings verified");
      }
    }
  } catch (error) {
    errors.push(`apply failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (attemptedStart) {
      const kill = await runTmux(
        input.bin,
        ["-L", input.socket, "kill-server"],
        env,
        Math.min(timeoutMs, 3000),
      );
      if (serverStarted) {
        if (kill.failure !== null) {
          errors.push(`kill-server: ${kill.failure}`);
        } else if (kill.code !== null && kill.code !== 0) {
          errors.push(`kill-server exited ${kill.code}: ${trimOutput(kill.stderr) || "no stderr"}`);
        } else if (kill.stderr.trim() !== "" && ERROR_TEXT_RE.test(kill.stderr)) {
          errors.push(`kill-server stderr: ${trimOutput(kill.stderr)}`);
        }
      }
      const alive = await runTmux(
        input.bin,
        ["-L", input.socket, "has-session"],
        env,
        Math.min(timeoutMs, 3000),
      );
      if (alive.failure !== null) {
        if (serverStarted) errors.push(`has-session: ${alive.failure}`);
      } else if (alive.code === 0) {
        errors.push("server still running after kill-server");
      }
    }
    try {
      unlinkSync(socketPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        errors.push(`cleanup socket failed: ${(error as Error).message}`);
      }
    }
    if (confPath !== "") {
      try {
        unlinkSync(confPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          errors.push(`cleanup config failed: ${(error as Error).message}`);
        }
      }
    }
    if (attemptedStart && !tmuxDirExisted) {
      try {
        rmdirSync(tmuxDir);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTEMPTY") {
          errors.push(`cleanup tmux dir failed: ${(error as Error).message}`);
        }
      }
    }
    cleaned = !existsSync(socketPath) && (confPath === "" || !existsSync(confPath));
    if (!cleaned) {
      errors.push("cleanup incomplete: socket or temporary config still present");
    }
  }

  return { ok: errors.length === 0, applied, errors };
}
