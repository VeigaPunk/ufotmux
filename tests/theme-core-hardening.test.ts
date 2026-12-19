/**
 * Theme core hardening tests: RGBA8 input validation, non-collapsed muted
 * contrast on dark bases, pinned bright-base derivation, and synthetic PNG
 * image-derived theme parity.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contrastRatio,
  encodePng,
  themeColorFromRgba8,
  themeColorFromText,
  themeFromColor,
  themeFromImage,
} from "../src/theme/index.ts";

const HARDENING_INPUTS = [
  "#1e90ff",
  "#663399",
  "#c70904",
  "#000000",
  "#ffffff",
  "#6c6c6c",
  "#767676",
  "#123456",
  "#800000",
  "#101010",
  "#202020",
];

function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected function to throw");
}

describe("themeColorFromRgba8 hardening", () => {
  test("preserves exact ThemeColor targets for valid channels", () => {
    const blue = {
      hex6: "#1e90ff",
      rgb: [30, 144, 255],
      tmuxColour: "colour33",
      tmuxRgb: "fg=#1e90ff",
    };
    expect(themeColorFromText("#1e90ff")).toEqual(blue);
    expect(themeColorFromRgba8(30, 144, 255)).toEqual(blue);
    expect(themeColorFromRgba8(199, 9, 4)).toEqual({
      hex6: "#c70904",
      rgb: [199, 9, 4],
      tmuxColour: "colour160",
      tmuxRgb: "fg=#c70904",
    });
  });

  test("rejects non-number channels with TypeError naming channel and value", () => {
    const badValues: unknown[] = ["30", null, undefined, {}, [30], true, 30n, Symbol("x")];
    for (const bad of badValues) {
      for (let slot = 0; slot < 4; slot += 1) {
        const args: unknown[] = [30, 144, 255, 255];
        args[slot] = bad;
        const error = captureError(() =>
          themeColorFromRgba8(
            args[0] as number,
            args[1] as number,
            args[2] as number,
            args[3] as number,
          ),
        );
        expect(error).toBeInstanceOf(TypeError);
        const channel = "rgba"[slot]!;
        expect(error.message).toContain("themeColorFromRgba8");
        expect(error.message).toContain(`channel ${channel}`);
        expect(error.message).toContain("must be a number");
        expect(error.message).toMatch(/got (string|undefined|null|object|boolean|bigint|symbol)/);
      }
    }
  });

  test("rejects non-integer, non-finite and out-of-range channels with RangeError", () => {
    const badValues: unknown[] = [1.5, NaN, Infinity, -Infinity, -1, 256, -0.5, 255.1];
    for (const bad of badValues) {
      for (let slot = 0; slot < 4; slot += 1) {
        const args: unknown[] = [30, 144, 255, 255];
        args[slot] = bad;
        const error = captureError(() =>
          themeColorFromRgba8(
            args[0] as number,
            args[1] as number,
            args[2] as number,
            args[3] as number,
          ),
        );
        expect(error).toBeInstanceOf(RangeError);
        const channel = "rgba"[slot]!;
        expect(error.message).toContain("themeColorFromRgba8");
        expect(error.message).toContain(`channel ${channel}`);
        expect(error.message).toContain("0..255");
        expect(error.message).toContain(String(bad));
      }
    }
  });

  test("validates alpha 0..255 but drops it from the ThemeColor output", () => {
    const blue = themeColorFromRgba8(30, 144, 255);
    const red = themeColorFromRgba8(199, 9, 4);
    for (const alpha of [0, 1, 128, 254, 255]) {
      expect(themeColorFromRgba8(30, 144, 255, alpha)).toEqual(blue);
      expect(themeColorFromRgba8(199, 9, 4, alpha)).toEqual(red);
    }
  });
});

describe("theme derivation hardening", () => {
  test("muted never collapses onto bg across light and dark bases", () => {
    for (const input of HARDENING_INPUTS) {
      const first = themeFromColor(input);
      const second = themeFromColor(input);
      expect(second).toEqual(first);
      expect(first.roles.muted.hex6).not.toBe(first.roles.bg.hex6);
      expect(contrastRatio(first.roles.muted.rgb, first.roles.bg.rgb)).toBeGreaterThanOrEqual(1.9);
      expect(contrastRatio(first.roles.fg.rgb, first.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(first.roles.alert.rgb, first.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("#1e90ff keeps the pinned bright-base muted/fg/contrast derivation", () => {
    const model = themeFromColor("#1e90ff");
    expect(model.roles.fg.hex6).toBe("#78bcff");
    expect(model.roles.muted.hex6).toBe("#1563af");
    expect(model.roles.muted.rgb).toEqual([21, 99, 175]);
    expect(model.contrast).toEqual({ fgOnBg: "7.12:1", accentOnBg: "4.43:1" });
  });

  test("themeFromImage synthetic #c70904 PNG centre base is #c70904 with muted distinct from bg", () => {
    const dir = mkdtempSync(join(tmpdir(), "bettermux-theme-core-"));
    const pngPath = join(dir, "synthetic-c70904.png");
    try {
      const rgba = Buffer.alloc(64 * 64 * 4);
      for (let offset = 0; offset < rgba.length; offset += 4) {
        rgba[offset] = 199;
        rgba[offset + 1] = 9;
        rgba[offset + 2] = 4;
        rgba[offset + 3] = 255;
      }
      writeFileSync(pngPath, encodePng({ width: 64, height: 64, rgba }));

      const centred = themeFromImage(pngPath);
      expect(centred.source).toBe(`image:${pngPath}`);
      expect(centred.base.hex6).toBe("#c70904");
      expect(centred.roles.bg.hex6).toBe("#c70904");
      expect(centred.roles.muted.hex6).not.toBe(centred.roles.bg.hex6);
      expect(contrastRatio(centred.roles.muted.rgb, centred.roles.bg.rgb)).toBeGreaterThanOrEqual(1.9);

      const explicit = themeFromImage(pngPath, { x: 32, y: 32 });
      expect(explicit.source).toBe(`${pngPath}@32,32`);
      expect(explicit.base.hex6).toBe("#c70904");
      expect(explicit.roles.muted.hex6).not.toBe(explicit.roles.bg.hex6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
