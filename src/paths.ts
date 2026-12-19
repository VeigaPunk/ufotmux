/**
 * Sibling-checkout discovery and module loading, shared by all slices.
 *
 * Owned by the parent (integration layer) — do not edit from a slice.
 *
 * Resolution order for a sibling repository `<name>`:
 *   1. explicit env override (see ENV_BY_SIBLING)
 *   2. `<this repo>/../<name>` (an explicitly co-located checkout)
 *
 * There is deliberately no machine-specific fallback. Public-safe slices import
 * their vendored dependencies directly; extended slices fail only when invoked.
 */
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

/** Absolute path to an explicitly configured or co-located sibling checkout. */
export function siblingDir(name: string, opts: { env?: string; start?: string } = {}): string {
  const envName = opts.env ?? ENV_BY_SIBLING[name];
  const fromEnv = envName !== undefined ? process.env[envName] : undefined;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return resolve(fromEnv);

  const start = opts.start ?? REPO_ROOT;
  return resolve(join(start, "..", name));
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
  const modulePath = join(siblingDir(sibling), relPath);
  if (!existsSync(modulePath)) {
    const envName = ENV_BY_SIBLING[sibling] ?? `RB_${sibling.toUpperCase().replaceAll("-", "_")}_DIR`;
    throw new Error(
      `optional ${sibling} integration is unavailable: set ${envName} to a checkout containing ${relPath} (looked for ${modulePath})`,
    );
  }
  return loadModule<T>(modulePath);
}

/** Path to a committed fixture file under src/fixtures. */
export function fixturePath(...parts: string[]): string {
  return join(FIXTURES_DIR, ...parts);
}
