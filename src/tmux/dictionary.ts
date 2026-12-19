/**
 * Clean-room local parser for tmux `list-keys` / `show-options` snapshots.
 *
 * No sibling checkout or external dictionary module is required: bindings are
 * decoded from tmux config-style tokens (quotes, backslash escapes and octal
 * escapes), key modifiers are canonicalised to C/M/S order, and key sequences
 * resolve through prefix/prefix2 plus `switch-client -T <table>` chains.
 *
 * Limits: exotic key spellings not present in the committed 3.4/3.7/3.8
 * fixtures (`Any`, `User*`, raw hex `0xNN` distinction, cross-version aliases
 * such as `C-@` <-> `C-Space`) are not rewritten; they resolve by their own
 * canonical modifier form. `repeat` is derived from the `-r` flag. Shadowed
 * duplicate bindings are last-wins within a table.
 */
import type { BindingSummary, DictionarySummary, TmuxProbeRaw } from "../contracts";
import { parseTmuxVersion } from "./version";

export interface KeySequenceResolution {
  status: string;
  table: string;
  command: string | null;
  binding?: unknown;
}

interface ParsedBinding extends BindingSummary {
  error: string | null;
}

interface LocalDictionary {
  prefix: string | null;
  prefix2: string | null;
  bindings: ParsedBinding[];
  /** table -> canonical key -> winning binding (last definition wins). */
  tables: Record<string, Record<string, ParsedBinding>>;
  issues: string[];
}

interface ScannedToken {
  raw: string;
  text: string;
  start: number;
  end: number;
  next: number;
}

/** Decode tmux config backslash escapes once: octal, hex, unicode, and generic `\x`. */
function decodeEscapes(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; ) {
    const ch = input[i]!;
    if (ch !== "\\") {
      out += ch;
      i += 1;
      continue;
    }
    if (i + 1 >= input.length) {
      out += "\\";
      break;
    }
    const next = input[i + 1]!;
    if (next === "u" || next === "U") {
      const width = next === "u" ? 4 : 8;
      const digits = input.slice(i + 2, i + 2 + width);
      if (digits.length === width && /^[0-9a-fA-F]+$/.test(digits)) {
        const codePoint = Number.parseInt(digits, 16);
        if (codePoint <= 0x10ffff) {
          out += String.fromCodePoint(codePoint);
          i += 2 + width;
          continue;
        }
      }
    }
    if (next === "x" || next === "X") {
      const digits = input.slice(i + 2, i + 4);
      if (digits.length === 2 && /^[0-9a-fA-F]{2}$/.test(digits)) {
        out += String.fromCharCode(Number.parseInt(digits, 16));
        i += 4;
        continue;
      }
    }
    const octal = input.slice(i + 1, i + 4);
    if (octal.length === 3 && /^[0-7]{3}$/.test(octal)) {
      out += String.fromCharCode(Number.parseInt(octal, 8));
      i += 4;
      continue;
    }
    out += next;
    i += 2;
  }
  return out;
}

/** Read one tmux config-style token starting at or after `start`. */
function readToken(line: string, start: number): ScannedToken | null {
  let i = start;
  while (i < line.length && /\s/.test(line[i]!)) i += 1;
  if (i >= line.length) return null;
  const tokenStart = i;
  const first = line[i]!;
  if (first === '"' || first === "'") {
    const quote = first;
    let raw = quote;
    let inner = "";
    i += 1;
    let closed = false;
    while (i < line.length) {
      const ch = line[i]!;
      if (quote === '"' && ch === "\\" && i + 1 < line.length) {
        raw += ch + line[i + 1]!;
        inner += ch + line[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === quote) {
        raw += ch;
        i += 1;
        closed = true;
        break;
      }
      raw += ch;
      inner += ch;
      i += 1;
    }
    if (!closed) return null;
    return { raw, text: decodeEscapes(inner), start: tokenStart, end: i, next: i };
  }
  let raw = "";
  let buf = "";
  while (i < line.length && !/\s/.test(line[i]!)) {
    const ch = line[i]!;
    raw += ch;
    if (ch === "\\" && i + 1 < line.length) {
      const next = line[i + 1]!;
      raw += next;
      buf += "\\" + next;
      i += 2;
      continue;
    }
    buf += ch;
    i += 1;
  }
  return { raw, text: decodeEscapes(buf), start: tokenStart, end: i, next: i };
}

/**
 * Canonicalise a tmux key token: decode escapes/unwrap quotes, fold caret
 * notation to `C-`, reorder C/M/S modifiers, and preserve base-key case.
 * A raw whitespace key maps to `Space`; empty input yields null.
 */
function canonicalizeKey(input: string): string | null {
  let text = input.trim();
  if (text === "") return null;
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = decodeEscapes(text.slice(1, -1));
  } else {
    text = decodeEscapes(text);
  }
  if (text === "") return null;
  if (text === " ") return "Space";
  let hasC = false;
  let hasM = false;
  let hasS = false;
  if (text.length > 1 && text.startsWith("^")) {
    hasC = true;
    text = text.slice(1);
    if (text.length === 1) text = text.toLowerCase();
  }
  while (text.length > 2) {
    const letter = text[0]!.toLowerCase();
    if (text[1] !== "-" || (letter !== "c" && letter !== "m" && letter !== "s")) break;
    if (letter === "c") hasC = true;
    else if (letter === "m") hasM = true;
    else hasS = true;
    text = text.slice(2);
  }
  if (text === "") return null;
  let canonical = "";
  if (hasC) canonical += "C-";
  if (hasM) canonical += "M-";
  if (hasS) canonical += "S-";
  return canonical + text;
}

