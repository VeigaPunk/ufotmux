/**
 * Integration checks for the theme/emit axis: universal muted contrast floor,
 * exported version label helper and emitter skipped propagation into bootstrap
 * config rendering across the committed tmux 3.4/3.7/3.8 fixtures. Exercises
 * the same pure emitter/config path the CLI bootstrap command composes, with
 * no private sibling or subprocess dependency.
 */
import { describe, expect, test } from "bun:test";
import { extraOptionLines } from "../src/assemble.ts";
import { renderConfig } from "../src/bootstrap/index.ts";
import type { DictionarySummary } from "../src/contracts.ts";
import { contrastRatio, emitThemeLines, themeFromColor } from "../src/theme/index.ts";
import {
  deriveCapabilities,
  gateOptionLines,
  readFixtureRaw,
  tmuxVersionLabel,
} from "../src/tmux/index.ts";

type FixtureVersion = "3.4" | "3.7" | "3.8";

/** Minimal dictionary summary; the theme/option gate reads none of its bindings. */
function fixtureDictionary(version: FixtureVersion): DictionarySummary {
  return {
    version,
    prefix: "C-b",
    prefix2: null,
    bindings: [],
    tables: {},
    bindingErrors: 0,
    issueCount: 0,
    hasMoveTable: false,
  };
}

/** Mirror `commandBootstrap` in src/cli.ts: emit theme/options and render the config. */
function assembleBootstrap(version: FixtureVersion): {
  conf: string;
  skipped: { name: string; reason: string }[];
} {
  const raw = readFixtureRaw(version);
  const dictionary = fixtureDictionary(version);
  const caps = deriveCapabilities(raw, dictionary);
  const theme = themeFromColor("#1e90ff");
  const optionResult = gateOptionLines(caps, {
    cursorStyle: "block",
    cursorColour: theme.roles.accent.hex6,
  });
  const themeResult = emitThemeLines(theme, caps);
  const emitterSkipped = new Map<string, { name: string; reason: string }>();
  for (const entry of [...themeResult.skipped, ...optionResult.skipped]) {
    if (!emitterSkipped.has(entry.name)) emitterSkipped.set(entry.name, entry);
  }
  const config = renderConfig({
    capabilities: caps,
    dictionary: caps.dictionary,
    themeLines: themeResult.lines,
    optionLines: extraOptionLines(optionResult.lines, themeResult.lines),
    skipped: [...emitterSkipped.values()],
  });
  const skippedByName = new Map<string, { name: string; reason: string }>();
  for (const entry of [...themeResult.skipped, ...optionResult.skipped, ...config.skipped]) {
    if (!skippedByName.has(entry.name)) skippedByName.set(entry.name, entry);
  }
  return { conf: config.conf, skipped: [...skippedByName.values()] };
}

describe("theme integration hardening", () => {
  test("tmuxVersionLabel is re-exported from the tmux slice index", () => {
    expect(tmuxVersionLabel(undefined)).toBe("unknown");
    expect(tmuxVersionLabel({ raw: "tmux 3.7\n", major: 3, minor: 7, patch: 0 })).toBe("3.7");
    expect(tmuxVersionLabel({ raw: " \t", major: 3, minor: 8, patch: 2 })).toBe("3.8.2");
  });

  test("muted stays at least 2:1 against bg across threshold and dark bases", () => {
    const inputs = [
      "#1e90ff",
      "#663399",
      "#c70904",
      "#000000",
      "#ffffff",
      "#6c6c6c",
      "#6d6d6d",
      "#767676",
      "#d90000",
      "#123456",
      "#800000",
      "#00ff00",
      "#ff8800",
      "#101010",
      "#202020",
    ];
    for (const input of inputs) {
      const model = themeFromColor(input);
      expect(model.roles.muted.hex6).not.toBe(model.roles.bg.hex6);
      expect(contrastRatio(model.roles.muted.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(model.roles.fg.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(model.roles.alert.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
    }
    const pinned = themeFromColor("#1e90ff");
    expect(pinned.roles.muted.hex6).toBe("#1563af");
    expect(pinned.roles.fg.hex6).toBe("#78bcff");
  });

  test("bootstrap assembly surfaces emitter-skipped prompt options per tmux version", () => {
    const cases: { version: FixtureVersion; skipped: string[]; forbidden: string[] }[] = [
      {
        version: "3.4",
        skipped: [
          "prompt-cursor-style",
          "prompt-cursor-colour",
          "prompt-command-cursor-colour",
          "prompt-command-cursor-style",
        ],
        forbidden: ["prompt-cursor-", "prompt-command-cursor-"],
      },
      {
        version: "3.7",
        skipped: ["prompt-command-cursor-colour"],
        forbidden: ["prompt-command-cursor-colour"],
      },
      { version: "3.8", skipped: [], forbidden: [] },
    ];
    for (const { version, skipped, forbidden } of cases) {
      const { conf, skipped: emittedSkipped } = assembleBootstrap(version);
      expect(emittedSkipped.map((entry) => entry.name)).toEqual(skipped);
      for (const name of skipped) {
        const entry = emittedSkipped.find((candidate) => candidate.name === name);
        expect(entry?.reason.length).toBeGreaterThan(0);
      }
      for (const name of forbidden) {
        expect(conf).not.toContain(`set -g ${name}`);
      }
      expect(conf).toContain("set -g status-style");
      expect(conf).toContain("bind-key -T prefix");
    }
  });
});
