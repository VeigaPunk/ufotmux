import { describe, expect, test } from "bun:test";
import {
  OMEGAG_BUTTON_KEYS,
  emitOmegaGConfig,
  parseOmegaGCombo,
  tokenizeOmegaGArgv,
  validateOmegaGAction,
} from "../src/omegag/index.ts";

const DEFAULT_BUTTONS: Record<string, string> = {
  l1: "tmux:previous-window -t main",
  l1_long: "",
  r1: "tmux:next-window -t main",
  r1_long: "",
  l2: "tmux:resize-pane -t main:0 -L 2",
  l2_long: "",
  r2: "tmux:resize-pane -t main:0 -R 2",
  r2_long: "",
  square: "tmux:resize-pane -Z -t main:0",
  square_long: "",
  share: "tmux:new-window -t main",
  share_long: "",
  options: "tmux:select-layout -t main:0 tiled",
  options_long: "",
  cross: "tmux:display-message -t main:0 bettermux",
  cross_long: "",
  circle: "tmux:copy-mode -t main:0",
  circle_long: "",
  triangle: "tmux:split-window -h -t main:0",
  triangle_long: "",
  l3: "tmux:last-window -t main",
  l3_long: "",
  r3: "",
  r3_long: "",
  ps: "profile:next",
  ps_long: "",
  touchpad: "tmux:copy-mode -t main:0",
  touchpad_long: "",
  mute: "mic:toggle",
  mute_long: "",
  l2_full: "",
  l2_full_long: "",
  r2_full: "",
  r2_full_long: "",
  dpad_up: "tmux:select-pane -t main:0 -U",
  dpad_up_long: "",
  dpad_down: "tmux:select-pane -t main:0 -D",
  dpad_down_long: "",
  dpad_left: "tmux:select-pane -t main:0 -L",
  dpad_left_long: "",
  dpad_right: "tmux:select-pane -t main:0 -R",
  dpad_right_long: "",
};

function assertAllButtonsValid(toml: string): void {
  const parsed = Bun.TOML.parse(toml) as Record<string, any>;
  const buttons = parsed.buttons as Record<string, string>;
  expect(Object.keys(buttons).sort()).toEqual([...OMEGAG_BUTTON_KEYS].sort());
  for (const key of OMEGAG_BUTTON_KEYS) {
    const value = buttons[key]!;
    expect(typeof value, key).toBe("string");
    if (value !== "") {
      const result = validateOmegaGAction(value);
      expect(result.ok, `${key}=${JSON.stringify(value)}: ${result.error ?? ""}`).toBe(true);
    }
  }
}

