/**
 * Parent-owned end-to-end integration tests across the eight bettermux slices
 * and the CLI. Uses committed tmux 3.4/3.7/3.8 fixtures; live tmux probes run
 * only when the built binaries exist and always use isolated sockets.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";
import { extraOptionLines } from "../src/assemble.ts";
import {
  deriveCapabilities,
  gateOptionLines,
  parseDictionary,
  parseShowOptionNames,
  probeTmux,
  readFixtureRaw,
} from "../src/tmux/index.ts";
import { emitThemeLines, lightbarRgb, themeFromColor, themeFromImage } from "../src/theme/index.ts";
import { applyConfigToServer, renderConfig } from "../src/bootstrap/index.ts";
import { snapshotFromFixture } from "../src/spatial/index.ts";
import { actionsForSnapshot } from "../src/spatial/actions.ts";
import { SpatialActionPlanner } from "../src/spatial/plan.ts";
import { emitOmegaGConfig } from "../src/omegag/index.ts";
import { verifyGeneratedImage } from "../src/image/index.ts";
import { evaluateAutoresearchEvidence } from "../src/autoresearch/index.ts";

function resolveScratchRoot(): { dir: string; owned: boolean } {
  const fromEnv = process.env.BETTERMUX_TEST_TMPDIR;
  if (fromEnv !== undefined && fromEnv.trim() !== "") {
    const dir = resolve(fromEnv);
    mkdirSync(dir, { recursive: true });
    return { dir, owned: false };
  }
  const parents = [
    "/fast/scratch/ufotmux",
    process.env.XDG_RUNTIME_DIR,
    join(homedir(), ".cache"),
  ];
  for (const parent of parents) {
    if (parent === undefined || parent.trim() === "") continue;
    try {
      mkdirSync(parent, { recursive: true });
      return { dir: mkdtempSync(join(parent, "bm-integration-")), owned: true };
    } catch {
      // try the next short fallback
    }
  }
  throw new Error("no writable short scratch directory; set BETTERMUX_TEST_TMPDIR");
}

const SCRATCH = resolveScratchRoot();
const TMP = SCRATCH.dir;
const CLEANUP_PATHS: string[] = [];
const TMUX_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const TMUX_37 = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const TMUX_38 = "/usr/bin/tmux";
const LIVE_MATRIX = [
  { version: "3.4", bin: TMUX_34, bindings: 260, tables: 4, commands: 90 },
  { version: "3.7", bin: TMUX_37, bindings: 275, tables: 4, commands: 91 },
  { version: "3.8", bin: TMUX_38, bindings: 308, tables: 5, commands: 92 },
] as const;

afterAll(() => {
  for (const target of CLEANUP_PATHS) rmSync(target, { recursive: true, force: true });
  if (SCRATCH.owned) rmSync(TMP, { recursive: true, force: true });
});

function runCli(args: string[], extraEnv: Record<string, string | undefined> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extraEnv };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  return spawnSync("/home/vgpnk/.local/bin/bun", [join(REPO_ROOT, "bin", "bettermux.ts"), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60000,
    env,
  });
}

function optionNames(version: string): Set<string> {
  const dir = join(REPO_ROOT, "src", "fixtures", "tmux", version);
  return new Set([
    ...parseShowOptionNames(readFileSync(join(dir, "options-global.txt"), "utf8")),
    ...parseShowOptionNames(readFileSync(join(dir, "options-window.txt"), "utf8")),
    ...parseShowOptionNames(readFileSync(join(dir, "options-server.txt"), "utf8")),
  ]);
}

describe("fixture pipeline across tmux 3.4 / 3.7 / 3.8", () => {
  const expected: Record<string, { bindings: number; tables: number; commands: number }> = {
    "3.4": { bindings: 260, tables: 4, commands: 90 },
    "3.7": { bindings: 275, tables: 4, commands: 91 },
    "3.8": { bindings: 308, tables: 5, commands: 92 },
  };

  for (const version of ["3.4", "3.7", "3.8"] as const) {
    test(`capabilities, dictionary and gated config for ${version}`, async () => {
      const raw = readFixtureRaw(version);
      const dictionary = await parseDictionary(raw);
      const caps = deriveCapabilities(raw, dictionary);
      expect(dictionary.bindings.length).toBe(expected[version]!.bindings);
      expect(Object.keys(dictionary.tables).length).toBe(expected[version]!.tables);
      expect(caps.commands.length).toBe(expected[version]!.commands);
      expect(dictionary.bindingErrors).toBe(0);
      expect(dictionary.issueCount).toBe(0);
      expect(dictionary.hasMoveTable).toBe(version === "3.8");

      expect(caps.facets.cursor_query?.supported).toBe(version !== "3.4");
      expect(caps.facets.decrqm_cursor_blink?.supported).toBe(version !== "3.4");
      expect(caps.facets.prompt_cursor_options?.supported).toBe(version !== "3.4");
      expect(caps.facets.prompt_command_cursor_colour?.supported).toBe(version === "3.8");
      expect(caps.facets.floating_panes?.supported).toBe(version !== "3.4");
      expect(caps.facets.copy_mode_line_numbers?.supported).toBe(version !== "3.4");
      expect(caps.facets.move_table?.supported).toBe(version === "3.8");

      const theme = themeFromColor("#1e90ff");
      expect(theme.base.hex6).toBe("#1e90ff");
      expect(theme.base.tmuxColour).toBe("colour33");
      expect(theme.contrast.fgOnBg).toMatch(/^\d+\.\d{2}:1$/);

      const options = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
      const themeLines = emitThemeLines(theme, caps);
      const config = renderConfig({
        capabilities: caps,
        dictionary,
        themeLines: themeLines.lines,
        optionLines: extraOptionLines(options.lines, themeLines.lines),
      });

      const known = optionNames(version);
      const used = [...config.conf.matchAll(/^set -g (\S+)/gm)].map((m) => m[1]!);
      expect(used.length).toBeGreaterThan(4);
      expect(used.filter((name) => !known.has(name))).toEqual([]);
      expect(new Set(used).size).toBe(used.length);

      if (version === "3.4") {
        expect(config.conf).not.toContain("prompt-cursor-");
        expect(config.conf).not.toContain("prompt-command-cursor-colour");
        expect(options.skipped.map((s) => s.name)).toContain("prompt-cursor-style");
      } else if (version === "3.7") {
        expect(config.conf).toContain("set -g prompt-cursor-style block");
        expect(config.conf).toContain("set -g prompt-cursor-colour");
        expect(config.conf).toContain("set -g prompt-command-cursor-style block");
        expect(config.conf).not.toContain("prompt-command-cursor-colour");
      } else {
        expect(config.conf).toContain("set -g prompt-command-cursor-colour");
        expect(config.conf).toContain("set -g prompt-command-cursor-style block");
      }
      expect(config.conf).toContain("unbind-key -a -T bettermux");
      expect(config.conf).toMatch(/bind-key -T prefix \S+ switch-client -T bettermux/);
      expect(config.conf.endsWith("\n")).toBe(true);
    });
  }
});

describe("live tmux 3.4 / 3.7 / 3.8 probe + isolated apply", () => {
  for (const { version, bin, bindings, tables, commands } of LIVE_MATRIX) {
    test(`probe + apply on tmux ${version}`, async () => {
      if (!existsSync(bin)) {
        expect(true).toBe(true);
        return;
      }
      const { raw, cleaned } = await probeTmux(bin, { tempDir: TMP });
      expect(cleaned).toBe(true);
      const dictionary = await parseDictionary(raw);
      const caps = deriveCapabilities(raw, dictionary);
      caps.tmux.bin = bin;
      expect(dictionary.bindings.length).toBe(bindings);
      expect(Object.keys(dictionary.tables).length).toBe(tables);
      expect(caps.commands.length).toBe(commands);
      expect(caps.probes.decrqss.replied).toBe(version !== "3.4");
      expect(caps.probes.decrqm12.replied).toBe(version !== "3.4");
      expect(caps.facets.prompt_command_cursor_colour.supported).toBe(version === "3.8");
      expect(caps.facets.move_table.supported).toBe(version === "3.8");
      if (version === "3.4") {
        expect(caps.probes.decrqss.replyHex).toBe("");
        expect(caps.probes.decrqm12.blink).toBeNull();
      } else {
        expect(caps.probes.decrqss.cursorStyle).toBe(0);
        expect(caps.probes.decrqss.replyHex).toBe("1b5031247220713020711b5c");
        expect(caps.probes.decrqm12.blink).toBe("steady");
      }

      const theme = themeFromColor("#1e90ff");
      const options = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
      const themeLines = emitThemeLines(theme, caps);
      const config = renderConfig({
        capabilities: caps,
        dictionary,
        themeLines: themeLines.lines,
        optionLines: extraOptionLines(options.lines, themeLines.lines),
      });
      const versionTag = version.replace(".", "");
      const tmpdir = mkdtempSync(join(TMP, "a"));
      CLEANUP_PATHS.push(tmpdir);
      const socket = `bmint-${versionTag}-${process.pid}`;
      const install = await applyConfigToServer({ bin, socket, tmpdir, conf: config.conf });
      expect(install.ok).toBe(true);
      expect(install.errors).toEqual([]);
      expect(install.applied.length).toBeGreaterThan(5);
      const uid = typeof process.getuid === "function" ? process.getuid() : 0;
      expect(existsSync(join(tmpdir, `tmux-${uid}`, socket))).toBe(false);
    });
  }
});

describe("CLI live bootstrap apply across tmux 3.4 / 3.7 / 3.8", () => {
  for (const { version, bin } of LIVE_MATRIX) {
    test(`bootstrap --tmux-bin ${version} --apply --json`, () => {
      if (!existsSync(bin)) {
        expect(true).toBe(true);
        return;
      }
      const versionTag = version.replace(".", "");
      const tmpdir = mkdtempSync(join(TMP, "c"));
      CLEANUP_PATHS.push(tmpdir);
      const socket = `bmcli${versionTag}-${process.pid}`;
      const result = runCli(
        [
          "bootstrap",
          "--tmux-bin",
          bin,
          "--temp-dir",
          TMP,
          "--color",
          "#1e90ff",
          "--apply",
          "--tmpdir",
          tmpdir,
          "--socket",
          socket,
          "--json",
        ],
        { TMPDIR: process.env.BETTERMUX_TEST_TMPDIR ?? TMP },
      );
      expect(result.status).toBe(0);
      const payload = JSON.parse(result.stdout);
      expect(payload.ok).toBe(true);
      expect(payload.install.ok).toBe(true);
      expect(payload.install.applied.length).toBe(11);
      expect(payload.install.errors).toEqual([]);
      expect(payload.cleaned).toBe(true);
      const uid = typeof process.getuid === "function" ? process.getuid() : 0;
      expect(existsSync(join(tmpdir, `tmux-${uid}`, socket))).toBe(false);
      expect(existsSync(join(tmpdir, `tmux-${uid}`))).toBe(false);
    });
  }
});

describe("spatial + omegag pipeline", () => {
  test("fixtures map to deterministic tmux actions and omegag config", async () => {
    const fixtures = join(REPO_ROOT, "src", "spatial", "fixtures");
    const target = { session: "main", window: "main:0" };

    const rest = await snapshotFromFixture(join(fixtures, "rest.hex"));
    expect(rest.pose.tilt).toBe("flat face up");
    expect(actionsForSnapshot(rest, target).actions).toEqual([]);

    const touchTwo = await snapshotFromFixture(join(fixtures, "touch-two.hex"));
    expect(touchTwo.touches.length).toBe(2);
    expect(touchTwo.touches.map((t) => t.zone)).toEqual(["top-left", "bottom-right"]);
    expect(actionsForSnapshot(touchTwo, target).actions.map((a) => a.argv.join(" ")).join(" ; ")).toContain(
      "select-pane -t main:0.{top-left}",
    );
    const touchBottomRight = await snapshotFromFixture(join(fixtures, "touch-bottom-right.hex"));
    expect(actionsForSnapshot(touchBottomRight, target).actions.map((a) => a.argv.join(" ")).join(" ; ")).toContain(
      "select-pane -t main:0.{bottom-right}",
    );

    const noseUp = await snapshotFromFixture(join(fixtures, "nose-up-60.hex"));
    const tiltActions = actionsForSnapshot(noseUp, target).actions;
    expect(tiltActions.length).toBeGreaterThan(0);
    expect(tiltActions.map((a) => a.argv.join(" ")).join(" ")).toContain("copy-mode -u");
    for (const action of tiltActions) {
      expect(action.argv).toContain("-t");
      expect(action.argv).not.toContain("new-pane");
    }

    const planner = new SpatialActionPlanner();
    expect(planner.update(noseUp, { target }).actions.length).toBeGreaterThan(0);
    expect(planner.update(noseUp, { target }).actions).toEqual([]);

    const theme = themeFromColor("#1e90ff");
    const omegag = emitOmegaGConfig({ session: "main", window: "main:0", prefix: "C-Space", theme, lightbar: lightbarRgb(theme) });
    expect(omegag.toml).toContain("prefix = 'Ctrl+Space'");
    expect(omegag.toml).toContain("[buttons]");
    expect(omegag.toml).toMatch(/^dpad_up = /m);
    expect(omegag.toml).toMatch(/^dpad_up_long = /m);
    expect(omegag.toml).toContain("-t main:0");
    expect(omegag.toml).toContain("[lightbar]");
    expect(omegag.warnings.filter((w) => w.includes("unknown button key"))).toEqual([]);
  });

  test("themeFromImage reads a PNG pixel and yields a valid theme", async () => {
    const workDir = mkdtempSync(join(TMP, "w"));
    CLEANUP_PATHS.push(workDir);
    const pngPath = join(workDir, "pixel.png");
    // Runtime-selected sibling checkout module path; static import cannot resolve it.
    const { encodePng } = await import(join("/home/vgpnk/Projects/rosebuttonxxt", "tools/png.mjs"));
    const width = 32;
    const height = 32;
    const rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      rgba[i * 4] = 0x33;
      rgba[i * 4 + 1] = 0x66;
      rgba[i * 4 + 2] = 0x99;
      rgba[i * 4 + 3] = 255;
    }
    writeFileSync(pngPath, encodePng({ width, height, rgba }));
    const theme = themeFromImage(pngPath);
    expect(theme.base.hex6).toBe("#336699");
    expect(theme.roles.accent.hex6).toBe("#336699");
  });
});

describe("image verification on surviving real opdomp artifacts", () => {
  const png = "/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png";
  test("verify red-square.png", async () => {
    if (!existsSync(png)) {
      expect(true).toBe(true);
      return;
    }
    const result = await verifyGeneratedImage({ pngPath: png, expected: { color: [255, 0, 0], tolerance: 32 } });
    expect(result.ok).toBe(true);
    expect(result.metrics.width).toBe(1024);
    expect(result.metrics.height).toBe(1024);
    expect(result.metrics.inToleranceFraction).toBeGreaterThanOrEqual(0.95);
  });
});

describe("autoresearch evidence contract", () => {
  const clean = {
    outcome: "capped",
    ompExitCode: 0,
    promptStatus: "completed",
    promptCompleted: true,
    guardFailedEver: false,
    auditFailedEver: false,
    outsideScope: [],
    baselineMetric: 25.0,
    bestMetric: 12.5,
  };

  test("clean improved evidence passes; dirty evidence fails", () => {
    expect(evaluateAutoresearchEvidence({ summary: clean }).ok).toBe(true);
    const dirty = { ...clean, guardFailedEver: true };
    expect(evaluateAutoresearchEvidence({ summary: dirty }).ok).toBe(false);
    const noImprovement = { ...clean, bestMetric: 25.0 };
    expect(evaluateAutoresearchEvidence({ summary: noImprovement }).improved).toBe(false);
    expect(evaluateAutoresearchEvidence({ summary: noImprovement }).ok).toBe(false);
    const scoped = { ...clean, outsideScope: ["work/frozen.txt"] };
    expect(evaluateAutoresearchEvidence({ summary: scoped }).ok).toBe(false);
  });

  test("CLI offline verify-autoresearch accepts a clean summary", () => {
    const workDir = mkdtempSync(join(TMP, "r"));
    CLEANUP_PATHS.push(workDir);
    const summaryPath = join(workDir, "summary.json");
    writeFileSync(summaryPath, JSON.stringify(clean));
    const result = runCli(["verify-autoresearch", "--summary", summaryPath, "--json"]);
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.verdict.improved).toBe(true);
  });
});

describe("CLI smoke tests", () => {
  test("probe --fixture 3.7 --json", () => {
    const result = runCli(["probe", "--fixture", "3.7", "--json"]);
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout);
    expect(out.tmux.version.raw).toBe("tmux 3.7");
    expect(out.facets.cursor_query.supported).toBe(true);
    expect(out.facets.prompt_cursor_options.supported).toBe(true);
    expect(out.dictionary.bindings.length).toBe(275);
  });

  test("theme --json and bootstrap --out", () => {
    const themeRes = runCli(["theme", "#1e90ff", "--json"]);
    expect(themeRes.status).toBe(0);
    expect(JSON.parse(themeRes.stdout).theme.base.hex6).toBe("#1e90ff");

    const workDir = mkdtempSync(join(TMP, "o"));
    CLEANUP_PATHS.push(workDir);
    const outPath = join(workDir, "bettermux-cli.conf");
    const bootRes = runCli(["bootstrap", "--fixture", "3.4", "--color", "#1e90ff", "--out", outPath, "--json"]);
    expect(bootRes.status).toBe(0);
    const conf = readFileSync(outPath, "utf8");
    expect(conf).toContain("set -g cursor-style block");
    expect(conf).not.toContain("prompt-cursor-");
    expect(conf).toContain("bind-key -T prefix");
  });

  test("spatial and omegag --json", () => {
    const spatialRes = runCli([
      "spatial",
      "--fixture",
      join(REPO_ROOT, "src", "spatial", "fixtures", "touch-two.hex"),
      "--json",
    ]);
    expect(spatialRes.status).toBe(0);
    const spatial = JSON.parse(spatialRes.stdout);
    expect(spatial.snapshot.touches.length).toBe(2);
    expect(spatial.actions.length).toBeGreaterThan(0);

    const omegagRes = runCli(["omegag", "--color", "#1e90ff", "--prefix", "C-Space", "--json"]);
    expect(omegagRes.status).toBe(0);
    const omegag = JSON.parse(omegagRes.stdout);
    expect(omegag.toml).toContain("prefix = 'Ctrl+Space'");
    expect(omegag.toml).toContain("[buttons]");
  });

  test("verify-image CLI on surviving artifact", () => {
    const png = "/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png";
    if (!existsSync(png)) {
      expect(true).toBe(true);
      return;
    }
    const result = runCli(["verify-image", "--png", png, "--color", "ff0000", "--json"]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).ok).toBe(true);
  });
});
