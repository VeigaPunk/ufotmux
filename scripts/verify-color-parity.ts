/**
 * Color-core parity verification gate for bettermux (Node 24 and Bun 1.4 compatible).
 *
 * Verifies the rosebuttonxxt color core (43 notations, 37 parseable) against the
 * bettermux theme adapter, palette contrast rules, tmux token handling, and
 * optionally isolated live tmux style tokens (--scratch <dir>).
 *
 * Usage:
 *   node scripts/verify-color-parity.ts [--json] [--scratch <dir>]
 *   bun  scripts/verify-color-parity.ts [--json] [--scratch <dir>]
 *
 * Exit codes: 0 when all checks pass, 1 otherwise (including CLI usage errors).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadSibling } from "../src/paths.ts";
import {
  contrastRatio,
  emitThemeLines,
  isValidTmuxColourToken,
  relativeLuminance,
  themeColorFromRgba8,
  themeColorFromText,
  themeFromColor,
  tmuxStyleToken,
} from "../src/theme/index.ts";

interface ColorRow {
  id: string;
  label: string;
  family: string;
  familyId: string;
  text: string;
  inGamut: boolean;
  mapped: boolean;
}

interface RegistryEntry {
  id: string;
  label: string;
  family: string;
  familyId: string;
  parse?: (text: string) => unknown;
  format?: (color: unknown) => string;
}

type ParseResult =
  | { ok: true; color: unknown; notation: string }
  | { ok: false; error: { kind: string; message: string } };

interface ColorCore {
  registry: readonly RegistryEntry[];
  parseColor(text: string): ParseResult;
  fromRgba8(r: number, g: number, b: number, a?: number): unknown;
  formatAll(color: unknown): ColorRow[];
}

interface ThemeColorShape {
  hex6: string;
  rgb: readonly number[];
  tmuxColour: string;
  tmuxRgb: string;
}

interface CheckOutcome {
  ok: boolean;
  detail: string;
}

interface CheckRecord {
  name: string;
  ok: boolean;
  detail: string;
}

interface CliOptions {
  json: boolean;
  scratch?: string;
}

const SCHEMA = "bettermux-color-parity-v1";
const FORMAT_ONLY_IDS = [
  "xterm-256",
  "android-argb",
  "luminance",
  "contrast-black",
  "contrast-white",
  "nearest-name",
];
const EXPECTED_FAMILIES: [string, number][] = [
  ["css-srgb", 9],
  ["css-wide", 12],
  ["numeric", 7],
  ["terminal", 6],
  ["platform", 5],
  ["derived", 4],
];
const EXPECTED_ROWS: { id: string; text: string }[] = [
  { id: "hex3", text: "#639" },
  { id: "hex4", text: "#639f" },
  { id: "hex6", text: "#663399" },
  { id: "hex8", text: "#663399ff" },
  { id: "rgb", text: "rgb(102 51 153)" },
  { id: "rgb-legacy", text: "rgb(102, 51, 153)" },
  { id: "named", text: "rebeccapurple" },
  { id: "hsl", text: "hsl(270 50% 40%)" },
  { id: "hwb", text: "hwb(270 20% 40%)" },
  { id: "lab", text: "lab(32.3927 38.423 -47.6911)" },
  { id: "lch", text: "lch(32.3927 61.2435 308.8571)" },
  { id: "oklab", text: "oklab(0.44027 0.08818 -0.13386)" },
  { id: "oklch", text: "oklch(0.44027 0.1603 303.37299)" },
  { id: "color-srgb", text: "color(srgb 0.4 0.2 0.6)" },
  { id: "color-srgb-linear", text: "color(srgb-linear 0.13287 0.0331 0.31855)" },
  { id: "color-display-p3", text: "color(display-p3 0.37367 0.21033 0.57911)" },
  { id: "color-a98-rgb", text: "color(a98-rgb 0.358 0.21232 0.58434)" },
  { id: "color-prophoto-rgb", text: "color(prophoto-rgb 0.31642 0.19133 0.49481)" },
  { id: "color-rec2020", text: "color(rec2020 0.30459 0.16817 0.53086)" },
  { id: "color-xyz-d50", text: "color(xyz-d50 0.11627 0.0726 0.23254)" },
  { id: "color-xyz-d65", text: "color(xyz-d65 0.12412 0.07493 0.3093)" },
  { id: "hex-0x", text: "0x663399" },
  { id: "tuple-8bit", text: "102, 51, 153" },
  { id: "tuple-float", text: "0.4000, 0.2000, 0.6000" },
  { id: "hsv", text: "hsv(270 66.67% 60%)" },
  { id: "okhsl", text: "okhsl(303.373 72.9156% 35.3279%)" },
  { id: "okhsv", text: "okhsv(303.373 80.5715% 60.8248%)" },
  { id: "cmyk", text: "cmyk(33.33% 66.67% 0% 40%)" },
  { id: "ansi-truecolor", text: "\\x1b[38;2;102;51;153m" },
  { id: "xterm-256", text: "60" },
  { id: "tmux-colour", text: "colour60" },
  { id: "tmux-rgb", text: "fg=#663399" },
  { id: "nvim-guifg", text: "guifg=#663399" },
  { id: "nvim-set-hl", text: 'vim.api.nvim_set_hl(0, "Color", { fg = "#663399" })' },
  { id: "android-argb", text: "#FF663399" },
  { id: "compose", text: "Color(0xFF663399)" },
  { id: "swiftui", text: "Color(red: 0.4, green: 0.2, blue: 0.6, opacity: 1)" },
  { id: "glsl-vec3", text: "vec3(0.4, 0.2, 0.6)" },
  { id: "glsl-vec4", text: "vec4(0.4, 0.2, 0.6, 1.0)" },
  { id: "luminance", text: "0.0749" },
  { id: "contrast-black", text: "2.49:1" },
  { id: "contrast-white", text: "8.4:1" },
  { id: "nearest-name", text: "rebeccapurple" },
];

const MINIMAL_CAPS = {
  tmux: { version: { raw: "tmux 3.4", major: 3, minor: 4, patch: 0 }, bin: null },
  facets: {
    prompt_cursor_options: { supported: false, evidence: [] },
    prompt_command_cursor_colour: { supported: false, evidence: [] },
  },
} as unknown as never;

const TMUX_BINARIES: { label: string; bin: string }[] = [
  { label: "tmux 3.4", bin: "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux" },
  { label: "tmux 3.7", bin: "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux" },
];

const LIVE_ACCEPTED: { style: string; readback: string }[] = [
  { style: "fg=colour60", readback: "fg=colour60" },
  { style: "bg=#663399", readback: "bg=#663399" },
  { style: "fg=#1e90ff", readback: "fg=#1e90ff" },
  { style: "fg=colour0", readback: "fg=colour0" },
  { style: "fg=colour255", readback: "fg=colour255" },
  { style: "bg=colour33,fg=#78bcff", readback: "bg=colour33,fg=#78bcff" },
];

const LIVE_REJECTED = ["fg=#639", "fg=#663399ff", "fg=colour256", "fg=colour-1"];
const TMUX_COMMAND_TIMEOUT_MS = 5000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function thrownBy(fn: () => unknown): { threw: boolean; error: unknown } {
  try {
    fn();
    return { threw: false, error: undefined };
  } catch (error) {
    return { threw: true, error };
  }
}

function outcome(problems: string[], successDetail: string): CheckOutcome {
  if (problems.length === 0) return { ok: true, detail: successDetail };
  const shown = problems.slice(0, 6).join("; ");
  const extra = problems.length > 6 ? `; (+${problems.length - 6} more)` : "";
  return { ok: false, detail: shown + extra };
}

function runCheck(name: string, fn: () => CheckOutcome): CheckRecord {
  try {
    const result = fn();
    return { name, ok: result.ok, detail: result.detail };
  } catch (error) {
    return { name, ok: false, detail: `exception: ${errorMessage(error)}` };
  }
}

function sameThemeColor(actual: ThemeColorShape, expected: ThemeColorShape): boolean {
  return (
    actual.hex6 === expected.hex6 &&
    actual.tmuxColour === expected.tmuxColour &&
    actual.tmuxRgb === expected.tmuxRgb &&
    Array.isArray(actual.rgb) &&
    actual.rgb.length === 3 &&
    actual.rgb[0] === expected.rgb[0] &&
    actual.rgb[1] === expected.rgb[1] &&
    actual.rgb[2] === expected.rgb[2]
  );
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) return null;
  return [
    Number.parseInt(match[1] ?? "", 16),
    Number.parseInt(match[2] ?? "", 16),
    Number.parseInt(match[3] ?? "", 16),
  ];
}

/** Core's `num()` trims trailing zeros after fixed-point formatting; mirror it. */
function trimFixedZeros(text: string): string {
  if (!text.includes(".")) return text === "-0" ? "0" : text;
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 48) end -= 1;
  if (end > 0 && text.charCodeAt(end - 1) === 46) end -= 1;
  const trimmed = text.slice(0, end);
  return trimmed === "" || trimmed === "-0" ? "0" : trimmed;
}

