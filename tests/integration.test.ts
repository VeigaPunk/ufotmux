/**
 * Parent-owned end-to-end integration tests across the eight bettermux slices
 * and the CLI. Uses committed tmux 3.4/3.7/3.8 fixtures; live tmux probes run
 * only when the built binaries exist and always use isolated sockets.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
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
import { applyConfigToServer, normalizeBindingKey, renderConfig } from "../src/bootstrap/index.ts";
import { snapshotFromFixture } from "../src/spatial/index.ts";
import { actionsForSnapshot, mapButtonActions } from "../src/spatial/actions.ts";
import { SpatialActionPlanner } from "../src/spatial/plan.ts";
import { emitOmegaGConfig, omegaGTmuxAction, validateOmegaGAction } from "../src/omegag/index.ts";
import { verifyGeneratedImage } from "../src/image/index.ts";
import { evaluateAutoresearchEvidence } from "../src/autoresearch/index.ts";
import type { TmuxProbeRaw } from "../src/contracts.ts";

const SCRATCH_ROOT = process.env.BETTERMUX_TEST_TMPDIR ?? "/fast/scratch/ufotmux";
const TMP = join(SCRATCH_ROOT, `bmint-${process.pid}`);
const OUT_TMP = resolve(REPO_ROOT, "out", "int-tmp");
const TMUX_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const TMUX_37 = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const TMUX_38 = "/usr/bin/tmux";
const RED_SQUARE_PROMPT =
  "A solid vivid red square filling the entire frame, flat pure red #ff0000, minimal geometric graphic, no text, no border.";
const RED_SQUARE_SHA256 = "af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1";
const EXPECTED_APPLIED_KEYS = ["c", "x", "z", "v", "h", "n", "p", "[", "r", "q", "Escape"];
const EXPECTED_OPTION_NAMES: Record<"3.4" | "3.7" | "3.8", string[]> = {
  "3.4": [
    "cursor-colour",
    "cursor-style",
    "message-style",
    "pane-active-border-style",
    "pane-border-style",
    "status-style",
  ],
  "3.7": [
    "cursor-colour",
    "cursor-style",
    "message-style",
    "pane-active-border-style",
    "pane-border-style",
    "prompt-command-cursor-style",
    "prompt-cursor-colour",
    "prompt-cursor-style",
    "status-style",
  ],
  "3.8": [
    "cursor-colour",
    "cursor-style",
    "message-style",
    "pane-active-border-style",
    "pane-border-style",
    "prompt-command-cursor-colour",
    "prompt-command-cursor-style",
    "prompt-cursor-colour",
    "prompt-cursor-style",
    "status-style",
  ],
};

afterAll(() => {
  rmSync(TMP, { recursive: true, force: true });
  rmSync(OUT_TMP, { recursive: true, force: true });
});

function runCli(args: string[]) {
  return spawnSync("/home/vgpnk/.local/bin/bun", [join(REPO_ROOT, "bin", "bettermux.ts"), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60000,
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
      const optionLines = extraOptionLines(options.lines, themeLines.lines);
      const config = renderConfig({
        capabilities: caps,
        dictionary,
        themeLines: themeLines.lines,
        optionLines,
      });

      const known = optionNames(version);
      const used = [...config.conf.matchAll(/^set -g (\S+)/gm)].map((m) => m[1]!);
      expect(used.length).toBeGreaterThan(4);
      expect(used.filter((name) => !known.has(name))).toEqual([]);
      expect(new Set(used).size).toBe(used.length);
      expect([...used].sort()).toEqual([...EXPECTED_OPTION_NAMES[version]].sort());
      expect(optionLines).toEqual(
        version === "3.4" ? [] : ["set -g prompt-command-cursor-style block"],
      );
      expect(config.conf.match(/^set -g cursor-colour .*$/gm)).toEqual([
        `set -g cursor-colour "${theme.roles.fg.hex6}"`,
      ]);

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
      expect(config.conf).toContain("unbind-key -a -q -T bettermux");
      expect(config.conf).toMatch(/bind-key -T prefix \S+ switch-client -T bettermux/);
      const entryMatch = /bind-key -T prefix (\S+) switch-client -T bettermux/.exec(config.conf);
      expect(entryMatch).not.toBeNull();
      const entryKey = normalizeBindingKey(entryMatch?.[1] ?? "");
      const prefixKeys = new Set(
        dictionary.bindings
          .filter((binding) => binding.table === "prefix")
          .flatMap((binding) => [binding.key, binding.canonicalKey])
          .filter((key): key is string => typeof key === "string" && key !== "")
          .map(normalizeBindingKey),
      );
      expect(prefixKeys.has(entryKey)).toBe(false);
      expect(config.conflicts).toEqual([]);
      expect(config.conf.endsWith("\n")).toBe(true);
    });
  }
});

function normalizeEnvSensitiveRaw(raw: TmuxProbeRaw): TmuxProbeRaw {
  return {
    ...raw,
    optionsGlobal: raw.optionsGlobal.replace(/^default-shell .*$/m, "default-shell <env>"),
    optionsServer: raw.optionsServer.replace(/^editor .*$/m, "editor <env>"),
  };
}

describe("live tmux 3.4 / 3.7 / 3.8 probe + isolated apply", () => {
  for (const [version, bin, count] of [
    ["3.4", TMUX_34, 260],
    ["3.7", TMUX_37, 275],
    ["3.8", TMUX_38, 308],
  ] as const) {
    const liveTest = existsSync(bin) ? test : test.skip;
    liveTest(`probe + apply on tmux ${version}`, async () => {
      const tag = version.replace(".", "");
      const { raw, cleaned } = await probeTmux(bin, { tempDir: join(TMP, `p${tag}`) });
      expect(cleaned).toBe(true);
      const actual = normalizeEnvSensitiveRaw(raw);
      const fixture = normalizeEnvSensitiveRaw(readFixtureRaw(version));
      expect(actual.version).toBe(fixture.version);
      expect(actual.optionsGlobal).toBe(fixture.optionsGlobal);
      expect(actual.optionsWindow).toBe(fixture.optionsWindow);
      expect(actual.optionsServer).toBe(fixture.optionsServer);
      expect(actual.commands).toBe(fixture.commands);
      expect(actual.listKeys).toBe(fixture.listKeys);
      expect(actual.decrqssReplyHex).toBe(fixture.decrqssReplyHex);
      expect(actual.decrqm12ReplyHex).toBe(fixture.decrqm12ReplyHex);
      const dictionary = await parseDictionary(raw);
      const caps = deriveCapabilities(raw, dictionary);
      caps.tmux.bin = bin;
      expect(dictionary.bindings.length).toBe(count);
      expect(caps.probes.decrqss.replied).toBe(version !== "3.4");
      if (version !== "3.4") {
        expect(caps.probes.decrqss.cursorStyle).toBe(0);
        expect(caps.probes.decrqss.replyHex).toBe("1b5031247220713020711b5c");
        expect(caps.probes.decrqm12.blink).toBe("steady");
      } else {
        expect(caps.probes.decrqss.replyHex).toBe("");
        expect(caps.probes.decrqm12.replied).toBe(false);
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
      const liveKnown = new Set(
        [...caps.options.session, ...caps.options.window, ...caps.options.server].map((name) =>
          name.replace(/\[\d+\]$/, ""),
        ),
      );
      const liveUsed = config.lines
        .map((line) => /^set -g ([A-Za-z0-9_-]+) /.exec(line)?.[1])
        .filter((name): name is string => name !== undefined);
      expect(liveUsed.filter((name) => !liveKnown.has(name))).toEqual([]);
      const tmpdir = join(TMP, `a${tag}`);
      mkdirSync(tmpdir, { recursive: true });
      const socket = `bmint-${tag}-${process.pid}`;
      const install = await applyConfigToServer({ bin, socket, tmpdir, conf: config.conf });
      expect(install.ok).toBe(true);
      expect(install.errors).toEqual([]);
      expect(install.applied).toEqual(EXPECTED_APPLIED_KEYS);
      const uid = typeof process.getuid === "function" ? process.getuid() : 0;
      expect(existsSync(join(tmpdir, `tmux-${uid}`, socket))).toBe(false);
    });
  }
});

describe("CLI live bootstrap apply across tmux 3.4 / 3.7 / 3.8", () => {
  for (const { version, bin } of [
    { version: "3.4", bin: TMUX_34 },
    { version: "3.7", bin: TMUX_37 },
    { version: "3.8", bin: TMUX_38 },
  ]) {
    test(`bootstrap --tmux-bin ${version} --apply --json`, () => {
      if (!existsSync(bin)) {
        expect(true).toBe(true);
        return;
      }
      const versionTag = version.replace(".", "");
      const tmpdir = join(TMP, `cli-apply-${versionTag}`);
      rmSync(tmpdir, { recursive: true, force: true });
      mkdirSync(tmpdir, { recursive: true });
      const socket = `bmcli${versionTag}-${process.pid}`;
      const result = runCli([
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
      ]);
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

    const fixtureFiles = readdirSync(fixtures)
      .filter((name) => name.endsWith(".hex") && name !== "calibration.hex")
      .sort();
    let spatialActionCount = 0;
    for (const file of fixtureFiles) {
      const snapshot = await snapshotFromFixture(join(fixtures, file));
      for (const action of actionsForSnapshot(snapshot, target).actions) {
        const encoded = omegaGTmuxAction(action.argv);
        const validation = validateOmegaGAction(encoded);
        expect(validation.ok, `${file}: ${encoded}: ${validation.error ?? ""}`).toBe(true);
        spatialActionCount += 1;
      }
    }
    expect(spatialActionCount).toBeGreaterThan(0);

    const theme = themeFromColor("#1e90ff");
    const omegag = emitOmegaGConfig({ session: "main", window: "main:0", prefix: "C-Space", theme, lightbar: lightbarRgb(theme) });
    expect(omegag.toml).toContain("prefix = 'Ctrl+Space'");
    expect(omegag.toml).toContain("[buttons]");
    expect(omegag.toml).toMatch(/^dpad_up = /m);
    expect(omegag.toml).toMatch(/^dpad_up_long = /m);
    expect(omegag.toml).toContain("-t main:0");
    expect(omegag.toml).toContain("[lightbar]");
    expect(omegag.warnings.filter((w) => w.includes("unknown button key"))).toEqual([]);

    const parsedToml = Bun.TOML.parse(omegag.toml) as {
      buttons?: Record<string, string>;
      tmux?: Record<string, unknown>;
      lightbar?: Record<string, number>;
    };
    expect(Object.keys(parsedToml.buttons ?? {})).toHaveLength(42);
    expect(parsedToml.tmux).toEqual({ auto_detect: false, prefix: "Ctrl+Space" });
    expect(parsedToml.lightbar).toEqual({
      r: theme.base.rgb[0],
      g: theme.base.rgb[1],
      b: theme.base.rgb[2],
    });

    const buttonPairs: [string, string][] = [
      ["cross", "cross"],
      ["face.bottom", "cross"],
      ["circle", "circle"],
      ["face.right", "circle"],
      ["square", "square"],
      ["face.left", "square"],
      ["triangle", "triangle"],
      ["face.top", "triangle"],
      ["l1", "l1"],
      ["shoulder.l1", "l1"],
      ["r1", "r1"],
      ["shoulder.r1", "r1"],
      ["l3", "l3"],
      ["stick.l3", "l3"],
      ["touchpad", "touchpad"],
      ["touchpad.click", "touchpad"],
      ["dpad_up", "dpad_up"],
      ["dpad.up", "dpad_up"],
      ["dpad_down", "dpad_down"],
      ["dpad.down", "dpad_down"],
      ["dpad_left", "dpad_left"],
      ["dpad.left", "dpad_left"],
      ["dpad_right", "dpad_right"],
      ["dpad.right", "dpad_right"],
    ];
    for (const [spatialButton, omegagKey] of buttonPairs) {
      const actions = mapButtonActions({ ...rest, buttons: [spatialButton] }, target);
      expect(actions.length, spatialButton).toBe(1);
      expect(omegaGTmuxAction(actions[0]!.argv)).toBe(parsedToml.buttons?.[omegagKey]);
    }
  });

  test("themeFromImage reads a PNG pixel and yields a valid theme", async () => {
    mkdirSync(TMP, { recursive: true });
    const pngPath = join(TMP, "pixel.png");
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
  test.skipIf(!existsSync(png))("verify red-square.png", async () => {
    const result = await verifyGeneratedImage({
      pngPath: png,
      expected: {
        color: [255, 0, 0],
        tolerance: 32,
        model: "gpt-image-2.6-flare",
        prompt: RED_SQUARE_PROMPT,
      },
    });
    expect(result.ok).toBe(true);
    expect(result.metrics.width).toBe(1024);
    expect(result.metrics.height).toBe(1024);
    expect(result.metrics.sha256).toBe(RED_SQUARE_SHA256);
    expect(result.metrics.center).toEqual([246, 2, 3, 255]);
    expect(result.metrics.inToleranceFraction).toBeGreaterThanOrEqual(0.95);
    expect(result.checks.some((check) => check.name === "sidecar.request.prompt" && check.ok)).toBe(true);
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
  type VerdictCheck = { name: string; ok: boolean; detail: string };
  type VerdictPayload = {
    ok: boolean;
    verdict?: { ok: boolean; improved: boolean; checks: VerdictCheck[] };
  };

  function git(dir: string, args: string[]): string {
    const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${String(result.stderr ?? "")}`);
    }
    return String(result.stdout ?? "").trim();
  }

  function makeEvidenceRepo(name: string): string {
    const dir = join(TMP, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "work", "color"), { recursive: true });
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["config", "user.email", "integration-test@example.com"]);
    git(dir, ["config", "user.name", "Integration Test"]);
    writeFileSync(join(dir, "work", "color", "index.js"), "v1\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "baseline"]);
    writeFileSync(join(dir, "work", "color", "index.js"), "v2\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "optimize"]);
    return dir;
  }

  test("clean improved evidence passes; dirty evidence fails", () => {
    const commits = [{ hash: "a".repeat(40), paths: ["work/color/index.js"] }];
    expect(evaluateAutoresearchEvidence({ summary: clean, commits, worktreeDirty: [] }).ok).toBe(true);
    const summaryOnly = evaluateAutoresearchEvidence({ summary: clean });
    expect(summaryOnly.ok).toBe(false);
    expect(summaryOnly.checks.find((entry) => entry.name === "commits")?.ok).toBe(false);
    expect(summaryOnly.checks.find((entry) => entry.name === "commitScope")?.ok).toBe(false);
    const dirty = { ...clean, guardFailedEver: true };
    expect(evaluateAutoresearchEvidence({ summary: dirty, commits }).ok).toBe(false);
    const noImprovement = { ...clean, bestMetric: 25.0 };
    const noImprovementVerdict = evaluateAutoresearchEvidence({ summary: noImprovement, commits });
    expect(noImprovementVerdict.improved).toBe(false);
    expect(noImprovementVerdict.ok).toBe(false);
    const scoped = { ...clean, outsideScope: ["work/frozen.txt"] };
    expect(evaluateAutoresearchEvidence({ summary: scoped, commits }).ok).toBe(false);
  });

  test("CLI offline verify-autoresearch rejects summary-only and accepts clean summary + repo", () => {
    mkdirSync(TMP, { recursive: true });
    const repoDir = makeEvidenceRepo("autoresearch-clean-repo");
    const summaryPath = join(TMP, "summary.json");
    writeFileSync(summaryPath, JSON.stringify(clean));

    const summaryOnly = runCli(["verify-autoresearch", "--summary", summaryPath, "--json"]);
    expect(summaryOnly.status).toBe(1);
    const summaryOnlyParsed = JSON.parse(summaryOnly.stdout) as VerdictPayload;
    expect(summaryOnlyParsed.ok).toBe(false);
    expect(summaryOnlyParsed.verdict?.improved).toBe(true);
    expect(summaryOnlyParsed.verdict?.checks.find((entry) => entry.name === "commits")?.ok).toBe(false);
    expect(summaryOnlyParsed.verdict?.checks.find((entry) => entry.name === "commitScope")?.ok).toBe(false);

    const result = runCli(["verify-autoresearch", "--summary", summaryPath, "--commits-from", repoDir, "--json"]);
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout) as VerdictPayload;
    expect(parsed.ok).toBe(true);
    expect(parsed.verdict?.improved).toBe(true);
    expect(parsed.verdict?.checks.find((entry) => entry.name === "worktreeClean")?.ok).toBe(true);
  });

  test("CLI derives direction higher from summary unless --direction overrides", () => {
    mkdirSync(TMP, { recursive: true });
    const repoDir = makeEvidenceRepo("autoresearch-higher-repo");
    const summaryPath = join(TMP, "higher-summary.json");
    writeFileSync(
      summaryPath,
      JSON.stringify({ ...clean, direction: "higher", baselineMetric: 1, bestMetric: 2 }),
    );

    const higher = runCli(["verify-autoresearch", "--summary", summaryPath, "--commits-from", repoDir, "--json"]);
    expect(higher.status).toBe(0);
    const parsed = JSON.parse(higher.stdout) as VerdictPayload;
    expect(parsed.ok).toBe(true);
    expect(parsed.verdict?.improved).toBe(true);
    expect(parsed.verdict?.checks.find((entry) => entry.name === "improved")?.detail).toContain("higher is better");

    const override = runCli([
      "verify-autoresearch",
      "--summary",
      summaryPath,
      "--commits-from",
      repoDir,
      "--direction",
      "lower",
      "--json",
    ]);
    expect(override.status).toBe(1);
    const overridden = JSON.parse(override.stdout) as VerdictPayload;
    expect(overridden.ok).toBe(false);
    expect(overridden.verdict?.improved).toBe(false);
  });

  test("CLI offline verify-autoresearch honors summary direction higher", () => {
    mkdirSync(TMP, { recursive: true });
    const repoDir = makeEvidenceRepo("autoresearch-offline-higher-repo");
    const summaryPath = join(TMP, "summary-higher.json");
    writeFileSync(
      summaryPath,
      JSON.stringify({ ...clean, direction: "higher", baselineMetric: 80, bestMetric: 100 }),
    );
    const result = runCli(["verify-autoresearch", "--summary", summaryPath, "--commits-from", repoDir, "--json"]);
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.verdict.improved).toBe(true);
    const improved = parsed.verdict.checks.find((check: { name: string }) => check.name === "improved");
    expect(improved?.detail).toContain("higher is better");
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

    mkdirSync(TMP, { recursive: true });
    const outPath = join(TMP, "bettermux-cli.conf");
    const bootRes = runCli(["bootstrap", "--fixture", "3.4", "--color", "#1e90ff", "--out", outPath, "--json"]);
    expect(bootRes.status).toBe(0);
    const conf = readFileSync(outPath, "utf8");
    expect(conf).toContain("set -g cursor-style block");
    expect(conf).not.toContain("prompt-cursor-");
    expect(conf).toContain("bind-key -T prefix");
    const bootPayload = JSON.parse(bootRes.stdout);
    expect(bootPayload.skipped.map((entry: { name: string }) => entry.name)).toContain("prompt-cursor-style");
  });

  test("probe text output names tmux once", () => {
    const result = runCli(["probe", "--fixture", "3.7"]);
    expect(result.status).toBe(0);
    expect(result.stdout.startsWith("tmux 3.7: 275 bindings, 0 errors")).toBe(true);
    expect(result.stdout).not.toContain("tmux tmux");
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

  test.skipIf(!existsSync("/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png"))(
    "verify-image CLI on surviving artifact",
    () => {
      const png = "/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png";
      const result = runCli(["verify-image", "--png", png, "--color", "ff0000", "--json"]);
      expect(result.status).toBe(0);
      const parsed = JSON.parse(result.stdout);
      expect(parsed.ok).toBe(true);
      expect(parsed.metrics.sha256).toBe(RED_SQUARE_SHA256);
      expect(
        parsed.checks.some((check: { name: string; ok: boolean }) => check.name === "sidecar.output.sha256" && check.ok),
      ).toBe(true);
    },
  );
});
