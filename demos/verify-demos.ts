/**
 * Demo manifest runner for bettermux standalones.
 *
 * Executes every demo declared in `demos/demo-manifest.json` in a child process,
 * checks its declared golden assertions, and prints PASS/FAIL per demo.
 * Hermetic by construction: sibling env vars named in the manifest are unset, and
 * `${root}` in commands/env expands to this checkout so nothing depends on a host path.
 *
 * Usage: bun demos/verify-demos.ts [--manifest demos/demo-manifest.json] [--json]
 *
 * Exit codes: 0 all required demos pass, 1 any required demo failed, 2 usage error.
 * No network access. Writes nothing.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface Assertion {
  path: string;
  equals?: unknown;
  length?: number;
  matches?: string;
}
interface Demo {
  id: string;
  tier: 1 | 2;
  claim: string;
  command: string[];
  env?: { unset?: string[]; set?: Record<string, string> };
  requires?: { siblings?: string[]; binaries?: string[]; network?: boolean };
  optional?: boolean;
  golden?: { sha256_stdout?: string; assertions?: Assertion[] };
}
interface Manifest {
  kind: string;
  schema_version: number;
  demos: Demo[];
}
interface Result {
  id: string;
  status: "pass" | "fail" | "skip";
  detail: string;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = argv.indexOf("--manifest");
if (flag >= 0 && argv[flag + 1] === undefined) {
  console.error("bettermux demos: --manifest requires a path");
  process.exit(2);
}
const manifestPath = resolve(root, flag >= 0 ? argv[flag + 1]! : "demos/demo-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
if (manifest.kind !== "bettermux-demo-manifest" || manifest.schema_version !== 1) {
  console.error("bettermux demos: unsupported manifest kind/schema_version");
  process.exit(2);
}

const expand = (text: string): string => text.replaceAll("${root}", root);

function pick(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const segment of path.split(".")) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
    } else if (current !== null && typeof current === "object") {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

const results: Result[] = [];
for (const demo of manifest.demos) {
  const missingBinaries = (demo.requires?.binaries ?? []).filter((binary) => {
    const probe = spawnSync(binary, ["-V"], { encoding: "utf8" });
    return probe.error !== undefined;
  });
  if (missingBinaries.length > 0) {
    results.push({
      id: demo.id,
      status: demo.optional === true ? "skip" : "fail",
      detail: `missing binaries: ${missingBinaries.join(", ")}`,
    });
    continue;
  }
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  for (const name of demo.env?.unset ?? []) delete env[name];
  for (const [name, value] of Object.entries(demo.env?.set ?? {})) env[name] = expand(value);
  const command = demo.command.map(expand);
  const proc = spawnSync(command[0]!, command.slice(1), { cwd: root, env, encoding: "utf8" });
  if (proc.error !== undefined) {
    results.push({ id: demo.id, status: "fail", detail: `spawn: ${proc.error.message}` });
    continue;
  }
  if (proc.status !== 0) {
    const stderr = (proc.stderr ?? "").trim().split("\n")[0] ?? "";
    results.push({ id: demo.id, status: "fail", detail: `exit ${String(proc.status)}: ${stderr}` });
    continue;
  }
  const stdout = proc.stdout ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    results.push({ id: demo.id, status: "fail", detail: "stdout is not JSON" });
    continue;
  }
  const failures: string[] = [];
  if (demo.golden?.sha256_stdout !== undefined) {
    const actual = createHash("sha256").update(stdout).digest("hex");
    if (actual !== demo.golden.sha256_stdout) {
      failures.push(`stdout sha256 ${actual} != ${demo.golden.sha256_stdout}`);
    }
  }
  for (const assertion of demo.golden?.assertions ?? []) {
    const actual = pick(parsed, assertion.path);
    if (assertion.equals !== undefined && JSON.stringify(actual) !== JSON.stringify(assertion.equals)) {
      failures.push(`${assertion.path}=${JSON.stringify(actual)} != ${JSON.stringify(assertion.equals)}`);
    }
    if (assertion.length !== undefined && (!Array.isArray(actual) || actual.length !== assertion.length)) {
      failures.push(`${assertion.path} length ${Array.isArray(actual) ? actual.length : "n/a"} != ${assertion.length}`);
    }
    if (assertion.matches !== undefined && !new RegExp(assertion.matches).test(String(actual))) {
      failures.push(`${assertion.path}=${JSON.stringify(actual)} !~ /${assertion.matches}/`);
    }
  }
  results.push({
    id: demo.id,
    status: failures.length === 0 ? "pass" : "fail",
    detail: failures.length === 0 ? "golden ok" : failures.join("; "),
  });
}

const failed = results.filter((result) => result.status === "fail");
const ok = failed.length === 0;
if (argv.includes("--json")) {
  process.stdout.write(
    `${JSON.stringify({ kind: "bettermux-demo-verify", ok, manifest: manifestPath, results }, null, 2)}\n`,
  );
} else {
  for (const result of results) console.log(`${result.status.toUpperCase()} ${result.id}: ${result.detail}`);
  console.log(
    ok ? `demo manifest OK (${results.length} demos)` : `demo manifest FAILED (${failed.length} of ${results.length})`,
  );
}
process.exit(ok ? 0 : 1);