function checkRegistryParity(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const registry = core.registry;
  if (registry.length !== 43) problems.push(`registry.length=${registry.length}`);
  const parseable = registry.filter((entry) => typeof entry.parse === "function");
  if (parseable.length !== 37) problems.push(`parseable=${parseable.length}`);
  const formatOnly = registry
    .filter((entry) => typeof entry.parse !== "function")
    .map((entry) => entry.id);
  if (formatOnly.join(",") !== FORMAT_ONLY_IDS.join(",")) {
    problems.push(`format-only=${formatOnly.join(",")}`);
  }
  if (!Object.isFrozen(registry)) problems.push("registry not frozen");
  const unfrozen = registry
    .filter((entry) => !Object.isFrozen(entry))
    .map((entry) => entry.id);
  if (unfrozen.length > 0) problems.push(`unfrozen entries=${unfrozen.join(",")}`);

  const counts: Record<string, number> = {};
  for (const entry of registry) counts[entry.familyId] = (counts[entry.familyId] ?? 0) + 1;
  for (const [id, expected] of EXPECTED_FAMILIES) {
    if (counts[id] !== expected) problems.push(`family ${id}=${counts[id]}`);
  }
  if (Object.keys(counts).length !== EXPECTED_FAMILIES.length) {
    problems.push(`family keys=${Object.keys(counts).sort().join(",")}`);
  }

  const expectedIds = EXPECTED_ROWS.map((row) => row.id);
  const registryIds = registry.map((entry) => entry.id);
  if (registryIds.join(",") !== expectedIds.join(",")) problems.push("registry id order mismatch");

  const rows = core.formatAll(core.fromRgba8(102, 51, 153));
  if (rows.length !== 43) problems.push(`formatAll rows=${rows.length}`);
  const count = Math.min(rows.length, EXPECTED_ROWS.length, registry.length);
  for (let index = 0; index < count; index += 1) {
    const row = rows[index];
    const expected = EXPECTED_ROWS[index];
    const entry = registry[index];
    if (row === undefined || expected === undefined || entry === undefined) continue;
    if (row.id !== expected.id) problems.push(`row ${index} id=${row.id} expected=${expected.id}`);
    if (row.text !== expected.text) {
      problems.push(`row ${expected.id} text=${JSON.stringify(row.text)} expected=${JSON.stringify(expected.text)}`);
    }
    if (row.label !== entry.label || row.family !== entry.family || row.familyId !== entry.familyId) {
      problems.push(`row ${expected.id} metadata mismatch`);
    }
    if (row.inGamut !== true || row.mapped !== false) {
      problems.push(`row ${expected.id} inGamut=${row.inGamut} mapped=${row.mapped}`);
    }
  }
  return outcome(
    problems,
    "43 registry entries (37 parseable, 6 format-only in order); frozen registry+entries; families 9/12/7/6/5/4; 43 formatAll rows match registry order",
  );
}

