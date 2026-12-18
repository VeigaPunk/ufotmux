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
 *   - Key values are represented by stable string ids: modifiers are their
 *     names (`Ctrl`, `Alt`, ...), named keys their canonical variant
 *     (`Enter`, `Kp1`, `F1`, ...), characters `Char:<c>`. VK names and raw
 *     `vk:NN`/`vk:0xNN` codes normalize to the same canonical key id as their
 *     textual alias, exactly as Rust's `WIN_VK_TABLE` maps every entry to a
 *     `Key` variant.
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
 * Rust `char::is_whitespace` uses Unicode White_Space: it includes U+0085
 * (NEL) and excludes U+FEFF (ZWNBSP), unlike JavaScript `\s` / `trim()`.
 * Keeping these helpers identical to Rust is observable for `parse_combo`
 * (`+`-part trimming), `parse_argv`, `parse_macro`, `parse_sequence` and the
 * built-in tmux action first-token lookup.
 */
const OMEGAG_WHITESPACE_CHAR = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const OMEGAG_WHITESPACE_RUN = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

export function isOmegaGWhitespace(c: string): boolean {
  return OMEGAG_WHITESPACE_CHAR.test(c);
}

export function trimOmegaGWhitespace(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && isOmegaGWhitespace(s[start]!)) start++;
  while (end > start && isOmegaGWhitespace(s[end - 1]!)) end--;
  return s.slice(start, end);
}

export function splitOmegaGWhitespace(s: string): string[] {
  return s.split(OMEGAG_WHITESPACE_RUN).filter((part) => part !== "");
}

