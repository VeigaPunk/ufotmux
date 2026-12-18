/**
 * omegag-compatible TOML config emitter (`~/.config/ds4cc/config.toml`).
 *
 * Schema source of truth: omegag `src/config.rs` (commit 5618615) and
 * `docs/MAPPING.md`. Every `[buttons]` control and its `_long` key is written
 * explicitly so the emitted file never inherits Linux's `omp()` defaults.
 * Per-profile tables `[profile_1..4]` are intentionally omitted: omegag
 * resolves every missing profile table from its classic map
 * (`mapper.rs:811-817`), so `profiles` alone activates P2..P5.
 */
import type { OmegaGConfigOptions, OmegaGConfigResult } from "../contracts.ts";
import { omegaGTmuxAction, validateOmegaGAction } from "./actions.ts";
import { parseOmegaGCombo, trimOmegaGWhitespace } from "./keys-compat.ts";

/** The 21 DualSense controls accepted by omegag `[buttons]` (config.rs:219-264). */
export const OMEGAG_BUTTON_CONTROLS = [
  "l1", "r1", "l2", "r2", "square", "share", "options", "cross", "circle",
  "triangle", "l3", "r3", "ps", "touchpad", "mute", "l2_full", "r2_full",
  "dpad_up", "dpad_down", "dpad_left", "dpad_right",
] as const;

export type OmegaGButtonControl = (typeof OMEGAG_BUTTON_CONTROLS)[number];

/** All 42 `[buttons]` keys: 21 controls + 21 `<control>_long` keys. */
export const OMEGAG_BUTTON_KEYS: readonly string[] = [
  ...OMEGAG_BUTTON_CONTROLS,
  ...OMEGAG_BUTTON_CONTROLS.map((control) => `${control}_long`),
];

const OMEGAG_BUTTON_KEY_LOOKUP: Record<string, true> = Object.fromEntries(
  OMEGAG_BUTTON_KEYS.map((key) => [key, true as const]),
);

/** Default long-press threshold from omegag `Config::default()` (config.rs). */
export const OMEGAG_LONG_PRESS_MS = 750;

const DEFAULT_LIGHTBAR: [number, number, number] = [255, 140, 0];
const BETTERMUX_WINDOW_WILDCARD = "main";

function defaultButtons(session: string, window: string): Record<string, string> {
  return {
    l1: omegaGTmuxAction(["previous-window", "-t", session]),
    l1_long: "",
    r1: omegaGTmuxAction(["next-window", "-t", session]),
    r1_long: "",
    l2: omegaGTmuxAction(["resize-pane", "-t", window, "-L", "2"]),
    l2_long: "",
    r2: omegaGTmuxAction(["resize-pane", "-t", window, "-R", "2"]),
    r2_long: "",
    square: omegaGTmuxAction(["resize-pane", "-Z", "-t", window]),
    square_long: "",
    share: omegaGTmuxAction(["new-window", "-t", session]),
    share_long: "",
    options: omegaGTmuxAction(["select-layout", "-t", window, "tiled"]),
    options_long: "",
    cross: omegaGTmuxAction(["display-message", "-t", window, "bettermux"]),
    cross_long: "",
    circle: omegaGTmuxAction(["copy-mode", "-t", window]),
    circle_long: "",
    triangle: omegaGTmuxAction(["split-window", "-h", "-t", window]),
    triangle_long: "",
    l3: omegaGTmuxAction(["last-window", "-t", session]),
    l3_long: "",
    r3: "",
    r3_long: "",
    ps: "profile:next",
    ps_long: "",
    touchpad: omegaGTmuxAction(["copy-mode", "-t", window]),
    touchpad_long: "",
    mute: "mic:toggle",
    mute_long: "",
    l2_full: "",
    l2_full_long: "",
    r2_full: "",
    r2_full_long: "",
    dpad_up: omegaGTmuxAction(["select-pane", "-t", window, "-U"]),
    dpad_up_long: "",
    dpad_down: omegaGTmuxAction(["select-pane", "-t", window, "-D"]),
    dpad_down_long: "",
    dpad_left: omegaGTmuxAction(["select-pane", "-t", window, "-L"]),
    dpad_left_long: "",
    dpad_right: omegaGTmuxAction(["select-pane", "-t", window, "-R"]),
    dpad_right_long: "",
  };
}

/** TOML basic-string escaping (used when a literal string is not possible). */
function escapeBasicString(value: string): string {
  let out = "";
  for (const c of Array.from(value)) {
    switch (c) {
      case "\\": out += "\\\\"; break;
      case '"': out += '\\"'; break;
      case "\b": out += "\\b"; break;
      case "\t": out += "\\t"; break;
      case "\n": out += "\\n"; break;
      case "\f": out += "\\f"; break;
      case "\r": out += "\\r"; break;
      default: {
        const code = c.codePointAt(0)!;
        if (code < 0x20 || code === 0x7f) {
          out += `\\u${code.toString(16).padStart(4, "0").toUpperCase()}`;
        } else {
          out += c;
        }
      }
    }
  }
  return out;
}

