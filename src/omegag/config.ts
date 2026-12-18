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
import { parseOmegaGCombo, trimOmegaGWhitespace } from "./keys-compat.ts";
import { omegaGTmuxAction, validateOmegaGAction } from "./actions.ts";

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

const OMEGAG_BUTTON_CONTROL_LOOKUP: Readonly<Record<string, true>> = Object.fromEntries(
  OMEGAG_BUTTON_CONTROLS.map((control) => [control, true as const]),
);
const OMEGAG_BUTTON_KEY_LOOKUP: Readonly<Record<string, true>> = Object.fromEntries(
  OMEGAG_BUTTON_KEYS.map((key) => [key, true as const]),
);

/** Default long-press threshold from omegag `Config::default()` (config.rs). */
export const OMEGAG_LONG_PRESS_MS = 750;

/** Linux `GyroConfig::default()` values (config.rs:445-471). */
export const OMEGAG_DEFAULT_GYRO = {
  enabled: false,
  sensitivity: 12.0,
  deadZone: 1.5,
  activate: "",
  invertX: false,
  invertY: false,
} as const;

const DEFAULT_LIGHTBAR: [number, number, number] = [255, 140, 0];
const BETTERMUX_WINDOW_WILDCARD = "main";

function defaultButtons(session: string, window: string): Record<string, string> {
  const tmux = (argv: string[]): string => omegaGTmuxAction(argv);
  return {
    l1: tmux(["previous-window", "-t", session]),
    l1_long: "",
    r1: tmux(["next-window", "-t", session]),
    r1_long: "",
    l2: tmux(["resize-pane", "-t", window, "-L", "2"]),
    l2_long: "",
    r2: tmux(["resize-pane", "-t", window, "-R", "2"]),
    r2_long: "",
    square: tmux(["resize-pane", "-Z", "-t", window]),
    square_long: "",
    share: tmux(["new-window", "-t", session]),
    share_long: "",
    options: tmux(["select-layout", "-t", window, "tiled"]),
    options_long: "",
    cross: tmux(["display-message", "-t", window, "bettermux"]),
    cross_long: "",
    circle: tmux(["copy-mode", "-t", window]),
    circle_long: "",
    triangle: tmux(["split-window", "-h", "-t", window]),
    triangle_long: "",
    l3: tmux(["last-window", "-t", session]),
    l3_long: "",
    r3: "",
    r3_long: "",
    ps: "profile:next",
    ps_long: "",
    touchpad: tmux(["copy-mode", "-t", window]),
    touchpad_long: "",
    mute: "mic:toggle",
    mute_long: "",
    l2_full: "",
    l2_full_long: "",
    r2_full: "",
    r2_full_long: "",
    dpad_up: tmux(["select-pane", "-t", window, "-U"]),
    dpad_up_long: "",
    dpad_down: tmux(["select-pane", "-t", window, "-D"]),
    dpad_down_long: "",
    dpad_left: tmux(["select-pane", "-t", window, "-L"]),
    dpad_left_long: "",
    dpad_right: tmux(["select-pane", "-t", window, "-R"]),
    dpad_right_long: "",
  };
}

/** True when `value` contains an unpaired UTF-16 surrogate (not valid Unicode scalar text). */
export function hasUnpairedSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : -1;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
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
 * `\\`, `\"`, `\b`, `\t`, `\n`, `\f`, `\r` and `\uXXXX` escapes. Throws on
 * unpaired UTF-16 surrogates, which cannot round-trip through TOML/UTF-8.
 */
