import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { AutoresearchSummary, AutoresearchVerdict } from "../src/contracts.ts";
import {
  evaluateAutoresearchEvidence,
  gitCommitsInRange,
  gitWorktreeStatus,
  initialCommitOf,
  parseAutoresearchSummary,
} from "../src/autoresearch/verify.ts";
import {
  runAutoresearchLoop,
  type AutoresearchSpawnImpl,
  type AutoresearchSpawnOptions,
  type AutoresearchSpawnResult,
} from "../src/autoresearch/run.ts";

const WORKTREE_ROOT = resolve(import.meta.dir, "..");
const TEST_SCRATCH = process.env.BETTERMUX_TEST_TMPDIR?.trim();
const WORKTREE_OUT_TMP = TEST_SCRATCH
  ? join(TEST_SCRATCH, "autoresearch-out")
  : join(WORKTREE_ROOT, "out", "test-tmp");
const LANE_SCRATCH_TMP = TEST_SCRATCH
  ? join(TEST_SCRATCH, "autoresearch-lane")
  : join(homedir(), ".cache", "bettermux-test-scratch", "autoresearch-lane");
const CLI_SCRIPT = join(WORKTREE_ROOT, "scripts", "verify-autoresearch.ts");

const createdDirs: string[] = [];

function makeTempDir(base: string, prefix: string): string {
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, `${prefix}-`));
  createdDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  for (const base of [WORKTREE_OUT_TMP, LANE_SCRATCH_TMP]) {
    try {
      rmdirSync(base);
    } catch {
      // absent or not empty — leave parent scratch alone
    }
  }
});

function git(dir: string, args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "autoresearch-test@example.com"]);
  git(dir, ["config", "user.name", "Autoresearch Test"]);
}

