import type { TmuxVersion } from "../contracts";

const TMUX_VERSION_RE = /^tmux\s+(\d+)\.(\d+)(?:\.(\d+))?(?:\D[\s\S]*)?$/;

/**
 * Parse the output of `tmux -V` (e.g. "tmux 3.7", "tmux 3.8-1") into a structured version.
 * Throws a clear error when the text is not a tmux version string.
 */
export function parseTmuxVersion(raw: string): TmuxVersion {
  const trimmed = raw.trim();
  const match = TMUX_VERSION_RE.exec(trimmed);
  if (match === null) {
    throw new Error(
      `Invalid tmux version string: ${JSON.stringify(raw)} (expected "tmux <major>.<minor>")`,
    );
  }
  return {
    raw: trimmed,
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: match[3] === undefined ? 0 : Number.parseInt(match[3], 10),
  };
}

/**
 * Human-readable tmux version label (e.g. "3.7" or "3.8.2") used in emitted
 * config comments and skip reasons. Missing versions yield "unknown"; raw
 * spaces and a leading `tmux ` prefix are stripped before falling back to the
 * numeric fields.
 */
export function tmuxVersionLabel(version: TmuxVersion | undefined): string {
  if (version === undefined) return "unknown";
  const raw = typeof version.raw === "string" ? version.raw.trim() : "";
  if (raw !== "") return raw.replace(/^tmux\s+/i, "");
  const parts = [version.major, version.minor];
  if (version.patch !== 0) parts.push(version.patch);
  return parts.join(".");
}

/**
 * Compare two tmux versions like a sort comparator (<0, 0, >0).
 * Accepts parsed versions or raw version strings.
 */
export function compareVersions(a: TmuxVersion | string, b: TmuxVersion | string): number {
  const left = typeof a === "string" ? parseTmuxVersion(a) : a;
  const right = typeof b === "string" ? parseTmuxVersion(b) : b;
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}
