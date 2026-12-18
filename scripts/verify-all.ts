/**
 * End-to-end verification harness for bettermux (parent-owned).
 *
 * Runs:
 *  1. fixture pipeline for tmux 3.4 / 3.7 / 3.8 (capabilities, dictionary,
 *     theme, option gating, config rendering, option-name safety);
 *  2. live isolated probes + bootstrap apply on the built tmux 3.4 / 3.7
 *     binaries when present;
 *  3. DualSense fixture -> spatial actions -> omegag TOML pipeline;
 *  4. pixel/sidecar verification of surviving real opdomp_image artifacts when present;
 *  5. optional offline verification of an autoresearch summary + git history.
 *
 * Usage: bun scripts/verify-all.ts [--json] [--autoresearch-summary <path> [--autoresearch-repo <dir>]]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { emitThemeLines, lightbarRgb, samplePngPixel, themeFromColor, themeFromImage } from "../src/theme/index.ts";
import { applyConfigToServer, normalizeBindingKey, renderConfig } from "../src/bootstrap/index.ts";
import { snapshotFromFixture } from "../src/spatial/index.ts";
import { actionsForSnapshot, mapButtonActions } from "../src/spatial/actions.ts";
import { SpatialActionPlanner } from "../src/spatial/plan.ts";
import {
  OMEGAG_BUTTON_KEYS,
  checkOmegaGKeyCompat,
  emitOmegaGConfig,
  omegaGTmuxAction,
  validateOmegaGAction,
} from "../src/omegag/index.ts";
import { verifyGeneratedImage } from "../src/image/index.ts";
import {
  evaluateAutoresearchEvidence,
  gitCommitsInRange,
  initialCommitOf,
  parseAutoresearchSummary,
} from "../src/autoresearch/index.ts";
import type { FixtureTmuxVersion } from "../src/tmux/index.ts";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

const OUT = resolve(REPO_ROOT, "out");
const SCRATCH = resolve(process.env.BETTERMUX_VERIFY_TMPDIR?.trim() || join(OUT, "verify-tmp"));
const TMUX_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const TMUX_37 = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const RED_SQUARE_PROMPT =
  "A solid vivid red square filling the entire frame, flat pure red #ff0000, minimal geometric graphic, no text, no border.";
const RED_SQUARE_SHA256 = "af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1";
const EXPECTED_APPLIED_KEYS = ["c", "x", "z", "v", "h", "n", "p", "[", "r", "q", "Escape"];
const EXPECTED_OPTION_NAMES: Record<FixtureTmuxVersion, string[]> = {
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

function optionNamesFor(version: FixtureTmuxVersion): Set<string> {
  const dir = join(REPO_ROOT, "src", "fixtures", "tmux", version);
  return new Set([
    ...parseShowOptionNames(readFileSync(join(dir, "options-global.txt"), "utf8")),
    ...parseShowOptionNames(readFileSync(join(dir, "options-window.txt"), "utf8")),
    ...parseShowOptionNames(readFileSync(join(dir, "options-server.txt"), "utf8")),
  ]);
}

const COUNTS: Record<FixtureTmuxVersion, { bindings: number; tables: number; commands: number }> = {
  "3.4": { bindings: 260, tables: 4, commands: 90 },
  "3.7": { bindings: 275, tables: 4, commands: 91 },
  "3.8": { bindings: 308, tables: 5, commands: 92 },
};

async function fixtureChecks(version: FixtureTmuxVersion): Promise<void> {
  const raw = readFixtureRaw(version);
  const dictionary = await parseDictionary(raw);
  const caps = deriveCapabilities(raw, dictionary);
  const counts = COUNTS[version];
  check(
    `fixture-${version}-dictionary`,
    dictionary.bindings.length === counts.bindings &&
      Object.keys(dictionary.tables).length === counts.tables &&
      dictionary.bindingErrors === 0 &&
      dictionary.issueCount === 0 &&
      caps.commands.length === counts.commands,
    `${dictionary.bindings.length} bindings / ${Object.keys(dictionary.tables).length} tables / ${caps.commands.length} commands / errors=${dictionary.bindingErrors} issues=${dictionary.issueCount}`,
  );
  const f = (name: string) => caps.facets[name]?.supported === true;
  if (version === "3.4") {
    check(
      "fixture-3.4-cursor-absent",
      !f("cursor_query") && !f("decrqm_cursor_blink") && !f("prompt_cursor_options") && !f("prompt_command_cursor_colour"),
      "no cursor replies and no prompt-cursor options",
    );
    check("fixture-3.4-no-37-features", !f("floating_panes") && !f("copy_mode_line_numbers") && !f("move_table"), "no new-pane / line numbers / move");
  } else if (version === "3.7") {
    check(
      "fixture-3.7-cursor-present",
      f("cursor_query") && f("decrqm_cursor_blink") && caps.probes.decrqss.cursorStyle === 0 && caps.probes.decrqm12.blink === "steady",
      `decrqss=${caps.probes.decrqss.replyHex} decrqm=${caps.probes.decrqm12.replyHex}`,
    );
    check(
      "fixture-3.7-prompt-and-floating",
      f("prompt_cursor_options") && !f("prompt_command_cursor_colour") && f("floating_panes") && f("copy_mode_line_numbers") && !f("move_table"),
      "prompt-cursor present, prompt-command-cursor-colour absent, new-pane + line numbers present, no move",
    );
  } else {
    check(
      "fixture-3.8-full",
      f("cursor_query") && f("prompt_cursor_options") && f("prompt_command_cursor_colour") && f("move_table") && f("theme_colors") && f("mouse_default_on"),
      "all 3.8-only facets present",
    );
  }

  const theme = themeFromColor("#1e90ff");
  check(
    `fixture-${version}-theme`,
    theme.base.hex6 === "#1e90ff" && theme.base.tmuxColour === "colour33" && theme.base.tmuxRgb === "fg=#1e90ff",
    `base=${theme.base.hex6} tmux=${theme.base.tmuxColour} rgb=${theme.base.tmuxRgb} contrast=${theme.contrast.fgOnBg}`,
  );
  const optionResult = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
  const themeResult = emitThemeLines(theme, caps);
  const optionLines = extraOptionLines(optionResult.lines, themeResult.lines);
  const config = renderConfig({
    capabilities: caps,
    dictionary,
    themeLines: themeResult.lines,
    optionLines,
  });
  const setLines = [...config.conf.matchAll(/^set -g ([A-Za-z0-9_-]+)/gm)].map((m) => m[1]!);
  const known = optionNamesFor(version);
  const unknown = setLines.filter((name) => !known.has(name));
  const exactOptions =
    [...setLines].sort().join(",") === [...EXPECTED_OPTION_NAMES[version]].sort().join(",");
  check(
    `fixture-${version}-config-options-valid`,
    unknown.length === 0 && setLines.length === new Set(setLines).size && exactOptions,
    unknown.length === 0
      ? `${setLines.length} set -g option names valid, unique and exact${exactOptions ? "" : " (set mismatch)"}`
      : `unknown=${unknown.join(",")}`,
  );
  const expectedExtra =
    version === "3.4" ? [] : ["set -g prompt-command-cursor-style block"];
  check(
    `fixture-${version}-option-dedupe`,
    JSON.stringify(optionLines) === JSON.stringify(expectedExtra),
    `extraOptionLines=${JSON.stringify(optionLines)}`,
  );
  const has = (needle: string) => config.conf.includes(needle);
  const cursorValueOk = has(`set -g cursor-colour "${theme.roles.fg.hex6}"`);
  if (version === "3.4") {
    check(
      "fixture-3.4-config-gated",
      has("set -g cursor-style block") && cursorValueOk && !has("prompt-cursor-") && !has("prompt-command-cursor-colour"),
      "cursor lines present; prompt-cursor and prompt-command-cursor absent",
    );
  } else if (version === "3.7") {
    check(
      "fixture-3.7-config-gated",
      has("set -g prompt-cursor-style block") && has("set -g prompt-cursor-colour") && has("set -g prompt-command-cursor-style block") && !has("prompt-command-cursor-colour") && cursorValueOk,
      "prompt-cursor-* on, prompt-command-cursor-colour off",
    );
  } else {
    check(
      "fixture-3.8-config-gated",
      has("set -g prompt-command-cursor-style block") && has("set -g prompt-command-cursor-colour") && cursorValueOk,
      "prompt-command-cursor-* on",
    );
  }
  const entryMatch = /bind-key -T prefix (\S+) switch-client -T bettermux/.exec(config.conf);
  const entryKey = entryMatch?.[1] ?? "";
  const prefixKeys = new Set(
    dictionary.bindings
      .filter((binding) => binding.table === "prefix")
      .flatMap((binding) => [binding.key, binding.canonicalKey])
      .filter((key): key is string => typeof key === "string" && key !== "")
      .map(normalizeBindingKey),
  );
  check(
    `fixture-${version}-bindings`,
    has("unbind-key -a -T bettermux") &&
      entryKey !== "" &&
      !prefixKeys.has(normalizeBindingKey(entryKey)) &&
      config.conflicts.length === 0,
    `entry key ${entryKey || "?"} free of ${prefixKeys.size} prefix keys, conflicts=${config.conflicts.length}`,
  );
}

async function liveChecks(version: "3.4" | "3.7", bin: string, expectedBindings: number): Promise<void> {
  if (!existsSync(bin)) {
    check(`live-${version}-probe`, true, `skipped: ${bin} not present`);
    return;
  }
  const tempDir = SCRATCH;
  const { raw, cleaned } = await probeTmux(bin, { tempDir });
  const dictionary = await parseDictionary(raw);
  const caps = deriveCapabilities(raw, dictionary);
  caps.tmux.bin = bin;
  check(`live-${version}-cleaned`, cleaned === true, "probe cleaned its isolated server, socket and temp dir");
  check(
    `live-${version}-cursor`,
    caps.facets.cursor_query?.supported === (version === "3.7") &&
      caps.facets.decrqm_cursor_blink?.supported === (version === "3.7") &&
      (version === "3.4" ? caps.probes.decrqss.replyHex === "" && caps.probes.decrqm12.replyHex === "" : caps.probes.decrqss.cursorStyle === 0 && caps.probes.decrqm12.blink === "steady"),
    `decrqss=${JSON.stringify(caps.probes.decrqss.replyHex)} decrqm=${JSON.stringify(caps.probes.decrqm12.replyHex)}`,
  );
  check(
    `live-${version}-dictionary`,
    dictionary.bindings.length === expectedBindings && dictionary.bindingErrors === 0 && dictionary.issueCount === 0,
    `${dictionary.bindings.length} bindings, errors=${dictionary.bindingErrors}, issues=${dictionary.issueCount}`,
  );
  const theme = themeFromColor("#1e90ff");
  const optionResult = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
  const themeResult = emitThemeLines(theme, caps);
  const config = renderConfig({
    capabilities: caps,
    dictionary,
    themeLines: themeResult.lines,
    optionLines: extraOptionLines(optionResult.lines, themeResult.lines),
  });
  const tmpdir = join(SCRATCH, `a${version.replace(".", "")}`);
  rmSync(tmpdir, { recursive: true, force: true });
  mkdirSync(tmpdir, { recursive: true });
  const socket = `bv${version.replace(".", "")}-${process.pid}`;
  const install = await applyConfigToServer({ bin, socket, tmpdir, conf: config.conf });
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  check(
    `live-${version}-apply`,
    install.ok &&
      install.errors.length === 0 &&
      install.applied.join(",") === EXPECTED_APPLIED_KEYS.join(",") &&
      !existsSync(join(tmpdir, `tmux-${uid}`, socket)),
    `ok=${install.ok} applied=${install.applied.length} errors=${install.errors.join("; ") || "none"}`,
  );
}

async function spatialAndOmegaGChecks(): Promise<void> {
  const fixtures = join(REPO_ROOT, "src", "spatial", "fixtures");
  const target = { session: "main", window: "main:0" };
  const rest = await snapshotFromFixture(join(fixtures, "rest.hex"));
  check("spatial-rest", rest.pose.tilt === "flat face up" && Math.abs(rest.pose.pitch_deg - -9.854) < 0.05 && rest.reports === 50, `pitch=${rest.pose.pitch_deg.toFixed(3)} roll=${rest.pose.roll_deg.toFixed(3)} tilt=${rest.pose.tilt} rate=${rest.rate_hz.toFixed(3)}`);
  check("spatial-rest-no-action", actionsForSnapshot(rest, target).actions.length === 0, "flat rest emits no action");

  const touchTwo = await snapshotFromFixture(join(fixtures, "touch-two.hex"));
  const touchCmds = actionsForSnapshot(touchTwo, target).actions.map((a) => a.argv.join(" ")).join(" ; ");
  check(
    "spatial-touch-two",
    touchTwo.touches.length === 2 &&
      touchTwo.touches.map((t) => t.zone).join(",") === "top-left,bottom-right" &&
      touchCmds.includes("select-pane -t main:0.{top-left}"),
    touchCmds || "no touch action",
  );
  const bottomRight = await snapshotFromFixture(join(fixtures, "touch-bottom-right.hex"));
  check(
    "spatial-touch-bottom-right",
    actionsForSnapshot(bottomRight, target).actions.some((a) => a.argv.join(" ").includes("select-pane -t main:0.{bottom-right}")),
    actionsForSnapshot(bottomRight, target).actions.map((a) => a.argv.join(" ")).join(" ; "),
  );
  const noseUp = await snapshotFromFixture(join(fixtures, "nose-up-60.hex"));
  const tiltActions = actionsForSnapshot(noseUp, target).actions;
  const forbidden = tiltActions.filter((a) => a.argv.includes("new-pane") || (a.argv[0] === "copy-mode" && a.argv.some((x) => x === "-d" || x === "-S")));
  check(
    "spatial-nose-up",
    noseUp.pose.tilt === "nose up 60 deg" &&
      tiltActions.length > 0 &&
      tiltActions.every((a) => a.argv.includes("-t")) &&
      tiltActions.map((a) => a.argv.join(" ")).join(" ; ").includes("copy-mode -u") &&
      forbidden.length === 0,
    tiltActions.map((a) => a.argv.join(" ")).join(" ; "),
  );
  const planner = new SpatialActionPlanner();
  const first = planner.update(noseUp, { target });
  const second = planner.update(noseUp, { target });
  check("spatial-planner-dedupe", first.actions.length > 0 && second.actions.length === 0, `first=${first.actions.length} second=${second.actions.length}`);

  const fixtureFiles = readdirSync(fixtures)
    .filter((name) => name.endsWith(".hex") && name !== "calibration.hex")
    .sort();
  let spatialActionCount = 0;
  const invalidSpatialActions: string[] = [];
  for (const file of fixtureFiles) {
    const snapshot = await snapshotFromFixture(join(fixtures, file));
    for (const action of actionsForSnapshot(snapshot, target).actions) {
      spatialActionCount += 1;
      const encoded = omegaGTmuxAction(action.argv);
      const validation = validateOmegaGAction(encoded);
      if (!validation.ok) invalidSpatialActions.push(`${file}: ${encoded} (${validation.error ?? "invalid"})`);
    }
  }
  check(
    "spatial-omegag-actions",
    spatialActionCount > 0 && invalidSpatialActions.length === 0,
    invalidSpatialActions.length === 0
      ? `${spatialActionCount} spatial actions serialize to valid omegag tmux: actions`
      : `invalid=${invalidSpatialActions.join("; ")}`,
  );

  const theme = themeFromColor("#1e90ff");
  const omegag = emitOmegaGConfig({ session: "main", window: "main:0", prefix: "C-Space", theme, lightbar: lightbarRgb(theme) });
  const parsedToml = Bun.TOML.parse(omegag.toml) as Record<string, unknown>;
  const parsedButtons = (parsedToml.buttons ?? {}) as Record<string, unknown>;
  const parsedTmux = (parsedToml.tmux ?? {}) as Record<string, unknown>;
  const parsedLightbar = (parsedToml.lightbar ?? {}) as Record<string, unknown>;
  const missing = OMEGAG_BUTTON_KEYS.filter((k) => typeof parsedButtons[k] !== "string");
  const [lr, lg, lb] = theme.base.rgb;
  check(
    "omegag-buttons",
    missing.length === 0 && omegag.warnings.length === 0,
    missing.length === 0 ? "42/42 button keys emitted, no warnings" : `missing=${missing.join(",")} warnings=${omegag.warnings.join("; ")}`,
  );
  check(
    "omegag-toml-parse",
    Object.keys(parsedButtons).length === 42 &&
      parsedTmux.auto_detect === false &&
      parsedTmux.prefix === "Ctrl+Space" &&
      parsedLightbar.r === lr &&
      parsedLightbar.g === lg &&
      parsedLightbar.b === lb,
    `tables/keys parsed by Bun.TOML; prefix=${String(parsedTmux.prefix)} rgb=${lr},${lg},${lb}`,
  );
  check(
    "omegag-tables",
    /\[tmux\]/.test(omegag.toml) && omegag.toml.includes("auto_detect = false") && omegag.toml.includes("prefix = 'Ctrl+Space'") &&
      /\[lightbar\]/.test(omegag.toml) && omegag.toml.includes(`r = ${lr}`) && omegag.toml.includes(`g = ${lg}`) && omegag.toml.includes(`b = ${lb}`),
    `prefix + lightbar rgb ${lr},${lg},${lb}`,
  );

  const buttonPairs: Array<[string, string]> = [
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
  const parityMismatches: string[] = [];
  for (const [spatialButton, omegagKey] of buttonPairs) {
    const actions = mapButtonActions({ ...rest, buttons: [spatialButton] }, target);
    const encoded = actions.length === 1 ? omegaGTmuxAction(actions[0]!.argv) : "";
    if (actions.length !== 1 || encoded !== parsedButtons[omegagKey]) {
      parityMismatches.push(`${spatialButton}->${omegagKey}`);
    }
  }
  check(
    "spatial-omegag-button-parity",
    parityMismatches.length === 0,
    parityMismatches.length === 0
      ? `${buttonPairs.length} overlapping buttons exact-match omegag defaults`
      : `mismatch=${parityMismatches.join(",")}`,
  );
  check(
    "omegag-targets",
    omegag.toml.includes("-t main:0") && omegag.toml.includes("-t main"),
    "tmux actions carry explicit session/window targets",
  );
  const tokens = (version: "3.4" | "3.7") => {
    const text = readFileSync(join(REPO_ROOT, "src", "fixtures", "tmux", version, "keys.txt"), "utf8");
    const prefix = text.split("\n").filter((line) => /^bind-key\s.*-T prefix\s/.test(line));
    return prefix.map((line) => {
      const m = /-T prefix\s+("[^"]+"|\S+)/.exec(line);
      return m ? m[1]! : "";
    }).filter((x) => x !== "");
  };
  const kc34 = checkOmegaGKeyCompat(tokens("3.4"));
  const kc37 = checkOmegaGKeyCompat(tokens("3.7"));
  check(
    "omegag-key-compat",
    kc34.accepted.length === 83 && kc34.rejected.sort().join(",") === "DC,PPage" &&
      kc37.accepted.length === 86 && kc37.rejected.sort().join(",") === "DC,PPage",
    `3.4 ${kc34.accepted.length} ok / ${kc34.rejected.join(",")} rejected; 3.7 ${kc37.accepted.length} ok / ${kc37.rejected.join(",")} rejected`,
  );
}

async function imageChecks(): Promise<void> {
  const png = "/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png";
  if (existsSync(png)) {
    const result = await verifyGeneratedImage({
      pngPath: png,
      expected: {
        color: [255, 0, 0],
        tolerance: 32,
        model: "gpt-image-2.6-flare",
        prompt: RED_SQUARE_PROMPT,
      },
    });
    const center = result.metrics.center?.slice(0, 3).join(",") ?? "?";
    const promptChecked = result.checks.some((entry) => entry.name === "sidecar.request.prompt" && entry.ok);
    check(
      `image-red-square`,
      result.ok && result.metrics.sha256 === RED_SQUARE_SHA256 && promptChecked,
      `ok=${result.ok} sha=${result.metrics.sha256?.slice(0, 12) ?? "?"} center=${center} maxDelta=${result.metrics.maxChannelDelta} coverage=${result.metrics.inToleranceFraction} prompt=${promptChecked}`,
    );
  } else {
    check("image-red-square", true, "skipped: surviving artifact not present");
  }
  const apple = "/home/vgpnk/Projects/rosebutton-agent/eval/fixtures/apple.png";
  if (existsSync(apple)) {
    const pixel = samplePngPixel(apple, 512, 512);
    check(
      "image-apple-pixel",
      pixel.width === 1024 && pixel.height === 1024 && pixel.rgba.join(",") === "199,9,4,255",
      `dims=${pixel.width}x${pixel.height} center=${pixel.rgba.join(",")}`,
    );
    const theme = themeFromImage(apple);
    check("image-theme-from-image", theme.base.hex6 === "#c70904", `base=${theme.base.hex6} accent=${theme.roles.accent.hex6}`);
  } else {
    check("image-apple-pixel", true, "skipped: apple.png not present");
  }
}

function argValue(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx >= 0 && idx + 1 < argv.length) return argv[idx + 1];
  const prefix = `${name}=`;
  return argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

async function autoresearchChecks(argv: string[]): Promise<void> {
  const explicit = argValue(argv, "--autoresearch-summary");
  const defaultRun = "/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2";
  const summaryPath = explicit ?? join(defaultRun, "autoresearch-out", "summary.json");
  const repoDir = argValue(argv, "--autoresearch-repo") ?? argValue(argv, "--commits-from") ?? (explicit === undefined ? defaultRun : undefined);
  if (!existsSync(summaryPath)) {
    check("autoresearch-evidence", true, "skipped: no summary (pass --autoresearch-summary <path> [--autoresearch-repo <dir>])");
    return;
  }
  const summary = parseAutoresearchSummary(readFileSync(summaryPath, "utf8"));
  const commits = repoDir !== undefined && existsSync(join(repoDir, ".git")) ? await gitCommitsInRange(repoDir, initialCommitOf(repoDir)) : undefined;
  const direction = summary.direction === "higher" ? "higher" : "lower";
  const verdict = evaluateAutoresearchEvidence({ summary, commits, direction, requireCommits: commits !== undefined });
  const failed = verdict.checks.filter((c) => !c.ok).map((c) => `${c.name}(${c.detail})`);
  check(
    "autoresearch-evidence",
    verdict.ok,
    `ok=${verdict.ok} improved=${verdict.improved} baseline=${summary.baselineMetric} best=${summary.bestMetric}${failed.length > 0 ? ` failed=[${failed.join("; ")}]` : ""}`,
  );
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  for (const version of ["3.4", "3.7", "3.8"] as const) await fixtureChecks(version);
  await liveChecks("3.4", TMUX_34, 260);
  await liveChecks("3.7", TMUX_37, 275);
  await spatialAndOmegaGChecks();
  await imageChecks();
  await autoresearchChecks(argv);

  const failed = checks.filter((c) => !c.ok);
  const report = { schema: "bettermux-verify-all-v1", ok: failed.length === 0, total: checks.length, failed: failed.length, checks };
  try {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "verify-all.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // best-effort report file
  }
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed${failed.length > 0 ? ` — ${failed.length} FAILED` : ""}`);
  }
  return failed.length === 0 ? 0 : 1;
}

const code = await main();
process.exitCode = code;
