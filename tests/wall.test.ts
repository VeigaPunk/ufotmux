import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const IMPL_ROOT = "/fast/scratch/ufotmux/showcase/ufo";
const IMPL_SCRIPT = path.join(IMPL_ROOT, "scripts", "ufo-sighting.mjs");

interface GridRect {
  paneId: string;
  row: number;
  column: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface GridLayout {
  rows: number;
  rowCounts: number[];
  rectangles: GridRect[];
  strip: { paneId: string; left: number; top: number; width: number; height: number } | null;
  body: string;
  layout: string;
}

interface GeometryProfile {
  profile: string;
  rows: number;
  maxColumns: number;
  cap: number;
  physicalWidth: number;
  physicalHeight: number;
  ratio: number;
}

interface PreflightResult {
  argv: string[];
  substrate: string;
  cwd: string;
  nativeSessionId: string | null;
  sessionRecord?: string | null;
}

interface SightingModule {
  classifyGeometry(width: number, height: number): GeometryProfile;
  buildGridLayout(options: {
    width: number;
    height: number;
    paneIds: string[];
    maxColumns: number;
    maxRows?: number;
    topStrip?: { paneId: string; height: number } | null;
  }): GridLayout;
  preflightArgvDispatch(spec: { argv: string[]; substrate: string; cwd: string }): PreflightResult;
  resolveTrigger(value: string): string | null;
}

interface RepoConfig {
  sighting: {
    windowPaneCeiling: number;
    autoOpenWall: boolean;
    tmuxSession: string;
    tmuxWindow: number;
    layouts: Record<string, { rows: number; columns: number }>;
    dispatch: { maxConcurrentL1: number; globalRunnerCeiling: number };
  };
}

const repoConfig = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config", "ufo.json"), "utf8"),
) as RepoConfig;

// Dynamic import (not static) is required because the implementation lives
// outside this repo at a runtime-selected path under /fast/scratch and may be
// absent; static import would fail this test file at load. Importing the
// module does not run its CLI entrypoint, and the repo config contract always
// runs while impl-specific tests skip cleanly when the implementation is absent.
const impl = existsSync(IMPL_SCRIPT)
  ? ((await import(pathToFileURL(IMPL_SCRIPT).href)) as unknown as SightingModule)
  : null;

function errorCodeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === "string") return code;
    return error instanceof Error ? `UNEXPECTED:${error.message}` : "UNEXPECTED";
  }
  return "NO_THROW";
}

describe("wall contract: repo config/ufo.json", () => {
  test("pins the 18-pane sighting contract", () => {
    const { sighting } = repoConfig;
    expect(sighting.windowPaneCeiling).toBe(18);
    expect(sighting.dispatch.maxConcurrentL1).toBe(18);
    expect(sighting.dispatch.globalRunnerCeiling).toBe(1056);
    expect(sighting.layouts["21:9"]).toEqual({ rows: 3, columns: 6 });
    expect(sighting.layouts["16:9"]).toEqual({ rows: 3, columns: 5 });
    expect(sighting.tmuxSession).toBe("ufo_sighting");
    expect(sighting.tmuxWindow).toBe(1);
    expect(sighting.autoOpenWall).toBe(true);
  });
});

