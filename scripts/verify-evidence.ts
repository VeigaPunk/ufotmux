/**
 * Offline evidence verifier for the ufotmux showcase (instance #16).
 *
 * Usage:
 *   bun scripts/verify-evidence.ts [--json]
 *     [--showcase-root DIR] [--wall-dir DIR] [--ytchan-dir DIR]
 *     [--main-showcase-root DIR]
 *
 * Checks:
 *  A. pinned CLI artifact inventory (bytes + sha256 + semantic invariants)
 *  B. verify-all / bun-test gates (strict: no `skipped:` check details)
 *  C. scratch ytchan demo package
 *  D. main checkout ytchan / ytchan-edit packages (optional)
 *  E. wall evidence (structural + PNG dimensions; hashes recorded, not pinned)
 *  F. main evidence-chain (optional, stale-hardware warning)
 *
 * Exit codes: 0 = all checks passed, 1 = at least one check failed, 2 = usage error.
 * No network, no tmux probes, no writes except <repo>/out/verify-evidence.json.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { Stats } from "node:fs";
import { REPO_ROOT } from "../src/paths.ts";

export interface Check {
  group: string;
  name: string;
  ok: boolean;
  detail: string;
}

export interface EvalResult {
  ok: boolean;
  errors: string[];
}

export interface Sha256SumEntry {
  hash: string;
  path: string;
  line: number;
}

const MAIN_SHOWCASE_DEFAULT = "/home/vgpnk/Projects/ufotmux/out/showcase";
const YTCHAN_DEMO_DEFAULT = "/fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence/demo";
const STALE_DUALSENSE = "No DualSense hardware is attached";

export const PINNED_CLI_ARTIFACTS: Record<string, { bytes: number; sha256: string }> = {
  "bettermux-3.4.conf": { bytes: 1271, sha256: "82cbc307dc4dede259064e101141fa0de9bf064d5225aa949d4252b433a981f9" },
  "bettermux-3.7.conf": { bytes: 1387, sha256: "81f935cd15b55e3cff16aaa93f88a00f495c10fd39e5559c5561ded904d6583d" },
  "bettermux-3.8.conf": { bytes: 1429, sha256: "1e940eea5bb7167b31b442b7eef8dd777c677492574ed7c43e011e6aa6b15d2e" },
  "bootstrap-3.4.json": { bytes: 3143, sha256: "0daccab8b67cee875fa0488b75e5aafa3b431c46d0b8f31aa093091ece1771ee" },
  "bootstrap-3.7.json": { bytes: 3411, sha256: "8c1d4edee16c60bc7b7d31bf8d427bf3e36ba6dfbde29fffa4d1c88fd2ed611b" },
  "bootstrap-3.8.json": { bytes: 3507, sha256: "2e4a1baf0c310895cc24fafc2777d23e0d21a19ddc297cb5a754351bb9bc01be" },
  "bridge-clock.json": { bytes: 213, sha256: "b2580299c4d40bebe24d84fed7892aed49ae9b3cf2af624e8f765e201939033d" },
  "bridge-dictionary.json": { bytes: 39853, sha256: "efbd4b65911c165d34fd9f7777757928183c408cb5c618c7753c551473005152" },
  "bridge-health.json": { bytes: 160, sha256: "eb4e93bd23d92b5e7848d9451dbedc57705a938bf134c3ead1d337baed468c58" },
  "bridge-summary.json": { bytes: 500, sha256: "0c3bb75a407017c398e4abc07c7559b11bbe7ae79dd048dc9a879bb88537541e" },
  "ds4cc-config.toml": { bytes: 1383, sha256: "c4cd70007e267ab7ee31c216f4640c862c48e549b95b92b430764fb2da17f8cf" },
  "omegag.json": { bytes: 1555, sha256: "43ce75083c3e52e161e1b330bae21e9e82b092d4ead1cd8fad538ae499f926d1" },
  "probe-3.4.json": { bytes: 61462, sha256: "9de8d6cceb77a1562fa33b1562368df882f9dfc01cc8117f23a37e1f4107efcf" },
  "probe-3.7.json": { bytes: 66606, sha256: "a2e45e7c7d402968304895c1119387ff89ef8b9cad95f9e3f1048f4776a5560d" },
  "probe-3.8.json": { bytes: 80534, sha256: "219096f8e48a7b734efe8829d58bcc6501aaf2f2fbaacce211bd60d1e4686543" },
  "spatial-nose-up.json": { bytes: 1083, sha256: "a461609e0e8fd95d2c8d5844342a64891b9879e87fb0e7fe74d237a06540f79a" },
  "spatial-touch-two.json": { bytes: 1466, sha256: "eebac3ac827e6a4f067cd18d76b3ea23a3a202dc22794b4c86ecbf697fea56bd" },
  "theme-3.7.json": { bytes: 1855, sha256: "1f2dce2474d11aa8a7730a551607699742370c85c47f501912bc46f2bcf3192f" },
  "verify-autoresearch.json": { bytes: 3199, sha256: "dfcb4043ce9fb0a891978662e2a25f49dd11690e7e1a858890513e8b274b17a6" },
  "verify-image-red.json": { bytes: 5281, sha256: "b8fc0ad301b138d4c03a9c221a5f35112698a4de99dc404d254833ade1916594" },
};

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256HexFile(path: string): string {
  return sha256Hex(readFileSync(path));
}

export function parseSha256Sums(text: string): Sha256SumEntry[] {
  const entries: Sha256SumEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx]!;
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(raw.trimEnd());
    if (!match) {
      throw new Error(`malformed SHA256SUMS line ${idx + 1}: ${raw}`);
    }
    entries.push({ hash: match[1]!.toLowerCase(), path: match[2]!, line: idx + 1 });
  }
  return entries;
}

export function verifySha256Sums(
  dir: string,
  text: string,
): { ok: boolean; count: number; errors: string[] } {
  let entries: Sha256SumEntry[];
  try {
    entries = parseSha256Sums(text);
  } catch (err) {
    return { ok: false, count: 0, errors: [err instanceof Error ? err.message : String(err)] };
  }
  const errors: string[] = [];
  const root = resolve(dir);
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch (err) {
    return {
      ok: false,
      count: entries.length,
      errors: [`unreadable dir: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  for (const entry of entries) {
    if (isAbsolute(entry.path) || entry.path.split(/[\\/]/).includes("..")) {
      errors.push(`path escapes dir: ${entry.path}`);
      continue;
    }
    const target = resolve(root, entry.path);
    if (target === root || !target.startsWith(`${root}${sep}`)) {
      errors.push(`path escapes dir: ${entry.path}`);
      continue;
    }
    if (!existsSync(target)) {
      errors.push(`missing: ${entry.path}`);
      continue;
    }
    let stat: Stats;
    let realTarget: string;
    try {
      stat = statSync(target);
      realTarget = realpathSync(target);
    } catch (err) {
      errors.push(`unreadable: ${entry.path}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (!stat.isFile()) {
      errors.push(`not a regular file: ${entry.path}`);
      continue;
    }
    if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
      errors.push(`path escapes dir: ${entry.path}`);
      continue;
    }
    let actual: string;
    try {
      actual = sha256HexFile(target);
    } catch (err) {
      errors.push(`unreadable: ${entry.path}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (actual !== entry.hash) {
      errors.push(`hash mismatch: ${entry.path} (expected ${entry.hash}, got ${actual})`);
    }
  }
  return { ok: errors.length === 0 && entries.length > 0, count: entries.length, errors };
}

export function pngDimensions(buf: Buffer): { width: number; height: number } {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(signature)) {
    throw new Error("invalid PNG signature");
  }
  if (buf.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error("missing IHDR chunk");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    throw new Error(`invalid PNG dimensions ${width}x${height}`);
  }
  return { width, height };
}

function scanCommandArrays(node: unknown, path: string, errors: string[]): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item = node[i];
      if (typeof item === "string") {
        if (item === "--execute" || item === "--yes") {
          errors.push(`forbidden flag ${item} at ${path}[${i}]`);
        }
      } else {
        scanCommandArrays(item, `${path}[${i}]`, errors);
      }
    }
    return;
  }
  if (node !== null && typeof node === "object") {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const childPath = `${path}.${key}`;
      if (/^(argv|commands)$/i.test(key)) {
        scanCommandArrays(value, childPath, errors);
      } else if (value !== null && typeof value === "object") {
        scanCommandArrays(value, childPath, errors);
      }
    }
  }
}

export function evaluateUploadsDryRun(obj: unknown): EvalResult {
  const errors: string[] = [];
  if (obj === null || typeof obj !== "object") {
    return { ok: false, errors: ["uploads-dry-run is not an object"] };
  }
  const root = obj as Record<string, any>;
  const entries = root.entries;
  if (!Array.isArray(entries)) {
    return { ok: false, errors: ["entries is not an array"] };
  }
  if (entries.length !== 15) {
    errors.push(`entries length ${entries.length} !== 15`);
  }
  let dryRun = 0;
  let unavailable = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry === null || typeof entry !== "object") {
      errors.push(`entries[${i}] is not an object`);
      continue;
    }
    const resultCode = typeof entry.result?.code === "string" ? entry.result.code : undefined;
    const code = typeof entry.result_code === "string" ? entry.result_code : resultCode;
    if (resultCode !== undefined && typeof entry.result_code === "string" && resultCode !== entry.result_code) {
      errors.push(`entries[${i}] conflicting result codes ${entry.result_code} / ${resultCode}`);
    }
    if (code === "dry_run") dryRun++;
    else if (code === "unavailable") unavailable++;
    else errors.push(`entries[${i}] unexpected result code ${JSON.stringify(code)}`);
    if (entry.executed !== false) {
      errors.push(`entries[${i}] executed=${JSON.stringify(entry.executed)} (must be false)`);
    }
    if ("live_upload" in entry && entry.live_upload !== false) {
      errors.push(`entries[${i}] live_upload=${JSON.stringify(entry.live_upload)} (must be false)`);
    }
  }
  if (dryRun !== 11) errors.push(`dry_run count ${dryRun} !== 11`);
  if (unavailable !== 4) errors.push(`unavailable count ${unavailable} !== 4`);
  const hasSummary = root.summary !== undefined && root.summary !== null;
  const hasScratchShape =
    hasSummary || "live_uploads_executed" in root || "executed_flag_used" in root;
  const hasMainShape = "executed_live" in root;
  if (hasScratchShape) {
    if (root.live_uploads_executed !== 0) {
      errors.push(`live_uploads_executed=${JSON.stringify(root.live_uploads_executed)} (must be 0)`);
    }
    if (root.executed_flag_used !== false) {
      errors.push(`executed_flag_used=${JSON.stringify(root.executed_flag_used)} (must be false)`);
    }
    if (!hasSummary) errors.push("summary missing for demo uploads-dry-run bundle");
  }
  if (hasMainShape && root.executed_live !== 0) {
    errors.push(`executed_live=${JSON.stringify(root.executed_live)} (must be 0)`);
  }
  if (!hasScratchShape && !hasMainShape) {
    errors.push("missing execution safety counters (live_uploads_executed/executed_flag_used or executed_live)");
  }
  if ("ack_disclosure_passed" in root && root.ack_disclosure_passed !== true) {
    errors.push(`ack_disclosure_passed=${JSON.stringify(root.ack_disclosure_passed)} (must be true)`);
  }
  if (hasSummary) {
    const summary = root.summary;
    if (summary.entries !== undefined && summary.entries !== entries.length) {
      errors.push(`summary.entries=${JSON.stringify(summary.entries)} !== ${entries.length}`);
    }
    const hasStatusFields =
      summary.status_dry_run !== undefined ||
      summary.status_unavailable !== undefined ||
      summary.status_other !== undefined;
    const hasAltFields = summary.dry_run !== undefined || summary.unavailable !== undefined;
    if (hasStatusFields) {
      if (summary.status_dry_run !== 11) {
        errors.push(`summary.status_dry_run=${JSON.stringify(summary.status_dry_run)} (must be 11)`);
      }
      if (summary.status_unavailable !== 4) {
        errors.push(`summary.status_unavailable=${JSON.stringify(summary.status_unavailable)} (must be 4)`);
      }
      if (summary.status_other !== 0) {
        errors.push(`summary.status_other=${JSON.stringify(summary.status_other)} (must be 0)`);
      }
    } else if (hasAltFields) {
      if (summary.dry_run !== 11) errors.push(`summary.dry_run=${JSON.stringify(summary.dry_run)} (must be 11)`);
      if (summary.unavailable !== 4) {
        errors.push(`summary.unavailable=${JSON.stringify(summary.unavailable)} (must be 4)`);
      }
      if (summary.other !== undefined && summary.other !== 0) {
        errors.push(`summary.other=${summary.other} (must be 0)`);
      }
    } else {
      errors.push("summary missing upload status counts");
    }
  }
  scanCommandArrays(root, "uploads", errors);
  return { ok: errors.length === 0, errors };
}

interface ProbeExpectation {
  bindings: number;
  tables: number;
  commands: number;
  bin: string;
}

const PROBE_EXPECTATIONS: Record<string, ProbeExpectation> = {
  "3.4": { bindings: 260, tables: 4, commands: 90, bin: "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux" },
  "3.7": { bindings: 275, tables: 4, commands: 91, bin: "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux" },
  "3.8": { bindings: 308, tables: 5, commands: 92, bin: "/usr/bin/tmux" },
};

export function evaluateProbe(version: string, obj: unknown): EvalResult {
  const errors: string[] = [];
  const expected = PROBE_EXPECTATIONS[version];
  if (!expected) return { ok: false, errors: [`unknown probe version ${version}`] };
  if (obj === null || typeof obj !== "object") {
    return { ok: false, errors: ["probe is not an object"] };
  }
  const p = obj as Record<string, any>;
  const dict = p.dictionary;
  if (dict === null || typeof dict !== "object") {
    errors.push("dictionary missing");
  } else {
    const bindings = Array.isArray(dict.bindings) ? dict.bindings.length : -1;
    const tables =
      dict.tables !== null && typeof dict.tables === "object" ? Object.keys(dict.tables).length : -1;
    if (bindings !== expected.bindings) errors.push(`bindings ${bindings} !== ${expected.bindings}`);
    if (tables !== expected.tables) errors.push(`tables ${tables} !== ${expected.tables}`);
    if (dict.bindingErrors !== 0) errors.push(`bindingErrors ${dict.bindingErrors} !== 0`);
    if (dict.issueCount !== 0) errors.push(`issueCount ${dict.issueCount} !== 0`);
  }
  const commands = Array.isArray(p.commands) ? p.commands.length : -1;
  if (commands !== expected.commands) errors.push(`commands ${commands} !== ${expected.commands}`);
  if (p.cleaned !== true) errors.push(`cleaned ${JSON.stringify(p.cleaned)} !== true`);
  if (p.tmux?.bin !== expected.bin) errors.push(`tmux.bin ${JSON.stringify(p.tmux?.bin)} !== ${expected.bin}`);

  const facetExpect: Record<string, boolean> = {
    cursor_query: version !== "3.4",
    decrqm_cursor_blink: version !== "3.4",
    prompt_cursor_options: version !== "3.4",
    prompt_command_cursor_colour: version === "3.8",
    move_table: version === "3.8",
    floating_panes: version !== "3.4",
    copy_mode_line_numbers: version !== "3.4",
  };
  for (const [name, want] of Object.entries(facetExpect)) {
    const got = p.facets?.[name]?.supported;
    if (got !== want) errors.push(`facet ${name}.supported ${JSON.stringify(got)} !== ${want}`);
  }
  if (version === "3.7") {
    if (p.probes?.decrqss?.replyHex !== "1b5031247220713020711b5c") {
      errors.push(`probes.decrqss.replyHex ${JSON.stringify(p.probes?.decrqss?.replyHex)} mismatch`);
    }
    if (p.probes?.decrqm12?.replyHex !== "1b5b3f31323b322479") {
      errors.push(`probes.decrqm12.replyHex ${JSON.stringify(p.probes?.decrqm12?.replyHex)} mismatch`);
    }
  }
  if (version === "3.4") {
    if (p.probes?.decrqss?.replied !== false || (p.probes?.decrqss?.replyHex ?? "") !== "") {
      errors.push("probes.decrqss should have an empty reply for 3.4");
    }
    if (p.probes?.decrqm12?.replied !== false || (p.probes?.decrqm12?.replyHex ?? "") !== "") {
      errors.push("probes.decrqm12 should have an empty reply for 3.4");
    }
  }
  return { ok: errors.length === 0, errors };
}

export function evaluateWallStatus(obj: unknown): EvalResult {
  const errors: string[] = [];
  if (obj === null || typeof obj !== "object") {
    return { ok: false, errors: ["wall status is not an object"] };
  }
  const s = obj as Record<string, any>;
  if (s.status !== "attached") errors.push(`status ${JSON.stringify(s.status)} !== "attached"`);
  if (s.hatch !== "open") errors.push(`hatch ${JSON.stringify(s.hatch)} !== "open"`);
  if (s.missionCount !== 18) errors.push(`missionCount ${JSON.stringify(s.missionCount)} !== 18`);
  if (s.capacity !== 18) errors.push(`capacity ${JSON.stringify(s.capacity)} !== 18`);
  if (s.phaseCounts?.working !== 18) {
    errors.push(`phaseCounts.working ${JSON.stringify(s.phaseCounts?.working)} !== 18`);
  }
  if (s.levels?.l1 !== 18) errors.push(`levels.l1 ${JSON.stringify(s.levels?.l1)} !== 18`);
  const l2 = s.levels?.l2;
  if (!(l2 === null || typeof l2 === "number")) {
    errors.push(`levels.l2 ${JSON.stringify(l2)} must be null or a number`);
  }
  if (s.profile !== "21:9") errors.push(`profile ${JSON.stringify(s.profile)} !== "21:9"`);
  const geo = s.geometry ?? {};
  if (geo.physicalWidth !== 3440) errors.push(`geometry.physicalWidth ${JSON.stringify(geo.physicalWidth)} !== 3440`);
  if (geo.physicalHeight !== 1440) errors.push(`geometry.physicalHeight ${JSON.stringify(geo.physicalHeight)} !== 1440`);
  if (geo.rows !== 3) errors.push(`geometry.rows ${JSON.stringify(geo.rows)} !== 3`);
  if (geo.maxColumns !== 6) errors.push(`geometry.maxColumns ${JSON.stringify(geo.maxColumns)} !== 6`);
  if (typeof s.wallId !== "string" || s.wallId === "") errors.push("wallId must be a non-empty string");
  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// CLI implementation
// ---------------------------------------------------------------------------

interface CliOptions {
  json: boolean;
  showcaseRoot: string;
  wallDir: string;
  wallDirDetail: string;
  ytchanDir: string;
  mainShowcaseRoot: string;
  help: boolean;
}

function usage(): string {
  return [
    "Usage: bun scripts/verify-evidence.ts [--json] [--showcase-root DIR] [--wall-dir DIR]",
    "       [--ytchan-dir DIR] [--main-showcase-root DIR] [--help]",
    "",
    "Defaults:",
    "  --showcase-root       <repo>/out/showcase",
    "  --wall-dir            <showcase-root>/wall if non-empty, else <main-showcase-root>/wall",
    `  --ytchan-dir          ${YTCHAN_DEMO_DEFAULT}`,
    `  --main-showcase-root  ${MAIN_SHOWCASE_DEFAULT}`,
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  let json = false;
  let help = false;
  let showcaseRoot: string | undefined;
  let wallDir: string | undefined;
  let ytchanDir: string | undefined;
  let mainShowcaseRoot: string | undefined;
  const takeValue = (flag: string, i: number): [string, number] => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for ${flag}`);
    }
    return [value, i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--showcase-root") {
      const [v, ni] = takeValue(arg, i);
      showcaseRoot = resolve(v);
      i = ni;
    } else if (arg === "--wall-dir") {
      const [v, ni] = takeValue(arg, i);
      wallDir = resolve(v);
      i = ni;
    } else if (arg === "--ytchan-dir") {
      const [v, ni] = takeValue(arg, i);
      ytchanDir = resolve(v);
      i = ni;
    } else if (arg === "--main-showcase-root") {
      const [v, ni] = takeValue(arg, i);
      mainShowcaseRoot = resolve(v);
      i = ni;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  const resolvedShowcase = showcaseRoot ?? join(REPO_ROOT, "out", "showcase");
  const resolvedMain = mainShowcaseRoot ?? MAIN_SHOWCASE_DEFAULT;
  let resolvedWall = wallDir;
  let wallDetail: string;
  if (resolvedWall !== undefined) {
    wallDetail = `explicit --wall-dir ${resolvedWall}`;
  } else {
    const localWall = join(resolvedShowcase, "wall");
    const mainWall = join(resolvedMain, "wall");
    if (dirHasFiles(localWall)) {
      resolvedWall = localWall;
      wallDetail = `local ${localWall}`;
    } else if (dirHasFiles(mainWall)) {
      resolvedWall = mainWall;
      wallDetail = `fallback main ${mainWall} (local wall empty or missing)`;
    } else {
      resolvedWall = localWall;
      wallDetail = `no wall evidence found (checked ${localWall} and ${mainWall})`;
    }
  }
  return {
    json,
    help,
    showcaseRoot: resolvedShowcase,
    wallDir: resolvedWall,
    wallDirDetail: wallDetail,
    ytchanDir: ytchanDir ?? YTCHAN_DEMO_DEFAULT,
    mainShowcaseRoot: resolvedMain,
  };
}

function dirHasFiles(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

function readJson(path: string): { ok: true; value: any } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function runVerifier(opts: CliOptions): Promise<{
  report: {
    schema: string;
    ok: boolean;
    total: number;
    failed: number;
    warnings: string[];
    checks: Check[];
  };
}> {
  const checks: Check[] = [];
  const warnings: string[] = [];
  const add = (group: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ group, name, ok, detail });
  };
  const evalCheck = (group: string, name: string, result: EvalResult, okDetail: string): void => {
    add(group, name, result.ok, result.ok ? okDetail : result.errors.join("; "));
  };

  // -------------------------------------------------------------------------
  // A. CLI artifact inventory
  // -------------------------------------------------------------------------
  const cliDir = join(opts.showcaseRoot, "cli");
  const cliTexts = new Map<string, string>();
  const cliJson = new Map<string, any>();
  const parseFailures: string[] = [];
  for (const [name, pin] of Object.entries(PINNED_CLI_ARTIFACTS)) {
    const path = join(cliDir, name);
    if (!existsSync(path)) {
      add("cli", `file:${name}`, false, `missing at ${path}`);
      continue;
    }
    let buf: Buffer;
    try {
      buf = readFileSync(path);
    } catch (err) {
      add("cli", `file:${name}`, false, `unreadable: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const sha = sha256Hex(buf);
    const ok = buf.length === pin.bytes && sha === pin.sha256;
    add(
      "cli",
      `file:${name}`,
      ok,
      ok
        ? `${buf.length} B sha256 ${sha}`
        : `expected ${pin.bytes} B ${pin.sha256}, got ${buf.length} B ${sha}`,
    );
    if (name.endsWith(".json")) {
      const text = buf.toString("utf8");
      cliTexts.set(name, text);
      try {
        cliJson.set(name, JSON.parse(text));
      } catch (err) {
        parseFailures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      cliTexts.set(name, buf.toString("utf8"));
    }
  }
  add(
    "cli",
    "json-parse",
    parseFailures.length === 0,
    parseFailures.length === 0
      ? `${Object.keys(PINNED_CLI_ARTIFACTS).filter((n) => n.endsWith(".json")).length} JSON artifacts parsed`
      : parseFailures.join("; "),
  );

  for (const version of ["3.4", "3.7", "3.8"] as const) {
    const probe = cliJson.get(`probe-${version}.json`);
    if (probe === undefined) {
      add("cli", `probe-${version}`, false, "probe artifact missing or unparseable");
    } else {
      const res = evaluateProbe(version, probe);
      evalCheck("cli", `probe-${version}`, res, `invariants ok (tmux ${probe.tmux?.bin})`);
    }
  }

  for (const version of ["3.4", "3.7", "3.8"] as const) {
    const boot = cliJson.get(`bootstrap-${version}.json`);
    const confText = cliTexts.get(`bettermux-${version}.conf`);
    if (boot === undefined) {
      add("cli", `bootstrap-${version}`, false, "bootstrap artifact missing or unparseable");
      continue;
    }
    const errors: string[] = [];
    if (boot.ok !== true) errors.push("ok !== true");
    if (boot.install?.ok !== true) errors.push("install.ok !== true");
    if (!Array.isArray(boot.install?.applied) || boot.install.applied.length !== 11) {
      errors.push(`install.applied length ${boot.install?.applied?.length} !== 11`);
    }
    if (!Array.isArray(boot.install?.errors) || boot.install.errors.length !== 0) {
      errors.push("install.errors is not empty");
    }
    if (!Array.isArray(boot.conflicts) || boot.conflicts.length !== 0) errors.push("conflicts is not empty");
    if (!Array.isArray(boot.skipped) || boot.skipped.length !== 0) errors.push("skipped is not empty");
    if (boot.cleaned !== true) errors.push("cleaned !== true");
    if (typeof boot.conf !== "string") errors.push("conf is not a string");
    else if (confText !== undefined && boot.conf !== confText) {
      errors.push("conf string does not match corresponding .conf file");
    }
    if (confText !== undefined && !confText.includes('entry key "b"')) {
      errors.push('conf missing `entry key "b"` entry key note');
    }
    const gating: string[] = [];
    if (confText !== undefined) {
      if (version === "3.4") {
        if (!confText.includes("set -g cursor-style block")) gating.push("missing `set -g cursor-style block`");
        if (confText.includes("prompt-cursor-")) gating.push("unexpected `prompt-cursor-`");
        if (confText.includes("prompt-command-cursor-colour")) gating.push("unexpected `prompt-command-cursor-colour`");
      } else if (version === "3.7") {
        if (!confText.includes("prompt-cursor-style block")) gating.push("missing `prompt-cursor-style block`");
        if (!confText.includes("prompt-cursor-colour")) gating.push("missing `prompt-cursor-colour`");
        if (!confText.includes("prompt-command-cursor-style block")) {
          gating.push("missing `prompt-command-cursor-style block`");
        }
        if (confText.includes("prompt-command-cursor-colour")) gating.push("unexpected `prompt-command-cursor-colour`");
      } else {
        if (!confText.includes("prompt-command-cursor-style block")) {
          gating.push("missing `prompt-command-cursor-style block`");
        }
        if (!confText.includes("prompt-command-cursor-colour")) {
          gating.push("missing `prompt-command-cursor-colour`");
        }
      }
    } else {
      gating.push("conf file missing");
    }
    add(
      "cli",
      `bootstrap-${version}`,
      errors.length === 0,
      errors.length === 0 ? "ok/install/conf/cleaned invariants ok" : errors.join("; "),
    );
    add(
      "cli",
      `bootstrap-${version}-gating`,
      gating.length === 0,
      gating.length === 0 ? `config gating ok for ${version}` : gating.join("; "),
    );
  }

  {
    const theme = cliJson.get("theme-3.7.json");
    if (theme === undefined) {
      add("cli", "theme-3.7", false, "theme artifact missing or unparseable");
    } else {
      const errors: string[] = [];
      const t = theme.theme ?? {};
      const roles = t.roles ?? {};
      if (theme.ok !== true) errors.push("ok !== true");
      if (t.base?.hex6 !== "#1e90ff") errors.push(`base.hex6 ${JSON.stringify(t.base?.hex6)}`);
      if (t.base?.tmuxColour !== "colour33") errors.push(`base.tmuxColour ${JSON.stringify(t.base?.tmuxColour)}`);
      if (t.base?.tmuxRgb !== "fg=#1e90ff") errors.push(`base.tmuxRgb ${JSON.stringify(t.base?.tmuxRgb)}`);
      const roleExpect: Record<string, string> = {
        bg: "#092b4d",
        fg: "#78bcff",
        accent: "#1e90ff",
        muted: "#1563af",
        alert: "#ff6b6b",
      };
      for (const [role, hex] of Object.entries(roleExpect)) {
        if (roles[role]?.hex6 !== hex) errors.push(`roles.${role}.hex6 ${JSON.stringify(roles[role]?.hex6)} !== ${hex}`);
      }
      if (t.contrast?.fgOnBg !== "7.12:1") errors.push(`contrast.fgOnBg ${JSON.stringify(t.contrast?.fgOnBg)}`);
      const skipped: any[] = Array.isArray(theme.emitted?.skipped) ? theme.emitted.skipped : [];
      if (!skipped.some((s) => s?.name === "prompt-command-cursor-colour")) {
        errors.push("emitted.skipped does not include prompt-command-cursor-colour");
      }
      add("cli", "theme-3.7", errors.length === 0, errors.length === 0 ? "theme invariants ok" : errors.join("; "));
    }
  }

  {
    const touch = cliJson.get("spatial-touch-two.json");
    const nose = cliJson.get("spatial-nose-up.json");
    const touchErrors: string[] = [];
    if (touch === undefined) touchErrors.push("artifact missing or unparseable");
    else {
      if (touch.ok !== true) touchErrors.push("ok !== true");
      const touches: any[] = Array.isArray(touch.snapshot?.touches) ? touch.snapshot.touches : [];
      if (touches.length !== 2) touchErrors.push(`touches length ${touches.length} !== 2`);
      const zones = touches.map((t) => t.zone).join(",");
      if (zones !== "top-left,bottom-right") touchErrors.push(`zones ${JSON.stringify(zones)}`);
      const actions: any[] = Array.isArray(touch.actions) ? touch.actions : [];
      const joined = actions.map((a) => (Array.isArray(a.argv) ? a.argv.join(" ") : "")).join("\n");
      if (!joined.includes("select-pane -t main:0.{top-left}")) {
        touchErrors.push("actions missing `select-pane -t main:0.{top-left}`");
      }
    }
    add(
      "cli",
      "spatial-touch-two",
      touchErrors.length === 0,
      touchErrors.length === 0 ? "touch actions ok" : touchErrors.join("; "),
    );

    const noseErrors: string[] = [];
    if (nose === undefined) noseErrors.push("artifact missing or unparseable");
    else {
      if (nose.ok !== true) noseErrors.push("ok !== true");
      if (nose.snapshot?.pose?.tilt !== "nose up 60 deg") {
        noseErrors.push(`tilt ${JSON.stringify(nose.snapshot?.pose?.tilt)}`);
      }
      const actions: any[] = Array.isArray(nose.actions) ? nose.actions : [];
      const joined = actions.map((a) => (Array.isArray(a.argv) ? a.argv.join(" ") : "")).join("\n");
      if (!joined.includes("copy-mode -u")) noseErrors.push("actions missing `copy-mode -u`");
      if (!joined.includes("send-keys -X -t main:0 page-up")) {
        noseErrors.push("actions missing `send-keys -X -t main:0 page-up`");
      }
      if (joined.includes("new-pane")) noseErrors.push("actions must not include new-pane");
      if (joined.includes("copy-mode -d")) noseErrors.push("actions must not include copy-mode -d");
      if (/(^|\s)-S(\s|$)/.test(joined)) noseErrors.push("actions must not include -S");
    }
    add(
      "cli",
      "spatial-nose-up",
      noseErrors.length === 0,
      noseErrors.length === 0 ? "nose-up actions ok" : noseErrors.join("; "),
    );
  }

  {
    const omega = cliJson.get("omegag.json");
    const tomlText = cliTexts.get("ds4cc-config.toml");
    if (omega === undefined) {
      add("cli", "omegag", false, "omegag artifact missing or unparseable");
    } else {
      const errors: string[] = [];
      if (omega.ok !== true) errors.push("ok !== true");
      if (!Array.isArray(omega.warnings) || omega.warnings.length !== 0) errors.push("warnings is not empty");
      if (typeof omega.toml !== "string") errors.push("toml is not a string");
      else {
        const toml = omega.toml;
        const buttonsSection = /\[buttons\]\r?\n([\s\S]*?)(?:\r?\n\[|\s*$)/.exec(toml)?.[1] ?? "";
        const buttonKeys = buttonsSection
          .split(/\r?\n/)
          .map((line) => /^([A-Za-z0-9_]+)\s*=/.exec(line)?.[1])
          .filter((k): k is string => k !== undefined);
        if (buttonKeys.length !== 42) errors.push(`button keys ${buttonKeys.length} !== 42`);
        const baseKeys = new Set(buttonKeys.filter((k) => !k.endsWith("_long")));
        if (baseKeys.size !== 21) errors.push(`base controls ${baseKeys.size} !== 21`);
        for (const k of baseKeys) {
          if (!buttonKeys.includes(`${k}_long`)) errors.push(`missing ${k}_long`);
        }
        if (!/\[tmux\][\s\S]*?auto_detect\s*=\s*false/.test(toml)) errors.push("[tmux] auto_detect=false missing");
        if (!/\[tmux\][\s\S]*?prefix\s*=\s*'Ctrl\+Space'/.test(toml)) errors.push("[tmux] prefix='Ctrl+Space' missing");
        if (!/\[lightbar\][\s\S]*?r\s*=\s*30/.test(toml)) errors.push("[lightbar] r=30 missing");
        if (!/\[lightbar\][\s\S]*?g\s*=\s*144/.test(toml)) errors.push("[lightbar] g=144 missing");
        if (!/\[lightbar\][\s\S]*?b\s*=\s*255/.test(toml)) errors.push("[lightbar] b=255 missing");
        if (!toml.includes("-t main:0")) errors.push("toml missing target `-t main:0`");
        if (!/-t main(?!:)/.test(toml)) errors.push("toml missing target `-t main`");
        if (tomlText !== undefined && omega.toml !== tomlText) {
          errors.push("ds4cc-config.toml does not equal omegag.toml");
        }
      }
      add("cli", "omegag", errors.length === 0, errors.length === 0 ? "omegag invariants ok" : errors.join("; "));
    }
  }

  {
    const vi = cliJson.get("verify-image-red.json");
    if (vi === undefined) {
      add("cli", "verify-image-red", false, "artifact missing or unparseable");
    } else {
      const errors: string[] = [];
      if (vi.ok !== true) errors.push("ok !== true");
      if (!Array.isArray(vi.checks) || vi.checks.length !== 38) {
        errors.push(`checks length ${vi.checks?.length} !== 38`);
      } else if (!vi.checks.every((c: any) => c?.ok === true)) {
        errors.push("not all checks ok");
      }
      const center = vi.metrics?.center;
      if (!Array.isArray(center) || center.join(",") !== "246,2,3,255") {
        errors.push(`metrics.center ${JSON.stringify(center)}`);
      }
      if (vi.metrics?.maxChannelDelta !== 21) errors.push(`maxChannelDelta ${vi.metrics?.maxChannelDelta}`);
      if (vi.metrics?.inToleranceFraction !== 1) errors.push(`inToleranceFraction ${vi.metrics?.inToleranceFraction}`);
      if (vi.metrics?.bytes !== 828365) errors.push(`bytes ${vi.metrics?.bytes}`);
      if (vi.metrics?.sha256 !== "af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1") {
        errors.push(`sha256 ${vi.metrics?.sha256}`);
      }
      add(
        "cli",
        "verify-image-red",
        errors.length === 0,
        errors.length === 0 ? "image checks/metrics ok" : errors.join("; "),
      );
    }
  }

  {
    const va = cliJson.get("verify-autoresearch.json");
    if (va === undefined) {
      add("cli", "verify-autoresearch", false, "artifact missing or unparseable");
    } else {
      const errors: string[] = [];
      const s = va.summary ?? {};
      if (va.ok !== true) errors.push("ok !== true");
      if (va.verdict?.ok !== true) errors.push("verdict.ok !== true");
      if (va.verdict?.improved !== true) errors.push("verdict.improved !== true");
      if (s.baselineMetric !== 49.5) errors.push(`baselineMetric ${s.baselineMetric}`);
      if (s.bestMetric !== 35.36) errors.push(`bestMetric ${s.bestMetric}`);
      if (s.metric !== "colour_us_per_colour") errors.push(`metric ${s.metric}`);
      if (s.direction !== "lower") errors.push(`direction ${s.direction}`);
      if (s.outcome !== "capped") errors.push(`outcome ${s.outcome}`);
      if (s.ompExitCode !== 0) errors.push(`ompExitCode ${s.ompExitCode}`);
      if (s.promptStatus !== "completed") errors.push(`promptStatus ${s.promptStatus}`);
      if (s.promptCompleted !== true) errors.push(`promptCompleted ${s.promptCompleted}`);
      if (s.guardFailedEver !== false) errors.push(`guardFailedEver ${s.guardFailedEver}`);
      if (s.auditFailedEver !== false) errors.push(`auditFailedEver ${s.auditFailedEver}`);
      if (!Array.isArray(s.outsideScope) || s.outsideScope.length !== 0) {
        errors.push(`outsideScope ${JSON.stringify(s.outsideScope)}`);
      }
      const vchecks: any[] = Array.isArray(va.verdict?.checks) ? va.verdict.checks : [];
      if (vchecks.length === 0 || !vchecks.every((c) => c?.ok === true)) {
        errors.push("verdict checks missing or not all ok");
      }
      add(
        "cli",
        "verify-autoresearch",
        errors.length === 0,
        errors.length === 0 ? "autoresearch invariants ok" : errors.join("; "),
      );
    }
  }

  {
    const summary = cliJson.get("bridge-summary.json");
    const dict = cliJson.get("bridge-dictionary.json");
    const health = cliJson.get("bridge-health.json");
    const clock = cliJson.get("bridge-clock.json");
    const errors: string[] = [];
    if (summary === undefined) errors.push("bridge-summary missing");
    else {
      if (summary.bridge_version !== "tmux 3.7") errors.push(`bridge_version ${JSON.stringify(summary.bridge_version)}`);
      if (typeof summary.prefix !== "string" || !summary.prefix.includes("C-b")) {
        errors.push(`prefix ${JSON.stringify(summary.prefix)} missing C-b`);
      }
      if (summary.listKeysLines !== 287) errors.push(`listKeysLines ${summary.listKeysLines}`);
      if (summary.listCommandsLines !== 91) errors.push(`listCommandsLines ${summary.listCommandsLines}`);
      if (summary.bettermux_bindings !== 11) errors.push(`bettermux_bindings ${summary.bettermux_bindings}`);
      if (!Array.isArray(summary.errors) || summary.errors.length !== 0) errors.push("errors not empty");
      if (summary.unauth_health_http !== 401) errors.push(`unauth_health_http ${summary.unauth_health_http}`);
      if (summary.health?.ok !== true) errors.push("health.ok !== true");
    }
    if (dict === undefined) errors.push("bridge-dictionary missing");
    else {
      const sections = dict.sections ?? {};
      for (const key of ["version", "prefix", "prefix2", "listKeys", "listCommands"]) {
        if (!(key in sections)) errors.push(`dictionary sections missing ${key}`);
      }
    }
    if (health === undefined) errors.push("bridge-health missing");
    else {
      if (health.ok !== true) errors.push("bridge-health ok !== true");
      if (health.service !== "rosebutton-bridge") errors.push(`bridge-health service ${health.service}`);
    }
    if (clock === undefined) errors.push("bridge-clock missing");
    else {
      if (typeof clock.monoUs !== "number" || typeof clock.realtimeUs !== "number") {
        errors.push("bridge-clock missing monoUs/realtimeUs");
      }
    }
    add("cli", "bridge", errors.length === 0, errors.length === 0 ? "bridge captures invariants ok" : errors.join("; "));
    warnings.push(
      "bridge-{health,clock,dictionary,summary}.json are historical captures of rosebutton-bridge (service inactive); not regenerated by reproduce-showcase.sh.",
    );
  }

  // -------------------------------------------------------------------------
  // B. Test / verify gates
  // -------------------------------------------------------------------------
  {
    const cliVerifyAll = join(cliDir, "verify-all.json");
    const rootVerifyAll = join(REPO_ROOT, "out", "verify-all.json");
    const path = existsSync(cliVerifyAll) ? cliVerifyAll : rootVerifyAll;
    if (!existsSync(path)) {
      add("gates", "verify-all", false, `missing ${cliVerifyAll} and ${rootVerifyAll}`);
    } else {
      const parsed = readJson(path);
      if (!parsed.ok) {
        add("gates", "verify-all", false, `parse error at ${path}: ${parsed.error}`);
      } else {
        const v = parsed.value;
        const errors: string[] = [];
        if (v.schema !== "bettermux-verify-all-v1") errors.push(`schema ${JSON.stringify(v.schema)}`);
        if (v.ok !== true) errors.push(`ok ${JSON.stringify(v.ok)}`);
        if (v.failed !== 0) errors.push(`failed ${JSON.stringify(v.failed)}`);
        if (v.total !== 42) errors.push(`total ${JSON.stringify(v.total)} !== 42`);
        if (!Array.isArray(v.checks)) errors.push("checks is not an array");
        else {
          if (v.checks.length !== 42) errors.push(`checks.length ${v.checks.length} !== 42`);
          const failedNames = v.checks.filter((c: any) => c?.ok !== true).map((c: any) => c?.name ?? "<unnamed>");
          if (failedNames.length > 0) errors.push(`checks not ok: ${failedNames.join(", ")}`);
          const skippedNames = v.checks
            .filter((c: any) => String(c?.detail ?? "").trimStart().startsWith("skipped:"))
            .map((c: any) => c?.name ?? "<unnamed>");
          if (skippedNames.length > 0) {
            errors.push(`skipped checks are not accepted: ${skippedNames.join(", ")}`);
          }
        }
        add(
          "gates",
          "verify-all",
          errors.length === 0,
          errors.length === 0
            ? `${path}: schema ok, ${v.total}/42 checks ok, 0 skipped`
            : `${path}: ${errors.join("; ")}`,
        );
      }
    }

    const summaryPath = join(cliDir, "bun-test-summary.json");
    if (!existsSync(summaryPath)) {
      warnings.push(`bun-test-summary.json not present at ${summaryPath} (not yet reproduced in this checkout).`);
    } else {
      const parsed = readJson(summaryPath);
      if (!parsed.ok) {
        add("gates", "bun-test-summary", false, `parse error at ${summaryPath}: ${parsed.error}`);
      } else {
        const s = parsed.value;
        const errors: string[] = [];
        if (s.fail !== 0) errors.push(`fail ${s.fail} !== 0`);
        if (s.skip !== 2) errors.push(`skip ${s.skip} !== 2`);
        if (!(typeof s.pass === "number" && s.pass >= 201)) errors.push(`pass ${s.pass} < 201`);
        if (!(typeof s.expect_calls === "number" && s.expect_calls >= 3343)) {
          errors.push(`expect_calls ${s.expect_calls} < 3343`);
        }
        if (!(typeof s.files === "number" && s.files >= 9)) errors.push(`files ${s.files} < 9`);
        add(
          "gates",
          "bun-test-summary",
          errors.length === 0,
          errors.length === 0
            ? `pass=${s.pass} skip=${s.skip} fail=${s.fail} expect_calls=${s.expect_calls} files=${s.files}`
            : errors.join("; "),
        );
      }
    }

    const outPath = join(cliDir, "bun-test.out");
    if (existsSync(outPath)) {
      const text = readFileSync(outPath, "utf8");
      const pass = /(\d+)\s+pass/.exec(text)?.[1];
      const skip = /(\d+)\s+skip/.exec(text)?.[1];
      const fail = /(\d+)\s+fail/.exec(text)?.[1];
      const errors: string[] = [];
      if (!(pass !== undefined && Number(pass) >= 201)) errors.push(`pass ${pass ?? "missing"} < 201`);
      if (skip !== "2") errors.push(`skip ${skip ?? "missing"} !== 2`);
      if (fail !== "0") errors.push(`fail ${fail ?? "missing"} !== 0`);
      add(
        "gates",
        "bun-test-out",
        errors.length === 0,
        errors.length === 0 ? `pass=${pass} skip=${skip} fail=${fail}` : errors.join("; "),
      );
    }
  }

  // -------------------------------------------------------------------------
  // C. ytchan scratch demo
  // -------------------------------------------------------------------------
  {
    const dir = opts.ytchanDir;
    const manifestPath = join(dir, "manifest.json");
    let platforms: string[] = [];
    if (!existsSync(manifestPath)) {
      add("ytchan-demo", "manifest", false, `missing ${manifestPath}`);
    } else {
      const parsed = readJson(manifestPath);
      if (!parsed.ok) {
        add("ytchan-demo", "manifest", false, `parse error: ${parsed.error}`);
      } else {
        const m = parsed.value;
        const errors: string[] = [];
        if (m.kind !== "ufotmux-showcase-manifest") errors.push(`kind ${JSON.stringify(m.kind)}`);
        const s = m.summary ?? {};
        if (s.all_checks_ok !== true) errors.push("summary.all_checks_ok !== true");
        if (!Array.isArray(s.problems) || s.problems.length !== 0) errors.push("summary.problems not empty");
        const expect: Record<string, number> = {
          platforms: 5,
          videos: 5,
          videos_verified: 5,
          covers: 5,
          metadata: 5,
          assets: 13,
          upload_reports: 15,
          live_uploads_executed: 0,
          total_deliverable_bytes: 5500023,
        };
        for (const [key, value] of Object.entries(expect)) {
          if (s[key] !== value) errors.push(`summary.${key} ${JSON.stringify(s[key])} !== ${value}`);
        }
        if (s.upload_status_counts?.dry_run !== 11) {
          errors.push(`summary.upload_status_counts.dry_run ${s.upload_status_counts?.dry_run} !== 11`);
        }
        if (s.upload_status_counts?.unavailable !== 4) {
          errors.push(`summary.upload_status_counts.unavailable ${s.upload_status_counts?.unavailable} !== 4`);
        }
        if (!isRecord(m.platforms)) errors.push("platforms is not an object");
        else {
          platforms = Object.keys(m.platforms);
          if (platforms.length !== 5) errors.push(`platforms count ${platforms.length} !== 5`);
        }
        add(
          "ytchan-demo",
          "manifest",
          errors.length === 0,
          errors.length === 0 ? "manifest summary invariants ok" : errors.join("; "),
        );
      }
    }

    const sumsPath = join(dir, "SHA256SUMS");
    if (!existsSync(sumsPath)) {
      add("ytchan-demo", "sha256sums", false, `missing ${sumsPath}`);
    } else {
      const text = readFileSync(sumsPath, "utf8");
      const res = verifySha256Sums(dir, text);
      const errors = [...res.errors];
      if (res.count !== 37) errors.push(`entry count ${res.count} !== 37`);
      add(
        "ytchan-demo",
        "sha256sums",
        errors.length === 0,
        errors.length === 0 ? `${res.count}/${res.count} entries match` : errors.join("; "),
      );
      const entries = (() => {
        try {
          return parseSha256Sums(text);
        } catch {
          return [];
        }
      })();
      const uncovered = entries.some(
        (e) => e.path === "manifest.json" || e.path.startsWith("reports/") || e.path.startsWith("evidence/"),
      );
      if (!uncovered) {
        warnings.push("ytchan scratch demo SHA256SUMS does not cover manifest.json or reports/evidence files.");
      }
    }

    const evidenceDir = join(dir, "evidence");
    let evidenceFiles: string[] = [];
    try {
      evidenceFiles = readdirSync(evidenceDir).filter((f) => f.endsWith(".json")).map((f) => join(evidenceDir, f));
    } catch {
      evidenceFiles = [];
    }
    if (evidenceFiles.length === 0) {
      add("ytchan-demo", "evidence", false, `no evidence JSON under ${evidenceDir}`);
    } else {
      let found = false;
      const errors: string[] = [];
      for (const file of evidenceFiles) {
        const parsed = readJson(file);
        if (!parsed.ok) {
          errors.push(`${file}: parse error ${parsed.error}`);
          continue;
        }
        if (parsed.value.schema !== "trndsttr-media/evidence/v1") continue;
        found = true;
        const reportRef = parsed.value.verification?.report;
        if (typeof reportRef === "string" && !existsSync(join(dir, reportRef))) {
          warnings.push(`ytchan scratch demo evidence references missing ${reportRef} (known gap).`);
        }
      }
      if (!found) errors.push("no evidence JSON with schema trndsttr-media/evidence/v1");
      add(
        "ytchan-demo",
        "evidence",
        errors.length === 0,
        errors.length === 0 ? `evidence schema ok (${evidenceFiles.length} file(s))` : errors.join("; "),
      );
    }

    for (const platform of platforms) {
      const verifyPath = join(dir, "reports", platform, "verify.json");
      if (!existsSync(verifyPath)) {
        add("ytchan-demo", `verify:${platform}`, false, `missing ${verifyPath}`);
        continue;
      }
      const parsed = readJson(verifyPath);
      if (!parsed.ok) {
        add("ytchan-demo", `verify:${platform}`, false, `parse error: ${parsed.error}`);
        continue;
      }
      const v = parsed.value;
      const errors: string[] = [];
      if (v.ok !== true) errors.push("ok !== true");
      const cs: any[] = Array.isArray(v.checks) ? v.checks : [];
      if (cs.length !== 5 && cs.length !== 7) errors.push(`checks length ${cs.length} not 5 or 7`);
      if (!cs.every((c) => c?.ok === true)) errors.push("not all checks ok");
      add(
        "ytchan-demo",
        `verify:${platform}`,
        errors.length === 0,
        errors.length === 0 ? `ok, ${cs.length} checks ok` : errors.join("; "),
      );
    }

    const uploadsPath = join(dir, "reports", "uploads-dry-run.json");
    if (!existsSync(uploadsPath)) {
      add("ytchan-demo", "uploads-dry-run", false, `missing ${uploadsPath}`);
    } else {
      const parsed = readJson(uploadsPath);
      if (!parsed.ok) {
        add("ytchan-demo", "uploads-dry-run", false, `parse error: ${parsed.error}`);
      } else {
        const res = evaluateUploadsDryRun(parsed.value);
        add(
          "ytchan-demo",
          "uploads-dry-run",
          res.ok,
          res.ok ? "15 entries, 11 dry_run / 4 unavailable, 0 executed" : res.errors.join("; "),
        );
      }
    }

    const manifestParsed = existsSync(manifestPath) ? readJson(manifestPath) : undefined;
    if (manifestParsed?.ok) {
      const m = manifestParsed.value;
      for (const platform of ["youtube", "vimeo", "tiktok", "x", "pornhub"]) {
        const errors: string[] = [];
        const entry = m.platforms?.[platform];
        const meta = entry?.metadata?.synthetic_media;
        if (platform === "pornhub") {
          if (meta !== null) errors.push(`manifest synthetic_media ${JSON.stringify(meta)} !== null`);
        } else if (platform) {
          if (!(meta && meta.declared === true && meta.value === true)) {
            errors.push(`manifest synthetic_media not declared true: ${JSON.stringify(meta)}`);
          }
        }
        const metaFile = join(dir, "deliverables", platform, "metadata", `${platform}.metadata.json`);
        if (!existsSync(metaFile)) {
          errors.push(`metadata file missing: ${metaFile}`);
        } else {
          const mp = readJson(metaFile);
          if (!mp.ok) errors.push(`metadata parse error: ${mp.error}`);
          else if (platform === "pornhub") {
            if (mp.value.synthetic_media !== null) {
              errors.push(`metadata file synthetic_media ${JSON.stringify(mp.value.synthetic_media)} !== null`);
            }
          } else {
            const sm = mp.value.synthetic_media;
            if (!(sm && sm.declared === true && sm.value === true)) {
              errors.push(`metadata file synthetic_media not declared true`);
            }
          }
        }
        add(
          "ytchan-demo",
          `synthetic-media:${platform}`,
          errors.length === 0,
          errors.length === 0 ? (platform === "pornhub" ? "null by design" : "declared true") : errors.join("; "),
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // D. Main showcase ytchan packages (optional)
  // -------------------------------------------------------------------------
  {
    const ytchanRoot = join(opts.mainShowcaseRoot, "ytchan");
    const manifestPath = join(ytchanRoot, "manifest.json");
    if (!existsSync(manifestPath)) {
      warnings.push(`main ytchan package not present at ${manifestPath}; skipped.`);
    } else {
      const parsed = readJson(manifestPath);
      if (!parsed.ok) {
        add("ytchan-main", "manifest", false, `parse error: ${parsed.error}`);
      } else {
        const m = parsed.value;
        const errors: string[] = [];
        if (m.kind !== "ufotmux-showcase-manifest") errors.push(`kind ${JSON.stringify(m.kind)}`);
        const s = m.summary ?? {};
        const expect: Record<string, number | boolean> = {
          platforms: 5,
          videos: 5,
          videos_verified: 5,
          covers: 5,
          metadata: 5,
          upload_reports: 15,
          upload_live: 0,
          assets: 22,
          all_checks_ok: true,
        };
        for (const [key, value] of Object.entries(expect)) {
          if (s[key] !== value) errors.push(`summary.${key} ${JSON.stringify(s[key])} !== ${JSON.stringify(value)}`);
        }
        const platforms = isRecord(m.platforms) ? Object.keys(m.platforms) : [];
        if (platforms.length !== 5) errors.push(`platforms count ${platforms.length} !== 5`);
        for (const p of platforms) {
          if (m.platforms[p]?.video?.verify_ok !== true) errors.push(`platforms.${p}.video.verify_ok !== true`);
        }
        add(
          "ytchan-main",
          "manifest",
          errors.length === 0,
          errors.length === 0 ? "summary + platform video verify_ok ok" : errors.join("; "),
        );

        for (const p of platforms) {
          const verifyPath = join(ytchanRoot, "reports", p, "verify.json");
          if (!existsSync(verifyPath)) {
            add("ytchan-main", `verify:${p}`, false, `missing ${verifyPath}`);
            continue;
          }
          const vp = readJson(verifyPath);
          if (!vp.ok) {
            add("ytchan-main", `verify:${p}`, false, `parse error: ${vp.error}`);
            continue;
          }
          const v = vp.value;
          const cs: any[] = Array.isArray(v.checks) ? v.checks : [];
          const ok = v.ok === true && cs.every((c) => c?.ok === true);
          add(
            "ytchan-main",
            `verify:${p}`,
            ok,
            ok ? `ok, ${cs.length} checks ok` : `ok=${JSON.stringify(v.ok)} checks=${cs.length}`,
          );
        }
      }

      const sumsPath = join(ytchanRoot, "SHA256SUMS");
      if (!existsSync(sumsPath)) {
        add("ytchan-main", "sha256sums", false, `missing ${sumsPath}`);
      } else {
        const text = readFileSync(sumsPath, "utf8");
        const res = verifySha256Sums(ytchanRoot, text);
        const errors = [...res.errors];
        if (res.count < 46) errors.push(`entry count ${res.count} < 46`);
        add(
          "ytchan-main",
          "sha256sums",
          errors.length === 0,
          errors.length === 0 ? `${res.count} entries match` : errors.join("; "),
        );
      }

      const uploadsPath = join(ytchanRoot, "reports", "uploads-dry-run.json");
      if (!existsSync(uploadsPath)) {
        add("ytchan-main", "uploads-dry-run", false, `missing ${uploadsPath}`);
      } else {
        const up = readJson(uploadsPath);
        if (!up.ok) {
          add("ytchan-main", "uploads-dry-run", false, `parse error: ${up.error}`);
        } else {
          const res = evaluateUploadsDryRun(up.value);
          const errors = [...res.errors];
          if (up.value.executed_live !== 0) errors.push(`executed_live ${up.value.executed_live} !== 0`);
          add(
            "ytchan-main",
            "uploads-dry-run",
            errors.length === 0,
            errors.length === 0 ? "15 entries, 11 dry_run / 4 unavailable, 0 executed" : errors.join("; "),
          );
        }
      }

      const evidencePath = join(ytchanRoot, "evidence", "ufotmux-showcase-2026-12-18.json");
      if (!existsSync(evidencePath)) {
        add("ytchan-main", "evidence", false, `missing ${evidencePath}`);
      } else {
        const ep = readJson(evidencePath);
        if (!ep.ok) {
          add("ytchan-main", "evidence", false, `parse error: ${ep.error}`);
        } else {
          const errs: string[] = [];
          if (ep.value.schema !== "trndsttr-media/evidence/v1") {
            errs.push(`schema ${JSON.stringify(ep.value.schema)}`);
          }
          add(
            "ytchan-main",
            "evidence",
            errs.length === 0,
            errs.length === 0 ? "schema trndsttr-media/evidence/v1" : errs.join("; "),
          );
          const limits: any[] = Array.isArray(ep.value.limitations) ? ep.value.limitations : [];
          if (limits.some((l) => typeof l === "string" && l.includes(STALE_DUALSENSE))) {
            warnings.push(
              'main ytchan evidence limitations still claim "No DualSense hardware is attached" (stale: hardware 054c:0ce6 attached since 18:55).',
            );
          }
        }
      }
    }

    const editRoot = join(opts.mainShowcaseRoot, "ytchan-edit");
    const editManifestPath = join(editRoot, "manifest.json");
    if (!existsSync(editManifestPath)) {
      warnings.push(`main ytchan-edit package not present at ${editManifestPath}; skipped.`);
    } else {
      const parsed = readJson(editManifestPath);
      if (!parsed.ok) {
        add("ytchan-edit", "manifest", false, `parse error: ${parsed.error}`);
      } else {
        const m = parsed.value;
        const errors: string[] = [];
        if (m.schema !== "ufotmux-showcase-ytchan-edit-v1") errors.push(`schema ${JSON.stringify(m.schema)}`);
        if (m.ok !== true) errors.push(`ok ${JSON.stringify(m.ok)}`);
        const cs: any[] = Array.isArray(m.checks) ? m.checks : [];
        if (cs.length === 0 || !cs.every((c) => c?.ok === true)) errors.push("checks not all ok");
        add(
          "ytchan-edit",
          "manifest",
          errors.length === 0,
          errors.length === 0 ? `schema ok, ${cs.length} checks ok` : errors.join("; "),
        );
      }
      const sumsPath = join(editRoot, "SHA256SUMS");
      if (!existsSync(sumsPath)) {
        add("ytchan-edit", "sha256sums", false, `missing ${sumsPath}`);
      } else {
        const res = verifySha256Sums(editRoot, readFileSync(sumsPath, "utf8"));
        const errors = [...res.errors];
        if (res.count < 30) errors.push(`entry count ${res.count} < 30`);
        add(
          "ytchan-edit",
          "sha256sums",
          errors.length === 0,
          errors.length === 0 ? `${res.count} entries match` : errors.join("; "),
        );
      }
      const verifyPath = join(editRoot, "reports", "verify.json");
      if (!existsSync(verifyPath)) {
        add("ytchan-edit", "verify", false, `missing ${verifyPath}`);
      } else {
        const vp = readJson(verifyPath);
        if (!vp.ok) add("ytchan-edit", "verify", false, `parse error: ${vp.error}`);
        else {
          const cs: any[] = Array.isArray(vp.value.checks) ? vp.value.checks : [];
          const ok = vp.value.ok === true && cs.every((c) => c?.ok === true);
          add("ytchan-edit", "verify", ok, ok ? `ok, ${cs.length} checks ok` : `ok=${vp.value.ok}`);
        }
      }
      const evidencePath = join(editRoot, "evidence.json");
      if (!existsSync(evidencePath)) {
        add("ytchan-edit", "evidence", false, `missing ${evidencePath}`);
      } else {
        const ep = readJson(evidencePath);
        if (!ep.ok) add("ytchan-edit", "evidence", false, `parse error: ${ep.error}`);
        else {
          const errs: string[] = [];
          if (ep.value.schema !== "ufotmux-showcase-ytchan-edit-evidence-v1") {
            errs.push(`schema ${JSON.stringify(ep.value.schema)}`);
          }
          if (ep.value.ok !== true) errs.push(`ok=${JSON.stringify(ep.value.ok)}`);
          add(
            "ytchan-edit",
            "evidence",
            errs.length === 0,
            errs.length === 0 ? "schema ok, ok=true" : errs.join("; "),
          );
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // E. Wall evidence
  // -------------------------------------------------------------------------
  {
    const wallDir = opts.wallDir;
    if (!existsSync(wallDir) || !statSync(wallDir).isDirectory()) {
      add("wall", "wall-dir", false, `missing wall evidence directory: ${opts.wallDirDetail}`);
    } else {
      const required = [
        "hatch-open.json",
        "status-live.json",
        "status-after-launch.json",
        ...Array.from({ length: 18 }, (_, i) => `launch-${String(i + 1).padStart(2, "0")}.json`),
        "panes.txt",
        "peek-01.txt",
        "peek-05.txt",
        "steers.log",
        "wall-full.png",
      ];
      const missing = required.filter((f) => !existsSync(join(wallDir, f)));
      add(
        "wall",
        "required-files",
        missing.length === 0,
        missing.length === 0
          ? `all ${required.length} required files present in ${wallDir} (${opts.wallDirDetail})`
          : `missing: ${missing.join(", ")} (${opts.wallDirDetail})`,
      );

      const liveParsed = existsSync(join(wallDir, "status-live.json"))
        ? readJson(join(wallDir, "status-live.json"))
        : undefined;
      const afterParsed = existsSync(join(wallDir, "status-after-launch.json"))
        ? readJson(join(wallDir, "status-after-launch.json"))
        : undefined;
      const hatchParsed = existsSync(join(wallDir, "hatch-open.json"))
        ? readJson(join(wallDir, "hatch-open.json"))
        : undefined;

      const live = liveParsed?.ok ? liveParsed.value : undefined;
      if (!liveParsed) add("wall", "status-live", false, "status-live.json missing");
      else if (!liveParsed.ok) add("wall", "status-live", false, `parse error: ${liveParsed.error}`);
      else {
        const res = evaluateWallStatus(live);
        evalCheck("wall", "status-live", res, "status-live invariants ok");
      }

      if (!afterParsed) add("wall", "status-after-launch", false, "status-after-launch.json missing");
      else if (!afterParsed.ok) add("wall", "status-after-launch", false, `parse error: ${afterParsed.error}`);
      else {
        const res = evaluateWallStatus(afterParsed.value);
        evalCheck("wall", "status-after-launch", res, "status-after-launch invariants ok");
      }

      if (!hatchParsed || !hatchParsed.ok) {
        add("wall", "hatch-open", false, hatchParsed ? `parse error: ${hatchParsed.error}` : "hatch-open.json missing");
      } else if (live === undefined) {
        add("wall", "hatch-open", false, "cannot compare wallId: status-live unavailable");
      } else {
        const ok = hatchParsed.value.wallId === live.wallId && typeof live.wallId === "string" && live.wallId !== "";
        add(
          "wall",
          "hatch-open",
          ok,
          ok
            ? `wallId ${live.wallId} matches`
            : `hatch-open wallId ${JSON.stringify(hatchParsed.value.wallId)} !== status-live ${JSON.stringify(live.wallId)}`,
        );
      }

      if (live === undefined) {
        add("wall", "launches", false, "cannot verify launches: status-live unavailable");
      } else {
        const errors: string[] = [];
        for (let i = 1; i <= 18; i++) {
          const name = `launch-${String(i).padStart(2, "0")}.json`;
          const p = join(wallDir, name);
          if (!existsSync(p)) {
            errors.push(`${name} missing`);
            continue;
          }
          const parsed = readJson(p);
          if (!parsed.ok) {
            errors.push(`${name} parse error: ${parsed.error}`);
            continue;
          }
          const v = parsed.value;
          if (v.missionCount !== i) errors.push(`${name} missionCount ${v.missionCount} !== ${i}`);
          if (v.levels?.l1 !== i) errors.push(`${name} levels.l1 ${v.levels?.l1} !== ${i}`);
          if (v.wallId !== live.wallId) errors.push(`${name} wallId mismatch`);
        }
        add(
          "wall",
          "launches",
          errors.length === 0,
          errors.length === 0 ? "launch-01..18 missionCount/levels.l1/wallId ok" : errors.join("; "),
        );
      }

      const panesPath = join(wallDir, "panes.txt");
      if (!existsSync(panesPath)) {
        add("wall", "panes", false, "panes.txt missing");
      } else {
        const text = readFileSync(panesPath, "utf8");
        const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
        const errors: string[] = [];
        if (lines.length !== 19) errors.push(`lines ${lines.length} !== 19`);
        if (!/\boverview\b/.test(text)) errors.push("missing overview pane");
        for (let i = 1; i <= 18; i++) {
          const id = `inst-${String(i).padStart(2, "0")}`;
          if (!new RegExp(`(^|\\s)${id}(?=\\s|$)`).test(text)) errors.push(`missing ${id}`);
        }
        add("wall", "panes", errors.length === 0, errors.length === 0 ? "19 lines with overview + inst-01..18" : errors.join("; "));
      }

      for (const peek of ["peek-01.txt", "peek-05.txt"]) {
        const p = join(wallDir, peek);
        const size = existsSync(p) ? statSync(p).size : 0;
        const ok = size > 0;
        add("wall", `peek:${peek}`, ok, ok ? `${size} B` : existsSync(p) ? "empty (0 B)" : "missing");
      }

      const steersPath = join(wallDir, "steers.log");
      if (!existsSync(steersPath)) {
        add("wall", "steers", false, "steers.log missing");
      } else {
        const text = readFileSync(steersPath, "utf8");
        const okCount = (text.match(/"ok":\s*true/g) ?? []).length;
        const steerCounts = (text.match(/"steerCount":\s*\d+/g) ?? []).length;
        const pass = okCount === 54 && steerCounts === 54;
        add(
          "wall",
          "steers",
          pass,
          pass
            ? `54 ok objects (steerCount occurrences=${steerCounts}, lines=${text.split(/\r?\n/).length - 1})`
            : `ok:true count ${okCount} / steerCount count ${steerCounts}, expected 54/54`,
        );
      }

      const pngChecks: Array<[string, "3440x1440" | "positive" | "optional-3440x1440"]> = [
        ["wall-full.png", "3440x1440"],
        ["wall-window-3440.png", "optional-3440x1440"],
        ["wall-window.png", "positive"],
      ];
      for (const [name, mode] of pngChecks) {
        const p = join(wallDir, name);
        if (!existsSync(p)) {
          if (mode === "optional-3440x1440") continue;
          add("wall", `png:${name}`, false, "missing");
          continue;
        }
        const buf = readFileSync(p);
        try {
          const dims = pngDimensions(buf);
          const sha = sha256Hex(buf);
          let ok = dims.width > 0 && dims.height > 0;
          if (mode === "3440x1440" || mode === "optional-3440x1440") {
            ok = dims.width === 3440 && dims.height === 1440;
          }
          add(
            "wall",
            `png:${name}`,
            ok,
            `${buf.length} B sha256 ${sha} ${dims.width}x${dims.height}`,
          );
        } catch (err) {
          add("wall", `png:${name}`, false, `${buf.length} B, ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // F. Main evidence-chain (optional)
  // -------------------------------------------------------------------------
  {
    const chainPath = join(opts.mainShowcaseRoot, "evidence-chain.json");
    if (!existsSync(chainPath)) {
      warnings.push(`main evidence-chain not present at ${chainPath}; skipped.`);
    } else {
      const parsed = readJson(chainPath);
      if (!parsed.ok) {
        add("evidence-chain", "chain", false, `parse error: ${parsed.error}`);
      } else {
        const c = parsed.value;
        const errors: string[] = [];
        if (c.schema !== "ufotmux-showcase-evidence-chain-v1") errors.push(`schema ${JSON.stringify(c.schema)}`);
        if (typeof c.integration_commit !== "string" || c.integration_commit.trim() === "") {
          errors.push("integration_commit is empty");
        }
        const stages: any[] = Array.isArray(c.stages) ? c.stages : [];
        if (stages.length !== 9) errors.push(`stages length ${stages.length} !== 9`);
        for (const st of stages) {
          if (st?.status !== "measured") errors.push(`stage ${st?.id ?? "?"} status ${JSON.stringify(st?.status)} !== measured`);
        }
        add(
          "evidence-chain",
          "chain",
          errors.length === 0,
          errors.length === 0
            ? `schema ok, commit ${c.integration_commit}, 9/9 stages measured`
            : errors.join("; "),
        );
        const limits: any[] = Array.isArray(c.limits) ? c.limits : [];
        if (limits.some((l) => typeof l === "string" && l.includes(STALE_DUALSENSE))) {
          warnings.push(
            'main evidence-chain limits still claim "No DualSense hardware is attached" (stale: hardware 054c:0ce6 attached since 18:55; docs/EVIDENCE.md corrects it).',
          );
        }
      }
    }
  }

  const failed = checks.filter((c) => !c.ok).length;
  return {
    report: {
      schema: "bettermux-evidence-verify-v1",
      ok: failed === 0,
      total: checks.length,
      failed,
      warnings,
      checks,
    },
  };
}

async function main(): Promise<number> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n${usage()}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const { report } = await runVerifier(opts);
  try {
    const outDir = join(REPO_ROOT, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "verify-evidence.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // best-effort report file
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const c of report.checks) {
      process.stdout.write(`${c.ok ? "PASS" : "FAIL"} [${c.group}] ${c.name}: ${c.detail}\n`);
    }
    for (const w of report.warnings) process.stdout.write(`WARN ${w}\n`);
    process.stdout.write(
      `\n${report.total - report.failed}/${report.total} checks passed, ${report.failed} failed, ${report.warnings.length} warning(s)\n`,
    );
  }
  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  const code = await main();
  process.exitCode = code;
}
