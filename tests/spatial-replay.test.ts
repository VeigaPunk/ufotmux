import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";
import { actionsForSnapshot, classifyTilt } from "../src/spatial/actions.ts";
import {
  buildSpatialReplayCases,
  replaySpatialCommands,
  spatialReplayViolations,
} from "../src/spatial/replay.ts";
import type { SpatialReplayCase } from "../src/spatial/replay.ts";
import { loadFixtureDir, snapshotFromFixture } from "../src/spatial/snapshot.ts";

const TMUX_BINS = [
  ["3.4", "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux"],
  ["3.7", "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux"],
] as const;
const BASE_TMP = resolve(process.env.TMPDIR?.trim() || join(REPO_ROOT, "out", "sr-tmp"));
const TARGET = { session: "main", window: "main:0" };

let cases: SpatialReplayCase[] = [];
let TMP = "";

beforeAll(async () => {
  mkdirSync(BASE_TMP, { recursive: true });
  TMP = mkdtempSync(join(BASE_TMP, "spatial-replay-"));
  cases = await buildSpatialReplayCases();
});

afterAll(() => {
  if (TMP !== "") rmSync(TMP, { recursive: true, force: true });
});

function cleanEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, TMUX_TMPDIR: TMP };
  delete env.TMUX;
  delete env.TMUX_PANE;
  return env;
}