function checkFormattingParity(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const rows = new Map(
    core.formatAll(core.fromRgba8(102, 51, 153)).map((row) => [row.id, row.text]),
  );
  const expectedRows: [string, string][] = [
    ["hex6", "#663399"],
    ["tmux-colour", "colour60"],
    ["tmux-rgb", "fg=#663399"],
    ["xterm-256", "60"],
    ["android-argb", "#FF663399"],
    ["luminance", "0.0749"],
    ["contrast-black", "2.49:1"],
    ["contrast-white", "8.4:1"],
    ["nearest-name", "rebeccapurple"],
  ];
  for (const [id, expected] of expectedRows) {
    const actual = rows.get(id);
    if (actual !== expected) problems.push(`${id}=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
  }

  const opaque: ThemeColorShape = {
    hex6: "#663399",
    rgb: [102, 51, 153],
    tmuxColour: "colour60",
    tmuxRgb: "fg=#663399",
  };
  const fromRgba = themeColorFromRgba8(102, 51, 153);
  if (!sameThemeColor(fromRgba, opaque)) problems.push("themeColorFromRgba8(102,51,153) mismatch");
  const fromText = themeColorFromText("#663399");
  if (!sameThemeColor(fromText, opaque)) problems.push("themeColorFromText(#663399) mismatch");

  for (const id of FORMAT_ONLY_IDS) {
    const entry = core.registry.find((item) => item.id === id);
    if (entry === undefined) problems.push(`missing format-only entry ${id}`);
    else if ("parse" in entry || typeof entry.parse === "function") {
      problems.push(`format-only ${id} has parse`);
    }
  }
  return outcome(
    problems,
    "#663399: hex6=#663399 tmux-colour=colour60 tmux-rgb=fg=#663399 xterm-256=60 android-argb=#FF663399 luminance=0.0749 contrast-black=2.49:1 contrast-white=8.4:1 nearest-name=rebeccapurple; 6 format-only rows have no parse",
  );
}

function checkAdapterAllParseable(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const rows = new Map(
    core.formatAll(core.fromRgba8(102, 51, 153)).map((row) => [row.id, row.text]),
  );
  const parseable = core.registry.filter((entry) => typeof entry.parse === "function");
  if (parseable.length !== 37) problems.push(`parseable=${parseable.length}`);
  for (const entry of parseable) {
    const text = rows.get(entry.id);
    if (text === undefined || text === "") {
      problems.push(`${entry.id}: missing row text`);
      continue;
    }
    const parsed = core.parseColor(text);
    if (!parsed.ok) {
      problems.push(`${entry.id}: core parse failed kind=${parsed.error.kind}`);
      continue;
    }
    if (parsed.notation !== entry.id) problems.push(`${entry.id}: notation=${parsed.notation}`);

    let color: ThemeColorShape | undefined;
    try {
      color = themeColorFromText(text);
    } catch (error) {
      problems.push(`${entry.id}: adapter threw ${errorMessage(error)}`);
      continue;
    }
    if (!/^#[0-9a-f]{6}$/.test(color.hex6)) problems.push(`${entry.id}: invalid hex6=${color.hex6}`);
    if (!Array.isArray(color.rgb) || color.rgb.length !== 3) {
      problems.push(`${entry.id}: invalid rgb shape`);
    } else {
      const channels = [color.rgb[0], color.rgb[1], color.rgb[2]];
      if (!channels.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
        problems.push(`${entry.id}: rgb out of range=${channels.join(",")}`);
      }
      const hexFromRgb = `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
      if (hexFromRgb !== color.hex6) problems.push(`${entry.id}: rgb/hex mismatch ${hexFromRgb} != ${color.hex6}`);
    }
    const tmuxMatch = /^colour(\d+)$/.exec(color.tmuxColour);
    if (tmuxMatch === null) {
      problems.push(`${entry.id}: tmuxColour=${color.tmuxColour}`);
    } else {
      const index = Number(tmuxMatch[1]);
      if (!Number.isInteger(index) || index < 16 || index > 255) {
        problems.push(`${entry.id}: tmuxColour index=${index}`);
      }
    }
    if (color.tmuxRgb !== `fg=${color.hex6}`) {
      problems.push(`${entry.id}: tmuxRgb=${color.tmuxRgb} hex6=${color.hex6}`);
    }
  }

  const wideText = "oklch(70% 0.3 150)";
  const wide = themeColorFromText(wideText);
  if (wide.hex6 !== "#00c248") problems.push(`oklch hex6=${wide.hex6}`);
  if (wide.tmuxColour !== "colour35") problems.push(`oklch tmuxColour=${wide.tmuxColour}`);
  if (wide.tmuxRgb !== "fg=#00c248") problems.push(`oklch tmuxRgb=${wide.tmuxRgb}`);
  if (!sameThemeColor(wide, { hex6: "#00c248", rgb: [0, 194, 72], tmuxColour: "colour35", tmuxRgb: "fg=#00c248" })) {
    problems.push(`oklch projection mismatch rgb=${wide.rgb.join(",")}`);
  }
  const wideParsed = core.parseColor(wideText);
  if (!wideParsed.ok) {
    problems.push(`oklch core parse failed kind=${wideParsed.error.kind}`);
  } else {
    const wideRows = new Map(
      core.formatAll(wideParsed.color).map((row) => [row.id, row]),
    );
    for (const id of ["hex6", "tmux-colour", "tmux-rgb"]) {
      const row = wideRows.get(id);
      if (row === undefined) {
        problems.push(`oklch missing row ${id}`);
        continue;
      }
      if (row.inGamut !== false || row.mapped !== true) {
        problems.push(`oklch ${id} inGamut=${row.inGamut} mapped=${row.mapped}`);
      }
    }
  }
  return outcome(
    problems,
    "37 parseable rows: core notation ids exact; adapter valid hex6/rgb/colour16..255/tmuxRgb; oklch wide-gamut -> #00c248 colour35 (inGamut=false, mapped=true)",
  );
}