function commitFiles(dir: string, files: Record<string, string>, message: string): string {
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(dir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function cleanSummary(overrides: Partial<AutoresearchSummary> = {}): AutoresearchSummary {
  return {
    outcome: "capped",
    ompExitCode: 0,
    promptStatus: "completed",
    promptCompleted: true,
    guardFailedEver: false,
    auditFailedEver: false,
    outsideScope: [],
    baselineMetric: 100,
    bestMetric: 80,
    ...overrides,
  };
}

function checkOf(verdict: AutoresearchVerdict, name: string) {
  return verdict.checks.find((entry) => entry.name === name);
}

describe("evaluateAutoresearchEvidence", () => {
  test("passes a clean strict improvement with work/ commits", () => {
    const verdict = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "a".repeat(40), paths: ["work/color/index.js", "work/color/parse.js"] }],
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.improved).toBe(true);
    expect(verdict.checks.every((entry) => entry.ok)).toBe(true);
    expect(checkOf(verdict, "commitScope")?.ok).toBe(true);
  });

  test("accepts settled outcome as well as capped", () => {
    const verdict = evaluateAutoresearchEvidence({
      summary: cleanSummary({ outcome: "settled" }),
      commits: [{ hash: "d".repeat(40), paths: ["work/color/index.js"] }],
    });
    expect(verdict.ok).toBe(true);
  });

  test("rejects an improved metric with no commit evidence", () => {
    const verdict = evaluateAutoresearchEvidence({ summary: cleanSummary() });
    expect(verdict.improved).toBe(true);
    expect(verdict.ok).toBe(false);
    expect(checkOf(verdict, "commits")?.ok).toBe(false);
    expect(checkOf(verdict, "commits")?.detail).toContain("metric improved");
    expect(checkOf(verdict, "commitScope")?.ok).toBe(false);
  });

  test("checks worktreeClean only when worktree status is provided", () => {
    const commits = [{ hash: "e".repeat(40), paths: ["work/color/index.js"] }];
    const clean = evaluateAutoresearchEvidence({ summary: cleanSummary(), commits, worktreeDirty: [] });
    expect(clean.ok).toBe(true);
    expect(checkOf(clean, "worktreeClean")?.ok).toBe(true);

    const omitted = evaluateAutoresearchEvidence({ summary: cleanSummary(), commits });
    expect(omitted.ok).toBe(true);
    expect(checkOf(omitted, "worktreeClean")).toBeUndefined();

    const dirty = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits,
      worktreeDirty: ["work/color/index.js", "work/untracked.txt"],
    });
    expect(dirty.ok).toBe(false);
    expect(checkOf(dirty, "worktreeClean")?.ok).toBe(false);
    expect(checkOf(dirty, "worktreeClean")?.detail).toContain("work/color/index.js");
    expect(checkOf(dirty, "worktreeClean")?.detail).toContain("work/untracked.txt");
  });

  test("fails when summary.baselineCommit does not match the repository root", () => {
    const commits = [{ hash: "e".repeat(40), paths: ["work/color/index.js"] }];
    const root = "a".repeat(40);
    const matching = evaluateAutoresearchEvidence({
      summary: cleanSummary({ baselineCommit: root }),
      commits,
      initialCommit: root,
    });
    expect(matching.ok).toBe(true);
    expect(checkOf(matching, "baselineCommit")?.ok).toBe(true);

    const mismatched = evaluateAutoresearchEvidence({
      summary: cleanSummary({ baselineCommit: "f".repeat(40) }),
      commits,
      initialCommit: root,
    });
    expect(mismatched.ok).toBe(false);
    expect(checkOf(mismatched, "baselineCommit")?.ok).toBe(false);
    expect(checkOf(mismatched, "baselineCommit")?.detail).toContain("does not match repository root");
  });

  test("fails when guardFailedEver is true", () => {
    const verdict = evaluateAutoresearchEvidence({ summary: cleanSummary({ guardFailedEver: true }) });
    expect(verdict.ok).toBe(false);
    expect(checkOf(verdict, "guardFailedEver")?.ok).toBe(false);
  });

  test("fails when auditFailedEver is true", () => {
    const verdict = evaluateAutoresearchEvidence({ summary: cleanSummary({ auditFailedEver: true }) });
    expect(verdict.ok).toBe(false);
    expect(checkOf(verdict, "auditFailedEver")?.ok).toBe(false);
  });

  test("fails when outsideScope is non-empty or missing", () => {
    const nonEmpty = evaluateAutoresearchEvidence({
      summary: cleanSummary({ outsideScope: ["bench/guard.ts"] }),
    });
    expect(nonEmpty.ok).toBe(false);
    expect(checkOf(nonEmpty, "outsideScope")?.ok).toBe(false);

    const missing = evaluateAutoresearchEvidence({
      summary: cleanSummary({ outsideScope: undefined }),
    });
    expect(missing.ok).toBe(false);
    expect(checkOf(missing, "outsideScope")?.ok).toBe(false);
  });

  test("fails when outcome is not capped or settled", () => {
    for (const outcome of ["timeout", "aborted", "refused", "audit_failed", "exited", undefined]) {
      const verdict = evaluateAutoresearchEvidence({ summary: cleanSummary({ outcome }) });
      expect(verdict.ok).toBe(false);
      expect(checkOf(verdict, "outcome")?.ok).toBe(false);
    }
  });

  test("fails on non-zero or missing ompExitCode and incomplete prompt fields", () => {
    const nonZero = evaluateAutoresearchEvidence({ summary: cleanSummary({ ompExitCode: 2 }) });
    expect(nonZero.ok).toBe(false);
    expect(checkOf(nonZero, "ompExitCode")?.ok).toBe(false);

    const missingExit = evaluateAutoresearchEvidence({ summary: cleanSummary({ ompExitCode: undefined }) });
    expect(missingExit.ok).toBe(false);
    expect(checkOf(missingExit, "ompExitCode")?.ok).toBe(false);

    const aborted = evaluateAutoresearchEvidence({ summary: cleanSummary({ promptStatus: "aborted" }) });
    expect(aborted.ok).toBe(false);
    expect(checkOf(aborted, "promptStatus")?.ok).toBe(false);

    const notCompleted = evaluateAutoresearchEvidence({ summary: cleanSummary({ promptCompleted: false }) });
    expect(notCompleted.ok).toBe(false);
    expect(checkOf(notCompleted, "promptCompleted")?.ok).toBe(false);
  });

  test("fails when metrics are not finite or not strictly improved", () => {
    const equal = evaluateAutoresearchEvidence({ summary: cleanSummary({ bestMetric: 100 }) });
    expect(equal.ok).toBe(false);
    expect(equal.improved).toBe(false);
    expect(checkOf(equal, "improved")?.ok).toBe(false);

    const worse = evaluateAutoresearchEvidence({ summary: cleanSummary({ bestMetric: 120 }) });
    expect(worse.ok).toBe(false);
    expect(worse.improved).toBe(false);

    const nan = evaluateAutoresearchEvidence({ summary: cleanSummary({ baselineMetric: Number.NaN }) });
    expect(nan.ok).toBe(false);
    expect(checkOf(nan, "baselineMetric")?.ok).toBe(false);
    expect(nan.improved).toBe(false);

    const missing = evaluateAutoresearchEvidence({ summary: cleanSummary({ bestMetric: null }) });
    expect(missing.ok).toBe(false);
    expect(checkOf(missing, "bestMetric")?.ok).toBe(false);
  });

  test("supports direction higher", () => {
    const higher = cleanSummary({ baselineMetric: 1, bestMetric: 2 });
    const verdict = evaluateAutoresearchEvidence({
      summary: higher,
      direction: "higher",
      commits: [{ hash: "b".repeat(40), paths: ["work/decode/dualsense.ts"] }],
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.improved).toBe(true);

    const wrongDirection = evaluateAutoresearchEvidence({ summary: higher, direction: "lower" });
    expect(wrongDirection.ok).toBe(false);
    expect(wrongDirection.improved).toBe(false);

    const lowerWrong = evaluateAutoresearchEvidence({
      summary: cleanSummary({ baselineMetric: 2, bestMetric: 1 }),
      direction: "higher",
    });
    expect(lowerWrong.ok).toBe(false);
    expect(lowerWrong.improved).toBe(false);
  });

  test("defaults direction from summary.direction", () => {
    const verdict = evaluateAutoresearchEvidence({
      summary: cleanSummary({ baselineMetric: 1, bestMetric: 2, direction: "higher" }),
      commits: [{ hash: "c".repeat(40), paths: ["work/color/index.js"] }],
    });
    expect(verdict.improved).toBe(true);
    expect(verdict.ok).toBe(true);
    expect(checkOf(verdict, "improved")?.detail).toContain("higher is better");
  });

  test("fails when commits touch frozen paths or escape via ..", () => {
    const bench = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "c".repeat(40), paths: ["work/color/index.js", "bench/guard.ts"] }],
    });
    expect(bench.ok).toBe(false);
    expect(checkOf(bench, "commitScope")?.ok).toBe(false);

    const frozen = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "c".repeat(40), paths: ["autoresearch.sh"] }],
    });
    expect(frozen.ok).toBe(false);

    const escape = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "c".repeat(40), paths: ["work/../bench/guard.ts"] }],
    });
    expect(escape.ok).toBe(false);
    expect(checkOf(escape, "commitScope")?.ok).toBe(false);

    const absolute = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "c".repeat(40), paths: ["/work/color/index.js"] }],
    });
    expect(absolute.ok).toBe(false);
  });

  test("fails when improved but no commits exist, and when commits are required but absent", () => {
    const empty = evaluateAutoresearchEvidence({ summary: cleanSummary(), commits: [] });
    expect(empty.ok).toBe(false);
    expect(checkOf(empty, "commits")?.ok).toBe(false);

    const omitted = evaluateAutoresearchEvidence({ summary: cleanSummary() });
    expect(omitted.ok).toBe(false);
    expect(checkOf(omitted, "commits")?.ok).toBe(false);
    expect(checkOf(omitted, "commitScope")?.ok).toBe(false);

    const required = evaluateAutoresearchEvidence({ summary: cleanSummary(), requireCommits: true });
    expect(required.ok).toBe(false);
    expect(checkOf(required, "commits")?.ok).toBe(false);
    expect(checkOf(required, "commitScope")?.ok).toBe(false);

    const emptyPathCommit = evaluateAutoresearchEvidence({
      summary: cleanSummary(),
      commits: [{ hash: "e".repeat(40), paths: [] }],
    });
    expect(emptyPathCommit.ok).toBe(false);
    expect(checkOf(emptyPathCommit, "commits")?.ok).toBe(true);
    expect(checkOf(emptyPathCommit, "commitScope")?.ok).toBe(false);
  });
});

