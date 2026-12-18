import { describe, expect, test } from "bun:test";
import type { PaneRect, SpatialActionTarget, SpatialSnapshot, SpatialStick, SpatialTouch, TmuxAction } from "../src/contracts.ts";
import {
  actionSignature,
  actionsForSnapshot,
  classifyStickAxis,
  classifyTilt,
  formatTmuxArgv,
  mapButtonActions,
  mapNavAction,
  mapStickActions,
  mapTiltAction,
  mapTouchAction,
} from "../src/spatial/actions.ts";
import { SpatialActionPlanner } from "../src/spatial/plan.ts";

const target: SpatialActionTarget = { session: "main", window: "0" };
const fullTarget: SpatialActionTarget = { session: "main", window: "main:0" };

function stick(dir: string, magnitude: number, x: number, y: number): SpatialStick {
  return { dir, magnitude, x, y };
}

function touch(overrides: Partial<SpatialTouch> = {}): SpatialTouch {
  return {
    slot: 0,
    id: 1,
    raw_x: 0,
    raw_y: 0,
    norm_x: 0,
    norm_y: 0,
    cell_x: 0,
    cell_y: 0,
    zone: "top-left",
    ...overrides,
  };
}

function snapshot(overrides: Partial<SpatialSnapshot> = {}): SpatialSnapshot {
  const base: SpatialSnapshot = {
    window_ms: 200,
    transport: "usb",
    rate_hz: 250,
    reports: 50,
    pose: { pitch_deg: 0, roll_deg: 0, tilt: "flat face up" },
    nav: "none",
    dpad: "none",
    sticks: { left: stick("none", 0, 0, 0), right: stick("none", 0, 0, 0) },
    touches: [],
    buttons: [],
    battery: null,
  };
  return { ...base, ...overrides };
}

function argv(action: TmuxAction | null | undefined): string[] | null {
  return action ? action.argv : null;
}

describe("mapNavAction", () => {
  test("cardinal and diagonal nav map to exact argv with vertical-priority diagonals", () => {
    expect(argv(mapNavAction(snapshot({ nav: "up" }), target))).toEqual(["select-pane", "-t", "main:0", "-U"]);
    expect(argv(mapNavAction(snapshot({ nav: "down" }), target))).toEqual(["select-pane", "-t", "main:0", "-D"]);
    expect(argv(mapNavAction(snapshot({ nav: "left" }), target))).toEqual(["select-pane", "-t", "main:0", "-L"]);
    expect(argv(mapNavAction(snapshot({ nav: "right" }), target))).toEqual(["select-pane", "-t", "main:0", "-R"]);
    expect(argv(mapNavAction(snapshot({ nav: "up-left" }), target))).toEqual(["select-pane", "-t", "main:0", "-U"]);
    expect(argv(mapNavAction(snapshot({ nav: "up-right" }), target))).toEqual(["select-pane", "-t", "main:0", "-U"]);
    expect(argv(mapNavAction(snapshot({ nav: "down-left" }), target))).toEqual(["select-pane", "-t", "main:0", "-D"]);
    expect(argv(mapNavAction(snapshot({ nav: "down-right" }), target))).toEqual(["select-pane", "-t", "main:0", "-D"]);
  });

  test("dpad takes priority over nav and none yields null", () => {
    expect(argv(mapNavAction(snapshot({ dpad: "left", nav: "right" }), target))).toEqual([
      "select-pane",
      "-t",
      "main:0",
      "-L",
    ]);
    expect(argv(mapNavAction(snapshot({ nav: "none", dpad: "none" }), target))).toBeNull();
    expect(argv(mapNavAction(snapshot({ dpad: "bogus", nav: "up" }), target))).toEqual([
      "select-pane",
      "-t",
      "main:0",
      "-U",
    ]);
    expect(argv(mapNavAction(snapshot({ dpad: null as unknown as string, nav: "down" }), target))).toEqual([
      "select-pane",
      "-t",
      "main:0",
      "-D",
    ]);
  });

  test("accepts a pre-qualified target window", () => {
    expect(argv(mapNavAction(snapshot({ nav: "up" }), fullTarget))).toEqual([
      "select-pane",
      "-t",
      "main:0",
      "-U",
    ]);
  });
});

