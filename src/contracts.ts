/**
 * Shared data contracts for the ufotmux / bettermux slices.
 *
 * Owned by the parent (integration layer). Slices may import these TYPES and
 * plain values; no slice may edit this file. All slice modules take/return the
 * plain JSON-shaped values below so slices stay independently testable and the
 * parent wires them in src/cli.ts.
 */

// ---------------------------------------------------------------------------
// tmux probe + capabilities
// ---------------------------------------------------------------------------

export interface TmuxVersion {
  raw: string;
  major: number;
  minor: number;
  patch: number;
}

/** Raw sections captured from one tmux binary/server (`-f /dev/null`, isolated socket). */
export interface TmuxProbeRaw {
  version: string;
  optionsGlobal: string;
  optionsWindow: string;
  optionsServer: string;
  commands: string;
  listKeys: string;
  /** hex of DECRQSS `DCS $ q SP q ST` reply, "" when no reply (tmux 3.4). */
  decrqssReplyHex: string;
  /** hex of DECRQM `CSI ? 12 $ p` reply, "" when no reply (tmux 3.4). */
  decrqm12ReplyHex: string;
  prefix?: string | null;
  prefix2?: string | null;
}

export const TMUX_FACET_NAMES = [
  "cursor_query",
  "decrqm_cursor_blink",
  "prompt_cursor_options",
  "prompt_command_cursor_colour",
  "floating_panes",
  "copy_mode_line_numbers",
  "move_table",
  "extended_keys_format",
  "theme_colors",
  "style_fill",
  "mouse_default_on",
] as const;

export type TmuxFacetName = (typeof TMUX_FACET_NAMES)[number];

export interface TmuxFacet {
  supported: boolean;
  evidence: string[];
}

export interface BindingSummary {
  table: string;
  key: string;
  canonicalKey: string | null;
  command: string;
  repeat: boolean;
}

export interface DictionarySummary {
  version: string;
  prefix: string | null;
  prefix2: string | null;
  bindings: BindingSummary[];
  /** table name -> number of parseable bindings in that table. */
  tables: Record<string, number>;
  bindingErrors: number;
  issueCount: number;
  hasMoveTable: boolean;
}

export interface TmuxCapabilities {
  tmux: { version: TmuxVersion; bin: string | null };
  facets: Record<TmuxFacetName, TmuxFacet> & Record<string, TmuxFacet>;
  options: { session: string[]; window: string[]; server: string[] };
  commands: string[];
  dictionary: DictionarySummary;
  probes: {
    decrqss: { replied: boolean; cursorStyle: number | null; replyHex: string };
    decrqm12: { replied: boolean; blink: "blink" | "steady" | null; replyHex: string };
  };
}

export interface OptionLineResult {
  lines: string[];
  skipped: { name: string; reason: string }[];
}

// ---------------------------------------------------------------------------
// theme (rosebuttonxxt colour core + PNG pixels)
// ---------------------------------------------------------------------------

export interface ThemeColor {
  hex6: string;
  rgb: [number, number, number];
  /** tmux notation `colourN` (nearest xterm-256, 16..255). */
  tmuxColour: string;
  /** tmux truecolor style token `fg=#rrggbb`. */
  tmuxRgb: string;
}

export interface ThemeRoles {
  bg: ThemeColor;
  fg: ThemeColor;
  accent: ThemeColor;
  muted: ThemeColor;
  alert: ThemeColor;
}

export interface ThemeModel {
  source: string;
  base: ThemeColor;
  roles: ThemeRoles;
  contrast: { fgOnBg: string; accentOnBg: string };
}

export interface ThemeEmitResult {
  lines: string[];
  skipped: { name: string; reason: string }[];
}

// ---------------------------------------------------------------------------
// bootstrap config
// ---------------------------------------------------------------------------

export interface BindingPlan {
  entryKey: string;
  tableName: string;
  lines: string[];
  conflicts: { key: string; command: string }[];
  skipped: { key: string; reason: string }[];
}

