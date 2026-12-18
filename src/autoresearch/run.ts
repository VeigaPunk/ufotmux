/**
 * Run one bounded rosebutton-agent autoresearch loop in a disposable repo and
 * verify the resulting summary + git evidence.
 *
 * Validation is strict: the experiment repo must be a scratch directory that
 * does not yet contain anything, never inside the bettermux checkout or /tmp.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { AutoresearchSummary, AutoresearchVerdict } from "../contracts.ts";
import { siblingDir } from "../paths.ts";
import {
  evaluateAutoresearchEvidence,
  gitCommitsInRange,
  gitWorktreeStatus,
  initialCommitOf,
  parseAutoresearchSummary,
  type AutoresearchCommit,
} from "./verify.ts";

/** Autoresearch experiment templates shipped by rosebutton-agent. */
export type AutoresearchKind = "decode" | "colour";

/** Options passed to an injected or default spawn implementation. */
export interface AutoresearchSpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeout?: number;
}

/** Minimal spawnSync-compatible result consumed by the loop runner. */
export interface AutoresearchSpawnResult {
  status?: number | null;
  stdout?: string | Uint8Array | null;
  stderr?: string | Uint8Array | null;
  error?: Error | { message?: string } | null;
}

/** Injectable process spawner (tests pass a canned implementation; no shell). */
export type AutoresearchSpawnImpl = (
  command: string,
  args: string[],
  options: AutoresearchSpawnOptions,
) => AutoresearchSpawnResult | Promise<AutoresearchSpawnResult>;

/** Inputs to {@link runAutoresearchLoop}. */
export interface RunAutoresearchOptions {
  kind: AutoresearchKind;
  repoDir: string;
  outDir?: string;
  iterations?: number;
  maxSeconds?: number;
  model?: string;
  rosebuttonAgentDir?: string;
  env?: Record<string, string>;
  spawnImpl?: AutoresearchSpawnImpl;
}

/** Result of one bounded autoresearch loop plus evidence verification. */
export interface RunAutoresearchResult {
  ok: boolean;
  exitCode: number;
  summaryPath?: string;
  summary?: AutoresearchSummary;
  verdict?: AutoresearchVerdict;
  stdout: string;
  stderr: string;
}

const MAIN_CHECKOUT = resolve("/home/vgpnk/Projects/ufotmux");
const MAKE_REPO_TIMEOUT_MS = 180_000;
const DRIVE_SHUTDOWN_GRACE_SECONDS = 60;

