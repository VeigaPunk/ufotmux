/**
 * Color parity gates between src/theme and the vendored rosebuttonxxt colour core.
 * Pure in-memory assertions (no test-side filesystem writes or tmux invocations): registry contract, 43-notation
 * formatting/parsing parity, guards, opaque alpha projection, tmux tokens, contrast truncation,
 * and capability-gated emitter contrast.
 */
import { describe, expect, test } from "bun:test";
import { TMUX_FACET_NAMES, type ThemeColor, type TmuxCapabilities } from "../src/contracts.ts";
// @ts-expect-error -- vendored plain-JS module ships without TypeScript declarations.
import * as vendoredColorCore from "../vendor/rosebuttonxxt/src/color/index.js";
import {
  contrastRatio, emitThemeLines, isValidTmuxColourToken, themeColorFromRgba8,
  themeColorFromText, themeFromColor, tmuxStyleToken,
} from "../src/theme/index.ts";

interface CoreRow { id: string; label: string; family: string; familyId: string; text: string; inGamut: boolean; mapped: boolean }
interface CoreEntry { id: string; label: string; family: string; familyId: string; parse?: (text: string) => unknown; format: (color: unknown) => string }
type CoreParse = { ok: true; color: unknown; notation: string } | { ok: false; error: { kind: string; message: string } };
interface ColorCore { registry: readonly CoreEntry[]; parseColor(text: string): CoreParse; fromRgba8(r: number, g: number, b: number, a?: number): unknown; formatAll(color: unknown): CoreRow[] }

const colorCore = vendoredColorCore as unknown as ColorCore;
const REBECCA: ThemeColor = { hex6: "#663399", rgb: [102, 51, 153], tmuxColour: "colour60", tmuxRgb: "fg=#663399" };
const QUANTIZED_60: ThemeColor = { hex6: "#5f5f87", rgb: [95, 95, 135], tmuxColour: "colour60", tmuxRgb: "fg=#5f5f87" };
const formatOnlyIds = ["xterm-256", "android-argb", "luminance", "contrast-black", "contrast-white", "nearest-name"];
const themeInputs = ["#1e90ff", "#663399", "#c70904", "#000000", "#ffffff", "#6c6c6c", "#767676", "#123456"];

function thrownError(fn: () => unknown): Error {
  try { fn(); } catch (error) { if (error instanceof Error) return error; throw error; }
  throw new Error("expected function to throw");
}

function expectOpaqueColor(color: ThemeColor, expectedHex?: string): void {
  expect(Object.keys(color).sort()).toEqual(["hex6", "rgb", "tmuxColour", "tmuxRgb"]);
  expect(color.hex6).toMatch(/^#[0-9a-f]{6}$/);
  expect(color.rgb).toHaveLength(3);
  expect(color.rgb.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255)).toBe(true);
  expect(color.hex6).toBe(`#${color.rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`);
  const match = /^colour(\d+)$/.exec(color.tmuxColour);
  expect(match).not.toBeNull();
  expect(Number(match![1])).toBeGreaterThanOrEqual(16);
  expect(Number(match![1])).toBeLessThanOrEqual(255);
  expect(color.tmuxRgb).toBe(`fg=${color.hex6}`);
  if (expectedHex !== undefined) expect(color.hex6).toBe(expectedHex);
}

const rowsById = (rows: CoreRow[]) => new Map(rows.map((row) => [row.id, row]));

function noPromptCaps(): TmuxCapabilities {
  const facets = Object.fromEntries(TMUX_FACET_NAMES.map((name) => [name, { supported: false, evidence: [] }])) as TmuxCapabilities["facets"];
  return {
    tmux: { version: { raw: "tmux 3.4", major: 3, minor: 4, patch: 0 }, bin: null },
    facets,
    options: { session: [], window: [], server: [] },
    commands: [],
    dictionary: { version: "3.4", prefix: null, prefix2: null, bindings: [], tables: {}, bindingErrors: 0, issueCount: 0, hasMoveTable: false },
    probes: { decrqss: { replied: false, cursorStyle: null, replyHex: "" }, decrqm12: { replied: false, blink: null, replyHex: "" } },
  };
}

