import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SpatialSnapshot } from "../src/contracts.ts";
import { loadSibling } from "../src/paths.ts";
import {
  DIRECTIONS,
  type DecodedReportInfo,
  type Direction,
  type ImuCalibration,
  SNAPSHOT_BUTTON_CONTROLS,
  STICK_DEADZONE,
  clampWindow,
  decodeReportsFromHexLines,
  directionOf,
  dpadDirection,
  formatSpatialText,
  hatToDpad,
  imuSampleFromReport,
  loadFixtureDir,
  navDirection,
  normalizeStick,
  parseCalibration,
  pitchRollDeg,
  snapshotFromFixture,
  snapshotFromHexLines,
  stickState,
  tiltWords,
  touchInfo,
  windowStats,
} from "../src/spatial/index.ts";

const FIXTURES = loadFixtureDir();
const CALIBRATION_HEX = readFileSync(join(FIXTURES, "calibration.hex"), "utf8").trim();
const REST_LINES = readFileSync(join(FIXTURES, "rest.hex"), "utf8").split(/\r?\n/);
const REST_LINE = REST_LINES.find((line) => line.trim() !== "")!;

function fixtureLines(name: string): string[] {
  return readFileSync(join(FIXTURES, `${name}.hex`), "utf8").split(/\r?\n/);
}

async function fixtureSnapshot(name: string, windowMs?: number): Promise<SpatialSnapshot> {
  return snapshotFromFixture(join(FIXTURES, `${name}.hex`), windowMs === undefined ? {} : { windowMs });
}

function bytesOfHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function hexOfBytes(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface CrcModule {
  crc32Seeded(seed: number, ...chunks: Uint8Array[]): number;
}

interface RosebuttonDualSenseModule {
  decodeSonyReport(
    vendorId: number,
    productId: number,
    reportId: number,
    data: Uint8Array,
    calibration?: ImuCalibration,
  ): {
    decoder: string;
    model?: string;
    transport: "usb" | "bt";
    fields: Record<string, unknown>;
    controls: Record<string, number>;
    seqNumber?: number;
    sensorTimestamp?: number;
    crcOk?: boolean;
  } | null;
  parseDualSenseCalibration(feature: Uint8Array): ImuCalibration | null;
  calibrateImu(
    gyro: readonly [number, number, number],
    accel: readonly [number, number, number],
    calibration: ImuCalibration,
  ): { gyroKernelDps: [number, number, number]; accelG: [number, number, number] };
}

async function buildBtWire(headerByte: number, usbPayload: Uint8Array, extra: Uint8Array): Promise<Uint8Array> {
  const crc = await loadSibling<CrcModule>("rosebutton", "src/capture/hid/crc32.ts");
  const withoutCrc = new Uint8Array(1 + 63 + 9);
  withoutCrc[0] = headerByte;
  withoutCrc.set(usbPayload, 1);
  withoutCrc.set(extra, 1 + 63);
  const checksum = crc.crc32Seeded(0xa1, Uint8Array.of(0x31), withoutCrc) >>> 0;
  const payload = new Uint8Array(77);
  payload.set(withoutCrc, 0);
  payload[73] = checksum & 0xff;
  payload[74] = (checksum >>> 8) & 0xff;
  payload[75] = (checksum >>> 16) & 0xff;
  payload[76] = (checksum >>> 24) & 0xff;
  const wire = new Uint8Array(78);
  wire[0] = 0x31;
  wire.set(payload, 1);
  return wire;
}

describe("calibration", () => {
  test("parses the 41-byte fixture with report id 0x05 and the equivalent 40-byte buffer", () => {
    const calibration = parseCalibration(CALIBRATION_HEX);
    expect(calibration).not.toBeNull();
    expect([calibration!.gyroPitchBias, calibration!.gyroYawBias, calibration!.gyroRollBias]).toEqual([0, -3, 0]);
    expect(calibration!.gyroSpeedPlus).toBe(540);
    expect(calibration!.gyroSpeedMinus).toBe(540);
    expect(calibration!.accXPlus).toBe(8202);
    expect(calibration!.accZMinus).toBe(-8229);

    const withoutId = parseCalibration(CALIBRATION_HEX.slice(2));
    expect(withoutId).toEqual(calibration);
    expect(parseCalibration(`# feature 0x05\n\n${CALIBRATION_HEX}\n`)).toEqual(calibration);
  });

  test("returns null for missing, malformed or wrongly framed calibration hex", () => {
    expect(CALIBRATION_HEX).toHaveLength(82);
    expect(parseCalibration("")).toBeNull();
    expect(parseCalibration("# only a comment\n")).toBeNull();
    expect(parseCalibration("zz")).toBeNull();
    expect(parseCalibration(CALIBRATION_HEX.slice(0, 40))).toBeNull(); // 20 bytes (hex cut, not a byte boundary)
    expect(parseCalibration(CALIBRATION_HEX.slice(0, 78))).toBeNull(); // 39 bytes
    expect(parseCalibration(`${CALIBRATION_HEX}00`)).toBeNull(); // 42 bytes
    expect(parseCalibration(`${CALIBRATION_HEX}0`)).toBeNull(); // odd hex digits
    expect(parseCalibration(`00${CALIBRATION_HEX.slice(2)}`)).toBeNull(); // 41 bytes with wrong leading id
  });

  test("treats a 40-byte calibration whose first byte is 0x05 as a no-id buffer", async () => {
    const start05 = `05${CALIBRATION_HEX.slice(4)}`;
    expect(start05).toHaveLength(80);
    const parsed = parseCalibration(start05);
    expect(parsed).not.toBeNull();
    expect(parsed!.gyroPitchBias).toBe(5);
    expect(parsed).not.toEqual(parseCalibration(CALIBRATION_HEX));
    const rosebutton = await loadSibling<RosebuttonDualSenseModule>("rosebutton", "src/capture/hid/dualsense.ts");
    expect(parsed).toEqual(rosebutton.parseDualSenseCalibration(bytesOfHex(start05)));
  });
});

describe("decoding hex lines", () => {
  test("decodes 50 USB 0x01 frames from rest.hex and ignores blank/comment lines", async () => {
    const decoded = await decodeReportsFromHexLines(REST_LINES, { calibration: parseCalibration(CALIBRATION_HEX) });
    expect(decoded).toHaveLength(50);
    for (const item of decoded) {
      expect(item.transport).toBe("usb");
      expect(item.reportId).toBe(0x01);
      expect(item.decoder).toBe("dualsense-usb-0x01");
      expect(typeof item.fields.buttons0).toBe("number");
      expect(typeof item.controls["axis.lx"]).toBe("number");
    }
    expect(decoded[0]!.fields.seq_number).toBe(247);
    expect(decoded[0]!.fields["status0.battery_kernel"]).toEqual({ percent: 100, status: "full" });
    expect(decoded[0]!.controls["imu.accel.y.calibrated"]).toBeCloseTo(0.9825117299372372, 9);

    const withComments = await decodeReportsFromHexLines(["", "  # rest capture", REST_LINE, "# trailing"], {});
    expect(withComments).toHaveLength(1);
    expect(withComments[0]!.transport).toBe("usb");
    expect(withComments[0]!.fields.seq_number).toBe(247);
    expect(await decodeReportsFromHexLines(["", " # nothing"], {})).toEqual([]);
  });

  test("rejects malformed hex and wrong wire lengths with the line number", async () => {
    await expect(decodeReportsFromHexLines(["zz"])).rejects.toThrow(/line 1.*invalid hex/i);
    await expect(decodeReportsFromHexLines(["# header", "01zz"])).rejects.toThrow(/line 2.*invalid hex/i);
    // 62-byte payload (63 wire bytes) must not hit the decoder's BT-simple fallback.
    await expect(decodeReportsFromHexLines([REST_LINE.slice(0, 126)])).rejects.toThrow(/line 1.*63 bytes/i);
    await expect(decodeReportsFromHexLines([REST_LINE.slice(0, 18)])).rejects.toThrow(/line 1.*9 bytes/i);
    await expect(decodeReportsFromHexLines([REST_LINE.slice(0, 128) + "00"])).rejects.toThrow(/line 1.*65 bytes/i);
  });

  test("distinguishes odd-length hex from non-hex characters", async () => {
    await expect(decodeReportsFromHexLines(["0"])).rejects.toThrow(/line 1: invalid hex.*odd number of hex digits/i);
    await expect(decodeReportsFromHexLines(["001"])).rejects.toThrow(/line 1: invalid hex.*odd number of hex digits/i);
    await expect(decodeReportsFromHexLines(["zz"])).rejects.toThrow(/line 1: invalid hex.*non-hex/i);
    await expect(decodeReportsFromHexLines(["# header", "01zz"])).rejects.toThrow(/line 2: invalid hex.*non-hex/i);
  });

  test("rejects calibration objects with missing or non-finite fields instead of yielding NaN controls", async () => {
    const calibration = parseCalibration(CALIBRATION_HEX)!;
    const keys = Object.keys(calibration) as Array<keyof ImuCalibration>;
    expect(keys).toHaveLength(17);
    await expect(decodeReportsFromHexLines([REST_LINE], { calibration: {} })).rejects.toThrow(
      /DualSense IMU calibration.*gyroPitchBias.*finite number/i,
    );
    await expect(decodeReportsFromHexLines([REST_LINE], { calibration: [] })).rejects.toThrow(/calibration.*finite number/i);
    await expect(decodeReportsFromHexLines([REST_LINE], { calibration: 42 })).rejects.toThrow(/object or hex string/i);
    for (const key of keys) {
      const missing: Record<string, unknown> = { ...calibration };
      delete missing[key];
      await expect(decodeReportsFromHexLines([REST_LINE], { calibration: missing })).rejects.toThrow(
        new RegExp(`"${key}".*finite number`),
      );
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0"]) {
        await expect(
          decodeReportsFromHexLines([REST_LINE], { calibration: { ...calibration, [key]: bad } }),
        ).rejects.toThrow(new RegExp(`"${key}".*finite number`));
      }
    }
    const [fromObject] = await decodeReportsFromHexLines([REST_LINE], { calibration });
    const [fromHex] = await decodeReportsFromHexLines([REST_LINE], { calibration: CALIBRATION_HEX });
    expect(fromHex!.controls).toEqual(fromObject!.controls);
    expect(fromObject!.controls["imu.accel.y.calibrated"]).toBeCloseTo(0.9825117299372372, 9);
  });

  test("rejects report ids that do not match the frame length", async () => {
    await expect(decodeReportsFromHexLines([`02${REST_LINE.slice(2)}`])).rejects.toThrow(/line 1.*report id 0x01/i);
    await expect(decodeReportsFromHexLines([`01${"00".repeat(77)}`])).rejects.toThrow(/line 1.*report id 0x31/i);
    await expect(decodeReportsFromHexLines([`31${"00".repeat(9)}`])).rejects.toThrow(/line 1.*report id 0x01/i);
  });

  test("decodes Bluetooth 0x31 only with a valid CRC and rejects a corrupted frame", async () => {
    const usbWire = bytesOfHex(REST_LINE);
    const usbPayload = usbWire.subarray(1);
    const extra = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
    const btWire = await buildBtWire(0x11, usbPayload, extra);
    const calibration = parseCalibration(CALIBRATION_HEX)!;
    const [bt] = await decodeReportsFromHexLines([hexOfBytes(btWire)], { calibration });
    expect(bt!.transport).toBe("bt");
    expect(bt!.reportId).toBe(0x31);
    expect(bt!.decoder).toBe("dualsense-bt-0x31");
    expect(bt!.crcOk).toBe(true);
    expect(bt!.fields.bt_extra_9).toBe("010203040506070809");
    expect(bt!.seqNumber).toBe(247);
    expect(bt!.controls).toEqual(
      (await decodeReportsFromHexLines([REST_LINE], { calibration }))[0]!.controls,
    );

    const corrupt = btWire.slice();
    corrupt[10] = (corrupt[10]! ^ 0xff) & 0xff;
    await expect(decodeReportsFromHexLines(["# corrupt", hexOfBytes(corrupt)])).rejects.toThrow(
      /line 2.*CRC mismatch/i,
    );

    // Audio-variant header (bit 1) carries raw bytes instead of controller state.
    const audioWire = await buildBtWire(0x12, usbPayload, extra);
    const [audio] = await decodeReportsFromHexLines([hexOfBytes(audioWire)]);
    expect(audio!.controls).toEqual({});
    expect(typeof audio!.fields.audio_frame).toBe("string");
    expect((audio!.fields.audio_frame as string).length).toBe(144);
  });

  test("decodes the 10-byte Bluetooth simple 0x01 frame without IMU/touch/battery", async () => {
    const [simple] = await decodeReportsFromHexLines(["017d7e8382280001ff00"]);
    expect(simple!.transport).toBe("bt");
    expect(simple!.reportId).toBe(0x01);
    expect(simple!.decoder).toBe("dualsense-bt-simple-0x01");
    expect(simple!.sensorTimestamp).toBeUndefined();
    expect(simple!.fields["status0.battery_kernel"]).toBeUndefined();
    expect(simple!.controls["face.bottom"]).toBe(1);
    expect(simple!.controls["meta.ps"]).toBe(1);
    expect(simple!.controls["trigger.l2.value"]).toBe(1);
  });

  test("re-exports rosebutton stick/hat helpers with exact endpoints and hat mapping", () => {
    expect(normalizeStick(0)).toBe(-1);
    expect(normalizeStick(127)).toBe(-1 / 128);
    expect(normalizeStick(128)).toBe(0);
    expect(normalizeStick(255)).toBe(1);
    expect(hatToDpad(0)).toEqual({ up: true, down: false, left: false, right: false });
    expect(hatToDpad(1)).toEqual({ up: true, down: false, left: false, right: true });
    expect(hatToDpad(5)).toEqual({ up: false, down: true, left: true, right: false });
    expect(hatToDpad(7)).toEqual({ up: true, down: false, left: true, right: false });
    for (const released of [8, 9, 15, 0x18]) {
      expect(hatToDpad(released)).toEqual({ up: false, down: false, left: false, right: false });
    }
  });

  test("hatToDpad sweeps all 16 hat values and masks wider input to four bits", () => {
    const released = { up: false, down: false, left: false, right: false };
    const expected = [
      { up: true, down: false, left: false, right: false },
      { up: true, down: false, left: false, right: true },
      { up: false, down: false, left: false, right: true },
      { up: false, down: true, left: false, right: true },
      { up: false, down: true, left: false, right: false },
      { up: false, down: true, left: true, right: false },
      { up: false, down: false, left: true, right: false },
      { up: true, down: false, left: true, right: false },
    ];
    for (let hat = 0; hat <= 15; hat++) {
      expect(hatToDpad(hat)).toEqual(hat <= 7 ? expected[hat]! : released);
    }
    expect(hatToDpad(16)).toEqual(expected[0]!);
    expect(hatToDpad(23)).toEqual(expected[7]!);
    expect(hatToDpad(0x18)).toEqual(released);
    expect(hatToDpad(0x27)).toEqual(expected[7]!);
  });

  test("decodes fixture controls for r2-half, cross-pressed, sticks and d-pad", async () => {
    const calibration = parseCalibration(CALIBRATION_HEX)!;
    const firstReport = async (name: string): Promise<DecodedReportInfo> => {
      const reports = await decodeReportsFromHexLines(fixtureLines(name), { calibration });
      expect(reports).toHaveLength(50);
      return reports[0]!;
    };

    const r2Half = await firstReport("r2-half");
    expect(r2Half.fields.right_trigger).toBe(128);
    expect(r2Half.controls["trigger.r2.value"]).toBeCloseTo(0.5019607843137255, 12);
    expect(r2Half.controls["trigger.r2"]).toBe(0);

    const cross = await firstReport("cross-pressed");
    expect(cross.fields["buttons0.cross"]).toBe(true);
    expect(cross.controls["face.bottom"]).toBe(1);

    const stickUp = await firstReport("left-stick-up");
    expect(stickUp.controls["axis.lx"]).toBe(0);
    expect(stickUp.controls["axis.ly"]).toBe(-1);

    const stickDiagonal = await firstReport("stick-up-right");
    expect(stickDiagonal.controls["axis.lx"]).toBe(1);
    expect(stickDiagonal.controls["axis.ly"]).toBe(-1);

    const dpad = await firstReport("dpad-up-right");
    expect(dpad.controls["dpad.up"]).toBe(1);
    expect(dpad.controls["dpad.right"]).toBe(1);
  });

  test("imuSampleFromReport matches rosebutton calibrateImu and returns null for non-IMU reports", async () => {
    const calibration = parseCalibration(CALIBRATION_HEX)!;
    const [restReport] = await decodeReportsFromHexLines([REST_LINE], { calibration });
    const sample = imuSampleFromReport(restReport!, calibration);
    expect(sample).not.toBeNull();
    const rosebutton = await loadSibling<RosebuttonDualSenseModule>("rosebutton", "src/capture/hid/dualsense.ts");
    const fields = restReport!.fields;
    const raw = (name: string): number => fields[name] as number;
    const expected = rosebutton.calibrateImu(
      [raw("gyro_x"), raw("gyro_y"), raw("gyro_z")],
      [raw("accel_x"), raw("accel_y"), raw("accel_z")],
      calibration,
    );
    expect(sample!.transport).toBe("usb");
    expect(sample!.sensorTicks).toBe(restReport!.sensorTimestamp!);
    expect(sample!.gyroDps).toEqual(expected.gyroKernelDps);
    expect(sample!.accelG).toEqual(expected.accelG);
    expect(sample!.fields).toBe(restReport!.fields);
    expect(sample!.controls).toBe(restReport!.controls);

    const [simple] = await decodeReportsFromHexLines(["017d7e8382280001ff00"]);
    expect(imuSampleFromReport(simple!, calibration)).toBeNull();
    const usbWire = bytesOfHex(REST_LINE);
    const audioWire = await buildBtWire(0x12, usbWire.subarray(1), Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9));
    const [audio] = await decodeReportsFromHexLines([hexOfBytes(audioWire)]);
    expect(imuSampleFromReport(audio!, calibration)).toBeNull();

    const { sensorTimestamp: _dropped, ...withoutTimestamp } = restReport!;
    const noTimestamp: DecodedReportInfo = {
      ...withoutTimestamp,
      fields: { ...fields, sensor_timestamp: undefined },
    };
    expect(imuSampleFromReport(noTimestamp, calibration)).toBeNull();
    expect(imuSampleFromReport({ ...noTimestamp, fields: { sensor_timestamp: 123 } }, calibration)).toBeNull();
  });
});

