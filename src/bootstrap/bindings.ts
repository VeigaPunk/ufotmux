/**
 * Conflict-aware tmux key-binding planner for bettermux.
 *
 * Pure module: no I/O, no subprocesses, no sibling-slice imports. All inputs
 * arrive as plain `DictionarySummary` values from `src/contracts.ts`.
 */
import type { BindingPlan, DictionarySummary } from "../contracts.ts";

/** Options for {@link planBindings}. */
export interface PlanBindingsOptions {
  /** Preferred prefix-table entry key; falls back to the next free candidate on conflict. */
  entryKey?: string;
  /** Custom key table name (default `"bettermux"`). */
  tableName?: string;
  /** Table bindings; when provided they replace the default table bindings. */
  bindings?: { key: string; command: string; repeat?: boolean }[];
}

/** A single binding emitted into the bettermux key table. */
export interface TableBindingSpec {
  key: string;
  command: string;
  repeat?: boolean;
}

/**
 * Candidate entry keys in preference order. The first five letters (`b a e u y`)
 * were measured free in the host tmux 3.8 prefix table; the rest are common
 * lowercase/uppercase letters kept as deterministic fallbacks.
 */
const ENTRY_KEY_CANDIDATES = [
  "b",
  "a",
  "e",
  "u",
  "y",
  "g",
  "r",
  "t",
  "w",
  "s",
  "d",
  "f",
  "h",
  "j",
  "k",
  "l",
  "n",
  "p",
  "z",
  "x",
  "c",
  "v",
  "q",
  "B",
  "U",
  "Y",
  "E",
] as const;

/**
 * Default table bindings. Every command exists in both tmux 3.4 and 3.7 and
 * only uses documented common flags; `-r` is opt-in per caller binding.
 */
const DEFAULT_TABLE_BINDINGS: readonly TableBindingSpec[] = [
  { key: "c", command: "new-window" },
  { key: "x", command: "kill-pane" },
  { key: "z", command: "resize-pane -Z" },
  { key: "v", command: "split-window -h" },
  { key: "h", command: "split-window -v" },
  { key: "n", command: "next-window" },
  { key: "p", command: "previous-window" },
  { key: "[", command: "copy-mode" },
  { key: "r", command: 'display-message "bettermux"' },
  { key: "q", command: "switch-client -T root" },
  { key: "Escape", command: "switch-client -T root" },
];

/**
 * Trim surrounding whitespace without eating whitespace escaped by a trailing
 * backslash (e.g. `\ ` must survive to be decoded as Space).
 */
function trimKeyToken(input: string): string {
  let start = 0;
  let end = input.length;
  while (start < end && input[start]!.trim() === "") start += 1;
  while (end > start && input[end - 1]!.trim() === "") {
    let backslashes = 0;
    for (let i = end - 2; i >= start && input[i] === "\\"; i -= 1) backslashes += 1;
    if (backslashes % 2 === 1) break;
    end -= 1;
  }
  return input.slice(start, end);
}

/**
 * Decode tmux config backslash escapes once (left to right): generic `\x`
 * yields literal `x`, octal `\NNN` (000-377) yields its byte, `\uNNNN` /
 * `\UNNNNNNNN` yields its code point, and a trailing lone backslash survives.
 */
function decodeTmuxEscapes(input: string): { text: string; hadEscape: boolean } {
  let text = "";
  let hadEscape = false;
  for (let i = 0; i < input.length; ) {
    if (input[i] !== "\\") {
      text += input[i];
      i += 1;
      continue;
    }
    hadEscape = true;
    if (i + 1 >= input.length) {
      text += "\\";
      break;
    }
    const next = input[i + 1]!;
    if (next === "u" || next === "U") {
      const width = next === "u" ? 4 : 8;
      const digits = input.slice(i + 2, i + 2 + width);
      if (digits.length === width && /^[0-9a-fA-F]+$/.test(digits)) {
        const codePoint = Number.parseInt(digits, 16);
        if (codePoint <= 0x10ffff) {
          text += String.fromCodePoint(codePoint);
          i += 2 + width;
          continue;
        }
      }
    }
    const octal = input.slice(i + 1, i + 4);
    if (octal.length === 3 && /^[0-7]{3}$/.test(octal)) {
      const value = Number.parseInt(octal, 8);
      if (value <= 0o377) {
        text += String.fromCharCode(value);
        i += 4;
        continue;
      }
    }
    text += next;
    i += 2;
  }
  return { text, hadEscape };
}