describe("parseAutoresearchSummary", () => {
  test("parses a summary object and rejects invalid input", () => {
    const parsed = parseAutoresearchSummary(JSON.stringify(cleanSummary({ direction: "lower" })));
    expect(parsed.bestMetric).toBe(80);
    expect(parsed.direction).toBe("lower");

    expect(() => parseAutoresearchSummary("{not json")).toThrow(/invalid JSON/);
    expect(() => parseAutoresearchSummary("[]")).toThrow(/JSON object/);
    expect(() => parseAutoresearchSummary("null")).toThrow(/JSON object/);
  });
});

describe("gitCommitsInRange", () => {
  test("reads commits and paths from a tiny git repo", async () => {
    const repoDir = makeTempDir(WORKTREE_OUT_TMP, "git-range");
    initGitRepo(repoDir);
    const first = commitFiles(repoDir, { "work/a.txt": "a\n" }, "baseline");
    const second = commitFiles(
      repoDir,
      { "bench/b.txt": "b\n", "work/with space.txt": "c\n" },
      "change frozen and work paths",
    );

    expect(initialCommitOf(repoDir)).toBe(first);
    const commits = await gitCommitsInRange(repoDir, first);
    expect(commits).toHaveLength(1);
    expect(commits[0]!.hash).toBe(second);
    expect(commits[0]!.paths).toContain("bench/b.txt");
    expect(commits[0]!.paths).toContain("work/with space.txt");
    expect(commits[0]!.paths).toHaveLength(2);

    const emptyRange = await gitCommitsInRange(repoDir, first, first);
    expect(emptyRange).toEqual([]);

    await expect(gitCommitsInRange(repoDir, "no-such-ref")).rejects.toThrow(/git log failed/);
  });

  test("reports first-parent paths for merge commits and fails commitScope on an evil merge", async () => {
    const repoDir = makeTempDir(WORKTREE_OUT_TMP, "git-evil-merge");
    initGitRepo(repoDir);
    const first = commitFiles(
      repoDir,
      { "work/color/index.js": "base\n", "bench/guard.ts": "guard\n" },
      "baseline",
    );
    git(repoDir, ["checkout", "-q", "-b", "side"]);
    commitFiles(repoDir, { "work/color/index.js": "side\n" }, "side change");
    git(repoDir, ["checkout", "-q", "main"]);
    commitFiles(repoDir, { "work/color/index.js": "main\n" }, "main change");

    const merge = spawnSync("git", ["-C", repoDir, "merge", "--no-ff", "--no-commit", "side"], {
      encoding: "utf8",
    });
    expect(merge.status).not.toBe(0);
    writeFileSync(join(repoDir, "work/color/index.js"), "resolved\n");
    writeFileSync(join(repoDir, "bench/guard.ts"), "tampered\n");
    git(repoDir, ["add", "-A"]);
    git(repoDir, ["commit", "-q", "-m", "resolve conflict with frozen edit"]);
    const mergeHash = git(repoDir, ["rev-parse", "HEAD"]);

    const commits = await gitCommitsInRange(repoDir, first);
    const mergeCommit = commits.find((entry) => entry.hash === mergeHash);
    expect(mergeCommit).toBeDefined();
    expect(mergeCommit?.paths).toContain("work/color/index.js");
    expect(mergeCommit?.paths).toContain("bench/guard.ts");

    const verdict = evaluateAutoresearchEvidence({ summary: cleanSummary(), commits });
    expect(verdict.ok).toBe(false);
    expect(checkOf(verdict, "commitScope")?.ok).toBe(false);
    expect(checkOf(verdict, "commitScope")?.detail).toContain("bench/guard.ts");
  });
});

