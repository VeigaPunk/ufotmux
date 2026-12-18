#!/usr/bin/env bun
/**
 * Verify publish preparation for the ytchan (trndsttr-media) showcase package.
 *
 *   bun scripts/verify-ytchan-publish.ts [--package <dir>] [--out <dir>] [--json]
 *
 * Runs local, offline checks only:
 *   1. package inputs exist and are hashed;
 *   2. existing package covers/sidecars match platform targets and the background asset;
 *   3. fresh `media compose cover` reproduces each cover (headless Chromium + sidecar);
 *   4. fresh `media metadata` reproduces each metadata JSON (chapters/tags/disclosure);
 *   5. fresh `media verify --json` reproduces each package verify report;
 *   6. fresh upload dry-runs (webbridge / api) never pass --execute/--yes and never contact
 *      a daemon or network (webbridge uses --daemon-url http://127.0.0.1:9);
 *   7. the package's existing reports/uploads-dry-run.json is cross-checked.
 *
 * Exit codes: 0 = all checks pass, 1 = verification failed, 2 = usage/path/input error.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

const USAGE = [
  "Usage: bun scripts/verify-ytchan-publish.ts [--package <dir>] [--out <dir>] [--json] [--help]",
  "",
  "Options:",
  "  --package <dir>  showcase package directory (default: <main-checkout>/out/showcase/ytchan)",
  "  --out <dir>      output directory, cleaned before each run (default: <repo-root>/out/showcase/ytchan-publish)",
  "  --json           print the full summary JSON instead of the human summary",
  "  --help           print this help and exit 0",
  "",
  "Exit codes: 0 = all checks pass, 1 = verification failed, 2 = usage/path/input error.",
  "",
  "Safety: upload commands are dry-run only; --execute and --yes are rejected before spawning,",
  "all *_ACCESS_TOKEN variables are stripped from child environments, and webbridge dry-runs",
  "point --daemon-url at http://127.0.0.1:9 (unreachable) to prove no daemon contact.",
].join("\n");

const PLATFORMS = ["youtube", "vimeo", "tiktok", "x", "pornhub"] as const;
type Platform = (typeof PLATFORMS)[number];
const COVER_PLATFORMS = ["youtube", "vimeo", "tiktok", "x"] as const;
type CoverPlatform = (typeof COVER_PLATFORMS)[number];

const DEFAULT_MAIN_ROOT = "/home/vgpnk/Projects/ufotmux";
const DEFAULT_YTCHAN_DIR = "/home/vgpnk/Projects/ytchan";
const DAEMON_URL = "http://127.0.0.1:9";
const SCHEMA = "ufotmux-verify-ytchan-publish-v1";

const COMPOSE_TITLE = "UFOTMUX SHOWCASE";
const COMPOSE_SUBTITLE: Record<CoverPlatform, string> = {
  youtube: "capability-gated tmux × rosebutton × omegag",
  vimeo: "capability-gated tmux × rosebutton × omegag",
  tiktok: "bettermux × rosebutton × omegag",
  x: "bettermux × rosebutton × omegag",
};

const EXPECTED_COVER_DIMS: Record<Platform, { width: number; height: number }> = {
  youtube: { width: 3840, height: 2160 },
  vimeo: { width: 1920, height: 1080 },
  tiktok: { width: 1080, height: 1920 },
  x: { width: 1080, height: 1920 },
  pornhub: { width: 640, height: 360 },
};

const REQUIRED_VERIFY_CHECKS = [
  "video_stream",
  "container",
  "video_codec",
  "pix_fmt",
  "audio_codec",
  "max_bytes",
  "max_duration",
] as const;

interface DisclosureExpectation {
  surface: string;
  field: string;
  value: boolean;
  planned: Record<string, unknown> | null;
}

const EXPECTED_DISCLOSURE: Record<CoverPlatform, DisclosureExpectation> = {
  youtube: {
    surface: "api",
    field: "status.containsSyntheticMedia",
    value: true,
    planned: { status: { containsSyntheticMedia: true } },
  },
  vimeo: {
    surface: "web",
    field: "Includes AI-generated content that appears real",
    value: true,
    planned: null,
  },
  tiktok: {
    surface: "api",
    field: "post_info.is_aigc",
    value: true,
    planned: { post_info: { is_aigc: true } },
  },
  x: {
    surface: "api",
    field: "made_with_ai",
    value: true,
    planned: { made_with_ai: true },
  },
};

const WEBRIDGE_ENTRY_URLS: Record<CoverPlatform, string> = {
  youtube: "https://studio.youtube.com/",
  vimeo: "https://vimeo.com/upload",
  tiktok: "https://www.tiktok.com/tiktokstudio/upload",
  x: "https://x.com/compose/post",
};

/** Parsed CLI options (paths are raw; resolved against cwd in runCli). */
export interface CliOptions {
  packageDir?: string;
  outDir?: string;
  json: boolean;
}

/** Result of strict argument parsing. */
export type ParsedCli = { ok: true; options: CliOptions } | { ok: false; error: string };

/** Strictly parse CLI arguments; rejects unknown flags, duplicates, and bad values. */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  const values = new Map<string, string>();
  const valueFlags = new Set(["--package", "--out"]);
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--json") {
      if (json) return { ok: false, error: "duplicate option: --json" };
      json = true;
      continue;
    }
    if (valueFlags.has(arg)) {
      if (values.has(arg)) return { ok: false, error: `duplicate option: ${arg}` };
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { ok: false, error: `missing value for ${arg}` };
      }
      values.set(arg, value);
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `unknown option: ${arg}` };
    return { ok: false, error: `unexpected argument: ${arg}` };
  }

  const options: CliOptions = { json };
  const packageDir = values.get("--package");
  if (packageDir !== undefined) options.packageDir = packageDir;
  const outDir = values.get("--out");
  if (outDir !== undefined) options.outDir = outDir;
  return { ok: true, options };
}

interface Digest {
  bytes: number;
  sha256: string;
}

interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  argv: string[];
  spawnError?: string;
}

interface CheckOutcome {
  name: string;
  ok: boolean;
  detail: string;
}

interface UploadRecord {
  kind: "media-upload-dryrun";
  schema_version: 1;
  platform: string;
  surface: string;
  executed: false;
  exit_code: number;
  argv: string[];
  result: unknown;
}

type JsonObject = Record<string, unknown>;

/** Read a nested JSON field by string keys / array indices. */
function at(value: unknown, ...keys: Array<string | number>): unknown {
  let current: unknown = value;
  for (const key of keys) {
    if (typeof key === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[key];
      continue;
    }
    if (current === null || typeof current !== "object" || Array.isArray(current)) return undefined;
    // Runtime check above establishes a plain JSON object.
    current = (current as JsonObject)[key];
  }
  return current;
}

function arrayAt(value: unknown, ...keys: Array<string | number>): unknown[] {
  const found = at(value, ...keys);
  return Array.isArray(found) ? found : [];
}

function refByRole(doc: unknown, role: string): unknown {
  return arrayAt(doc, "request", "references").find((ref) => at(ref, "role") === role);
}

const digestCache = new Map<string, Digest>();

function digestFile(path: string): Digest {
  const cached = digestCache.get(path);
  if (cached !== undefined) return cached;
  const data = readFileSync(path);
  const digest: Digest = {
    bytes: data.byteLength,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
  digestCache.set(path, digest);
  return digest;
}

function readJsonFile(path: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return parsed;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => deepEqual(value, b[index]));
  }
  if (Array.isArray(b)) return false;
  if (typeof a === "object" && typeof b === "object") {
    const aObj = a as Record<string, unknown>;
    const bObj = b as Record<string, unknown>;
    const aKeys = Object.keys(aObj);
    const bKeys = Object.keys(bObj);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.hasOwn(bObj, key) && deepEqual(aObj[key], bObj[key]));
  }
  return false;
}

