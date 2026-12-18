/**
 * Key-token compatibility with omegag's `keys::parse_combo` /
 * `tmux_detect::parse_tmux_key` (source of truth: omegag `src/keys.rs`).
 *
 * The parser below mirrors the Rust grammar branch-for-branch:
 *   1. empty string -> reject
 *   2. strip one leading `\` when the token is longer than one character
 *   3. any `+` (except a lone `+`) splits on `+` and looks up each trimmed part
 *      with `key_from_name` (so `C-+`, `M-+`, `KP+` all fail on the empty tail)
 *   4. tmux modifier prefixes in order: `C-`, `M-C-`, `M-S-`, `M-`, `S-`
 *   5. single character -> `symbol_to_keys` (Shift expansion for uppercase and
 *      shifted symbols); otherwise `key_from_name`
 *
 * Deliberate simplifications (documented, not hidden):
 *   - Key values are represented by stable string ids (only acceptance and the
 *     parsed key count are observable); the complete `key_from_name` alias
 *     table and the Win32 `VK_*` / `vk:0xNN` table are ported.
 *   - `opts.version` is informational: omegag's `parse_combo` grammar is
 *     identical across tmux 3.4/3.7; the fixture token sets differ instead.
 *   - Tokens are deduplicated preserving first-seen order so the three report
 *     buckets partition the unique input tokens.
 *   - `Insert`/`Delete`/`BSpace` are accepted because omegag `key_from_name`
 *     lists `insert`/`ins`, `delete`/`del` and `backspace`/`bspace`; tmux's
 *     canonical `IC`/`DC`/`NPage`/`PPage`/`BTab` names are not aliases there
 *     and are rejected, matching recon 14.
 */
import type { KeyCompatReport } from "../contracts.ts";

/**
 * Rust `char::is_whitespace` (Unicode White_Space). Differs from JS `\s`:
 * includes U+0085 (NEL) and excludes U+FEFF (BOM).
 */