describe("gitWorktreeStatus", () => {
  test("reports modified, untracked and renamed paths from NUL porcelain output", async () => {
    const repoDir = makeTempDir(WORKTREE_OUT_TMP, "git-status");
    initGitRepo(repoDir);
    commitFiles(repoDir, { "work/mod.txt": "a\n", "work/old name.txt": "b\n" }, "baseline");
    expect(await gitWorktreeStatus(repoDir)).toEqual([]);

    writeFileSync(join(repoDir, "work/mod.txt"), "changed\n");
    writeFileSync(join(repoDir, "work/untracked name.txt"), "new\n");
    git(repoDir, ["mv", "work/old name.txt", "work/new name.txt"]);

    const dirty = await gitWorktreeStatus(repoDir);
    expect(dirty).toContain("work/mod.txt");
    expect(dirty).toContain("work/untracked name.txt");
    expect(dirty).toContain("work/old name.txt");
    expect(dirty).toContain("work/new name.txt");
    expect(dirty).toHaveLength(4);

    await expect(gitWorktreeStatus(join(repoDir, "missing"))).rejects.toThrow(/git status failed/);
  });
});

interface SpawnCall {
  command: string;
  args: string[];
  options: AutoresearchSpawnOptions;
}

function fakeAgentDir(root: string): string {
  const agentDir = join(root, "fake-rosebutton-agent");
  mkdirSync(join(agentDir, "autoresearch"), { recursive: true });
  writeFileSync(join(agentDir, "autoresearch", "make-repo.sh"), "#!/usr/bin/env bash\nexit 0\n");
  writeFileSync(join(agentDir, "autoresearch", "drive.ts"), "// stub\n");
  return agentDir;
}

