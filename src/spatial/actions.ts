/**
 * Pure spatial snapshot -> tmux action mapping for bettermux.
 *
 * No sibling-slice imports: inputs are the plain contracts from `src/contracts.ts`.
 * Every emitted command is valid in both tmux 3.4 and 3.7 and carries an explicit
 * `-t` target so detached execution (no client/TMUX context) is deterministic.
 * Forbidden 3.7-only surface: `new-pane`, `copy-mode -d/-S`, mirrored layouts.
 *
 * Target convention: `SpatialActionTarget.window` may be either a bare window index
 * (`"0"`) or an already-qualified window target (`"main:0"`). Pane and window
 * commands target `<session>:<window>`; geometry-resolved touch commands target the
 * unambiguous global pane id `%<id>`.
 */
import type {
  PaneRect,
  SpatialActionPlan,
  SpatialActionTarget,
  SpatialSnapshot,
  SpatialStick,
  TmuxAction,
} from "../contracts.ts";

export type TiltClass =
  | "flat"
  | "nose-up"
  | "nose-down"
  | "tilted-left"
  | "tilted-right"
  | "on-side"
  | "upside-down";

export type StickAxis = "up" | "down" | "left" | "right";

export interface StickActionOptions {
  inCopyMode?: boolean;
}

export interface TiltActionOptions {
  /** Tilt class emitted on the previous update; equal class suppresses repeat emits. */
  previousTiltClass?: string | null;
}

export interface TouchActionOptions {
  /** Live pane rectangles queried from tmux (`list-panes -F`); enables geometry resolution. */
  paneRects?: PaneRect[];
  /** Live window size (`#{window_width} #{window_height}`) for geometry resolution. */
  windowSize?: { width: number; height: number };
}

export interface SnapshotActionOptions extends TouchActionOptions {
  previousTiltClass?: string | null;
  inCopyMode?: boolean;
}

const STICK_DEADZONE = 0.2;


const TOUCH_ZONE_TOKENS: Readonly<Record<string, string | null>> = {
  "top-left": "{top-left}",
  top: "{top}",
  "top-right": "{top-right}",
  left: "{left}",
  center: null,
  right: "{right}",
  "bottom-left": "{bottom-left}",
  bottom: "{bottom}",
  "bottom-right": "{bottom-right}",
};

const TOUCH_ZONE_GRID: readonly (readonly string[])[] = [
  ["top-left", "top", "top-right"],
  ["left", "center", "right"],
  ["bottom-left", "bottom", "bottom-right"],
];

const RESIZE_FLAGS: Readonly<Record<StickAxis, string>> = {
  up: "-U",
  down: "-D",
  left: "-L",
  right: "-R",
};

const DIRECTION_VECTORS: Readonly<Record<string, readonly [number, number]>> = {
  none: [0, 0],
  up: [0, 1],
  "up-right": [1, 1],
  right: [1, 0],
  "down-right": [1, -1],
  down: [0, -1],
  "down-left": [-1, -1],
  left: [-1, 0],
  "up-left": [-1, 1],
};

const NAV_FLAGS: Readonly<Record<string, string>> = {
  up: "-U",
  "up-left": "-U",
  "up-right": "-U",
  down: "-D",
  "down-left": "-D",
  "down-right": "-D",
  left: "-L",
  right: "-R",
};

function navFlagFor(value: unknown): string | null {
  if (typeof value !== "string" || value === "none") return null;
  return Object.hasOwn(NAV_FLAGS, value) ? NAV_FLAGS[value]! : null;
}

const SAFE_ARG = /^[A-Za-z0-9_@%+=:.,\/-]+$/;