export function isOmegaGWhitespace(c: string): boolean {
  const cp = c.codePointAt(0)!;
  return (
    cp === 0x20 ||
    (cp >= 0x09 && cp <= 0x0d) ||
    cp === 0x85 ||
    cp === 0xa0 ||
    cp === 0x1680 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

/** Trim matching Rust `str::trim` (`char::is_whitespace`). */
export function trimOmegaGWhitespace(value: string): string {
  const chars = Array.from(value);
  let start = 0;
  let end = chars.length;
  while (start < end && isOmegaGWhitespace(chars[start]!)) start++;
  while (end > start && isOmegaGWhitespace(chars[end - 1]!)) end--;
  return chars.slice(start, end).join("");
}

/** Split matching Rust `str::split_whitespace` (`char::is_whitespace`). */
export function splitOmegaGWhitespace(value: string): string[] {
  const out: string[] = [];
  let word = "";
  for (const c of Array.from(value)) {
    if (isOmegaGWhitespace(c)) {
      if (word !== "") {
        out.push(word);
        word = "";
      }
    } else {
      word += c;
    }
  }
  if (word !== "") out.push(word);
  return out;
}

/** Win32 virtual-key table from omegag `keys.rs` (code, name without `VK_`). */
const WIN_VK_ENTRIES: ReadonlyArray<readonly [number, string]> = [
  [0x08, "BACK"], [0x09, "TAB"], [0x0c, "CLEAR"], [0x0d, "RETURN"], [0x10, "SHIFT"],
  [0x11, "CONTROL"], [0x12, "MENU"], [0x13, "PAUSE"], [0x14, "CAPITAL"], [0x1b, "ESCAPE"],
  [0x20, "SPACE"], [0x21, "PRIOR"], [0x22, "NEXT"], [0x23, "END"], [0x24, "HOME"],
  [0x25, "LEFT"], [0x26, "UP"], [0x27, "RIGHT"], [0x28, "DOWN"], [0x2c, "SNAPSHOT"],
  [0x2d, "INSERT"], [0x2e, "DELETE"], [0x30, "0"], [0x31, "1"], [0x32, "2"],
  [0x33, "3"], [0x34, "4"], [0x35, "5"], [0x36, "6"], [0x37, "7"], [0x38, "8"],
  [0x39, "9"], [0x41, "A"], [0x42, "B"], [0x43, "C"], [0x44, "D"], [0x45, "E"],
  [0x46, "F"], [0x47, "G"], [0x48, "H"], [0x49, "I"], [0x4a, "J"], [0x4b, "K"],
  [0x4c, "L"], [0x4d, "M"], [0x4e, "N"], [0x4f, "O"], [0x50, "P"], [0x51, "Q"],
  [0x52, "R"], [0x53, "S"], [0x54, "T"], [0x55, "U"], [0x56, "V"], [0x57, "W"],
  [0x58, "X"], [0x59, "Y"], [0x5a, "Z"], [0x5b, "LWIN"], [0x5c, "RWIN"], [0x5d, "APPS"],
  [0x5f, "SLEEP"], [0x60, "NUMPAD0"], [0x61, "NUMPAD1"], [0x62, "NUMPAD2"],
  [0x63, "NUMPAD3"], [0x64, "NUMPAD4"], [0x65, "NUMPAD5"], [0x66, "NUMPAD6"],
  [0x67, "NUMPAD7"], [0x68, "NUMPAD8"], [0x69, "NUMPAD9"], [0x6a, "MULTIPLY"],
  [0x6b, "ADD"], [0x6d, "SUBTRACT"], [0x6e, "DECIMAL"], [0x6f, "DIVIDE"],
  [0x70, "F1"], [0x71, "F2"], [0x72, "F3"], [0x73, "F4"], [0x74, "F5"], [0x75, "F6"],
  [0x76, "F7"], [0x77, "F8"], [0x78, "F9"], [0x79, "F10"], [0x7a, "F11"],
  [0x7b, "F12"], [0x7c, "F13"], [0x7d, "F14"], [0x7e, "F15"], [0x7f, "F16"],
  [0x80, "F17"], [0x81, "F18"], [0x82, "F19"], [0x83, "F20"], [0x84, "F21"],
  [0x85, "F22"], [0x86, "F23"], [0x87, "F24"], [0x90, "NUMLOCK"], [0x91, "SCROLL"],
  [0xa0, "LSHIFT"], [0xa1, "LCONTROL"], [0xa2, "RSHIFT"], [0xa3, "RCONTROL"],
  [0xa4, "LMENU"], [0xa5, "RMENU"], [0xa6, "BROWSER_BACK"], [0xa7, "BROWSER_FORWARD"],
  [0xa8, "BROWSER_REFRESH"], [0xaa, "BROWSER_SEARCH"], [0xac, "BROWSER_HOME"],
  [0xad, "VOLUME_MUTE"], [0xae, "VOLUME_DOWN"], [0xaf, "VOLUME_UP"],
  [0xb0, "MEDIA_NEXT_TRACK"], [0xb1, "MEDIA_PREV_TRACK"], [0xb2, "MEDIA_STOP"],
  [0xb3, "MEDIA_PLAY_PAUSE"], [0xb4, "LAUNCH_MAIL"], [0xb6, "LAUNCH_APP1"],
  [0xb7, "LAUNCH_APP2"], [0xba, "OEM_1"], [0xbb, "OEM_PLUS"], [0xbc, "OEM_COMMA"],
  [0xbd, "OEM_MINUS"], [0xbe, "OEM_PERIOD"], [0xbf, "OEM_2"], [0xc0, "OEM_3"],
  [0xc1, "ABNT_C1"], [0xdb, "OEM_4"], [0xdc, "OEM_5"], [0xdd, "OEM_6"],
  [0xde, "OEM_7"], [0xe2, "OEM_102"],
];

const WIN_VK_BY_CODE: Record<number, string> = Object.fromEntries(WIN_VK_ENTRIES);
const WIN_VK_BY_NAME: Record<string, string> = Object.fromEntries(
  WIN_VK_ENTRIES.map(([, name]) => [name.toLowerCase(), name]),
);

const NAMED_KEYS: Record<string, string> = {
  return: "Enter", enter: "Enter", escape: "Escape", esc: "Escape", tab: "Tab",
  space: "Space", backspace: "Backspace", bspace: "Backspace", delete: "Delete",
  del: "Delete", clear: "Clear", up: "Up", down: "Down", left: "Left", right: "Right",
  home: "Home", end: "End", pageup: "PageUp", pgup: "PageUp", pagedown: "PageDown",
  pgdn: "PageDown", insert: "Insert", ins: "Insert", alt: "Alt", shift: "Shift",
  ctrl: "Ctrl", control: "Ctrl", win: "Super", windows: "Super", super: "Super",
  meta: "Super", rctrl: "RightCtrl", rightctrl: "RightCtrl", rightcontrol: "RightCtrl",
  ralt: "RightAlt", altgr: "RightAlt", rightalt: "RightAlt", rightmenu: "RightAlt",
  rshift: "RightShift", rightshift: "RightShift", rsuper: "RightSuper", rwin: "RightSuper",
  rightsuper: "RightSuper", rightwin: "RightSuper", printscreen: "PrintScreen",
  prtsc: "PrintScreen", scrolllock: "ScrollLock", pause: "Pause", capslock: "CapsLock",
  numlock: "NumLock", menu: "Compose", apps: "Compose", compose: "Compose",
  context: "Compose", contextmenu: "Compose", "102nd": "Iso102nd", iso: "Iso102nd",
  iso102nd: "Iso102nd", oem102: "Iso102nd", lsgt: "Iso102nd", ro: "Ro", abnt: "Ro",
  abntc1: "Ro", kp0: "Kp0", numpad0: "Kp0", kp1: "Kp1", numpad1: "Kp1",
  kp2: "Kp2", numpad2: "Kp2", kp3: "Kp3", numpad3: "Kp3", kp4: "Kp4", numpad4: "Kp4",
  kp5: "Kp5", numpad5: "Kp5", kp6: "Kp6", numpad6: "Kp6", kp7: "Kp7", numpad7: "Kp7",
  kp8: "Kp8", numpad8: "Kp8", kp9: "Kp9", numpad9: "Kp9",
  kpadd: "KpAdd", numpadadd: "KpAdd", kpplus: "KpAdd",
  kpsubtract: "KpSubtract", numpadsubtract: "KpSubtract", kpminus: "KpSubtract",
  kpmultiply: "KpMultiply", numpadmultiply: "KpMultiply", kpstar: "KpMultiply",
  kpdivide: "KpDivide", numpaddivide: "KpDivide", kpslash: "KpDivide",
  kpdecimal: "KpDecimal", numpaddecimal: "KpDecimal", kpdot: "KpDecimal",
  kpenter: "KpEnter", numpadenter: "KpEnter", volumeup: "VolumeUp",
  volup: "VolumeUp", volumedown: "VolumeDown", voldown: "VolumeDown",
  volumemute: "VolumeMute", volmute: "VolumeMute", mute: "VolumeMute",
  playpause: "MediaPlayPause", play: "MediaPlayPause",
  mediaplaypause: "MediaPlayPause", medianext: "MediaNext", nextsong: "MediaNext",
  nexttrack: "MediaNext", mediaprev: "MediaPrev", previoussong: "MediaPrev",
  prevtrack: "MediaPrev", mediastop: "MediaStop", stopcd: "MediaStop",
  browserback: "BrowserBack", browserforward: "BrowserForward",
  browserrefresh: "BrowserRefresh", refresh: "BrowserRefresh",
  browserhome: "BrowserHome", homepage: "BrowserHome", browsersearch: "BrowserSearch",
  search: "BrowserSearch", sleep: "Sleep", launchmail: "LaunchMail", mail: "LaunchMail",
  launchapp1: "LaunchApp1", app1: "LaunchApp1", computer: "LaunchApp1",
  mycomputer: "LaunchApp1", launchapp2: "LaunchApp2", app2: "LaunchApp2",
  calculator: "LaunchApp2", semicolon: "Char:;", leftbracket: "Char:[",
  rightbracket: "Char:]", backslash: "Char:\\", quote: "Char:'", slash: "Char:/",
  minus: "Char:-", equals: "Char:=", comma: "Char:,", period: "Char:.", backtick: "Char:`",
};

const UNSHIFTED_SINGLE_CHARS = ";[]\\'/-=,.`";
const SHIFTED_SYMBOLS: Record<string, string> = {
  "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8",
  "(": "9", ")": "0", "{": "[", "}": "]", "|": "\\", ":": ";", '"': "'", "<": ",",
  ">": ".", "?": "/", "_": "-", "+": "=", "~": "`",
};

function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function keyFromRawVk(s: string): string | null {
  let radix = 10;
  let digits = s;
  if (s.startsWith("0x")) {
    radix = 16;
    digits = s.slice(2);
  }
  const valid = radix === 16 ? /^[0-9a-f]+$/.test(digits) : /^[0-9]+$/.test(digits);
  if (!valid || digits.length === 0) return null;
  const code = Number.parseInt(digits, radix);
  if (!Number.isFinite(code) || code > 0xffff) return null;
  const name = WIN_VK_BY_CODE[code];
  return name === undefined ? null : `VK:${name}`;
}

function keyFromName(name: string): string | null {
  const lower = asciiLower(name);
  if (lower.startsWith("vk:")) return keyFromRawVk(lower.slice(3));
  if (lower.startsWith("vk_")) {
    const found = WIN_VK_BY_NAME[lower.slice(3)];
    return found === undefined ? null : `VK:${found}`;
  }
  const named = NAMED_KEYS[lower];
  if (named !== undefined) return named;
  const fkey = /^f(\d+)$/.exec(lower);
  if (fkey !== null) {
    const n = Number(fkey[1]);
    return n >= 1 && n <= 24 ? `F${n}` : null;
  }
  if ([...lower].length === 1) {
    const c = lower;
    if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9") || UNSHIFTED_SINGLE_CHARS.includes(c)) {
      return `Char:${c}`;
    }
  }
  return null;
}

function symbolToKeys(c: string): string[] | null {
  if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9")) return [`Char:${c}`];
  if (c >= "A" && c <= "Z") return ["Shift", `Char:${asciiLower(c)}`];
  const shifted = SHIFTED_SYMBOLS[c];
  if (shifted !== undefined) return ["Shift", `Char:${shifted}`];
  if (UNSHIFTED_SINGLE_CHARS.includes(c)) return [`Char:${c}`];
  if (c === " ") return ["Space"];
  return null;
}

function tmuxCtrlKey(rest: string): string | null {
  if ([...rest].length === 1) {
    if ((rest >= "a" && rest <= "z") || (rest >= "A" && rest <= "Z")) {
      return `Char:${asciiLower(rest)}`;
    }
    if (rest >= "0" && rest <= "9") return `Char:${rest}`;
    return null;
  }
  return keyFromName(rest);
}

function tmuxModifiedKey(rest: string): string[] | null {
  if ([...rest].length === 1) return symbolToKeys(rest);
  const key = keyFromName(rest);
  return key === null ? null : [key];
}

function withModifier(modifier: string, tail: string[]): string[] {
  return tail[0] === modifier ? tail : [modifier, ...tail];
}

/**
 * Parse one omegag combo exactly like `keys::parse_combo`.
 * Returns the parsed key sequence (as stable string ids) or `null` when
 * omegag would reject the token. Exported for `actions.ts` macro/hold/seq
 * validation and for direct key grammar checks.
 */
export function parseOmegaGCombo(s: string): string[] | null {
  if (s === "") return null;
  let token = s;
  if ([...token].length > 1 && token.startsWith("\\")) token = token.slice(1);
  if (token === "") return null;

  if (token.includes("+") && token !== "+") {
    const parts = token.split("+").map((part) => keyFromName(trimOmegaGWhitespace(part)));
    if (parts.some((part) => part === null)) return null;
    return parts as string[];
  }

  if (token.startsWith("C-")) {
    const key = tmuxCtrlKey(token.slice(2));
    return key === null ? null : ["Ctrl", key];
  }
  if (token.startsWith("M-C-")) {
    const key = tmuxCtrlKey(token.slice(4));
    return key === null ? null : ["Alt", "Ctrl", key];
  }
  if (token.startsWith("M-S-")) {
    const tail = tmuxModifiedKey(token.slice(4));
    return tail === null ? null : withModifier("Alt", withModifier("Shift", tail));
  }
  if (token.startsWith("M-")) {
    const tail = tmuxModifiedKey(token.slice(2));
    return tail === null ? null : withModifier("Alt", tail);
  }
  if (token.startsWith("S-")) {
    const tail = tmuxModifiedKey(token.slice(2));
    return tail === null ? null : withModifier("Shift", tail);
  }

  if ([...token].length === 1) return symbolToKeys(token);
  const key = keyFromName(token);
  return key === null ? null : [key];
}

/** True when a key token belongs to tmux's mouse/wheel/click family. */
export function isOmegaGMouseToken(token: string): boolean {
  let base = token;
  for (;;) {
    if (base.startsWith("C-")) base = base.slice(2);
    else if (base.startsWith("M-")) base = base.slice(2);
    else if (base.startsWith("S-")) base = base.slice(2);
    else break;
  }
  return /^(?:Mouse|Wheel|DoubleClick|TripleClick)/.test(base);
}

/**
 * Classify key tokens by omegag acceptance (`keys::parse_combo` /
 * `tmux_detect::parse_tmux_key`).
 *
 * Mouse/wheel/click tokens are placed in `mouse` (they are not keyboard combos
 * and omegag drops them, but they are not counted as grammar failures). All
 * other tokens are `accepted` or `rejected`. Duplicate inputs are collapsed
 * preserving first-seen order, so accepted + rejected + mouse partitions the
 * unique tokens.
 */
export function checkOmegaGKeyCompat(
  tokens: string[],
  opts?: { version?: string },
): KeyCompatReport {
  void opts;
  const report: KeyCompatReport = { accepted: [], rejected: [], mouse: [] };
  const seen = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    if (isOmegaGMouseToken(token)) {
      report.mouse.push(token);
    } else if (parseOmegaGCombo(token) === null) {
      report.rejected.push(token);
    } else {
      report.accepted.push(token);
    }
  }
  return report;
}
