/**
 * Spatial core public surface: DualSense hex decoding, pure geometry/measurement helpers, and
 * fixture snapshot assembly. Re-exports are explicit so decode/geometry/snapshot names stay unique.
 */
export type { DecodeHexOptions, DecodedReportInfo, ImuCalibration, ImuSample } from "./decode.ts";
export {
  decodeReportsFromHexLines,
  hatToDpad,
  imuSampleFromReport,
  normalizeStick,
  parseCalibration,
} from "./decode.ts";

export type {
  Direction,
  DpadState,
  SpatialPose,
  SpatialSnapshot,
  SpatialStick,
  SpatialTouch,
  StickState,
  TouchInfo,
  TouchZone,
  WindowSample,
  WindowStats,
} from "./geometry.ts";
export {
  DEFAULT_WINDOW_MS,
  DIRECTIONS,
  MAX_WINDOW_MS,
  MIN_WINDOW_MS,
  SECTOR_DIRECTIONS,
  STICK_DEADZONE,
  TOUCH_PANEL_HEIGHT,
  TOUCH_PANEL_WIDTH,
  TOUCH_ZONES,
  clampWindow,
  directionOf,
  dpadDirection,
  fixed,
  formatSpatialText,
  navDirection,
  pitchRollDeg,
  stickState,
  tiltWords,
  touchInfo,
  windowStats,
} from "./geometry.ts";

export type { SnapshotFixtureOptions, SnapshotHexOptions } from "./snapshot.ts";
export { SNAPSHOT_BUTTON_CONTROLS, loadFixtureDir, snapshotFromFixture, snapshotFromHexLines } from "./snapshot.ts";