export interface BetterMuxConfigInput {
  capabilities: TmuxCapabilities;
  dictionary: DictionarySummary;
  /** Output of the theme emitter (parent supplies). */
  themeLines?: string[];
  /** Output of the tmux option gating emitter (parent supplies). */
  optionLines?: string[];
  /** Emitter-level skipped options merged into `BetterMuxConfig.skipped`. */
  skipped?: { name: string; reason: string }[];
  entryKey?: string;
  tableName?: string;
}

export interface BetterMuxConfig {
  conf: string;
  lines: string[];
  conflicts: { key: string; command: string }[];
  skipped: { name: string; reason: string }[];
}

export interface InstallResult {
  ok: boolean;
  applied: string[];
  errors: string[];
}

// ---------------------------------------------------------------------------
// spatial (DualSense decode + geometry)
// ---------------------------------------------------------------------------

export interface SpatialStick {
  dir: string;
  magnitude: number;
  x: number;
  y: number;
}

export interface SpatialTouch {
  slot: number;
  id: number;
  raw_x: number;
  raw_y: number;
  norm_x: number;
  norm_y: number;
  cell_x: number;
  cell_y: number;
  zone: string;
}

export interface SpatialSnapshot {
  window_ms: number;
  transport: string;
  rate_hz: number;
  reports: number;
  pose: { pitch_deg: number; roll_deg: number; tilt: string };
  nav: string;
  dpad: string;
  sticks: { left: SpatialStick; right: SpatialStick };
  touches: SpatialTouch[];
  /** Active decoded control names (DualSense control ids, e.g. "face.bottom"). */
  buttons: string[];
  battery: { percent: number; status: string } | null;
}

// ---------------------------------------------------------------------------
// spatial -> tmux actions
// ---------------------------------------------------------------------------

export interface TmuxAction {
  kind: "tmux-command";
  argv: string[];
  reason: string;
}

export interface SpatialActionPlan {
  actions: TmuxAction[];
  held: { source: string; value: string }[];
}

export interface SpatialActionTarget {
  session: string;
  window: string;
}

export interface PaneRect {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// omegag compatibility
// ---------------------------------------------------------------------------

export interface OmegaGConfigOptions {
  session?: string;
  window?: string;
  prefix?: string | null;
  theme?: ThemeModel | null;
  profiles?: number;
  longPressMs?: number;
  buttons?: Record<string, string>;
  touchpad?: { enabled?: boolean; sensitivity?: number; acceleration?: boolean };
  gyro?: {
    enabled?: boolean;
    sensitivity?: number;
    deadZone?: number;
    activate?: string;
    invertX?: boolean;
    invertY?: boolean;
  };
  lightbar?: [number, number, number] | null;
}

export interface OmegaGConfigResult {
  toml: string;
  warnings: string[];
}

export interface KeyCompatReport {
  accepted: string[];
  rejected: string[];
  mouse: string[];
}

// ---------------------------------------------------------------------------
// image generation verification
// ---------------------------------------------------------------------------

export interface ImageExpected {
  /** Target RGB triple, e.g. [255, 0, 0]. */
  color: [number, number, number];
  /** Max per-channel tolerance (default 32). */
  tolerance?: number;
  /** Sample point (default [512, 512]). */
  center?: [number, number];
  model?: string;
  prompt?: string;
}

export interface ImageCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ImageVerifyResult {
  ok: boolean;
  checks: ImageCheck[];
  metrics: {
    width?: number;
    height?: number;
    bytes?: number;
    sha256?: string;
    center?: [number, number, number, number];
    maxChannelDelta?: number;
    inToleranceFraction?: number;
    mean?: [number, number, number];
  };
}

// ---------------------------------------------------------------------------
// recursive self-improvement (autoresearch) verification
// ---------------------------------------------------------------------------

export interface AutoresearchSummary {
  outcome?: string;
  ompExitCode?: number;
  promptStatus?: string;
  promptCompleted?: boolean;
  guardFailedEver?: boolean;
  auditFailedEver?: boolean;
  outsideScope?: string[];
  baselineMetric?: number | null;
  bestMetric?: number | null;
  direction?: "lower" | "higher";
  [key: string]: unknown;
}

export interface AutoresearchVerdict {
  ok: boolean;
  improved: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}