function checkEdgeCases(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const nonStrings: [unknown, string][] = [
    [null, "null"],
    [undefined, "undefined"],
    [42, "number"],
    [{}, "object"],
    [["#1e90ff"], "object"],
  ];
  for (const [input, kind] of nonStrings) {
    const attempt = thrownBy(() => themeColorFromText(input as string));
    if (!attempt.threw) {
      problems.push(`themeColorFromText(${kind}) did not throw`);
      continue;
    }
    if (!(attempt.error instanceof TypeError)) {
      problems.push(`themeColorFromText(${kind}) not TypeError`);
      continue;
    }
    const message = errorMessage(attempt.error);
    if (!message.startsWith("themeColorFromText:")) {
      problems.push(`themeColorFromText(${kind}) missing wrapper prefix`);
    }
    if (!message.includes(`expected a string color, got ${kind}`)) {
      problems.push(`themeColorFromText(${kind}) message=${JSON.stringify(message)}`);
    }
  }

  const tooLong: [string, string][] = [
    [" ".repeat(1025), "1025 spaces"],
    [" ".repeat(1024) + "#1e90ff", "1024 spaces + hex"],
    ["#" + "f".repeat(1024), "# + 1024 f"],
  ];
  for (const [text, label] of tooLong) {
    const attempt = thrownBy(() => themeColorFromText(text));
    if (!attempt.threw) {
      problems.push(`${label} did not throw`);
      continue;
    }
    const message = errorMessage(attempt.error);
    if (!message.includes("themeColorFromText:") || !message.includes("limit is 1024")) {
      problems.push(`${label} message=${JSON.stringify(message)}`);
    }
  }

  const exact = " ".repeat(1017) + "#1e90ff";
  if (exact.length !== 1024) problems.push(`exact fixture length=${exact.length}`);
  try {
    const color = themeColorFromText(exact);
    if (color.hex6 !== "#1e90ff") problems.push(`exact 1024 hex6=${color.hex6}`);
  } catch (error) {
    problems.push(`exact 1024 threw ${errorMessage(error)}`);
  }

  const emptyCases: [string, string][] = [
    ["", "empty"],
    ["   \t\n", "whitespace"],
  ];
  for (const [text, label] of emptyCases) {
    const attempt = thrownBy(() => themeColorFromText(text));
    if (!attempt.threw) {
      problems.push(`${label} did not throw`);
      continue;
    }
    const message = errorMessage(attempt.error);
    if (
      !message.startsWith("themeColorFromText:") ||
      !message.includes("empty") ||
      !message.includes("Enter a color.")
    ) {
      problems.push(`${label} message=${JSON.stringify(message)}`);
    }
  }

  const invalid = thrownBy(() => themeColorFromText("#zzzzzz"));
  if (!invalid.threw) {
    problems.push("invalid did not throw");
  } else {
    const message = errorMessage(invalid.error);
    if (
      !message.startsWith("themeColorFromText: invalid:") ||
      !message.includes("malformed")
    ) {
      problems.push(`invalid message=${JSON.stringify(message)}`);
    }
  }
  const unrecognized = thrownBy(() => themeColorFromText("not-a-color"));
  if (!unrecognized.threw) {
    problems.push("unrecognized did not throw");
  } else {
    const message = errorMessage(unrecognized.error);
    if (
      !message.startsWith("themeColorFromText: unrecognized:") ||
      !message.includes('No registered notation matches "not-a-color"')
    ) {
      problems.push(`unrecognized message=${JSON.stringify(message)}`);
    }
  }

  for (const [input, kind] of nonStrings) {
    const attempt = thrownBy(() => core.parseColor(input as string));
    if (!attempt.threw) problems.push(`core.parseColor(${kind}) did not throw`);
    else if (!(attempt.error instanceof TypeError)) problems.push(`core.parseColor(${kind}) not TypeError`);
  }
  for (const [text, label] of tooLong) {
    const parsed = core.parseColor(text);
    if (parsed.ok) {
      problems.push(`core ${label} accepted`);
    } else if (
      parsed.error.kind !== "unrecognized" ||
      !parsed.error.message.includes("longer than 1024")
    ) {
      problems.push(`core ${label} kind=${parsed.error.kind}`);
    }
  }
  const coreExact = core.parseColor(exact);
  if (!coreExact.ok || coreExact.notation !== "hex6") {
    problems.push(`core exact 1024 ${coreExact.ok ? coreExact.notation : coreExact.error.kind}`);
  }
  const core1024Spaces = core.parseColor(" ".repeat(1024));
  if (core1024Spaces.ok || core1024Spaces.error.kind !== "empty") {
    problems.push(`core 1024 spaces kind=${core1024Spaces.ok ? "ok" : core1024Spaces.error.kind}`);
  }
  const coreValid = core.parseColor("#663399");
  if (!coreValid.ok || coreValid.notation !== "hex6") {
    problems.push(`core valid ${coreValid.ok ? coreValid.notation : coreValid.error.kind}`);
  }
  const coreInvalid = core.parseColor("#zzzzzz");
  if (coreInvalid.ok || coreInvalid.error.kind !== "invalid") {
    problems.push(`core invalid kind=${coreInvalid.ok ? "ok" : coreInvalid.error.kind}`);
  }
  const coreUnrecognized = core.parseColor("not-a-color");
  if (coreUnrecognized.ok || coreUnrecognized.error.kind !== "unrecognized") {
    problems.push(`core unrecognized kind=${coreUnrecognized.ok ? "ok" : coreUnrecognized.error.kind}`);
  }
  const coreEmpty = core.parseColor("");
  if (coreEmpty.ok || coreEmpty.error.kind !== "empty") {
    problems.push(`core empty kind=${coreEmpty.ok ? "ok" : coreEmpty.error.kind}`);
  }
  return outcome(
    problems,
    "non-string TypeError with wrapper prefix (5 cases; core TypeError too); >1024 raw chars rejected pre-trim (3 cases); exact 1024 accepted; wrapper+core empty/invalid/unrecognized/valid classifications match",
  );
}

