#!/usr/bin/env bun
/**
 * Verify a ytchan / trndsttr-media showcase edit package.
 *
 *   bun scripts/verify-ytchan-edit.ts [--root <dir>] [--json]
 *
 * Default root: <repo>/out/showcase/ytchan-edit.
 *
 * Poster-frame match method: extract one frame at decisions.poster_at from the
 * output mp4 with
 *   ffmpeg -ss <at> -i <mp4> -map 0:v:0 -frames:v 1 -update 1 -f image2 -c:v png <tmp>
 * then decode both the extracted frame and deliverables/poster.png to 64x36 rgb24
 * via `ffmpeg -vf scale=64:36:flags=area -pix_fmt rgb24 -f rawvideo -` and require
 * the mean absolute per-channel difference to be < 12.
 *
 * Exit codes: 0 = all checks pass, 1 = verification failed, 2 = usage/path error.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, rmdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";

const USAGE = "Usage: bun scripts/verify-ytchan-edit.ts [--root <dir>] [--json]";
const SOURCE_MP4 = "source/demo-source.mp4";
const OUTPUT_MP4 = "deliverables/ytchan-showcase-edit.mp4";
const OUTPUT_MANIFEST = "deliverables/ytchan-showcase-edit.mp4.manifest.json";
const POSTER_PNG = "deliverables/poster.png";
const DURATION_TOLERANCE_SECONDS = 0.06;
const POSTER_MAE_LIMIT = 12;
const SCALED_WIDTH = 64;
const SCALED_HEIGHT = 36;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const REQUIRED_FILES = [
  "assets/script.txt",
  "assets/timeline.json",
  "assets/style.json",
  "assets/sfx.json",
  SOURCE_MP4,
  OUTPUT_MP4,
  OUTPUT_MANIFEST,
  POSTER_PNG,
  "reports/verify.json",
  "reports/probe.json",
  "reports/loudness.json",
  "manifest.json",
  "SHA256SUMS",
] as const;

/** Parsed CLI options. */
export interface CliOptions {
  root?: string;
  json: boolean;
}

/** Result of strict argument parsing. */
export type ParsedCli = { ok: true; options: CliOptions } | { ok: false; error: string };

/** One verification check. */
export interface VerifyCheck {
  name: string;
  ok: boolean;
  detail: string;
}

/** Aggregate verification result. */
export interface YtchanEditVerifyResult {
  root: string;
  ok: boolean;
  summary: { ok: boolean; passed: number; failed: number };
  checks: VerifyCheck[];
}

/** Strictly parse CLI arguments; rejects unknown flags, duplicates, and bad values. */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  let root: string | undefined;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--json") {
      if (json) return { ok: false, error: "duplicate option: --json" };
      json = true;
      continue;
    }
    if (arg === "--root") {
      if (root !== undefined) return { ok: false, error: "duplicate option: --root" };
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { ok: false, error: "missing value for --root" };
      }
      root = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `unknown option: ${arg}` };
    return { ok: false, error: `unexpected argument: ${arg}` };
  }

  const options: CliOptions = { json };
  if (root !== undefined) options.root = root;
  return { ok: true, options };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

class VerifyFailure extends Error {}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncate(text: string, max = 240): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseRate(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const match = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(value.trim());
  if (match !== null) {
    const num = Number(match[1]);
    const den = Number(match[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) return num / den;
    return null;
  }
  return toFiniteNumber(value);
}

function formatSeconds(value: number | null): string {
  return value === null ? "invalid" : value.toFixed(3);
}

function resolveInside(root: string, relPath: string): string | null {
  if (relPath.trim() === "" || isAbsolute(relPath)) return null;
  const resolved = resolve(root, relPath);
  const rel = relative(root, resolved);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return resolved;
}

interface FileStat {
  exists: boolean;
  isFile: boolean;
  size: number;
}

async function statFile(path: string): Promise<FileStat> {
  try {
    const info = await stat(path);
    return { exists: true, isFile: info.isFile(), size: info.size };
  } catch {
    return { exists: false, isFile: false, size: 0 };
  }
}

async function readTextFile(path: string, label: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new VerifyFailure(`${label} missing or unreadable (${path}): ${errorMessage(error)}`);
  }
}

async function readJsonFile(path: string, label: string): Promise<unknown> {
  const text = await readTextFile(path, label);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new VerifyFailure(`${label} invalid JSON (${text.length} chars): ${errorMessage(error)}`);
  }
}

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function sha256File(path: string): Promise<string> {
  return sha256Bytes(await readFile(path));
}

async function readTimelineDuration(root: string): Promise<number> {
  const data = await readJsonFile(join(root, "assets/timeline.json"), "assets/timeline.json");
  if (!isRecord(data) || !isRecord(data.trim)) {
    throw new VerifyFailure("assets/timeline.json missing trim object");
  }
  const duration = toFiniteNumber(data.trim.duration_seconds);
  if (duration === null || !(duration > 0)) {
    throw new VerifyFailure(
      `assets/timeline.json trim.duration_seconds=${JSON.stringify(data.trim.duration_seconds)} (require > 0)`,
    );
  }
  return duration;
}

interface TextRunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
}

