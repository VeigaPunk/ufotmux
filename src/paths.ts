/**
 * Sibling-checkout discovery and module loading, shared by all slices.
 *
 * Owned by the parent (integration layer) — do not edit from a slice.
 *
 * Resolution order for a sibling repository `<name>`:
 *   1. explicit env override (see ENV_BY_SIBLING)
 *   2. `<this repo>/../<name>` (normal sibling checkout)
 *   3. `<main checkout>/../<name>` (when running from a linked worktree)
 *   4. `/home/vgpnk/Projects/<name>` (this host's Projects directory)
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const ENV_BY_SIBLING: Record<string, string> = {
  rosebutton: "RB_ROSEBUTTON_DIR",
  rosebuttonxxt: "RB_XXT_DIR",
  "rosebutton-agent": "RB_ROSEBUTTON_AGENT_DIR",
  omegag: "RB_OMEGAG_DIR",
  opdomp: "RB_OPDOMP_DIR",
};

function mainCheckoutRoot(start: string): string {
  try {
    const common = execFileSync(
      "git",
      ["-C", start, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (common !== "") return dirname(common);
  } catch {
    // not a git checkout — fall through
  }
  return start;
}

/** Absolute path to a sibling checkout (rosebutton, rosebuttonxxt, rosebutton-agent, omegag, opdomp). */
export function siblingDir(name: string, opts: { env?: string; start?: string } = {}): string {
  const envName = opts.env ?? ENV_BY_SIBLING[name];
  const fromEnv = envName !== undefined ? process.env[envName] : undefined;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return resolve(fromEnv);

  const start = opts.start ?? REPO_ROOT;
  const main = mainCheckoutRoot(start);
  const candidates = [resolve(join(start, "..", name)), resolve(join(main, "..", name))];
  if (!candidates.includes(resolve("/home/vgpnk/Projects", name))) {
    candidates.push(resolve("/home/vgpnk/Projects", name));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

/**
 * Import a module by absolute path (works in Bun and Node for ESM/TS-under-Bun).
 * Dynamic import is required here: the specifier is resolved at runtime from
 * env overrides / sibling checkout layout and cannot be known at author time.
 */
export async function loadModule<T = unknown>(absPath: string): Promise<T> {
  return (await import(pathToFileURL(absPath).href)) as T;
}

/** Import a module from a sibling checkout, e.g. loadSibling("rosebuttonxxt", "src/color/index.js"). */
export async function loadSibling<T = unknown>(sibling: string, relPath: string): Promise<T> {
  return loadModule<T>(join(siblingDir(sibling), relPath));
}

/** Path to a committed fixture file under src/fixtures. */
export function fixturePath(...parts: string[]): string {
  return join(FIXTURES_DIR, ...parts);
}
