/**
 * omegag action-string helpers: argv tokenizer/quoter matching
 * `commands::parse_argv` and a validator for the action grammar in
 * `mapper.rs::resolve_grammar`.
 */
import {
  isOmegaGWhitespace,
  parseOmegaGCombo,
  splitOmegaGWhitespace,
} from "./keys-compat.ts";

/** Validation result for one omegag button action string. */
export interface OmegaGActionValidation {
  ok: boolean;
  /** Recognized kind: empty, tmux-action, macro, workspace, text, line, hold, repeat, seq, exec, sh, hypr, tmux, mouse, rumble, profile, launcher, mic, keys. */
  kind?: string;
  error?: string;
}

/** Exact action names recognized by omegag `mapper.rs::default_key_for_action`. */
export const OMEGAG_DEFAULT_TMUX_ACTIONS: Readonly<Record<string, true>> = {
  "previous-window": true,
  "next-window": true,
  "new-window": true,
  "new-window -c ~": true,
  "new-window -c ~/": true,
  "new-window -c $HOME": true,
  'new-window -c "$HOME"': true,
  "kill-window": true,
  "copy-mode": true,
  "resize-pane -Z": true,
  "last-pane": true,
  "select-pane": true,
  "last-window": true,
  "detach-client": true,
  "split-window -h": true,
  "split-window -h -c": true,
  "split-window -v": true,
  "split-window -v -c": true,
};

/**
 * True when omegag resolves `value` through `default_key_for_action`: an exact
 * table entry, or the first whitespace-delimited token that is itself an exact
 * entry (e.g. `select-pane -t main:0 -U` via `select-pane`).
 */
export function isOmegaGTmuxActionName(value: string): boolean {
  if (OMEGAG_DEFAULT_TMUX_ACTIONS[value] === true) return true;
  const first = splitOmegaGWhitespace(value)[0];
  return first !== undefined && first !== value && OMEGAG_DEFAULT_TMUX_ACTIONS[first] === true;
}

function containsOmegaGWhitespace(value: string): boolean {
  for (const c of Array.from(value)) {
    if (isOmegaGWhitespace(c)) return true;
  }
  return false;
}

/**
 * Shell-like tokenizer mirroring omegag `commands::parse_argv`: single quotes
 * keep everything literally, double quotes honour `\"`, `\\`, `\$`, `` \` ``
 * and backslash-newline (dropped), an unquoted backslash escapes the next
 * character, and no shell expansion happens (`$`, `~`, `#` are literal).
 *
 * Throws on an unterminated single/double quote, a trailing backslash, or a
 * backslash at the end of a double-quoted string (omegag returns `None`, which
 * turns the mapping into `unknown button mapping`).
 */
export function tokenizeOmegaGArgv(value: string): string[] {
  const chars = Array.from(value);
  let i = 0;
  let quote: "none" | "single" | "double" = "none";
  let word = "";
  let started = false;
  const words: string[] = [];

  while (i < chars.length) {
    const c = chars[i++]!;
    if (quote === "single") {
      if (c === "'") quote = "none";
      else word += c;
      started = true;
    } else if (quote === "double") {
      if (c === '"') {
        quote = "none";
        started = true;
      } else if (c === "\\") {
        if (i >= chars.length) throw new Error("unterminated escape in double quote");
        const next = chars[i++]!;
        if (next === '"' || next === "\\" || next === "$" || next === "`" || next === "\n") {
          if (next !== "\n") word += next;
          started = true;
        } else {
          word += "\\" + next;
          started = true;
        }
      } else {
        word += c;
        started = true;
      }
    } else if (c === "'") {
      quote = "single";
      started = true;
    } else if (c === '"') {
      quote = "double";
      started = true;
    } else if (c === "\\") {
      if (i >= chars.length) throw new Error("trailing backslash");
      word += chars[i++]!;
      started = true;
    } else if (isOmegaGWhitespace(c)) {
      if (started) {
        words.push(word);
        word = "";
        started = false;
      }
    } else {
      word += c;
      started = true;
    }
  }

  if (quote !== "none") throw new Error("unterminated quote");
  if (started) words.push(word);
  return words;
}

/**
 * Inverse of {@link tokenizeOmegaGArgv}: quote argv tokens for a `tmux:`,
 * `exec:`, `sh:` or `hypr:` action string. Safe tokens stay bare; tokens with
 * whitespace/quotes/backslashes use single quotes when possible, else double
 * quotes with `\` and `"` escaped. Always round-trips through `parse_argv`.
 */
