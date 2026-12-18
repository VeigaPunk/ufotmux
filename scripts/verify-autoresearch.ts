#!/usr/bin/env bun
/**
 * CLI: run one bounded rosebutton-agent autoresearch loop on scratch, or
 * validate an existing summary.json + git repository offline.
 *
 * Exit 0 iff the evidence verdict is ok; usage/read errors exit 2.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AutoresearchSummary, AutoresearchVerdict } from "../src/contracts.ts";
import { siblingDir } from "../src/paths.ts";
import { runAutoresearchLoop, type AutoresearchKind, type RunAutoresearchResult } from "../src/autoresearch/run.ts";
import {
  evaluateAutoresearchEvidence,
  gitCommitsInRange,
  gitWorktreeStatus,
  initialCommitOf,
  parseAutoresearchSummary,
  type AutoresearchCommit,
} from "../src/autoresearch/verify.ts";

const DEFAULT_RUN_ROOT = "/fast/scratch/ufotmux/autoresearch-runs";

interface CliOptions {
  kind?: AutoresearchKind;
  dir?: string;
  iterations: number;
  maxSeconds: number;
  model: string;
  json: boolean;
  summary?: string;
  commitsFrom?: string;
  direction?: "lower" | "higher";
  requireCommits: boolean;
}

class UsageError extends Error {}

function usageText(): string {
  return [
    "usage: bun scripts/verify-autoresearch.ts --kind <decode|colour> --dir <scratch-dir> [--iterations 2] [--max-seconds 300] [--model @m_flash] [--json]",
    "       bun scripts/verify-autoresearch.ts --summary <summary.json> [--commits-from <repoDir>] [--direction lower|higher] [--require-commits] [--json]",
    "",
    `Live runs require an explicit --dir outside the bettermux checkout and /tmp.`,
    `Suggested default: ${DEFAULT_RUN_ROOT}/<kind>-<timestamp>`,
    "Offline mode validates an existing summary.json (and git commits + clean worktree when --commits-from is given) without running the loop.",
    "Improved metrics require commit evidence; a summary alone cannot pass.",
  ].join("\n");
}

function positiveInteger(flag: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new UsageError(`${flag} must be a positive integer`);
  return value;
}

function requiredValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index];
  if (value === undefined) throw new UsageError(`${flag} needs a value`);
  return value;
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    iterations: 2,
    maxSeconds: 300,
    model: "@m_flash",
    json: false,
    requireCommits: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--kind") {
      const value = requiredValue(argv, ++index, "--kind");
      if (value !== "decode" && value !== "colour") throw new UsageError("--kind must be decode or colour");
      options.kind = value;
    } else if (arg === "--dir") {
      options.dir = requiredValue(argv, ++index, "--dir");
    } else if (arg === "--iterations") {
      options.iterations = positiveInteger("--iterations", requiredValue(argv, ++index, "--iterations"));
    } else if (arg === "--max-seconds") {
      options.maxSeconds = positiveInteger("--max-seconds", requiredValue(argv, ++index, "--max-seconds"));
    } else if (arg === "--model") {
      const value = requiredValue(argv, ++index, "--model");
      if (value.trim() === "") throw new UsageError("--model must not be empty");
      options.model = value;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--summary") {
      options.summary = requiredValue(argv, ++index, "--summary");
    } else if (arg === "--commits-from") {
      options.commitsFrom = requiredValue(argv, ++index, "--commits-from");
    } else if (arg === "--direction") {
      const value = requiredValue(argv, ++index, "--direction");
      if (value !== "lower" && value !== "higher") throw new UsageError("--direction must be lower or higher");
      options.direction = value;
    } else if (arg === "--require-commits") {
      options.requireCommits = true;
    } else {
      throw new UsageError(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function ensureEnvDefaults(): void {
  if (process.env.RB_ROSEBUTTON_DIR === undefined || process.env.RB_ROSEBUTTON_DIR.trim() === "") {
    process.env.RB_ROSEBUTTON_DIR = siblingDir("rosebutton");
  }
  if (process.env.RB_XXT_DIR === undefined || process.env.RB_XXT_DIR.trim() === "") {
    process.env.RB_XXT_DIR = siblingDir("rosebuttonxxt");
  }
}

function printVerdict(verdict: AutoresearchVerdict): void {
  console.log(`verdict: ${verdict.ok ? "ok" : "fail"} (improved=${verdict.improved ? "yes" : "no"})`);
  for (const check of verdict.checks) {
    console.log(`  ${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
  }
}

function printLiveResult(result: RunAutoresearchResult, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.stdout.trim() !== "") console.log(result.stdout.trimEnd());
  if (result.stderr.trim() !== "") console.error(result.stderr.trimEnd());
  if (result.summaryPath !== undefined) console.log(`summary: ${result.summaryPath}`);
  if (result.verdict !== undefined) printVerdict(result.verdict);
  console.log(`autoresearch verify: ${result.ok ? "OK" : "FAIL"} (exit ${result.exitCode})`);
}

async function runLive(options: CliOptions): Promise<number> {
  if (options.kind === undefined) throw new UsageError("--kind is required for live runs (decode or colour)");
  if (options.dir === undefined || options.dir.trim() === "") {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
    throw new UsageError(
      `--dir is required for live runs (suggested: ${DEFAULT_RUN_ROOT}/${options.kind}-${stamp})`,
    );
  }
  ensureEnvDefaults();
  const result = await runAutoresearchLoop({
    kind: options.kind,
    repoDir: options.dir,
    iterations: options.iterations,
    maxSeconds: options.maxSeconds,
    model: options.model,
  });
  printLiveResult(result, options.json);
  if (result.ok) return 0;
  return result.exitCode === 0 ? 1 : result.exitCode;
}

async function runOffline(options: CliOptions, summaryInput: string): Promise<number> {
  const summaryPath = resolve(summaryInput);
  let text: string;
  try {
    text = readFileSync(summaryPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`verify-autoresearch: cannot read summary ${summaryPath}: ${message}`);
    return 2;
  }

  let summary: AutoresearchSummary;
  try {
    summary = parseAutoresearchSummary(text);
  } catch (error) {
    console.error(`verify-autoresearch: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  let commits: AutoresearchCommit[] | undefined;
  let worktreeDirty: string[] | undefined;
  let repoInitial: string | undefined;
  if (options.commitsFrom !== undefined && options.commitsFrom !== "") {
    const repoDir = resolve(options.commitsFrom);
    try {
      repoInitial = initialCommitOf(repoDir);
      commits = await gitCommitsInRange(repoDir, repoInitial, "HEAD");
      worktreeDirty = await gitWorktreeStatus(repoDir);
    } catch (error) {
      console.error(`verify-autoresearch: git evidence failed: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }

  const direction =
    options.direction ?? (summary.direction === "higher" ? "higher" : "lower");
  const verdict = evaluateAutoresearchEvidence({
    summary,
    commits,
    worktreeDirty,
    initialCommit: repoInitial,
    direction,
    requireCommits: options.requireCommits,
  });

  if (options.json) {
    console.log(JSON.stringify({ ...verdict, summaryPath }, null, 2));
  } else {
    console.log(`summary: ${summaryPath}${commits === undefined ? " (no git evidence)" : ""}`);
    printVerdict(verdict);
  }
  return verdict.ok ? 0 : 1;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(usageText());
    return 0;
  }

  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`verify-autoresearch: ${error.message}`);
      console.error(usageText());
      return 2;
    }
    throw error;
  }

  try {
    if (options.summary !== undefined) return await runOffline(options, options.summary);
    return await runLive(options);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`verify-autoresearch: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

process.exitCode = await main();