describe("emitOmegaGConfig buttons", () => {
  test("keeps the exact default button map", () => {
    const result = emitOmegaGConfig({});
    expect(result.warnings).toEqual([]);
    const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
    expect(parsed.buttons).toEqual(DEFAULT_BUTTONS);
    assertAllButtonsValid(result.toml);
  });

  test("quotes session and window arguments in default tmux actions", () => {
    const cases: Array<{ session?: string; window?: string }> = [
      { session: "my session", window: "win 0" },
      { session: "it's", window: "main:0'" },
      { session: 'say "hi"', window: 'a"b' },
      { session: "back\\slash", window: "win\\0" },
      { session: "tab\there", window: "win\t0" },
      { session: "both 'and\" and \\", window: "w ' \" \\ x" },
      { session: "my session" },
      { session: "tab\there" },
      { session: "" },
      { session: "", window: "" },
    ];
    for (const c of cases) {
      const label = JSON.stringify([c.session, c.window]);
      const result = emitOmegaGConfig({
        ...(c.session !== undefined ? { session: c.session } : {}),
        ...(c.window !== undefined ? { window: c.window } : {}),
      });
      const expectedWarnings: string[] = [];
      let session = c.session ?? "main";
      if (c.session === "") {
        expectedWarnings.push('invalid session target "" (must not be empty); using "main"');
        session = "main";
      }
      let window: string;
      if (c.window === undefined) {
        window = `${session}:0`;
      } else if (c.window === "") {
        expectedWarnings.push(`invalid window target "" (must not be empty); using "${session}:0"`);
        window = `${session}:0`;
      } else {
        window = c.window;
      }
      expect(result.warnings, label).toEqual(expectedWarnings);
      const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
      const buttons = parsed.buttons as Record<string, string>;
      const expectedArgv = {
        l1: ["previous-window", "-t", session],
        r1: ["next-window", "-t", session],
        l2: ["resize-pane", "-t", window, "-L", "2"],
        r2: ["resize-pane", "-t", window, "-R", "2"],
        square: ["resize-pane", "-Z", "-t", window],
        share: ["new-window", "-t", session],
        options: ["select-layout", "-t", window, "tiled"],
        cross: ["display-message", "-t", window, "bettermux"],
        circle: ["copy-mode", "-t", window],
        triangle: ["split-window", "-h", "-t", window],
        l3: ["last-window", "-t", session],
        touchpad: ["copy-mode", "-t", window],
        dpad_up: ["select-pane", "-t", window, "-U"],
        dpad_down: ["select-pane", "-t", window, "-D"],
        dpad_left: ["select-pane", "-t", window, "-L"],
        dpad_right: ["select-pane", "-t", window, "-R"],
      } as const;
      for (const [key, argv] of Object.entries(expectedArgv)) {
        const action = buttons[key]!;
        expect(action.startsWith("tmux:"), `${label} ${key}`).toBe(true);
        expect(
          tokenizeOmegaGArgv(action.slice(5)),
          `${label} ${key} ${JSON.stringify(action)}`,
        ).toEqual(argv);
      }
      assertAllButtonsValid(result.toml);
    }
  });

  test("rejects invalid overrides and keeps defaults", () => {
    const invalid = {
      cross: "nosuchtoken",
      circle: "hypr:",
      triangle: "profile:255",
      square: "C-+",
      touchpad_long: "tmux:",
      options_long: "hold:constructor",
    } as const;
    const result = emitOmegaGConfig({ buttons: { ...invalid } });
    const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
    const buttons = parsed.buttons as Record<string, string>;
    expect(result.warnings.length).toBe(Object.keys(invalid).length);
    for (const [key, value] of Object.entries(invalid)) {
      const expectedError = validateOmegaGAction(value).error!;
      const matches = result.warnings.filter(
        (warning) => warning.includes(`"${key}"`) && warning.includes(expectedError),
      );
      expect(matches.length, key).toBe(1);
    }
    expect(
      result.warnings.find((warning) => warning.includes('invalid button "cross"')),
    ).toBe(
      `invalid button "cross" action "nosuchtoken": ${validateOmegaGAction("nosuchtoken").error}; using default`,
    );
    expect(buttons.cross).toBe(DEFAULT_BUTTONS.cross);
    expect(buttons.circle).toBe(DEFAULT_BUTTONS.circle);
    expect(buttons.triangle).toBe(DEFAULT_BUTTONS.triangle);
    expect(buttons.square).toBe(DEFAULT_BUTTONS.square);
    expect(buttons.touchpad_long).toBe("");
    expect(buttons.options_long).toBe("");
    assertAllButtonsValid(result.toml);
  });

  test("applies empty and valid overrides", () => {
    const result = emitOmegaGConfig({
      buttons: {
        cross: "",
        l1_long: "",
        r3: "tmux:swap-pane -U -t dev:2",
        cross_long: "tmux:display-message -t main:0 held",
        circle_long: "mouse:left",
        triangle_long: "a",
        options_long: "new-window",
        mute_long: "sh:echo hi",
      },
    });
    expect(result.warnings).toEqual([]);
    const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
    expect(parsed.buttons.cross).toBe("");
    expect(parsed.buttons.l1_long).toBe("");
    expect(parsed.buttons.r3).toBe("tmux:swap-pane -U -t dev:2");
    expect(parsed.buttons.cross_long).toBe("tmux:display-message -t main:0 held");
    expect(parsed.buttons.circle_long).toBe("mouse:left");
    expect(parsed.buttons.triangle_long).toBe("a");
    expect(parsed.buttons.options_long).toBe("new-window");
    expect(parsed.buttons.mute_long).toBe("sh:echo hi");
    assertAllButtonsValid(result.toml);
  });

  test("rejects prototype-named button keys", () => {
    const keys = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"];
    const buttons = Object.fromEntries(keys.map((key) => [key, "tmux:kill-server"]));
    const result = emitOmegaGConfig({ buttons });
    expect(result.warnings).toEqual(
      keys.map((key) => `unknown button key "${key}" ignored`),
    );
    const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
    const emitted = parsed.buttons as Record<string, string>;
    expect(Object.keys(emitted).sort()).toEqual([...OMEGAG_BUTTON_KEYS].sort());
    for (const key of keys) {
      expect(Object.hasOwn(emitted, key)).toBe(false);
    }
    expect(emitted.cross).toBe(DEFAULT_BUTTONS.cross);
    assertAllButtonsValid(result.toml);
  });

  test("clears _long when paired with hold/repeat bases or non-fire long actions", () => {
    const result = emitOmegaGConfig({
      buttons: {
        cross: "hold:ctrl+super",
        cross_long: "tmux:kill-pane",
        l1: "repeat:up",
        l1_long: "mouse:left",
        circle: "",
        circle_long: "hold:ctrl+a",
        l2_long: "hold:ctrl+a",
        r2_long: "repeat:up",
        square_long: "profile:next",
        triangle: "",
        triangle_long: "profile:prev",
        options: "",
        options_long: "a",
      },
    });
    const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
    const buttons = parsed.buttons as Record<string, string>;
    expect(result.warnings).toEqual([
      'button "l1_long" ignored: base "l1" is a repeat: mapping',
      'button "l2_long" ignored: hold: mappings cannot be used for long press',
      'button "r2_long" ignored: repeat: mappings cannot be used for long press',
      'button "square_long" ignored: profile: mappings cannot be used for long press',
      'button "cross_long" ignored: base "cross" is a hold: mapping',
      'button "circle_long" ignored: hold: mappings cannot be used for long press',
      'button "triangle_long" ignored: profile: mappings cannot be used for long press',
    ]);
    expect(buttons.cross).toBe("hold:ctrl+super");
    expect(buttons.cross_long).toBe("");
    expect(buttons.l1).toBe("repeat:up");
    expect(buttons.l1_long).toBe("");
    expect(buttons.circle).toBe("");
    expect(buttons.circle_long).toBe("");
    expect(buttons.l2).toBe(DEFAULT_BUTTONS.l2);
    expect(buttons.l2_long).toBe("");
    expect(buttons.r2).toBe(DEFAULT_BUTTONS.r2);
    expect(buttons.r2_long).toBe("");
    expect(buttons.square).toBe(DEFAULT_BUTTONS.square);
    expect(buttons.square_long).toBe("");
    expect(buttons.triangle).toBe("");
    expect(buttons.triangle_long).toBe("");
    expect(buttons.options).toBe("");
    expect(buttons.options_long).toBe("a");
    assertAllButtonsValid(result.toml);
  });
});

