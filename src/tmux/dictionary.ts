import type { BindingSummary, DictionarySummary, TmuxProbeRaw } from "../contracts";
import { loadSibling } from "../paths";
import { parseTmuxVersion } from "./version";

interface RoseBinding {
  table: string;
  key: string;
  canonicalKey: string | null;
  command: string;
  repeat: boolean;
  error: string | null;
}

interface RoseDictionary {
  prefixName: string | null;
  prefix2Name: string | null;
  tables: Record<string, Record<string, number>>;
  issues: unknown[];
  version: string;
}

type RoseResolution =
  | { status: "complete"; binding: RoseBinding; table: string }
  | { status: "partial" | "none"; table: string; binding?: never };

interface RoseDictionaryModule {
  parseListKeys(text: string): RoseBinding[];
  parseShowOption(text: string): Record<string, string>;
  buildDictionary(input: {
    prefix: string | null;
    prefix2?: string | null;
    bindings: readonly RoseBinding[];
  }): RoseDictionary;
  resolveSequence(dictionary: RoseDictionary, chords: readonly string[], table?: string): RoseResolution;
}

export interface KeySequenceResolution {
  status: string;
  table: string;
  command: string | null;
  binding?: unknown;
}

async function loadRoseDictionary(): Promise<RoseDictionaryModule> {
  return loadSibling<RoseDictionaryModule>("rosebutton", "src/dict/tmux-dictionary.ts");
}

function cleanPrefixValue(
  value: string | null | undefined,
  label: "prefix" | "prefix2",
): string | null | undefined {
  if (value === null || value === undefined) return undefined;
  let text = value.trim();
  if (text === "") return undefined;
  const labelPattern = new RegExp(`^${label}\\s+`);
  if (labelPattern.test(text)) text = text.replace(labelPattern, "").trim();
  if (text === "" || text === "None" || text === "none" || text === "''") return null;
  return text;
}

async function buildRoseDictionary(
  mod: RoseDictionaryModule,
  raw: TmuxProbeRaw,
): Promise<{ dictionary: RoseDictionary; bindings: RoseBinding[]; prefix: string | null; prefix2: string | null }> {
  const bindings = mod.parseListKeys(raw.listKeys);
  const options = mod.parseShowOption(raw.optionsGlobal);
  const rawPrefix = cleanPrefixValue(raw.prefix, "prefix");
  const rawPrefix2 = cleanPrefixValue(raw.prefix2, "prefix2");
  const prefix = rawPrefix !== undefined ? rawPrefix : (cleanPrefixValue(options.prefix, "prefix") ?? null);
  const prefix2 = rawPrefix2 !== undefined ? rawPrefix2 : (cleanPrefixValue(options.prefix2, "prefix2") ?? null);
  const dictionary = mod.buildDictionary({ prefix, prefix2, bindings });
  return { dictionary, bindings, prefix, prefix2 };
}

/** Parse one raw probe snapshot into the contract `DictionarySummary` using rosebutton's parser. */
export async function parseDictionary(raw: TmuxProbeRaw): Promise<DictionarySummary> {
  const mod = await loadRoseDictionary();
  const { dictionary, bindings: parsed, prefix, prefix2 } = await buildRoseDictionary(mod, raw);
  const bindings: BindingSummary[] = parsed.map((binding) => ({
    table: binding.table,
    key: binding.key,
    canonicalKey: binding.canonicalKey,
    command: binding.command,
    repeat: binding.repeat,
  }));
  const tables: Record<string, number> = {};
  let bindingErrors = 0;
  for (const binding of parsed) {
    if (binding.error !== null) {
      bindingErrors += 1;
      continue;
    }
    tables[binding.table] = (tables[binding.table] ?? 0) + 1;
  }
  return {
    version: raw.version.trim(),
    prefix,
    prefix2,
    bindings,
    tables,
    bindingErrors,
    issueCount: dictionary.issues.length,
    hasMoveTable: Object.prototype.hasOwnProperty.call(dictionary.tables, "move"),
  };
}

/**
 * Fold tmux 3.4 control chords to the base control-key spellings its key table uses.
 *
 * tmux 3.4 clears KEYC_CTRL after converting control chords to C0 codes
 * (`key-string.c:284-302`), so `C-@`/`^@` resolve as `C-Space`, `C-[`/`^[` as `Escape`,
 * `C-i`/`C-I`/`^i`/`^I` as `Tab`, `C-m`/`C-M`/`^m`/`^M` as `Enter`, and
 * `C-A`..`C-Z` as `C-a`..`C-z`; `C-?` and `C-Space` stay put. Accepts a lowercase
 * `c-` modifier and single-character caret shorthand. Chords carrying `M-` or `S-`
 * modifiers are returned unchanged for rosebutton to resolve.
 *
 * Limits: quoted/escaped tokens and other legacy 3.4 folds (e.g. `0x00` -> `C-Space`)
 * are not handled here.
 */
export function foldTmux34Chord(chord: string): string {
  let base: string;
  if (chord.startsWith("^")) {
    if (chord.length !== 2) return chord;
    base = chord.slice(1);
  } else if (/^[Cc]-/.test(chord)) {
    base = chord.slice(2);
    if (base.length >= 2 && base[1] === "-") return chord;
  } else {
    return chord;
  }
  if (base === "@") return "C-Space";
  if (base === "[") return "Escape";
  if (base === "?") return "C-?";
  if (base.length === 1 && /^[A-Za-z]$/.test(base)) {
    const lower = base.toLowerCase();
    if (lower === "i") return "Tab";
    if (lower === "m") return "Enter";
    return `C-${lower}`;
  }
  if (base.toLowerCase() === "space") return "C-Space";
  return chord;
}

function isTmux34Version(version: string): boolean {
  try {
    const parsed = parseTmuxVersion(version);
    return parsed.major === 3 && parsed.minor === 4;
  } catch {
    // Unparseable versions fall through to rosebutton's default resolution.
    return false;
  }
}

/**
 * Resolve a chord sequence (e.g. ["C-b","g","1"]) against the dictionary built from `raw`.
 * On tmux 3.4, control chords are folded before lookup; `table` optionally starts in a
 * specific key table (e.g. "copy-mode").
 */
export async function resolveKeySequence(
  raw: TmuxProbeRaw,
  chords: string[],
  table?: string,
): Promise<KeySequenceResolution> {
  const mod = await loadRoseDictionary();
  const { dictionary } = await buildRoseDictionary(mod, raw);
  const foldedChords = isTmux34Version(raw.version) ? chords.map(foldTmux34Chord) : chords;
  const resolution = mod.resolveSequence(dictionary, foldedChords, table);
  if (resolution.status === "complete") {
    return {
      status: "complete",
      table: resolution.table,
      command: resolution.binding.command,
      binding: resolution.binding,
    };
  }
  return { status: resolution.status, table: resolution.table, command: null };
}