function defaultSpawn(
  command: string,
  args: string[],
  options: AutoresearchSpawnOptions,
): AutoresearchSpawnResult {
  return spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return new TextDecoder().decode(value);
  if (value === null || value === undefined) return "";
  return String(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

function appendOutput(existing: string, next: string): string {
  if (existing === "") return next;
  if (next === "") return existing;
  return existing.endsWith("\n") || next.startsWith("\n") ? existing + next : `${existing}\n${next}`;
}

function isTmpPath(candidate: string): boolean {
  const tmp = resolve("/tmp");
  return candidate === tmp || candidate.startsWith(`${tmp}${sep}`);
}

function failure(message: string, exitCode = 2): RunAutoresearchResult {
  return { ok: false, exitCode, stdout: "", stderr: message };
}

function errorCode(error: unknown): string | undefined {
  if (error !== null && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

function validateEmptyRepoDir(repoDir: string): string | undefined {
  let stats: Stats;
  try {
    stats = statSync(repoDir);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    return `cannot inspect repoDir ${repoDir}: ${errorMessage(error)}`;
  }
  if (!stats.isDirectory()) return `repoDir exists and is not a directory: ${repoDir}`;
  try {
    if (readdirSync(repoDir).length > 0) return `repoDir must not exist or be empty: ${repoDir}`;
  } catch (error) {
    return `cannot read repoDir ${repoDir}: ${errorMessage(error)}`;
  }
  return undefined;
}

function buildBaseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

interface SpawnOutcome {
  status: number;
  stdout: string;
  stderr: string;
}

async function invokeSpawn(
  spawnImpl: AutoresearchSpawnImpl,
  command: string,
  args: string[],
  options: AutoresearchSpawnOptions,
): Promise<SpawnOutcome> {
  try {
    const result = await spawnImpl(command, args, options);
    const stdout = toText(result.stdout);
    let stderr = toText(result.stderr);
    let status = typeof result.status === "number" ? result.status : null;
    if (result.error) {
      const message = errorMessage(result.error);
      stderr = appendOutput(stderr, message);
    }
    if (status === null) status = 1;
    if (status < 0) status = 1;
    return { status, stdout, stderr };
  } catch (error) {
    return { status: 1, stdout: "", stderr: errorMessage(error) };
  }
}

/**
 * Validate inputs, build a disposable experiment repo with `make-repo.sh`,
 * run `drive.ts` over OMP RPC, then parse `summary.json` and commit evidence
 * and evaluate them with {@link evaluateAutoresearchEvidence}.
 *
 * `spawnImpl` is injectable so tests can exercise argument construction and
 * verification without running make-repo/drive or consuming model quota.
 */
export async function runAutoresearchLoop(opts: RunAutoresearchOptions): Promise<RunAutoresearchResult> {
  if (opts.kind !== "decode" && opts.kind !== "colour") {
    return failure(`invalid kind ${String(opts.kind)} (expected decode or colour)`);
  }

  const rawRepoDir = opts.repoDir;
  if (typeof rawRepoDir !== "string" || rawRepoDir === "" || rawRepoDir.includes("\0")) {
    return failure("repoDir must be a non-empty absolute path");
  }
  if (!isAbsolute(rawRepoDir)) {
    return failure(`repoDir must be absolute: ${rawRepoDir}`);
  }
  const repoDir = resolve(rawRepoDir);
  if (isTmpPath(repoDir)) {
    return failure(`repoDir must not be under /tmp: ${repoDir}`);
  }
  if (repoDir === MAIN_CHECKOUT || repoDir.startsWith(`${MAIN_CHECKOUT}${sep}`)) {
    return failure(`repoDir must not be inside the bettermux checkout ${MAIN_CHECKOUT}: ${repoDir}`);
  }
  const repoDirProblem = validateEmptyRepoDir(repoDir);
  if (repoDirProblem !== undefined) return failure(repoDirProblem);

  const iterations = opts.iterations ?? 2;
  if (!Number.isInteger(iterations) || iterations < 1) {
    return failure("iterations must be a positive integer");
  }
  const maxSeconds = opts.maxSeconds ?? 300;
  if (!Number.isInteger(maxSeconds) || maxSeconds < 1) {
    return failure("maxSeconds must be a positive integer");
  }
  const model = (opts.model ?? "@m_flash").trim();
  if (model === "") return failure("model must not be empty");

  let outDir: string | undefined;
  if (opts.outDir !== undefined) {
    if (opts.outDir === "" || opts.outDir.includes("\0")) return failure("outDir must be a non-empty path");
    outDir = isAbsolute(opts.outDir) ? resolve(opts.outDir) : resolve(process.cwd(), opts.outDir);
  }

  const agentDir = resolve(opts.rosebuttonAgentDir ?? siblingDir("rosebutton-agent"));
  const makeRepoScript = join(agentDir, "autoresearch", "make-repo.sh");
  const driveScript = join(agentDir, "autoresearch", "drive.ts");
  if (!existsSync(makeRepoScript)) {
    return failure(`rosebutton-agent make-repo.sh not found: ${makeRepoScript} (set RB_ROSEBUTTON_AGENT_DIR or rosebuttonAgentDir)`);
  }
  if (!existsSync(driveScript)) {
    return failure(`rosebutton-agent drive.ts not found: ${driveScript}`);
  }

  const requestedTmp = opts.env?.TMPDIR?.trim();
  const requestedTmpSafe =
    requestedTmp !== undefined && requestedTmp !== "" && isAbsolute(requestedTmp) && !isTmpPath(resolve(requestedTmp));
  const tmpDir = requestedTmp !== undefined && requestedTmpSafe ? resolve(requestedTmp) : `${repoDir}.tmp`;
  const ownTmpDir = !requestedTmpSafe;

  const rbDir = opts.env?.RB_ROSEBUTTON_DIR ?? siblingDir("rosebutton");
  const xxtDir = opts.env?.RB_XXT_DIR ?? siblingDir("rosebuttonxxt");
  const env: Record<string, string> = {
    ...buildBaseEnv(),
    RB_ROSEBUTTON_DIR: rbDir,
    RB_XXT_DIR: xxtDir,
    ...opts.env,
    TMPDIR: tmpDir,
    TMUX_TMPDIR: tmpDir,
  };

  try {
    mkdirSync(dirname(repoDir), { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
  } catch (error) {
    return failure(`cannot create scratch directories for ${repoDir}: ${errorMessage(error)}`);
  }

  const spawnImpl = opts.spawnImpl ?? defaultSpawn;

  try {
    const makeResult = await invokeSpawn(spawnImpl, "bash", [makeRepoScript, repoDir, opts.kind], {
      cwd: agentDir,
      env,
      timeout: MAKE_REPO_TIMEOUT_MS,
    });
    let stdout = makeResult.stdout;
    let stderr = makeResult.stderr;
    if (makeResult.status !== 0) {
      return {
        ok: false,
        exitCode: makeResult.status,
        stdout,
        stderr: appendOutput(stderr, `make-repo.sh failed with exit code ${makeResult.status}`),
      };
    }

    const driveArgs = [
      driveScript,
      repoDir,
      "--model",
      model,
      "--iterations",
      String(iterations),
      "--max-seconds",
      String(maxSeconds),
    ];
    if (outDir !== undefined) driveArgs.push("--out", outDir);
    const driveResult = await invokeSpawn(spawnImpl, "bun", driveArgs, {
      cwd: agentDir,
      env,
      timeout: (maxSeconds + DRIVE_SHUTDOWN_GRACE_SECONDS) * 1000,
    });
    stdout = appendOutput(stdout, driveResult.stdout);
    stderr = appendOutput(stderr, driveResult.stderr);

    const summaryCandidates =
      outDir !== undefined
        ? [join(outDir, "summary.json"), join(repoDir, "autoresearch-out", "summary.json")]
        : [join(repoDir, "autoresearch-out", "summary.json")];
    const summaryPath = summaryCandidates.find((candidate) => existsSync(candidate));
    if (summaryPath === undefined) {
      return {
        ok: false,
        exitCode: driveResult.status === 0 ? 1 : driveResult.status,
        stdout,
        stderr: appendOutput(
          stderr,
          `autoresearch summary.json not found (checked ${summaryCandidates.join(", ")})`,
        ),
      };
    }

    let summary: AutoresearchSummary;
    try {
      summary = parseAutoresearchSummary(readFileSync(summaryPath, "utf8"));
    } catch (error) {
      return {
        ok: false,
        exitCode: driveResult.status === 0 ? 1 : driveResult.status,
        summaryPath,
        stdout,
        stderr: appendOutput(stderr, errorMessage(error)),
      };
    }

    let commits: AutoresearchCommit[] | undefined;
    let worktreeDirty: string[] | undefined;
    let repoInitial: string | undefined;
    let gitError: string | undefined;
    try {
      repoInitial = initialCommitOf(repoDir);
      commits = await gitCommitsInRange(repoDir, repoInitial, "HEAD");
      worktreeDirty = await gitWorktreeStatus(repoDir);
    } catch (error) {
      gitError = errorMessage(error);
    }

    if (commits === undefined || worktreeDirty === undefined || repoInitial === undefined) {
      const verdict: AutoresearchVerdict = {
        ok: false,
        improved: false,
        checks: [{ name: "gitHistory", ok: false, detail: gitError ?? "git history unavailable" }],
      };
      return {
        ok: false,
        exitCode: driveResult.status === 0 ? 1 : driveResult.status,
        summaryPath,
        summary,
        verdict,
        stdout,
        stderr: appendOutput(stderr, `git evidence failed: ${verdict.checks[0]!.detail}`),
      };
    }

    const direction = summary.direction === "higher" ? "higher" : "lower";
    const verdict = evaluateAutoresearchEvidence({
      summary,
      commits,
      direction,
      worktreeDirty,
      initialCommit: repoInitial,
    });
    const ok = driveResult.status === 0 && verdict.ok;
    return {
      ok,
      exitCode: ok ? 0 : driveResult.status === 0 ? 1 : driveResult.status,
      summaryPath,
      summary,
      verdict,
      stdout,
      stderr,
    };
  } finally {
    if (ownTmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // best-effort scratch cleanup
      }
    }
  }
}