describe("emitOmegaGConfig prefix conversion", () => {
  test("preserves key ids and expected plus notation", () => {
    const cases: Array<[string, string, string[]]> = [
      ["M-A", "Alt+Shift+a", ["Alt", "Shift", "Char:a"]],
      ["M-{", "Alt+Shift+[", ["Alt", "Shift", "Char:["]],
      ["M-!", "Alt+Shift+1", ["Alt", "Shift", "Char:1"]],
      ["M-&", "Alt+Shift+7", ["Alt", "Shift", "Char:7"]],
      ["S-&", "Shift+7", ["Shift", "Char:7"]],
      ["M-S-&", "Alt+Shift+7", ["Alt", "Shift", "Char:7"]],
      ["M-?", "Alt+Shift+/", ["Alt", "Shift", "Char:/"]],
      ["M-:", "Alt+Shift+;", ["Alt", "Shift", "Char:;"]],
      ['M-"', "Alt+Shift+'", ["Alt", "Shift", "Char:'"]],
      ["C-A", "Ctrl+A", ["Ctrl", "Char:a"]],
      ["C-b", "Ctrl+b", ["Ctrl", "Char:b"]],
      ["M-C-b", "Alt+Ctrl+b", ["Alt", "Ctrl", "Char:b"]],
      ["C-M-b", "Ctrl+Alt+b", ["Ctrl", "Alt", "Char:b"]],
      ["C-Space", "Ctrl+Space", ["Ctrl", "Space"]],
      ["M-S-Left", "Alt+Shift+Left", ["Alt", "Shift", "Left"]],
      ["Ctrl+B", "Ctrl+B", ["Ctrl", "Char:b"]],
      ["M-C-a", "Alt+Ctrl+a", ["Alt", "Ctrl", "Char:a"]],
      ["C-S-a", "Ctrl+Shift+a", ["Ctrl", "Shift", "Char:a"]],
      ["M-a", "Alt+a", ["Alt", "Char:a"]],
      ["S-Left", "Shift+Left", ["Shift", "Left"]],
      ["M-S-a", "Alt+Shift+a", ["Alt", "Shift", "Char:a"]],
      ["M-alt", "Alt", ["Alt"]],
      ["M-S-shift", "Alt+Shift", ["Alt", "Shift"]],
    ];
    for (const [raw, expected, expectedKeys] of cases) {
      const result = emitOmegaGConfig({ prefix: raw });
      expect(result.warnings, raw).toEqual([]);
      const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
      expect(parsed.tmux, raw).toEqual({ auto_detect: false, prefix: expected });
      const emittedKeys = parseOmegaGCombo(parsed.tmux.prefix);
      expect(emittedKeys, raw).toEqual(expectedKeys);
      const rawKeys = parseOmegaGCombo(raw);
      if (rawKeys !== null) {
        expect(parseOmegaGCombo(parsed.tmux.prefix), raw).toEqual(rawKeys);
      }
    }
  });

  test("every parseable tmux prefix emits an identical key id sequence", () => {
    const bases = [
      "a", "A", "1", "!", "&", "{", "}", ":", '"', "?", "=", "/", ";", "[",
      "\\", "|", "Space", "Enter", "Left", "F1", "Up", "shift", "alt", "ctrl",
    ];
    const modifiers = ["", "M-", "S-", "M-S-", "C-", "M-C-"];
    let checked = 0;
    for (const base of bases) {
      for (const modifier of modifiers) {
        const raw = `${modifier}${base}`;
        const rawKeys = parseOmegaGCombo(raw);
        if (rawKeys === null) continue;
        checked++;
        const result = emitOmegaGConfig({ prefix: raw });
        expect(result.warnings, raw).toEqual([]);
        const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
        expect(typeof parsed.tmux.prefix, raw).toBe("string");
        expect(parseOmegaGCombo(parsed.tmux.prefix), raw).toEqual(rawKeys);
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  test("trims Rust whitespace and preserves None/empty/C- behavior", () => {
    for (const prefix of [null, undefined, "", "None", "none", " \u0085none\t"]) {
      const result = emitOmegaGConfig({ prefix });
      expect(result.warnings, String(prefix)).toEqual([]);
      const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
      expect(parsed.tmux).toEqual({ auto_detect: false });
      expect(result.toml).not.toContain("prefix =");
    }
    for (const [raw, expected] of [
      ["  \u0085M-A\t", "Alt+Shift+a"],
      ["\u00a0C-Space\u2028", "Ctrl+Space"],
    ] as const) {
      const result = emitOmegaGConfig({ prefix: raw });
      expect(result.warnings, raw).toEqual([]);
      const parsed = Bun.TOML.parse(result.toml) as Record<string, any>;
      expect(parsed.tmux.prefix, raw).toBe(expected);
    }
    const feff = emitOmegaGConfig({ prefix: "\uFEFFC-b" });
    expect(feff.warnings).toEqual(['unsupported tmux prefix "\uFEFFC-b"']);
    expect((Bun.TOML.parse(feff.toml) as Record<string, any>).tmux).toEqual({
      auto_detect: false,
    });
    const bad = emitOmegaGConfig({ prefix: "C-" });
    expect(bad.warnings).toEqual(['unsupported tmux prefix "C-"']);
    expect((Bun.TOML.parse(bad.toml) as Record<string, any>).tmux).toEqual({
      auto_detect: false,
    });
  });
});
