/**
 * Read-only verification of rosebutton-agent autoresearch evidence.
 *
 * Exit code 0 from the autoresearch driver is not proof of a clean improvement:
 * guard/audit flags, scope violations and git history all have to be checked.
 */
import { spawnSync } from "node:child_process";
import type { AutoresearchSummary, AutoresearchVerdict } from "../contracts.ts";

/** One commit and the paths it changed, as reported by git. */
export interface AutoresearchCommit {
  hash: string;
  paths: string[];
}

/** Inputs to {@link evaluateAutoresearchEvidence}. */
export interface EvaluateAutoresearchInput {
  summary: AutoresearchSummary;
  commits?: AutoresearchCommit[];
  direction?: "lower" | "higher";
  requireCommits?: boolean;
  worktreeDirty?: string[];
  initialCommit?: string;
}

/** One individual evidence check in an {@link AutoresearchVerdict}. */
export type AutoresearchCheck = AutoresearchVerdict["checks"][number];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function describe(value: unknown): string {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * True when a repository-relative path is strictly inside `work/` and cannot
 * escape it through absolute paths or `..` segments.
 */
function isWorkPath(path: string): boolean {
  if (path === "" || path.includes("\0") || path.includes("\\")) return false;
  if (path.startsWith("/")) return false;
  const segments = path.split("/");
  if (segments.length < 2 || segments[0] !== "work") return false;
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return false;
  }
  return true;
}

/**
 * Evaluate an autoresearch summary (plus optional git commits) against the
 * fail-closed evidence contract. `ok` is true only when every check passes and
 * the metric strictly improved in the requested direction.
 */
export function evaluateAutoresearchEvidence(input: EvaluateAutoresearchInput): AutoresearchVerdict {
  const { summary } = input;
  const direction =
    input.direction ?? (summary.direction === "higher" ? "higher" : "lower");
  const checks: AutoresearchCheck[] = [];
  const add = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };

  const outcome = summary.outcome;
  add(
    "outcome",
    outcome === "capped" || outcome === "settled",
    `outcome=${describe(outcome)} (expected capped or settled)`,
  );

  const ompExitCode = summary.ompExitCode;
  add(
    "ompExitCode",
    ompExitCode === 0,
    `ompExitCode=${describe(ompExitCode)} (expected 0)`,
  );

  const promptStatus = summary.promptStatus;
  add(
    "promptStatus",
    promptStatus === "completed",
    `promptStatus=${describe(promptStatus)} (expected completed)`,
  );

  const promptCompleted = summary.promptCompleted;
  add(
    "promptCompleted",
    promptCompleted === true,
    `promptCompleted=${describe(promptCompleted)} (expected true)`,
  );

  const guardFailedEver = summary.guardFailedEver;
  add(
    "guardFailedEver",
    guardFailedEver === false,
    `guardFailedEver=${describe(guardFailedEver)} (expected false)`,
  );

  const auditFailedEver = summary.auditFailedEver;
  add(
    "auditFailedEver",
    auditFailedEver === false,
    `auditFailedEver=${describe(auditFailedEver)} (expected false)`,
  );

  const outsideScope = summary.outsideScope;
  const outsideScopeOk = Array.isArray(outsideScope) && outsideScope.length === 0;
  add(
    "outsideScope",
    outsideScopeOk,
    !Array.isArray(outsideScope)
      ? `outsideScope=${describe(outsideScope)} (expected [])`
      : outsideScope.length === 0
        ? "outsideScope=[]"
        : `outsideScope has ${outsideScope.length} path(s): ${outsideScope.join(", ")}`,
  );

  const baseline = summary.baselineMetric;
  const baselineOk = isFiniteNumber(baseline);
  add(
    "baselineMetric",
    baselineOk,
    `baselineMetric=${describe(baseline)} (expected finite number)`,
  );

  const best = summary.bestMetric;
  const bestOk = isFiniteNumber(best);
  add(
    "bestMetric",
    bestOk,
    `bestMetric=${describe(best)} (expected finite number)`,
  );

  const improved =
    isFiniteNumber(baseline) &&
    isFiniteNumber(best) &&
    (direction === "lower" ? best < baseline : best > baseline);
  add(
    "improved",
    improved,
    `bestMetric=${describe(best)} must be strictly ${direction === "lower" ? "less" : "greater"} than baselineMetric=${describe(baseline)} (${direction} is better)`,
  );

  if (input.initialCommit !== undefined && typeof summary.baselineCommit === "string") {
    const declared = summary.baselineCommit;
    const matches = declared.toLowerCase() === input.initialCommit.toLowerCase();
    add(
      "baselineCommit",
      matches,
      matches
        ? `baselineCommit=${declared}`
        : `summary.baselineCommit=${describe(declared)} does not match repository root ${input.initialCommit}`,
    );
  }

  const shouldCheckCommits =
    input.commits !== undefined || input.requireCommits === true || improved;
  if (shouldCheckCommits) {
    const commits = input.commits;
    if (commits === undefined) {
      add(
        "commits",
        false,
        improved
          ? "commit evidence is required when the metric improved, but none was provided"
          : "commit evidence is required but none was provided",
      );
      add("commitScope", false, "no commit paths provided to check against work/");
    } else {
      const presentOk = !improved || commits.length > 0;
      add(
        "commits",
        presentOk,
        commits.length > 0
          ? `${commits.length} commit(s) in range`
          : improved
            ? "no commits found while the metric improved"
            : "no commits found (metric did not improve)",
      );

      const badPaths: string[] = [];
      let pathCount = 0;
      for (const commit of commits) {
        for (const path of commit.paths) {
          pathCount += 1;
          if (!isWorkPath(path)) badPaths.push(path);
        }
      }
      const scopeOk = badPaths.length === 0 && (!improved || pathCount > 0);
      add(
        "commitScope",
        scopeOk,
        badPaths.length > 0
          ? `paths outside work/: ${badPaths.join(", ")}`
          : pathCount > 0
            ? `${pathCount} changed path(s) all under work/`
            : improved
              ? "no changed paths in commit range (work/ evidence missing)"
              : "0 changed path(s) (no improvement)",
      );
    }
  }

  if (input.worktreeDirty !== undefined) {
    const dirty = input.worktreeDirty;
    add(
      "worktreeClean",
      dirty.length === 0,
      dirty.length === 0
        ? "working tree is clean"
        : `working tree has ${dirty.length} dirty path(s): ${dirty.join(", ")}`,
    );
  }

  return { ok: checks.every((entry) => entry.ok), improved, checks };
}

