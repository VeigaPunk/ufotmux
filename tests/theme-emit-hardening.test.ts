import { describe, expect, test } from "bun:test";
import {
  TMUX_FACET_NAMES,
  type ThemeColor,
  type ThemeModel,
  type TmuxCapabilities,
  type TmuxFacet,
  type TmuxFacetName,
  type TmuxVersion,
} from "../src/contracts.ts";
import { emitThemeLines, themeFromColor } from "../src/theme/index.ts";
import { gateOptionLines } from "../src/tmux/options.ts";
import { tmuxVersionLabel } from "../src/tmux/version.ts";

type FixtureVersion = "3.4" | "3.7" | "3.8";
type UsedRole = "bg" | "fg" | "accent" | "muted";

function makeCaps(version: FixtureVersion, raw = `tmux ${version}`): TmuxCapabilities {
  const [major, minor] = version.split(".").map(Number) as [number, number];
  const facets = {} as Record<TmuxFacetName, TmuxFacet> & Record<string, TmuxFacet>;
  for (const name of TMUX_FACET_NAMES) facets[name] = { supported: false, evidence: [] };
  facets.prompt_cursor_options = { supported: version !== "3.4", evidence: [] };
  facets.prompt_command_cursor_colour = { supported: version === "3.8", evidence: [] };
  return {
    tmux: { version: { raw, major, minor, patch: 0 }, bin: null },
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

function withoutFacets(caps: TmuxCapabilities): TmuxCapabilities {
  const copy: Partial<TmuxCapabilities> = { ...caps };
  delete copy.facets;
  return copy as TmuxCapabilities;
}

function withoutTmux(caps: TmuxCapabilities): TmuxCapabilities {
  const copy: Partial<TmuxCapabilities> = { ...caps };
  delete copy.tmux;
  return copy as TmuxCapabilities;
}

function replaceRole(
  theme: ThemeModel,
  role: UsedRole,
  patch: Partial<ThemeColor>,
): ThemeModel {
  return {
    ...theme,
    roles: { ...theme.roles, [role]: { ...theme.roles[role], ...patch } },
  };
}

function thrownMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error) return error.message;
    return String(error);
  }
  throw new Error("expected function to throw");
}

const THEME = themeFromColor("#1e90ff");
const BASE_LINES = [
  `set -g status-style "bg=#092b4d,fg=#78bcff"`,
  `set -g pane-border-style "fg=#1563af"`,
  `set -g pane-active-border-style "fg=#1e90ff,bold"`,
  `set -g message-style "bg=#092b4d,fg=#78bcff"`,
  `set -g cursor-colour "#78bcff"`,
  `set -g cursor-style block`,
];

describe("tmuxVersionLabel", () => {
  test("returns unknown for a missing version", () => {
    expect(tmuxVersionLabel(undefined)).toBe("unknown");
  });

  test("trims raw labels and strips the tmux prefix", () => {
    expect(tmuxVersionLabel({ raw: "tmux 3.7\n", major: 3, minor: 7, patch: 0 })).toBe("3.7");
    expect(tmuxVersionLabel({ raw: "  tmux 3.8-1 \t\n", major: 3, minor: 8, patch: 0 })).toBe(
      "3.8-1",
    );
    expect(tmuxVersionLabel({ raw: "TMUX 3.4", major: 3, minor: 4, patch: 0 })).toBe("3.4");
    expect(tmuxVersionLabel({ raw: "  3.5  ", major: 3, minor: 5, patch: 0 })).toBe("3.5");
  });

  test("falls back to numeric parts when raw is blank or missing", () => {
    expect(tmuxVersionLabel({ raw: "   ", major: 3, minor: 4, patch: 0 })).toBe("3.4");
    expect(tmuxVersionLabel({ raw: "", major: 3, minor: 8, patch: 2 })).toBe("3.8.2");
    expect(tmuxVersionLabel({ raw: "\n\t", major: 3, minor: 10, patch: 7 })).toBe("3.10.7");
    expect(
      tmuxVersionLabel({ major: 3, minor: 7, patch: 0 } as unknown as TmuxVersion),
    ).toBe("3.7");
  });
});

