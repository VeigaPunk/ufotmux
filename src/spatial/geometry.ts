/**
 * Pure spatial geometry and window statistics for DualSense controller state.
 *
 * Vendored/adapted, self-contained, from rosebutton-agent's pure modules:
 *   - src/spatial/geometry.ts (directions, sticks, touch grid, text formatting)
 *   - src/pad/measure.ts (window stats, pitch/roll decomposition, tilt words)
 *   - src/pad/constants.ts (1920x1080 touch panel)
 *   - src/pad/format.ts (two-decimal formatting helper)
 * Only the type-only imports into sibling modules were removed; every numeric constant and
 * boundary rule is kept identical to rosebutton-agent so fixtures and downstream actions match.
 */
import type { SpatialSnapshot, SpatialStick, SpatialTouch } from "../contracts.ts";

export type { SpatialSnapshot, SpatialStick, SpatialTouch } from "../contracts.ts";

/** The eight compass labels produced by `directionOf` (decreasing from "up" clockwise). */
export const DIRECTIONS = [
  "up",
  "up-right",
  "right",
  "down-right",
  "down",
  "down-left",
  "left",
  "up-left",
] as const;

export type Direction = "none" | (typeof DIRECTIONS)[number];

export type TouchZone =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

/** Touch panel coordinates span 0..1919 x 0..1079; normalisation divides by 1920x1080. */
export const TOUCH_PANEL_WIDTH = 1920;
export const TOUCH_PANEL_HEIGHT = 1080;

export const STICK_DEADZONE = 0.2;

export const DEFAULT_WINDOW_MS = 200;
export const MIN_WINDOW_MS = 20;
export const MAX_WINDOW_MS = 2000;

/** Device sensor timestamps tick at 3 MHz (1/3 µs). */
const SENSOR_TICKS_PER_SECOND = 3_000_000;

/**
 * At rest the gyro mean and accel variance stay well below these thresholds
 * (1.0 °/s is 2.4× the rest gyro magnitude; 0.001 g² is about 0.03 g of total sd).
 */
const STILL_GYRO_DPS = 1.0;
const STILL_ACCEL_VARIANCE_G2 = 0.001;

/** Resting pose sits ~10° nose-down, so a 15° dead zone reads it as flat. */
const TILT_DEAD_ZONE_DEG = 15;

/** From this dominant roll on, the controller is on a long edge rather than tilted. */
const TILT_ON_SIDE_DEG = 60;

/** Face normal at or below this up component is upside down (~134.4° total tilt, inclusive). */
const TILT_UPSIDE_DOWN_UP_Y = -0.7;

/** Roll wins angle ties within this tolerance so 45/45 and 60/60 ties cannot flip on float noise. */
const TILT_TIE_EPSILON_DEG = 1e-6;

/** At the upside-down pole the legacy atan2 branch values are kept (pitch -180, roll 180). */
const SOUTH_POLE_EPSILON = 1e-9;

/** Increasing atan2 angle from +X (right), i.e. counterclockwise, matching x right / y up. */
export const SECTOR_DIRECTIONS: readonly Direction[] = [
  "right",
  "up-right",
  "up",
  "up-left",
  "left",
  "down-left",
  "down",
  "down-right",
];

/** 3x3 touch grid, rows top->bottom, columns left->right. */
export const TOUCH_ZONES: readonly (readonly TouchZone[])[] = [
  ["top-left", "top", "top-right"],
  ["left", "center", "right"],
  ["bottom-left", "bottom", "bottom-right"],
];

export interface DpadState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface StickState extends SpatialStick {
  dir: Direction;
}

export interface TouchInfo extends SpatialTouch {
  zone: TouchZone;
}

export type SpatialPose = SpatialSnapshot["pose"];

export interface WindowSample {
  /** Device sensor ticks (1/3 µs) of this report, when the report carries an IMU timestamp. */
  sensorTicks?: number;
  /** Kernel-semantics gyro rate in °/s; missing reads as zero. */
  gyroDps?: readonly [number, number, number];
  /** Calibrated accelerometer vector in g. */
  accelG: readonly [number, number, number];
}