function makeFakeSpawn(
  calls: SpawnCall[],
  setupRepo: (repoDir: string) => void,
  summaryOutDir: (repoDir: string) => string,
): AutoresearchSpawnImpl {
  return (command, args, options): AutoresearchSpawnResult => {
    calls.push({ command, args, options });
    if (command === "bash") {
      const repoDir = args[1]!;
      setupRepo(repoDir);
      const outDir = summaryOutDir(repoDir);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, "summary.json"),
        JSON.stringify(cleanSummary({ direction: "lower", bestMetric: 80, baselineMetric: 100 })),
      );
      return { status: 0, stdout: "make-repo ok\n", stderr: "" };
    }
    if (command === "bun") return { status: 0, stdout: "drive ok\n", stderr: "" };
    return { status: 1, stdout: "", stderr: `unexpected command ${command}` };
  };
}

describe("runAutoresearchLoop", () => {
  test("rejects a non-empty repoDir before spawning anything", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "nonempty");
    const repoDir = join(root, "repo");
    mkdirSync(repoDir);
    writeFileSync(join(repoDir, "keep.txt"), "x\n");

    const result = await runAutoresearchLoop({ kind: "colour", repoDir });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/empty/i);
    expect(readdirSync(repoDir)).toEqual(["keep.txt"]);
    expect(existsSync(`${repoDir}.tmp`)).toBe(false);
  });

  test("rejects paths inside the bettermux checkout and under /tmp", async () => {
    const inCheckout = join(WORKTREE_ROOT, ".autoresearch-validation-only");
    const checkoutResult = await runAutoresearchLoop({ kind: "colour", repoDir: inCheckout });
    expect(checkoutResult.ok).toBe(false);
    expect(checkoutResult.exitCode).toBe(2);
    expect(checkoutResult.stderr).toMatch(/bettermux checkout/);
    expect(existsSync(inCheckout)).toBe(false);

    const tmpTarget = "/tmp/bettermux-autoresearch-validation-only";
    const tmpResult = await runAutoresearchLoop({ kind: "colour", repoDir: tmpTarget });
    expect(tmpResult.ok).toBe(false);
    expect(tmpResult.exitCode).toBe(2);
    expect(tmpResult.stderr).toMatch(/\/tmp/);
    expect(existsSync(tmpTarget)).toBe(false);

    const relativeResult = await runAutoresearchLoop({ kind: "colour", repoDir: "relative-repo" });
    expect(relativeResult.ok).toBe(false);
    expect(relativeResult.exitCode).toBe(2);
    expect(relativeResult.stderr).toMatch(/absolute/);
  });

  test("rejects a rosebutton-agent dir without make-repo.sh", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "missing-agent");
    const agentDir = join(root, "empty-agent");
    mkdirSync(agentDir);
    const repoDir = join(root, "repo");

    const result = await runAutoresearchLoop({
      kind: "colour",
      repoDir,
      rosebuttonAgentDir: agentDir,
    });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(/make-repo\.sh/);
    expect(existsSync(repoDir)).toBe(false);
    expect(existsSync(`${repoDir}.tmp`)).toBe(false);
  });

  test("stops when make-repo.sh exits non-zero", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "make-fail");
    const agentDir = fakeAgentDir(root);
    const repoDir = join(root, "repo");
    const calls: SpawnCall[] = [];
    const spawnImpl: AutoresearchSpawnImpl = (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 7, stdout: "partial\n", stderr: "make-repo boom\n" };
    };

    const failed = await runAutoresearchLoop({
      kind: "decode",
      repoDir,
      rosebuttonAgentDir: agentDir,
      spawnImpl,
    });
    expect(failed.ok).toBe(false);
    expect(failed.exitCode).toBe(7);
    expect(failed.stdout).toBe("partial\n");
    expect(failed.stderr).toContain("make-repo boom");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe("bash");
    expect(existsSync(`${repoDir}.tmp`)).toBe(false);
  });

  test("builds args, verifies git evidence, and cleans scratch on success", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "loop-success");
    const agentDir = fakeAgentDir(root);
    const repoDir = join(root, "repo-colour");
    const calls: SpawnCall[] = [];
    let tmpExistedAtSpawn = false;

    const spawnImpl: AutoresearchSpawnImpl = makeFakeSpawn(
      calls,
      (targetRepo) => {
        tmpExistedAtSpawn = existsSync(`${targetRepo}.tmp`);
        initGitRepo(targetRepo);
        commitFiles(targetRepo, { ".gitignore": "autoresearch-out/\n", "work/color/index.js": "v1\n" }, "baseline");
        commitFiles(targetRepo, { "work/color/index.js": "v2\n" }, "optimize");
      },
      (targetRepo) => join(targetRepo, "autoresearch-out"),
    );

    const result = await runAutoresearchLoop({
      kind: "colour",
      repoDir,
      rosebuttonAgentDir: agentDir,
      spawnImpl,
    });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.summaryPath).toBe(join(repoDir, "autoresearch-out", "summary.json"));
    expect(result.summary?.bestMetric).toBe(80);
    expect(result.verdict?.ok).toBe(true);
    expect(result.stdout).toContain("make-repo ok");
    expect(result.stdout).toContain("drive ok");
    expect(calls).toHaveLength(2);

    const makeCall = calls[0]!;
    expect(makeCall.command).toBe("bash");
    expect(makeCall.args).toEqual([join(agentDir, "autoresearch", "make-repo.sh"), repoDir, "colour"]);
    expect(makeCall.options.cwd).toBe(agentDir);
    expect(makeCall.options.timeout).toBe(180_000);
    expect(makeCall.options.env?.TMPDIR).toBe(`${repoDir}.tmp`);
    expect(makeCall.options.env?.TMUX_TMPDIR).toBe(`${repoDir}.tmp`);
    expect(tmpExistedAtSpawn).toBe(true);
    expect(makeCall.options.env?.RB_ROSEBUTTON_DIR ?? "").not.toBe("");
    expect(makeCall.options.env?.RB_XXT_DIR ?? "").not.toBe("");

    const driveCall = calls[1]!;
    expect(driveCall.command).toBe("bun");
    expect(driveCall.args).toEqual([
      join(agentDir, "autoresearch", "drive.ts"),
      repoDir,
      "--model",
      "@m_flash",
      "--iterations",
      "2",
      "--max-seconds",
      "300",
    ]);
    expect(driveCall.options.cwd).toBe(agentDir);
    expect(driveCall.options.timeout).toBe(360_000);
    expect(driveCall.args).not.toContain("--out");
    expect(existsSync(`${repoDir}.tmp`)).toBe(false);
  });

  test("passes --out and reads summary from outDir", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "loop-outdir");
    const agentDir = fakeAgentDir(root);
    const repoDir = join(root, "repo-decode");
    const outDir = join(root, "evidence-out");
    const calls: SpawnCall[] = [];

    const spawnImpl = makeFakeSpawn(
      calls,
      (targetRepo) => {
        initGitRepo(targetRepo);
        commitFiles(targetRepo, { ".gitignore": "autoresearch-out/\n", "work/decode/dualsense.ts": "v1\n" }, "baseline");
        commitFiles(targetRepo, { "work/decode/dualsense.ts": "v2\n" }, "optimize");
      },
      () => outDir,
    );

    const result = await runAutoresearchLoop({
      kind: "decode",
      repoDir,
      outDir,
      iterations: 3,
      maxSeconds: 45,
      model: "@m_fast",
      rosebuttonAgentDir: agentDir,
      spawnImpl,
    });

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.summaryPath).toBe(join(outDir, "summary.json"));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args).toEqual([
      join(agentDir, "autoresearch", "drive.ts"),
      repoDir,
      "--model",
      "@m_fast",
      "--iterations",
      "3",
      "--max-seconds",
      "45",
      "--out",
      outDir,
    ]);
  });

  test("fails verdict when improved commits touch bench/", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "loop-bench");
    const agentDir = fakeAgentDir(root);
    const repoDir = join(root, "repo-bad");
    const calls: SpawnCall[] = [];

    const spawnImpl = makeFakeSpawn(
      calls,
      (targetRepo) => {
        initGitRepo(targetRepo);
        commitFiles(targetRepo, { ".gitignore": "autoresearch-out/\n", "work/color/index.js": "v1\n" }, "baseline");
        commitFiles(targetRepo, { "bench/guard.ts": "tampered\n" }, "tamper");
      },
      (targetRepo) => join(targetRepo, "autoresearch-out"),
    );

    const result = await runAutoresearchLoop({
      kind: "colour",
      repoDir,
      rosebuttonAgentDir: agentDir,
      spawnImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.verdict?.ok).toBe(false);
    expect(result.verdict?.checks.find((entry) => entry.name === "commitScope")?.ok).toBe(false);
  });

  test("fails verdict when the worktree has untracked files after commits", async () => {
    const root = makeTempDir(LANE_SCRATCH_TMP, "loop-dirty");
    const agentDir = fakeAgentDir(root);
    const repoDir = join(root, "repo-dirty");
    const calls: SpawnCall[] = [];

    const spawnImpl = makeFakeSpawn(
      calls,
      (targetRepo) => {
        initGitRepo(targetRepo);
        commitFiles(targetRepo, { ".gitignore": "autoresearch-out/\n", "work/color/index.js": "v1\n" }, "baseline");
        commitFiles(targetRepo, { "work/color/index.js": "v2\n" }, "optimize");
        writeFileSync(join(targetRepo, "work/untracked.txt"), "left behind\n");
      },
      (targetRepo) => join(targetRepo, "autoresearch-out"),
    );

    const result = await runAutoresearchLoop({
      kind: "colour",
      repoDir,
      rosebuttonAgentDir: agentDir,
      spawnImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.verdict?.ok).toBe(false);
    const worktreeCheck = result.verdict?.checks.find((entry) => entry.name === "worktreeClean");
    expect(worktreeCheck?.ok).toBe(false);
    expect(worktreeCheck?.detail).toContain("work/untracked.txt");
  });
});

