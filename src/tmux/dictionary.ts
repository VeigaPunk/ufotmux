import type { BindingSummary, DictionarySummary, TmuxProbeRaw } from "../contracts";
import { loadSibling } from "../paths";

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

/** Resolve a chord sequence (e.g. ["C-b","g","1"]) against the dictionary built from `raw`. */
export async function resolveKeySequence(
  raw: TmuxProbeRaw,
  chords: string[],
): Promise<KeySequenceResolution> {
  const mod = await loadRoseDictionary();
  const { dictionary } = await buildRoseDictionary(mod, raw);
  const resolution = mod.resolveSequence(dictionary, chords);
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