function preview(value: unknown): string {
  const text = JSON.stringify(value);
  if (text === undefined) return String(value);
  return text.length > 240 ? `${text.slice(0, 237)}...` : text;
}

function pushFailure(failures: string[], condition: unknown, message: string): void {
  if (!condition) failures.push(message);
}

function eq(failures: string[], actual: unknown, expected: unknown, label: string): void {
  if (!deepEqual(actual, expected)) {
    failures.push(`${label}: expected ${preview(expected)}, got ${preview(actual)}`);
  }
}

function isSameOrInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(sep) ? parent : parent + sep;
  return child.startsWith(prefix);
}

function realpathLoose(path: string): string {
  let current = resolve(path);
  const tail: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    tail.unshift(basename(current));
    current = parent;
  }
  const base = existsSync(current) ? realpathSync(current) : current;
  return join(base, ...tail);
}

function resolveMainRoot(repoRoot: string): string {
  try {
    const proc = Bun.spawnSync(["git", "rev-parse", "--git-common-dir"], {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode === 0) {
      const raw = proc.stdout.toString().trim();
      if (raw !== "") {
        const commonDir = isAbsolute(raw) ? raw : resolve(repoRoot, raw);
        return dirname(commonDir);
      }
    }
  } catch {
    // fall back to the documented main checkout path
  }
  return DEFAULT_MAIN_ROOT;
}

function buildChildEnv(): { env: Record<string, string>; strippedKeys: string[] } {
  const env: Record<string, string> = {};
  const strippedKeys: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/_ACCESS_TOKEN$/.test(key)) {
      strippedKeys.push(key);
      continue;
    }
    env[key] = value;
  }
  return { env, strippedKeys };
}

const childEnv = buildChildEnv();

function mediaArgv(ytchanSrc: string, mediaArgs: readonly string[]): string[] {
  return [
    "env",
    "PYTHONDONTWRITEBYTECODE=1",
    `PYTHONPATH=${ytchanSrc}`,
    "python3",
    "-m",
    "trndsttr_media",
    ...mediaArgs,
  ];
}

async function runCommand(
  argv: string[],
  options: { timeoutMs: number; cwd: string; env: Record<string, string> },
): Promise<RunResult> {
  const attempt = (() => {
    try {
      return {
        ok: true as const,
        proc: Bun.spawn(argv, {
          cwd: options.cwd,
          env: options.env,
          stdout: "pipe",
          stderr: "pipe",
        }),
      };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  })();
  if (!attempt.ok) {
    return {
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      argv,
      spawnError: attempt.error,
    };
  }
  const proc = attempt.proc;

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // process already exited
    }
  }, options.timeoutMs);

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      exitCode: typeof exitCode === "number" ? exitCode : null,
      stdout,
      stderr,
      timedOut,
      argv,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runMedia(
  mediaArgs: readonly string[],
  options: { timeoutMs: number; ytchanSrc: string; cwd: string },
): Promise<RunResult> {
  return runCommand(mediaArgv(options.ytchanSrc, mediaArgs), {
    timeoutMs: options.timeoutMs,
    cwd: options.cwd,
    env: childEnv.env,
  });
}

function parseJsonResult(run: RunResult, failures: string[], label: string): unknown | null {
  if (run.spawnError !== undefined) {
    failures.push(`${label}: spawn failed: ${run.spawnError}`);
    return null;
  }
  if (run.timedOut) failures.push(`${label}: timed out`);
  const text = run.stdout.trim();
  if (text === "") {
    failures.push(
      `${label}: empty stdout (exit ${run.exitCode}; stderr: ${preview(run.stderr.slice(0, 300))})`,
    );
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error) {
    failures.push(
      `${label}: stdout is not JSON (${error instanceof Error ? error.message : String(error)}): ${preview(text.slice(0, 200))}`,
    );
    return null;
  }
}

/** Explicit pre-execution guard: live upload flags must never reach a media command. */
function guardNoLiveFlags(argv: readonly string[], label: string): void {
  for (const arg of argv) {
    if (arg === "--execute" || arg === "--yes" || arg.startsWith("--execute=") || arg.startsWith("--yes=")) {
      throw new Error(`${label}: refusing forbidden live flag in argv: ${arg}`);
    }
  }
}

const LIVE_FIELD_KEYS = new Set([
  "live",
  "uploaded",
  "published",
  "video_id",
  "videoId",
  "upload_id",
  "uploadId",
  "session_uri",
  "sessionUri",
  "upload_url",
  "uploadUrl",
  "location",
  "uploaded_bytes",
  "published_at",
]);

function findLiveFields(value: unknown, path = ""): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => hits.push(...findLiveFields(item, `${path}[${index}]`)));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path === "" ? key : `${path}.${key}`;
      if (key === "executed" && child !== false) hits.push(childPath);
      if (LIVE_FIELD_KEYS.has(key) && child !== false && child !== null && child !== undefined && child !== "") {
        hits.push(childPath);
      }
      hits.push(...findLiveFields(child, childPath));
    }
  }
  return hits;
}

async function probeImageDims(path: string, cwd: string): Promise<{ width: number; height: number } | null> {
  const run = await runCommand(
    ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", path],
    { timeoutMs: 60_000, cwd, env: childEnv.env },
  );
  if (run.exitCode !== 0) return null;
  try {
    const doc = JSON.parse(run.stdout);
    const stream = Array.isArray(doc.streams) ? doc.streams[0] : null;
    if (stream && typeof stream.width === "number" && typeof stream.height === "number") {
      return { width: stream.width, height: stream.height };
    }
  } catch {
    // fall through
  }
  return null;
}