describe("geometry", () => {
  test("DIRECTIONS lists the eight compass labels without none", () => {
    expect(DIRECTIONS).toHaveLength(8);
    expect([...DIRECTIONS].sort()).toEqual(
      ["up", "up-right", "right", "down-right", "down", "down-left", "left", "up-left"].sort(),
    );
    expect((DIRECTIONS as readonly string[]).includes("none")).toBe(false);
    expect(STICK_DEADZONE).toBe(0.2);
  });

  test("directionOf covers all eight sectors, the 0.2 deadzone and counterclockwise 22.5° boundaries", () => {
    const sectors: Array<[number, number, Direction]> = [
      [1, 0, "right"],
      [1, 1, "up-right"],
      [0, 1, "up"],
      [-1, 1, "up-left"],
      [-1, 0, "left"],
      [-1, -1, "down-left"],
      [0, -1, "down"],
      [1, -1, "down-right"],
    ];
    for (const [x, y, direction] of sectors) expect(directionOf(x, y)).toBe(direction);
    expect(directionOf(0, 0)).toBe("none");
    expect(directionOf(0.2, 0)).toBe("none");
    expect(directionOf(0.21, 0)).toBe("right");
    expect(directionOf(0.15, 0.1)).toBe("none");
    expect(directionOf(Number.NaN, 1)).toBe("none");
    expect(directionOf(1, 0, Number.NaN)).toBe("none");
    expect(directionOf(0.1, 0.1, Number.POSITIVE_INFINITY)).toBe("none");

    const tan = Math.tan(Math.PI / 8);
    expect(directionOf(1, tan)).toBe("up-right");
    expect(directionOf(1, -tan)).toBe("right");
    expect(directionOf(-tan, 1)).toBe("up-left");
    expect(directionOf(-1, -tan)).toBe("down-left");
    expect(Math.cos((22.5 * Math.PI) / 180)).toBeCloseTo(1 / Math.hypot(1, tan), 12);
    expect(directionOf(Math.cos((22.5 * Math.PI) / 180), Math.sin((22.5 * Math.PI) / 180))).toBe("up-right");
    expect(directionOf(Math.cos((-22.5 * Math.PI) / 180), Math.sin((-22.5 * Math.PI) / 180))).toBe("right");
  });

  test("stickState clips magnitude to 1 without clipping x/y and zeroes non-finite input", () => {
    expect(stickState(1, 1)).toEqual({ dir: "up-right", magnitude: 1, x: 1, y: 1 });
    expect(stickState(0.5, 0)).toEqual({ dir: "right", magnitude: 0.5, x: 0.5, y: 0 });
    expect(stickState(0.1, 0)).toEqual({ dir: "none", magnitude: 0.1, x: 0.1, y: 0 });
    expect(stickState(Number.NaN, 1)).toEqual({ dir: "none", magnitude: 0, x: 0, y: 0 });
    expect(stickState(1, Number.POSITIVE_INFINITY)).toEqual({ dir: "none", magnitude: 0, x: 0, y: 0 });
  });

  test("dpadDirection and navDirection implement dpad > left stick > right stick priority", () => {
    expect(dpadDirection({ up: true, down: false, left: false, right: true })).toBe("up-right");
    expect(dpadDirection({ up: false, down: true, left: true, right: false })).toBe("down-left");
    expect(dpadDirection({ up: false, down: true, left: false, right: false })).toBe("down");
    expect(dpadDirection({ up: false, down: false, left: false, right: false })).toBe("none");
    const idle = stickState(0, 0);
    const left = stickState(0, 1);
    const right = stickState(1, 0);
    expect(navDirection("down", left, right)).toBe("down");
    expect(navDirection("none", left, right)).toBe("up");
    expect(navDirection("none", idle, right)).toBe("right");
    expect(navDirection("none", idle, idle)).toBe("none");
  });

  test("touchInfo maps the 3x3 grid at exact raw boundaries and clamps out-of-range values", () => {
    expect(touchInfo(0, 0, 960, 540)).toEqual({
      slot: 0,
      id: 0,
      raw_x: 960,
      raw_y: 540,
      norm_x: 0.5,
      norm_y: 0.5,
      cell_x: 1,
      cell_y: 1,
      zone: "center",
    });
    expect(touchInfo(0, 0, 639, 359)).toMatchObject({ cell_x: 0, cell_y: 0, zone: "top-left" });
    expect(touchInfo(0, 0, 640, 360)).toMatchObject({ cell_x: 1, cell_y: 1, zone: "center" });
    expect(touchInfo(0, 0, 1279, 719)).toMatchObject({ cell_x: 1, cell_y: 1, zone: "center" });
    expect(touchInfo(0, 0, 1280, 720)).toMatchObject({ cell_x: 2, cell_y: 2, zone: "bottom-right" });
    expect(touchInfo(1, 7, 1919, 1079)).toMatchObject({
      slot: 1,
      id: 7,
      cell_x: 2,
      cell_y: 2,
      zone: "bottom-right",
    });
    expect(touchInfo(0, 127, 4095, 4095)).toMatchObject({ cell_x: 2, cell_y: 2, zone: "bottom-right" });
    expect(touchInfo(0, 0, -100, -100)).toMatchObject({ cell_x: 0, cell_y: 0, zone: "top-left" });
    expect(() => touchInfo(0, 0, Number.NaN, 0)).toThrow("touch coordinates must be finite");
    expect(() => touchInfo(0, 0, 0, Number.POSITIVE_INFINITY)).toThrow("touch coordinates must be finite");
  });

  test("pitchRollDeg handles front hemisphere, back hemisphere, ties and the south pole", () => {
    const up = pitchRollDeg([0, 0.5, -Math.sqrt(3) / 2]);
    expect(up.pitchDeg).toBeCloseTo(60, 9);
    expect(up.rollDeg).toBeCloseTo(0, 9);
    const right = pitchRollDeg([Math.SQRT1_2, Math.SQRT1_2, 0]);
    expect(right.pitchDeg).toBeCloseTo(0, 9);
    expect(right.rollDeg).toBeCloseTo(45, 9);

    expect(pitchRollDeg([0, -1, 0])).toEqual({ pitchDeg: -180, rollDeg: 180 });
    const rolledPast = pitchRollDeg([Math.sin((120 * Math.PI) / 180), -0.5, 0]);
    expect(rolledPast.pitchDeg).toBeCloseTo(0, 9);
    expect(rolledPast.rollDeg).toBeCloseTo(120, 9);
    const nosePast = pitchRollDeg([0, -0.5, -Math.sqrt(3) / 2]);
    expect(nosePast.pitchDeg).toBeCloseTo(120, 9);
    expect(nosePast.rollDeg).toBeCloseTo(0, 9);
    // A 45/45 tie in the back hemisphere goes to the roll family (total roll 135°).
    const tie = pitchRollDeg([1, -1, -1]);
    expect(tie.pitchDeg).toBeCloseTo(45, 9);
    expect(tie.rollDeg).toBeCloseTo(135, 9);

    expect(() => pitchRollDeg([Number.NaN, 1, 0])).toThrow("gravity vector components must be finite");
  });

  test("tiltWords matches rosebutton wording, deadzones, order and tie rules", () => {
    expect(tiltWords(0, 0, 1)).toBe("flat face up");
    expect(tiltWords(15, 15, 1)).toBe("flat face up");
    expect(tiltWords(16, 0, 1)).toBe("nose up 16 deg");
    expect(tiltWords(-60, 0, 0.5)).toBe("nose down 60 deg");
    expect(tiltWords(0, 45, 1)).toBe("tilted right 45 deg");
    expect(tiltWords(0, -45, 1)).toBe("tilted left 45 deg");
    expect(tiltWords(0, 60, 1)).toBe("on its side 60 deg");
    expect(tiltWords(0, -120, 0.5)).toBe("on its side 120 deg");
    expect(tiltWords(60, 60, 1)).toBe("on its side 60 deg");
    expect(tiltWords(135, 0, -0.707)).toBe("upside down");
    expect(tiltWords(135, 0, -0.7)).toBe("upside down");
    expect(tiltWords(135, 0, -0.699)).toBe("nose up 135 deg");
    expect(tiltWords(-180, 180, -1)).toBe("upside down");
    expect(() => tiltWords(Number.NaN, 0, 1)).toThrow("tilt classification needs finite pitch, roll and upY");
  });

  test("windowStats mirrors rosebutton means, variance, rate and still thresholds", () => {
    expect(() => windowStats([])).toThrow("windowStats needs at least one sample");
    const stats = windowStats([
      { sensorTicks: 100, gyroDps: [0, 0, 0], accelG: [0, 1, 0] },
      { sensorTicks: 100 + 3_000_000, gyroDps: [2, 0, 0], accelG: [0, 1, 0] },
    ]);
    expect(stats.count).toBe(2);
    expect(stats.rateHz).toBe(1);
    expect(stats.gyroMeanDps).toEqual([1, 0, 0]);
    expect(stats.gyroMagnitudeDps).toBe(1);
    expect(stats.accelMeanG).toEqual([0, 1, 0]);
    expect(stats.accelMagnitudeG).toBe(1);
    expect(stats.accelVarianceG2).toBe(0);
    expect(stats.still).toBe(false);

    const resting = windowStats([
      { sensorTicks: 0, accelG: [0, 1, 0] },
      { sensorTicks: 12, gyroDps: [0, 0.5, 0], accelG: [0, 1, 0] },
    ]);
    expect(resting.still).toBe(true);
    expect(resting.rateHz).toBe(250_000);

    const wrapped = windowStats([
      { sensorTicks: 4_294_967_290, gyroDps: [0, 0, 0], accelG: [0, 1, 0] },
      { sensorTicks: 4, gyroDps: [0, 0, 0], accelG: [0, 1, 0] },
    ]);
    expect(wrapped.rateHz).toBe(300_000);

    const noisy = windowStats([
      { gyroDps: [0, 0, 1.0], accelG: [0, 1, 0] },
      { gyroDps: [0, 0, 1.0], accelG: [0.1, 1, 0] },
    ]);
    expect(noisy.still).toBe(false);
    expect(noisy.rateHz).toBe(0);
    expect(noisy.accelVarianceG2).toBeGreaterThan(0.001);
  });

  test("clampWindow rounds and clamps 20..2000 with non-finite defaulting to 200", () => {
    expect(clampWindow(undefined)).toBe(200);
    expect(clampWindow(Number.NaN)).toBe(200);
    expect(clampWindow(Number.POSITIVE_INFINITY)).toBe(200);
    expect(clampWindow(1)).toBe(20);
    expect(clampWindow(19.4)).toBe(20);
    expect(clampWindow(123.6)).toBe(124);
    expect(clampWindow(2001)).toBe(2000);
    expect(clampWindow(5000)).toBe(2000);
  });
});