function checkAlphaContract(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const expected: ThemeColorShape = {
    hex6: "#663399",
    rgb: [102, 51, 153],
    tmuxColour: "colour60",
    tmuxRgb: "fg=#663399",
  };
  const texts = ["#66339980", "#66339900", "rgb(102 51 153 / 0.5)", "rgb(102 51 153 / none)"];
  for (const text of texts) {
    try {
      const color = themeColorFromText(text);
      if (!sameThemeColor(color, expected)) {
        problems.push(`${text}=${color.hex6}/${color.tmuxColour}/${color.tmuxRgb}`);
      }
    } catch (error) {
      problems.push(`${text} threw ${errorMessage(error)}`);
    }
  }
  const transparentExpected: ThemeColorShape = {
    hex6: "#000000",
    rgb: [0, 0, 0],
    tmuxColour: "colour16",
    tmuxRgb: "fg=#000000",
  };
  try {
    const transparent = themeColorFromText("transparent");
    if (!sameThemeColor(transparent, transparentExpected)) {
      problems.push(`transparent=${transparent.hex6}/${transparent.tmuxColour}/${transparent.tmuxRgb}`);
    }
  } catch (error) {
    problems.push(`transparent threw ${errorMessage(error)}`);
  }
  for (const alpha of [0, 128, 254, 255]) {
    const color = themeColorFromRgba8(102, 51, 153, alpha);
    if (!sameThemeColor(color, expected)) {
      problems.push(`rgba8 a=${alpha}=${color.hex6}/${color.tmuxColour}/${color.tmuxRgb}`);
    }
  }
  const rows = new Map(
    core.formatAll(core.fromRgba8(102, 51, 153, 128)).map((row) => [row.id, row.text]),
  );
  if (rows.get("luminance") !== "") {
    problems.push(`core luminance=${JSON.stringify(rows.get("luminance"))}`);
  }
  if (rows.get("contrast-black") !== "1.39:1") {
    problems.push(`core contrast-black=${JSON.stringify(rows.get("contrast-black"))}`);
  }
  if (rows.get("contrast-white") !== "2.53:1") {
    problems.push(`core contrast-white=${JSON.stringify(rows.get("contrast-white"))}`);
  }
  return outcome(
    problems,
    '4 listed alpha text + transparent + 4 RGBA8 inputs project to opaque RGB; #663399 -> colour60/fg=#663399, transparent -> #000000; core #66339980 luminance="" contrast-black=1.39:1 contrast-white=2.53:1',
  );
}

