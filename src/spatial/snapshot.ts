/**
 * Spatial snapshot assembly from DualSense hex fixture lines.
 *
 * Mirrors rosebutton-agent's rb_spatial pipeline (decode -> calibrated IMU samples -> window
 * statistics -> pose/tilt/nav/sticks/touches) and extends it with the bettermux contract's
 * `buttons` (active canonical control names) and `battery` fields.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SpatialSnapshot } from "../contracts.ts";
import {
  decodeReportsFromHexLines,
  hatToDpad,
  imuSampleFromReport,
  normalizeStick,
  parseCalibration,
  type DecodedReportInfo,
  type ImuCalibration,
  type ImuSample,
} from "./decode.ts";
import {
  clampWindow,
  dpadDirection,
  navDirection,
  pitchRollDeg,
  stickState,
  tiltWords,
  touchInfo,
  windowStats,
  type StickState,
  type TouchInfo,
} from "./geometry.ts";

/**
 * Canonical DualSense control ids included in `SpatialSnapshot.buttons` when their decoded control
 * value is 1 (lexicographically sorted in the output). These are the exact `controls` ids emitted
 * by rosebutton's decoder: face buttons, shoulders, digital triggers, meta buttons, stick clicks,
 * d-pad directions, touchpad click, mute, and DualSense Edge Fn/paddle bits.
 */
export const SNAPSHOT_BUTTON_CONTROLS = [
  "face.bottom",
  "face.right",
  "face.left",
  "face.top",
  "shoulder.l1",
  "shoulder.r1",
  "trigger.l2",
  "trigger.r2",
  "meta.create",
  "meta.options",
  "stick.l3",
  "stick.r3",
  "dpad.up",
  "dpad.down",
  "dpad.left",
  "dpad.right",
  "meta.ps",
  "touchpad.click",
  "mute",
  "edge.fn1",
  "edge.fn2",
  "edge.paddle.left",
  "edge.paddle.right",
] as const;

export interface SnapshotHexOptions {
  /** Requested window in ms; rounded and clamped to 20..2000 (default 200, non-finite → 200). */
  windowMs?: number;
  /** Calibration hex override; omitted → bundled `src/spatial/fixtures/calibration.hex`. */
  calibrationHex?: string;
}

export interface SnapshotFixtureOptions {
  windowMs?: number;
  /** Path to an alternative calibration hex file; omitted → bundled calibration. */
  calibrationPath?: string;
}

/** Absolute path to the bundled spatial fixture directory (`src/spatial/fixtures`). */
export function loadFixtureDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "fixtures");
}

const FIXTURE_DIR = loadFixtureDir();
const BUNDLED_CALIBRATION_PATH = join(FIXTURE_DIR, "calibration.hex");

function loadCalibration(opts: SnapshotHexOptions): ImuCalibration {
  if (opts.calibrationHex !== undefined) {
    const parsed = parseCalibration(opts.calibrationHex);
    if (parsed === null) throw new Error("cannot parse the DualSense IMU calibration passed as calibrationHex");
    return parsed;
  }
  let text: string;
  try {
    text = readFileSync(BUNDLED_CALIBRATION_PATH, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`bundled DualSense IMU calibration ${BUNDLED_CALIBRATION_PATH} is not readable: ${detail}`);
  }
  const parsed = parseCalibration(text);
  if (parsed === null) throw new Error(`cannot parse the bundled DualSense IMU calibration ${BUNDLED_CALIBRATION_PATH}`);
  return parsed;
}

function fieldNumber(fields: Record<string, unknown>, name: string): number {
  const value = fields[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`decoded report has no numeric field "${name}"`);
  }
  return value;
}

function fieldBool(fields: Record<string, unknown>, name: string): boolean {
  const value = fields[name];
  if (typeof value !== "boolean") throw new Error(`decoded report has no boolean field "${name}"`);
  return value;
}

/** Sticks are -1..1 with +y up; the raw axis grows downward, so y is flipped. */
function sticksFromFields(fields: Record<string, unknown>): { left: StickState; right: StickState } {
  const leftX = normalizeStick(fieldNumber(fields, "left_stick_x"));
  const leftY = -normalizeStick(fieldNumber(fields, "left_stick_y"));
  const rightX = normalizeStick(fieldNumber(fields, "right_stick_x"));
  const rightY = -normalizeStick(fieldNumber(fields, "right_stick_y"));
  const left = stickState(leftX === 0 ? 0 : leftX, leftY === 0 ? 0 : leftY);
  const right = stickState(rightX === 0 ? 0 : rightX, rightY === 0 ? 0 : rightY);
  return { left, right };
}

/** Active touch slots in slot order (0, 1); inactive slots may hold stale coordinates and are dropped. */
function touchesFromFields(fields: Record<string, unknown>): TouchInfo[] {
  const touches: TouchInfo[] = [];
  for (const [slot, prefix] of [
    [0, "touch0"],
    [1, "touch1"],
  ] as const) {
    if (!fieldBool(fields, `${prefix}.active`)) continue;
    touches.push(
      touchInfo(
        slot,
        fieldNumber(fields, `${prefix}.id`),
        fieldNumber(fields, `${prefix}.x`),
        fieldNumber(fields, `${prefix}.y`),
      ),
    );
  }
  return touches;
}