describe("snapshot fixtures", () => {
  test("rest.hex matches the recon 11 baseline", async () => {
    const snapshot = await fixtureSnapshot("rest");
    expect(snapshot.window_ms).toBe(200);
    expect(snapshot.transport).toBe("usb");
    expect(snapshot.reports).toBe(50);
    expect(Math.abs(snapshot.rate_hz - 249.665)).toBeLessThan(0.5);
    expect(snapshot.rate_hz).toBeCloseTo(249.66499034458863, 6);
    expect(snapshot.pose.pitch_deg).toBeCloseTo(-9.85400256278401, 5);
    expect(snapshot.pose.roll_deg).toBeCloseTo(-0.2726688296851035, 5);
    expect(snapshot.pose.tilt).toBe("flat face up");
    expect(snapshot.nav).toBe("none");
    expect(snapshot.dpad).toBe("none");
    expect(snapshot.touches).toEqual([]);
    expect(snapshot.buttons).toEqual([]);
    expect(snapshot.battery).toEqual({ percent: 100, status: "full" });
    expect(snapshot.sticks.left).toEqual({
      dir: "none",
      magnitude: 0.0078125,
      x: -0.0078125,
      y: 0,
    });
    expect(snapshot.sticks.left.magnitude).toBe(0.0078125);
    expect(snapshot.sticks.right).toEqual({
      dir: "none",
      magnitude: Math.hypot(-0.015625, 0.0234375),
      x: -0.015625,
      y: 0.0234375,
    });
    expect(formatSpatialText(snapshot)).toBe(
      "space 250 Hz, 50 reports | pose pitch -9.85 roll -0.27 deg | tilt flat face up | nav none | " +
        "sticks L none 0.01 (-0.01,0.00) R none 0.03 (-0.02,0.02) | dpad none | touch none",
    );
  });

  test("pose fixtures report the expected pitch, roll and tilt phrase", async () => {
    const cases: Array<[string, number, number, string]> = [
      ["nose-up-60", 60, 0, "nose up 60 deg"],
      ["nose-down-60", -60, 0, "nose down 60 deg"],
      ["roll-right-45", 0, 45, "tilted right 45 deg"],
      ["roll-left-45", 0, -45, "tilted left 45 deg"],
      ["pitch-roll-30-45", 30, 45, "tilted right 45 deg"],
    ];
    for (const [name, pitch, roll, tilt] of cases) {
      const snapshot = await fixtureSnapshot(name);
      expect(snapshot.pose.pitch_deg).toBeCloseTo(pitch, 1);
      expect(snapshot.pose.roll_deg).toBeCloseTo(roll, 1);
      expect(snapshot.pose.tilt).toBe(tilt);
    }
    const upsideDown = await fixtureSnapshot("upside-down");
    expect(upsideDown.pose.pitch_deg).toBeCloseTo(-180, 1);
    expect(upsideDown.pose.roll_deg).toBeCloseTo(180, 1);
    expect(upsideDown.pose.tilt).toBe("upside down");
  });

  test("stick and d-pad fixtures drive nav and buttons", async () => {
    const stickUp = await fixtureSnapshot("left-stick-up");
    expect(stickUp.nav).toBe("up");
    expect(stickUp.dpad).toBe("none");
    expect(stickUp.sticks.left).toEqual({ dir: "up", magnitude: 1, x: 0, y: 1 });

    const stickDiagonal = await fixtureSnapshot("stick-up-right");
    expect(stickDiagonal.nav).toBe("up-right");
    expect(stickDiagonal.sticks.left).toEqual({ dir: "up-right", magnitude: 1, x: 1, y: 1 });

    const dpad = await fixtureSnapshot("dpad-up-right");
    expect(dpad.dpad).toBe("up-right");
    expect(dpad.nav).toBe("up-right");
    expect(dpad.sticks.left.dir).toBe("none");
    expect(dpad.buttons).toEqual(["dpad.right", "dpad.up"]);
  });

  test("touch fixtures report active slots only with raw, normalised and grid coordinates", async () => {
    const centre = await fixtureSnapshot("touch-centre");
    expect(centre.touches).toEqual([
      {
        slot: 0,
        id: 0,
        raw_x: 960,
        raw_y: 540,
        norm_x: 0.5,
        norm_y: 0.5,
        cell_x: 1,
        cell_y: 1,
        zone: "center",
      },
    ]);

    const topLeft = await fixtureSnapshot("touch-top-left");
    expect(topLeft.touches).toEqual([
      {
        slot: 0,
        id: 0,
        raw_x: 0,
        raw_y: 0,
        norm_x: 0,
        norm_y: 0,
        cell_x: 0,
        cell_y: 0,
        zone: "top-left",
      },
    ]);

    const bottomRight = await fixtureSnapshot("touch-bottom-right");
    expect(bottomRight.touches).toEqual([
      {
        slot: 1,
        id: 7,
        raw_x: 1919,
        raw_y: 1079,
        norm_x: 1919 / 1920,
        norm_y: 1079 / 1080,
        cell_x: 2,
        cell_y: 2,
        zone: "bottom-right",
      },
    ]);
    expect(bottomRight.touches[0]!.norm_x).toBeCloseTo(0.999, 3);
    expect(bottomRight.touches[0]!.norm_y).toBeCloseTo(0.999, 2);

    const two = await fixtureSnapshot("touch-two");
    expect(two.touches.map((touch) => touch.slot)).toEqual([0, 1]);
    expect(two.touches).toEqual([
      {
        slot: 0,
        id: 3,
        raw_x: 100,
        raw_y: 200,
        norm_x: 100 / 1920,
        norm_y: 200 / 1080,
        cell_x: 0,
        cell_y: 0,
        zone: "top-left",
      },
      {
        slot: 1,
        id: 7,
        raw_x: 1800,
        raw_y: 1000,
        norm_x: 1800 / 1920,
        norm_y: 1000 / 1080,
        cell_x: 2,
        cell_y: 2,
        zone: "bottom-right",
      },
    ]);
  });

  test("snapshotFromHexLines clamps window_ms without time-filtering fixture reports", async () => {
    const lines = fixtureLines("rest");
    expect((await snapshotFromHexLines(lines, { windowMs: 1 })).window_ms).toBe(20);
    expect((await snapshotFromHexLines(lines, { windowMs: 5000 })).window_ms).toBe(2000);
    expect((await snapshotFromHexLines(lines, { windowMs: Number.NaN })).window_ms).toBe(200);
    const short = await snapshotFromHexLines(lines, { windowMs: 1 });
    expect(short.reports).toBe(50);
  });

  test("synthetic button and battery bits map to sorted canonical control names", async () => {
    const wire = bytesOfHex(REST_LINE);
    wire[8] = 0x28; // released hat + cross (face.bottom)
    wire[9] = 0x17; // l1, r1, l2 digital, create
    wire[10] = 0x17; // ps, touchpad click, mute, edge fn1
    wire[53] = 0x15; // status0: capacity 5, charging
    const snapshot = await snapshotFromHexLines([hexOfBytes(wire)]);
    expect(snapshot.buttons).toEqual([
      "edge.fn1",
      "face.bottom",
      "meta.create",
      "meta.ps",
      "mute",
      "shoulder.l1",
      "shoulder.r1",
      "touchpad.click",
      "trigger.l2",
    ]);
    expect(snapshot.buttons).toEqual([...snapshot.buttons].sort());
    for (const name of snapshot.buttons) expect((SNAPSHOT_BUTTON_CONTROLS as readonly string[]).includes(name)).toBe(true);
    expect(snapshot.battery).toEqual({ percent: 55, status: "charging" });
  });

  test("Bluetooth 0x31 snapshot works and BT-simple-only snapshots fail clearly", async () => {
    const usbWire = bytesOfHex(REST_LINE);
    const btWire = await buildBtWire(0x11, usbWire.subarray(1), new Uint8Array(9));
    const btSnapshot = await snapshotFromHexLines([hexOfBytes(btWire)]);
    expect(btSnapshot.transport).toBe("bt");
    expect(btSnapshot.reports).toBe(1);
    expect(btSnapshot.rate_hz).toBe(0);
    expect(btSnapshot.battery).toEqual({ percent: 100, status: "full" });
    expect(btSnapshot.buttons).toEqual([]);

    await expect(snapshotFromHexLines(["017d7e8382280001ff00"])).rejects.toThrow(/no IMU data/i);
  });

  test("comments/blank lines are ignored and custom calibration hex is honoured", async () => {
    const withComments = await snapshotFromHexLines(["", "# rest", REST_LINE, "  # end  "], {
      calibrationHex: CALIBRATION_HEX,
    });
    expect(withComments.reports).toBe(1);
    expect(withComments.transport).toBe("usb");
    expect(withComments.pose.tilt).toBe("flat face up");
    await expect(snapshotFromHexLines([REST_LINE], { calibrationHex: "zz" })).rejects.toThrow(
      /cannot parse.*calibrationHex/i,
    );
    await expect(snapshotFromHexLines(["", " # empty"])).rejects.toThrow(/no reports from the DualSense in 200 ms/);
  });

  test("snapshotFromFixture decodes bundled files and reports missing paths clearly", async () => {
    const direct = await snapshotFromFixture(join(FIXTURES, "rest.hex"));
    expect(direct.reports).toBe(50);
    const withCalibration = await snapshotFromFixture(join(FIXTURES, "rest.hex"), {
      windowMs: 250,
      calibrationPath: join(FIXTURES, "calibration.hex"),
    });
    expect(withCalibration.window_ms).toBe(250);
    expect(withCalibration.pose.pitch_deg).toBeCloseTo(direct.pose.pitch_deg, 9);
    expect(loadFixtureDir().endsWith(join("src", "spatial", "fixtures"))).toBe(true);

    await expect(snapshotFromFixture(join(FIXTURES, "missing.hex"))).rejects.toThrow(
      /missing\.hex.*not readable/i,
    );
    await expect(
      snapshotFromFixture(join(FIXTURES, "rest.hex"), { calibrationPath: join(FIXTURES, "missing-cal.hex") }),
    ).rejects.toThrow(/missing-cal\.hex.*not readable/i);
  });

  test("all 39 bundled fixtures snapshot to 50 USB reports at ~250 Hz with expected geometry", async () => {
    const files = readdirSync(FIXTURES)
      .filter((name) => name.endsWith(".hex") && name !== "calibration.hex")
      .sort();
    expect(files).toHaveLength(39);
    const snapshots = new Map<string, SpatialSnapshot>();
    for (const file of files) {
      const snapshot = await snapshotFromFixture(join(FIXTURES, file));
      expect(snapshot.reports).toBe(50);
      expect(snapshot.transport).toBe("usb");
      expect(Math.abs(snapshot.rate_hz - 249.665)).toBeLessThan(0.5);
      snapshots.set(file.replace(/\.hex$/, ""), snapshot);
    }
    const snap = (name: string): SpatialSnapshot => {
      const snapshot = snapshots.get(name);
      if (snapshot === undefined) throw new Error(`missing fixture snapshot: ${name}`);
      return snapshot;
    };

    expect(snap("rest").pose.tilt).toBe("flat face up");
    expect(snap("nose-up-60").pose.pitch_deg).toBeCloseTo(60, 1);
    expect(snap("nose-up-60").pose.tilt).toBe("nose up 60 deg");
    expect(snap("roll-right-45").pose.roll_deg).toBeCloseTo(45, 1);
    expect(snap("roll-right-45").pose.tilt).toBe("tilted right 45 deg");
    expect(
      snap("touch-two").touches.map((touch) => [touch.slot, touch.id, touch.raw_x, touch.raw_y, touch.zone]),
    ).toEqual([
      [0, 3, 100, 200, "top-left"],
      [1, 7, 1800, 1000, "bottom-right"],
    ]);
    expect(snap("nose-up-134").pose.pitch_deg).toBeCloseTo(134, 1);
    expect(snap("nose-up-134").pose.tilt).toBe("nose up 134 deg");
    expect(snap("nose-up-135").pose.pitch_deg).toBeCloseTo(135, 1);
    expect(snap("nose-up-135").pose.tilt).toBe("upside down");
    expect(snap("roll-right-120").pose.roll_deg).toBeCloseTo(120, 1);
    expect(snap("roll-right-120").pose.tilt).toBe("on its side 120 deg");
    expect(snap("roll-left-120").pose.roll_deg).toBeCloseTo(-120, 1);
    expect(snap("roll-left-120").pose.tilt).toBe("on its side 120 deg");
    expect(snap("roll-right-95").pose.roll_deg).toBeCloseTo(95, 1);
    expect(snap("roll-right-95").pose.tilt).toBe("on its side 95 deg");
    expect(snap("tilt-60-60").pose.pitch_deg).toBeCloseTo(60, 1);
    expect(snap("tilt-60-60").pose.roll_deg).toBeCloseTo(60, 1);
    expect(snap("tilt-60-60").pose.tilt).toBe("on its side 60 deg");
    expect(snap("flat-14-5").pose.tilt).toBe("flat face up");
    expect(snap("nose-up-16").pose.pitch_deg).toBeCloseTo(16, 1);
    expect(snap("nose-up-16").pose.tilt).toBe("nose up 16 deg");

    const stale = snap("touch-stale-slot").touches;
    expect(stale).toHaveLength(1);
    expect(stale[0]).toMatchObject({ slot: 0, id: 5, raw_x: 200, raw_y: 900, zone: "bottom-left" });
    const changed = snap("touch-window-change").touches;
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ slot: 1, id: 7, raw_x: 1800, raw_y: 1000, zone: "bottom-right" });
    expect(snap("touch-boundary-640-360").touches).toHaveLength(1);
    expect(snap("touch-boundary-640-360").touches[0]).toMatchObject({ raw_x: 640, raw_y: 360, zone: "center" });
    expect(snap("touch-boundary-1280-720").touches[0]).toMatchObject({ raw_x: 1280, raw_y: 720, zone: "bottom-right" });
    expect(snap("touch-top").touches[0]).toMatchObject({ raw_x: 960, raw_y: 0, zone: "top" });
    expect(snap("touch-bottom").touches[0]).toMatchObject({ raw_x: 960, raw_y: 1079, zone: "bottom" });
    expect(snap("touch-left").touches[0]).toMatchObject({ raw_x: 0, raw_y: 540, zone: "left" });
    expect(snap("touch-right").touches[0]).toMatchObject({ raw_x: 1919, raw_y: 540, zone: "right" });
    expect(snap("cross-pressed").buttons).toEqual(["face.bottom"]);
  });

  test("all 39 fixtures (1950 frames) match rosebutton decodeSonyReport exactly", async () => {
    const rosebutton = await loadSibling<RosebuttonDualSenseModule>("rosebutton", "src/capture/hid/dualsense.ts");
    const calibration = parseCalibration(CALIBRATION_HEX)!;
    const files = readdirSync(FIXTURES)
      .filter((name) => name.endsWith(".hex") && name !== "calibration.hex")
      .sort();
    expect(files).toHaveLength(39);
    let frames = 0;
    for (const file of files) {
      const lines = readFileSync(join(FIXTURES, file), "utf8")
        .split(/\r?\n/)
        .filter((line) => line.trim() !== "");
      const decoded = await decodeReportsFromHexLines(lines, { calibration });
      expect(decoded).toHaveLength(lines.length);
      lines.forEach((line, index) => {
        const wire = bytesOfHex(line.trim());
        const reportId = wire[0]!;
        const direct = rosebutton.decodeSonyReport(0x054c, 0x0ce6, reportId, wire.subarray(1), calibration);
        expect(direct).not.toBeNull();
        const actual = decoded[index]!;
        expect(actual.decoder).toBe(direct!.decoder);
        expect(actual.transport).toBe(direct!.transport);
        expect(actual.seqNumber).toBe(direct!.seqNumber);
        expect(actual.sensorTimestamp).toBe(direct!.sensorTimestamp);
        expect(actual.crcOk).toEqual(direct!.crcOk);
        expect(actual.fields).toEqual(direct!.fields);
        expect(actual.controls).toEqual(direct!.controls);
        frames++;
      });
    }
    expect(frames).toBe(1950);
  });
});