function checkTmuxTokens(): CheckOutcome {
  const problems: string[] = [];
  const color = themeColorFromText("#663399");
  const tokens: [string, string][] = [
    [tmuxStyleToken(color, "fg", true), "fg=#663399"],
    [tmuxStyleToken(color, "bg", true), "bg=#663399"],
    [tmuxStyleToken(color, "fg", false), "fg=colour60"],
    [tmuxStyleToken(color, "bg", false), "bg=colour60"],
    [tmuxStyleToken(color), "fg=#663399"],
    [tmuxStyleToken(color, "bg"), "bg=#663399"],
  ];
  for (const [actual, expected] of tokens) {
    if (actual !== expected) problems.push(`token ${actual} expected=${expected}`);
  }
  const accepted = [
    "#663399",
    "#1E90FF",
    "colour0",
    "colour60",
    "colour255",
    "color60",
    "COLOUR60",
    "colour007",
  ];
  for (const token of accepted) {
    if (!isValidTmuxColourToken(token)) problems.push(`rejected valid ${token}`);
  }
  const rejectedStrings = [
    "#639",
    "#663399ff",
    "none",
    "",
    "colour256",
    "color256",
    "colour-1",
    "colour1000",
    "33",
    "fg=#663399",
    "bg=#663399",
    "default",
    "red",
    "colour",
  ];
  for (const token of rejectedStrings) {
    if (isValidTmuxColourToken(token)) problems.push(`accepted invalid ${JSON.stringify(token)}`);
  }
  const nonStrings: unknown[] = [null, undefined, 42, {}, []];
  for (const token of nonStrings) {
    if (isValidTmuxColourToken(token as string)) problems.push(`accepted non-string ${String(token)}`);
  }
  return outcome(
    problems,
    "tmuxStyleToken fg/bg truecolor+256 on #663399; 8 tokens accepted, 19 tokens rejected",
  );
}

function checkContrastParityAndRules(core: ColorCore): CheckOutcome {
  const problems: string[] = [];
  const steps: number[] = [];
  for (let index = 0; index < 16; index += 1) steps.push(index * 17);

  let lumFailures = 0;
  let contrastFailures = 0;
  let ruleFailures = 0;
  const lumSamples: string[] = [];
  const contrastSamples: string[] = [];
  const ruleSamples: string[] = [];

  for (const r of steps) {
    for (const g of steps) {
      for (const b of steps) {
        const rgb: [number, number, number] = [r, g, b];
        const rows = new Map(
          core.formatAll(core.fromRgba8(r, g, b)).map((row) => [row.id, row.text]),
        );
        const lumFixed = relativeLuminance(rgb).toFixed(4);
        const coreLum = rows.get("luminance") ?? "";
        if (trimFixedZeros(lumFixed) !== coreLum || Number(lumFixed) !== Number(coreLum)) {
          lumFailures += 1;
          if (lumSamples.length < 3) {
            lumSamples.push(`${r},${g},${b}:${lumFixed}!=${coreLum}`);
          }
        }

        const blackFixed = (
          Math.floor(contrastRatio(rgb, [0, 0, 0]) * 100 + 1e-9) / 100
        ).toFixed(2);
        const whiteFixed = (
          Math.floor(contrastRatio(rgb, [255, 255, 255]) * 100 + 1e-9) / 100
        ).toFixed(2);
        const coreBlack = rows.get("contrast-black") ?? "";
        const coreWhite = rows.get("contrast-white") ?? "";
        if (
          !coreBlack.endsWith(":1") ||
          !coreWhite.endsWith(":1") ||
          Number(blackFixed) !== Number.parseFloat(coreBlack) ||
          Number(whiteFixed) !== Number.parseFloat(coreWhite)
        ) {
          contrastFailures += 1;
          if (contrastSamples.length < 3) {
            contrastSamples.push(
              `${r},${g},${b}:${blackFixed}/${whiteFixed}!=${coreBlack}/${coreWhite}`,
            );
          }
        }

        const hex = `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b
          .toString(16)
          .padStart(2, "0")}`;
        const model = themeFromColor(hex);
        const fgContrast = contrastRatio(model.roles.fg.rgb, model.roles.bg.rgb);
        const alertContrast = contrastRatio(model.roles.alert.rgb, model.roles.bg.rgb);
        const emitted = emitThemeLines(model, MINIMAL_CAPS);
        const messageLine = emitted.lines.find((line) => line.startsWith("set -g message-style "));
        let messageParsed = false;
        let messageContrast = 0;
        if (messageLine !== undefined) {
          const match = /^set -g message-style "bg=(#[0-9a-f]{6}),fg=(#[0-9a-f]{6})"$/.exec(
            messageLine,
          );
          if (match !== null) {
            const bgRgb = hexToRgb(match[1] ?? "");
            const fgRgb = hexToRgb(match[2] ?? "");
            if (bgRgb !== null && fgRgb !== null) {
              messageContrast = contrastRatio(bgRgb, fgRgb);
              messageParsed = true;
            }
          }
        }
        if (
          fgContrast < 4.5 ||
          alertContrast < 4.5 ||
          !messageParsed ||
          messageContrast < 4.5
        ) {
          ruleFailures += 1;
          if (ruleSamples.length < 3) {
            ruleSamples.push(
              `${hex}:fg=${fgContrast.toFixed(4)},alert=${alertContrast.toFixed(4)},msg=${
                messageParsed ? messageContrast.toFixed(4) : "unparsed"
              }`,
            );
          }
        }
      }
    }
  }

  if (lumFailures > 0) {
    problems.push(`grid luminance failures=${lumFailures} (${lumSamples.join("; ")})`);
  }
  if (contrastFailures > 0) {
    problems.push(`grid contrast failures=${contrastFailures} (${contrastSamples.join("; ")})`);
  }
  if (ruleFailures > 0) {
    problems.push(`grid theme-rule failures=${ruleFailures} (${ruleSamples.join("; ")})`);
  }

  const contrastCases: [string, string, string][] = [
    ["#1e90ff", "7.12:1", "4.43:1"],
    ["#663399", "7.16:1", "1.00:1"],
    ["#000000", "7.37:1", "1.00:1"],
  ];
  for (const [input, fgLabel, accentLabel] of contrastCases) {
    const model = themeFromColor(input);
    if (model.contrast.fgOnBg !== fgLabel) {
      problems.push(`${input} fgOnBg=${model.contrast.fgOnBg} expected=${fgLabel}`);
    }
    if (model.contrast.accentOnBg !== accentLabel) {
      problems.push(`${input} accentOnBg=${model.contrast.accentOnBg} expected=${accentLabel}`);
    }
  }
  const cyan = themeFromColor("#009bd7");
  const cyanRaw = contrastRatio(cyan.roles.accent.rgb, cyan.roles.bg.rgb);
  if (cyan.contrast.accentOnBg !== "4.49:1") {
    problems.push(`#009bd7 accentOnBg=${cyan.contrast.accentOnBg}`);
  }
  if (cyanRaw.toFixed(2) !== "4.50") {
    problems.push(`#009bd7 raw.toFixed(2)=${cyanRaw.toFixed(2)} expected=4.50`);
  }
  if (Math.abs(cyanRaw - 4.49769474037853) > 1e-12) {
    problems.push(`#009bd7 raw=${cyanRaw}`);
  }
  return outcome(
    problems,
    "4096 grid colors: luminance parity (trailing zeros normalized), contrast parity (truncated 2dp); labels 7.12/4.43, 7.16/1.00, 7.37/1.00, #009bd7 4.49; fg/alert/message-style >=4.5",
  );
}

