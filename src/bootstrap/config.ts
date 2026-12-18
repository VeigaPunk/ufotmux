/**
 * Pure config assembly for bettermux.
 *
 * The caller supplies capability-gated option lines and theme lines; this
 * module only adds a header, the binding plan, and skip/conflict bookkeeping.
 * It never invents option names and never performs I/O.
 */
import type { BetterMuxConfig, BetterMuxConfigInput, TmuxCapabilities } from "../contracts.ts";
import { planBindings } from "./bindings.ts";

/** Render a short tmux version label from the capabilities version object. */
function tmuxVersionLabel(capabilities: TmuxCapabilities): string {
  const version = capabilities.tmux.version;
  const raw = typeof version.raw === "string" ? version.raw.trim() : "";
  if (raw !== "") return raw.replace(/^tmux\s+/i, "");
  const parts = [version.major, version.minor];
  if (typeof version.patch === "number" && version.patch !== 0) parts.push(version.patch);
  return parts.join(".");
}

/** Deterministic `facet=on/off` summary in sorted facet-name order. */
function facetSummary(capabilities: TmuxCapabilities): string {
  const facets = capabilities.facets ?? {};
  const names = Object.keys(facets).sort();
  if (names.length === 0) return "no facets";
  return names.map((name) => `${name}=${facets[name]?.supported === true ? "on" : "off"}`).join(", ");
}

/** Cursor capability state derived from the live probes. */
function cursorSummary(capabilities: TmuxCapabilities): string {
  const probes = capabilities.probes;
  const query = probes?.decrqss?.replied === true ? "yes" : "no";
  const style =
    typeof probes?.decrqss?.cursorStyle === "number" ? String(probes.decrqss.cursorStyle) : "none";
  const blinkProbe = probes?.decrqm12?.replied === true ? "yes" : "no";
  const blink = probes?.decrqm12?.blink ?? "none";
  return `query=${query} cursorStyle=${style} blinkQuery=${blinkProbe} blink=${blink}`;
}

/**
 * Assemble a deterministic tmux configuration from supplied option/theme lines
 * and the conflict-aware binding plan.
 *
 * - `conf` is all lines joined with `\n` plus a trailing `\n`.
 * - Missing `optionLines`/`themeLines` (undefined) are recorded as skipped with
 *   reason `"not supplied"`; explicitly empty arrays are treated as supplied.
 * - Caller-supplied emitter `skipped` entries and binding-plan skipped notes
 *   are merged into `skipped` as `{name, reason}`.
 */
export function renderConfig(input: BetterMuxConfigInput): BetterMuxConfig {
  const capabilities = input.capabilities;
  const versionLabel = tmuxVersionLabel(capabilities);
  const plan = planBindings(input.dictionary, {
    entryKey: input.entryKey,
    tableName: input.tableName,
  });

  const lines: string[] = [];
  lines.push(`# bettermux config — generated for tmux ${versionLabel} (${facetSummary(capabilities)})`);
  lines.push(`# cursor: ${cursorSummary(capabilities)}`);

  const optionLines = input.optionLines ?? [];
  if (optionLines.length > 0) {
    lines.push("# options");
    lines.push(...optionLines);
  }

  const themeLines = input.themeLines ?? [];
  if (themeLines.length > 0) {
    lines.push("# theme");
    lines.push(...themeLines);
  }

  lines.push(...plan.lines);

  const skipped: { name: string; reason: string }[] = [];
  if (input.optionLines === undefined) {
    skipped.push({ name: "options", reason: "not supplied" });
  }
  if (input.themeLines === undefined) {
    skipped.push({ name: "theme", reason: "not supplied" });
  }
  for (const entry of input.skipped ?? []) {
    skipped.push({ name: entry.name, reason: entry.reason });
  }
  for (const entry of plan.skipped) {
    skipped.push({ name: entry.key, reason: entry.reason });
  }

  const conf = `${lines.join("\n")}\n`;
  return {
    conf,
    lines,
    conflicts: plan.conflicts.map((conflict) => ({ ...conflict })),
    skipped,
  };
}
