/**
 * Theme slice tests: rosebuttonxxt colour core adapter, PNG pixel helpers,
 * deterministic palette derivation and capability-gated tmux emission.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  TMUX_FACET_NAMES,
  type ThemeColor,
  type ThemeModel,
  type TmuxCapabilities,
  type TmuxFacet,
  type TmuxFacetName,
} from "../src/contracts.ts";
import { REPO_ROOT, fixturePath } from "../src/paths.ts";
import {
  contrastRatio,
  darken,
  emitThemeLines,
  encodePng,
  isValidTmuxColourToken,
  lightbarRgb,
  lighten,
  mix,
  pngPalette,
  readPngDimensions,
  relativeLuminance,
  samplePngPixel,
  themeColorFromRgba8,
  themeColorFromText,
  themeFromColor,
  themeFromImage,
  tmuxStyleToken,
} from "../src/theme/index.ts";

const TEST_SCRATCH = process.env.BETTERMUX_TEST_TMPDIR?.trim();
const tmpDir = join(
  TEST_SCRATCH && TEST_SCRATCH !== "" ? TEST_SCRATCH : join(REPO_ROOT, "out", "test-tmp"),
  `theme-${process.pid}`,
);
let solidPath = "";
let syntheticRedPath = "";
let palettePath = "";
let interlacedPath = "";
let invalidPath = "";

function solidRgba(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const buffer = Buffer.alloc(width * height * 4);
  for (let offset = 0; offset < buffer.length; offset += 4) {
    buffer[offset] = rgba[0];
    buffer[offset + 1] = rgba[1];
    buffer[offset + 2] = rgba[2];
    buffer[offset + 3] = rgba[3];
  }
  return buffer;
}

beforeAll(() => {
  mkdirSync(tmpDir, { recursive: true });

  solidPath = join(tmpDir, "solid-336699.png");
  writeFileSync(
    solidPath,
    encodePng({ width: 64, height: 64, rgba: solidRgba(64, 64, [51, 102, 153, 255]) }),
  );

  syntheticRedPath = join(tmpDir, "synthetic-c70904.png");
  writeFileSync(
    syntheticRedPath,
    encodePng({ width: 64, height: 64, rgba: solidRgba(64, 64, [199, 9, 4, 255]) }),
  );

  // 4x4 palette image: A=4, B=2, C=1, D=3, E=3 (tie with D, lower hex), T=4 transparent.
  const colors: Record<string, [number, number, number, number]> = {
    A: [17, 34, 51, 255],
    B: [68, 85, 102, 128],
    C: [119, 136, 153, 255],
    D: [200, 10, 10, 255],
    E: [10, 200, 10, 255],
    T: [0, 0, 0, 0],
  };
  const grid = [
    ["A", "A", "B", "C"],
    ["A", "A", "B", "T"],
    ["D", "D", "D", "T"],
    ["E", "E", "E", "T"],
  ];
  const paletteBuffer = Buffer.alloc(4 * 4 * 4);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const value = colors[grid[y]![x]!]!;
      paletteBuffer.set(value, (y * 4 + x) * 4);
    }
  }
  palettePath = join(tmpDir, "palette-4x4.png");
  writeFileSync(palettePath, encodePng({ width: 4, height: 4, rgba: paletteBuffer }));

  // Valid 1x1 PNG with IHDR interlace method patched to Adam7 and its CRC recomputed.
  const interlaced = Buffer.from(
    encodePng({ width: 1, height: 1, rgba: Buffer.from([1, 2, 3, 255]) }),
  );
  interlaced[28] = 1;
  interlaced.writeUInt32BE(crc32(interlaced.subarray(12, 29)) >>> 0, 29);
  interlacedPath = join(tmpDir, "interlaced.png");
  writeFileSync(interlacedPath, interlaced);

  invalidPath = join(tmpDir, "not-a-png.bin");
  writeFileSync(invalidPath, Buffer.from("not a png"));
});

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  for (const dir of [join(REPO_ROOT, "out", "test-tmp"), join(REPO_ROOT, "out")]) {
    try {
      rmdirSync(dir);
    } catch {
      // directory missing or still in use by another test — leave it
    }
  }
});

function pngErrorCode(fn: () => unknown): { code: unknown; message: string } {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error) {
      return { code: "code" in error ? error.code : undefined, message: error.message };
    }
    throw error;
  }
  throw new Error("expected function to throw");
}

function makeCaps(version: "3.4" | "3.7" | "3.8"): TmuxCapabilities {
  const [major, minor] = version.split(".").map(Number) as [number, number];
  const facets = {} as Record<TmuxFacetName, TmuxFacet> & Record<string, TmuxFacet>;
  for (const name of TMUX_FACET_NAMES) facets[name] = { supported: false, evidence: [] };
  facets.prompt_cursor_options = { supported: version !== "3.4", evidence: [] };
  facets.prompt_command_cursor_colour = { supported: version === "3.8", evidence: [] };
  return {
    tmux: { version: { raw: `tmux ${version}`, major, minor, patch: 0 }, bin: null },
    facets,
    options: { session: [], window: [], server: [] },
    commands: [],
    dictionary: {
      version,
      prefix: null,
      prefix2: null,
      bindings: [],
      tables: {},
      bindingErrors: 0,
      issueCount: 0,
      hasMoveTable: version === "3.8",
    },
    probes: {
      decrqss: { replied: version !== "3.4", cursorStyle: 0, replyHex: "" },
      decrqm12: { replied: version !== "3.4", blink: "steady", replyHex: "" },
    },
  };
}

function fixtureOptionNames(version: "3.4" | "3.7" | "3.8"): Set<string> {
  const names = new Set<string>();
  for (const file of ["options-global.txt", "options-window.txt", "options-server.txt"]) {
    const text = readFileSync(fixturePath("tmux", version, file), "utf8");
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      const match = /^([a-z0-9-]+)(?:\[\d+\])?(?:\s|$)/.exec(line);
      if (match !== null) names.add(match[1]!);
    }
  }
  return names;
}

function expectValidRole(role: ThemeColor): void {
  expect(role.hex6).toMatch(/^#[0-9a-f]{6}$/);
  expect(isValidTmuxColourToken(role.hex6)).toBe(true);
  expect(role.rgb).toHaveLength(3);
  for (const channel of role.rgb) {
    expect(Number.isInteger(channel)).toBe(true);
    expect(channel).toBeGreaterThanOrEqual(0);
    expect(channel).toBeLessThanOrEqual(255);
  }
  expect(role.hex6).toBe(
    `#${role.rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`,
  );
  expect(isValidTmuxColourToken(role.tmuxColour)).toBe(true);
  const match = /^colour(\d+)$/.exec(role.tmuxColour);
  expect(match).not.toBeNull();
  const index = Number(match![1]);
  expect(index).toBeGreaterThanOrEqual(16);
  expect(index).toBeLessThanOrEqual(255);
  expect(role.tmuxRgb).toBe(`fg=${role.hex6}`);
}

const themeInputs = ["#1e90ff", "#663399", "#c70904", "#000000", "#ffffff", "#6c6c6c", "#767676", "#123456"];

function truncatedContrast(ratio: number): string {
  return `${(Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2)}:1`;
}

describe("color adapter", () => {
  test("parses #1e90ff into the ThemeColor contract", () => {
    const color = themeColorFromText("#1e90ff");
    expect(color).toEqual({
      hex6: "#1e90ff",
      rgb: [30, 144, 255],
      tmuxColour: "colour33",
      tmuxRgb: "fg=#1e90ff",
    });
  });

  test("parses uppercase and padded text", () => {
    const color = themeColorFromText("  #1E90FF  ");
    expect(color.hex6).toBe("#1e90ff");
    expect(color.rgb).toEqual([30, 144, 255]);
    expect(color.tmuxColour).toBe("colour33");
    expect(color.tmuxRgb).toBe("fg=#1e90ff");
  });

  test("parses a tmux-colour notation", () => {
    const color = themeColorFromText("colour60");
    expect(color.hex6).toBe("#5f5f87");
    expect(color.rgb).toEqual([95, 95, 135]);
    expect(color.tmuxColour).toBe("colour60");
    expect(color.tmuxRgb).toBe("fg=#5f5f87");
  });

  test("builds ThemeColor from RGBA8", () => {
    const color = themeColorFromRgba8(199, 9, 4);
    expect(color.hex6).toBe("#c70904");
    expect(color.rgb).toEqual([199, 9, 4]);
    expect(color.tmuxColour).toBe("colour160");
    expect(color.tmuxRgb).toBe("fg=#c70904");
  });

  test("rejects invalid color text with kind and message", () => {
    expect(() => themeColorFromText("#zzzzzz")).toThrow(/themeColorFromText: invalid:.*malformed/);
    expect(() => themeColorFromText("")).toThrow(/themeColorFromText: empty: Enter a color\./);
    expect(() => themeColorFromText("not-a-color")).toThrow(
      /themeColorFromText: unrecognized: No registered notation matches "not-a-color"/,
    );
  });

  test("rejects non-string input with a controlled error", () => {
    const badInputs: unknown[] = [null, undefined, 42, {}, ["#1e90ff"]];
    for (const input of badInputs) {
      expect(() => themeColorFromText(input as string)).toThrow(TypeError);
      let message = "";
      try {
        themeColorFromText(input as string);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toMatch(/themeColorFromText: expected a string color, got (null|undefined|number|object)/);
    }
  });

  test("guards the 1024-character input limit", () => {
    expect(() => themeColorFromText("#".padEnd(1025, "f"))).toThrow(
      /color text is 1025 characters; the limit is 1024/,
    );
    expect(() => themeColorFromText(" ".repeat(1025))).toThrow(/limit is 1024/);
    expect(themeColorFromText(" ".repeat(1017) + "#1e90ff").hex6).toBe("#1e90ff");
  });

  test("tmuxStyleToken formats truecolor and 256 slots", () => {
    const color = themeColorFromText("#1e90ff");
    expect(tmuxStyleToken(color)).toBe("fg=#1e90ff");
    expect(tmuxStyleToken(color, "bg")).toBe("bg=#1e90ff");
    expect(tmuxStyleToken(color, "fg", false)).toBe("fg=colour33");
    expect(tmuxStyleToken(color, "bg", false)).toBe("bg=colour33");
  });

  test("isValidTmuxColourToken accepts hex6 and colour0..255 only", () => {
    const valid = ["#1e90ff", "#1E90FF", "#000000", "colour0", "colour33", "colour255", "color0", "color255", "COLOUR60", "colour007"];
    const invalid = ["#fff", "#1e90ffaa", "none", "", "colour256", "color256", "colour-1", "colour1000", "33", "fg=#1e90ff", "default", "red", "colour"];
    for (const token of valid) expect(isValidTmuxColourToken(token)).toBe(true);
    for (const token of invalid) expect(isValidTmuxColourToken(token)).toBe(false);
    expect(isValidTmuxColourToken(null as unknown as string)).toBe(false);
    expect(isValidTmuxColourToken(33 as unknown as string)).toBe(false);
  });
});

describe("png helpers", () => {
  test("reads dimensions and samples known pixels of a generated PNG", () => {
    expect(readPngDimensions(solidPath)).toEqual({ width: 64, height: 64 });
    expect(samplePngPixel(solidPath, 0, 0)).toEqual({
      width: 64,
      height: 64,
      rgba: [51, 102, 153, 255],
    });
    expect(samplePngPixel(solidPath, 63, 63).rgba).toEqual([51, 102, 153, 255]);
  });

  test("counts palette colors with counts, fractions and deterministic ties", () => {
    const palette = pngPalette(palettePath);
    expect(palette).toEqual([
      { rgba: [17, 34, 51, 255], count: 4, fraction: 4 / 16 },
      { rgba: [10, 200, 10, 255], count: 3, fraction: 3 / 16 },
      { rgba: [200, 10, 10, 255], count: 3, fraction: 3 / 16 },
      { rgba: [68, 85, 102, 128], count: 2, fraction: 2 / 16 },
      { rgba: [119, 136, 153, 255], count: 1, fraction: 1 / 16 },
    ]);
    expect(pngPalette(palettePath, 3)).toEqual([
      { rgba: [17, 34, 51, 255], count: 4, fraction: 4 / 16 },
      { rgba: [10, 200, 10, 255], count: 3, fraction: 3 / 16 },
      { rgba: [200, 10, 10, 255], count: 3, fraction: 3 / 16 },
    ]);
    expect(pngPalette(palettePath, 0)).toEqual([]);
    expect(pngPalette(palettePath).some((entry) => entry.rgba[3] === 0)).toBe(false);
  });

  test("wraps interlaced PNG rejection while preserving the PngError code", () => {
    expect(readPngDimensions(interlacedPath)).toEqual({ width: 1, height: 1 });
    const sampleError = pngErrorCode(() => samplePngPixel(interlacedPath, 0, 0));
    expect(sampleError.code).toBe("ERR_PNG_INTERLACE");
    expect(sampleError.message).toBe(
      `PNG ${interlacedPath}: ERR_PNG_INTERLACE: interlaced PNGs are not supported`,
    );
    const paletteError = pngErrorCode(() => pngPalette(interlacedPath));
    expect(paletteError.code).toBe("ERR_PNG_INTERLACE");
    expect(paletteError.message).toBe(
      `PNG ${interlacedPath}: ERR_PNG_INTERLACE: interlaced PNGs are not supported`,
    );
  });

  test("wraps invalid buffer rejection and coordinate errors with codes", () => {
    const invalidError = pngErrorCode(() => readPngDimensions(invalidPath));
    expect(invalidError.code).toBe("ERR_PNG_SIGNATURE");
    expect(invalidError.message).toBe(`PNG ${invalidPath}: ERR_PNG_SIGNATURE: not a PNG file`);

    const paletteError = pngErrorCode(() => pngPalette(invalidPath));
    expect(paletteError.code).toBe("ERR_PNG_SIGNATURE");

    const coordsError = pngErrorCode(() => samplePngPixel(solidPath, 64, 0));
    expect(coordsError.code).toBe("ERR_PNG_COORDS");
    expect(coordsError.message).toMatch(new RegExp(`^PNG ${solidPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: ERR_PNG_COORDS: `));
  });

  test("samples a synthetic #c70904 PNG at its centre", () => {
    const sample = samplePngPixel(syntheticRedPath, 32, 32);
    expect(sample.width).toBe(64);
    expect(sample.height).toBe(64);
    expect(sample.rgba).toEqual([199, 9, 4, 255]);
  });
});

describe("palette helpers and theme derivation", () => {
  test("mix, darken and lighten are deterministic channel operations", () => {
    expect(mix([0, 0, 0], [255, 255, 255], 0.5)).toEqual([128, 128, 128]);
    expect(mix([10, 20, 30], [110, 220, 230], 0)).toEqual([10, 20, 30]);
    expect(mix([10, 20, 30], [110, 220, 230], 1)).toEqual([110, 220, 230]);
    expect(mix([10, 20, 30], [110, 220, 230], -3)).toEqual([10, 20, 30]);
    expect(mix([10, 20, 30], [110, 220, 230], 4)).toEqual([110, 220, 230]);
    expect(darken([100, 150, 200], 0.5)).toEqual([50, 75, 100]);
    expect(lighten([0, 100, 200], 0.5)).toEqual([128, 178, 228]);
  });

  test("WCAG luminance and contrast ratio match reference values", () => {
    expect(relativeLuminance([0, 0, 0])).toBe(0);
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 10);
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 10);
    expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 10);
    expect(contrastRatio([30, 144, 255], [30, 144, 255])).toBeCloseTo(1, 10);
  });

  test("themeFromColor is deterministic and satisfies every role invariant", () => {
    for (const input of themeInputs) {
      const first = themeFromColor(input);
      const second = themeFromColor(input);
      expect(second).toEqual(first);
      expect(first.source).toBe(input);
      expect(first.base).toEqual(themeColorFromText(input));
      expect(first.roles.accent).toEqual(first.base);

      const bgLuminance = relativeLuminance(first.roles.bg.rgb);
      expect(bgLuminance).toBeLessThan(0.15);
      expect(relativeLuminance(first.roles.muted.rgb)).toBeGreaterThanOrEqual(0);

      for (const role of [
        first.roles.bg,
        first.roles.fg,
        first.roles.accent,
        first.roles.muted,
        first.roles.alert,
      ]) {
        expectValidRole(role);
      }

      const fgContrast = contrastRatio(first.roles.fg.rgb, first.roles.bg.rgb);
      expect(fgContrast).toBeGreaterThanOrEqual(4.5);
      expect(first.contrast.fgOnBg).toBe(truncatedContrast(fgContrast));
      expect(first.contrast.fgOnBg).toMatch(/^\d+\.\d{2}:1$/);
      expect(Number.parseFloat(first.contrast.fgOnBg)).toBeGreaterThanOrEqual(4.5);

      const accentContrast = contrastRatio(first.roles.accent.rgb, first.roles.bg.rgb);
      expect(first.contrast.accentOnBg).toBe(truncatedContrast(accentContrast));
      expect(first.contrast.accentOnBg).toMatch(/^\d+\.\d{2}:1$/);

      expect(contrastRatio(first.roles.alert.rgb, first.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("themeFromColor applies the documented role derivation", () => {
    const bright = themeFromColor("#1e90ff");
    expect(bright.roles.bg).toEqual(themeColorFromRgba8(...darken(bright.base.rgb, 0.7)));
    expect(bright.roles.muted).toEqual(
      themeColorFromRgba8(...mix(bright.base.rgb, bright.roles.bg.rgb, 0.45)),
    );
    expect(bright.roles.alert.hex6).toBe("#ff6b6b");
    expect(bright.contrast).toEqual({ fgOnBg: "7.12:1", accentOnBg: "4.43:1" });

    const dark = themeFromColor("#123456");
    expect(dark.roles.bg).toEqual(dark.base);
    expect(dark.roles.alert.hex6).toBe("#ff6b6b");

    const black = themeFromColor("#000000");
    expect(black.roles.bg).toEqual(black.base);
    expect(black.roles.alert.hex6).toBe("#e63946");

    const nearThreshold = themeFromColor("#6c6c6c");
    expect(nearThreshold.roles.bg).toEqual(nearThreshold.base);
    expect(nearThreshold.roles.fg.hex6).toBe("#f5f5f5");

    const unreadableAccent = themeFromColor("#c70904");
    expect(unreadableAccent.roles.alert.hex6).not.toBe("#ff6b6b");
    expect(
      contrastRatio(unreadableAccent.roles.alert.rgb, unreadableAccent.roles.bg.rgb),
    ).toBeGreaterThanOrEqual(4.5);
  });

  test("fg reaches 7:1 when possible and otherwise falls back to #f5f5f5", () => {
    for (const input of ["#1e90ff", "#663399", "#000000", "#ffffff", "#123456"]) {
      const model = themeFromColor(input);
      expect(contrastRatio(model.roles.fg.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(7);
    }
    const fallback = themeFromColor("#6c6c6c");
    expect(fallback.roles.fg.hex6).toBe("#f5f5f5");
    expect(contrastRatio(fallback.roles.fg.rgb, fallback.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
  });

  test("themeFromImage samples the centre pixel and explicit coordinates", () => {
    const centred = themeFromImage(solidPath);
    expect(centred.source).toBe(`image:${solidPath}`);
    expect(centred.base.hex6).toBe("#336699");
    expect(centred.base.rgb).toEqual([51, 102, 153]);
    const expected = themeFromColor("#336699");
    expect(centred.roles).toEqual(expected.roles);
    expect(centred.contrast).toEqual(expected.contrast);

    const explicit = themeFromImage(solidPath, { x: 0, y: 63 });
    expect(explicit.source).toBe(`${solidPath}@0,63`);
    expect(explicit.base.hex6).toBe("#336699");

    expect(() => themeFromImage(solidPath, { x: 64 })).toThrow(RangeError);
    expect(() => themeFromImage(solidPath, { y: -1 })).toThrow(/out of bounds/);
    expect(() => themeFromImage(solidPath, { x: 1.5 })).toThrow(/out of bounds/);
  });
});

describe("tmux theme emission", () => {
  const theme: ThemeModel = themeFromColor("#1e90ff");

  test("emits the common lines on 3.4 and skips every prompt-cursor option", () => {
    const result = emitThemeLines(theme, makeCaps("3.4"));
    expect(result.lines).toEqual([
      `set -g status-style "bg=#092b4d,fg=#78bcff"`,
      `set -g pane-border-style "fg=#1563af"`,
      `set -g pane-active-border-style "fg=#1e90ff,bold"`,
      `set -g message-style "bg=#092b4d,fg=#78bcff"`,
      `set -g cursor-colour "#78bcff"`,
      `set -g cursor-style block`,
    ]);
    expect(result.lines.some((line) => line.includes("prompt-"))).toBe(false);
    expect(result.skipped.map((entry) => entry.name)).toEqual([
      "prompt-cursor-style",
      "prompt-cursor-colour",
      "prompt-command-cursor-colour",
    ]);
    expect(result.skipped.map((entry) => entry.reason)).toEqual([
      "tmux 3.4 lacks prompt-cursor-*",
      "tmux 3.4 lacks prompt-cursor-*",
      "tmux 3.4 lacks prompt-command-cursor-colour",
    ]);
  });

  test("3.7 emits prompt-cursor lines but not prompt-command-cursor-colour", () => {
    const result = emitThemeLines(theme, makeCaps("3.7"));
    expect(result.lines).toContain(`set -g prompt-cursor-style block`);
    expect(result.lines).toContain(`set -g prompt-cursor-colour "#78bcff"`);
    expect(result.lines.some((line) => line.includes("prompt-command-cursor-colour"))).toBe(false);
    expect(result.skipped).toEqual([
      { name: "prompt-command-cursor-colour", reason: "tmux 3.7 lacks prompt-command-cursor-colour" },
    ]);
  });

  test("3.8 adds prompt-command-cursor-colour and skips nothing", () => {
    const result = emitThemeLines(theme, makeCaps("3.8"));
    expect(result.lines).toContain(`set -g prompt-cursor-style block`);
    expect(result.lines).toContain(`set -g prompt-cursor-colour "#78bcff"`);
    expect(result.lines).toContain(`set -g prompt-command-cursor-colour "#78bcff"`);
    expect(result.skipped).toEqual([]);
  });

  test("every emitted option name exists in the matching tmux fixture and colors stay hex6", () => {
    for (const version of ["3.4", "3.7", "3.8"] as const) {
      const result = emitThemeLines(theme, makeCaps(version));
      const known = fixtureOptionNames(version);
      for (const line of result.lines) {
        const match = /^set -g ([a-z0-9-]+) /.exec(line);
        expect(match).not.toBeNull();
        expect(known.has(match![1]!)).toBe(true);
        expect(line).not.toMatch(/theme[a-z]+/i);
        if (line.includes("#")) {
          // tmux reads an unquoted # as a comment, so every colour must be quoted.
          expect(line).toMatch(/"[^"]*#[^"]*"/);
        }
        for (const token of line.match(/#[0-9a-zA-Z]+/g) ?? []) {
          expect(token).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });

  test("gates cursor options by caps.facets, not by version alone", () => {
    const caps38 = makeCaps("3.8");
    caps38.facets.prompt_cursor_options = { supported: false, evidence: [] };
    caps38.facets.prompt_command_cursor_colour = { supported: false, evidence: [] };
    const result = emitThemeLines(theme, caps38);
    expect(result.lines.some((line) => line.includes("prompt-"))).toBe(false);
    expect(result.skipped).toHaveLength(3);

    const caps34 = makeCaps("3.4");
    caps34.facets.prompt_cursor_options = { supported: true, evidence: [] };
    caps34.facets.prompt_command_cursor_colour = { supported: true, evidence: [] };
    const enabled = emitThemeLines(theme, caps34);
    expect(enabled.lines).toContain(`set -g prompt-cursor-style block`);
    expect(enabled.lines).toContain(`set -g prompt-cursor-colour "#78bcff"`);
    expect(enabled.lines).toContain(`set -g prompt-command-cursor-colour "#78bcff"`);
    expect(enabled.skipped).toEqual([]);
  });

  test("message-style stays readable for every base", () => {
    for (const input of themeInputs) {
      const result = emitThemeLines(themeFromColor(input), makeCaps("3.8"));
      const line = result.lines.find((entry) => entry.startsWith("set -g message-style "));
      expect(line).toBeDefined();
      const match = /^set -g message-style "bg=(#[0-9a-f]{6}),fg=(#[0-9a-f]{6})"$/.exec(line!);
      expect(match).not.toBeNull();
      const background = themeColorFromText(match![1]!).rgb;
      const foreground = themeColorFromText(match![2]!).rgb;
      expect(contrastRatio(background, foreground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("rejects invalid role colours instead of emitting theme names", () => {
    const bad = themeFromColor("#1e90ff");
    const broken: ThemeModel = {
      ...bad,
      roles: {
        ...bad.roles,
        accent: { ...bad.roles.accent, hex6: "themegreen" },
      },
    };
    expect(() => emitThemeLines(broken, makeCaps("3.8"))).toThrow(/role accent has invalid hex colour/);
  });

  test("lightbarRgb returns a copy of the base RGB", () => {
    const rgb = lightbarRgb(theme);
    expect(rgb).toEqual([30, 144, 255]);
    rgb[0] = 0;
    expect(theme.base.rgb).toEqual([30, 144, 255]);
  });
});