function extractActiveBorderHex(line: string): string | null {
  const match = /^set -g pane-active-border-style "fg=(#[0-9a-f]{6}),bold"$/.exec(line);
  return match === null ? null : match[1] ?? null;
}

function checkActiveBorderContrast(): CheckOutcome {
  const problems: string[] = [];
  const bright = themeFromColor("#1e90ff");
  const brightLine = emitThemeLines(bright, MINIMAL_CAPS).lines.find((line) =>
    line.startsWith("set -g pane-active-border-style "),
  );
  const brightExpected = 'set -g pane-active-border-style "fg=#1e90ff,bold"';
  if (brightLine !== brightExpected) {
    problems.push(`#1e90ff active-border=${JSON.stringify(brightLine)} expected=${JSON.stringify(brightExpected)}`);
  }
  const brightHex = brightLine === undefined ? null : extractActiveBorderHex(brightLine);
  if (brightHex !== bright.roles.accent.hex6) {
    problems.push(`#1e90ff emitted=${brightHex} accent=${bright.roles.accent.hex6}`);
  }
  const brightRgb = brightHex === null ? null : hexToRgb(brightHex);
  if (brightRgb === null || contrastRatio(brightRgb, bright.roles.bg.rgb) < 3) {
    problems.push("#1e90ff active-border contrast<3");
  }

  for (const input of ["#000000", "#663399"]) {
    const model = themeFromColor(input);
    const line = emitThemeLines(model, MINIMAL_CAPS).lines.find((entry) =>
      entry.startsWith("set -g pane-active-border-style "),
    );
    const expected = `set -g pane-active-border-style "fg=${model.roles.fg.hex6},bold"`;
    if (line !== expected) {
      problems.push(`${input} active-border=${JSON.stringify(line)} expected=${JSON.stringify(expected)}`);
    }
    const emitted = line === undefined ? null : extractActiveBorderHex(line);
    if (emitted !== model.roles.fg.hex6) {
      problems.push(`${input} emitted=${emitted} fg=${model.roles.fg.hex6}`);
    }
    if (emitted === model.roles.accent.hex6 || emitted === model.base.hex6) {
      problems.push(`${input} emitted base/accent ${emitted}`);
    }
    const rgb = emitted === null ? null : hexToRgb(emitted);
    if (rgb === null || contrastRatio(rgb, model.roles.bg.rgb) < 3) {
      problems.push(`${input} active-border contrast<3`);
    }
  }
  return outcome(
    problems,
    "#1e90ff active border uses accent fg=#1e90ff; #000000 and #663399 fall back to fg (not base/accent); all >=3:1",
  );
}