async function python3Version(cwd: string): Promise<string> {
  try {
    const proc = Bun.spawnSync(["python3", "--version"], {
      cwd,
      env: childEnv.env,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode === 0) return proc.stdout.toString().trim() || proc.stderr.toString().trim();
  } catch {
    // ignore
  }
  return "unknown";
}

function requiredInputPaths(): string[] {
  const paths = [
    "assets/background.png",
    "assets/background.png.generation.json",
    "assets/chapters.json",
    "assets/tags.json",
    "reports/uploads-dry-run.json",
  ];
  for (const p of PLATFORMS) {
    paths.push(`deliverables/${p}/video/showcase-${p}.mp4`);
    paths.push(`deliverables/${p}/metadata/${p}.metadata.json`);
    paths.push(`reports/${p}/verify.json`);
    if (p === "pornhub") {
      paths.push("deliverables/pornhub/cover/pornhub-thumb-640x360.jpg");
    } else {
      paths.push(`deliverables/${p}/cover/${p}-cover.jpg`);
      paths.push(`deliverables/${p}/cover/${p}-cover.jpg.generation.json`);
    }
  }
  return paths;
}

/** Run the CLI and return its exit code. */
export async function runCli(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    console.error(`verify-ytchan-publish: ${parsed.error}`);
    console.error(USAGE);
    return 2;
  }
  const { options } = parsed;
  const repoRoot = resolve(import.meta.dir, "..");
  const mainRoot = resolveMainRoot(repoRoot);
  const packageDir = resolve(options.packageDir ?? join(mainRoot, "out/showcase/ytchan"));
  const outDir = resolve(options.outDir ?? join(repoRoot, "out/showcase/ytchan-publish"));
  const ytchanDir = resolve(process.env.YTCHAN_DIR || DEFAULT_YTCHAN_DIR);
  const ytchanSrc = join(ytchanDir, "src");

  if (!existsSync(packageDir) || !statSync(packageDir).isDirectory()) {
    console.error(`verify-ytchan-publish: package directory not found: ${packageDir}`);
    return 2;
  }
  const inputPaths = requiredInputPaths();
  const missingInputs = inputPaths.filter((rel) => {
    const abs = join(packageDir, rel);
    return !existsSync(abs) || !statSync(abs).isFile();
  });
  if (missingInputs.length > 0) {
    console.error(`verify-ytchan-publish: package is missing required inputs: ${missingInputs.join(", ")}`);
    return 2;
  }

  const platformProfiles: Record<Platform, unknown> = {
    youtube: null,
    vimeo: null,
    tiktok: null,
    x: null,
    pornhub: null,
  };
  const ytchanProblems: string[] = [];
  if (!existsSync(join(ytchanSrc, "trndsttr_media"))) {
    ytchanProblems.push(`missing ${join(ytchanSrc, "trndsttr_media")}`);
  }
  for (const p of PLATFORMS) {
    const profilePath = join(ytchanDir, "platforms", `${p}.json`);
    if (!existsSync(profilePath)) {
      ytchanProblems.push(`missing platform profile ${profilePath}`);
      continue;
    }
    try {
      platformProfiles[p] = readJsonFile(profilePath);
    } catch (error) {
      ytchanProblems.push(
        `invalid JSON in ${profilePath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (ytchanProblems.length > 0) {
    console.error(`verify-ytchan-publish: ytchan source/profile problem: ${ytchanProblems.join("; ")}`);
    return 2;
  }

  // Safety: --out must never be root, a checkout top-level, inside the package, or contain it.
  const pkgReal = realpathSync(packageDir);
  const repoReal = realpathSync(repoRoot);
  const mainReal = existsSync(mainRoot) ? realpathSync(mainRoot) : resolve(mainRoot);
  for (const candidate of new Set([resolve(outDir), realpathLoose(outDir)])) {
    let problem: string | null = null;
    if (candidate === "/" || dirname(candidate) === candidate) {
      problem = "refusing to use a filesystem root as --out";
    } else if (isSameOrInside(candidate, pkgReal)) {
      problem = "--out must not equal or be inside the package";
    } else if (isSameOrInside(pkgReal, candidate)) {
      problem = "--out must not contain the package (cleanup would delete it)";
    } else if (candidate === mainReal) {
      problem = "--out must not be the main checkout top-level";
    } else if (candidate === repoReal) {
      problem = "--out must not be the repository top-level";
    }
    if (problem !== null) {
      console.error(`verify-ytchan-publish: unsafe --out ${outDir}: ${problem}`);
      return 2;
    }
  }

  try {
    rmSync(outDir, { recursive: true, force: true });
    for (const sub of ["compose", "metadata", "verify", "upload"]) {
      mkdirSync(join(outDir, sub), { recursive: true });
    }
  } catch (error) {
    console.error(
      `verify-ytchan-publish: cannot prepare --out ${outDir}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }

  const backgroundPath = join(packageDir, "assets/background.png");
  const backgroundDigest = digestFile(backgroundPath);
  const backgroundSidecar = readJsonFile(join(packageDir, "assets/background.png.generation.json"));

  const inputsResult: Record<string, unknown> = {};
  const coversResult: Record<string, unknown> = {};
  const composeResult: Record<string, unknown> = {};
  const metadataResult: Record<string, unknown> = {};
  const verifyResult: Record<string, unknown> = {};
  const uploadsResult: Record<string, unknown> = {};
  const results: Record<string, unknown> = {
    inputs: inputsResult,
    covers: coversResult,
    compose: composeResult,
    metadata: metadataResult,
    verify: verifyResult,
    uploads: uploadsResult,
  };

  const landscapeBytes = digestFile(join(packageDir, "deliverables/youtube/video/showcase-youtube.mp4")).bytes;
  const portraitBytes = digestFile(join(packageDir, "deliverables/tiktok/video/showcase-tiktok.mp4")).bytes;
  results.known_inconsistencies = [
    {
      id: "evidence-video-bytes",
      source: "docs/EVIDENCE.md:203",
      documented: { landscape: 5273859, portrait: 3813150 },
      actual: { landscape: landscapeBytes, portrait: portraitBytes },
      note: "docs/EVIDENCE.md:203 lists 5,273,859 B / 3,813,150 B; current package manifest and files measure 5,123,585 B / 3,759,524 B.",
    },
    {
      id: "pornhub-no-entry-url-gate",
      source: "reports/uploads-dry-run.json",
      package_gate:
        "pornhub webbridge used explicit --entry-url https://www.pornhub.com/upload (dry_run exit 0); the package report has no operator_required entry",
      script_supplement: "upload_dryrun:webbridge-pornhub-no-entry-url (operator_required, exit 3)",
    },
  ];

  const checks: CheckOutcome[] = [];
  const uploadRecords: Record<string, { file: string; record: UploadRecord }> = {};

  async function runCheck(
    name: string,
    fn: (failures: string[]) => Promise<string> | string,
  ): Promise<void> {
    const failures: string[] = [];
    try {
      const okDetail = await fn(failures);
      if (failures.length === 0) {
        checks.push({ name, ok: true, detail: okDetail });
      } else {
        checks.push({ name, ok: false, detail: failures.join("; ") });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const prior = failures.length > 0 ? `; ${failures.join("; ")}` : "";
      checks.push({ name, ok: false, detail: `exception: ${message}${prior}` });
    }
  }

  await runCheck("inputs", async (failures) => {
    const files: Record<string, Digest> = {};
    for (const rel of inputPaths) {
      const abs = join(packageDir, rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) {
        failures.push(`missing input: ${rel}`);
        continue;
      }
      files[rel] = digestFile(abs);
    }
    eq(failures, Object.keys(files).length, inputPaths.length, "input file count");
    inputsResult.required = inputPaths.length;
    inputsResult.present = Object.keys(files).length;
    inputsResult.files = files;
    return `${Object.keys(files).length}/${inputPaths.length} required inputs present; background sha256=${backgroundDigest.sha256} (${backgroundDigest.bytes} B); all sha256/bytes recorded in results.inputs`;
  });

  for (const p of COVER_PLATFORMS) {
    await runCheck(`package_cover:${p}`, async (failures) => {
      const relCover = `deliverables/${p}/cover/${p}-cover.jpg`;
      const coverPath = join(packageDir, relCover);
      const sidecarPath = `${coverPath}.generation.json`;
      const coverDigest = digestFile(coverPath);
      const sidecar = readJsonFile(sidecarPath);
      const target = at(platformProfiles[p], "generation", "targets", "cover");
      const expectedDims = EXPECTED_COVER_DIMS[p];
      eq(failures, at(sidecar, "role"), "cover", `${p} sidecar.role`);
      eq(failures, at(sidecar, "platform"), p, `${p} sidecar.platform`);
      eq(failures, at(sidecar, "synthetic"), true, `${p} sidecar.synthetic`);
      const bgRef = refByRole(sidecar, "background");
      pushFailure(failures, bgRef !== undefined, `${p} sidecar missing background reference`);
      eq(failures, at(bgRef, "synthetic"), true, `${p} background ref synthetic`);
      eq(failures, at(bgRef, "sha256"), backgroundDigest.sha256, `${p} background ref sha256`);
      eq(failures, at(backgroundSidecar, "synthetic"), true, "background sidecar synthetic");
      eq(failures, at(backgroundSidecar, "output", "sha256"), backgroundDigest.sha256, "background sidecar sha256");
      eq(failures, at(backgroundSidecar, "output", "bytes"), backgroundDigest.bytes, "background sidecar bytes");
      eq(failures, at(target, "width"), expectedDims.width, `${p} profile cover target width`);
      eq(failures, at(target, "height"), expectedDims.height, `${p} profile cover target height`);
      eq(failures, at(sidecar, "output", "width"), expectedDims.width, `${p} sidecar cover width`);
      eq(failures, at(sidecar, "output", "height"), expectedDims.height, `${p} sidecar cover height`);
      eq(failures, at(sidecar, "output", "sha256"), coverDigest.sha256, `${p} sidecar output sha256`);
      eq(failures, at(sidecar, "output", "bytes"), coverDigest.bytes, `${p} sidecar output bytes`);
      coversResult[p] = {
        file: relCover,
        bytes: coverDigest.bytes,
        sha256: coverDigest.sha256,
        sidecar: `${relCover}.generation.json`,
        width: at(sidecar, "output", "width"),
        height: at(sidecar, "output", "height"),
        target: { width: at(target, "width"), height: at(target, "height") },
        background: { sha256: at(bgRef, "sha256"), synthetic: at(bgRef, "synthetic") },
        sidecar_sha256: digestFile(sidecarPath).sha256,
      };
      return `${relCover} ${expectedDims.width}x${expectedDims.height} ${coverDigest.bytes} B sha256=${coverDigest.sha256}; sidecar role=cover platform=${p} synthetic=true background=${backgroundDigest.sha256}`;
    });
  }

  await runCheck("package_cover:pornhub", async (failures) => {
    const rel = "deliverables/pornhub/cover/pornhub-thumb-640x360.jpg";
    const abs = join(packageDir, rel);
    const digest = digestFile(abs);
    const sidecarPath = `${abs}.generation.json`;
    pushFailure(failures, !existsSync(sidecarPath), `unexpected sidecar for pornhub thumb: ${basename(sidecarPath)}`);
    const target = at(platformProfiles.pornhub, "generation", "targets", "cover");
    eq(failures, at(target, "width"), 640, "pornhub profile cover width");
    eq(failures, at(target, "height"), 360, "pornhub profile cover height");
    eq(failures, basename(abs), "pornhub-thumb-640x360.jpg", "pornhub thumb filename");
    const dims = await probeImageDims(abs, repoRoot);
    pushFailure(failures, dims !== null, "pornhub thumb ffprobe dims unavailable");
    eq(failures, dims, { width: 640, height: 360 }, "pornhub thumb dimensions");
    coversResult.pornhub = {
      file: rel,
      bytes: digest.bytes,
      sha256: digest.sha256,
      sidecar: null,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      target: { width: at(target, "width"), height: at(target, "height") },
    };
    return `${rel} ${dims?.width ?? "?"}x${dims?.height ?? "?"} ${digest.bytes} B sha256=${digest.sha256} (no sidecar)`;
  });

  for (const p of COVER_PLATFORMS) {
    await runCheck(`fresh_compose:${p}`, async (failures) => {
      const outCover = join(outDir, "compose", `${p}-cover.jpg`);
      const outSidecar = `${outCover}.generation.json`;
      const mediaArgs = [
        "compose",
        "cover",
        "--background",
        backgroundPath,
        "--template",
        "title-band",
        "--title",
        COMPOSE_TITLE,
        "--subtitle",
        COMPOSE_SUBTITLE[p],
        "--platform",
        p,
        "--out",
        outCover,
        "--json",
      ];
      const run = await runMedia(mediaArgs, { timeoutMs: 120_000, ytchanSrc, cwd: repoRoot });
      eq(failures, run.exitCode, 0, `${p} compose exit code`);
      pushFailure(failures, !run.timedOut, `${p} compose timed out after 120s`);
      const stdoutDoc = parseJsonResult(run, failures, `${p} compose`);
      const sidecar = existsSync(outSidecar) ? readJsonFile(outSidecar) : null;
      pushFailure(failures, sidecar !== null, `${p} compose sidecar missing: ${outSidecar}`);
      if (stdoutDoc !== null && sidecar !== null) {
        eq(failures, stdoutDoc, sidecar, `${p} compose stdout vs sidecar deep-equal`);
      }
      const doc = stdoutDoc ?? sidecar;
      if (doc === null) {
        composeResult[p] = { out: outCover, exit_code: run.exitCode, argv: run.argv };
        return "";
      }
      eq(failures, at(doc, "provider"), "local-compose", `${p} compose provider`);
      eq(failures, at(doc, "model"), "title-band", `${p} compose model`);
      eq(failures, at(doc, "role"), "cover", `${p} compose role`);
      eq(failures, at(doc, "platform"), p, `${p} compose platform`);
      eq(failures, at(doc, "synthetic"), true, `${p} compose synthetic`);
      const bgRef = refByRole(doc, "background");
      pushFailure(failures, bgRef !== undefined, `${p} compose missing background ref`);
      eq(failures, at(bgRef, "sha256"), backgroundDigest.sha256, `${p} compose background ref sha256`);
      eq(failures, at(bgRef, "synthetic"), true, `${p} compose background ref synthetic`);
      const tplRef = refByRole(doc, "template");
      pushFailure(failures, tplRef !== undefined, `${p} compose missing template ref`);
      eq(failures, at(tplRef, "name"), "title-band.html", `${p} compose template ref name`);
      const target = at(platformProfiles[p], "generation", "targets", "cover");
      const targetWidth = at(target, "width");
      const targetHeight = at(target, "height");
      const maxBytes = at(target, "max_bytes");
      eq(failures, at(doc, "output", "width"), targetWidth, `${p} compose output width`);
      eq(failures, at(doc, "output", "height"), targetHeight, `${p} compose output height`);
      const outBytes = at(doc, "output", "bytes");
      pushFailure(failures, typeof outBytes === "number" && outBytes > 0, `${p} compose bytes must be a positive number: ${preview(outBytes)}`);
      if (typeof maxBytes === "number") {
        pushFailure(
          failures,
          typeof outBytes === "number" && outBytes <= maxBytes,
          `${p} compose bytes ${preview(outBytes)} exceed target max_bytes ${maxBytes}`,
        );
      }
      const outDigest = existsSync(outCover) ? digestFile(outCover) : null;
      pushFailure(failures, outDigest !== null, `${p} compose output file missing: ${outCover}`);
      eq(failures, at(doc, "output", "sha256"), outDigest?.sha256, `${p} compose output sha256 vs file`);
      eq(failures, at(doc, "output", "bytes"), outDigest?.bytes, `${p} compose output bytes vs file`);
      const postprocess = arrayAt(doc, "output", "postprocess");
      const firstPostprocess = postprocess[0];
      pushFailure(
        failures,
        typeof firstPostprocess === "string" && firstPostprocess.includes("chromium screenshot"),
        `${p} compose postprocess[0] lacks 'chromium screenshot': ${preview(postprocess)}`,
      );
      const packageCoverPath = join(packageDir, `deliverables/${p}/cover/${p}-cover.jpg`);
      const packageDigest = digestFile(packageCoverPath);
      const freshSha = outDigest?.sha256 ?? at(doc, "output", "sha256");
      eq(failures, freshSha, packageDigest.sha256, `${p} fresh cover sha256 vs package cover sha256`);
      const freshBytes = existsSync(outCover) ? readFileSync(outCover) : null;
      const packageBytes = readFileSync(packageCoverPath);
      const byteIdentical = freshBytes !== null && freshBytes.equals(packageBytes);
      pushFailure(
        failures,
        byteIdentical,
        `${p} fresh cover raw bytes differ from package cover (fresh ${String(freshBytes?.byteLength)} B sha256=${String(freshSha)}; package ${packageBytes.byteLength} B sha256=${packageDigest.sha256})`,
      );
      composeResult[p] = {
        out: outCover,
        exit_code: run.exitCode,
        argv: run.argv,
        sha256: freshSha,
        bytes: outDigest?.bytes ?? at(doc, "output", "bytes"),
        width: at(doc, "output", "width"),
        height: at(doc, "output", "height"),
        package_sha256: packageDigest.sha256,
        byte_identical: byteIdentical,
        sidecar_deep_equal_stdout: stdoutDoc !== null && sidecar !== null ? deepEqual(stdoutDoc, sidecar) : false,
        provider: at(doc, "provider"),
        model: at(doc, "model"),
        role: at(doc, "role"),
        platform: at(doc, "platform"),
        synthetic: at(doc, "synthetic"),
        template: at(tplRef, "name"),
        background_sha256: at(bgRef, "sha256"),
        postprocess0: firstPostprocess ?? null,
      };
      return `${outCover} ${String(targetWidth)}x${String(targetHeight)} ${String(outDigest?.bytes)} B sha256=${String(freshSha)} byte-identical-to-package=${byteIdentical}`;
    });
  }

  for (const p of PLATFORMS) {
    await runCheck(`fresh_metadata:${p}`, async (failures) => {
      const pkgMetaPath = join(packageDir, `deliverables/${p}/metadata/${p}.metadata.json`);
      const pkgMeta = readJsonFile(pkgMetaPath);
      const pkgVideo = join(packageDir, `deliverables/${p}/video/showcase-${p}.mp4`);
      const outMeta = join(outDir, "metadata", `${p}.metadata.json`);
      const title = at(pkgMeta, "title");
      const description = at(pkgMeta, "description");
      pushFailure(failures, typeof title === "string", `${p} package metadata title missing`);
      pushFailure(failures, typeof description === "string", `${p} package metadata description missing`);
      const mediaArgs = [
        "metadata",
        pkgVideo,
        "--platform",
        p,
        "--title",
        typeof title === "string" ? title : "",
        "--description",
        typeof description === "string" ? description : "",
        "--chapters",
        join(packageDir, "assets/chapters.json"),
        "--tags",
        join(packageDir, "assets/tags.json"),
      ];
      if (p !== "pornhub") {
        mediaArgs.push("--generated", join(packageDir, `deliverables/${p}/cover/${p}-cover.jpg.generation.json`));
      }
      mediaArgs.push("--out", outMeta);
      const run = await runMedia(mediaArgs, { timeoutMs: 60_000, ytchanSrc, cwd: repoRoot });
      eq(failures, run.exitCode, 0, `${p} metadata exit code`);
      pushFailure(failures, !run.timedOut, `${p} metadata timed out after 60s`);
      const stdoutDoc = parseJsonResult(run, failures, `${p} metadata`);
      const fileDoc = existsSync(outMeta) ? readJsonFile(outMeta) : null;
      pushFailure(failures, fileDoc !== null, `${p} metadata output missing: ${outMeta}`);
      if (stdoutDoc !== null && fileDoc !== null) {
        eq(failures, stdoutDoc, fileDoc, `${p} metadata stdout vs file deep-equal`);
      }
      const doc = stdoutDoc ?? fileDoc;
      if (doc === null) {
        metadataResult[p] = { out: outMeta, exit_code: run.exitCode, argv: run.argv };
        return "";
      }
      eq(failures, at(doc, "kind"), "media-metadata", `${p} metadata kind`);
      eq(failures, at(doc, "platform"), p, `${p} metadata platform`);
      const chapters = arrayAt(doc, "chapters");
      eq(failures, chapters.length, 10, `${p} metadata chapter count`);
      eq(failures, at(chapters, 0, "time"), "00:00", `${p} metadata first chapter time`);
      eq(failures, at(chapters, 0, "seconds"), 0, `${p} metadata first chapter seconds`);
      let strictlyIncreasing = true;
      for (let index = 1; index < chapters.length; index += 1) {
        const previous = at(chapters, index - 1, "seconds");
        const current = at(chapters, index, "seconds");
        if (typeof previous !== "number" || typeof current !== "number" || current <= previous) {
          strictlyIncreasing = false;
          break;
        }
      }
      pushFailure(failures, strictlyIncreasing, `${p} metadata chapters are not strictly increasing`);
      const tags = arrayAt(doc, "tags");
      eq(failures, tags.length, 8, `${p} metadata tag count`);
      const docChecks = arrayAt(doc, "checks");
      pushFailure(
        failures,
        docChecks.length > 0 && docChecks.every((check) => at(check, "ok") === true),
        `${p} metadata checks are not all ok: ${preview(docChecks)}`,
      );
      let smSummary: Record<string, unknown> | null = null;
      if (p === "pornhub") {
        eq(failures, at(doc, "synthetic_media"), null, "pornhub metadata synthetic_media");
      } else {
        const expected = EXPECTED_DISCLOSURE[p];
        const sm = at(doc, "synthetic_media");
        pushFailure(failures, sm !== null && typeof sm === "object", `${p} metadata synthetic_media missing`);
        eq(failures, at(sm, "declared"), true, `${p} synthetic_media.declared`);
        eq(failures, at(sm, "surface"), expected.surface, `${p} synthetic_media.surface`);
        eq(failures, at(sm, "field"), expected.field, `${p} synthetic_media.field`);
        eq(failures, at(sm, "value"), expected.value, `${p} synthetic_media.value`);
        const coverSha = digestFile(join(packageDir, `deliverables/${p}/cover/${p}-cover.jpg`)).sha256;
        const asset0 = arrayAt(sm, "assets")[0];
        pushFailure(failures, asset0 !== undefined, `${p} synthetic_media.assets[0] missing`);
        eq(failures, at(asset0, "sha256"), coverSha, `${p} synthetic_media.assets[0].sha256`);
        smSummary = {
          declared: at(sm, "declared"),
          surface: at(sm, "surface"),
          field: at(sm, "field"),
          value: at(sm, "value"),
          assets0_sha256: at(asset0, "sha256"),
        };
      }
      eq(failures, doc, pkgMeta, `${p} metadata deep-equal package metadata`);
      metadataResult[p] = {
        out: outMeta,
        exit_code: run.exitCode,
        argv: run.argv,
        deep_equal_package: deepEqual(doc, pkgMeta),
        chapters: chapters.length,
        tags: tags.length,
        checks_ok: docChecks.filter((check) => at(check, "ok") === true).length,
        checks_total: docChecks.length,
        synthetic_media: smSummary,
      };
      const smText =
        p === "pornhub"
          ? "null"
          : `${String(smSummary?.surface)}/${String(smSummary?.field)}=${String(smSummary?.value)}`;
      return `${outMeta} chapters=${chapters.length} tags=${tags.length} checks=${docChecks.length}/${docChecks.length} synthetic_media=${smText} deep-equal-package=${deepEqual(doc, pkgMeta)}`;
    });
  }

  for (const p of PLATFORMS) {
    await runCheck(`fresh_verify:${p}`, async (failures) => {
      const pkgVideo = join(packageDir, `deliverables/${p}/video/showcase-${p}.mp4`);
      const outVerify = join(outDir, "verify", `${p}.json`);
      const mediaArgs = ["verify", pkgVideo, "--platform", p, "--json"];
      const run = await runMedia(mediaArgs, { timeoutMs: 60_000, ytchanSrc, cwd: repoRoot });
      eq(failures, run.exitCode, 0, `${p} verify exit code`);
      pushFailure(failures, !run.timedOut, `${p} verify timed out after 60s`);
      const doc = parseJsonResult(run, failures, `${p} verify`);
      if (doc !== null) {
        writeFileSync(outVerify, run.stdout.endsWith("\n") ? run.stdout : `${run.stdout}\n`);
      }
      const pkgReport = readJsonFile(join(packageDir, `reports/${p}/verify.json`));
      if (doc !== null) {
        eq(failures, at(doc, "ok"), true, `${p} verify ok`);
        const vchecks = arrayAt(doc, "checks");
        pushFailure(
          failures,
          vchecks.every((check) => at(check, "ok") !== false),
          `${p} verify has ok=false checks: ${preview(vchecks.filter((check) => at(check, "ok") === false))}`,
        );
        const names = vchecks.map((check) => at(check, "name"));
        for (const required of REQUIRED_VERIFY_CHECKS) {
          pushFailure(failures, names.includes(required), `${p} verify missing check '${required}'`);
        }
        eq(failures, doc, pkgReport, `${p} verify deep-equal package report`);
        verifyResult[p] = {
          out: outVerify,
          exit_code: run.exitCode,
          argv: run.argv,
          ok: at(doc, "ok"),
          check_names: names,
          deep_equal_package: deepEqual(doc, pkgReport),
        };
        return `${outVerify} ok=${String(at(doc, "ok"))} checks=${vchecks.length} names=${names.join(",")} deep-equal-package=${deepEqual(doc, pkgReport)}`;
      }
      verifyResult[p] = { out: outVerify, exit_code: run.exitCode, argv: run.argv };
      return "";
    });
  }

  async function runUploadCheck(
    name: string,
    platform: string,
    surface: string,
    mediaArgs: string[],
    expectedExit: number,
    timeoutMs: number,
    verify: (result: unknown, record: UploadRecord, failures: string[]) => string,
  ): Promise<void> {
    await runCheck(`upload_dryrun:${name}`, async (failures) => {
      const fullArgv = mediaArgv(ytchanSrc, mediaArgs);
      guardNoLiveFlags(fullArgv, name);
      const run = await runMedia(mediaArgs, { timeoutMs, ytchanSrc, cwd: repoRoot });
      pushFailure(failures, !run.timedOut, `${name} timed out after ${timeoutMs / 1000}s`);
      eq(failures, run.exitCode, expectedExit, `${name} exit code`);
      const result = parseJsonResult(run, failures, name);
      if (result === null) return "";
      const record: UploadRecord = {
        kind: "media-upload-dryrun",
        schema_version: 1,
        platform,
        surface,
        executed: false,
        exit_code: run.exitCode ?? -1,
        argv: fullArgv,
        result,
      };
      const file = join(outDir, "upload", `${name}.json`);
      writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
      uploadRecords[name] = { file, record };
      uploadsResult[name] = { file, ...record };
      return verify(result, record, failures);
    });
  }

  for (const p of COVER_PLATFORMS) {
    const pkgVideo = join(packageDir, `deliverables/${p}/video/showcase-${p}.mp4`);
    const pkgMeta = join(packageDir, `deliverables/${p}/metadata/${p}.metadata.json`);
    const videoBytes = digestFile(pkgVideo).bytes;
    const mediaArgs = [
      "upload",
      "webbridge",
      "attach",
      "--platform",
      p,
      "--file",
      pkgVideo,
      "--metadata-file",
      pkgMeta,
      "--daemon-url",
      DAEMON_URL,
      "--json",
    ];
    const expected = EXPECTED_DISCLOSURE[p];
    const entryUrl = WEBRIDGE_ENTRY_URLS[p];
    await runUploadCheck(`webbridge-${p}`, p, "webbridge", mediaArgs, 0, 60_000, (result, record, failures) => {
      eq(failures, at(result, "success"), true, `${p} webbridge success`);
      eq(failures, at(result, "code"), "dry_run", `${p} webbridge code`);
      eq(failures, at(result, "entry_url"), entryUrl, `${p} webbridge entry_url`);
      eq(failures, at(result, "file"), { name: `showcase-${p}.mp4`, bytes: videoBytes }, `${p} webbridge file`);
      eq(failures, at(result, "kind"), "video", `${p} webbridge kind`);
      const handoff = at(result, "handoff_required");
      pushFailure(failures, typeof handoff === "string" && handoff.length > 0, `${p} webbridge handoff_required missing`);
      const sm = at(result, "synthetic_media");
      pushFailure(failures, sm !== null && typeof sm === "object", `${p} webbridge synthetic_media missing`);
      eq(failures, at(sm, "declared"), true, `${p} webbridge synthetic_media.declared`);
      eq(failures, at(sm, "platform"), p, `${p} webbridge synthetic_media.platform`);
      eq(failures, at(sm, "surface"), expected.surface, `${p} webbridge synthetic_media.surface`);
      eq(failures, at(sm, "field"), expected.field, `${p} webbridge synthetic_media.field`);
      eq(failures, at(sm, "value"), expected.value, `${p} webbridge synthetic_media.value`);
      eq(failures, at(sm, "acknowledged"), false, `${p} webbridge synthetic_media.acknowledged`);
      const operatorStep = at(sm, "operator_step");
      pushFailure(failures, typeof operatorStep === "string" && operatorStep.length > 0, `${p} webbridge synthetic_media.operator_step missing`);
      eq(failures, at(sm, "evidence"), "operator_required", `${p} webbridge synthetic_media.evidence`);
      if (expected.planned !== null) {
        eq(failures, at(sm, "planned_api_payload"), expected.planned, `${p} webbridge planned_api_payload`);
      } else {
        const hasPlanned = sm !== null && typeof sm === "object" && Object.hasOwn(sm, "planned_api_payload");
        pushFailure(failures, !hasPlanned, `${p} webbridge should not have planned_api_payload`);
      }
      pushFailure(failures, !record.argv.includes("--ack-disclosure"), `${p} webbridge argv must not pass --ack-disclosure`);
      pushFailure(failures, !record.argv.includes("--entry-url"), `${p} webbridge argv must not pass --entry-url`);
      const message = at(result, "message");
      pushFailure(failures, typeof message === "string" && message.includes("nothing sent"), `${p} webbridge message lacks 'nothing sent'`);
      return `webbridge ${p} exit=${record.exit_code} code=${String(at(result, "code"))} entry_url=${String(at(result, "entry_url"))} file=${videoBytes}B synthetic=${expected.surface}/${expected.field}=${expected.value} acknowledged=${String(at(sm, "acknowledged"))} operator_step=present`;
    });
  }

  const vimeoVideo = join(packageDir, "deliverables/vimeo/video/showcase-vimeo.mp4");
  const vimeoMetaPath = join(packageDir, "deliverables/vimeo/metadata/vimeo.metadata.json");
  const vimeoMeta = readJsonFile(vimeoMetaPath);
  const vimeoBytes = digestFile(vimeoVideo).bytes;
  const vimeoTitleRaw = at(vimeoMeta, "title");
  const vimeoDescriptionRaw = at(vimeoMeta, "description");
  const vimeoTitle = typeof vimeoTitleRaw === "string" ? vimeoTitleRaw : "";
  const vimeoDescription = typeof vimeoDescriptionRaw === "string" ? vimeoDescriptionRaw : "";
  await runUploadCheck(
    "api-vimeo",
    "vimeo",
    "api",
    [
      "upload",
      "api",
      "--platform",
      "vimeo",
      "--file",
      vimeoVideo,
      "--title",
      vimeoTitle,
      "--description",
      vimeoDescription,
      "--privacy",
      "nobody",
      "--metadata-file",
      vimeoMetaPath,
      "--json",
    ],
    0,
    60_000,
    (result, record, failures) => {
      eq(failures, at(result, "success"), true, "vimeo api success");
      eq(failures, at(result, "code"), "dry_run", "vimeo api code");
      eq(failures, at(result, "token_env"), "VIMEO_ACCESS_TOKEN", "vimeo api token_env");
      eq(failures, at(result, "token_env_present"), false, "vimeo api token_env_present");
      eq(failures, at(result, "file"), { name: "showcase-vimeo.mp4", bytes: vimeoBytes }, "vimeo api file");
      const requests = arrayAt(result, "requests");
      const methods = requests.map((request) => at(request, "method"));
      const urls = requests.map((request) => at(request, "url"));
      eq(failures, methods, ["GET", "POST", "PATCH", "HEAD"], "vimeo api request methods");
      eq(
        failures,
        urls,
        [
          "https://api.vimeo.com/oauth/verify",
          "https://api.vimeo.com/me/videos",
          "{upload.upload_link}",
          "{upload.upload_link}",
        ],
        "vimeo api request urls",
      );
      const postBody = at(requests, 1, "body");
      eq(failures, at(postBody, "upload"), { approach: "tus", size: vimeoBytes }, "vimeo api POST body.upload");
      eq(failures, at(postBody, "privacy", "view"), "nobody", "vimeo api POST body.privacy.view");
      eq(failures, at(postBody, "name"), vimeoTitle, "vimeo api POST body.name");
      const sm = at(result, "synthetic_media");
      pushFailure(failures, sm !== null && typeof sm === "object", "vimeo api synthetic_media missing");
      eq(failures, at(sm, "declared"), true, "vimeo api synthetic_media.declared");
      eq(failures, at(sm, "platform"), "vimeo", "vimeo api synthetic_media.platform");
      eq(failures, at(sm, "surface"), "web", "vimeo api synthetic_media.surface");
      eq(failures, at(sm, "field"), "Includes AI-generated content that appears real", "vimeo api synthetic_media.field");
      eq(failures, at(sm, "value"), true, "vimeo api synthetic_media.value");
      eq(failures, at(sm, "acknowledged"), false, "vimeo api synthetic_media.acknowledged");
      eq(failures, at(sm, "evidence"), "operator_required", "vimeo api synthetic_media.evidence");
      const message = at(result, "message");
      pushFailure(failures, typeof message === "string" && message.includes("no request sent"), "vimeo api message lacks 'no request sent'");
      return `api vimeo exit=${record.exit_code} code=${String(at(result, "code"))} token_env=${String(at(result, "token_env"))} present=${String(at(result, "token_env_present"))} methods=${methods.join(",")} urls=${urls.length} upload=${JSON.stringify(at(postBody, "upload"))} privacy.view=${String(at(postBody, "privacy", "view"))} synthetic=web acknowledged=${String(at(sm, "acknowledged"))}`;
    },
  );

  const youtubeVideo = join(packageDir, "deliverables/youtube/video/showcase-youtube.mp4");
  const youtubeMetaPath = join(packageDir, "deliverables/youtube/metadata/youtube.metadata.json");
  const youtubeMeta = readJsonFile(youtubeMetaPath);
  const youtubeTitleRaw = at(youtubeMeta, "title");
  const youtubeTitle = typeof youtubeTitleRaw === "string" ? youtubeTitleRaw : "";
  await runUploadCheck(
    "api-youtube",
    "youtube",
    "api",
    [
      "upload",
      "api",
      "--platform",
      "youtube",
      "--file",
      youtubeVideo,
      "--title",
      youtubeTitle,
      "--metadata-file",
      youtubeMetaPath,
      "--json",
    ],
    3,
    60_000,
    (result, record, failures) => {
      eq(failures, at(result, "success"), false, "youtube api success");
      eq(failures, at(result, "code"), "unavailable", "youtube api code");
      eq(failures, at(result, "evidence"), "unavailable", "youtube api evidence");
      eq(failures, at(result, "token_env"), "YOUTUBE_ACCESS_TOKEN", "youtube api token_env");
      eq(failures, at(result, "token_env_present"), false, "youtube api token_env_present");
      const message = at(result, "message");
      pushFailure(
        failures,
        typeof message === "string" && message.includes("is not set; nothing was sent"),
        `youtube api message lacks 'is not set; nothing was sent': ${preview(message)}`,
      );
      const sm = at(result, "synthetic_media");
      pushFailure(failures, sm !== null && typeof sm === "object", "youtube api synthetic_media missing");
      eq(failures, at(sm, "declared"), true, "youtube api synthetic_media.declared");
      eq(failures, at(sm, "acknowledged"), false, "youtube api synthetic_media.acknowledged");
      return `api youtube exit=${record.exit_code} code=${String(at(result, "code"))} evidence=${String(at(result, "evidence"))} token_env=${String(at(result, "token_env"))} present=${String(at(result, "token_env_present"))} synthetic.declared=${String(at(sm, "declared"))} acknowledged=${String(at(sm, "acknowledged"))}`;
    },
  );

  const pornhubVideo = join(packageDir, "deliverables/pornhub/video/showcase-pornhub.mp4");
  await runUploadCheck(
    "webbridge-pornhub-no-entry-url",
    "pornhub",
    "webbridge",
    [
      "upload",
      "webbridge",
      "attach",
      "--platform",
      "pornhub",
      "--file",
      pornhubVideo,
      "--daemon-url",
      DAEMON_URL,
      "--json",
    ],
    3,
    60_000,
    (result, record, failures) => {
      eq(failures, at(result, "success"), false, "pornhub webbridge success");
      eq(failures, at(result, "code"), "operator_required", "pornhub webbridge code");
      const message = at(result, "message");
      pushFailure(
        failures,
        typeof message === "string" && message.includes("no verified upload URL for pornhub"),
        `pornhub webbridge message lacks 'no verified upload URL for pornhub': ${preview(message)}`,
      );
      pushFailure(failures, typeof message === "string" && message.includes("--entry-url"), `pornhub webbridge message lacks '--entry-url': ${preview(message)}`);
      eq(failures, at(result, "docs"), "docs/FALLBACKS.md", "pornhub webbridge docs");
      const hasEntryUrl = result !== null && typeof result === "object" && Object.hasOwn(result, "entry_url");
      pushFailure(failures, !hasEntryUrl, `pornhub webbridge must not include entry_url: ${preview(at(result, "entry_url"))}`);
      pushFailure(failures, !record.argv.includes("--entry-url"), "pornhub webbridge argv must not pass --entry-url");
      pushFailure(failures, !record.argv.includes("--metadata-file"), "pornhub webbridge argv must not pass --metadata-file");
      return `webbridge pornhub (no --entry-url) exit=${record.exit_code} code=${String(at(result, "code"))} docs=${String(at(result, "docs"))} entry_url=${hasEntryUrl ? "present" : "absent"}`;
    },
  );

  await runCheck("upload_no_live_guard", async (failures) => {
    const expected: Array<[string, string, number]> = [
      ["webbridge-youtube", "dry_run", 0],
      ["webbridge-vimeo", "dry_run", 0],
      ["webbridge-tiktok", "dry_run", 0],
      ["webbridge-x", "dry_run", 0],
      ["api-vimeo", "dry_run", 0],
      ["api-youtube", "unavailable", 3],
      ["webbridge-pornhub-no-entry-url", "operator_required", 3],
    ];
    eq(failures, Object.keys(uploadRecords).length, 7, "upload record count");
    for (const [name, expectedCode, expectedExit] of expected) {
      const entry = uploadRecords[name];
      pushFailure(failures, entry !== undefined, `missing upload record ${name}`);
      if (entry === undefined) continue;
      const { record, file } = entry;
      const saved = existsSync(file) ? readJsonFile(file) : null;
      pushFailure(failures, saved !== null, `${name}: saved upload record missing`);
      if (saved !== null) eq(failures, saved, record, `${name}: saved upload record matches in-memory`);
      eq(failures, record.kind, "media-upload-dryrun", `${name}: kind`);
      eq(failures, record.schema_version, 1, `${name}: schema_version`);
      eq(failures, record.executed, false, `${name}: executed`);
      eq(failures, record.exit_code, expectedExit, `${name}: exit_code`);
      eq(failures, at(record.result, "code"), expectedCode, `${name}: result.code`);
      for (const arg of record.argv) {
        const forbidden =
          arg === "--execute" || arg === "--yes" || arg.startsWith("--execute=") || arg.startsWith("--yes=");
        pushFailure(failures, !forbidden, `${name}: argv contains forbidden live flag ${arg}`);
      }
      const liveFields = findLiveFields(record.result);
      pushFailure(failures, liveFields.length === 0, `${name}: result contains live fields: ${liveFields.join(",")}`);
      if (record.surface === "webbridge") {
        const daemonIndex = record.argv.indexOf("--daemon-url");
        pushFailure(failures, daemonIndex >= 0 && record.argv[daemonIndex + 1] === DAEMON_URL, `${name}: webbridge argv lacks --daemon-url ${DAEMON_URL}`);
      }
    }
    for (const flag of ["--execute", "--yes"]) {
      let rejected = false;
      try {
        guardNoLiveFlags(["python3", "-m", "trndsttr_media", "upload", flag], "guard-test");
      } catch {
        rejected = true;
      }
      pushFailure(failures, rejected, `live flag guard did not reject ${flag}`);
    }
    results.live_safety = {
      live_flags_rejected: ["--execute", "--yes"],
      live_flags_passed: false,
      executed_live: 0,
      upload_records: Object.keys(uploadRecords).length,
      stripped_token_env_names: childEnv.strippedKeys,
      webbridge_daemon_url: DAEMON_URL,
    };
    return `7 upload records saved; all executed=false; no --execute/--yes in any argv (guard rejects both); no live result fields; webbridge daemon-url=${DAEMON_URL}; stripped env names=[${childEnv.strippedKeys.join(",")}]`;
  });

  await runCheck("package_upload_report", async (failures) => {
    const report = readJsonFile(join(packageDir, "reports/uploads-dry-run.json"));
    eq(failures, at(report, "executed_live"), 0, "package uploads executed_live");
    const entries = arrayAt(report, "entries");
    eq(failures, entries.length, 15, "package uploads entries length");
    pushFailure(failures, entries.every((entry) => at(entry, "executed") === false), "package uploads has entry.executed !== false");
    pushFailure(
      failures,
      entries.every((entry) => at(entry, "kind") === "media-upload-dryrun" && at(entry, "schema_version") === 1),
      "package uploads entry kind/schema_version mismatch",
    );
    const mapping: Record<string, number> = {};
    for (const entry of entries) {
      const key = `${String(at(entry, "surface"))}:${String(at(entry, "result", "code"))}`;
      mapping[key] = (mapping[key] ?? 0) + 1;
    }
    eq(
      failures,
      mapping,
      { "webbridge:dry_run": 5, "agent-browser:dry_run": 5, "api:dry_run": 1, "api:unavailable": 4 },
      "package uploads surface:code mapping",
    );
    const phWb = entries.find((entry) => at(entry, "platform") === "pornhub" && at(entry, "surface") === "webbridge");
    pushFailure(failures, phWb !== undefined, "package uploads missing pornhub webbridge entry");
    eq(failures, at(phWb, "exit_code"), 0, "package pornhub webbridge exit_code");
    eq(failures, at(phWb, "result", "code"), "dry_run", "package pornhub webbridge code");
    eq(failures, at(phWb, "result", "entry_url"), "https://www.pornhub.com/upload", "package pornhub webbridge entry_url");
    const operatorRequiredCount = entries.filter((entry) => at(entry, "result", "code") === "operator_required").length;
    const apiDryRun = entries.filter((entry) => at(entry, "surface") === "api" && at(entry, "result", "code") === "dry_run");
    eq(failures, apiDryRun.length, 1, "package api dry_run entry count");
    eq(failures, at(apiDryRun[0], "platform"), "vimeo", "package api dry_run platform");
    const missionGate = uploadRecords["webbridge-pornhub-no-entry-url"]?.record;
    results.package_upload_report = {
      path: "reports/uploads-dry-run.json",
      executed_live: at(report, "executed_live"),
      entries: entries.length,
      all_executed_false: entries.every((entry) => at(entry, "executed") === false),
      mapping,
      api_vimeo_dry_run: apiDryRun.length,
      pornhub_webbridge:
        phWb !== undefined
          ? {
              exit_code: at(phWb, "exit_code"),
              code: at(phWb, "result", "code"),
              entry_url: at(phWb, "result", "entry_url"),
            }
          : null,
      package_operator_required_entries: operatorRequiredCount,
      mission_pornhub_no_entry_url:
        missionGate !== undefined
          ? { exit_code: missionGate.exit_code, code: at(missionGate.result, "code") }
          : null,
    };
    return `15 entries, executed_live=0, all executed=false; mapping webbridge:dry_run=5, agent-browser:dry_run=5, api:dry_run=1, api:unavailable=4; package pornhub webbridge used explicit --entry-url https://www.pornhub.com/upload (dry_run exit 0); package has ${operatorRequiredCount} operator_required entries; mission-required no-entry-url check is operator_required exit 3 (supplemented by this script)`;
  });

  const ok = checks.length > 0 && checks.every((check) => check.ok);
  const environment = {
    bun: Bun.version,
    os: `${process.platform}-${process.arch}`,
    python3: await python3Version(repoRoot),
    ytchan_dir: ytchanDir,
    ytchan_src: ytchanSrc,
    package_dir: packageDir,
    out_dir: outDir,
    repo_root: repoRoot,
    main_root: mainRoot,
    stripped_token_env_names: childEnv.strippedKeys,
    webbridge_daemon_url: DAEMON_URL,
    live_upload_flags_rejected: ["--execute", "--yes"],
  };
  const limits = [
    "0 live uploads: every upload command ran without --execute/--yes (guard rejects both flags before spawn) and every saved record has executed=false.",
    "No network or daemon contact: webbridge dry-runs pass --daemon-url http://127.0.0.1:9 (unreachable) and return before any connection.",
    "All *_ACCESS_TOKEN variables are stripped from child environments; API dry-runs report token_env_present=false or unavailable.",
    "No paid generation calls: compose (local headless Chromium), metadata/verify (ffprobe) and upload planning are local operations.",
    "Uploads are dry-run plans/handoffs only; nothing was published, clicked, or confirmed on any platform.",
  ];
  const summary = {
    schema: SCHEMA,
    ok,
    package: packageDir,
    generated_at: new Date().toISOString(),
    environment,
    checks,
    results,
    limits,
  };
  writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    const lines = [
      "ytchan publish verification",
      `package: ${packageDir}`,
      `out: ${outDir}`,
      `environment: bun ${Bun.version}, ${environment.python3}, ytchan ${ytchanDir}`,
    ];
    for (const check of checks) {
      const detail = check.detail.length > 240 ? `${check.detail.slice(0, 237)}...` : check.detail;
      lines.push(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${detail}`);
    }
    const passed = checks.filter((check) => check.ok).length;
    lines.push(`checks: ${passed}/${checks.length} passed, ${checks.length - passed} failed`);
    lines.push(ok ? "ok" : "FAILED");
    console.log(lines.join("\n"));
  }
  return ok ? 0 : 1;
}

if (import.meta.main) {
  try {
    process.exitCode = await runCli(process.argv.slice(2));
  } catch (error) {
    console.error(
      `verify-ytchan-publish: unexpected error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  }
}