describe("gateOptionLines capability degradation", () => {
  const opts = { cursorStyle: "block", cursorColour: "#ff8800" };
  const baseLines = ["set -g cursor-style block", 'set -g cursor-colour "#ff8800"'];

  test("treats missing caps.facets as unsupported prompt facets", () => {
    const result = gateOptionLines(withoutFacets(makeCaps("3.4")), opts);
    expect(result.lines).toEqual(baseLines);
    expect(result.skipped).toEqual([
      { name: "prompt-cursor-style", reason: "prompt_cursor_options not supported (3.4)" },
      { name: "prompt-command-cursor-style", reason: "prompt_cursor_options not supported (3.4)" },
      { name: "prompt-cursor-colour", reason: "prompt_cursor_options not supported (3.4)" },
      {
        name: "prompt-command-cursor-colour",
        reason: "prompt_command_cursor_colour not supported (3.4)",
      },
    ]);
  });

  test("reports unknown version label when caps.tmux is missing", () => {
    const result = gateOptionLines(withoutTmux(makeCaps("3.4")), opts);
    expect(result.lines).toEqual(baseLines);
    expect(result.skipped).toEqual([
      { name: "prompt-cursor-style", reason: "prompt_cursor_options not supported (unknown)" },
      {
        name: "prompt-command-cursor-style",
        reason: "prompt_cursor_options not supported (unknown)",
      },
      { name: "prompt-cursor-colour", reason: "prompt_cursor_options not supported (unknown)" },
      {
        name: "prompt-command-cursor-colour",
        reason: "prompt_command_cursor_colour not supported (unknown)",
      },
    ]);
  });

  test("tolerates facets and tmux missing together", () => {
    const result = gateOptionLines(
      withoutTmux(withoutFacets(makeCaps("3.8"))),
      opts,
    );
    expect(result.lines).toEqual(baseLines);
    expect(result.skipped.map((entry) => entry.name)).toEqual([
      "prompt-cursor-style",
      "prompt-command-cursor-style",
      "prompt-cursor-colour",
      "prompt-command-cursor-colour",
    ]);
  });

  test("normalizes labels in skip reasons and preserves supported facet output", () => {
    const caps34 = gateOptionLines(makeCaps("3.4", "tmux 3.4\n"), opts);
    expect(caps34.lines).toEqual(baseLines);
    expect(caps34.skipped.every((entry) => entry.reason.endsWith("(3.4)"))).toBe(true);

    const caps37 = gateOptionLines(makeCaps("3.7"), opts);
    expect(caps37.lines).toEqual([
      "set -g cursor-style block",
      "set -g prompt-cursor-style block",
      "set -g prompt-command-cursor-style block",
      'set -g cursor-colour "#ff8800"',
      'set -g prompt-cursor-colour "#ff8800"',
    ]);
    expect(caps37.skipped).toEqual([
      {
        name: "prompt-command-cursor-colour",
        reason: "prompt_command_cursor_colour not supported (3.7)",
      },
    ]);

    const caps38 = gateOptionLines(makeCaps("3.8"), opts);
    expect(caps38.lines).toEqual([
      "set -g cursor-style block",
      "set -g prompt-cursor-style block",
      "set -g prompt-command-cursor-style block",
      'set -g cursor-colour "#ff8800"',
      'set -g prompt-cursor-colour "#ff8800"',
      'set -g prompt-command-cursor-colour "#ff8800"',
    ]);
    expect(caps38.skipped).toEqual([]);
  });
});