/**
 * Encode a TOML string: prefer a single-line literal string (`'...'`) when the
 * value has no `'` and no control characters; otherwise use a basic string with
 * `\\`, `\"`, `\b`, `\t`, `\n`, `\f`, `\r` and `\uXXXX` escapes.
 */
export function tomlString(value: string): string {
  const hasControl = /[\u0000-\u001f\u007f]/.test(value);
  if (!value.includes("'") && !hasControl) return `'${value}'`;
  return `"${escapeBasicString(value)}"`;
}

function tomlFloat(value: number): string {
  const normalized = Object.is(value, -0) ? 0 : value;
  const text = String(normalized);
  return /[.eE]/.test(text) ? text : `${text}.0`;
}

function validRgb(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const out: number[] = [];
  for (const channel of value) {
    if (typeof channel !== "number" || !Number.isInteger(channel) || channel < 0 || channel > 255) {
      return null;
    }
    out.push(channel);
  }
  return out as [number, number, number];
}

interface PrefixConversion {
  value: string | null;
  error?: string;
}

/** Convert tmux prefix notation (`C-Space`, `C-b`, `M-C-a`) to omegag plus notation. */
function convertTmuxPrefix(rawPrefix: string): PrefixConversion {
  const raw = trimOmegaGWhitespace(rawPrefix);
  if (raw === "" || raw.toLowerCase() === "none") return { value: null };
  // Already omegag/plus notation such as "Ctrl+B" or "Ctrl+Space".
  if (/^(?:ctrl|control|alt|shift|super|meta|win|windows)\+/i.test(raw)) {
    return parseOmegaGCombo(raw) === null
      ? { value: null, error: `unsupported tmux prefix "${rawPrefix}"` }
      : { value: raw };
  }
  const parsedRaw = parseOmegaGCombo(raw);
  let rest = raw;
  const mods: string[] = [];
  for (;;) {
    if (rest.startsWith("C-")) {
      mods.push("Ctrl");
      rest = rest.slice(2);
    } else if (rest.startsWith("M-")) {
      mods.push("Alt");
      rest = rest.slice(2);
    } else if (rest.startsWith("S-")) {
      mods.push("Shift");
      rest = rest.slice(2);
    } else {
      break;
    }
  }
  if (rest === "" || (mods.length > 0 && rest === "+")) {
    return { value: null, error: `unsupported tmux prefix "${rawPrefix}"` };
  }
  let converted: string;
  if (mods.length === 0) {
    converted = raw;
  } else if (mods.includes("Ctrl")) {
    converted = [...mods, rest].join("+");
  } else if (parsedRaw !== null) {
    // tmux `M-`/`S-`/`M-S-` expand single characters (`M-A` -> Alt+Shift+a,
    // `M-!` -> Alt+Shift+1), so rebuild from the parsed key ids to keep Shift.
    converted = parsedRaw
      .map((id) => (id.startsWith("Char:") ? id.slice(5) : id))
      .join("+");
  } else {
    converted = [...mods, rest].join("+");
  }
  if (parseOmegaGCombo(converted) === null) {
    return { value: null, error: `unsupported tmux prefix "${rawPrefix}"` };
  }
  return { value: converted };
}

/**
 * Emit a complete omegag TOML config from bettermux options.
 *
 * Deterministic ordering: top-level scalars first (`profiles`,
 * `long_press_ms`), then `[buttons]` (all 42 keys, paired base/`_long`),
 * `[tmux]`, `[lightbar]`, `[stick_mouse]`, `[scroll]`, `[touchpad]`, `[gyro]`.
 * The returned `toml` always ends with a newline; `warnings` lists dropped or
 * clamped options.
 */
