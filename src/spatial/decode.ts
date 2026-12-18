/**
 * Hex-line DualSense report decoding for bettermux fixtures.
 *
 * The wire decoder itself is rosebutton's intact `src/capture/hid/dualsense.ts`, imported directly
 * (never through the sibling `src/capture/hid/index.ts` barrel, which pulls in a zeroed file).
 * This module only adds fixture framing rules on top:
 *   - USB 0x01: 64 wire bytes (1 report-id byte + 63 payload bytes).
 *   - BT 0x31: 78 wire bytes (1 report-id byte + 77 payload bytes with CRC-32 at the end).
 *   - BT simple 0x01: 10 wire bytes (1 report-id byte + 9 payload bytes; no IMU/touch/battery).
 * Exact lengths are enforced so the decoder's 9..62-byte `0x01` BT-simple fallback can never
 * silently accept a truncated USB frame; BT 0x31 frames with a bad CRC are rejected.
 */
import { loadSibling } from "../paths.ts";
import type { DpadState } from "./geometry.ts";

/** 17 signed s16le calibration fields from DualSense feature report 0x05. */
export interface ImuCalibration {
  gyroPitchBias: number;
  gyroYawBias: number;
  gyroRollBias: number;
  gyroPitchPlus: number;
  gyroPitchMinus: number;
  gyroYawPlus: number;
  gyroYawMinus: number;
  gyroRollPlus: number;
  gyroRollMinus: number;
  gyroSpeedPlus: number;
  gyroSpeedMinus: number;
  accXPlus: number;
  accXMinus: number;
  accYPlus: number;
  accYMinus: number;
  accZPlus: number;
  accZMinus: number;
}

/** Decoded report shape returned by `decodeReportsFromHexLines`. */
export interface DecodedReportInfo {
  transport: "usb" | "bt";
  reportId: number;
  /** rosebutton decoder id, e.g. "dualsense-usb-0x01" / "dualsense-bt-0x31" / "dualsense-bt-simple-0x01". */
  decoder: string;
  model?: string;
  fields: Record<string, unknown>;
  controls: Record<string, unknown>;
  seqNumber?: number;
  sensorTimestamp?: number;
  crcOk?: boolean;
}

/** Calibrated IMU sample extracted from one decoded report (kernel-semantics gyro, g accel). */
export interface ImuSample {
  transport: "usb" | "bt";
  /** Device sensor ticks (1/3 µs) of this report. */
  sensorTicks: number;
  gyroDps: [number, number, number];
  accelG: [number, number, number];
  fields: Record<string, unknown>;
  controls: Record<string, unknown>;
}

export interface DecodeHexOptions {
  /** Parsed calibration object or a calibration hex string; omitted → uncalibrated raw decode. */
  calibration?: unknown;
  /** Sony product id passed to the decoder; defaults to DualSense 0x0ce6. */
  productId?: number;
}

interface SiblingDecodedReport {
  decoder: string;
  model?: string;
  transport: "usb" | "bt";
  fields: { [name: string]: unknown };
  controls: { [id: string]: number };
  seqNumber?: number;
  sensorTimestamp?: number;
  crcOk?: boolean;
}

interface SiblingCalibratedImu {
  gyroKernelDps: [number, number, number];
  gyroSdlDps: [number | null, number | null, number | null];
  accelG: [number, number, number];
}

interface SiblingDualSenseModule {
  SONY_VENDOR_ID?: number;
  PID_DUALSENSE?: number;
  decodeSonyReport(
    vendorId: number,
    productId: number,
    reportId: number,
    data: Uint8Array,
    calibration?: ImuCalibration,
  ): SiblingDecodedReport | null;
  parseDualSenseCalibration(feature: Uint8Array): ImuCalibration | null;
  calibrateImu(
    gyro: readonly [number, number, number],
    accel: readonly [number, number, number],
    calibration: ImuCalibration,
  ): SiblingCalibratedImu;
  normalizeStick(value: number): number;
  hatToDpad(hat: number): DpadState;
}

const SONY_VENDOR_ID = 0x054c;
const PID_DUALSENSE_DEFAULT = 0x0ce6;

const USB_WIRE_BYTES = 64;
const BT_FULL_WIRE_BYTES = 78;
const BT_SIMPLE_WIRE_BYTES = 10;