describe("emitThemeLines role consistency validation", () => {
  const usedRoles: UsedRole[] = ["bg", "fg", "accent", "muted"];

  test("rejects rgb that does not match hex6 for every used role and names the role", () => {
    for (const role of usedRoles) {
      const original = THEME.roles[role];
      const mismatched: [number, number, number] = [
        original.rgb[0] === 255 ? 0 : original.rgb[0] + 1,
        original.rgb[1],
        original.rgb[2],
      ];
      const broken = replaceRole(THEME, role, { rgb: mismatched });
      const message = thrownMessage(() => emitThemeLines(broken, makeCaps("3.8")));
      expect(message).toContain(`emitThemeLines: role ${role} rgb`);
      expect(message).toContain("does not match hex6");
      expect(message).toContain(JSON.stringify(original.hex6));
    }
  });

  test("rejects malformed rgb arrays for every used role", () => {
    const malformed: unknown[] = [
      [30, 144],
      [30, 144, 255, 0],
      [30, 144, 256],
      [30, 144, -1],
      [30, 144, 1.5],
      [30, "144", 255],
    ];
    for (const role of usedRoles) {
      for (const rgb of malformed) {
        const broken = replaceRole(THEME, role, {
          rgb: rgb as unknown as [number, number, number],
        });
        const message = thrownMessage(() => emitThemeLines(broken, makeCaps("3.8")));
        expect(message).toContain(`emitThemeLines: role ${role} rgb`);
        expect(message).toContain("does not match hex6");
      }
    }
  });

  test("rejects invalid hex6 for every used role with the existing error text", () => {
    for (const role of usedRoles) {
      for (const badHex of ["themegreen", "123456", "#12345", "#1234567", "#gggggg"]) {
        const broken = replaceRole(THEME, role, { hex6: badHex });
        const message = thrownMessage(() => emitThemeLines(broken, makeCaps("3.8")));
        expect(message).toBe(
          `emitThemeLines: role ${role} has invalid hex colour ${JSON.stringify(badHex)}`,
        );
      }
    }
  });

  test("emits base lines and three skips when caps.facets is missing", () => {
    const result = emitThemeLines(THEME, withoutFacets(makeCaps("3.8")));
    expect(result.lines).toEqual(BASE_LINES);
    expect(result.skipped).toEqual([
      { name: "prompt-cursor-style", reason: "tmux 3.8 lacks prompt-cursor-*" },
      { name: "prompt-cursor-colour", reason: "tmux 3.8 lacks prompt-cursor-*" },
      {
        name: "prompt-command-cursor-colour",
        reason: "tmux 3.8 lacks prompt-command-cursor-colour",
      },
    ]);
  });

  test("emits base lines and three skips when caps.tmux is missing", () => {
    const result = emitThemeLines(THEME, withoutTmux(makeCaps("3.4")));
    expect(result.lines).toEqual(BASE_LINES);
    expect(result.skipped).toEqual([
      { name: "prompt-cursor-style", reason: "tmux unknown lacks prompt-cursor-*" },
      { name: "prompt-cursor-colour", reason: "tmux unknown lacks prompt-cursor-*" },
      {
        name: "prompt-command-cursor-colour",
        reason: "tmux unknown lacks prompt-command-cursor-colour",
      },
    ]);
  });
});

describe("emitThemeLines fixture compatibility", () => {
  test("3.4 keeps six base lines and three prompt-cursor skips", () => {
    const result = emitThemeLines(THEME, makeCaps("3.4"));
    expect(result.lines).toEqual(BASE_LINES);
    expect(result.lines).toHaveLength(6);
    expect(result.skipped).toEqual([
      { name: "prompt-cursor-style", reason: "tmux 3.4 lacks prompt-cursor-*" },
      { name: "prompt-cursor-colour", reason: "tmux 3.4 lacks prompt-cursor-*" },
      {
        name: "prompt-command-cursor-colour",
        reason: "tmux 3.4 lacks prompt-command-cursor-colour",
      },
    ]);
    expect(result.skipped).toHaveLength(3);
  });

  test("3.7 emits eight lines and one skip", () => {
    const result = emitThemeLines(THEME, makeCaps("3.7"));
    expect(result.lines).toEqual([
      ...BASE_LINES,
      "set -g prompt-cursor-style block",
      `set -g prompt-cursor-colour "#78bcff"`,
    ]);
    expect(result.lines).toHaveLength(8);
    expect(result.skipped).toEqual([
      {
        name: "prompt-command-cursor-colour",
        reason: "tmux 3.7 lacks prompt-command-cursor-colour",
      },
    ]);
    expect(result.skipped).toHaveLength(1);
  });

  test("3.8 emits nine lines and no skips", () => {
    const result = emitThemeLines(THEME, makeCaps("3.8"));
    expect(result.lines).toEqual([
      ...BASE_LINES,
      "set -g prompt-cursor-style block",
      `set -g prompt-cursor-colour "#78bcff"`,
      `set -g prompt-command-cursor-colour "#78bcff"`,
    ]);
    expect(result.lines).toHaveLength(9);
    expect(result.skipped).toEqual([]);
  });
});