describe("mapStickActions", () => {
  test("left stick resizes only with shoulder held; step clamps to 1..5", () => {
    const up = snapshot({
      buttons: ["shoulder.l1"],
      sticks: { left: stick("up", 0.5, 0, 0.5), right: stick("none", 0, 0, 0) },
    });
    expect(mapStickActions(up, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-U", "2"],
    ]);

    const minStep = snapshot({
      buttons: ["shoulder.r1"],
      sticks: { left: stick("right", 0.21, 0.21, 0), right: stick("none", 0, 0, 0) },
    });
    expect(mapStickActions(minStep, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-R", "1"],
    ]);

    const maxStep = snapshot({
      buttons: ["shoulder.l1"],
      sticks: { left: stick("down", 2, 0, -2), right: stick("none", 0, 0, 0) },
    });
    expect(mapStickActions(maxStep, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-D", "5"],
    ]);

    const noShoulder = snapshot({ sticks: { left: stick("up", 1, 0, 1), right: stick("none", 0, 0, 0) } });
    expect(mapStickActions(noShoulder, target)).toEqual([]);
  });

  test("left stick diagonal picks dominant axis, tie goes to x", () => {
    const tie = snapshot({
      buttons: ["shoulder.l1"],
      sticks: { left: stick("up-right", 1, 1, 1), right: stick("none", 0, 0, 0) },
    });
    expect(mapStickActions(tie, target).map((a) => a.argv)).toEqual([["resize-pane", "-t", "main:0", "-R", "4"]]);

    const vertical = snapshot({
      buttons: ["shoulder.l1"],
      sticks: { left: stick("up-right", 1, 0.4, 0.9), right: stick("none", 0, 0, 0) },
    });
    expect(mapStickActions(vertical, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-U", "4"],
    ]);
  });

  test("right stick resizes normally, scrolls in copy mode on vertical axes, and respects deadzone", () => {
    const rightUp = snapshot({ sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.5, 0, 0.5) } });
    expect(mapStickActions(rightUp, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-U", "2"],
    ]);
    expect(mapStickActions(rightUp, target, { inCopyMode: true }).map((a) => a.argv)).toEqual([
      ["send-keys", "-X", "-t", "main:0", "scroll-up"],
    ]);

    const rightDown = snapshot({ sticks: { left: stick("none", 0, 0, 0), right: stick("down", 1, 0, -1) } });
    expect(mapStickActions(rightDown, target, { inCopyMode: true }).map((a) => a.argv)).toEqual([
      ["send-keys", "-X", "-t", "main:0", "scroll-down"],
    ]);

    const rightLeft = snapshot({
      nav: "left",
      sticks: { left: stick("none", 0, 0, 0), right: stick("left", 1, -1, 0) },
    });
    expect(mapStickActions(rightLeft, target, { inCopyMode: true })).toEqual([]);
    expect(actionsForSnapshot(rightLeft, target, { inCopyMode: true }).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0", "-L"],
    ]);
    expect(mapStickActions(rightLeft, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-L", "4"],
    ]);

    const deadzone = snapshot({ sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.2, 0, 0.2) } });
    expect(mapStickActions(deadzone, target)).toEqual([]);
    expect(mapStickActions(deadzone, target, { inCopyMode: true })).toEqual([]);

    const dirNone = snapshot({ sticks: { left: stick("none", 0, 0, 0), right: stick("none", 0.9, 0, 0.9) } });
    expect(mapStickActions(dirNone, target)).toEqual([]);
  });

  test("emits left before right and exposes classifyStickAxis", () => {
    const both = snapshot({
      buttons: ["shoulder.l1"],
      sticks: { left: stick("up", 0.5, 0, 0.5), right: stick("right", 0.75, 0.75, 0) },
    });
    expect(mapStickActions(both, target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-t", "main:0", "-U", "2"],
      ["resize-pane", "-t", "main:0", "-R", "3"],
    ]);
    expect(classifyStickAxis(stick("up-right", 0.5, 0.5, 0.5))).toBe("right");
    expect(classifyStickAxis(stick("down-left", 0.5, -0.2, -0.7))).toBe("down");
    expect(classifyStickAxis(stick("up", 0.2, 0, 0.2))).toBeNull();
  });
});