export function emitOmegaGConfig(options: OmegaGConfigOptions = {}): OmegaGConfigResult {
  const warnings: string[] = [];

  let profiles = options.profiles ?? 2;
  if (typeof profiles !== "number" || !Number.isInteger(profiles)) {
    warnings.push(`profiles must be an integer 1..5; using 2`);
    profiles = 2;
  } else if (profiles < 1 || profiles > 5) {
    const clamped = Math.min(5, Math.max(1, profiles));
    warnings.push(`profiles must be 1..5; clamping ${profiles} to ${clamped}`);
    profiles = clamped;
  }

  let prefix: string | null = null;
  if (options.prefix !== undefined && options.prefix !== null) {
    const converted = convertTmuxPrefix(options.prefix);
    if (converted.value === null) {
      if (converted.error !== undefined) warnings.push(converted.error);
    } else {
      prefix = converted.value;
    }
  }

  let lightbar: [number, number, number] | null = null;
  if (options.lightbar !== undefined && options.lightbar !== null) {
    const checked = validRgb(options.lightbar);
    if (checked !== null) lightbar = checked;
    else warnings.push("invalid lightbar rgb; ignoring");
  }
  if (lightbar === null && options.theme !== undefined && options.theme !== null) {
    const checked = validRgb(options.theme.base?.rgb);
    if (checked !== null) lightbar = checked;
    else warnings.push("invalid theme base rgb; ignoring");
  }
  const rgb = lightbar ?? DEFAULT_LIGHTBAR;

  const touchpadEnabled = options.touchpad?.enabled ?? false;
  let touchpadSensitivity = 1.0;
  if (options.touchpad?.sensitivity !== undefined) {
    const sensitivity = options.touchpad.sensitivity;
    if (typeof sensitivity === "number" && Number.isFinite(sensitivity) && sensitivity > 0) {
      touchpadSensitivity = sensitivity;
    } else {
      warnings.push(`invalid touchpad sensitivity "${String(sensitivity)}"; using 1.0`);
    }
  }
  const gyroEnabled = options.gyro?.enabled ?? false;

  const session = options.session ?? BETTERMUX_WINDOW_WILDCARD;
  const window = options.window ?? `${session}:0`;
  const buttons = defaultButtons(session, window);
  for (const [key, value] of Object.entries(options.buttons ?? {})) {
    if (OMEGAG_BUTTON_KEY_LOOKUP[key] !== true) {
      warnings.push(`unknown button key "${key}" ignored`);
      continue;
    }
    if (typeof value !== "string") {
      warnings.push(`button "${key}" value must be a string; ignored`);
      continue;
    }
    if (value === "") {
      buttons[key] = "";
      continue;
    }
    const validation = validateOmegaGAction(value);
    if (!validation.ok) {
      warnings.push(`button "${key}" invalid action (${validation.error}); ignored`);
      continue;
    }
    buttons[key] = value;
  }

  for (const control of OMEGAG_BUTTON_CONTROLS) {
    const longKey = `${control}_long`;
    let long = buttons[longKey]!;
    if (long === "") continue;
    const base = buttons[control]!;
    if (base !== "") {
      const baseValidation = validateOmegaGAction(base);
      if (baseValidation.kind === "hold" || baseValidation.kind === "repeat") {
        warnings.push(
          `button "${longKey}" ignored: base "${control}" is a ${baseValidation.kind}: mapping`,
        );
        buttons[longKey] = "";
        long = "";
      }
    }
    if (long === "") continue;
    const longValidation = validateOmegaGAction(long);
    if (
      longValidation.kind === "hold" ||
      longValidation.kind === "repeat" ||
      longValidation.kind === "profile"
    ) {
      warnings.push(
        `button "${longKey}" ignored: ${longValidation.kind}: mappings cannot be used for long press`,
      );
      buttons[longKey] = "";
    }
  }

  const lines: string[] = [];
  lines.push(`profiles = ${profiles}`);
  lines.push(`long_press_ms = ${OMEGAG_LONG_PRESS_MS}`);
  lines.push("");
  lines.push("[buttons]");
  for (const control of OMEGAG_BUTTON_CONTROLS) {
    lines.push(`${control} = ${tomlString(buttons[control]!)}`);
    lines.push(`${control}_long = ${tomlString(buttons[`${control}_long`]!)}`);
  }
  lines.push("");
  lines.push("[tmux]");
  lines.push("auto_detect = false");
  if (prefix !== null) lines.push(`prefix = ${tomlString(prefix)}`);
  lines.push("");
  lines.push("[lightbar]");
  lines.push(`r = ${rgb[0]}`);
  lines.push(`g = ${rgb[1]}`);
  lines.push(`b = ${rgb[2]}`);
  lines.push("");
  lines.push("[stick_mouse]");
  lines.push("enabled = true");
  lines.push("sensitivity = 7.0");
  lines.push("dead_zone = 6");
  lines.push("");
  lines.push("[scroll]");
  lines.push("dead_zone = 20");
  lines.push("sensitivity = 1.0");
  lines.push("horizontal = true");
  lines.push("");
  lines.push("[touchpad]");
  lines.push(`enabled = ${touchpadEnabled ? "true" : "false"}`);
  lines.push(`sensitivity = ${tomlFloat(touchpadSensitivity)}`);
  lines.push("");
  lines.push("[gyro]");
  lines.push(`enabled = ${gyroEnabled ? "true" : "false"}`);
  lines.push("");

  return { toml: lines.join("\n"), warnings };
}