function countByCategory(items: readonly SpatialReplayCase[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const key = item.category ?? "uncategorized";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

describe("spatial action replay on isolated tmux 3.4 / 3.7", () => {
  test("representative cases cover every category with explicit targets and safe tokens", async () => {
    expect(cases.length).toBeGreaterThan(40);
    const counts = countByCategory(cases);
    expect(counts["fixture"] ?? 0).toBeGreaterThanOrEqual(8);
    expect(counts["nav"]).toBe(4);
    expect(counts["dpad"]).toBe(4);
    expect(counts["stick-left-shoulder"]).toBe(7);
    expect(counts["stick-right-resize"]).toBe(4);
    expect(counts["stick-right-copy-mode"]).toBe(2);
    expect(counts["tilt"]).toBe(6);
    expect(counts["touch-token"]).toBe(8);
    expect(counts["touch-geometry"]).toBe(3);
    expect(counts["button"]).toBe(10);

    const commands = new Set(cases.map((item) => item.argv[0]));
    for (const expected of [
      "select-pane",
      "resize-pane",
      "if-shell",
      "send-keys",
      "copy-mode",
      "previous-window",
      "next-window",
      "last-window",
      "display-message",
    ]) {
      expect(commands.has(expected)).toBe(true);
    }

    for (const category of ["nav", "dpad"] as const) {
      const flags = cases
        .filter((item) => item.category === category)
        .map((item) => item.argv[item.argv.indexOf("-t") + 2]);
      expect([...flags].sort()).toEqual(["-D", "-L", "-R", "-U"]);
    }

    const leftShoulder = cases.filter((item) => item.category === "stick-left-shoulder");
    expect(leftShoulder.some((item) => item.argv[0] === "previous-window")).toBe(true);
    expect(leftShoulder.some((item) => item.argv[0] === "next-window")).toBe(true);
    for (const step of ["1", "2", "3", "4", "5"]) {
      expect(
        leftShoulder.some((item) => item.argv[0] === "resize-pane" && item.argv.includes(step)),
      ).toBe(true);
    }

    const rightResize = cases.filter((item) => item.category === "stick-right-resize");
    for (const flag of ["-U", "-D", "-L", "-R"]) {
      expect(rightResize.some((item) => item.argv.includes(flag))).toBe(true);
    }

    const copyScroll = cases.filter((item) => item.category === "stick-right-copy-mode");
    for (const scroll of ["scroll-up", "scroll-down"]) {
      expect(
        copyScroll.some(
          (item) => item.argv[0] === "send-keys" && item.argv.includes("-X") && item.argv.includes(scroll),
        ),
      ).toBe(true);
    }

    const tilt = cases.filter((item) => item.category === "tilt");
    const hasTilt = (predicate: (argv: string[]) => boolean): boolean =>
      tilt.some((item) => predicate(item.argv));
    expect(
      hasTilt(
        (argv) =>
          argv[0] === "if-shell" &&
          argv.includes("send-keys -X -t main:0 page-up") &&
          argv.includes("copy-mode -u -t main:0"),
      ),
    ).toBe(true);
    expect(
      hasTilt(
        (argv) =>
          argv[0] === "if-shell" &&
          argv.includes("send-keys -X -t main:0 page-down") &&
          argv.includes("copy-mode -t main:0"),
      ),
    ).toBe(true);
    expect(hasTilt((argv) => argv[0] === "resize-pane" && argv.includes("-R") && argv.includes("3"))).toBe(true);
    expect(hasTilt((argv) => argv[0] === "resize-pane" && argv.includes("-L") && argv.includes("3"))).toBe(true);
    expect(hasTilt((argv) => argv[0] === "resize-pane" && argv.includes("-Z"))).toBe(true);
    expect(hasTilt((argv) => argv[0] === "copy-mode" && argv.includes("-q"))).toBe(true);
    const rest = await snapshotFromFixture(join(loadFixtureDir(), "rest.hex"));
    expect(classifyTilt(rest)).toBe("flat");
    expect(actionsForSnapshot(rest, TARGET).actions).toEqual([]);

    const touchTokens = cases.filter((item) => item.category === "touch-token");
    for (const zone of ["top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"]) {
      expect(touchTokens.some((item) => item.argv.includes(`main:0.{${zone}}`))).toBe(true);
    }

    const geometry = cases.filter((item) => item.category === "touch-geometry");
    const paneTargets = geometry.map((item) => item.argv[item.argv.indexOf("-t") + 1]);
    expect([...paneTargets].sort()).toEqual(["%0", "%2", "%3"]);

    const buttonArgvs = cases
      .filter((item) => item.category === "button")
      .map((item) => JSON.stringify(item.argv));
    for (const expected of [
      ["select-pane", "-t", "main:0", "-U"],
      ["select-pane", "-t", "main:0", "-D"],
      ["select-pane", "-t", "main:0", "-L"],
      ["select-pane", "-t", "main:0", "-R"],
      ["previous-window", "-t", "main:0"],
      ["next-window", "-t", "main:0"],
      ["last-window", "-t", "main:0"],
      ["copy-mode", "-t", "main:0"],
      ["display-message", "-t", "main:0", "bettermux"],
      ["resize-pane", "-Z", "-t", "main:0"],
    ]) {
      expect(buttonArgvs).toContain(JSON.stringify(expected));
    }

    for (const item of cases) {
      expect(spatialReplayViolations(item.argv)).toEqual([]);
      const targetIndex = item.argv.indexOf("-t");
      expect(targetIndex).toBeGreaterThan(-1);
      expect(item.argv[targetIndex + 1]).toBeTruthy();
      const serialized = JSON.stringify(item.argv);
      expect(serialized).not.toContain("new-pane");
      expect(serialized).not.toMatch(/-(?:d|S|C)\b/);
      expect(serialized).not.toContain("mirrored");
    }
  });

  test("validator rejects unsafe, untargeted and nested-forbidden commands", () => {
    const unsafe: string[][] = [
      ["new-pane", "-t", "main:0"],
      ["copy-mode", "-d", "-t", "main:0"],
      ["copy-mode", "-S", "-t", "main:0"],
      ["display-message", "-C", "-t", "main:0", "bettermux"],
      ["select-layout", "-t", "main:0", "main-horizontal-mirrored"],
      ["select-layout", "-t", "main:0", "main-vertical-mirrored"],
      ["select-pane", "-U"],
      ["select-pane", "-t"],
      [
        "if-shell",
        "-F",
        "-t",
        "main:0",
        "#{pane_in_mode}",
        "send-keys -X -t main:0 page-up",
        "copy-mode -d -t main:0",
      ],
      [
        "if-shell",
        "-F",
        "-t",
        "main:0",
        "#{pane_in_mode}",
        "send-keys -X -t main:0 page-up",
        "copy-mode -u",
      ],
    ];
    for (const argv of unsafe) {
      expect(spatialReplayViolations(argv).length).toBeGreaterThan(0);
    }
    expect(spatialReplayViolations(["select-pane", "-t", "main:0", "-U"])).toEqual([]);
    expect(spatialReplayViolations(["select-layout", "-t", "main:0", "tiled"])).toEqual([]);
  });

  for (const [version, bin] of TMUX_BINS) {
    test(`replays against isolated tmux ${version} and cleans up`, () => {
      expect(existsSync(bin)).toBe(true);
      const versionResult = spawnSync(bin, ["-V"], {
        encoding: "utf8",
        env: cleanEnv(),
        timeout: 3000,
      });
      expect(versionResult.status).toBe(0);
      expect(versionResult.stdout.trim()).toBe(`tmux ${version}`);

      const report = replaySpatialCommands({ bin, version, tempDir: TMP, cases });
      expect(report.failures).toEqual([]);
      expect(report.checked).toBe(cases.length);
      expect(report.cleaned).toBe(true);
      expect(report.ok).toBe(true);
      expect(report.version).toBe(version);
      expect(report.bin).toBe(bin);
      expect(readdirSync(TMP)).toEqual([]);
    });
  }
});