describe("tilt classification and mapTiltAction", () => {
  test("classifies rosebutton wording and angle fallbacks", () => {
    const word = (tilt: string) => classifyTilt(snapshot({ pose: { pitch_deg: 0, roll_deg: 0, tilt } }));
    expect(word("flat face up")).toBe("flat");
    expect(word("nose up 60 deg")).toBe("nose-up");
    expect(word("nose down 60 deg")).toBe("nose-down");
    expect(word("tilted left 45 deg")).toBe("tilted-left");
    expect(word("tilted right 45 deg")).toBe("tilted-right");
    expect(word("on its side 120 deg")).toBe("on-side");
    expect(word("upside down")).toBe("upside-down");

    const angles = (pitch_deg: number, roll_deg: number) =>
      classifyTilt(snapshot({ pose: { pitch_deg, roll_deg, tilt: "" } }));
    expect(angles(14.5, 0)).toBe("flat");
    expect(angles(16, 0)).toBe("nose-up");
    expect(angles(-60, 0)).toBe("nose-down");
    expect(angles(0, 45)).toBe("tilted-right");
    expect(angles(0, -45)).toBe("tilted-left");
    expect(angles(0, 120)).toBe("on-side");
    expect(angles(60, 60)).toBe("on-side");
    expect(angles(134, 0)).toBe("nose-up");
    expect(angles(135, 0)).toBe("upside-down");
    expect(angles(-180, 180)).toBe("upside-down");
    // Compound back-hemisphere tilt: x=1, y=-1, z=-1 gives pitch 45, roll 135, upY=-0.577.
    expect(angles(45, 135)).toBe("on-side");
    expect(angles(30, -135)).toBe("on-side");
  });

  test("maps classes to exact argv", () => {
    const tilt = (pose: SpatialSnapshot["pose"]) => snapshot({ pose });
    expect(argv(mapTiltAction(tilt({ pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" }), target))).toEqual([
      "if-shell",
      "-F",
      "-t",
      "main:0",
      "#{pane_in_mode}",
      "send-keys -X -t main:0 page-up",
      "copy-mode -u -t main:0",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: -60, roll_deg: 0, tilt: "nose down 60 deg" }), target))).toEqual([
      "if-shell",
      "-F",
      "-t",
      "main:0",
      "#{pane_in_mode}",
      "send-keys -X -t main:0 page-down",
      "copy-mode -t main:0",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: 0, roll_deg: 45, tilt: "tilted right 45 deg" }), target))).toEqual([
      "resize-pane",
      "-t",
      "main:0",
      "-R",
      "3",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: 0, roll_deg: -90, tilt: "tilted left 90 deg" }), target))).toEqual([
      "resize-pane",
      "-t",
      "main:0",
      "-L",
      "4",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: 0, roll_deg: 16, tilt: "tilted right 16 deg" }), target))).toEqual([
      "resize-pane",
      "-t",
      "main:0",
      "-R",
      "1",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: 0, roll_deg: 120, tilt: "on its side 120 deg" }), target))).toEqual([
      "resize-pane",
      "-Z",
      "-t",
      "main:0",
    ]);
    expect(argv(mapTiltAction(tilt({ pitch_deg: -180, roll_deg: 180, tilt: "upside down" }), target))).toEqual([
      "copy-mode",
      "-q",
      "-t",
      "main:0",
    ]);
    expect(mapTiltAction(tilt({ pitch_deg: 0, roll_deg: 0, tilt: "flat face up" }), target)).toBeNull();

    const spaced = { session: "my sess", window: "0" };
    const quoted = mapTiltAction(tilt({ pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" }), spaced);
    expect(quoted?.argv).toEqual([
      "if-shell",
      "-F",
      "-t",
      "my sess:0",
      "#{pane_in_mode}",
      'send-keys -X -t "my sess:0" page-up',
      'copy-mode -u -t "my sess:0"',
    ]);
    const dollar = { session: "work$USER", window: "0" };
    const dollarAction = mapTiltAction(tilt({ pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" }), dollar);
    expect(dollarAction?.argv.slice(5)).toEqual([
      'send-keys -X -t "work\\$USER:0" page-up',
      'copy-mode -u -t "work\\$USER:0"',
    ]);
  });

  test("edge-triggers on tilt class change", () => {
    const noseUp = snapshot({ pose: { pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" } });
    expect(mapTiltAction(noseUp, target, { previousTiltClass: "nose-up" })).toBeNull();
    expect(mapTiltAction(noseUp, target, { previousTiltClass: "flat" })).not.toBeNull();
    expect(mapTiltAction(noseUp, target, { previousTiltClass: null })).not.toBeNull();

    const noseDown = snapshot({ pose: { pitch_deg: -60, roll_deg: 0, tilt: "nose down 60 deg" } });
    expect(argv(mapTiltAction(noseDown, target, { previousTiltClass: "nose-up" }))).toEqual([
      "if-shell",
      "-F",
      "-t",
      "main:0",
      "#{pane_in_mode}",
      "send-keys -X -t main:0 page-down",
      "copy-mode -t main:0",
    ]);
  });
});

describe("mapTouchAction", () => {
  test("static zone token mapping for every zone, center null", () => {
    const cases: [string, number, number, string | null][] = [
      ["top-left", 0, 0, "{top-left}"],
      ["top", 1, 0, "{top}"],
      ["top-right", 2, 0, "{top-right}"],
      ["left", 0, 1, "{left}"],
      ["center", 1, 1, null],
      ["right", 2, 1, "{right}"],
      ["bottom-left", 0, 2, "{bottom-left}"],
      ["bottom", 1, 2, "{bottom}"],
      ["bottom-right", 2, 2, "{bottom-right}"],
    ];
    for (const [zone, cell_x, cell_y, token] of cases) {
      const snap = snapshot({ touches: [touch({ zone, cell_x, cell_y })] });
      const action = mapTouchAction(snap, target);
      if (token === null) {
        expect(action).toBeNull();
      } else {
        expect(argv(action)).toEqual(["select-pane", "-t", `main:0.${token}`]);
      }
    }
    expect(mapTouchAction(snapshot({ touches: [] }), target)).toBeNull();
  });

  test("two touches uses the lowest slot", () => {
    const snap = snapshot({
      touches: [
        touch({ slot: 1, id: 7, zone: "bottom-right", cell_x: 2, cell_y: 2 }),
        touch({ slot: 0, id: 3, zone: "top-left", cell_x: 0, cell_y: 0 }),
      ],
    });
    expect(argv(mapTouchAction(snap, target))).toEqual(["select-pane", "-t", "main:0.{top-left}"]);
  });

  test("geometry resolution picks containing pane for cell centres, including center cell", () => {
    const paneRects: PaneRect[] = [
      { id: "%0", left: 0, top: 0, width: 60, height: 40 },
      { id: "%1", left: 60, top: 0, width: 60, height: 40 },
    ];
    const windowSize = { width: 120, height: 40 };
    const topLeft = snapshot({ touches: [touch({ zone: "top-left", cell_x: 0, cell_y: 0 })] });
    expect(argv(mapTouchAction(topLeft, target, { paneRects, windowSize }))).toEqual(["select-pane", "-t", "%0"]);

    const center = snapshot({ touches: [touch({ zone: "center", cell_x: 1, cell_y: 1 })] });
    expect(argv(mapTouchAction(center, target, { paneRects, windowSize }))).toEqual(["select-pane", "-t", "%1"]);

    const bottomRight = snapshot({
      touches: [touch({ zone: "bottom-right", cell_x: 2, cell_y: 2 })],
    });
    expect(argv(mapTouchAction(bottomRight, target, { paneRects, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%1",
    ]);
  });

  test("geometry resolution falls back to nearest pane with deterministic (top,left,id) tie-break", () => {
    const windowSize = { width: 120, height: 40 };
    const gapRects: PaneRect[] = [
      { id: "%2", left: 0, top: 0, width: 60, height: 40 },
      { id: "%1", left: 61, top: 0, width: 59, height: 40 },
    ];
    const center = snapshot({ touches: [touch({ zone: "center", cell_x: 1, cell_y: 1 })] });
    expect(argv(mapTouchAction(center, target, { paneRects: gapRects, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%2",
    ]);

    const sameRectRects: PaneRect[] = [
      { id: "%9", left: 0, top: 0, width: 120, height: 40 },
      { id: "2", left: 0, top: 0, width: 120, height: 40 },
    ];
    expect(argv(mapTouchAction(center, target, { paneRects: sameRectRects, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%2",
    ]);

    const topTieRects: PaneRect[] = [
      { id: "%2", left: 0, top: 30, width: 120, height: 10 },
      { id: "%0", left: 0, top: 0, width: 120, height: 11 },
    ];
    // center cell point (60, 20): L1 distance 10 to both rects; top asc picks %0.
    expect(argv(mapTouchAction(center, target, { paneRects: topTieRects, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%0",
    ]);

    const numericIds: PaneRect[] = [
      { id: "%10", left: 0, top: 0, width: 120, height: 40 },
      { id: "%2", left: 0, top: 0, width: 120, height: 40 },
    ];
    // Full-rectangle tie breaks by numeric pane id, not lexicographic "%10" < "%2".
    expect(argv(mapTouchAction(center, target, { paneRects: numericIds, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%2",
    ]);

    const malformedFirst: PaneRect[] = [
      { id: "%bad", left: 0, top: 0, width: 120, height: 40 },
      { id: "4", left: 0, top: 0, width: 120, height: 40 },
    ];
    expect(argv(mapTouchAction(center, target, { paneRects: malformedFirst, windowSize }))).toEqual([
      "select-pane",
      "-t",
      "%4",
    ]);
  });

  test("static mapping is used when geometry inputs are incomplete", () => {
    const snap = snapshot({ touches: [touch({ zone: "top-left", cell_x: 0, cell_y: 0 })] });
    const paneRects: PaneRect[] = [{ id: "%0", left: 0, top: 0, width: 10, height: 10 }];
    expect(argv(mapTouchAction(snap, target, { paneRects }))).toEqual([
      "select-pane",
      "-t",
      "main:0.{top-left}",
    ]);
    expect(argv(mapTouchAction(snap, target, { paneRects: [], windowSize: { width: 10, height: 10 } }))).toEqual([
      "select-pane",
      "-t",
      "main:0.{top-left}",
    ]);
    expect(
      argv(
        mapTouchAction(snap, target, {
          paneRects: [{ id: "%0", left: 0, top: 0, width: 60, height: 40 }],
          windowSize: { width: 0, height: 40 },
        }),
      ),
    ).toEqual(["select-pane", "-t", "main:0.{top-left}"]);
    expect(
      argv(
        mapTouchAction(snap, target, {
          paneRects: [
            { id: "%bad", left: 0, top: 0, width: 0, height: 40 },
            { id: "%nan", left: Number.NaN, top: 0, width: 10, height: 10 },
          ],
          windowSize: { width: 120, height: 40 },
        }),
      ),
    ).toEqual(["select-pane", "-t", "main:0.{top-left}"]);
    expect(
      argv(
        mapTouchAction(
          snapshot({
            touches: [
              touch({
                zone: " bottom-right ",
                cell_x: Number.NaN,
                cell_y: Number.NaN,
                raw_x: Number.NaN,
                raw_y: Number.NaN,
              }),
            ],
          }),
          target,
          {
            paneRects: [
              { id: "%0", left: 0, top: 0, width: 60, height: 40 },
              { id: "%1", left: 60, top: 0, width: 60, height: 40 },
            ],
            windowSize: { width: 120, height: 40 },
          },
        ),
      ),
    ).toEqual(["select-pane", "-t", "%1"]);
  });
});

describe("mapButtonActions", () => {
  test("maps canonical button names in fixed table order", () => {
    const snap = snapshot({
      buttons: ["face.right", "shoulder.r1", "face.bottom", "touchpad.click", "stick.l3", "shoulder.l1"],
    });
    expect(mapButtonActions(snap, target).map((a) => a.argv)).toEqual([
      ["previous-window", "-t", "main"],
      ["next-window", "-t", "main"],
      ["last-window", "-t", "main"],
      ["copy-mode", "-t", "main:0"],
      ["display-message", "-t", "main:0", "bettermux"],
      ["copy-mode", "-t", "main:0"],
    ]);
    expect(
      mapButtonActions(snapshot({ buttons: ["shoulder.l1", "shoulder.r1", "stick.l3"] }), fullTarget).map(
        (a) => a.argv,
      ),
    ).toEqual([
      ["previous-window", "-t", "main"],
      ["next-window", "-t", "main"],
      ["last-window", "-t", "main"],
    ]);
  });

  test("maps dpad buttons to directional select-pane", () => {
    const snap = snapshot({ buttons: ["dpad.right", "dpad.up", "dpad.down", "dpad.left"] });
    expect(mapButtonActions(snap, target).map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0", "-U"],
      ["select-pane", "-t", "main:0", "-D"],
      ["select-pane", "-t", "main:0", "-L"],
      ["select-pane", "-t", "main:0", "-R"],
    ]);
  });

  test("supports aliases and emits once when canonical + alias are both active", () => {
    expect(mapButtonActions(snapshot({ buttons: ["cross"] }), target).map((a) => a.argv)).toEqual([
      ["display-message", "-t", "main:0", "bettermux"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["circle"] }), target).map((a) => a.argv)).toEqual([
      ["copy-mode", "-t", "main:0"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["face.bottom", "cross", "square"] }), target).map((a) => a.argv)).toEqual([
      ["display-message", "-t", "main:0", "bettermux"],
      ["resize-pane", "-Z", "-t", "main:0"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["square"] }), target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-Z", "-t", "main:0"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["triangle"] }), target).map((a) => a.argv)).toEqual([
      ["split-window", "-h", "-t", "main:0"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["face.left", "face.top"] }), target).map((a) => a.argv)).toEqual([
      ["resize-pane", "-Z", "-t", "main:0"],
      ["split-window", "-h", "-t", "main:0"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: ["l1", "r1", "l3"] }), target).map((a) => a.argv)).toEqual([
      ["previous-window", "-t", "main"],
      ["next-window", "-t", "main"],
      ["last-window", "-t", "main"],
    ]);
    expect(mapButtonActions(snapshot({ buttons: [] }), target)).toEqual([]);
  });
});

describe("actionsForSnapshot", () => {
  test("combines buttons, nav, touch, tilt and sticks in documented order with held entries", () => {
    const snap = snapshot({
      buttons: ["face.bottom", "shoulder.l1"],
      dpad: "up",
      nav: "up",
      touches: [touch({ zone: "top-left", cell_x: 0, cell_y: 0 })],
      pose: { pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" },
      sticks: { left: stick("up", 0.5, 0, 0.5), right: stick("none", 0, 0, 0) },
    });
    const plan = actionsForSnapshot(snap, target);
    expect(plan.actions.map((a) => a.argv)).toEqual([
      ["previous-window", "-t", "main"],
      ["display-message", "-t", "main:0", "bettermux"],
      ["select-pane", "-t", "main:0", "-U"],
      ["select-pane", "-t", "main:0.{top-left}"],
      [
        "if-shell",
        "-F",
        "-t",
        "main:0",
        "#{pane_in_mode}",
        "send-keys -X -t main:0 page-up",
        "copy-mode -u -t main:0",
      ],
      ["resize-pane", "-t", "main:0", "-U", "2"],
    ]);
    expect(plan.held).toEqual([{ source: "stick.left", value: "up" }]);

    // With shoulder held, left-stick nav is attributable to resize, so no focus move.
    const leftResize = actionsForSnapshot(
      snapshot({
        buttons: ["shoulder.l1"],
        nav: "up",
        sticks: { left: stick("up", 0.5, 0, 0.5), right: stick("none", 0, 0, 0) },
      }),
      target,
    );
    expect(leftResize.actions.map((a) => a.argv)).toEqual([
      ["previous-window", "-t", "main"],
      ["resize-pane", "-t", "main:0", "-U", "2"],
    ]);

    // Right-stick nav is attributable to resize/scroll, so it must not also move focus.
    const rightCopy = actionsForSnapshot(
      snapshot({
        nav: "up",
        sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.5, 0, 0.5) },
      }),
      target,
      { inCopyMode: true },
    );
    expect(rightCopy.actions.map((a) => a.argv)).toEqual([["send-keys", "-X", "-t", "main:0", "scroll-up"]]);
    expect(rightCopy.held).toEqual([{ source: "stick.right", value: "up" }]);

    // Horizontal right-stick motion has no copy-mode scroll action, so nav is not suppressed.
    const rightCopyLeft = actionsForSnapshot(
      snapshot({
        nav: "left",
        sticks: { left: stick("none", 0, 0, 0), right: stick("left", 0.5, -0.5, 0) },
      }),
      target,
      { inCopyMode: true },
    );
    expect(rightCopyLeft.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-L"]]);
    expect(rightCopyLeft.held).toEqual([]);

    // Diagonal dpad represented by per-button names collapses to the vertical-priority nav action.
    const diagonal = actionsForSnapshot(
      snapshot({ dpad: "up-right", nav: "up-right", buttons: ["dpad.right", "dpad.up"] }),
      target,
    );
    expect(diagonal.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-U"]]);
  });

  test("passes inCopyMode and previousTiltClass through and dedupes duplicate signatures", () => {
    const copy = snapshot({
      sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.5, 0, 0.5) },
    });
    const plan = actionsForSnapshot(copy, target, { inCopyMode: true, previousTiltClass: "nose-up" });
    expect(plan.actions.map((a) => a.argv)).toEqual([["send-keys", "-X", "-t", "main:0", "scroll-up"]]);
    expect(plan.held).toEqual([{ source: "stick.right", value: "up" }]);

    const dup = snapshot({ buttons: ["dpad.up"], dpad: "up" });
    const deduped = actionsForSnapshot(dup, target);
    expect(deduped.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-U"]]);

    const tilt = snapshot({ pose: { pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" } });
    expect(actionsForSnapshot(tilt, target, { previousTiltClass: "nose-up" }).actions).toEqual([]);
  });
});

describe("formatTmuxArgv", () => {
  test("shell-quotes unsafe argv tokens and leaves safe tokens bare", () => {
    const action = (tokens: string[]): TmuxAction => ({ kind: "tmux-command", argv: tokens, reason: "test" });
    expect(formatTmuxArgv(action(["select-pane", "-t", "main:0", "-U"]))).toBe("select-pane -t main:0 -U");
    expect(formatTmuxArgv(action(["display-message", "-t", "main:0", "hello world"]))).toBe(
      "display-message -t main:0 'hello world'",
    );
    expect(formatTmuxArgv(action(["if-shell", "#{pane_in_mode}", "send-keys -X -t main:0 page-up"]))).toBe(
      "if-shell '#{pane_in_mode}' 'send-keys -X -t main:0 page-up'",
    );
    expect(formatTmuxArgv(action(["display-message", "it's", ""]))).toBe(
      "display-message 'it'\\''s' ''",
    );
  });
});

describe("argv invariants", () => {
  const ALLOWED_COMMANDS = new Set([
    "select-pane",
    "resize-pane",
    "select-window",
    "previous-window",
    "next-window",
    "last-window",
    "display-message",
    "copy-mode",
    "split-window",
    "send-keys",
    "if-shell",
  ]);

  const emitted: TmuxAction[] = [];
  const cases: { snap: SpatialSnapshot; opts?: Parameters<typeof actionsForSnapshot>[2] }[] = [
    { snap: snapshot({ nav: "up" }) },
    { snap: snapshot({ dpad: "down-left" }) },
    { snap: snapshot({ buttons: ["shoulder.l1"], sticks: { left: stick("up-right", 1, 1, 1), right: stick("down", 0.5, 0, -0.5) } }) },
    { snap: snapshot({ sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.5, 0, 0.5) } }), opts: { inCopyMode: true } },
    { snap: snapshot({ pose: { pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" } }) },
    { snap: snapshot({ pose: { pitch_deg: -60, roll_deg: 0, tilt: "nose down 60 deg" } }) },
    { snap: snapshot({ pose: { pitch_deg: 0, roll_deg: 45, tilt: "tilted right 45 deg" } }) },
    { snap: snapshot({ pose: { pitch_deg: 0, roll_deg: -45, tilt: "tilted left 45 deg" } }) },
    { snap: snapshot({ pose: { pitch_deg: 0, roll_deg: 120, tilt: "on its side 120 deg" } }) },
    { snap: snapshot({ pose: { pitch_deg: -180, roll_deg: 180, tilt: "upside down" } }) },
    { snap: snapshot({ touches: [touch({ zone: "bottom-left", cell_x: 0, cell_y: 2 })] }) },
    {
      snap: snapshot({ touches: [touch({ zone: "top-right", cell_x: 2, cell_y: 0 })] }),
      opts: {
        paneRects: [{ id: "%3", left: 0, top: 0, width: 80, height: 24 }],
        windowSize: { width: 80, height: 24 },
      },
    },
    { snap: snapshot({ buttons: ["dpad.up", "dpad.down", "shoulder.l1", "shoulder.r1", "stick.l3", "touchpad.click", "face.bottom", "face.right", "face.left", "face.top"] }) },
  ];

  for (const { snap, opts } of cases) {
    emitted.push(...actionsForSnapshot(snap, target, opts).actions);
  }

  test("emits only allowed commands, always with explicit -t, and no forbidden tokens", () => {
    expect(emitted.length).toBeGreaterThan(15);
    for (const action of emitted) {
      expect(action.kind).toBe("tmux-command");
      expect(action.reason.length).toBeGreaterThan(0);
      expect(ALLOWED_COMMANDS.has(action.argv[0]!)).toBe(true);
      const tIndex = action.argv.indexOf("-t");
      expect(tIndex).toBeGreaterThan(-1);
      expect(action.argv[tIndex + 1]).toBeTruthy();
      expect(action.argv).not.toContain("new-pane");
      expect(action.argv).not.toContain("-d");
      expect(action.argv).not.toContain("-S");
      if (action.argv[0] === "copy-mode") {
        expect(action.argv).not.toContain("-d");
        expect(action.argv).not.toContain("-S");
      }
      if (action.argv[0] === "if-shell") {
        expect(action.argv).toContain("-F");
        expect(action.argv[5]).toContain(`-t ${action.argv[3]}`);
        expect(action.argv[6]).toContain(`-t ${action.argv[3]}`);
      }
    }
  });
});

describe("SpatialActionPlanner", () => {
  test("dedupes identical snapshots and re-emits when nav changes", () => {
    const planner = new SpatialActionPlanner();
    const up = snapshot({ nav: "up" });
    const upRight = snapshot({ nav: "up-right" });
    const down = snapshot({ nav: "down" });

    const first = planner.update(up, { target });
    expect(first.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-U"]]);
    expect(first.held).toEqual([]);

    const repeat = planner.update(up, { target });
    expect(repeat).toEqual({ actions: [], held: [] });
    // Dedupe is keyed by emitted action signature: up-right resolves to the same -U command.
    expect(planner.update(upRight, { target })).toEqual({ actions: [], held: [] });
    expect(planner.update(up, { target })).toEqual({ actions: [], held: [] });

    const changed = planner.update(down, { target });
    expect(changed.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-D"]]);

    const back = planner.update(up, { target });
    expect(back.actions.map((a) => a.argv)).toEqual([["select-pane", "-t", "main:0", "-U"]]);

    const released = planner.update(snapshot({ nav: "none" }), { target });
    expect(released).toEqual({ actions: [], held: [] });
    expect(planner.update(up, { target }).actions).toHaveLength(1);
  });

  test("edge-triggers tilt across updates and re-fires after class change", () => {
    const planner = new SpatialActionPlanner();
    const noseUp = snapshot({ pose: { pitch_deg: 60, roll_deg: 0, tilt: "nose up 60 deg" } });
    const noseDown = snapshot({ pose: { pitch_deg: -60, roll_deg: 0, tilt: "nose down 60 deg" } });
    const flat = snapshot({ pose: { pitch_deg: 0, roll_deg: 0, tilt: "flat face up" } });

    const first = planner.update(noseUp, { target });
    expect(first.actions).toHaveLength(1);
    expect(first.actions[0]!.argv[0]).toBe("if-shell");
    expect(planner.tiltClass).toBe("nose-up");

    expect(planner.update(noseUp, { target })).toEqual({ actions: [], held: [] });

    const down = planner.update(noseDown, { target });
    expect(down.actions).toHaveLength(1);
    expect(down.actions[0]!.argv).toContain("send-keys -X -t main:0 page-down");

    expect(planner.update(flat, { target })).toEqual({ actions: [], held: [] });
    expect(planner.tiltClass).toBe("flat");
    expect(planner.update(noseUp, { target }).actions).toHaveLength(1);
  });

  test("dedupes held buttons, touches, and stick held entries until changed or released", () => {
    const planner = new SpatialActionPlanner();
    const press = snapshot({ buttons: ["face.bottom"] });
    expect(planner.update(press, { target }).actions).toHaveLength(1);
    expect(planner.update(press, { target })).toEqual({ actions: [], held: [] });
    expect(planner.update(snapshot({ buttons: [] }), { target })).toEqual({ actions: [], held: [] });
    expect(planner.update(press, { target }).actions).toHaveLength(1);

    const touchA = snapshot({ touches: [touch({ zone: "top-left", cell_x: 0, cell_y: 0 })] });
    const touchB = snapshot({ touches: [touch({ zone: "bottom-right", cell_x: 2, cell_y: 2 })] });
    expect(planner.update(touchA, { target }).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0.{top-left}"],
    ]);
    expect(planner.update(touchA, { target })).toEqual({ actions: [], held: [] });
    expect(planner.update(touchB, { target }).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0.{bottom-right}"],
    ]);
    expect(planner.update(touchA, { target }).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0.{top-left}"],
    ]);

    const stickSnap = snapshot({
      sticks: { left: stick("none", 0, 0, 0), right: stick("up", 0.5, 0, 0.5) },
    });
    const stickFirst = planner.update(stickSnap, { target });
    expect(stickFirst.actions.map((a) => a.argv)).toEqual([["resize-pane", "-t", "main:0", "-U", "2"]]);
    expect(stickFirst.held).toEqual([{ source: "stick.right", value: "up" }]);
    expect(planner.update(stickSnap, { target })).toEqual({ actions: [], held: [] });
  });

  test("resolves target from constructor provider, overrides with ctx.target, throws when missing, and resets", () => {
    const providerPlanner = new SpatialActionPlanner({
      target: () => ({ session: "work", window: "2" }),
    });
    const up = snapshot({ nav: "up" });
    expect(providerPlanner.update(up, {}).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "work:2", "-U"],
    ]);
    expect(providerPlanner.update(up, { target }).actions.map((a) => a.argv)).toEqual([
      ["select-pane", "-t", "main:0", "-U"],
    ]);

    providerPlanner.reset();
    expect(providerPlanner.update(up, {}).actions).toHaveLength(1);
    expect(providerPlanner.update(up, {})).toEqual({ actions: [], held: [] });
    providerPlanner.reset();
    expect(providerPlanner.tiltClass).toBeNull();
    expect(providerPlanner.update(up, {}).actions).toHaveLength(1);

    const noTarget = new SpatialActionPlanner();
    expect(() => noTarget.update(up, {})).toThrow(/target/);
  });

  test("actionSignature depends only on kind and argv", () => {
    const a: TmuxAction = { kind: "tmux-command", argv: ["select-pane", "-t", "main:0", "-U"], reason: "a" };
    const b: TmuxAction = { kind: "tmux-command", argv: ["select-pane", "-t", "main:0", "-U"], reason: "b" };
    const c: TmuxAction = { kind: "tmux-command", argv: ["select-pane", "-t", "main:0", "-D"], reason: "a" };
    expect(actionSignature(a)).toBe(actionSignature(b));
    expect(actionSignature(a)).not.toBe(actionSignature(c));
  });
});