/** Sorted active canonical control names from the decoder's numeric controls map. */
function activeButtons(controls: Record<string, unknown>): string[] {
  const active: string[] = [];
  for (const name of SNAPSHOT_BUTTON_CONTROLS) {
    if (controls[name] === 1) active.push(name);
  }
  active.sort();
  return active;
}

/** Kernel battery state from decoded status fields; null when the report has no battery (BT simple). */
function batteryFromReport(report: DecodedReportInfo): { percent: number; status: string } | null {
  const kernel = report.fields["status0.battery_kernel"];
  if (typeof kernel === "object" && kernel !== null) {
    const record = kernel as Record<string, unknown>;
    if (typeof record.percent === "number" && typeof record.status === "string") {
      return { percent: record.percent, status: record.status };
    }
  }
  const percent = report.controls["status.battery"];
  const stateName = report.fields["status0.charging_state_name"];
  if (typeof percent === "number" && typeof stateName === "string") return { percent, status: stateName };
  return null;
}

interface StatSample {
  sensorTicks?: number;
  gyroDps?: [number, number, number];
  accelG: [number, number, number];
}

/**
 * Build a SpatialSnapshot from raw DualSense hex lines (blank/`#` comment lines ignored).
 *
 * Calibration defaults to the bundled fixture `calibration.hex` unless `calibrationHex` is given.
 * Every line is decoded and every IMU-bearing report enters the window statistics (fixture mode
 * does not time-filter by `windowMs`; rosebutton-agent parity). The last decoded report drives
 * sticks, d-pad, touches, buttons and battery; pose/rate/still come from the window means.
 */
export async function snapshotFromHexLines(
  hexLines: readonly string[],
  opts: SnapshotHexOptions = {},
): Promise<SpatialSnapshot> {
  const windowMs = clampWindow(opts.windowMs);
  const calibration = loadCalibration(opts);
  const decoded = await decodeReportsFromHexLines(hexLines, { calibration });
  if (decoded.length === 0) throw new Error(`no reports from the DualSense in ${windowMs} ms`);

  const samples: ImuSample[] = [];
  let latestReport: DecodedReportInfo | null = null;
  for (const report of decoded) {
    const sample = imuSampleFromReport(report, calibration);
    if (sample === null) continue;
    samples.push(sample);
    latestReport = report;
  }
  if (samples.length === 0 || latestReport === null) {
    if (decoded.some((report) => report.decoder === "dualsense-bt-simple-0x01")) {
      throw new Error(
        "DualSense Bluetooth simple report 0x01 has no IMU data; read feature report 0x05 to enable full 0x31 reports",
      );
    }
    throw new Error("no DualSense controller state reports in window (audio frames carry no IMU state)");
  }

  const stats = windowStats(
    samples.map(
      (sample): StatSample => ({
        sensorTicks: sample.sensorTicks,
        gyroDps: sample.gyroDps,
        accelG: sample.accelG,
      }),
    ),
  );
  const { pitchDeg, rollDeg } = pitchRollDeg(stats.accelMeanG);
  const upY = stats.accelMagnitudeG === 0 ? 0 : stats.accelMeanG[1] / stats.accelMagnitudeG;
  const fields = latestReport.fields;
  const leftRight = sticksFromFields(fields);
  const dpad = dpadDirection(hatToDpad(fieldNumber(fields, "buttons0.hat")));
  const pose = {
    pitch_deg: pitchDeg === 0 ? 0 : pitchDeg,
    roll_deg: rollDeg === 0 ? 0 : rollDeg,
    tilt: tiltWords(pitchDeg, rollDeg, upY),
  };
  return {
    window_ms: windowMs,
    transport: samples[samples.length - 1]!.transport,
    rate_hz: stats.rateHz,
    reports: stats.count,
    pose,
    nav: navDirection(dpad, leftRight.left, leftRight.right),
    dpad,
    sticks: leftRight,
    touches: touchesFromFields(fields),
    buttons: activeButtons(latestReport.controls),
    battery: batteryFromReport(latestReport),
  };
}

/**
 * Read a DualSense hex fixture file and build its SpatialSnapshot. A missing/unreadable fixture
 * throws an Error naming the path; `calibrationPath` overrides the bundled calibration file.
 */
export async function snapshotFromFixture(
  path: string,
  opts: SnapshotFixtureOptions = {},
): Promise<SpatialSnapshot> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`DualSense fixture ${path} is not readable: ${detail}`);
  }
  let calibrationHex: string | undefined;
  if (opts.calibrationPath !== undefined) {
    try {
      calibrationHex = readFileSync(opts.calibrationPath, "utf8");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`DualSense calibration ${opts.calibrationPath} is not readable: ${detail}`);
    }
  }
  return snapshotFromHexLines(text.split(/\r?\n/), { windowMs: opts.windowMs, calibrationHex });
}