const IMU_CALIBRATION_KEYS: readonly (keyof ImuCalibration)[] = [
  "gyroPitchBias",
  "gyroYawBias",
  "gyroRollBias",
  "gyroPitchPlus",
  "gyroPitchMinus",
  "gyroYawPlus",
  "gyroYawMinus",
  "gyroRollPlus",
  "gyroRollMinus",
  "gyroSpeedPlus",
  "gyroSpeedMinus",
  "accXPlus",
  "accXMinus",
  "accYPlus",
  "accYMinus",
  "accZPlus",
  "accZMinus",
];

// Import the intact decoder directly (not the barrel); top-level await keeps the public parsing
// helpers synchronous once this module has loaded.
const dualsense = await loadSibling<SiblingDualSenseModule>(
  "rosebutton",
  "src/capture/hid/dualsense.ts",
);

/** Stick byte (0..255, 128 centre) → -1..1 with exact endpoints (rosebutton semantics). */
export function normalizeStick(value: number): number {
  return dualsense.normalizeStick(value);
}

/** 4-bit hat (0 = N clockwise to 7 = NW; 8..15 released) → d-pad booleans (rosebutton semantics). */
export function hatToDpad(hat: number): DpadState {
  return dualsense.hatToDpad(hat);
}

function hexIssue(compact: string): string | null {
  if (!/^[0-9a-fA-F]+$/.test(compact)) return "contains non-hex characters";
  if (compact.length % 2 !== 0) return "has an odd number of hex digits";
  return null;
}

function decodeHexDigits(text: string): Uint8Array | null {
  const compact = text.replace(/\s+/g, "");
  if (compact.length === 0 || hexIssue(compact) !== null) return null;
  const bytes = new Uint8Array(compact.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(compact.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function firstHexLine(hexText: string): string | null {
  for (const rawLine of hexText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    return line;
  }
  return null;
}

/**
 * Parse DualSense feature report 0x05 hex text (takes the first non-blank, non-comment line).
 * Accepts a 41-byte buffer led by report id 0x05 or a 40-byte buffer without the id. Returns
 * null for missing/malformed hex, wrong lengths, or an unexpected leading id byte.
 */
export function parseCalibration(hexText: string): ImuCalibration | null {
  const line = firstHexLine(hexText);
  if (line === null) return null;
  const bytes = decodeHexDigits(line);
  if (bytes === null) return null;
  if (bytes.length === 41) {
    if (bytes[0] !== 0x05) return null;
  } else if (bytes.length !== 40) {
    return null;
  }
  return dualsense.parseDualSenseCalibration(bytes);
}

function resolveCalibration(value: unknown): ImuCalibration | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const parsed = parseCalibration(value);
    if (parsed === null) throw new Error("cannot parse DualSense IMU calibration hex");
    return parsed;
  }
  if (typeof value !== "object") throw new Error("DualSense IMU calibration must be an object or hex string");
  const record = value as Record<string, unknown>;
  for (const key of IMU_CALIBRATION_KEYS) {
    const field = record[key];
    if (typeof field !== "number" || !Number.isFinite(field)) {
      throw new Error(`DualSense IMU calibration field "${key}" must be a finite number`);
    }
  }
  return value as ImuCalibration;
}

function frameKind(bytes: Uint8Array, lineNumber: number, vendorId: number, productId: number, calibration?: ImuCalibration): DecodedReportInfo {
  const wireLength = bytes.length;
  const reportId = bytes[0]!;
  if (wireLength === USB_WIRE_BYTES) {
    if (reportId !== 0x01) {
      throw new Error(
        `DualSense hex line ${lineNumber}: 64-byte USB frame must start with report id 0x01 (got 0x${reportId.toString(16)})`,
      );
    }
  } else if (wireLength === BT_FULL_WIRE_BYTES) {
    if (reportId !== 0x31) {
      throw new Error(
        `DualSense hex line ${lineNumber}: 78-byte Bluetooth frame must start with report id 0x31 (got 0x${reportId.toString(16)})`,
      );
    }
  } else if (wireLength === BT_SIMPLE_WIRE_BYTES) {
    if (reportId !== 0x01) {
      throw new Error(
        `DualSense hex line ${lineNumber}: 10-byte Bluetooth simple frame must start with report id 0x01 (got 0x${reportId.toString(16)})`,
      );
    }
  } else {
    throw new Error(
      `DualSense hex line ${lineNumber}: unsupported frame length ${wireLength} bytes ` +
        `(expected ${USB_WIRE_BYTES} USB 0x01, ${BT_FULL_WIRE_BYTES} BT 0x31, or ${BT_SIMPLE_WIRE_BYTES} BT simple 0x01)`,
    );
  }

  const payload = bytes.subarray(1);
  const decoded = dualsense.decodeSonyReport(vendorId, productId, reportId, payload, calibration);
  if (decoded === null) {
    throw new Error(
      `DualSense hex line ${lineNumber}: rosebutton rejected the ${wireLength}-byte frame (report id 0x${reportId.toString(16)})`,
    );
  }
  if (wireLength === BT_FULL_WIRE_BYTES && decoded.crcOk === false) {
    throw new Error(`DualSense hex line ${lineNumber}: Bluetooth 0x31 CRC mismatch`);
  }
  return {
    transport: decoded.transport,
    reportId,
    decoder: decoded.decoder,
    ...(decoded.model !== undefined ? { model: decoded.model } : {}),
    fields: decoded.fields as Record<string, unknown>,
    controls: copyControls(decoded.controls),
    ...(decoded.seqNumber !== undefined ? { seqNumber: decoded.seqNumber } : {}),
    ...(decoded.sensorTimestamp !== undefined ? { sensorTimestamp: decoded.sensorTimestamp } : {}),
    ...(decoded.crcOk !== undefined ? { crcOk: decoded.crcOk } : {}),
  };
}

function copyControls(controls: { [id: string]: number }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(controls)) out[key] = value;
  return out;
}