/** Parse `list-keys` output into individual bindings plus line-level issues. */
function parseListKeys(text: string): { bindings: ParsedBinding[]; issues: string[] } {
  const bindings: ParsedBinding[] = [];
  const issues: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const line = lines[lineNumber]!;
    if (line.trim() === "") continue;
    const head = readToken(line, 0);
    if (head === null) {
      issues.push(`line ${lineNumber + 1}: unterminated quote in binding header`);
      bindings.push({
        table: "prefix",
        key: "",
        canonicalKey: null,
        command: "",
        repeat: false,
        error: "unterminated quote",
      });
      continue;
    }
    if (head.text !== "bind-key" && head.text !== "bind") {
      issues.push(`line ${lineNumber + 1}: not a bind-key line`);
      continue;
    }
    let position = head.next;
    let table = "prefix";
    let repeat = false;
    let keyToken: ScannedToken | null = null;
    let parseError: string | null = null;
    while (true) {
      const token = readToken(line, position);
      if (token === null) {
        if (line.slice(position).trim() !== "") parseError = "unterminated quote";
        break;
      }
      position = token.next;
      const value = token.text;
      if (value === "--") continue;
      if (value === "-T") {
        const tableToken = readToken(line, position);
        if (tableToken === null) {
          parseError = "missing -T table";
          break;
        }
        table = tableToken.text;
        position = tableToken.next;
        continue;
      }
      if (value.startsWith("-T") && value.length > 2) {
        table = value.slice(2);
        continue;
      }
      if (value === "-N") {
        const noteToken = readToken(line, position);
        if (noteToken === null) {
          parseError = "missing -N note";
          break;
        }
        position = noteToken.next;
        continue;
      }
      if (value === "-r") {
        repeat = true;
        continue;
      }
      if (value === "-n") {
        table = "root";
        continue;
      }
      if (value.startsWith("-") && value.length > 1) {
        issues.push(`line ${lineNumber + 1}: unsupported flag ${value}`);
        continue;
      }
      keyToken = token;
      break;
    }
    if (keyToken === null) {
      bindings.push({
        table,
        key: "",
        canonicalKey: null,
        command: "",
        repeat,
        error: parseError ?? "missing key",
      });
      continue;
    }
    const command = line.slice(keyToken.end).trim();
    if (keyToken.text === "") {
      bindings.push({
        table,
        key: "",
        canonicalKey: null,
        command,
        repeat,
        error: "empty key",
      });
      continue;
    }
    const canonicalKey = canonicalizeKey(keyToken.text);
    if (canonicalKey === null || canonicalKey === "") {
      bindings.push({
        table,
        key: keyToken.text,
        canonicalKey: null,
        command,
        repeat,
        error: "invalid key",
      });
      continue;
    }
    bindings.push({
      table,
      key: keyToken.text,
      canonicalKey,
      command,
      repeat,
      error: null,
    });
  }
  return { bindings, issues };
}

/** Parse `show-options` output into option name -> value (quotes stripped). */
function parseShowOption(text: string): Record<string, string> {
  const options: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const match = /^([A-Za-z@][A-Za-z0-9_-]*(?:\[\d+\])?)\*?(?:\s+(.*))?$/.exec(trimmed);
    if (match === null) continue;
    const name = match[1]!;
    const rawValue = (match[2] ?? "").trim();
    let value = rawValue;
    if (rawValue.length >= 2 && rawValue.startsWith("'") && rawValue.endsWith("'")) {
      value = rawValue.slice(1, -1);
    } else if (rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')) {
      value = decodeEscapes(rawValue.slice(1, -1));
    }
    options[name] = value;
  }
  return options;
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