/** Quote one word inside a nested tmux command string (e.g. if-shell branches). */
function quoteTmuxWord(token: string): string {
  if (SAFE_ARG.test(token)) return token;
  // tmux expands $VAR inside double quotes; backslash-escape $, \, and ".
  return `"${token.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$")}"`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function makeAction(argv: string[], reason: string): TmuxAction {
  return { kind: "tmux-command", argv, reason };
}

/** Resolve `<session>:<window>` for pane and window commands, accepting a pre-qualified window. */
function paneWindow(target: SpatialActionTarget): string {
  return target.window.includes(":") ? target.window : `${target.session}:${target.window}`;
}

function resizeStep(magnitude: number): number {
  return clamp(Math.round(magnitude * 4), 1, 5);
}

/**
 * Single deterministic resize axis for a stick: requires `dir !== "none"` and
 * magnitude strictly above the 0.2 deadzone; dominant |x| vs |y| wins, ties go to x.
 */
export function classifyStickAxis(stick: SpatialStick): StickAxis | null {
  if (!stick || stick.dir === "none") return null;
  if (!Number.isFinite(stick.magnitude) || stick.magnitude <= STICK_DEADZONE) return null;
  let x = Number.isFinite(stick.x) ? stick.x : 0;
  let y = Number.isFinite(stick.y) ? stick.y : 0;
  if (x === 0 && y === 0) {
    const vector = Object.hasOwn(DIRECTION_VECTORS, stick.dir) ? DIRECTION_VECTORS[stick.dir]! : [0, 0];
    x = vector[0];
    y = vector[1];
  }
  if (x === 0 && y === 0) return null;
  if (Math.abs(x) >= Math.abs(y)) {
    if (x > 0) return "right";
    if (x < 0) return "left";
    return y > 0 ? "up" : y < 0 ? "down" : null;
  }
  return y > 0 ? "up" : y < 0 ? "down" : null;
}

/**
 * Nav/dpad focus movement: `select-pane -t <win> -U|-D|-L|-R`.
 * Diagonals are vertical-priority (`up-*` → -U, `down-*` → -D). None when both
 * fields are none/unknown.
 */
export function mapNavAction(snapshot: SpatialSnapshot, target: SpatialActionTarget): TmuxAction | null {
  const dpad = typeof snapshot.dpad === "string" ? snapshot.dpad : "";
  const source = navFlagFor(dpad) !== null ? dpad : snapshot.nav;
  if (typeof source !== "string" || source === "none") return null;
  const flag = navFlagFor(source);
  if (flag === null) return null;
  return makeAction(["select-pane", "-t", paneWindow(target), flag], `nav ${source} -> select-pane ${flag}`);
}

interface StickEntry {
  action: TmuxAction;
  held: { source: string; value: string };
}

function stickEntries(
  snapshot: SpatialSnapshot,
  target: SpatialActionTarget,
  opts: StickActionOptions = {},
): StickEntry[] {
  const entries: StickEntry[] = [];
  const win = paneWindow(target);
  const buttons = new Set(snapshot.buttons ?? []);
  const leftShoulder =
    buttons.has("shoulder.l1") || buttons.has("shoulder.r1") || buttons.has("l1") || buttons.has("r1");

  const left = snapshot.sticks?.left;
  if (left !== undefined && leftShoulder) {
    const axis = classifyStickAxis(left);
    if (axis !== null) {
      const flag = RESIZE_FLAGS[axis];
      const step = resizeStep(left.magnitude);
      entries.push({
        action: makeAction(
          ["resize-pane", "-t", win, flag, String(step)],
          `stick.left ${axis} -> resize-pane ${flag} ${step}`,
        ),
        held: { source: "stick.left", value: axis },
      });
    }
  }

  const right = snapshot.sticks?.right;
  if (right !== undefined) {
    const axis = classifyStickAxis(right);
    if (axis !== null) {
      if (opts.inCopyMode === true) {
        if (axis === "up" || axis === "down") {
          const scroll = axis === "up" ? "scroll-up" : "scroll-down";
          entries.push({
            action: makeAction(
              ["send-keys", "-X", "-t", win, scroll],
              `stick.right ${axis} in copy-mode -> ${scroll}`,
            ),
            held: { source: "stick.right", value: axis },
          });
        }
      } else {
        const flag = RESIZE_FLAGS[axis];
        const step = resizeStep(right.magnitude);
        entries.push({
          action: makeAction(
            ["resize-pane", "-t", win, flag, String(step)],
            `stick.right ${axis} -> resize-pane ${flag} ${step}`,
          ),
          held: { source: "stick.right", value: axis },
        });
      }
    }
  }
  return entries;
}

/**
 * Continuous stick actions (deterministic order: left then right).
 * Left stick resizes only while a shoulder button (`shoulder.l1`/`shoulder.r1`) is held.
 * Right stick resizes normally, or scrolls in copy mode (vertical axes only).
 * Deadzone: no action when dir is none or magnitude <= 0.2. `step = clamp(round(mag*4),1,5)`.
 */
export function mapStickActions(
  snapshot: SpatialSnapshot,
  target: SpatialActionTarget,
  opts: StickActionOptions = {},
): TmuxAction[] {
  return stickEntries(snapshot, target, opts).map((entry) => entry.action);
}

function tiltClassFromWords(raw: string): TiltClass | null {
  const tilt = raw.trim().toLowerCase();
  if (tilt === "") return null;
  if (tilt.startsWith("upside down") || tilt.startsWith("upside-down")) return "upside-down";
  if (tilt.startsWith("flat face up") || tilt === "flat") return "flat";
  if (tilt.startsWith("nose up") || tilt.startsWith("nose-up")) return "nose-up";
  if (tilt.startsWith("nose down") || tilt.startsWith("nose-down")) return "nose-down";
  if (tilt.startsWith("tilted left") || tilt.startsWith("tilted-left")) return "tilted-left";
  if (tilt.startsWith("tilted right") || tilt.startsWith("tilted-right")) return "tilted-right";
  if (tilt.startsWith("on its side") || tilt.startsWith("on-side")) return "on-side";
  return null;
}

/**
 * Angle-only tilt classification mirroring rosebutton-agent `tiltWords` semantics.
 * Back-hemisphere past-vertical angles encode gravity y = -cos(angle); upY <= -0.7
 * (the "upside down" region) is recovered from any angle with |deg| > 90.
 */
function tiltClassFromAngles(pitchDeg: unknown, rollDeg: unknown): TiltClass | null {
  if (typeof pitchDeg !== "number" || typeof rollDeg !== "number") return null;
  if (!Number.isFinite(pitchDeg) || !Number.isFinite(rollDeg)) return null;

  const rad = Math.PI / 180;
  const absPitch = Math.abs(pitchDeg);
  const absRoll = Math.abs(rollDeg);
  if (absPitch > 90 || absRoll > 90) {
    // Back hemisphere: pastVertical(v) encodes a folded angle (180-|v|); reconstruct
    // gravity y = -1 / sqrt(1 + tan^2(foldedPitch) + tan^2(foldedRoll)).
    const fold = (v: number): number => (Math.abs(v) <= 90 ? v : v >= 0 ? 180 - v : -180 - v);
    const tp = Math.tan(fold(pitchDeg) * rad);
    const tr = Math.tan(fold(rollDeg) * rad);
    const upMagnitude = 1 / Math.sqrt(1 + tp * tp + tr * tr);
    if (upMagnitude >= 0.7 - 1e-9) return "upside-down";
  }
  if (absPitch <= 15 && absRoll <= 15) return "flat";
  if (absRoll + 1e-6 >= absPitch) {
    if (absRoll + 1e-6 >= 60) return "on-side";
    return rollDeg >= 0 ? "tilted-right" : "tilted-left";
  }
  return pitchDeg > 0 ? "nose-up" : "nose-down";
}

/**
 * Classify `snapshot.pose` into a discrete tilt class. Prefers the canonical
 * `pose.tilt` wording from rosebutton (`"flat face up"`, `"nose up N deg"`, ...),
 * falling back to `pitch_deg`/`roll_deg` when the string is empty/unknown.
 */
export function classifyTilt(snapshot: SpatialSnapshot): TiltClass | null {
  const pose = snapshot.pose;
  if (pose === undefined || pose === null) return null;
  const fromWords = typeof pose.tilt === "string" ? tiltClassFromWords(pose.tilt) : null;
  if (fromWords !== null) return fromWords;
  return tiltClassFromAngles(pose.pitch_deg, pose.roll_deg);
}

function tiltDegreesFromWords(raw: string | undefined): number {
  if (typeof raw !== "string") return 0;
  const match = /(-?\d+(?:\.\d+)?)\s*deg/i.exec(raw);
  return match === null ? 0 : Math.abs(Number(match[1]));
}

/**
 * Edge-triggered tilt action. Equal `previousTiltClass` suppresses repeats.
 * Dispatches with `if-shell -F -t <win> '#{pane_in_mode}'` so copy-mode state is
 * checked inside tmux (no read-modify-write race, no shell spawn).
 */
export function mapTiltAction(
  snapshot: SpatialSnapshot,
  target: SpatialActionTarget,
  opts: TiltActionOptions = {},
): TmuxAction | null {
  const cls = classifyTilt(snapshot);
  if (cls === null) return null;
  if (opts.previousTiltClass === cls) return null;
  if (cls === "flat") return null;

  const win = paneWindow(target);
  const inner = quoteTmuxWord(win);
  switch (cls) {
    case "nose-up":
      return makeAction(
        [
          "if-shell",
          "-F",
          "-t",
          win,
          "#{pane_in_mode}",
          `send-keys -X -t ${inner} page-up`,
          `copy-mode -u -t ${inner}`,
        ],
        "tilt nose-up -> page-up in copy-mode, else copy-mode -u",
      );
    case "nose-down":
      return makeAction(
        [
          "if-shell",
          "-F",
          "-t",
          win,
          "#{pane_in_mode}",
          `send-keys -X -t ${inner} page-down`,
          `copy-mode -t ${inner}`,
        ],
        "tilt nose-down -> page-down in copy-mode, else copy-mode",
      );
    case "tilted-right":
    case "tilted-left": {
      const rollAbs =
        typeof snapshot.pose.roll_deg === "number" && Number.isFinite(snapshot.pose.roll_deg) &&
        Math.abs(snapshot.pose.roll_deg) > 0
          ? Math.abs(snapshot.pose.roll_deg)
          : tiltDegreesFromWords(snapshot.pose.tilt);
      const step = clamp(Math.round(rollAbs / 15), 1, 4);
      const flag = cls === "tilted-right" ? "-R" : "-L";
      return makeAction(
        ["resize-pane", "-t", win, flag, String(step)],
        `tilt ${cls} -> resize-pane ${flag} ${step}`,
      );
    }
    case "on-side":
      return makeAction(["resize-pane", "-Z", "-t", win], "tilt on-side -> toggle pane zoom");
    case "upside-down":
      return makeAction(["copy-mode", "-q", "-t", win], "tilt upside-down -> exit copy-mode");
  }
}

function normalizeZone(zone: unknown, cellX: number, cellY: number): string {
  if (typeof zone === "string") {
    const lower = zone.trim().toLowerCase();
    if (Object.hasOwn(TOUCH_ZONE_TOKENS, lower)) return lower;
  }
  const cx = Number.isFinite(cellX) ? clamp(Math.trunc(cellX), 0, 2) : 1;
  const cy = Number.isFinite(cellY) ? clamp(Math.trunc(cellY), 0, 2) : 1;
  return TOUCH_ZONE_GRID[cy]![cx]!;
}

function touchCell(touch: { cell_x: number; cell_y: number; raw_x: number; raw_y: number }, zone: string | null) {
  let cx: number;
  let cy: number;
  if (Number.isFinite(touch.cell_x)) {
    cx = Math.trunc(touch.cell_x);
  } else if (Number.isFinite(touch.raw_x)) {
    cx = Math.floor((touch.raw_x * 3) / 1920);
  } else {
    cx = zoneToCell(zone)?.x ?? 1;
  }
  if (Number.isFinite(touch.cell_y)) {
    cy = Math.trunc(touch.cell_y);
  } else if (Number.isFinite(touch.raw_y)) {
    cy = Math.floor((touch.raw_y * 3) / 1080);
  } else {
    cy = zoneToCell(zone)?.y ?? 1;
  }
  return { cellX: clamp(cx, 0, 2), cellY: clamp(cy, 0, 2) };
}

function zoneToCell(zone: string | null): { x: number; y: number } | null {
  if (zone === null) return null;
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      if (TOUCH_ZONE_GRID[y]![x] === zone) return { x, y };
    }
  }
  return null;
}