describe("core registry parity", () => {
  test("registry has 43 frozen entries: 37 parseable and 6 format-only", () => {
    const registry = colorCore.registry;
    expect(registry).toHaveLength(43);
    expect(Object.isFrozen(registry)).toBe(true);
    for (const entry of registry) expect(Object.isFrozen(entry)).toBe(true);
    expect(new Set(registry.map((entry) => entry.id)).size).toBe(43);
    for (const entry of registry) {
      expect([typeof entry.id, typeof entry.label, typeof entry.family, typeof entry.familyId, typeof entry.format])
        .toEqual(["string", "string", "string", "string", "function"]);
    }
    const parseable = registry.filter((entry) => typeof entry.parse === "function");
    expect(parseable).toHaveLength(37);
    expect(registry.filter((entry) => typeof entry.parse !== "function").map((entry) => entry.id)).toEqual(formatOnlyIds);
    const familyCounts: Record<string, number> = {};
    for (const entry of registry) familyCounts[entry.familyId] = (familyCounts[entry.familyId] ?? 0) + 1;
    expect(familyCounts).toEqual({ "css-srgb": 9, "css-wide": 12, numeric: 7, terminal: 6, platform: 5, derived: 4 });
  });

  test("formatAll returns 43 rows in registry order with exact format-only text", () => {
    const rows = colorCore.formatAll(colorCore.fromRgba8(102, 51, 153));
    const registry = colorCore.registry;
    expect(rows).toHaveLength(43);
    expect(rows.map((row) => row.id)).toEqual(registry.map((entry) => entry.id));
    rows.forEach((row, index) => {
      const entry = registry[index]!;
      expect([row.label, row.family, row.familyId]).toEqual([entry.label, entry.family, entry.familyId]);
      expect([typeof row.text, row.inGamut, row.mapped]).toEqual(["string", true, false]);
    });
    const byId = rowsById(rows);
    expect(Object.fromEntries(formatOnlyIds.map((id) => [id, byId.get(id)!.text]))).toEqual({
      "xterm-256": "60", "android-argb": "#FF663399", luminance: "0.0749",
      "contrast-black": "2.49:1", "contrast-white": "8.4:1", "nearest-name": "rebeccapurple",
    });
  });

  test("all 37 parseable row texts parse to opaque ThemeColor values", () => {
    const rows = rowsById(colorCore.formatAll(colorCore.fromRgba8(102, 51, 153)));
    const parseable = colorCore.registry.filter((entry) => typeof entry.parse === "function");
    expect(parseable).toHaveLength(37);
    for (const entry of parseable) {
      const text = rows.get(entry.id)!.text;
      expect(text).not.toBe("");
      const color = themeColorFromText(text);
      // tmux-colour is quantized to xterm-256 (#5f5f87); the other 36 rows round-trip to #663399.
      // hex3/#639 and hex4/#639f are exact here because each channel is a doubled nibble; alpha is projected away.
      expectOpaqueColor(color, entry.id === "tmux-colour" ? "#5f5f87" : "#663399");
      if (entry.id === "tmux-colour") expect(color.tmuxColour).toBe("colour60");
    }
    expect([rows.get("hex3")!.text, rows.get("hex4")!.text]).toEqual(["#639", "#639f"]);
    expect(themeColorFromText("#639")).toEqual(REBECCA);
    expect(themeColorFromText("#639f")).toEqual(REBECCA);
    // Parsing #RGB/#RGBA expands each nibble by ×17, yielding the nearest 12/16-bit channels.
    expect([themeColorFromText("#135").hex6, themeColorFromText("#1358").hex6]).toEqual(["#113355", "#113355"]);
  });

  test("wide-gamut oklch maps to #00c248 and marks core rows mapped/out-of-gamut", () => {
    const input = "oklch(70% 0.3 150)";
    const parsed = colorCore.parseColor(input);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected oklch input to parse");
    expect(parsed.notation).toBe("oklch");
    const rows = rowsById(colorCore.formatAll(parsed.color));
    for (const [id, text] of [["hex6", "#00c248"], ["tmux-colour", "colour35"], ["tmux-rgb", "fg=#00c248"]] as const) {
      const row = rows.get(id)!;
      expect(row.text).toBe(text);
      expect(row.inGamut).toBe(false);
      expect(row.mapped).toBe(true);
    }
    const color = themeColorFromText(input);
    expect(color).toEqual({ hex6: "#00c248", rgb: [0, 194, 72], tmuxColour: "colour35", tmuxRgb: "fg=#00c248" });
    expectOpaqueColor(color, "#00c248");
    const theme = themeFromColor(input);
    expect(theme.base).toEqual(color);
    expect(theme.roles.accent).toEqual(color);
  });
});
describe("input guards and notation matrix", () => {
  test("rejects non-string input with TypeError", () => {
    const cases: [unknown, string][] = [[null, "null"], [undefined, "undefined"], [42, "number"], [{}, "object"], [["#1e90ff"], "object"]];
    for (const [input, kind] of cases) {
      const error = thrownError(() => themeColorFromText(input as string));
      expect(error).toBeInstanceOf(TypeError); expect(error.message).toBe(`themeColorFromText: expected a string color, got ${kind}`);
    }
  });
  test("enforces the 1024-character raw length limit before trimming", () => {
    const tooLong: [string, number][] = [[" ".repeat(1025), 1025], [" ".repeat(1024) + "#1e90ff", 1031], ["#" + "f".repeat(1024), 1025]];
    for (const [text, length] of tooLong) {
      expect(text.length).toBe(length);
      expect(thrownError(() => themeColorFromText(text)).message).toBe(`themeColorFromText: color text is ${length} characters; the limit is 1024`);
    }
    const padded = " ".repeat(1017) + "#1e90ff";
    expect(padded).toHaveLength(1024);
    expect(themeColorFromText(padded)).toEqual(themeColorFromText("#1e90ff"));
    // Exactly 1024 spaces pass the length guard (which rejects only >1024) and fail later as empty.
    expect(thrownError(() => themeColorFromText(" ".repeat(1024))).message).toBe("themeColorFromText: empty: Enter a color.");
  });
  test("reports empty, invalid and unrecognized error kinds", () => {
    const cases: [string, RegExp][] = [
      ["", /^themeColorFromText: empty: Enter a color\.$/],
      ["   \t\n", /^themeColorFromText: empty: Enter a color\.$/],
      ["#zzzzzz", /^themeColorFromText: invalid: "#zzzzzz" looks like a color but its values are malformed or out of range\.$/],
      ["#12345", /^themeColorFromText: invalid: "#12345" looks like a color but its values are malformed or out of range\.$/],
      ["rgb(102 51 153", /^themeColorFromText: invalid: "rgb\(102 51 153" looks like a color but its values are malformed or out of range\.$/],
      ["not-a-color", /^themeColorFromText: unrecognized: No registered notation matches "not-a-color"\.$/],
      ["fg=#zzzzzz", /^themeColorFromText: unrecognized: No registered notation matches "fg=#zzzzzz"\.$/],
    ];
    for (const [text, pattern] of cases) expect(thrownError(() => themeColorFromText(text)).message).toMatch(pattern);
  });
  test("accepts tmux/colour aliases and rejects malformed compound tokens", () => {
    const accepted: [string, ThemeColor][] = [
      ["#663399", REBECCA], ["fg=#663399", REBECCA], ["bg=#663399", REBECCA], ["FG=#663399", REBECCA],
      ["colour60", QUANTIZED_60], ["color60", QUANTIZED_60], ["colour060", QUANTIZED_60], ["color060", QUANTIZED_60], ["COLOR60", QUANTIZED_60],
      ["colour0", { hex6: "#000000", rgb: [0, 0, 0], tmuxColour: "colour16", tmuxRgb: "fg=#000000" }],
      ["colour255", { hex6: "#eeeeee", rgb: [238, 238, 238], tmuxColour: "colour255", tmuxRgb: "fg=#eeeeee" }],
    ];
    for (const [text, expected] of accepted) {
      const color = themeColorFromText(text);
      expect(color).toEqual(expected);
      expectOpaqueColor(color);
    }
    const rejected = [
      "fg=#663399ff", "fg=#639", "fg=colour60", "fg=default", "fg=red",
      "fg=#663399,bold", "fg=#663399,bg=#000000", "60",
      "colour256", "color256", "colour-1", "colour1000", "color1000", "colour0060", "color0060",
    ];
    for (const text of rejected) {
      expect(thrownError(() => themeColorFromText(text)).message).toBe(`themeColorFromText: unrecognized: No registered notation matches "${text}".`);
    }
  });
});
describe("alpha projection parity", () => {
  test("themeColorFromText and themeColorFromRgba8 project alpha to opaque #663399", () => {
    for (const text of ["#66339980", "#66339900", "rgb(102 51 153 / 0.5)", "rgb(102 51 153 / none)", "#663399ff"]) {
      const color = themeColorFromText(text);
      expect(color).toEqual(REBECCA); expectOpaqueColor(color, "#663399");
    }
    for (const alpha of [0, 128, 254, 255]) expect(themeColorFromRgba8(102, 51, 153, alpha)).toEqual(REBECCA);
    expect(themeColorFromRgba8(102, 51, 153)).toEqual(REBECCA);
  });
  test("core derived rows for #66339980 keep alpha compositing and differ from opaque #663399", () => {
    const parsed = colorCore.parseColor("#66339980");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("expected #66339980 to parse");
    const rows = rowsById(colorCore.formatAll(parsed.color));
    expect(rows.get("hex8")!.text).toBe("#66339980");
    expect(rows.get("hex6")!.text).toBe("#663399");
    expect(rows.get("luminance")!.text).toBe("");
    expect(rows.get("contrast-black")!.text).toBe("1.39:1");
    expect(rows.get("contrast-white")!.text).toBe("2.53:1");
  });
});
describe("tmux tokens", () => {
  test("tmuxStyleToken formats fg/bg truecolor and 256-colour slots", () => {
    const blue = themeColorFromText("#1e90ff");
    expect(tmuxStyleToken(blue)).toBe("fg=#1e90ff"); expect(tmuxStyleToken(blue, "fg")).toBe("fg=#1e90ff");
    expect(tmuxStyleToken(blue, "bg")).toBe("bg=#1e90ff"); expect(tmuxStyleToken(blue, "fg", false)).toBe("fg=colour33");
    expect(tmuxStyleToken(blue, "bg", false)).toBe("bg=colour33"); expect(tmuxStyleToken(blue, "bg", true)).toBe("bg=#1e90ff");
    for (const slot of ["FG", "", "bgx", "background", "fg "]) {
      expect(thrownError(() => tmuxStyleToken(blue, slot as "fg")).message).toBe(`tmuxStyleToken: slot must be "fg" or "bg", got ${JSON.stringify(slot)}`);
    }
  });
  test("isValidTmuxColourToken accepts hex6 and colour/color 0..255 only", () => {
    const valid = ["#1e90ff", "#1E90FF", "#000000", "#ffffff", "colour0", "colour33", "colour255", "color0", "color255", "COLOUR60", "COLOR60", "color60", "colour007", "colour000", "colour099"];
    for (const token of valid) expect(isValidTmuxColourToken(token)).toBe(true);
    const invalid = [
      "#fff", "#1e90ffaa", "#12345", "#gggggg", "colour256", "color256", "colour-1", "color-1", "colour1000", "color1000", "colour", "color",
      "fg=#1e90ff", "bg=#1e90ff", "none", "default", "red", "60", "0", "255", "", " colour60", "colour60 ", "colour 60", "colour60.0", "colour+1", "colour0060", "colour00a",
    ];
    for (const token of invalid) expect(isValidTmuxColourToken(token)).toBe(false);
    const nonStrings: unknown[] = [null, undefined, 33, {}, ["colour60"], true];
    for (const token of nonStrings) expect(isValidTmuxColourToken(token as string)).toBe(false);
  });
});
describe("contrast rules and truncation", () => {
  test("matches expected theme contrast labels and truncates 4.49769 to 4.49:1", () => {
    expect(themeFromColor("#1e90ff").contrast).toEqual({ fgOnBg: "7.12:1", accentOnBg: "4.43:1" });
    expect(themeFromColor("#663399").contrast).toEqual({ fgOnBg: "7.16:1", accentOnBg: "1.00:1" });
    expect(themeFromColor("#000000").contrast).toEqual({ fgOnBg: "7.37:1", accentOnBg: "1.00:1" });
    const cyan = themeFromColor("#009bd7");
    const raw = contrastRatio(cyan.roles.accent.rgb, cyan.roles.bg.rgb);
    expect(raw).toBeGreaterThan(4.497); expect(raw).toBeLessThan(4.498);
    expect(raw.toFixed(2)).toBe("4.50"); expect(cyan.contrast.accentOnBg).toBe("4.49:1");
    expect(cyan.contrast.accentOnBg).not.toBe("4.50:1");
  });
  test("themeInputs keep fg >=4.5 and never format a ratio above the raw value", () => {
    const truncate2 = (ratio: number) => `${(Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2)}:1`;
    for (const input of themeInputs) {
      const theme = themeFromColor(input);
      const rawFg = contrastRatio(theme.roles.fg.rgb, theme.roles.bg.rgb);
      const rawAccent = contrastRatio(theme.roles.accent.rgb, theme.roles.bg.rgb);
      expect(rawFg).toBeGreaterThanOrEqual(4.5);
      expect(theme.contrast.fgOnBg).toBe(truncate2(rawFg));
      expect(theme.contrast.accentOnBg).toBe(truncate2(rawAccent));
      expect(Number.parseFloat(theme.contrast.fgOnBg)).toBeGreaterThanOrEqual(4.5);
      expect(Number.parseFloat(theme.contrast.fgOnBg)).toBeLessThanOrEqual(rawFg + 1e-9);
      expect(Number.parseFloat(theme.contrast.accentOnBg)).toBeLessThanOrEqual(rawAccent + 1e-9);
    }
  });
});
describe("emitter contrast rules", () => {
  const caps = noPromptCaps();
  function lineFor(input: string, prefix: string): string {
    const result = emitThemeLines(themeFromColor(input), caps);
    expect(result.lines.some((line) => line.includes("prompt-"))).toBe(false);
    const line = result.lines.find((entry) => entry.startsWith(prefix));
    expect(line).toBeDefined();
    return line!;
  }
  test("pane-active-border-style uses accent at >=3:1 and falls back to fg otherwise", () => {
    const bright = themeFromColor("#1e90ff");
    expect(bright.roles.accent.hex6).toBe("#1e90ff");
    expect(contrastRatio(bright.roles.accent.rgb, bright.roles.bg.rgb)).toBeGreaterThanOrEqual(3);
    expect(lineFor("#1e90ff", "set -g pane-active-border-style ")).toBe(`set -g pane-active-border-style "fg=#1e90ff,bold"`);
    for (const input of ["#000000", "#663399"]) {
      const model = themeFromColor(input);
      expect(model.roles.accent.hex6).toBe(model.base.hex6);
      expect(contrastRatio(model.roles.accent.rgb, model.roles.bg.rgb)).toBeLessThan(3);
      expect(contrastRatio(model.roles.fg.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(3);
      expect(lineFor(input, "set -g pane-active-border-style ")).toBe(`set -g pane-active-border-style "fg=${model.roles.fg.hex6},bold"`);
    }
  });
  test("message-style keeps >=4.5:1 contrast for every themeInput", () => {
    for (const input of themeInputs) {
      const model = themeFromColor(input);
      const line = lineFor(input, "set -g message-style ");
      const match = /^set -g message-style "bg=(#[0-9a-f]{6}),fg=(#[0-9a-f]{6})"$/.exec(line);
      expect(match).not.toBeNull();
      const bg = themeColorFromText(match![1]!); const fg = themeColorFromText(match![2]!);
      expect(contrastRatio(bg.rgb, fg.rgb)).toBeGreaterThanOrEqual(4.5);
      if (contrastRatio(model.roles.accent.rgb, model.roles.bg.rgb) >= 4.5) {
        expect(line).toBe(`set -g message-style "bg=${model.roles.accent.hex6},fg=${model.roles.bg.hex6}"`);
      } else {
        expect(line).toBe(`set -g message-style "bg=${model.roles.bg.hex6},fg=${model.roles.fg.hex6}"`);
      }
    }
  });
});