/**
 * Decode raw DualSense hex lines (blank and `#` comment lines are ignored). Each report line must
 * be one exact wire frame: 64-byte USB 0x01, 78-byte Bluetooth 0x31 (CRC-validated), or 10-byte
 * Bluetooth simple 0x01. Any bad hex, wrong length, wrong report id, decoder rejection, or BT
 * 0x31 CRC mismatch throws an Error naming the 1-based line number.
 */
export async function decodeReportsFromHexLines(
  hexLines: readonly string[],
  opts: DecodeHexOptions = {},
): Promise<DecodedReportInfo[]> {
  const calibration = resolveCalibration(opts.calibration);
  const vendorId = dualsense.SONY_VENDOR_ID ?? SONY_VENDOR_ID;
  const productId = opts.productId ?? dualsense.PID_DUALSENSE ?? PID_DUALSENSE_DEFAULT;
  const reports: DecodedReportInfo[] = [];
  for (let index = 0; index < hexLines.length; index++) {
    const lineNumber = index + 1;
    const line = hexLines[index]!.trim();
    if (line === "" || line.startsWith("#")) continue;
    const compact = line.replace(/\s+/g, "");
    const issue = compact.length === 0 ? "is empty" : hexIssue(compact);
    if (issue !== null) {
      throw new Error(`DualSense hex line ${lineNumber}: invalid hex (${issue})`);
    }
    const bytes = decodeHexDigits(compact)!;
    reports.push(frameKind(bytes, lineNumber, vendorId, productId, calibration));
  }
  return reports;
}

/**
 * Extract a calibrated IMU sample from a decoded report using the same path as rosebutton-agent:
 * raw `gyro_x/y/z` and `accel_x/y/z` fields plus `sensorTimestamp`, calibrated with
 * `calibrateImu` (kernel gyro semantics, g accel). Returns null when the report carries no IMU
 * state (BT simple 0x01, BT audio frames, or malformed reports).
 */
export function imuSampleFromReport(report: DecodedReportInfo, calibration: ImuCalibration): ImuSample | null {
  const fields = report.fields;
  const timestamp = report.sensorTimestamp ?? fields.sensor_timestamp;
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return null;
  const numberField = (name: string): number | null => {
    const value = fields[name];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const gyroX = numberField("gyro_x");
  const gyroY = numberField("gyro_y");
  const gyroZ = numberField("gyro_z");
  const accelX = numberField("accel_x");
  const accelY = numberField("accel_y");
  const accelZ = numberField("accel_z");
  if (gyroX === null || gyroY === null || gyroZ === null || accelX === null || accelY === null || accelZ === null) {
    return null;
  }
  const calibrated = dualsense.calibrateImu([gyroX, gyroY, gyroZ], [accelX, accelY, accelZ], calibration);
  return {
    transport: report.transport,
    sensorTicks: timestamp,
    gyroDps: calibrated.gyroKernelDps,
    accelG: calibrated.accelG,
    fields,
    controls: report.controls,
  };
}