/**
 * Normalize a tmux key token so keys can be compared across tmux versions.
 *
 * Rules:
 * - trim surrounding whitespace (preserving escaped trailing whitespace) and
 *   strip one pair of surrounding quotes (`"..."` or `'...'`);
 * - decode tmux config backslash escapes (generic `\x`, octal `\NNN`,
 *   `\uNNNN`/`\UNNNNNNNN`; a trailing lone backslash stays literal);
 * - map quoted or escaped single-space tokens to `Space`, while a raw
 *   single-space string (list-keys' decoded `0x20`) stays empty so it never
 *   pollutes `Space`; `canonicalKey` `0x20` carries that identity;
 * - fold caret notation (`^b`, `^B`, `^C-b`) and leading lowercase or
 *   uppercase `C-`/`M-`/`S-` modifiers into canonical `C-`, `M-`, `S-` order;
 *   duplicates collapse and the base key case is preserved.
 *
 * Limits: this is NOT a full tmux key parser. It does not resolve cross-version
 * key aliases (`C-@` vs `C-Space`, `C-[` vs `Escape`, `Tab` vs `C-i`) or
 * mouse/`User` tokens.
 */
export function normalizeBindingKey(key: string): string {
  let s = trimKeyToken(key);
  let wasQuoted = false;
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      s = s.slice(1, -1);
      wasQuoted = true;
    }
  }

  const { text, hadEscape } = decodeTmuxEscapes(s);
  if (text === " " && (wasQuoted || hadEscape)) return "Space";
  s = text;

  let hasC = false;
  let hasM = false;
  let hasS = false;

  if (s.length > 1 && s.startsWith("^")) {
    hasC = true;
    s = s.slice(1);
    if (s.length === 1) s = s.toLowerCase();
  }

  // Require at least one base character after each modifier prefix.
  while (s.length > 2) {
    const prefix = s.slice(0, 2).toLowerCase();
    if (prefix === "c-") hasC = true;
    else if (prefix === "m-") hasM = true;
    else if (prefix === "s-") hasS = true;
    else break;
    s = s.slice(2);
  }

  let canonical = "";
  if (hasC) canonical += "C-";
  if (hasM) canonical += "M-";
  if (hasS) canonical += "S-";
  return canonical + s;
}

/** Built-in tmux key tables that must never be wiped by a custom table plan. */
const RESERVED_TABLE_NAMES: Record<string, true> = {
  prefix: true,
  root: true,
  "copy-mode": true,
  "copy-mode-vi": true,
  move: true,
};

/** Safe custom key-table name shape. */
const TABLE_NAME_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Emit a tmux-config-valid key token for a normalized key. Simple names
 * (`[A-Za-z0-9_-]+`) stay unquoted; every other ASCII character is escaped
 * with a backslash (`;` -> `\;`, `~` -> `\~`, space -> `\ `, `\` -> `\\`).
 * This avoids tmux's `~` expansion and quote/backslash double-escaping traps.
 */
function formatKeyToken(key: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(key)) return key;
  let formatted = "";
  for (const ch of key) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint > 0x7f || /^[A-Za-z0-9_-]$/.test(ch)) {
      formatted += ch;
    } else {
      formatted += `\\${ch}`;
    }
  }
  return formatted;
}

/** Quote a command as a single tmux config token when it contains whitespace. */
function formatCommandToken(command: string): string {
  const c = command.trim();
  if (c === "") return '""';
  if (c.length >= 2 && c.startsWith('"') && c.endsWith('"')) return c;
  if (/\s/.test(c)) {
    return `"${c.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return c;
}

