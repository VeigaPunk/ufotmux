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
 * Normalize a tmux key token so keys can be compared across tmux versions.
 *
 * Rules (simple and deterministic):
 * - trim surrounding whitespace and strip one pair of surrounding quotes
 *   (`"..."` or `'...'`), unescaping `\"`/`\\` inside double quotes;
 * - pull leading `C-`, `M-`, `S-` modifiers (in any order) and re-emit them
 *   canonically as `C-`, then `M-`, then `S-` (duplicates collapse);
 * - preserve the base key exactly, case-sensitive (`B` stays `B`, `b` stays `b`).
 *
 * Limits: this is NOT a tmux key parser. It does not expand `^x`, C0 names,
 * key aliases across versions (`C-@` vs `C-Space`, `C-[` vs `Escape`), key
 * codes/octal escapes, or mouse/`User` tokens; callers comparing raw keys
 * must handle those separately.
 */
export function normalizeBindingKey(key: string): string {
  let s = key.trim();
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if (first === '"' && last === '"') {
      s = s.slice(1, -1).replace(/\\(["\\])/g, "$1");
    } else if (first === "'" && last === "'") {
      s = s.slice(1, -1);
    }
  }

  let hasC = false;
  let hasM = false;
  let hasS = false;
  // Require at least one base character after each modifier prefix.
  while (s.length > 2) {
    if (s.startsWith("C-")) {
      hasC = true;
      s = s.slice(2);
      continue;
    }
    if (s.startsWith("M-")) {
      hasM = true;
      s = s.slice(2);
      continue;
    }
    if (s.startsWith("S-")) {
      hasS = true;
      s = s.slice(2);
      continue;
    }
    break;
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
 * Quote a key token when it contains whitespace or tmux config metacharacters
 * (`;`, `#`, quotes). Already-quoted keys and backslash-escaped tokens pass
 * through unchanged.
 */
function formatKeyToken(key: string): string {
  const k = key.trim();
  if (k === "") return '""';
  if (k.length >= 2 && ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'")))) {
    return k;
  }
  if (/[\s;#'"]/.test(k)) {
    return `"${k.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return k;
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

  const requestedRaw = opts.entryKey !== undefined ? opts.entryKey.trim() : "";
  if (requestedRaw !== "") {
    const requested = normalizeBindingKey(requestedRaw);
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
      key: requestedRaw !== "" ? normalizeBindingKey(requestedRaw) : "entryKey",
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
    lines.push(
      `bind-key ${repeatFlag}-T ${tableName} ${formatKeyToken(binding.key)} ${formatCommandToken(binding.command)}`,
    );
  }
  if (entryKey !== "") {
    lines.push(`bind-key -T prefix ${formatKeyToken(entryKey)} switch-client -T ${tableName}`);
  }

  return { entryKey, tableName, lines, conflicts, skipped };
}