export interface WindowStats {
  count: number;
  /** Mean report rate measured from the device's sensor timestamps across the window. */
  rateHz: number;
  gyroMeanDps: [number, number, number];
  gyroMagnitudeDps: number;
  accelMeanG: [number, number, number];
  accelMagnitudeG: number;
  /** Population variance of the accel vector over the window, summed over x/y/z (g²). */
  accelVarianceG2: number;
  still: boolean;
}

/** Two-decimal style formatting with a plain "0.00" instead of "-0.00" for values that round through zero. */
export function fixed(value: number, digits: number): string {
  const rounded = Number(value.toFixed(digits));
  return (Object.is(rounded, -0) ? 0 : rounded).toFixed(digits);
}

/**
 * 8-way direction from x right / y up; vectors at or inside the 0.2 deadzone read none.
 * The optional third argument is the precomputed vector magnitude (rosebutton-agent signature;
 * defaults to `Math.hypot(x, y)`). Sectors are centred on 45° multiples and boundaries are
 * half-open: a vector on a 22.5° boundary belongs to the sector on its counterclockwise side.
 * Non-finite input is none.
 */
export function directionOf(x: number, y: number, magnitude = Math.hypot(x, y)): Direction {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(magnitude)) return "none";
  if (magnitude <= STICK_DEADZONE) return "none";
  // +1e-12 snaps floating noise on exact 22.5° boundaries to the half-open upper sector.
  const sector = Math.floor((Math.atan2(y, x) + Math.PI / 8) / (Math.PI / 4) + 1e-12);
  return SECTOR_DIRECTIONS[((sector % 8) + 8) % 8]!;
}

/**
 * Stick state from x right / y up. Direction uses the 0.2 deadzone; the reported magnitude is the
 * vector length clipped to 0..1 (rosebutton-agent keeps the clipped length even inside the
 * deadzone, so rest noise remains observable) while x and y stay in -1..1. Non-finite input
 * yields an all-zero state.
 */
export function stickState(x: number, y: number): StickState {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { dir: "none", magnitude: 0, x: 0, y: 0 };
  const magnitude = Math.hypot(x, y);
  return { dir: directionOf(x, y, magnitude), magnitude: Math.min(1, magnitude), x, y };
}

/** Map the four d-pad booleans to one of the 8-way labels (diagonals first). */
export function dpadDirection(dpad: DpadState): Direction {
  if (dpad.up && dpad.right) return "up-right";
  if (dpad.up && dpad.left) return "up-left";
  if (dpad.down && dpad.right) return "down-right";
  if (dpad.down && dpad.left) return "down-left";
  if (dpad.up) return "up";
  if (dpad.down) return "down";
  if (dpad.left) return "left";
  if (dpad.right) return "right";
  return "none";
}

/** Nav priority: d-pad, then left stick, then right stick, then none. */
export function navDirection(dpad: Direction, left: StickState, right: StickState): Direction {
  if (dpad !== "none") return dpad;
  if (left.dir !== "none") return left.dir;
  if (right.dir !== "none") return right.dir;
  return "none";
}

/** Touch coordinates: 1920x1080 panel from the top-left, 3x3 grid clamped to 0..2. */
export function touchInfo(slot: number, id: number, rawX: number, rawY: number): TouchInfo {
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) throw new Error("touch coordinates must be finite");
  const normX = rawX / TOUCH_PANEL_WIDTH;
  const normY = rawY / TOUCH_PANEL_HEIGHT;
  // Integer form of floor(norm * 3) keeps exact 640/1280 and 360/720 boundaries off FP noise.
  const cellX = Math.min(2, Math.max(0, Math.floor((rawX * 3) / TOUCH_PANEL_WIDTH)));
  const cellY = Math.min(2, Math.max(0, Math.floor((rawY * 3) / TOUCH_PANEL_HEIGHT)));
  return {
    slot,
    id,
    raw_x: rawX,
    raw_y: rawY,
    norm_x: normX,
    norm_y: normY,
    cell_x: cellX,
    cell_y: cellY,
    zone: TOUCH_ZONES[cellY]![cellX]!,
  };
}