function runText(command: string, args: readonly string[]): TextRunResult {
  const result = spawnSync(command, [...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const stdout =
    typeof result.stdout === "string"
      ? result.stdout
      : result.stdout
        ? result.stdout.toString("utf8")
        : "";
  const stderr =
    typeof result.stderr === "string"
      ? result.stderr
      : result.stderr
        ? result.stderr.toString("utf8")
        : "";
  return {
    status: result.status,
    stdout,
    stderr,
    error: result.error ? errorMessage(result.error) : null,
  };
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value);
  return Buffer.alloc(0);
}

interface BufferRunResult {
  status: number | null;
  stdout: Buffer;
  stderr: string;
  error: string | null;
}

function runBuffer(command: string, args: readonly string[]): BufferRunResult {
  const result = spawnSync(command, [...args], { maxBuffer: 32 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: toBuffer(result.stdout),
    stderr: toBuffer(result.stderr).toString("utf8"),
    error: result.error ? errorMessage(result.error) : null,
  };
}

interface MediaProbe {
  streams: JsonObject[];
  format: JsonObject;
  duration: number | null;
}

async function probeMedia(path: string, label: string): Promise<MediaProbe> {
  const result = runText("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_streams",
    "-show_format",
    path,
  ]);
  if (result.error !== null) throw new VerifyFailure(`${label} ffprobe failed to start: ${result.error}`);
  if (result.status !== 0) {
    throw new VerifyFailure(
      `${label} ffprobe exit=${result.status} stderr=${JSON.stringify(truncate(result.stderr))}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    throw new VerifyFailure(`${label} ffprobe invalid JSON (${result.stdout.length} bytes): ${errorMessage(error)}`);
  }
  if (!isRecord(parsed)) throw new VerifyFailure(`${label} ffprobe JSON is not an object`);
  const streams = Array.isArray(parsed.streams) ? parsed.streams.filter(isRecord) : [];
  const format = isRecord(parsed.format) ? parsed.format : {};
  return { streams, format, duration: toFiniteNumber(format.duration) };
}

// ---------------------------------------------------------------------------
// WAV header parsing (RIFF/WAVE, PCM 16-bit or IEEE float, 48 kHz)
// ---------------------------------------------------------------------------

interface WavInfo {
  format: string;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
  durationSeconds: number;
}

function parseWav(bytes: Buffer): WavInfo {
  if (bytes.length < 12) throw new Error(`size=${bytes.length} < 12`);
  if (bytes.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error(`RIFF magic=${JSON.stringify(bytes.toString("ascii", 0, 4))}`);
  }
  const riffSize = bytes.readUInt32LE(4);
  if (riffSize + 8 !== bytes.length) {
    throw new Error(`RIFF size=${riffSize} (file=${bytes.length}, expected riff_size+8=${riffSize + 8})`);
  }
  if (bytes.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`WAVE id=${JSON.stringify(bytes.toString("ascii", 8, 12))}`);
  }

  let offset = 12;
  let fmt: {
    audioFormat: number;
    channels: number;
    sampleRate: number;
    byteRate: number;
    blockAlign: number;
    bitsPerSample: number;
  } | null = null;
  let sawData = false;
  let dataBytes = 0;

  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error(`truncated chunk header at offset=${offset}`);
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.length) {
      throw new Error(`chunk ${JSON.stringify(chunkId)} size=${chunkSize} overruns file=${bytes.length}`);
    }
    if (chunkId === "fmt ") {
      if (chunkSize < 16) throw new Error(`fmt chunk size=${chunkSize} < 16`);
      fmt = {
        audioFormat: bytes.readUInt16LE(dataStart),
        channels: bytes.readUInt16LE(dataStart + 2),
        sampleRate: bytes.readUInt32LE(dataStart + 4),
        byteRate: bytes.readUInt32LE(dataStart + 8),
        blockAlign: bytes.readUInt16LE(dataStart + 12),
        bitsPerSample: bytes.readUInt16LE(dataStart + 14),
      };
    } else if (chunkId === "data") {
      sawData = true;
      dataBytes = chunkSize;
    }
    offset = dataEnd;
    if ((chunkSize & 1) === 1 && offset < bytes.length) offset += 1;
  }
  if (offset !== bytes.length) throw new Error(`chunk walk ended at ${offset} of ${bytes.length}`);
  if (fmt === null) throw new Error("missing fmt chunk");
  if (!sawData) throw new Error("missing data chunk");
  if (fmt.channels < 1) throw new Error(`channels=${fmt.channels}`);
  if (fmt.sampleRate !== 48000) throw new Error(`sampleRate=${fmt.sampleRate} (require 48000)`);

  let formatLabel: string;
  if (fmt.audioFormat === 1) {
    if (fmt.bitsPerSample !== 16) {
      throw new Error(`PCM bitsPerSample=${fmt.bitsPerSample} (require 16)`);
    }
    formatLabel = "pcm_s16le";
  } else if (fmt.audioFormat === 3) {
    if (fmt.bitsPerSample !== 32 && fmt.bitsPerSample !== 64) {
      throw new Error(`float bitsPerSample=${fmt.bitsPerSample} (require 32 or 64)`);
    }
    formatLabel = `float${fmt.bitsPerSample}le`;
  } else {
    throw new Error(`audioFormat=${fmt.audioFormat} (require PCM 1 or IEEE float 3)`);
  }

  const expectedBlockAlign = fmt.channels * (fmt.bitsPerSample / 8);
  if (fmt.blockAlign !== expectedBlockAlign) {
    throw new Error(`blockAlign=${fmt.blockAlign} expected=${expectedBlockAlign}`);
  }
  const expectedByteRate = fmt.sampleRate * fmt.blockAlign;
  if (fmt.byteRate !== expectedByteRate) {
    throw new Error(`byteRate=${fmt.byteRate} expected=${expectedByteRate}`);
  }
  if (dataBytes === 0) throw new Error("data chunk empty");
  if (dataBytes % fmt.blockAlign !== 0) {
    throw new Error(`data size=${dataBytes} not multiple of blockAlign=${fmt.blockAlign}`);
  }
  const frames = dataBytes / fmt.blockAlign;
  return {
    format: formatLabel,
    channels: fmt.channels,
    sampleRate: fmt.sampleRate,
    bitsPerSample: fmt.bitsPerSample,
    dataBytes,
    durationSeconds: frames / fmt.sampleRate,
  };
}

// ---------------------------------------------------------------------------
// checks
// ---------------------------------------------------------------------------

async function captureCheck(name: string, fn: () => Promise<string> | string): Promise<VerifyCheck> {
  try {
    return { name, ok: true, detail: await fn() };
  } catch (error) {
    if (error instanceof VerifyFailure) return { name, ok: false, detail: error.message };
    return { name, ok: false, detail: `error: ${errorMessage(error)}` };
  }
}

async function checkFiles(root: string): Promise<string> {
  const missing: string[] = [];
  let present = 0;
  let sourceBytes = 0;
  let outputBytes = 0;
  for (const rel of REQUIRED_FILES) {
    const info = await statFile(join(root, rel));
    if (info.exists && info.isFile) {
      present += 1;
      if (rel === SOURCE_MP4) sourceBytes = info.size;
      if (rel === OUTPUT_MP4) outputBytes = info.size;
    } else {
      missing.push(`${rel}(${info.exists ? "not a file" : "missing"})`);
    }
  }
  const scriptPath = join(root, "assets/script.txt");
  const scriptInfo = await statFile(scriptPath);
  let scriptDetail = "script.txt=missing";
  let scriptEmpty = false;
  if (scriptInfo.exists && scriptInfo.isFile) {
    const text = await readFile(scriptPath, "utf8");
    const trimmed = text.trim();
    const lines = trimmed === "" ? 0 : trimmed.split(/\r?\n/).filter((line) => line.trim() !== "").length;
    scriptEmpty = trimmed.length === 0;
    scriptDetail = `script.txt=${scriptInfo.size}B/${lines} lines${scriptEmpty ? " (empty)" : ""}`;
  }
  const issues: string[] = [];
  if (missing.length > 0) issues.push(`missing=[${missing.join(", ")}]`);
  if (scriptEmpty) issues.push("assets/script.txt is empty");
  const measured = `present=${present}/${REQUIRED_FILES.length} ${scriptDetail} source_bytes=${sourceBytes} output_bytes=${outputBytes}`;
  if (issues.length > 0) throw new VerifyFailure(`${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkTimeline(root: string): Promise<string> {
  const data = await readJsonFile(join(root, "assets/timeline.json"), "assets/timeline.json");
  if (!isRecord(data)) throw new VerifyFailure("assets/timeline.json is not a JSON object");
  const issues: string[] = [];
  if (data.kind !== "media-timeline") issues.push(`kind=${JSON.stringify(data.kind)} (require media-timeline)`);
  if (data.schema_version !== 1) issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);

  const trim = isRecord(data.trim) ? data.trim : null;
  const duration = trim === null ? null : toFiniteNumber(trim.duration_seconds);
  if (trim === null) issues.push("trim missing");
  else if (duration === null || !(duration > 0)) {
    issues.push(`trim.duration_seconds=${JSON.stringify(trim.duration_seconds)} (require > 0)`);
  }

  const cues = Array.isArray(data.cues) ? data.cues : null;
  if (cues === null || cues.length === 0) issues.push(`cues=${cues === null ? "missing" : "empty"}`);
  const markers = Array.isArray(data.markers) ? data.markers : null;
  if (markers === null) issues.push("markers missing");
  const chapters = Array.isArray(data.chapters) ? data.chapters : null;
  if (chapters === null) issues.push("chapters missing");

  const checks = Array.isArray(data.checks) ? data.checks : null;
  let checksOk = 0;
  if (checks === null || checks.length === 0) {
    issues.push(`checks=${checks === null ? "missing" : "empty"}`);
  } else {
    for (const check of checks) if (isRecord(check) && check.ok === true) checksOk += 1;
    if (checksOk !== checks.length) issues.push(`checks.ok=${checksOk}/${checks.length}`);
  }

  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} cues=${cues ? cues.length : "missing"} markers=${markers ? markers.length : "missing"} chapters=${chapters ? chapters.length : "missing"} duration=${formatSeconds(duration)}s checks=${checks ? `${checksOk}/${checks.length} ok` : "missing"}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkStyle(root: string): Promise<string> {
  const assetsDir = join(root, "assets");
  const data = await readJsonFile(join(assetsDir, "style.json"), "assets/style.json");
  if (!isRecord(data)) throw new VerifyFailure("assets/style.json is not a JSON object");
  const issues: string[] = [];
  if (data.kind !== "media-style") issues.push(`kind=${JSON.stringify(data.kind)} (require media-style)`);
  if (data.schema_version !== 1) issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);

  let fontDetail = "font=missing";
  if (typeof data.font !== "string" || data.font.trim() === "") {
    issues.push(`font=${JSON.stringify(data.font)} (require non-empty path)`);
  } else {
    const fontPath = isAbsolute(data.font) ? resolve(data.font) : resolve(assetsDir, data.font);
    const fontInfo = await statFile(fontPath);
    if (fontInfo.exists && fontInfo.isFile) fontDetail = `font=ok(${fontInfo.size}B)`;
    else {
      fontDetail = `font=missing(${data.font})`;
      issues.push(`font not found: ${data.font}`);
    }
  }

  const captions = isRecord(data.captions) ? data.captions : null;
  const captionCount = captions === null ? 0 : Object.keys(captions).length;
  if (captions === null || captionCount === 0) {
    issues.push(`captions=${captions === null ? "missing" : "empty"}`);
  }
  let flashCount = 0;
  let flashSample = "none";
  for (const [key, entry] of Object.entries(captions ?? {})) {
    if (!isRecord(entry) || !isRecord(entry.flash)) continue;
    const flash = entry.flash;
    const color = typeof flash.color === "string" && flash.color.trim() !== "";
    const alpha = toFiniteNumber(flash.alpha);
    const seconds = toFiniteNumber(flash.seconds);
    if (color && alpha !== null && alpha >= 0 && alpha <= 1 && seconds !== null && seconds > 0) {
      flashCount += 1;
      if (flashSample === "none") {
        flashSample = `${key}(color=${String(flash.color)} alpha=${alpha} seconds=${seconds})`;
      }
    }
  }
  if (captionCount > 0 && flashCount === 0) {
    issues.push("no caption with valid flash{color,alpha,seconds}");
  }

  const overlays = Array.isArray(data.overlays) ? data.overlays : null;
  const overlayCount = overlays === null ? 0 : overlays.length;
  let overlayFilesOk = 0;
  if (overlays === null || overlayCount === 0) {
    issues.push(`overlays=${overlays === null ? "missing" : "empty"}`);
  } else {
    for (let index = 0; index < overlays.length; index += 1) {
      const entry = overlays[index];
      if (!isRecord(entry) || typeof entry.file !== "string" || entry.file.trim() === "") {
        issues.push(`overlays[${index}].file invalid`);
        continue;
      }
      const filePath = isAbsolute(entry.file) ? resolve(entry.file) : resolve(assetsDir, entry.file);
      const info = await statFile(filePath);
      if (info.exists && info.isFile) overlayFilesOk += 1;
      else issues.push(`overlays[${index}] file missing: ${entry.file}`);
    }
  }

  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} ${fontDetail} captions=${captionCount} flash_captions=${flashCount}${flashSample === "none" ? "" : `[${flashSample}]`} overlays=${overlayCount} overlay_files_ok=${overlayFilesOk}/${overlayCount}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkSfx(root: string): Promise<string> {
  const assetsDir = join(root, "assets");
  const data = await readJsonFile(join(assetsDir, "sfx.json"), "assets/sfx.json");
  if (!isRecord(data)) throw new VerifyFailure("assets/sfx.json is not a JSON object");
  const issues: string[] = [];
  if (data.kind !== "media-sfx") issues.push(`kind=${JSON.stringify(data.kind)} (require media-sfx)`);
  if (data.schema_version !== 1) issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);

  const tracks = Array.isArray(data.tracks) ? data.tracks : null;
  const trackCount = tracks === null ? 0 : tracks.length;
  if (tracks === null || trackCount < 2) {
    issues.push(`tracks=${tracks === null ? "missing" : trackCount} (require >= 2)`);
  }

  interface WavCacheEntry {
    rel: string;
    info?: WavInfo;
    error?: string;
  }
  const wavCache = new Map<string, WavCacheEntry>();
  let atOk = 0;
  let modulated = 0;

  for (let index = 0; index < (tracks?.length ?? 0); index += 1) {
    const entry = tracks![index];
    if (!isRecord(entry)) {
      issues.push(`tracks[${index}] not an object`);
      continue;
    }
    const at = toFiniteNumber(entry.at);
    if (at === null || at < 0) {
      issues.push(`tracks[${index}].at=${JSON.stringify(entry.at)} (require >= 0)`);
    } else {
      atOk += 1;
    }
    const gainDb = toFiniteNumber(entry.gain_db);
    const hasDuration = entry.duration !== undefined && entry.duration !== null;
    if (entry.duration !== undefined && entry.duration !== null) {
      const duration = toFiniteNumber(entry.duration);
      if (duration === null || !(duration > 0)) {
        issues.push(`tracks[${index}].duration=${JSON.stringify(entry.duration)} (require > 0)`);
      }
    }
    if ((gainDb !== null && gainDb !== 0) || hasDuration) modulated += 1;

    if (typeof entry.file !== "string" || entry.file.trim() === "") {
      issues.push(`tracks[${index}].file invalid`);
      continue;
    }
    const rel = entry.file;
    const filePath = isAbsolute(rel) ? resolve(rel) : resolve(assetsDir, rel);
    let cached = wavCache.get(filePath);
    if (cached === undefined) {
      const info = await statFile(filePath);
      if (!info.exists || !info.isFile) {
        cached = { rel, error: "missing" };
      } else {
        try {
          cached = { rel, info: parseWav(await readFile(filePath)) };
        } catch (error) {
          cached = { rel, error: errorMessage(error) };
        }
      }
      wavCache.set(filePath, cached);
      if (cached.error !== undefined) issues.push(`${rel}: ${cached.error}`);
    }
  }
  if (trackCount >= 2 && modulated === 0) {
    issues.push("no track has gain_db != 0 or duration set");
  }

  const formats = [
    ...new Set(
      [...wavCache.values()]
        .filter((entry) => entry.info !== undefined)
        .map((entry) => `${entry.info!.format}@${entry.info!.sampleRate}Hz/${entry.info!.channels}ch`),
    ),
  ].sort();
  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} tracks=${tracks === null ? "missing" : trackCount} files=${wavCache.size} formats=[${formats.join(", ")}] at_ok=${atOk}/${trackCount} modulated=${modulated}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkSourceProbe(root: string): Promise<string> {
  const path = join(root, SOURCE_MP4);
  const info = await statFile(path);
  if (!info.exists || !info.isFile) throw new VerifyFailure(`${SOURCE_MP4} missing`);
  const issues: string[] = [];
  if (info.size <= 0) issues.push(`bytes=${info.size} (require > 0)`);
  let probe: MediaProbe;
  try {
    probe = await probeMedia(path, SOURCE_MP4);
  } catch (error) {
    if (error instanceof VerifyFailure) throw new VerifyFailure(`bytes=${info.size} ${error.message}`);
    throw error;
  }
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  const width = video ? toFiniteNumber(video.width) : null;
  const height = video ? toFiniteNumber(video.height) : null;
  if (!video) issues.push("no video stream");
  else if (width !== 1920 || height !== 1080) {
    issues.push(`dimensions=${width ?? "?"}x${height ?? "?"} (require 1920x1080)`);
  }
  const measured = `bytes=${info.size} ${width ?? "?"}x${height ?? "?"} codec=${String(video?.codec_name ?? "missing")} pix_fmt=${String(video?.pix_fmt ?? "missing")} dur=${formatSeconds(probe.duration)}s streams=${probe.streams.length}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkOutputProbe(root: string): Promise<string> {
  const path = join(root, OUTPUT_MP4);
  const info = await statFile(path);
  if (!info.exists || !info.isFile) throw new VerifyFailure(`${OUTPUT_MP4} missing`);
  const issues: string[] = [];
  if (info.size <= 0) issues.push(`bytes=${info.size} (require > 0)`);

  let timelineDuration: number | null = null;
  let timelineError = "";
  try {
    timelineDuration = await readTimelineDuration(root);
  } catch (error) {
    timelineError = errorMessage(error);
  }
  if (timelineDuration === null) issues.push(`timeline duration unavailable: ${timelineError}`);

  let probe: MediaProbe;
  try {
    probe = await probeMedia(path, OUTPUT_MP4);
  } catch (error) {
    if (error instanceof VerifyFailure) throw new VerifyFailure(`bytes=${info.size} ${error.message}`);
    throw error;
  }
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  const audio = probe.streams.find((stream) => stream.codec_type === "audio");
  const width = video ? toFiniteNumber(video.width) : null;
  const height = video ? toFiniteNumber(video.height) : null;
  const videoCodec = video?.codec_name;
  const pixFmt = video?.pix_fmt;
  const rRateRaw = video?.r_frame_rate;
  const avgRateRaw = video?.avg_frame_rate;
  const rRate = parseRate(rRateRaw);
  const avgRate = parseRate(avgRateRaw);
  if (!video) issues.push("no video stream");
  else {
    if (width !== 1920 || height !== 1080) {
      issues.push(`resolution=${width ?? "?"}x${height ?? "?"} (require 1920x1080)`);
    }
    if (videoCodec !== "h264") issues.push(`video codec=${String(videoCodec)} (require h264)`);
    if (pixFmt !== "yuv420p") issues.push(`pix_fmt=${String(pixFmt)} (require yuv420p)`);
    if (rRate === null || Math.abs(rRate - 30) > 1e-6) {
      issues.push(`r_frame_rate=${String(rRateRaw)} (require 30/1)`);
    }
    if (avgRate === null || Math.abs(avgRate - 30) > 0.05) {
      issues.push(`avg_frame_rate=${String(avgRateRaw)} (require ~30)`);
    }
  }
  const audioCodec = audio?.codec_name;
  const sampleRate = audio ? toFiniteNumber(audio.sample_rate) : null;
  const channels = audio ? toFiniteNumber(audio.channels) : null;
  if (!audio) issues.push("no audio stream");
  else {
    if (audioCodec !== "aac") issues.push(`audio codec=${String(audioCodec)} (require aac)`);
    if (sampleRate !== 48000) issues.push(`sample_rate=${sampleRate ?? "?"} (require 48000)`);
    if (channels !== 2) issues.push(`channels=${channels ?? "?"} (require 2)`);
  }
  const duration = probe.duration;
  let delta: number | null = null;
  if (duration === null) issues.push("format.duration missing/invalid");
  else if (timelineDuration !== null) {
    delta = Math.abs(duration - timelineDuration);
    if (delta > DURATION_TOLERANCE_SECONDS + 1e-9) {
      issues.push(
        `duration=${duration.toFixed(3)}s vs timeline=${timelineDuration.toFixed(3)}s delta=${delta.toFixed(3)}s (limit ${DURATION_TOLERANCE_SECONDS.toFixed(2)}s)`,
      );
    }
  }
  const measured = `${width ?? "?"}x${height ?? "?"} ${String(videoCodec ?? "missing")} ${String(pixFmt ?? "missing")} ${String(rRateRaw ?? "missing")} (avg ${String(avgRateRaw ?? "missing")}) ${String(audioCodec ?? "missing")} ${sampleRate ?? "?"}/${channels ?? "?"} dur=${formatSeconds(duration)}s timeline=${formatSeconds(timelineDuration)}s delta=${delta === null ? "n/a" : `${delta.toFixed(3)}s`} bytes=${info.size}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkDecode(root: string): Promise<string> {
  const path = join(root, OUTPUT_MP4);
  const result = runText("ffmpeg", ["-v", "error", "-i", path, "-f", "null", "-"]);
  if (result.error !== null) throw new VerifyFailure(`ffmpeg failed to start: ${result.error}`);
  const stderrBytes = Buffer.byteLength(result.stderr, "utf8");
  if (result.status !== 0 || result.stderr.trim() !== "") {
    throw new VerifyFailure(
      `decode failed: exit=${result.status} stderr_bytes=${stderrBytes} stderr=${JSON.stringify(truncate(result.stderr, 200))}`,
    );
  }
  return `ffmpeg -v error decode exit=0 stderr_bytes=${stderrBytes}`;
}

async function checkEditManifest(root: string): Promise<string> {
  const data = await readJsonFile(join(root, OUTPUT_MANIFEST), OUTPUT_MANIFEST);
  if (!isRecord(data)) throw new VerifyFailure(`${OUTPUT_MANIFEST} is not a JSON object`);
  const issues: string[] = [];
  if (data.kind !== "media-edit") issues.push(`kind=${JSON.stringify(data.kind)} (require media-edit)`);
  if (data.schema_version !== 1) {
    issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);
  }
  // Top-level `ok` is not part of the media-edit manifest contract; accepted and ignored if present.
  const checks = Array.isArray(data.checks) ? data.checks : null;
  let checksOk = 0;
  if (checks === null || checks.length === 0) {
    issues.push(`checks=${checks === null ? "missing" : "empty"}`);
  } else {
    for (const check of checks) if (isRecord(check) && check.ok === true) checksOk += 1;
    if (checksOk !== checks.length) issues.push(`checks.ok=${checksOk}/${checks.length}`);
  }

  const decisions = isRecord(data.decisions) ? data.decisions : null;
  if (decisions === null) issues.push("decisions missing");
  const hasTimeline = decisions !== null && isRecord(decisions.timeline);
  const decisionsStyle = decisions !== null && isRecord(decisions.style) ? decisions.style : null;
  const decisionsSfx = decisions !== null && isRecord(decisions.sfx) ? decisions.sfx : null;
  if (!hasTimeline) issues.push("decisions.timeline missing");
  if (decisionsStyle === null) issues.push("decisions.style missing");
  if (decisionsSfx === null) issues.push("decisions.sfx missing");

  const captionsRaw = decisionsStyle?.captions;
  const captionEntries = Array.isArray(captionsRaw)
    ? captionsRaw
    : isRecord(captionsRaw)
      ? Object.values(captionsRaw)
      : null;
  const captionCount = captionEntries?.length ?? 0;
  const flashCount =
    captionEntries === null
      ? 0
      : captionEntries.filter((entry) => isRecord(entry) && entry.flash === true).length;
  if (captionEntries === null || captionCount === 0) {
    issues.push("decisions.style.captions missing/empty");
  } else if (flashCount === 0) {
    issues.push("decisions.style.captions flash==true count=0");
  }

  const overlaysRaw = decisionsStyle?.overlays;
  const overlayCount = Array.isArray(overlaysRaw) ? overlaysRaw.length : 0;
  if (!Array.isArray(overlaysRaw) || overlayCount === 0) {
    issues.push("decisions.style.overlays missing/empty");
  }

  const tracksRaw = decisionsSfx?.tracks;
  const trackCount = Array.isArray(tracksRaw) ? tracksRaw.length : 0;
  if (!Array.isArray(tracksRaw) || trackCount === 0) {
    issues.push("decisions.sfx.tracks missing/empty");
  }

  let timelineDuration: number | null = null;
  let timelineError = "";
  try {
    timelineDuration = await readTimelineDuration(root);
  } catch (error) {
    timelineError = errorMessage(error);
  }
  if (timelineDuration === null) issues.push(`timeline duration unavailable: ${timelineError}`);

  const posterAtRaw = decisions?.poster_at;
  const posterAt = typeof posterAtRaw === "number" && Number.isFinite(posterAtRaw) ? posterAtRaw : null;
  if (posterAt === null) {
    issues.push(`decisions.poster_at=${JSON.stringify(posterAtRaw)} (require finite number)`);
  } else if (posterAt < 0 || (timelineDuration !== null && posterAt > timelineDuration)) {
    issues.push(`decisions.poster_at=${posterAt}s out of range 0..${timelineDuration ?? "?"}s`);
  }

  const poster = isRecord(data.poster) ? data.poster : null;
  let posterShaMatch = false;
  let posterWidth: unknown = "?";
  let posterHeight: unknown = "?";
  if (poster === null) {
    issues.push("manifest.poster missing");
  } else {
    posterWidth = poster.width;
    posterHeight = poster.height;
    if (poster.width !== 1920) {
      issues.push(`manifest.poster.width=${JSON.stringify(poster.width)} (require 1920)`);
    }
    if (poster.height !== 1080) {
      issues.push(`manifest.poster.height=${JSON.stringify(poster.height)} (require 1080)`);
    }
    if (typeof poster.name !== "string" || poster.name.trim() === "") {
      issues.push(`manifest.poster.name=${JSON.stringify(poster.name)}`);
    }
    if (poster.command === undefined || poster.command === null) {
      issues.push("manifest.poster.command missing");
    }
    const posterAtDeclared = typeof poster.at === "number" && Number.isFinite(poster.at) ? poster.at : null;
    if (posterAtDeclared === null) {
      issues.push(`manifest.poster.at=${JSON.stringify(poster.at)} (require finite number)`);
    } else if (posterAt !== null && Math.abs(posterAtDeclared - posterAt) > 1e-9) {
      issues.push(`manifest.poster.at=${posterAtDeclared}s != decisions.poster_at=${posterAt}s`);
    }
    const declaredSha =
      typeof poster.sha256 === "string" && /^[0-9a-fA-F]{64}$/.test(poster.sha256)
        ? poster.sha256.toLowerCase()
        : null;
    if (declaredSha === null) {
      issues.push(`manifest.poster.sha256=${JSON.stringify(poster.sha256)}`);
    }
    let actualSha: string | null = null;
    try {
      actualSha = await sha256File(join(root, POSTER_PNG));
    } catch (error) {
      issues.push(`${POSTER_PNG} unreadable for poster sha: ${errorMessage(error)}`);
    }
    if (declaredSha !== null && actualSha !== null) {
      if (declaredSha === actualSha) posterShaMatch = true;
      else issues.push(`manifest.poster.sha256=${declaredSha} != actual poster.png sha256=${actualSha}`);
    }
  }

  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} checks=${checks ? `${checksOk}/${checks.length} ok` : "missing"} decisions(timeline=${hasTimeline} style=${decisionsStyle !== null} sfx=${decisionsSfx !== null}) captions=${captionCount} flash_captions=${flashCount} overlays=${overlayCount} sfx_tracks=${trackCount} poster_at=${posterAt ?? "invalid"}s poster=${String(posterWidth)}x${String(posterHeight)} poster_sha_match=${posterShaMatch}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkPosterImage(root: string): Promise<string> {
  const path = join(root, POSTER_PNG);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new VerifyFailure(`${POSTER_PNG} unreadable: ${errorMessage(error)}`);
  }
  const issues: string[] = [];
  const signatureOk =
    bytes.length >= 24 && PNG_SIGNATURE.every((value, index) => bytes[index] === value);
  if (!signatureOk) issues.push(`PNG signature invalid (bytes=${bytes.length})`);
  let width: number | null = null;
  let height: number | null = null;
  if (bytes.length >= 24 && bytes.toString("ascii", 12, 16) === "IHDR") {
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
    if (width !== 1920 || height !== 1080) {
      issues.push(`IHDR=${width}x${height} (require 1920x1080)`);
    }
  } else {
    issues.push("IHDR chunk missing");
  }

  let statsDetail = "signalstats=n/a";
  if (signatureOk) {
    const result = runText("ffmpeg", [
      "-hide_banner",
      "-nostdin",
      "-nostats",
      "-v",
      "error",
      "-i",
      path,
      "-vf",
      "signalstats,metadata=print:file=-",
      "-frames:v",
      "1",
      "-f",
      "null",
      "-",
    ]);
    if (result.error !== null || result.status !== 0) {
      issues.push(
        `signalstats failed exit=${result.status}${result.error ? ` error=${result.error}` : ""} stderr=${JSON.stringify(truncate(result.stderr, 160))}`,
      );
    } else {
      const values = new Map<string, number>();
      const pattern = /lavfi\.signalstats\.(YMIN|YAVG|YMAX)=([0-9.eE+-]+)/g;
      for (const match of result.stdout.matchAll(pattern)) {
        const parsed = Number(match[2]);
        if (Number.isFinite(parsed)) values.set(match[1]!, parsed);
      }
      const yMin = values.get("YMIN");
      const yAvg = values.get("YAVG");
      const yMax = values.get("YMAX");
      if (yMin === undefined || yAvg === undefined || yMax === undefined) {
        issues.push(`signalstats missing YMIN/YAVG/YMAX (stdout=${result.stdout.length}B)`);
        statsDetail = "signalstats=missing";
      } else {
        const range = yMax - yMin;
        statsDetail = `YAVG=${yAvg.toFixed(3)} YMIN=${yMin.toFixed(3)} YMAX=${yMax.toFixed(3)} range=${range.toFixed(3)}`;
        if (!(yAvg >= 8 && yAvg <= 250)) {
          issues.push(`YAVG=${yAvg.toFixed(3)} outside 8..250`);
        }
        if (!(range > 20)) issues.push(`YMAX-YMIN=${range.toFixed(3)} (require >20)`);
      }
    }
  }
  const measured = `PNG ${width ?? "?"}x${height ?? "?"} ${statsDetail}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

function decodeScaledRgb(path: string): Buffer {
  const result = runBuffer("ffmpeg", [
    "-hide_banner",
    "-nostdin",
    "-nostats",
    "-v",
    "error",
    "-i",
    path,
    "-frames:v",
    "1",
    "-vf",
    `scale=${SCALED_WIDTH}:${SCALED_HEIGHT}:flags=area`,
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "-",
  ]);
  if (result.error !== null) throw new VerifyFailure(`rgb decode failed (${path}): ${result.error}`);
  if (result.status !== 0) {
    throw new VerifyFailure(
      `rgb decode failed (${path}) exit=${result.status} stderr=${JSON.stringify(truncate(result.stderr, 160))}`,
    );
  }
  const expected = SCALED_WIDTH * SCALED_HEIGHT * 3;
  if (result.stdout.length !== expected) {
    throw new VerifyFailure(`rgb decode (${path}) bytes=${result.stdout.length} expected=${expected}`);
  }
  return result.stdout;
}

async function checkPosterMatch(root: string): Promise<string> {
  const manifest = await readJsonFile(join(root, OUTPUT_MANIFEST), OUTPUT_MANIFEST);
  if (!isRecord(manifest) || !isRecord(manifest.decisions)) {
    throw new VerifyFailure(`${OUTPUT_MANIFEST} missing decisions object`);
  }
  const posterAtRaw = manifest.decisions.poster_at;
  if (typeof posterAtRaw !== "number" || !Number.isFinite(posterAtRaw) || posterAtRaw < 0) {
    throw new VerifyFailure(`invalid decisions.poster_at=${JSON.stringify(posterAtRaw)}`);
  }
  const posterAt = posterAtRaw;
  const mp4Path = join(root, OUTPUT_MP4);
  const posterPath = join(root, POSTER_PNG);
  for (const [rel, path] of [
    [OUTPUT_MP4, mp4Path],
    [POSTER_PNG, posterPath],
  ] as const) {
    const info = await statFile(path);
    if (!info.exists || !info.isFile || info.size === 0) throw new VerifyFailure(`${rel} missing/empty`);
  }

  const tmpEnv =
    process.env.TMPDIR !== undefined && process.env.TMPDIR.trim() !== ""
      ? resolve(process.env.TMPDIR)
      : null;
  const baseTmp = tmpEnv ?? join(root, ".verify-tmp");
  await mkdir(baseTmp, { recursive: true });
  const tmpDir = await mkdtemp(join(baseTmp, "verify-frame-"));
  try {
    const framePath = join(tmpDir, "frame.png");
    const extract = runText("ffmpeg", [
      "-hide_banner",
      "-nostdin",
      "-nostats",
      "-v",
      "error",
      "-y",
      "-ss",
      String(posterAt),
      "-i",
      mp4Path,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-update",
      "1",
      "-f",
      "image2",
      "-c:v",
      "png",
      framePath,
    ]);
    if (extract.error !== null) {
      throw new VerifyFailure(`frame extraction spawn failed at=${posterAt}s: ${extract.error}`);
    }
    if (extract.status !== 0 || extract.stderr.trim() !== "") {
      throw new VerifyFailure(
        `frame extraction failed at=${posterAt}s exit=${extract.status} stderr=${JSON.stringify(truncate(extract.stderr, 200))}`,
      );
    }
    const frameInfo = await statFile(framePath);
    if (!frameInfo.exists || !frameInfo.isFile || frameInfo.size === 0) {
      throw new VerifyFailure(`extracted frame empty/missing at=${posterAt}s`);
    }
    const posterRgb = decodeScaledRgb(posterPath);
    const frameRgb = decodeScaledRgb(framePath);
    let totalDiff = 0;
    for (let index = 0; index < posterRgb.length; index += 1) {
      totalDiff += Math.abs(posterRgb[index]! - frameRgb[index]!);
    }
    const mae = totalDiff / posterRgb.length;
    const detail = `poster_at=${posterAt}s mae=${mae.toFixed(4)} (${SCALED_WIDTH}x${SCALED_HEIGHT} rgb24 mean abs diff, require <${POSTER_MAE_LIMIT})`;
    if (!(mae < POSTER_MAE_LIMIT)) throw new VerifyFailure(`poster frame mismatch: ${detail}`);
    return detail;
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
    if (tmpEnv === null) {
      try {
        await rmdir(baseTmp);
      } catch {
        // keep a pre-existing or non-empty .verify-tmp directory
      }
    }
  }
}

async function checkVerifyReport(root: string): Promise<string> {
  const data = await readJsonFile(join(root, "reports/verify.json"), "reports/verify.json");
  if (!isRecord(data)) throw new VerifyFailure("reports/verify.json is not a JSON object");
  const issues: string[] = [];
  if (data.kind !== "media-verify") issues.push(`kind=${JSON.stringify(data.kind)} (require media-verify)`);
  if (data.schema_version !== 1) {
    issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);
  }
  if (data.platform !== "youtube") issues.push(`platform=${JSON.stringify(data.platform)} (require youtube)`);
  if (data.ok !== true) issues.push(`ok=${JSON.stringify(data.ok)} (require true)`);
  const checks = Array.isArray(data.checks) ? data.checks : null;
  let checksOk = 0;
  if (checks === null || checks.length === 0) {
    issues.push(`checks=${checks === null ? "missing" : "empty"}`);
  } else {
    for (const check of checks) if (isRecord(check) && check.ok === true) checksOk += 1;
    if (checksOk !== checks.length) issues.push(`checks.ok=${checksOk}/${checks.length}`);
  }
  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} platform=${String(data.platform)} ok=${String(data.ok)} checks=${checks ? `${checksOk}/${checks.length} ok` : "missing"}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkProbeReport(root: string): Promise<string> {
  const data = await readJsonFile(join(root, "reports/probe.json"), "reports/probe.json");
  if (!isRecord(data)) throw new VerifyFailure("reports/probe.json is not a JSON object");
  const issues: string[] = [];
  const streams = Array.isArray(data.streams) ? data.streams : null;
  if (streams === null || streams.length === 0) {
    issues.push(`streams=${streams === null ? "missing" : "empty"}`);
  }
  const format = isRecord(data.format) ? data.format : null;
  const duration = format === null ? null : toFiniteNumber(format.duration);
  if (format === null) issues.push("format missing");
  else if (duration === null) issues.push(`format.duration=${JSON.stringify(format.duration)}`);

  let timelineDuration: number | null = null;
  let timelineError = "";
  try {
    timelineDuration = await readTimelineDuration(root);
  } catch (error) {
    timelineError = errorMessage(error);
  }
  if (timelineDuration === null) issues.push(`timeline duration unavailable: ${timelineError}`);
  let delta: number | null = null;
  if (duration !== null && timelineDuration !== null) {
    delta = Math.abs(duration - timelineDuration);
    if (delta > DURATION_TOLERANCE_SECONDS + 1e-9) {
      issues.push(
        `duration=${duration.toFixed(3)}s vs timeline=${timelineDuration.toFixed(3)}s delta=${delta.toFixed(3)}s (limit ${DURATION_TOLERANCE_SECONDS.toFixed(2)}s)`,
      );
    }
  }
  const measured = `streams=${streams ? streams.length : "missing"} duration=${formatSeconds(duration)}s timeline=${formatSeconds(timelineDuration)}s delta=${delta === null ? "n/a" : `${delta.toFixed(3)}s`} limit=${DURATION_TOLERANCE_SECONDS.toFixed(3)}s`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkLoudnessReport(root: string): Promise<string> {
  const data = await readJsonFile(join(root, "reports/loudness.json"), "reports/loudness.json");
  if (!isRecord(data)) throw new VerifyFailure("reports/loudness.json is not a JSON object");
  const issues: string[] = [];
  if (data.kind !== "media-loudness") {
    issues.push(`kind=${JSON.stringify(data.kind)} (require media-loudness)`);
  }
  if (data.schema_version !== 1) {
    issues.push(`schema_version=${JSON.stringify(data.schema_version)} (require 1)`);
  }
  const integrated = toFiniteNumber(data.integrated_lufs);
  if (integrated === null || !(integrated <= 0 && integrated > -70)) {
    issues.push(`integrated_lufs=${JSON.stringify(data.integrated_lufs)} (require <= 0 and > -70)`);
  }
  const truePeak = toFiniteNumber(data.true_peak_dbfs);
  if (truePeak === null) {
    issues.push(`true_peak_dbfs=${JSON.stringify(data.true_peak_dbfs)} (require finite number)`);
  }
  const measured = `kind=${String(data.kind)} schema=${String(data.schema_version)} integrated_lufs=${integrated ?? "invalid"} true_peak_dbfs=${truePeak ?? "invalid"}`;
  if (issues.length > 0) throw new VerifyFailure(`failed: ${issues.join("; ")}; measured: ${measured}`);
  return measured;
}

async function checkPackageManifest(root: string): Promise<string> {
  const data = await readJsonFile(join(root, "manifest.json"), "manifest.json");
  if (!isRecord(data)) throw new VerifyFailure("manifest.json is not a JSON object");
  const issues: string[] = [];
  if (data.schema !== "ufotmux-showcase-ytchan-edit-v1") {
    issues.push(`schema=${JSON.stringify(data.schema)} (require ufotmux-showcase-ytchan-edit-v1)`);
  }
  if (data.ok !== true) issues.push(`ok=${JSON.stringify(data.ok)} (require true)`);
  const artifacts = Array.isArray(data.artifacts) ? data.artifacts : null;
  const artifactCount = artifacts?.length ?? 0;
  if (artifacts === null) issues.push("artifacts missing");
  else if (artifactCount < 10) issues.push(`artifacts=${artifactCount} (require >= 10)`);

  let verified = 0;
  if (artifacts !== null) {
    for (let index = 0; index < artifacts.length; index += 1) {
      const entry = artifacts[index];
      if (!isRecord(entry)) {
        issues.push(`artifacts[${index}] not an object`);
        continue;
      }
      const rel = typeof entry.path === "string" && entry.path.trim() !== "" ? entry.path : null;
      if (rel === null) {
        issues.push(`artifacts[${index}].path=${JSON.stringify(entry.path)}`);
        continue;
      }
      const shaText =
        typeof entry.sha256 === "string" && /^[0-9a-fA-F]{64}$/.test(entry.sha256)
          ? entry.sha256.toLowerCase()
          : null;
      const bytesValue =
        typeof entry.bytes === "number" && Number.isInteger(entry.bytes) && entry.bytes >= 0
          ? entry.bytes
          : null;
      if (shaText === null || bytesValue === null) {
        issues.push(
          `${rel}: malformed entry (sha256=${JSON.stringify(entry.sha256)} bytes=${JSON.stringify(entry.bytes)})`,
        );
        continue;
      }
      const resolved = resolveInside(root, rel);
      if (resolved === null) {
        issues.push(`${rel}: path escapes package root`);
        continue;
      }
      const info = await statFile(resolved);
      if (!info.exists || !info.isFile) {
        issues.push(`${rel}: missing (expected bytes=${bytesValue})`);
        continue;
      }
      let entryOk = true;
      if (info.size !== bytesValue) {
        entryOk = false;
        issues.push(`${rel}: bytes=${info.size} expected=${bytesValue}`);
      }
      let actualSha: string;
      try {
        actualSha = await sha256File(resolved);
      } catch (error) {
        issues.push(`${rel}: unreadable (${errorMessage(error)})`);
        continue;
      }
      if (actualSha !== shaText) {
        entryOk = false;
        issues.push(`${rel}: sha256=${actualSha} expected=${shaText}`);
      }
      if (entryOk) verified += 1;
    }
  }

  const measured = `schema=${String(data.schema)} ok=${String(data.ok)} artifacts=${artifactCount} verified=${verified}/${artifactCount}`;
  if (issues.length > 0) {
    const shown = issues.slice(0, 8).join("; ");
    const extra = issues.length > 8 ? ` (+${issues.length - 8} more)` : "";
    throw new VerifyFailure(`failed: ${shown}${extra}; measured: ${measured}`);
  }
  return measured;
}

async function checkSha256Sums(root: string): Promise<string> {
  const raw = await readTextFile(join(root, "SHA256SUMS"), "SHA256SUMS");
  const lines = raw.split(/\r?\n/);
  const entries: { sha256: string; path: string; line: number }[] = [];
  const issues: string[] = [];
  let comments = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") continue;
    if (line.trimStart().startsWith("#")) {
      comments += 1;
      continue;
    }
    const match = /^([0-9a-fA-F]{64})  (.+)$/.exec(line);
    if (match === null) {
      issues.push(`line ${index + 1}: malformed ${JSON.stringify(truncate(line, 80))}`);
      continue;
    }
    entries.push({ sha256: match[1]!.toLowerCase(), path: match[2]!, line: index + 1 });
  }
  if (entries.length === 0) issues.push("no entries");

  let verified = 0;
  for (const entry of entries) {
    const resolved = resolveInside(root, entry.path);
    if (resolved === null) {
      issues.push(`line ${entry.line} ${entry.path}: path escapes package root`);
      continue;
    }
    const info = await statFile(resolved);
    if (!info.exists || !info.isFile) {
      issues.push(`line ${entry.line} ${entry.path}: missing`);
      continue;
    }
    let actual: string;
    try {
      actual = await sha256File(resolved);
    } catch (error) {
      issues.push(`line ${entry.line} ${entry.path}: unreadable (${errorMessage(error)})`);
      continue;
    }
    if (actual === entry.sha256) verified += 1;
    else issues.push(`line ${entry.line} ${entry.path}: sha256=${actual} expected=${entry.sha256}`);
  }

  const measured = `entries=${entries.length} verified=${verified}/${entries.length} comments=${comments}`;
  if (issues.length > 0) {
    const shown = issues.slice(0, 8).join("; ");
    const extra = issues.length > 8 ? ` (+${issues.length - 8} more)` : "";
    throw new VerifyFailure(`failed: ${shown}${extra}; measured: ${measured}`);
  }
  return measured;
}

// ---------------------------------------------------------------------------
// entrypoint
// ---------------------------------------------------------------------------

/** Verify a package root and return every check result. */
export async function verifyYtchanEdit(root: string): Promise<YtchanEditVerifyResult> {
  const resolvedRoot = resolve(root);
  const checks = await Promise.all([
    captureCheck("files", () => checkFiles(resolvedRoot)),
    captureCheck("timeline", () => checkTimeline(resolvedRoot)),
    captureCheck("style", () => checkStyle(resolvedRoot)),
    captureCheck("sfx", () => checkSfx(resolvedRoot)),
    captureCheck("source-probe", () => checkSourceProbe(resolvedRoot)),
    captureCheck("output-probe", () => checkOutputProbe(resolvedRoot)),
    captureCheck("decode", () => checkDecode(resolvedRoot)),
    captureCheck("edit-manifest", () => checkEditManifest(resolvedRoot)),
    captureCheck("poster-image", () => checkPosterImage(resolvedRoot)),
    captureCheck("poster-match", () => checkPosterMatch(resolvedRoot)),
    captureCheck("verify-report", () => checkVerifyReport(resolvedRoot)),
    captureCheck("probe-report", () => checkProbeReport(resolvedRoot)),
    captureCheck("loudness-report", () => checkLoudnessReport(resolvedRoot)),
    captureCheck("package-manifest", () => checkPackageManifest(resolvedRoot)),
    captureCheck("sha256sums", () => checkSha256Sums(resolvedRoot)),
  ]);
  const passed = checks.filter((check) => check.ok).length;
  const failed = checks.length - passed;
  return {
    root: resolvedRoot,
    ok: failed === 0,
    summary: { ok: failed === 0, passed, failed },
    checks,
  };
}

/** Render a human-readable verification summary. */
export function formatSummary(root: string, result: YtchanEditVerifyResult): string {
  const lines: string[] = [];
  lines.push(`root: ${root}`);
  lines.push(`ok: ${result.ok ? "yes" : "no"}`);
  for (const check of result.checks) {
    lines.push(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}`);
  }
  lines.push(`summary: ${result.summary.passed} passed, ${result.summary.failed} failed`);
  return lines.join("\n");
}

/** Run the CLI and return its exit code. */
export async function runCli(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }

  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    console.error(`verify-ytchan-edit: ${parsed.error}`);
    console.error(USAGE);
    return 2;
  }
  const { options } = parsed;
  const root =
    options.root !== undefined
      ? resolve(options.root)
      : resolve(join(REPO_ROOT, "out/showcase/ytchan-edit"));

  try {
    const info = await stat(root);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch (error) {
    console.error(
      `verify-ytchan-edit: root directory not found: ${root} (${error instanceof Error ? error.message : String(error)})`,
    );
    return 2;
  }

  try {
    const result = await verifyYtchanEdit(root);
    console.log(options.json ? JSON.stringify(result, null, 2) : formatSummary(root, result));
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error(`verify-ytchan-edit: unexpected error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await runCli(process.argv.slice(2));
}