export function quoteOmegaGArgv(argv: string[]): string {
  return argv
    .map((token) => {
      if (
        token !== "" &&
        !containsOmegaGWhitespace(token) &&
        !token.includes("'") &&
        !token.includes('"') &&
        !token.includes("\\")
      ) {
        return token;
      }
      if (!token.includes("'")) return `'${token}'`;
      return `"${token.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    })
    .join(" ");
}

/**
 * Build an omegag `tmux:` action from an argv array. An empty argv yields
 * `"tmux:"` (omegag would spawn bare `tmux`); `validateOmegaGAction` rejects
 * that for emitter safety, so callers must guard empty argv.
 */
export function omegaGTmuxAction(argv: string[]): string {
  return `tmux:${quoteOmegaGArgv(argv)}`;
}

function fail(kind: string, error: string): OmegaGActionValidation {
  return { ok: false, kind, error };
}

function parseMacro(body: string): string | null {
  const chars = Array.from(body);
  let i = 0;
  let steps = 0;
  while (i < chars.length) {
    while (i < chars.length && isOmegaGWhitespace(chars[i]!)) i++;
    if (i >= chars.length) break;
    if (chars[i] === '"') {
      i++;
      let closed = false;
      while (i < chars.length) {
        const c = chars[i++]!;
        if (c === '"') {
          closed = true;
          break;
        }
        if (c === "\\") {
          if (i >= chars.length) return "unterminated macro text escape";
          const escaped = chars[i++]!;
          if (escaped !== '"' && escaped !== "\\") {
            return `invalid macro escape "\\${escaped}"`;
          }
        }
      }
      if (!closed) return "unterminated macro text quote";
      if (i < chars.length && !isOmegaGWhitespace(chars[i]!)) {
        return "macro text must be followed by whitespace";
      }
      steps++;
      continue;
    }
    const start = i;
    while (i < chars.length && !isOmegaGWhitespace(chars[i]!)) i++;
    const token = chars.slice(start, i).join("");
    const first = token[0];
    if (first === "+" || first === "-") {
      const combo = parseOmegaGCombo(token.slice(1));
      if (combo === null || combo.length !== 1) {
        return `macro token "${token}" must be one key`;
      }
    } else if (first === "~") {
      const digits = token.slice(1);
      if (!/^\+?\d+$/.test(digits) || Number(digits) > 5000) {
        return `macro wait "${token}" must be 0..5000 ms`;
      }
    } else {
      return `invalid macro token "${token}"`;
    }
    steps++;
  }
  return steps === 0 ? "empty macro body" : null;
}

function parseWorkspace(body: string): string | null {
  const colon = body.indexOf(":");
  const dir = colon === -1 ? body : body.slice(0, colon);
  if (dir !== "prev" && dir !== "next") return "workspace direction must be prev or next";
  if (colon === -1) return null;
  const range = body.slice(colon + 1);
  const dash = range.indexOf("-");
  if (dash === -1) return "workspace range must be MIN-MAX";
  const minText = range.slice(0, dash);
  const maxText = range.slice(dash + 1);
  // Rust `i32::from_str` accepts an optional leading sign (`+` or `-`).
  if (!/^[+-]?\d+$/.test(minText) || !/^[+-]?\d+$/.test(maxText)) {
    return "workspace range must be integers";
  }
  const min = Number(minText);
  const max = Number(maxText);
  const i32Max = 2_147_483_647;
  const i32Min = -2_147_483_648;
  if (min < i32Min || min > i32Max || max < i32Min || max > i32Max) {
    return "workspace range out of i32 bounds";
  }
  if (min <= 0 || max < min) return "workspace range must satisfy 1 <= min <= max";
  return null;
}

function parseComboArg(body: string, label: string): string | null {
  return parseOmegaGCombo(body) === null ? `invalid ${label} key combo "${body}"` : null;
}

/**
 * Validate one omegag action string against the resolution order in
 * `mapper.rs::ButtonMap::resolve` and the grammar in `resolve_grammar` /
 * `commands.rs`. Empty string is valid (unmapped). Built-in tmux action names
 * are recognized before the explicit prefixes; Claude Code bindings and
 * user-defined launchers are config/runtime-dependent and therefore not
 * checked here (`launcher:<name>` is accepted as long as the name is not
 * empty). Bare values fall through to whitespace-separated key combos
 * (`parse_sequence`). Two deltas are deliberate for emitter safety:
 * `tmux:`/`hypr:` with empty argv reject instead of spawning the bare binary,
 * and `profile:` accepts only 1..5 (omegag's grammar parses any u8 and warns
 * at runtime for unavailable profiles). Leading `+` signs on numeric grammar
 * fields are accepted exactly like Rust's integer parsers; `launcher:` names
 * other than built-in `godspeed` are config-dependent and not statically
 * rejected here.
 */
export function validateOmegaGAction(value: string): OmegaGActionValidation {
  if (value === "") return { ok: true, kind: "empty" };
  if (isOmegaGTmuxActionName(value)) return { ok: true, kind: "tmux-action" };

  if (value.startsWith("macro:")) {
    const error = parseMacro(value.slice(6));
    return error === null ? { ok: true, kind: "macro" } : fail("macro", error);
  }
  if (value.startsWith("workspace:")) {
    const error = parseWorkspace(value.slice(10));
    return error === null ? { ok: true, kind: "workspace" } : fail("workspace", error);
  }
  if (value.startsWith("text:")) {
    return value.length > 5 ? { ok: true, kind: "text" } : fail("text", "text: requires non-empty text");
  }
  if (value.startsWith("line:")) {
    return value.length > 5 ? { ok: true, kind: "line" } : fail("line", "line: requires non-empty text");
  }
  if (value.startsWith("hold:")) {
    const body = value.slice(5);
    if (body.startsWith("mouse:")) {
      const button = body.slice(6);
      return button === "left" || button === "right" || button === "middle"
        ? { ok: true, kind: "hold" }
        : fail("hold", `invalid hold mouse button "${button}"`);
    }
    const error = parseComboArg(body, "hold");
    return error === null ? { ok: true, kind: "hold" } : fail("hold", error);
  }
  if (value.startsWith("repeat:")) {
    const error = parseComboArg(value.slice(7), "repeat");
    return error === null ? { ok: true, kind: "repeat" } : fail("repeat", error);
  }
  if (value.startsWith("seq:")) {
    const tokens = splitOmegaGWhitespace(value.slice(4));
    if (tokens.length < 2) return fail("seq", "seq: requires at least two chords");
    for (const token of tokens) {
      if (parseOmegaGCombo(token) === null) return fail("seq", `invalid seq chord "${token}"`);
    }
    return { ok: true, kind: "seq" };
  }
  if (value.startsWith("exec:")) {
    let argv: string[];
    try {
      argv = tokenizeOmegaGArgv(value.slice(5));
    } catch (error) {
      return fail("exec", (error as Error).message);
    }
    if (argv.length === 0 || argv[0] === "") return fail("exec", "exec: requires non-empty argv");
    return { ok: true, kind: "exec" };
  }
  if (value.startsWith("sh:")) {
    return value.length > 3 ? { ok: true, kind: "sh" } : fail("sh", "sh: requires a non-empty command");
  }
  if (value.startsWith("hypr:")) {
    let argv: string[];
    try {
      argv = tokenizeOmegaGArgv(value.slice(5));
    } catch (error) {
      return fail("hypr", (error as Error).message);
    }
    if (argv.length === 0 || argv[0] === "") {
      return fail("hypr", "hypr: empty argv would spawn bare hyprctl dispatch");
    }
    return { ok: true, kind: "hypr" };
  }
  if (value.startsWith("tmux:")) {
    let argv: string[];
    try {
      argv = tokenizeOmegaGArgv(value.slice(5));
    } catch (error) {
      return fail("tmux", (error as Error).message);
    }
    if (argv.length === 0 || argv[0] === "") {
      return fail("tmux", "tmux: empty argv would spawn bare tmux");
    }
    return { ok: true, kind: "tmux" };
  }
  if (value.startsWith("mouse:")) {
    const button = value.slice(6);
    return button === "left" || button === "right" || button === "middle"
      ? { ok: true, kind: "mouse" }
      : fail("mouse", `invalid mouse button "${button}"`);
  }
  if (value.startsWith("rumble:")) {
    const parts = value.slice(7).split(",");
    if (parts.length !== 3) return fail("rumble", "rumble: requires exactly left,right,ms");
    const [left, right, ms] = parts as [string, string, string];
    // Rust `u8`/`u32::from_str` accept a leading `+` sign but no whitespace.
    if (!/^\+?\d+$/.test(left) || Number(left) > 255) return fail("rumble", "rumble: left must be 0..255");
    if (!/^\+?\d+$/.test(right) || Number(right) > 255) return fail("rumble", "rumble: right must be 0..255");
    if (!/^\+?\d+$/.test(ms) || Number(ms) > 4_294_967_295) return fail("rumble", "rumble: ms must be a u32");
    return { ok: true, kind: "rumble" };
  }
  if (value.startsWith("profile:")) {
    const target = value.slice(8);
    if (target === "next" || target === "prev") return { ok: true, kind: "profile" };
    if (!/^\+?\d+$/.test(target)) return fail("profile", `invalid profile target "${target}"`);
    const n = Number(target);
    if (n < 1 || n > 5) return fail("profile", "profile number must be 1..5");
    return { ok: true, kind: "profile" };
  }
  if (value === "mic:toggle") return { ok: true, kind: "mic" };
  if (value.startsWith("mic:")) return fail("mic", "expected mic:toggle");
  if (value.startsWith("launcher:")) {
    return value.length > 9 ? { ok: true, kind: "launcher" } : fail("launcher", "launcher: requires a name");
  }

  const tokens = splitOmegaGWhitespace(value);
  if (tokens.length === 0) return fail("keys", "empty key sequence");
  for (const token of tokens) {
    if (parseOmegaGCombo(token) === null) return fail("keys", `invalid key combo "${token}"`);
  }
  return { ok: true, kind: "keys" };
}