export function tomlString(value: string): string {
  if (hasUnpairedSurrogate(value)) {
    throw new Error("TOML string contains an unpaired UTF-16 surrogate");
  }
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

const UNSHIFTED_SINGLE_CHARS = ";[]\\'/-=,.`";
const SHIFTED_SINGLE_SYMBOLS: Record<string, string> = {
  "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8",
  "(": "9", ")": "0", "{": "[", "}": "]", "|": "\\", ":": ";", '"': "'", "<": ",",
  ">": ".", "?": "/", "_": "-", "+": "=", "~": "`",
};

/**
 * Convert tmux prefix notation (`C-Space`, `C-b`, `M-C-a`, `M-&`) to omegag
 * plus notation accepted by both Rust `keys::parse_combo` and
 * `parseOmegaGCombo`. Implicit Shift from uppercase/shifted single characters
 * is expanded explicitly (`M-A` -> `Alt+Shift+a`, `S-&` -> `Shift+7`).
 */
function convertTmuxPrefix(rawPrefix: string): PrefixConversion {
  const raw = trimOmegaGWhitespace(rawPrefix);
  if (raw === "" || raw.toLowerCase() === "none") return { value: null };
  // Already omegag/plus notation such as "Ctrl+B", "Ctrl+Space" or "b+Ctrl".
  if (raw.includes("+")) {
    return parseOmegaGCombo(raw) === null
      ? { value: null, error: `unsupported tmux prefix "${rawPrefix}"` }
      : { value: raw };
  }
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
    converted = rest;
  } else {
    const chars = Array.from(rest);
    let keyToken = rest;
    let needsShift = false;
    if (chars.length === 1) {
      const c = chars[0]!;
      const ctrl = mods.includes("Ctrl");
      if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9")) {
        keyToken = c;
      } else if (ctrl && c >= "A" && c <= "Z") {
        // omegag tmux_ctrl_key lowercases ASCII letters (no implicit Shift);
        // keep the legacy emitted casing, which parses to the same key.
        keyToken = c;
      } else if (UNSHIFTED_SINGLE_CHARS.includes(c)) {
        keyToken = c;
      } else if (ctrl) {
        // C- with shifted symbols/non-ASCII is rejected by omegag tmux_ctrl_key.
        return { value: null, error: `unsupported tmux prefix "${rawPrefix}"` };
      } else if (c >= "A" && c <= "Z") {
        keyToken = c.toLowerCase();
        needsShift = true;
      } else if (SHIFTED_SINGLE_SYMBOLS[c] !== undefined) {
        keyToken = SHIFTED_SINGLE_SYMBOLS[c]!;
        needsShift = true;
      } else {
        return { value: null, error: `unsupported tmux prefix "${rawPrefix}"` };
      }
    }
    const tokens = [...mods];
    if (needsShift && !tokens.includes("Shift")) tokens.push("Shift");
    tokens.push(keyToken);
    converted = tokens.join("+");
  }
  if (parseOmegaGCombo(converted) === null) {
    return { value: null, error: `unsupported tmux prefix "${rawPrefix}"` };
  }
  return { value: converted };
}

function invalidTargetReason(value: unknown): string | null {
  if (typeof value !== "string") return "must be a string";
  if (value === "") return "must not be empty";
  if (value.includes("\0")) return "must not contain NUL";
  if (hasUnpairedSurrogate(value)) return "must not contain unpaired UTF-16 surrogates";
  return null;
}