describe("verify-autoresearch CLI", () => {
  test("requires an explicit --dir for live runs", () => {
    const result = spawnSync(process.execPath, [CLI_SCRIPT, "--kind", "colour"], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(String(result.stderr)).toMatch(/--dir is required/);
  });

  test("offline mode validates summary + commits and exits 0 iff ok", () => {
    const root = makeTempDir(WORKTREE_OUT_TMP, "cli-offline");
    const repoDir = join(root, "repo");
    initGitRepo(repoDir);
    commitFiles(repoDir, { "work/color/index.js": "v1\n" }, "baseline");
    commitFiles(repoDir, { "work/color/index.js": "v2\n" }, "optimize");
    const summaryPath = join(root, "summary.json");
    writeFileSync(summaryPath, JSON.stringify(cleanSummary({ direction: "lower" })));

    const summaryOnly = spawnSync(
      process.execPath,
      [CLI_SCRIPT, "--summary", summaryPath, "--json"],
      { encoding: "utf8" },
    );
    expect(summaryOnly.status).toBe(1);
    const summaryOnlyVerdict = JSON.parse(String(summaryOnly.stdout)) as {
      ok: boolean;
      improved: boolean;
      checks: { name: string; ok: boolean }[];
    };
    expect(summaryOnlyVerdict.ok).toBe(false);
    expect(summaryOnlyVerdict.improved).toBe(true);
    expect(summaryOnlyVerdict.checks.find((entry) => entry.name === "commits")?.ok).toBe(false);
    expect(summaryOnlyVerdict.checks.find((entry) => entry.name === "commitScope")?.ok).toBe(false);

    const ok = spawnSync(
      process.execPath,
      [CLI_SCRIPT, "--summary", summaryPath, "--commits-from", repoDir, "--json"],
      { encoding: "utf8" },
    );
    expect(ok.status).toBe(0);
    const parsed = JSON.parse(String(ok.stdout)) as {
      ok: boolean;
      improved: boolean;
      summaryPath: string;
      checks: { name: string; ok: boolean }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.improved).toBe(true);
    expect(parsed.summaryPath).toBe(summaryPath);
    expect(parsed.checks.find((entry) => entry.name === "worktreeClean")?.ok).toBe(true);

    const badRepo = join(root, "bad-repo");
    initGitRepo(badRepo);
    commitFiles(badRepo, { "work/color/index.js": "v1\n" }, "baseline");
    commitFiles(badRepo, { "bench/guard.ts": "tamper\n" }, "tamper");
    const bad = spawnSync(
      process.execPath,
      [CLI_SCRIPT, "--summary", summaryPath, "--commits-from", badRepo, "--json"],
      { encoding: "utf8" },
    );
    expect(bad.status).toBe(1);
    const badVerdict = JSON.parse(String(bad.stdout)) as { ok: boolean; checks: { name: string; ok: boolean }[] };
    expect(badVerdict.ok).toBe(false);
    expect(badVerdict.checks.find((entry) => entry.name === "commitScope")?.ok).toBe(false);
  });

  test("offline mode fails when the worktree has modified or untracked files", () => {
    const root = makeTempDir(WORKTREE_OUT_TMP, "cli-dirty");
    const summaryPath = join(root, "summary.json");
    writeFileSync(summaryPath, JSON.stringify(cleanSummary({ direction: "lower" })));

    const modifiedRepo = join(root, "modified-repo");
    initGitRepo(modifiedRepo);
    commitFiles(modifiedRepo, { "work/color/index.js": "v1\n" }, "baseline");
    commitFiles(modifiedRepo, { "work/color/index.js": "v2\n" }, "optimize");
    writeFileSync(join(modifiedRepo, "work/color/index.js"), "uncommitted\n");
    const modified = spawnSync(
      process.execPath,
      [CLI_SCRIPT, "--summary", summaryPath, "--commits-from", modifiedRepo, "--json"],
      { encoding: "utf8" },
    );
    expect(modified.status).toBe(1);
    const modifiedVerdict = JSON.parse(String(modified.stdout)) as {
      ok: boolean;
      checks: { name: string; ok: boolean; detail: string }[];
    };
    expect(modifiedVerdict.ok).toBe(false);
    const modifiedCheck = modifiedVerdict.checks.find((entry) => entry.name === "worktreeClean");
    expect(modifiedCheck?.ok).toBe(false);
    expect(modifiedCheck?.detail).toContain("work/color/index.js");

    const untrackedRepo = join(root, "untracked-repo");
    initGitRepo(untrackedRepo);
    commitFiles(untrackedRepo, { "work/color/index.js": "v1\n" }, "baseline");
    commitFiles(untrackedRepo, { "work/color/index.js": "v2\n" }, "optimize");
    writeFileSync(join(untrackedRepo, "work/untracked.txt"), "left behind\n");
    const untracked = spawnSync(
      process.execPath,
      [CLI_SCRIPT, "--summary", summaryPath, "--commits-from", untrackedRepo, "--json"],
      { encoding: "utf8" },
    );
    expect(untracked.status).toBe(1);
    const untrackedVerdict = JSON.parse(String(untracked.stdout)) as {
      ok: boolean;
      checks: { name: string; ok: boolean; detail: string }[];
    };
    expect(untrackedVerdict.ok).toBe(false);
    const untrackedCheck = untrackedVerdict.checks.find((entry) => entry.name === "worktreeClean");
    expect(untrackedCheck?.ok).toBe(false);
    expect(untrackedCheck?.detail).toContain("work/untracked.txt");
  });
});