if (impl === null) {
  test.skip(`ufo-sighting implementation absent at ${IMPL_SCRIPT}; impl checks skipped`, () => {});
} else {
  const api = impl;
  const paneIds18 = Array.from({ length: 18 }, (_, index) => `%${index}`);
  const configA = path.join(REPO_ROOT, "config", "mission-nightcall.yml");
  const configB = path.join(REPO_ROOT, "config", "ufo.json");
  const sessionDir = path.join(REPO_ROOT, ".ufo", "sessions", "wall-test-mission");
  // Production showcase shape: 17 tokens, canonical cwd, interactive only.
  const productionArgv = [
    "omp",
    "--cwd",
    REPO_ROOT,
    "--session-dir",
    sessionDir,
    "--no-title",
    "--no-lsp",
    "--motion",
    "reduced",
    "--max-fps",
    "15",
    "--model",
    "@m_flash",
    "--config",
    configA,
    "--config",
    configB,
  ];

  describe("wall geometry & capacity", () => {
    test("classifyGeometry: 21:9 profiles cap 18, 16:9 profile caps 15", () => {
      expect(api.classifyGeometry(2560, 1080)).toMatchObject({
        profile: "21:9",
        rows: 3,
        maxColumns: 6,
        cap: 18,
      });
      expect(api.classifyGeometry(3440, 1440)).toMatchObject({
        profile: "21:9",
        rows: 3,
        maxColumns: 6,
        cap: 18,
      });
      expect(api.classifyGeometry(1920, 1080)).toMatchObject({
        profile: "16:9",
        rows: 3,
        maxColumns: 5,
        cap: 15,
      });
    });

    test("classifyGeometry: 37/18 aspect boundary at 3700x1800", () => {
      expect(api.classifyGeometry(3700, 1800).profile).toBe("21:9");
      expect(api.classifyGeometry(3699, 1800).profile).toBe("16:9");
    });

    test("buildGridLayout: 18 panes maxColumns 6 at 160x45 balances 3x6", () => {
      const layout = api.buildGridLayout({
        width: 160,
        height: 45,
        paneIds: paneIds18,
        maxColumns: api.classifyGeometry(2560, 1080).maxColumns,
      });
      expect(layout.rows).toBe(3);
      expect(layout.rowCounts).toEqual([6, 6, 6]);
      expect(layout.rectangles).toHaveLength(18);
      expect(layout.rectangles.map((rect) => rect.paneId)).toEqual(paneIds18);
      const widths = layout.rectangles.map((rect) => rect.width);
      const heights = layout.rectangles.map((rect) => rect.height);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      expect(layout.layout).toMatch(/^[0-9a-f]{4},160x45/u);
    });

    test("buildGridLayout: 83x62 with 23-row strip matches the 21:9 wall plan", () => {
      const geometry = api.classifyGeometry(3440, 1440);
      expect(geometry.profile).toBe("21:9");
      expect(geometry.cap).toBe(18);
      const layout = api.buildGridLayout({
        width: 83,
        height: 62,
        paneIds: paneIds18,
        maxColumns: geometry.maxColumns,
        topStrip: { paneId: "%strip", height: 23 },
      });
      expect(layout.rows).toBe(3);
      expect(layout.rowCounts).toEqual([6, 6, 6]);
      expect(layout.strip).toEqual({ paneId: "%strip", left: 0, top: 0, width: 83, height: 23 });
      expect(layout.rectangles).toHaveLength(18);
      expect(new Set(layout.rectangles.map((rect) => rect.width))).toEqual(new Set([13]));
      expect(new Set(layout.rectangles.map((rect) => rect.height))).toEqual(new Set([12]));
      expect([...new Set(layout.rectangles.map((rect) => rect.top))]).toEqual([24, 37, 50]);
      expect(layout.layout).toMatch(/^[0-9a-f]{4},83x62/u);
    });

    test("buildGridLayout rejects 19 panes CAP_EXCEEDED and narrow 12x30 LAYOUT_TOO_SMALL", () => {
      expect(
        errorCodeOf(() =>
          api.buildGridLayout({
            width: 160,
            height: 45,
            paneIds: [...paneIds18, "%18"],
            maxColumns: 6,
          }),
        ),
      ).toBe("CAP_EXCEEDED");
      expect(
        errorCodeOf(() =>
          api.buildGridLayout({ width: 12, height: 30, paneIds: paneIds18, maxColumns: 6 }),
        ),
      ).toBe("LAYOUT_TOO_SMALL");
    });
  });

  describe("wall dispatch preflight", () => {
    test("accepts production-showcase interactive omp argv", () => {
      expect(productionArgv).toHaveLength(17);
      const result = api.preflightArgvDispatch({
        argv: productionArgv,
        substrate: "omp",
        cwd: REPO_ROOT,
      });
      expect(result.substrate).toBe("omp");
      expect(result.nativeSessionId).toBeNull();
      expect(result.cwd).toBe(REPO_ROOT);
      expect(result.argv).toEqual(productionArgv);
    });

    test("rejects headless dispatch (-p / --print / --mode rpc)", () => {
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", REPO_ROOT, "-p"],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("HEADLESS_MISSION_REJECTED");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", REPO_ROOT, "--print"],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("HEADLESS_MISSION_REJECTED");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", REPO_ROOT, "--mode", "rpc"],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("HEADLESS_MISSION_REJECTED");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: [...productionArgv, "-p"],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("HEADLESS_MISSION_REJECTED");
    });

    test("rejects indirect omp via bash -c or env", () => {
      const script = `omp --cwd ${REPO_ROOT} --session-dir ${sessionDir} --model @m_flash`;
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["bash", "-c", script],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("INDIRECT_OMP_DISPATCH");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["env", "omp", "--cwd", REPO_ROOT, "--session-dir", sessionDir],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("INDIRECT_OMP_DISPATCH");
    });

    test("rejects substrate mismatch and wrong --cwd with typed codes", () => {
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: productionArgv,
            substrate: "opencode",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("OPENCODE_SUBSTRATE_MISMATCH");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", REPO_ROOT, "--session-dir", sessionDir],
            substrate: "kimi",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("OMP_SUBSTRATE_MISMATCH");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", path.join(REPO_ROOT, "src"), "--session-dir", sessionDir],
            substrate: "omp",
            cwd: REPO_ROOT,
          }),
        ),
      ).toBe("OMP_RESUME_MISMATCH");
      expect(
        errorCodeOf(() =>
          api.preflightArgvDispatch({
            argv: ["omp", "--cwd", REPO_ROOT],
            substrate: "omp",
            cwd: path.join(REPO_ROOT, "tests", "__missing_wall_cwd__"),
          }),
        ),
      ).toBe("INVALID_CWD");
    });
  });

  describe("wall trigger routing", () => {
    test("resolveTrigger maps canonical phrases to open and rejects trailing text", () => {
      for (const phrase of ["open the hatch", "open ufo sighting", "i wanna see the ufos"]) {
        expect(api.resolveTrigger(phrase)).toBe("open");
      }
      expect(api.resolveTrigger("  OPEN   UFO SIGHTING ")).toBe("open");
      expect(api.resolveTrigger("open the hatch please")).toBeNull();
      expect(api.resolveTrigger("i wanna see the ufos now")).toBeNull();
    });
  });
}