/**
 * Emit a complete omegag TOML config from bettermux options.
 *
 * Deterministic ordering: top-level scalars first (`profiles`,
 * `long_press_ms`), then `[buttons]` (all 42 keys, paired base/`_long`),
 * `[tmux]`, `[lightbar]`, `[stick_mouse]`, `[scroll]`, `[touchpad]`, `[gyro]`.
 * The returned `toml` always ends with exactly one newline; `warnings` lists
 * dropped, clamped or reverted options.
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

  let longPressMs = OMEGAG_LONG_PRESS_MS;
  if (options.longPressMs !== undefined) {
    const value = options.longPressMs;
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= Number.MAX_SAFE_INTEGER
    ) {
      longPressMs = value === 0 ? 0 : value;
    } else {
      warnings.push(
        `long_press_ms must be an integer 0..${Number.MAX_SAFE_INTEGER}; using ${OMEGAG_LONG_PRESS_MS}`,
      );
    }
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

  let touchpadEnabled = false;
  if (options.touchpad?.enabled !== undefined) {
    const enabled = options.touchpad.enabled;
    if (typeof enabled === "boolean") {
      touchpadEnabled = enabled;
    } else {
      warnings.push(`invalid touchpad enabled "${String(enabled)}"; using false`);
    }
  }
  let touchpadSensitivity = 1.0;
  if (options.touchpad?.sensitivity !== undefined) {
    const sensitivity = options.touchpad.sensitivity;
    if (typeof sensitivity === "number" && Number.isFinite(sensitivity) && sensitivity > 0) {
      touchpadSensitivity = sensitivity;
    } else {
      warnings.push(`invalid touchpad sensitivity "${String(sensitivity)}"; using 1.0`);
    }
  }
  let touchpadAcceleration = true;
  if (options.touchpad?.acceleration !== undefined) {
    const acceleration = options.touchpad.acceleration;
    if (typeof acceleration === "boolean") {
      touchpadAcceleration = acceleration;
    } else {
      warnings.push(`invalid touchpad acceleration "${String(acceleration)}"; using true`);
    }
  }

  let gyroEnabled = OMEGAG_DEFAULT_GYRO.enabled;
  if (options.gyro?.enabled !== undefined) {
    if (typeof options.gyro.enabled === "boolean") {
      gyroEnabled = options.gyro.enabled;
    } else {
      warnings.push(`invalid gyro enabled "${String(options.gyro.enabled)}"; using false`);
    }
  }
  let gyroSensitivity = OMEGAG_DEFAULT_GYRO.sensitivity;
  if (options.gyro?.sensitivity !== undefined) {
    const sensitivity = options.gyro.sensitivity;
    if (typeof sensitivity === "number" && Number.isFinite(sensitivity) && sensitivity > 0) {
      gyroSensitivity = sensitivity;
    } else {
      warnings.push(`invalid gyro sensitivity "${String(sensitivity)}"; using 12.0`);
    }
  }
  let gyroDeadZone = OMEGAG_DEFAULT_GYRO.deadZone;
  if (options.gyro?.deadZone !== undefined) {
    const deadZone = options.gyro.deadZone;
    if (typeof deadZone === "number" && Number.isFinite(deadZone) && deadZone >= 0) {
      gyroDeadZone = deadZone;
    } else {
      warnings.push(`invalid gyro dead_zone "${String(deadZone)}"; using 1.5`);
    }
  }
  let gyroActivate = OMEGAG_DEFAULT_GYRO.activate;
  if (options.gyro?.activate !== undefined) {
    const activate = options.gyro.activate;
    const canonical =
      typeof activate === "string" ? OMEGAG_BUTTON_CONTROL_LOOKUP[activate.toLowerCase()] : undefined;
    if (
      typeof activate === "string" &&
      (activate === "" || canonical === true)
    ) {
      // omegag's Control::from_name lowercases ASCII control names.
      gyroActivate = activate === "" ? "" : activate.toLowerCase();
    } else {
      warnings.push(`invalid gyro activate "${String(activate)}"; using ""`);
    }
  }
  let gyroInvertX = OMEGAG_DEFAULT_GYRO.invertX;
  if (options.gyro?.invertX !== undefined) {
    if (typeof options.gyro.invertX === "boolean") {
      gyroInvertX = options.gyro.invertX;
    } else {
      warnings.push(`invalid gyro invert_x "${String(options.gyro.invertX)}"; using false`);
    }
  }
  let gyroInvertY = OMEGAG_DEFAULT_GYRO.invertY;
  if (options.gyro?.invertY !== undefined) {
    if (typeof options.gyro.invertY === "boolean") {
      gyroInvertY = options.gyro.invertY;
    } else {
      warnings.push(`invalid gyro invert_y "${String(options.gyro.invertY)}"; using false`);
    }
  }

  let session = BETTERMUX_WINDOW_WILDCARD;
  if (options.session !== undefined && options.session !== null) {
    const reason = invalidTargetReason(options.session);
    if (reason === null) {
      session = options.session;
    } else {
      warnings.push(
        `invalid session target ${JSON.stringify(options.session)} (${reason}); using "${BETTERMUX_WINDOW_WILDCARD}"`,
      );
    }
  }
  let window = `${session}:0`;
  if (options.window !== undefined && options.window !== null) {
    const reason = invalidTargetReason(options.window);
    if (reason === null) {
      window = options.window;
    } else {
      warnings.push(
        `invalid window target ${JSON.stringify(options.window)} (${reason}); using "${window}"`,
      );
    }
  }

  const defaults = defaultButtons(session, window);
  const buttons: Record<string, string> = { ...defaults };
  const overridden = new Set<string>();
  for (const [key, value] of Object.entries(options.buttons ?? {})) {
    if (OMEGAG_BUTTON_KEY_LOOKUP[key] !== true) {
      warnings.push(`unknown button key "${key}" ignored`);
      continue;
    }
    if (typeof value !== "string") {
      warnings.push(`button "${key}" value must be a string; ignored`);
      continue;
    }
    buttons[key] = value;
    overridden.add(key);
  }

  // Validate every non-empty button after assembly (fixed paired order).
  for (const control of OMEGAG_BUTTON_CONTROLS) {
    for (const key of [control, `${control}_long`]) {
      const value = buttons[key]!;
      if (value === "") continue;
      const actionCheck = validateOmegaGAction(value);
      const hasSurrogate = hasUnpairedSurrogate(value);
      const hasNul = value.includes("\0");
      if (actionCheck.ok && !hasSurrogate && !hasNul) continue;
      const reason = !actionCheck.ok
        ? actionCheck.error ?? "invalid action"
        : hasSurrogate
          ? "contains an unpaired UTF-16 surrogate"
          : "must not contain NUL";
      if (!overridden.has(key)) {
        warnings.push(
          `invalid default button "${key}" action ${JSON.stringify(value)}: ${reason}; clearing`,
        );
        buttons[key] = "";
        continue;
      }
      if (key.endsWith("_long")) {
        // omegag discards the base mapping when `_long` fails to resolve.
        warnings.push(
          `invalid button "${key}" action ${JSON.stringify(value)}: ${reason}; clearing`,
        );
        buttons[key] = "";
      } else {
        warnings.push(
          `invalid button "${key}" action ${JSON.stringify(value)}: ${reason}; using default`,
        );
        buttons[key] = defaults[key] ?? "";
      }
    }
  }

  // Enforce omegag `_long` rules: clear any long action omegag would ignore
  // (and never leave an invalid `_long` that would drop the base mapping).
  for (const control of OMEGAG_BUTTON_CONTROLS) {
    const longKey = `${control}_long`;
    const longValue = buttons[longKey]!;
    if (longValue === "") continue;
    const longCheck = validateOmegaGAction(longValue);
    if (!longCheck.ok || hasUnpairedSurrogate(longValue) || longValue.includes("\0")) {
      warnings.push(
        `invalid button "${longKey}" action ${JSON.stringify(longValue)}; clearing`,
      );
      buttons[longKey] = "";
      continue;
    }
    const baseValue = buttons[control]!;
    const baseKind = baseValue === "" ? "empty" : validateOmegaGAction(baseValue).kind;
    if (baseKind === "hold" || baseKind === "repeat") {
      warnings.push(
        `button "${longKey}" ignored for hold:/repeat: base mapping; clearing`,
      );
      buttons[longKey] = "";
      continue;
    }
    if (
      longCheck.kind === "hold" ||
      longCheck.kind === "repeat" ||
      longCheck.kind === "profile"
    ) {
      warnings.push(
        `button "${longKey}" ignored: _long requires a fire-once or mouse mapping; clearing`,
      );
      buttons[longKey] = "";
    }
  }

  const lines: string[] = [];
  lines.push(`profiles = ${profiles}`);
  lines.push(`long_press_ms = ${longPressMs}`);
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
  lines.push(`acceleration = ${touchpadAcceleration ? "true" : "false"}`);
  lines.push("");
  lines.push("[gyro]");
  lines.push(`enabled = ${gyroEnabled ? "true" : "false"}`);
  lines.push(`sensitivity = ${tomlFloat(gyroSensitivity)}`);
  lines.push(`dead_zone = ${tomlFloat(gyroDeadZone)}`);
  lines.push(`activate = ${tomlString(gyroActivate)}`);
  lines.push(`invert_x = ${gyroInvertX ? "true" : "false"}`);
  lines.push(`invert_y = ${gyroInvertY ? "true" : "false"}`);
  lines.push("");

  return { toml: lines.join("\n"), warnings };
}

// ---------------------------------------------------------------------------
// Pure schema validator for emitted omegag config.toml (config.rs)
// ---------------------------------------------------------------------------

const OMEGAG_TOP_LEVEL_KEYS: Readonly<Record<string, true>> = {
  profiles: true,
  long_press_ms: true,
  profile_lightbar: true,
  lightbar: true,
  scroll: true,
  stick_mouse: true,
  touchpad: true,
  buttons: true,
  profile_1: true,
  profile_2: true,
  profile_3: true,
  profile_4: true,
  rumble: true,
  gyro: true,
  tmux: true,
  launchers: true,
  codex_micro: true,
  voice: true,
};

const OMEGAG_LIGHTBAR_KEYS: Readonly<Record<string, true>> = { r: true, g: true, b: true };
const OMEGAG_STICK_MOUSE_KEYS: Readonly<Record<string, true>> = {
  enabled: true,
  sensitivity: true,
  dead_zone: true,
};
const OMEGAG_SCROLL_KEYS: Readonly<Record<string, true>> = {
  dead_zone: true,
  sensitivity: true,
  horizontal: true,
};
const OMEGAG_TOUCHPAD_KEYS: Readonly<Record<string, true>> = {
  enabled: true,
  sensitivity: true,
  acceleration: true,
};
const OMEGAG_GYRO_KEYS: Readonly<Record<string, true>> = {
  enabled: true,
  sensitivity: true,
  dead_zone: true,
  activate: true,
  invert_x: true,
  invert_y: true,
};
const OMEGAG_TMUX_KEYS: Readonly<Record<string, true>> = {
  auto_detect: true,
  prefix: true,
};
const OMEGAG_RUMBLE_KEYS: Readonly<Record<string, true>> = {
  on_profile_switch: true,
};
const OMEGAG_LAUNCHER_KEYS: Readonly<Record<string, true>> = {
  text: true,
  enter: true,
};
const OMEGAG_VOICE_KEYS: Readonly<Record<string, true>> = {
  app_command: true,
};

const OMEGAG_CODEX_MICRO_TYPES: Readonly<Record<string, string>> = {
  enabled: "bool",
  demo_mode: "bool",
  codex_executable: "string",
  cwd: "string",
  request_timeout_ms: "u64",
  reconnect_min_ms: "u64",
  reconnect_max_ms: "u64",
  composer_limit: "usize",
  voice_argv: "string[]",
  voice_timeout_ms: "u64",
  voice_output_limit: "usize",
  brightness: "u8",
  inactivity_seconds: "u64",
  analog_dead_zone: "u8",
  analog_hysteresis: "u8",
  source_policy: "string",
  custom_order: "string[]",
  commands: "string-map",
  skills: "string-map",
  cardinal_actions: "string-map",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Validate a parsed omegag config object against the emitted-config shape of
 * `config.rs`. Pure: never throws for arbitrary input shapes.
 */