/**
 * Parse the JSON text of an autoresearch `summary.json` file.
 * Throws a clear error when the text is not a JSON object.
 */
export function parseAutoresearchSummary(jsonText: string): AutoresearchSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`autoresearch summary: invalid JSON (${message})`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("autoresearch summary: expected a JSON object");
  }
  return parsed as AutoresearchSummary;
}

/**
 * Return the root commit of a repository (`git rev-list --max-parents=0 HEAD`).
 * Read-only; throws when git fails or the repository has no commits.
 */
export function initialCommitOf(repoDir: string): string {
  const result = spawnSync("git", ["-C", repoDir, "rev-list", "--max-parents=0", "HEAD"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`git rev-list failed in ${repoDir}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? "").trim() || `exit ${String(result.status)}`;
    throw new Error(`git rev-list failed in ${repoDir}: ${detail}`);
  }
  const first = String(result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
  if (first === undefined) {
    throw new Error(`git rev-list returned no commits in ${repoDir}`);
  }
  return first;
}

/**
 * List commits in `fromRef..toRef` (default `HEAD`) with the paths each commit
 * changed, using `git log --format=%H --name-only --no-renames
 * --diff-merges=first-parent` so merge commits report conflict resolution
 * paths against their first parent. Read-only; no shell is invoked. Throws on
 * git failure.
 */
export async function gitCommitsInRange(
  repoDir: string,
  fromRef: string,
  toRef = "HEAD",
): Promise<AutoresearchCommit[]> {
  if (fromRef.trim() === "") throw new Error("gitCommitsInRange: fromRef must not be empty");
  if (toRef.trim() === "") throw new Error("gitCommitsInRange: toRef must not be empty");
  const range = `${fromRef}..${toRef}`;
  const result = spawnSync(
    "git",
    [
      "-C",
      repoDir,
      "log",
      "--format=%H",
      "--name-only",
      "--no-renames",
      "--diff-merges=first-parent",
      range,
      "--",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) {
    throw new Error(`git log failed in ${repoDir}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? "").trim() || `exit ${String(result.status)}`;
    throw new Error(`git log failed in ${repoDir} (${range}): ${detail}`);
  }

  const commits: AutoresearchCommit[] = [];
  let current: AutoresearchCommit | undefined;
  const hashLine = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
  for (const rawLine of String(result.stdout ?? "").split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") continue;
    if (hashLine.test(line)) {
      current = { hash: line, paths: [] };
      commits.push(current);
    } else if (current !== undefined) {
      current.paths.push(line);
    }
  }
  return commits;
}

/**
 * List dirty paths in `repoDir`, using
 * `git status --porcelain=v1 -z --untracked-files=all`. Handles modified,
 * staged, untracked, renamed and copied entries; rename/copy entries record
 * both the new and original paths. Read-only; throws on git failure.
 */
export async function gitWorktreeStatus(repoDir: string): Promise<string[]> {
  const result = spawnSync(
    "git",
    ["-C", repoDir, "status", "--porcelain=v1", "-z", "--untracked-files=all"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) {
    throw new Error(`git status failed in ${repoDir}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? "").trim() || `exit ${String(result.status)}`;
    throw new Error(`git status failed in ${repoDir}: ${detail}`);
  }

  const tokens = String(result.stdout ?? "").split("\0");
  const paths: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const record = tokens[index]!;
    if (record === "") continue;
    if (record.length < 4 || record[2] !== " ") {
      throw new Error(`git status returned an unexpected record in ${repoDir}: ${JSON.stringify(record)}`);
    }
    const status = record.slice(0, 2);
    const path = record.slice(3);
    if (path !== "") paths.push(path);
    if (status.includes("R") || status.includes("C")) {
      index += 1;
      const original = tokens[index];
      if (original !== undefined && original !== "") paths.push(original);
    }
  }
  return paths;
}