/** Own-property lookup so names like `constructor`/`__proto__` never resolve to Object.prototype. */
function ownLookup(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Win32 virtual-key table from omegag `keys.rs` (`WIN_VK_TABLE`: code, name without `VK_`, canonical key id). */
const WIN_VK_ENTRIES: ReadonlyArray<readonly [number, string, string]> = [
  [0x08, "BACK", "Backspace"], [0x09, "TAB", "Tab"], [0x0c, "CLEAR", "Clear"],
  [0x0d, "RETURN", "Enter"], [0x10, "SHIFT", "Shift"], [0x11, "CONTROL", "Ctrl"],
  [0x12, "MENU", "Alt"], [0x13, "PAUSE", "Pause"], [0x14, "CAPITAL", "CapsLock"],
  [0x1b, "ESCAPE", "Escape"], [0x20, "SPACE", "Space"], [0x21, "PRIOR", "PageUp"],
  [0x22, "NEXT", "PageDown"], [0x23, "END", "End"], [0x24, "HOME", "Home"],
  [0x25, "LEFT", "Left"], [0x26, "UP", "Up"], [0x27, "RIGHT", "Right"],
  [0x28, "DOWN", "Down"], [0x2c, "SNAPSHOT", "PrintScreen"], [0x2d, "INSERT", "Insert"],
  [0x2e, "DELETE", "Delete"], [0x30, "0", "Char:0"], [0x31, "1", "Char:1"],
  [0x32, "2", "Char:2"], [0x33, "3", "Char:3"], [0x34, "4", "Char:4"],
  [0x35, "5", "Char:5"], [0x36, "6", "Char:6"], [0x37, "7", "Char:7"],
  [0x38, "8", "Char:8"], [0x39, "9", "Char:9"], [0x41, "A", "Char:a"],
  [0x42, "B", "Char:b"], [0x43, "C", "Char:c"], [0x44, "D", "Char:d"],
  [0x45, "E", "Char:e"], [0x46, "F", "Char:f"], [0x47, "G", "Char:g"],
  [0x48, "H", "Char:h"], [0x49, "I", "Char:i"], [0x4a, "J", "Char:j"],
  [0x4b, "K", "Char:k"], [0x4c, "L", "Char:l"], [0x4d, "M", "Char:m"],
  [0x4e, "N", "Char:n"], [0x4f, "O", "Char:o"], [0x50, "P", "Char:p"],
  [0x51, "Q", "Char:q"], [0x52, "R", "Char:r"], [0x53, "S", "Char:s"],
  [0x54, "T", "Char:t"], [0x55, "U", "Char:u"], [0x56, "V", "Char:v"],
  [0x57, "W", "Char:w"], [0x58, "X", "Char:x"], [0x59, "Y", "Char:y"],
  [0x5a, "Z", "Char:z"], [0x5b, "LWIN", "Super"], [0x5c, "RWIN", "RightSuper"],
  [0x5d, "APPS", "Compose"], [0x5f, "SLEEP", "Sleep"], [0x60, "NUMPAD0", "Kp0"],
  [0x61, "NUMPAD1", "Kp1"], [0x62, "NUMPAD2", "Kp2"], [0x63, "NUMPAD3", "Kp3"],
  [0x64, "NUMPAD4", "Kp4"], [0x65, "NUMPAD5", "Kp5"], [0x66, "NUMPAD6", "Kp6"],
  [0x67, "NUMPAD7", "Kp7"], [0x68, "NUMPAD8", "Kp8"], [0x69, "NUMPAD9", "Kp9"],
  [0x6a, "MULTIPLY", "KpMultiply"], [0x6b, "ADD", "KpAdd"],
  [0x6d, "SUBTRACT", "KpSubtract"], [0x6e, "DECIMAL", "KpDecimal"],
  [0x6f, "DIVIDE", "KpDivide"], [0x70, "F1", "F1"], [0x71, "F2", "F2"],
  [0x72, "F3", "F3"], [0x73, "F4", "F4"], [0x74, "F5", "F5"], [0x75, "F6", "F6"],
  [0x76, "F7", "F7"], [0x77, "F8", "F8"], [0x78, "F9", "F9"], [0x79, "F10", "F10"],
  [0x7a, "F11", "F11"], [0x7b, "F12", "F12"], [0x7c, "F13", "F13"],
  [0x7d, "F14", "F14"], [0x7e, "F15", "F15"], [0x7f, "F16", "F16"],
  [0x80, "F17", "F17"], [0x81, "F18", "F18"], [0x82, "F19", "F19"],
  [0x83, "F20", "F20"], [0x84, "F21", "F21"], [0x85, "F22", "F22"],
  [0x86, "F23", "F23"], [0x87, "F24", "F24"], [0x90, "NUMLOCK", "NumLock"],
  [0x91, "SCROLL", "ScrollLock"], [0xa0, "LSHIFT", "Shift"], [0xa1, "LCONTROL", "Ctrl"],
  [0xa2, "RSHIFT", "RightShift"], [0xa3, "RCONTROL", "RightCtrl"],
  [0xa4, "LMENU", "Alt"], [0xa5, "RMENU", "RightAlt"],
  [0xa6, "BROWSER_BACK", "BrowserBack"], [0xa7, "BROWSER_FORWARD", "BrowserForward"],
  [0xa8, "BROWSER_REFRESH", "BrowserRefresh"], [0xaa, "BROWSER_SEARCH", "BrowserSearch"],
  [0xac, "BROWSER_HOME", "BrowserHome"], [0xad, "VOLUME_MUTE", "VolumeMute"],
  [0xae, "VOLUME_DOWN", "VolumeDown"], [0xaf, "VOLUME_UP", "VolumeUp"],
  [0xb0, "MEDIA_NEXT_TRACK", "MediaNext"], [0xb1, "MEDIA_PREV_TRACK", "MediaPrev"],
  [0xb2, "MEDIA_STOP", "MediaStop"], [0xb3, "MEDIA_PLAY_PAUSE", "MediaPlayPause"],
  [0xb4, "LAUNCH_MAIL", "LaunchMail"], [0xb6, "LAUNCH_APP1", "LaunchApp1"],
  [0xb7, "LAUNCH_APP2", "LaunchApp2"], [0xba, "OEM_1", "Char:;"],
  [0xbb, "OEM_PLUS", "Char:="], [0xbc, "OEM_COMMA", "Char:,"],
  [0xbd, "OEM_MINUS", "Char:-"], [0xbe, "OEM_PERIOD", "Char:."],
  [0xbf, "OEM_2", "Char:/"], [0xc0, "OEM_3", "Char:`"], [0xc1, "ABNT_C1", "Ro"],
  [0xdb, "OEM_4", "Char:["], [0xdc, "OEM_5", "Char:\\"], [0xdd, "OEM_6", "Char:]"],
  [0xde, "OEM_7", "Char:'"], [0xe2, "OEM_102", "Iso102nd"],
];

const WIN_VK_BY_CODE: Record<number, string> = Object.fromEntries(
  WIN_VK_ENTRIES.map(([code, , key]) => [code, key]),
);
const WIN_VK_BY_NAME: Record<string, string> = Object.fromEntries(
  WIN_VK_ENTRIES.map(([, name, key]) => [name.toLowerCase(), key]),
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
  return Object.hasOwn(WIN_VK_BY_CODE, code) ? WIN_VK_BY_CODE[code] : null;
}

function keyFromName(name: string): string | null {
  const lower = asciiLower(name);
  if (lower.startsWith("vk:")) return keyFromRawVk(lower.slice(3));
  if (lower.startsWith("vk_")) {
    return ownLookup(WIN_VK_BY_NAME, lower.slice(3)) ?? null;
  }
  const named = ownLookup(NAMED_KEYS, lower);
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
  const shifted = ownLookup(SHIFTED_SYMBOLS, c);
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

// tmux mouse bases: MouseDown/Up/Drag/DragEnd + WheelUp/Down +
// SecondClick/DoubleClick/TripleClick over buttons 1,2,3,6..11, followed by a
// position suffix (union of 3.4/3.7/3.8: Border, Empty, Control0..9, Scrollbar*):
// rosebutton key-names.ts:105-145.
const OMEGAG_MOUSE_TOKEN =
  /^(?:Mouse(?:DragEnd|Down|Up|Drag)|SecondClick|DoubleClick|TripleClick)(?:[1236789]|1[01])(?:Pane|StatusLeft|StatusRight|StatusDefault|Status|Border|ScrollbarUp|ScrollbarSlider|ScrollbarDown|Empty|Control[0-9])$|^Wheel(?:Up|Down)(?:Pane|StatusLeft|StatusRight|StatusDefault|Status|Border|ScrollbarUp|ScrollbarSlider|ScrollbarDown|Empty|Control[0-9])$/;

/** True when a key token belongs to tmux's mouse/wheel/click family. */
export function isOmegaGMouseToken(token: string): boolean {
  let base = token;
  for (;;) {
    if (base.startsWith("C-")) base = base.slice(2);
    else if (base.startsWith("M-")) base = base.slice(2);
    else if (base.startsWith("S-")) base = base.slice(2);
    else break;
  }
  return OMEGAG_MOUSE_TOKEN.test(base);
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