/** Build the occupied prefix-table key map (normalized key -> existing command). */
function occupiedPrefixKeys(dictionary: DictionarySummary): Map<string, string> {
  const occupied = new Map<string, string>();
  for (const binding of dictionary.bindings) {
    if (binding.table !== "prefix") continue;
    const command = typeof binding.command === "string" ? binding.command : "";
    for (const raw of [binding.key, binding.canonicalKey]) {
      if (typeof raw !== "string" || raw === "") continue;
      const normalized = normalizeBindingKey(raw);
      if (normalized === "") continue;
      if (!occupied.has(normalized)) occupied.set(normalized, command);
    }
  }
  return occupied;
}

/**
 * Plan the bettermux key table and its single prefix-table entry key.
 *
 * - Occupied prefix-table keys are collected from `dictionary.bindings` where
 *   `table === "prefix"`, normalizing both `key` and `canonicalKey`.
 * - `opts.entryKey` is used when free; when occupied a conflict is recorded
 *   (with the existing command) and the next free candidate is chosen from
 *   `b a e u y g r t w s d f h j k l n p z x c v q B U Y E`.
 * - When no candidate is free, `entryKey` is `""`, a skip note is recorded,
 *   and no prefix binding line is emitted.
 * - Table binding lines are emitted in order, preceded by the reset
 *   `unbind-key -a -q -T` so reloads are idempotent and fresh servers where
 *   the custom table does not exist yet load cleanly; keys not marked
 *   `repeat` execute once and reset the client back to the default table.
 */
export function planBindings(dictionary: DictionarySummary, opts: PlanBindingsOptions = {}): BindingPlan {
  const conflicts: { key: string; command: string }[] = [];
  const skipped: { key: string; reason: string }[] = [];
  const requestedTable = opts.tableName !== undefined ? opts.tableName.trim() : "";
  let tableName = "bettermux";
  if (requestedTable !== "") {
    if (RESERVED_TABLE_NAMES[requestedTable] === true || !TABLE_NAME_RE.test(requestedTable)) {
      skipped.push({
        key: "tableName",
        reason: `invalid or reserved table name ${JSON.stringify(requestedTable)}; using "bettermux"`,
      });
    } else {
      tableName = requestedTable;
    }
  }
  const occupied = occupiedPrefixKeys(dictionary);

  let entryKey = "";

  const requested = opts.entryKey !== undefined ? normalizeBindingKey(opts.entryKey) : "";
  if (requested !== "") {
    const existingCommand = occupied.get(requested);
    if (existingCommand === undefined) {
      entryKey = requested;
    } else {
      conflicts.push({ key: requested, command: existingCommand });
    }
  }

  if (entryKey === "") {
    for (const candidate of ENTRY_KEY_CANDIDATES) {
      const normalized = normalizeBindingKey(candidate);
      if (!occupied.has(normalized)) {
        entryKey = normalized;
        break;
      }
    }
  }

  if (entryKey === "") {
    skipped.push({
      key: requested !== "" ? requested : "entryKey",
      reason: "no free prefix-table candidate key available",
    });
  }

  const bindings: readonly TableBindingSpec[] =
    opts.bindings !== undefined ? opts.bindings : DEFAULT_TABLE_BINDINGS;

  const lines: string[] = [];
  if (entryKey !== "") {
    lines.push(
      `# bettermux bindings: key table "${tableName}"; entry key "${entryKey}" chosen free of prefix-table bindings; custom tables reset to root unless -r`,
    );
  } else {
    lines.push(
      `# bettermux bindings: key table "${tableName}"; no free prefix-table entry key available; custom tables reset to root unless -r`,
    );
  }
  lines.push(`unbind-key -a -q -T ${tableName}`);
  for (const binding of bindings) {
    const repeatFlag = binding.repeat === true ? "-r " : "";
    const key = normalizeBindingKey(binding.key);
    if (key === "") {
      skipped.push({ key: binding.key, reason: "empty key token after normalization; binding skipped" });
      continue;
    }
    lines.push(
      `bind-key ${repeatFlag}-T ${tableName} ${formatKeyToken(key)} ${formatCommandToken(binding.command)}`,
    );
  }
  if (entryKey !== "") {
    lines.push(`bind-key -T prefix ${formatKeyToken(entryKey)} switch-client -T ${tableName}`);
  }

  return { entryKey, tableName, lines, conflicts, skipped };
}