/**
 * One-line text summary matching rosebutton-agent's formatSpatialText (2-decimal pose/sticks,
 * 3-decimal touch norms); numeric fields in snapshots stay at full precision.
 */
export function formatSpatialText(snapshot: SpatialSnapshot): string {
  const { pose, sticks, nav, dpad, touches } = snapshot;
  const touchText =
    touches.length === 0
      ? "touch none"
      : `touch ${touches
          .map(
            (touch) =>
              `${touch.slot}:${touch.id}@${touch.raw_x},${touch.raw_y} norm ${fixed(touch.norm_x, 3)},${fixed(touch.norm_y, 3)} cell ${touch.cell_x},${touch.cell_y} ${touch.zone}`,
          )
          .join(";")}`;
  const { left, right } = sticks;
  return [
    `space ${Math.round(snapshot.rate_hz)} Hz, ${snapshot.reports} reports`,
    `pose pitch ${fixed(pose.pitch_deg, 2)} roll ${fixed(pose.roll_deg, 2)} deg`,
    `tilt ${pose.tilt}`,
    `nav ${nav}`,
    `sticks L ${left.dir} ${fixed(left.magnitude, 2)} (${fixed(left.x, 2)},${fixed(left.y, 2)}) R ${right.dir} ${fixed(right.magnitude, 2)} (${fixed(right.x, 2)},${fixed(right.y, 2)})`,
    `dpad ${dpad}`,
    touchText,
  ].join(" | ");
}

/** Clamps the requested window into the contract's 20..2000 ms, defaulting non-finite input to 200. */
export function clampWindow(windowMs: number | undefined): number {
  if (windowMs === undefined || !Number.isFinite(windowMs)) return DEFAULT_WINDOW_MS;
  return Math.min(MAX_WINDOW_MS, Math.max(MIN_WINDOW_MS, Math.round(windowMs)));
}

/**
 * Window statistics from calibrated samples (rosebutton-agent measure.ts semantics).
 * - `still`: |gyro mean| < 1.0 °/s and summed accel population variance < 0.001 g².
 * - `rateHz`: `(n - 1) * 3_000_000 / ((last.sensorTicks - first.sensorTicks) >>> 0)`; 0 when
 *   n <= 1, timestamps are unavailable, or the uint32 span is zero. Never a neighbouring delta.
 */
export function windowStats(samples: readonly WindowSample[]): WindowStats {
  if (samples.length === 0) throw new Error("windowStats needs at least one sample");
  const n = samples.length;
  let gyroX = 0;
  let gyroY = 0;
  let gyroZ = 0;
  let accelX = 0;
  let accelY = 0;
  let accelZ = 0;
  let accelSquare = 0;
  for (const sample of samples) {
    const gyro = sample.gyroDps ?? [0, 0, 0];
    const accel = sample.accelG;
    gyroX += gyro[0];
    gyroY += gyro[1];
    gyroZ += gyro[2];
    accelX += accel[0];
    accelY += accel[1];
    accelZ += accel[2];
    accelSquare += accel[0] ** 2 + accel[1] ** 2 + accel[2] ** 2;
  }
  const gyroMeanDps: [number, number, number] = [gyroX / n, gyroY / n, gyroZ / n];
  const accelMeanG: [number, number, number] = [accelX / n, accelY / n, accelZ / n];
  const accelVarianceG2 = Math.max(
    0,
    accelSquare / n - (accelMeanG[0] ** 2 + accelMeanG[1] ** 2 + accelMeanG[2] ** 2),
  );
  const first = samples[0]!.sensorTicks;
  const last = samples[n - 1]!.sensorTicks;
  let rateHz = 0;
  if (n > 1 && typeof first === "number" && typeof last === "number" && Number.isFinite(first) && Number.isFinite(last)) {
    const spanTicks = (last - first) >>> 0;
    if (spanTicks > 0) rateHz = ((n - 1) * SENSOR_TICKS_PER_SECOND) / spanTicks;
  }
  const gyroMagnitudeDps = Math.hypot(gyroMeanDps[0], gyroMeanDps[1], gyroMeanDps[2]);
  return {
    count: n,
    rateHz,
    gyroMeanDps,
    gyroMagnitudeDps,
    accelMeanG,
    accelMagnitudeG: Math.hypot(accelMeanG[0], accelMeanG[1], accelMeanG[2]),
    accelVarianceG2,
    still: gyroMagnitudeDps < STILL_GYRO_DPS && accelVarianceG2 < STILL_ACCEL_VARIANCE_G2,
  };
}

