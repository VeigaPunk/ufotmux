#!/usr/bin/env bun
/**
 * Clean-clone public release gate. Builds from `git archive HEAD`, checks the
 * builder's two-way determinism proof, extracts the tarball, then exercises all
 * public capabilities in an empty environment with no network or private
 * siblings. `--allow-dirty` is a developer-only source-tree smoke mode; release
 * verification defaults to a clean commit and a genuinely archived clone.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const allowDirty = args.includes("--allow-dirty");
if (args.some((arg) => arg !== "--allow-dirty" && arg !== "--json")) {
  throw new Error("usage: bun scripts/verify-standalone.ts [--json] [--allow-dirty]");
}
const PACKAGE_VERSION = String((JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: unknown }).version);
const PACKAGE_DIR = `bettermux-${PACKAGE_VERSION}`;
const OUTPUT = join(ROOT, "out", "release");
mkdirSync(join(ROOT, "out"), { recursive: true });
// Keep the sandbox outside /home/vgpnk/Projects: bwrap hides that path, and a
// cwd or extracted package underneath it would disappear before chdir.
const WORK_ROOT = process.env.BETVERIFY_ROOT ?? "/fast/scratch";
mkdirSync(WORK_ROOT, { recursive: true });
const WORK = mkdtempSync(join(WORK_ROOT, "bmv-gate-"));
const HOME = join(WORK, "home");
const TMP = join(WORK, "tmp");
const PROBE_TMP = process.env.BETVERIFY_TMPDIR ?? join(WORK, "probe");
const TOOLS = join(WORK, "tools");
for (const directory of [HOME, TMP, PROBE_TMP, TOOLS]) mkdirSync(directory, { recursive: true });
symlinkSync(process.execPath, join(TOOLS, "bun"));
const fnmNode = join(process.env.HOME ?? "", ".local/share/fnm/aliases/default/bin/node");
const hasFnmNode = existsSync(fnmNode);
if (hasFnmNode) symlinkSync(fnmNode, join(TOOLS, "node"));

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
  if (!args.includes("--json")) console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}
function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function available(command: string): string | undefined {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    const candidate = join(directory, command);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}
function isolatedCommand(command: string, args: string[], cwd: string): { command: string; args: string[] } {
  const env = [
    "-i", `HOME=${HOME}`, `TMPDIR=${TMP}`, `BETVERIFY_TMPDIR=${PROBE_TMP}`,
    `BETTERMUX_PROBE_TMPDIR=${PROBE_TMP}`, `PATH=${TOOLS}`, "LANG=C", "LC_ALL=C", "TZ=UTC",
    `BUN_BIN=${process.execPath}`,
    "RB_ROSEBUTTON_DIR=/nonexistent/rosebutton", "RB_XXT_DIR=/nonexistent/rosebuttonxxt",
    "RB_ROSEBUTTON_AGENT_DIR=/nonexistent/rosebutton-agent", "RB_OMEGAG_DIR=/nonexistent/omegag",
    "RB_OPDOMP_DIR=/nonexistent/opdomp",
  ];
  if (bwrap) {
    return {
      command: "bwrap",
      args: [
        "--ro-bind", "/", "/", "--tmpfs", "/home/vgpnk/Projects", "--unshare-net",
        "--bind", HOME, HOME, "--bind", TMP, TMP, "--bind", PROBE_TMP, PROBE_TMP,
        "--chdir", cwd, "env", ...env, command, ...args,
      ],
    };
  }
  return { command: "env", args: [...env, command, ...args] };
}
const bwrapPath = available("bwrap");
const bwrap = bwrapPath !== undefined && spawnSync(bwrapPath, ["--ro-bind", "/", "/", "--unshare-net", "--clearenv", "true"], {
  stdio: "ignore", timeout: 10_000,
}).status === 0;

function invoke(command: string, args: string[], cwd: string, isolated = true): SpawnSyncReturns<string> {
  const selected = isolated ? isolatedCommand(command, args, cwd) : { command, args };
  return spawnSync(selected.command, selected.args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}
function successful(command: string, args: string[], cwd: string, isolated = true): string {
  const child = invoke(command, args, cwd, isolated);
  if (child.error !== undefined || child.status !== 0) {
    const output = [child.stderr, child.stdout].filter((part) => part.trim() !== "").join("\n");
    throw new Error(`${command} ${args.join(" ")} failed: ${child.error?.message ?? output}`);
  }
  return child.stdout;
}
function json(command: string, args: string[], cwd: string): Record<string, unknown> {
  const value: unknown = JSON.parse(successful(command, args, cwd));
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${command} returned non-object JSON`);
  return value as Record<string, unknown>;
}
function property(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || !(key in value)) throw new Error(`missing JSON property ${key}`);
  return (value as Record<string, unknown>)[key];
}
function facetCount(value: unknown): number {
  const facets = property(value, "facets");
  if (typeof facets !== "object" || facets === null) throw new Error("facets is not an object");
  return Object.values(facets).filter((facet) => property(facet, "supported") === true).length;
}
function pathWalk(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...pathWalk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

let sourceRepo = ROOT;
if (!allowDirty) {
  const dirty = spawnSync("git", ["-C", ROOT, "status", "--porcelain=v1", "--untracked-files=all"], { encoding: "utf8" });
  if (dirty.status !== 0 || dirty.stdout !== "") {
    throw new Error("standalone release gate requires a clean committed worktree (or --allow-dirty for development)");
  }
  sourceRepo = join(WORK, "repo");
  mkdirSync(sourceRepo);
  const archive = spawnSync("git", ["-C", ROOT, "archive", "--format=tar", "HEAD"], { maxBuffer: 32 * 1024 * 1024 });
  if (archive.error !== undefined || archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr}`);
  const extract = spawnSync("tar", ["-x", "-C", sourceRepo], { input: archive.stdout, maxBuffer: 1024 * 1024 });
  if (extract.error !== undefined || extract.status !== 0) throw new Error(`clean archive extract failed: ${extract.stderr}`);
}
const buildOut = join(WORK, "built");
const build = invoke(process.execPath, [join(sourceRepo, "scripts", "release", "build-assets.ts"), "--out", buildOut], sourceRepo, false);
if (build.error !== undefined || build.status !== 0) throw new Error(`release builder failed\n${build.stdout}\n${build.stderr}`);
const buildSummary = JSON.parse(build.stdout) as { deterministic?: boolean; assets?: Record<string, { bytes: number; sha256: string }> };
check("builder.two-deterministic-builds", buildSummary.deterministic === true, "CLI, showcase, demos, manifest, tar.gz and zip rebuilt byte-identically");

const extracted = join(WORK, "extracted");
mkdirSync(extracted);
const untar = spawnSync("tar", ["-xzf", join(buildOut, `${PACKAGE_DIR}.tar.gz`), "-C", extracted], { encoding: "utf8" });
if (untar.error !== undefined || untar.status !== 0) throw new Error(`cannot extract release: ${untar.stderr}`);
const pkg = join(extracted, PACKAGE_DIR);
const cli = join(pkg, "bettermux.mjs");

for (const forbidden of ["/home/vgpnk", "/fast/scratch"]) {
  const leaks = pathWalk(pkg)
    .filter((path) => !path.endsWith(".png"))
    .filter((path) => readFileSync(path, "utf8").includes(forbidden))
    .map((path) => path.slice(pkg.length + 1));
  check(`policy.no-${forbidden.includes("scratch") ? "scratch" : "home"}-paths`, leaks.length === 0, leaks.length === 0 ? "0 files" : leaks.join(", "));
}
const bettermuxText = readFileSync(cli, "utf8");
for (const forbidden of ["src/capture/hid/dualsense", "src/dict/tmux-dictionary", "bridge/server.mjs"]) {
  check(`policy.excludes-${forbidden}`, !bettermuxText.includes(forbidden), "private implementation not embedded");
}

const help = successful("bun", [cli, "--help"], pkg);
check("cli.help", help.includes("Usage: bettermux") && help.includes("probe"), "isolated --help exits 0");
check("cli.version", successful("bun", [cli, "--version"], pkg).trim() === PACKAGE_VERSION, PACKAGE_VERSION);
for (const [version, bindings, tables, commands, facets] of [["3.4", 260, 4, 90, 0], ["3.7", 275, 4, 91, 7], ["3.8", 308, 5, 92, 11]] as const) {
  const result = json("bun", [cli, "probe", "--fixture", version, "--json"], pkg);
  const dictionary = property(result, "dictionary");
  const bindingList = property(dictionary, "bindings");
  const tableMap = property(dictionary, "tables");
  const actual = {
    bindings: Array.isArray(bindingList) ? bindingList.length : -1,
    tables: typeof tableMap === "object" && tableMap !== null ? Object.keys(tableMap).length : -1,
    commands: Array.isArray(property(result, "commands")) ? (property(result, "commands") as unknown[]).length : -1,
    facets: facetCount(result),
    bindingErrors: property(dictionary, "bindingErrors"),
    issueCount: property(dictionary, "issueCount"),
  };
  check(`probe.${version}`, actual.bindings === bindings && actual.tables === tables && actual.commands === commands && actual.facets === facets && actual.bindingErrors === 0 && actual.issueCount === 0, JSON.stringify(actual));
}
const theme = json("bun", [cli, "theme", "#1e90ff", "--emit", "--fixture", "3.7", "--json"], pkg);
const themeBase = property(property(theme, "theme"), "base");
const emitted = property(theme, "emitted");
check("theme.gating", property(themeBase, "hex6") === "#1e90ff" && property(themeBase, "tmuxColour") === "colour33" && Array.isArray(property(emitted, "lines")) && (property(emitted, "lines") as unknown[]).length === 8 && (property(emitted, "skipped") as unknown[]).length === 1, "#1e90ff / colour33 / 8 emitted lines / 1 skipped");
const bootstrap = json("bun", [cli, "bootstrap", "#1e90ff", "--fixture", "3.8", "--json"], pkg);
check("bootstrap.fixture", digest(String(property(bootstrap, "conf"))) === "b5f799db96d001dbf20f15016c1de78c26b1a6c56801c83102204e5ce65645b1", `config sha ${digest(String(property(bootstrap, "conf")))}`);
const omegag = json("bun", [cli, "omegag", "#1e90ff", "--session", "main", "--window", "main:0", "--prefix", "C-Space", "--json"], pkg);
check("omegag.golden", digest(String(property(omegag, "toml"))) === "2f08bd523d50b33253515cc577795f7fc3c0d316b5e9e6e373b25c6d44b45716", "78-line / 42-key TOML golden");
const image = json("bun", [cli, "verify-image", "--png", join(pkg, "demos", "fixtures", "red8.png"), "--sidecar", join(pkg, "demos", "fixtures", "red8.png.generation.json"), "--color", "ff0000", "--width", "8", "--height", "8", "--json"], pkg);
const imageChecks = property(image, "checks");
check("image.synthetic-48", property(image, "ok") === true && Array.isArray(imageChecks) && imageChecks.length === 48, "synthetic red 8x8 / 48 checks / 0 failed");

const demosVerifier = join(pkg, "demos", "verify-demos.mjs");
if (!hasFnmNode) throw new Error("fnm Node >=24 is required to orchestrate sandboxed demo child processes");
const demos1 = successful("node", [demosVerifier], pkg);
const demos2 = successful("node", [demosVerifier], pkg);
check("demos.six", demos1.includes("demo manifest OK (6 demos)") && demos1 === demos2, demos1.trim().split("\n").map((line) => line.split(":")[0]).join(" | "));
const showcase = json("node", [join(pkg, "showcase.mjs"), "--once", "--json"], pkg);
check("showcase.once-json", property(showcase, "ok") === true && Object.keys(property(showcase, "results") as object).length === 7, "probe 3.4/3.7/3.8 + theme + bootstrap + omegag + image");

const badFixture = invoke("bun", [cli, "probe", "--fixture", "3.9", "--json"], pkg);
check("negative.bad-fixture", badFixture.status === 2 && badFixture.stderr.includes("--fixture"), "exit 2");
const extendedInput = join(TMP, "empty.hex");
writeFileSync(extendedInput, "");
const extended = invoke("bun", [cli, "spatial", extendedInput, "--json"], pkg);
check("negative.extended-fail-closed", extended.status !== 0 && extended.stderr.includes("extended host-only"), `exit ${String(extended.status)} with clear standalone exclusion`);

const tampered = join(WORK, "tampered");
cpSync(pkg, tampered, { recursive: true });
writeFileSync(join(tampered, "bettermux.mjs"), `${readFileSync(join(tampered, "bettermux.mjs"), "utf8")}\n// integrity mutation\n`);
const checksum = spawnSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: tampered, encoding: "utf8" });
check("integrity.tamper-rejected", checksum.status !== 0, "modified JavaScript fails package SHA256SUMS");
const expectedChecksums = readFileSync(join(buildOut, "SHA256SUMS"), "utf8").trim().split("\n");
for (const line of expectedChecksums) {
  const [expected, name] = line.split(/  /);
  check(`archive.checksum.${name}`, digest(readFileSync(join(buildOut, name))) === expected, expected);
}

const report = {
  kind: "bettermux-standalone-verification-v1",
  ok: checks.every((entry) => entry.ok),
  runtime: `bun ${process.versions.bun ?? process.version}`,
  source: allowDirty ? "development-working-tree" : "git-archive-HEAD",
  isolation: bwrap ? "env-i+bwrap-unshare-net+hidden-Projects" : "env-i",
  package: { name: PACKAGE_DIR, assets: buildSummary.assets },
  checks,
};
rmSync(OUTPUT, { recursive: true, force: true });
mkdirSync(OUTPUT, { recursive: true });
cpSync(buildOut, OUTPUT, { recursive: true });
writeFileSync(join(OUTPUT, "verify-report.json"), `${JSON.stringify(report, null, 2)}\n`);
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
const failureCount = checks.filter((entry) => !entry.ok).length;
console.log(`standalone verification ${report.ok ? "OK" : "FAILED"}: ${checks.length - failureCount}/${checks.length} checks passed`);
if (!report.ok) process.exitCode = 1;
// Release outputs and their report are copied above; discard only the isolated work area.
if (report.ok) rmSync(WORK, { recursive: true, force: true });