function buildDictionary(raw: TmuxProbeRaw): LocalDictionary {
  const parsed = parseListKeys(raw.listKeys);
  const options = parseShowOption(raw.optionsGlobal);
  const rawPrefix = cleanPrefixValue(raw.prefix, "prefix");
  const rawPrefix2 = cleanPrefixValue(raw.prefix2, "prefix2");
  const prefix =
    rawPrefix !== undefined ? rawPrefix : (cleanPrefixValue(options.prefix, "prefix") ?? null);
  const prefix2 =
    rawPrefix2 !== undefined ? rawPrefix2 : (cleanPrefixValue(options.prefix2, "prefix2") ?? null);
  const tables: Record<string, Record<string, ParsedBinding>> = {};
  for (const binding of parsed.bindings) {
    if (binding.error !== null) continue;
    let table = tables[binding.table];
    if (table === undefined) {
      table = {};
      tables[binding.table] = table;
    }
    table[binding.canonicalKey ?? binding.key] = binding;
  }
  return { prefix, prefix2, bindings: parsed.bindings, tables, issues: parsed.issues };
}

function publicBinding(binding: ParsedBinding): BindingSummary {
  return {
    table: binding.table,
    key: binding.key,
    canonicalKey: binding.canonicalKey,
    command: binding.command,
    repeat: binding.repeat,
  };
}

function switchClientTarget(command: string): string | null {
  const first = readToken(command, 0);
  if (first === null || first.text !== "switch-client") return null;
  let position = first.next;
  let target: string | null = null;
  while (true) {
    const token = readToken(command, position);
    if (token === null) break;
    position = token.next;
    if (token.text === "-T") {
      const next = readToken(command, position);
      if (next !== null) {
        target = next.text;
        position = next.next;
      }
      continue;
    }
    if (token.text.startsWith("-T") && token.text.length > 2) target = token.text.slice(2);
  }
  return target;
}

function resolveSequence(
  dictionary: LocalDictionary,
  chords: readonly string[],
  table?: string,
): KeySequenceResolution {
  let currentTable = table !== undefined && table !== "" ? table : "root";
  const prefixKey = dictionary.prefix !== null ? canonicalizeKey(dictionary.prefix) : null;
  const prefix2Key = dictionary.prefix2 !== null ? canonicalizeKey(dictionary.prefix2) : null;
  if (chords.length === 0) {
    return { status: "none", table: currentTable, command: null };
  }
  for (let index = 0; index < chords.length; index += 1) {
    const chord = chords[index]!;
    const canonicalChord = canonicalizeKey(chord) ?? chord;
    const binding = dictionary.tables[currentTable]?.[canonicalChord];
    if (binding !== undefined) {
      if (index === chords.length - 1) {
        return {
          status: "complete",
          table: currentTable,
          command: binding.command,
          binding: publicBinding(binding),
        };
      }
      const target = switchClientTarget(binding.command);
      if (target !== null) {
        currentTable = target;
        continue;
      }
      return { status: "none", table: currentTable, command: null };
    }
    if (
      (prefixKey !== null && canonicalChord === prefixKey) ||
      (prefix2Key !== null && canonicalChord === prefix2Key)
    ) {
      currentTable = "prefix";
      if (index === chords.length - 1) {
        return { status: "partial", table: "prefix", command: null };
      }
      continue;
    }
    return { status: "none", table: currentTable, command: null };
  }
  return { status: "none", table: currentTable, command: null };
}

/** Parse one raw probe snapshot into the contract `DictionarySummary` using the local parser. */
export async function parseDictionary(raw: TmuxProbeRaw): Promise<DictionarySummary> {
  const dictionary = buildDictionary(raw);
  const bindings: BindingSummary[] = dictionary.bindings.map(publicBinding);
  const tables: Record<string, number> = {};
  let bindingErrors = 0;
  for (const binding of dictionary.bindings) {
    if (binding.error !== null) {
      bindingErrors += 1;
      continue;
    }
    tables[binding.table] = (tables[binding.table] ?? 0) + 1;
  }
  return {
    version: raw.version.trim(),
    prefix: dictionary.prefix,
    prefix2: dictionary.prefix2,
    bindings,
    tables,
    bindingErrors,
    issueCount: dictionary.issues.length,
    hasMoveTable: Object.prototype.hasOwnProperty.call(tables, "move"),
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
 * modifiers are returned unchanged for canonical lookup.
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
    // Unparseable versions fall through to the default unfolded resolution.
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
  const dictionary = buildDictionary(raw);
  const foldedChords = isTmux34Version(raw.version) ? chords.map(foldTmux34Chord) : chords;
  return resolveSequence(dictionary, foldedChords, table);
}