/**
 * Pitch and roll of the face normal from the gravity vector (+X right, +Y out of the face,
 * +Z toward the player): nose up is positive pitch, right side up is positive roll.
 *
 * Front hemisphere (y >= 0) keeps the atan2 projections. Back hemisphere (y < 0) reports the
 * total tilt angle on the dominant axis (rolled past vertical, e.g. 95..180°) and the folded
 * projection in [-90, 90] on the other axis; ties within 1e-6° go to roll. At the exact
 * upside-down pole the legacy branch values (-180, 180) are kept.
 */
export function pitchRollDeg(accelG: readonly [number, number, number]): { pitchDeg: number; rollDeg: number } {
  const [x, y, z] = accelG;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new Error("gravity vector components must be finite");
  }
  const radiansToDegrees = 180 / Math.PI;
  if (y >= 0) {
    return {
      pitchDeg: Math.atan2(-z, y) * radiansToDegrees,
      rollDeg: Math.atan2(x, y) * radiansToDegrees,
    };
  }
  const horizontal = Math.hypot(x, z);
  if (horizontal <= SOUTH_POLE_EPSILON * Math.max(1, Math.abs(y))) {
    return { pitchDeg: -180, rollDeg: 180 };
  }
  const foldedPitch = Math.atan2(-z, -y) * radiansToDegrees;
  const foldedRoll = Math.atan2(x, -y) * radiansToDegrees;
  const rollDominant = Math.abs(foldedRoll) + TILT_TIE_EPSILON_DEG >= Math.abs(foldedPitch);
  const pastVertical = (folded: number): number => (folded >= 0 ? 180 - folded : -180 - folded);
  const pitchFolded = Object.is(foldedPitch, -0) ? 0 : foldedPitch;
  const rollFolded = Object.is(foldedRoll, -0) ? 0 : foldedRoll;
  return rollDominant
    ? { pitchDeg: pitchFolded, rollDeg: pastVertical(rollFolded) }
    : { pitchDeg: pastVertical(pitchFolded), rollDeg: rollFolded };
}

/**
 * One tilt phrase matching rosebutton-agent's tiltWords:
 * 1. upY <= -0.7 → "upside down" (inclusive, wins over hemisphere angles);
 * 2. |pitch| <= 15 && |roll| <= 15 → "flat face up";
 * 3. roll-dominant (ties within 1e-6° go to roll): |roll| >= 60 → "on its side N deg",
 *    else "tilted right N deg" / "tilted left N deg";
 * 4. pitch-dominant: "nose up N deg" / "nose down N deg".
 */
export function tiltWords(pitchDeg: number, rollDeg: number, upY: number): string {
  if (!Number.isFinite(pitchDeg) || !Number.isFinite(rollDeg) || !Number.isFinite(upY)) {
    throw new Error("tilt classification needs finite pitch, roll and upY");
  }
  const angle = (value: number): string => `${Math.round(Math.abs(value))} deg`;
  if (upY <= TILT_UPSIDE_DOWN_UP_Y) return "upside down";
  const absPitch = Math.abs(pitchDeg);
  const absRoll = Math.abs(rollDeg);
  if (absPitch <= TILT_DEAD_ZONE_DEG && absRoll <= TILT_DEAD_ZONE_DEG) return "flat face up";
  if (absRoll + TILT_TIE_EPSILON_DEG >= absPitch) {
    if (absRoll + TILT_TIE_EPSILON_DEG >= TILT_ON_SIDE_DEG) return `on its side ${angle(rollDeg)}`;
    return rollDeg >= 0 ? `tilted right ${angle(rollDeg)}` : `tilted left ${angle(rollDeg)}`;
  }
  return pitchDeg > 0 ? `nose up ${angle(pitchDeg)}` : `nose down ${angle(pitchDeg)}`;
}