export function validateOmegaGConfigObject(parsed: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const fail = (message: string): void => {
    errors.push(message);
  };
  if (!isPlainObject(parsed)) {
    return { ok: false, errors: ["config must be a TOML table/object"] };
  }

  for (const key of Object.keys(parsed)) {
    if (OMEGAG_TOP_LEVEL_KEYS[key] !== true) fail(`unknown top-level key "${key}"`);
  }

  if (!hasOwn(parsed, "profiles")) fail("profiles is required");
  else if (!isIntInRange(parsed.profiles, 1, 5)) fail("profiles must be an integer 1..5");

  if (!hasOwn(parsed, "long_press_ms")) fail("long_press_ms is required");
  else if (
    typeof parsed.long_press_ms !== "number" ||
    !Number.isInteger(parsed.long_press_ms) ||
    parsed.long_press_ms < 0
  ) {
    fail("long_press_ms must be an integer >= 0");
  }

  if (hasOwn(parsed, "profile_lightbar")) {
    const value = parsed.profile_lightbar;
    if (!Array.isArray(value)) {
      fail("profile_lightbar must be an array of [u8, u8, u8] triples");
    } else {
      value.forEach((triple, index) => {
        if (
          !Array.isArray(triple) ||
          triple.length !== 3 ||
          !triple.every((channel) => isIntInRange(channel, 0, 255))
        ) {
          fail(`profile_lightbar[${index}] must be [u8, u8, u8]`);
        }
      });
    }
  }

  const checkTable = (
    name: string,
    required: boolean,
    allowed: Readonly<Record<string, true>>,
  ): Record<string, unknown> | null => {
    if (!hasOwn(parsed, name)) {
      if (required) fail(`missing [${name}] table`);
      return null;
    }
    const value = parsed[name];
    if (!isPlainObject(value)) {
      fail(`[${name}] must be a table`);
      return null;
    }
    for (const key of Object.keys(value)) {
      if (allowed[key] !== true) fail(`unknown key "${key}" in [${name}]`);
    }
    return value;
  };

  const buttons = checkTable("buttons", true, OMEGAG_BUTTON_KEY_LOOKUP);
  if (buttons !== null) {
    for (const key of OMEGAG_BUTTON_KEYS) {
      if (!hasOwn(buttons, key)) fail(`buttons.${key} is required`);
      else if (typeof buttons[key] !== "string") fail(`buttons.${key} must be a string`);
    }
  }

  const lightbar = checkTable("lightbar", true, OMEGAG_LIGHTBAR_KEYS);
  if (lightbar !== null) {
    for (const channel of ["r", "g", "b"]) {
      if (!hasOwn(lightbar, channel)) fail(`lightbar.${channel} is required`);
      else if (!isIntInRange(lightbar[channel], 0, 255)) {
        fail(`lightbar.${channel} must be an integer 0..255`);
      }
    }
  }

  const stickMouse = checkTable("stick_mouse", true, OMEGAG_STICK_MOUSE_KEYS);
  if (stickMouse !== null) {
    if (!hasOwn(stickMouse, "enabled")) fail("stick_mouse.enabled is required");
    else if (typeof stickMouse.enabled !== "boolean") fail("stick_mouse.enabled must be a boolean");
    if (!hasOwn(stickMouse, "sensitivity")) fail("stick_mouse.sensitivity is required");
    else if (!isFiniteNumber(stickMouse.sensitivity)) {
      fail("stick_mouse.sensitivity must be a finite number");
    }
    if (!hasOwn(stickMouse, "dead_zone")) fail("stick_mouse.dead_zone is required");
    else if (!isIntInRange(stickMouse.dead_zone, 0, 255)) {
      fail("stick_mouse.dead_zone must be an integer 0..255");
    }
  }

  const scroll = checkTable("scroll", true, OMEGAG_SCROLL_KEYS);
  if (scroll !== null) {
    if (!hasOwn(scroll, "dead_zone")) fail("scroll.dead_zone is required");
    else if (!isIntInRange(scroll.dead_zone, 0, 255)) {
      fail("scroll.dead_zone must be an integer 0..255");
    }
    if (!hasOwn(scroll, "sensitivity")) fail("scroll.sensitivity is required");
    else if (!isFiniteNumber(scroll.sensitivity)) {
      fail("scroll.sensitivity must be a finite number");
    }
    if (!hasOwn(scroll, "horizontal")) fail("scroll.horizontal is required");
    else if (typeof scroll.horizontal !== "boolean") {
      fail("scroll.horizontal must be a boolean");
    }
  }

  const touchpad = checkTable("touchpad", true, OMEGAG_TOUCHPAD_KEYS);
  if (touchpad !== null) {
    if (!hasOwn(touchpad, "enabled")) fail("touchpad.enabled is required");
    else if (typeof touchpad.enabled !== "boolean") fail("touchpad.enabled must be a boolean");
    if (!hasOwn(touchpad, "sensitivity")) fail("touchpad.sensitivity is required");
    else if (!isFiniteNumber(touchpad.sensitivity)) {
      fail("touchpad.sensitivity must be a finite number");
    }
    if (!hasOwn(touchpad, "acceleration")) fail("touchpad.acceleration is required");
    else if (typeof touchpad.acceleration !== "boolean") {
      fail("touchpad.acceleration must be a boolean");
    }
  }

  const gyro = checkTable("gyro", true, OMEGAG_GYRO_KEYS);
  if (gyro !== null) {
    if (!hasOwn(gyro, "enabled")) fail("gyro.enabled is required");
    else if (typeof gyro.enabled !== "boolean") fail("gyro.enabled must be a boolean");
    if (!hasOwn(gyro, "sensitivity")) fail("gyro.sensitivity is required");
    else if (!isFiniteNumber(gyro.sensitivity)) {
      fail("gyro.sensitivity must be a finite number");
    }
    if (!hasOwn(gyro, "dead_zone")) fail("gyro.dead_zone is required");
    else if (!isFiniteNumber(gyro.dead_zone)) {
      fail("gyro.dead_zone must be a finite number");
    }
    if (!hasOwn(gyro, "activate")) fail("gyro.activate is required");
    else if (typeof gyro.activate !== "string") fail("gyro.activate must be a string");
    if (!hasOwn(gyro, "invert_x")) fail("gyro.invert_x is required");
    else if (typeof gyro.invert_x !== "boolean") fail("gyro.invert_x must be a boolean");
    if (!hasOwn(gyro, "invert_y")) fail("gyro.invert_y is required");
    else if (typeof gyro.invert_y !== "boolean") fail("gyro.invert_y must be a boolean");
  }

  const tmux = checkTable("tmux", true, OMEGAG_TMUX_KEYS);
  if (tmux !== null) {
    if (!hasOwn(tmux, "auto_detect")) fail("tmux.auto_detect is required");
    else if (typeof tmux.auto_detect !== "boolean") {
      fail("tmux.auto_detect must be a boolean");
    }
    if (hasOwn(tmux, "prefix") && typeof tmux.prefix !== "string") {
      fail("tmux.prefix must be a string");
    }
  }

  for (const name of ["profile_1", "profile_2", "profile_3", "profile_4"]) {
    if (!hasOwn(parsed, name)) continue;
    const value = parsed[name];
    if (!isPlainObject(value)) {
      fail(`[${name}] must be a table`);
      continue;
    }
    for (const [key, entry] of Object.entries(value)) {
      if (OMEGAG_BUTTON_KEY_LOOKUP[key] !== true) {
        fail(`unknown key "${key}" in [${name}]`);
      } else if (typeof entry !== "string") {
        fail(`${name}.${key} must be a string`);
      }
    }
  }

  if (hasOwn(parsed, "rumble")) {
    const rumble = parsed.rumble;
    if (!isPlainObject(rumble)) fail("[rumble] must be a table");
    else {
      for (const key of Object.keys(rumble)) {
        if (OMEGAG_RUMBLE_KEYS[key] !== true) fail(`unknown key "${key}" in [rumble]`);
      }
      if (hasOwn(rumble, "on_profile_switch") && typeof rumble.on_profile_switch !== "boolean") {
        fail("rumble.on_profile_switch must be a boolean");
      }
    }
  }

  if (hasOwn(parsed, "launchers")) {
    const launchers = parsed.launchers;
    if (!isPlainObject(launchers)) fail("[launchers] must be a table");
    else {
      for (const [name, entry] of Object.entries(launchers)) {
        if (!isPlainObject(entry)) {
          fail(`[launchers.${name}] must be a table`);
          continue;
        }
        for (const key of Object.keys(entry)) {
          if (OMEGAG_LAUNCHER_KEYS[key] !== true) {
            fail(`unknown key "${key}" in [launchers.${name}]`);
          }
        }
        if (hasOwn(entry, "text") && typeof entry.text !== "string") {
          fail(`launchers.${name}.text must be a string`);
        }
        if (hasOwn(entry, "enter") && typeof entry.enter !== "boolean") {
          fail(`launchers.${name}.enter must be a boolean`);
        }
      }
    }
  }

  if (hasOwn(parsed, "voice")) {
    const voice = parsed.voice;
    if (!isPlainObject(voice)) fail("[voice] must be a table");
    else {
      for (const key of Object.keys(voice)) {
        if (OMEGAG_VOICE_KEYS[key] !== true) fail(`unknown key "${key}" in [voice]`);
      }
      if (hasOwn(voice, "app_command") && typeof voice.app_command !== "string") {
        fail("voice.app_command must be a string");
      }
    }
  }

  if (hasOwn(parsed, "codex_micro")) {
    const codex = parsed.codex_micro;
    if (!isPlainObject(codex)) fail("[codex_micro] must be a table");
    else {
      for (const [key, value] of Object.entries(codex)) {
        const kind = Object.prototype.hasOwnProperty.call(OMEGAG_CODEX_MICRO_TYPES, key)
          ? OMEGAG_CODEX_MICRO_TYPES[key]
          : undefined;
        if (kind === undefined) {
          fail(`unknown key "${key}" in [codex_micro]`);
        } else if (kind === "bool") {
          if (typeof value !== "boolean") fail(`codex_micro.${key} must be a boolean`);
        } else if (kind === "string") {
          if (typeof value !== "string") fail(`codex_micro.${key} must be a string`);
        } else if (kind === "u64" || kind === "usize") {
          if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
            fail(`codex_micro.${key} must be a non-negative integer`);
          }
        } else if (kind === "u8") {
          if (!isIntInRange(value, 0, 255)) {
            fail(`codex_micro.${key} must be an integer 0..255`);
          }
        } else if (kind === "string[]") {
          if (!isStringArray(value)) fail(`codex_micro.${key} must be an array of strings`);
        } else if (kind === "string-map") {
          if (
            !isPlainObject(value) ||
            !Object.values(value).every((entry) => typeof entry === "string")
          ) {
            fail(`codex_micro.${key} must be a map of strings`);
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