/** Canonical tmux pane id (`%<n>`); accepts bare decimal digits from `PaneRect.id`. */
function normalizePaneId(id: string): string | null {
  const match = /^%?(\d+)$/.exec(id.trim());
  return match === null ? null : `%${Number(match[1])}`;
}

function comparePaneIds(a: string, b: string): number {
  const an = normalizePaneId(a);
  const bn = normalizePaneId(b);
  if (an !== null && bn !== null) return Number(an.slice(1)) - Number(bn.slice(1));
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRects(a: PaneRect, b: PaneRect): number {
  if (a.top !== b.top) return a.top - b.top;
  if (a.left !== b.left) return a.left - b.left;
  return comparePaneIds(a.id, b.id);
}

function choosePane(rects: PaneRect[], x: number, y: number): PaneRect | null {
  const valid = rects.filter(
    (r) =>
      Number.isFinite(r.left) &&
      Number.isFinite(r.top) &&
      Number.isFinite(r.width) &&
      Number.isFinite(r.height) &&
      r.width > 0 &&
      r.height > 0 &&
      normalizePaneId(r.id) !== null,
  );
  if (valid.length === 0) return null;
  const containing = valid.filter(
    (r) => x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height,
  );
  if (containing.length > 0) {
    containing.sort(compareRects);
    return containing[0]!;
  }
  let best: PaneRect | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const r of valid) {
    const right = r.left + r.width - 1;
    const bottom = r.top + r.height - 1;
    const dx = x < r.left ? r.left - x : x > right ? x - right : 0;
    const dy = y < r.top ? r.top - y : y > bottom ? y - bottom : 0;
    const distance = dx + dy;
    if (
      distance < bestDistance ||
      (distance === bestDistance && best !== null && compareRects(r, best) < 0)
    ) {
      best = r;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Touch 3x3 grid mapping. Uses the lowest-slot active touch. With both
 * `paneRects` and `windowSize`, resolves the cell-centre point to a pane
 * (`select-pane -t %<id>`, containment then nearest L1 rect, tie-break
 * `(top, left, id)` ascending). Otherwise uses static window-relative tokens
 * (`select-pane -t <win>.{top-left}`), with center being a no-op.
 */
export function mapTouchAction(
  snapshot: SpatialSnapshot,
  target: SpatialActionTarget,
  opts: TouchActionOptions = {},
): TmuxAction | null {
  const touches = [...(snapshot.touches ?? [])].sort((a, b) => a.slot - b.slot || a.id - b.id);
  const touch = touches[0];
  if (touch === undefined) return null;

  const touchZone = typeof touch.zone === "string" ? touch.zone.trim().toLowerCase() : null;
  const { cellX, cellY } = touchCell(touch, touchZone);
  const zone = normalizeZone(touch.zone, cellX, cellY);

  const rects = opts.paneRects;
  const size = opts.windowSize;
  if (
    rects !== undefined &&
    rects.length > 0 &&
    size !== undefined &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
  ) {
    const width = Math.max(1, Math.floor(size.width));
    const height = Math.max(1, Math.floor(size.height));
    const gx = (cellX + 0.5) / 3;
    const gy = (cellY + 0.5) / 3;
    const x = clamp(Math.floor(gx * width), 0, width - 1);
    const y = clamp(Math.floor(gy * height), 0, height - 1);
    const chosen = choosePane(rects, x, y);
    const chosenId = chosen === null ? null : normalizePaneId(chosen.id);
    if (chosen !== null && chosenId !== null) {
      return makeAction(
        ["select-pane", "-t", chosenId],
        `touch ${zone} cell(${cellX},${cellY}) -> point(${x},${y}) -> pane ${chosenId}`,
      );
    }
  }

  if (zone === "center") return null;
  const token = Object.hasOwn(TOUCH_ZONE_TOKENS, zone) ? TOUCH_ZONE_TOKENS[zone] : null;
  if (token === null || token === undefined) return null;
  return makeAction(
    ["select-pane", "-t", `${paneWindow(target)}.${token}`],
    `touch ${zone} -> select-pane ${token}`,
  );
}

interface ButtonMapping {
  readonly id: string;
  readonly names: readonly string[];
  readonly build: (win: string, session: string) => TmuxAction;
}

interface MappedButton {
  readonly id: string;
  readonly action: TmuxAction;
}

/**
 * Safe non-destructive button table (fixed order, independent of snapshot.buttons order):
 *   dpad.up/down/left/right -> select-pane -t <win> -U/-D/-L/-R
 *   shoulder.l1            -> previous-window -t <session>
 *   shoulder.r1            -> next-window -t <session>
 *   stick.l3               -> last-window -t <session>
 *   touchpad.click         -> copy-mode -t <win>
 *   face.bottom            -> display-message -t <win> bettermux
 *   face.right             -> copy-mode -t <win>
 *   face.left              -> resize-pane -Z -t <win>
 *   face.top               -> split-window -h -t <win>
 * Aliases: dpad_up/...; l1/r1; l3; touchpad; cross/circle/square/triangle map to the
 * matching face.* controls and match omegag default button mappings.
 */
const BUTTON_MAPPINGS: readonly ButtonMapping[] = [
  {
    id: "dpad.up",
    names: ["dpad.up", "dpad_up"],
    build: (win) => makeAction(["select-pane", "-t", win, "-U"], "button dpad.up -> select-pane -U"),
  },
  {
    id: "dpad.down",
    names: ["dpad.down", "dpad_down"],
    build: (win) => makeAction(["select-pane", "-t", win, "-D"], "button dpad.down -> select-pane -D"),
  },
  {
    id: "dpad.left",
    names: ["dpad.left", "dpad_left"],
    build: (win) => makeAction(["select-pane", "-t", win, "-L"], "button dpad.left -> select-pane -L"),
  },
  {
    id: "dpad.right",
    names: ["dpad.right", "dpad_right"],
    build: (win) => makeAction(["select-pane", "-t", win, "-R"], "button dpad.right -> select-pane -R"),
  },
  {
    id: "shoulder.l1",
    names: ["shoulder.l1", "l1"],
    build: (_win, session) =>
      makeAction(["previous-window", "-t", session], "button shoulder.l1 -> previous-window"),
  },
  {
    id: "shoulder.r1",
    names: ["shoulder.r1", "r1"],
    build: (_win, session) =>
      makeAction(["next-window", "-t", session], "button shoulder.r1 -> next-window"),
  },
  {
    id: "stick.l3",
    names: ["stick.l3", "l3"],
    build: (_win, session) => makeAction(["last-window", "-t", session], "button stick.l3 -> last-window"),
  },
  {
    id: "touchpad.click",
    names: ["touchpad.click", "touchpad"],
    build: (win) => makeAction(["copy-mode", "-t", win], "button touchpad.click -> copy-mode"),
  },
  {
    id: "face.bottom",
    names: ["face.bottom", "cross"],
    build: (win) =>
      makeAction(["display-message", "-t", win, "bettermux"], "button face.bottom -> display-message bettermux"),
  },
  {
    id: "face.right",
    names: ["face.right", "circle"],
    build: (win) => makeAction(["copy-mode", "-t", win], "button face.right -> copy-mode"),
  },
  {
    id: "face.left",
    names: ["face.left", "square"],
    build: (win) => makeAction(["resize-pane", "-Z", "-t", win], "button face.left -> toggle zoom"),
  },
  {
    id: "face.top",
    names: ["face.top", "triangle"],
    build: (win) => makeAction(["split-window", "-h", "-t", win], "button face.top -> split-window -h"),
  },
];

function mappedButtons(snapshot: SpatialSnapshot, target: SpatialActionTarget): MappedButton[] {
  const active = new Set(snapshot.buttons ?? []);
  if (active.size === 0) return [];
  const win = paneWindow(target);
  const session = target.session;
  const mapped: MappedButton[] = [];
  for (const mapping of BUTTON_MAPPINGS) {
    if (mapping.names.some((name) => active.has(name))) {
      mapped.push({ id: mapping.id, action: mapping.build(win, session) });
    }
  }
  return mapped;
}

/**
 * Map active button ids in `snapshot.buttons` (safe non-destructive table above).
 * Fixed table order; an alias pair active at once emits a single action.
 */
export function mapButtonActions(snapshot: SpatialSnapshot, target: SpatialActionTarget): TmuxAction[] {
  return mappedButtons(snapshot, target).map((entry) => entry.action);
}

/** Stable signature used for planner dedupe: action kind + argv only (reason excluded). */
export function actionSignature(action: TmuxAction): string {
  return `${action.kind}:${JSON.stringify(action.argv)}`;
}

/**
 * Combined single-snapshot plan. Deterministic order:
 * buttons -> nav -> touch -> tilt -> sticks. Duplicate signatures inside one plan
 * keep the first occurrence (e.g. dpad button + nav both saying up). `held` entries
 * describe emitted continuous stick actions and correspond to the trailing stick
 * actions in `actions` (same order).
 *
 * Realistic `SpatialSnapshot.nav` is derived as dpad > left stick > right stick.
 * To keep right-stick resize/scroll and shoulder+left-stick resize from also moving
 * pane focus, a nav action attributable to a stick that is currently generating a
 * stick action is skipped; when `dpad` is active its canonical (vertical-priority)
 * nav action replaces per-button dpad entries.
 */
export function actionsForSnapshot(
  snapshot: SpatialSnapshot,
  target: SpatialActionTarget,
  opts: SnapshotActionOptions = {},
): SpatialActionPlan {
  const entries: { action: TmuxAction; held?: { source: string; value: string } }[] = [];
  const seen = new Set<string>();
  const push = (action: TmuxAction | null, held?: { source: string; value: string }): void => {
    if (action === null) return;
    const sig = actionSignature(action);
    if (seen.has(sig)) return;
    seen.add(sig);
    entries.push(held === undefined ? { action } : { action, held });
  };

  const dpadKnown = navFlagFor(snapshot.dpad) !== null;
  for (const entry of mappedButtons(snapshot, target)) {
    if (dpadKnown && entry.id.startsWith("dpad.")) continue;
    push(entry.action);
  }

  const left = snapshot.sticks?.left;
  const right = snapshot.sticks?.right;
  const leftAxis = left === undefined ? null : classifyStickAxis(left);
  const rightAxis = right === undefined ? null : classifyStickAxis(right);
  const stickPlan = stickEntries(snapshot, target, { inCopyMode: opts.inCopyMode });
  let navAction: TmuxAction | null;
  if (dpadKnown) {
    navAction = mapNavAction(snapshot, target);
  } else if (
    leftAxis !== null &&
    stickPlan.some((entry) => entry.held.source === "stick.left") &&
    snapshot.nav === left?.dir
  ) {
    navAction = null;
  } else if (
    rightAxis !== null &&
    stickPlan.some((entry) => entry.held.source === "stick.right") &&
    snapshot.nav === right?.dir
  ) {
    navAction = null;
  } else {
    navAction = mapNavAction(snapshot, target);
  }
  push(navAction);
  push(mapTouchAction(snapshot, target, { paneRects: opts.paneRects, windowSize: opts.windowSize }));
  push(mapTiltAction(snapshot, target, { previousTiltClass: opts.previousTiltClass }));
  for (const entry of stickPlan) {
    push(entry.action, entry.held);
  }

  const actions = entries.map((entry) => entry.action);
  const held = entries.filter((entry) => entry.held !== undefined).map((entry) => entry.held!);
  return { actions, held };
}

/**
 * Shell-safe rendering of an action argv for display / omegag `tmux:` strings.
 * Tokens matching `/^[A-Za-z0-9_@%+=:.,\/-]+$/` stay bare; all others are single-quoted
 * with embedded single quotes escaped as `'\''`.
 */
export function formatTmuxArgv(action: TmuxAction): string {
  return action.argv
    .map((token) => (SAFE_ARG.test(token) ? token : `'${token.replace(/'/g, "'\\''")}'`))
    .join(" ");
}