function runTmuxCommand(
  bin: string,
  args: string[],
  tmpDir: string,
  socketName: string,
) {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  env.TMUX_TMPDIR = tmpDir;
  return spawnSync(bin, ["-L", socketName, "-f", "/dev/null", ...args], {
    encoding: "utf8",
    env,
    timeout: TMUX_COMMAND_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
}

function checkLiveTmux(scratchDir: string): CheckOutcome {
  mkdirSync(scratchDir, { recursive: true });
  const problems: string[] = [];
  const summaries: string[] = [];
  for (const { label, bin } of TMUX_BINARIES) {
    if (!existsSync(bin)) {
      problems.push(`${label}: binary missing`);
      continue;
    }
    const tmpDir = mkdtempSync(join(scratchDir, "tmux-live-"));
    const socketName = `parity-${process.pid}`;
    let socketPath = "";
    try {
      const uid = typeof process.getuid === "function" ? process.getuid() : 0;
      socketPath = join(tmpDir, `tmux-${uid}`, socketName);
      const start = runTmuxCommand(
        bin,
        ["new-session", "-d", "-s", "parity"],
        tmpDir,
        socketName,
      );
      if (start.status !== 0) {
        problems.push(`${label}: start failed rc=${start.status}`);
        continue;
      }
      let accepted = 0;
      for (const { style, readback } of LIVE_ACCEPTED) {
        const set = runTmuxCommand(
          bin,
          ["set-option", "-g", "status-style", style],
          tmpDir,
          socketName,
        );
        if (set.status !== 0) {
          problems.push(`${label}: accept ${style} set rc=${set.status}`);
          continue;
        }
        const show = runTmuxCommand(
          bin,
          ["show-options", "-gv", "status-style"],
          tmpDir,
          socketName,
        );
        const got = (show.stdout ?? "").trim();
        if (show.status !== 0 || got !== readback) {
          problems.push(
            `${label}: accept ${style} readback=${JSON.stringify(got)} rc=${show.status}`,
          );
          continue;
        }
        accepted += 1;
      }
      let rejected = 0;
      for (const style of LIVE_REJECTED) {
        const set = runTmuxCommand(
          bin,
          ["set-option", "-g", "status-style", style],
          tmpDir,
          socketName,
        );
        if (set.status === 0) {
          problems.push(`${label}: reject ${style} unexpectedly accepted`);
          continue;
        }
        rejected += 1;
      }
      summaries.push(
        `${label}: ${accepted}/${LIVE_ACCEPTED.length} accepted, ${rejected}/${LIVE_REJECTED.length} rejected`,
      );
    } finally {
      try {
        runTmuxCommand(bin, ["kill-server"], tmpDir, socketName);
      } catch {
        // best effort; socket cleanup continues below
      }
      if (socketPath !== "") {
        try {
          unlinkSync(socketPath);
        } catch {
          // kill-server normally removes the socket already
        }
      }
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  }
  if (problems.length > 0) return outcome(problems, "");
  return outcome([], summaries.join("; "));
}

function parseCli(
  argv: string[],
): { ok: true; options: CliOptions } | { ok: false; error: string } {
  let json = false;
  let scratch: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === "--json") {
      if (json) return { ok: false, error: "duplicate option: --json" };
      json = true;
      continue;
    }
    if (arg === "--scratch") {
      if (scratch !== undefined) return { ok: false, error: "duplicate option: --scratch" };
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { ok: false, error: "missing value for --scratch" };
      }
      scratch = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `unknown option: ${arg}` };
    return { ok: false, error: `unexpected argument: ${arg}` };
  }
  return { ok: true, options: { json, scratch } };
}

async function main(): Promise<void> {
  const parsed = parseCli(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(
      `verify-color-parity: ${parsed.error}\nUsage: node scripts/verify-color-parity.ts [--json] [--scratch <dir>]\n`,
    );
    process.exitCode = 1;
    return;
  }
  const core = await loadSibling<ColorCore>("rosebuttonxxt", "src/color/index.js");
  const scratchDir = parsed.options.scratch === undefined ? undefined : resolve(parsed.options.scratch);

  const checks: CheckRecord[] = [
    runCheck("registry-parity", () => checkRegistryParity(core)),
    runCheck("formatting-parity-663399", () => checkFormattingParity(core)),
    runCheck("adapter-37-parseable", () => checkAdapterAllParseable(core)),
    runCheck("edge-cases", () => checkEdgeCases(core)),
    runCheck("alpha-contract", () => checkAlphaContract(core)),
    runCheck("tmux-tokens", () => checkTmuxTokens()),
    runCheck("contrast-parity-rules", () => checkContrastParityAndRules(core)),
    runCheck("active-border-contrast", () => checkActiveBorderContrast()),
    runCheck("tmux-live-tokens", () => {
      if (scratchDir === undefined) {
        return { ok: true, detail: "skipped: --scratch not provided" };
      }
      return checkLiveTmux(scratchDir);
    }),
  ];

  const total = checks.length;
  const failed = checks.filter((check) => !check.ok).length;
  const ok = failed === 0;

  if (parsed.options.json) {
    const payload = { schema: SCHEMA, ok, total, failed, checks };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    for (const check of checks) {
      process.stdout.write(
        `${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}\n`,
      );
    }
    process.stdout.write(
      `SUMMARY: ${ok ? "PASS" : "FAIL"} (${total - failed}/${total} passed, ${failed} failed)\n`,
    );
  }
  process.exitCode = ok ? 0 : 1;
}

await main();
