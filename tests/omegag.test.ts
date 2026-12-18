import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { ThemeColor, ThemeModel } from "../src/contracts.ts";
import { fixturePath } from "../src/paths.ts";
import {
  OMEGAG_BUTTON_CONTROLS,
  OMEGAG_BUTTON_KEYS,
  OMEGAG_LONG_PRESS_MS,
  checkOmegaGKeyCompat,
  emitOmegaGConfig,
  isOmegaGMouseToken,
  omegaGTmuxAction,
  parseOmegaGCombo,
  quoteOmegaGArgv,
  tokenizeOmegaGArgv,
  tomlString,
  validateOmegaGAction,
} from "../src/omegag/index.ts";

function makeTheme(rgb: [number, number, number]): ThemeModel {
  const color: ThemeColor = {
    hex6: "#000000",
    rgb,
    tmuxColour: "colour0",
    tmuxRgb: "fg=#000000",
  };
  return {
    source: "test",
    base: color,
    roles: { bg: color, fg: color, accent: color, muted: color, alert: color },
    contrast: { fgOnBg: "1:1", accentOnBg: "1:1" },
  };
}

function parseToml(text: string): Record<string, any> {
  return Bun.TOML.parse(text) as Record<string, any>;
}

function fixtureTokens(version: string): { all: string[]; prefix: string[] } {
  const text = readFileSync(fixturePath("tmux", version, "keys.txt"), "utf8");
  const re = /^bind-key\s+(?:-\S+\s+)*-T\s+(\S+)\s+("[^"]+"|\S+)/;
  const all = new Set<string>();
  const prefix = new Set<string>();
  for (const line of text.split("\n")) {
    const match = re.exec(line);
    if (match === null) continue;
    all.add(match[2]!);
    if (match[1] === "prefix") prefix.add(match[2]!);
  }
  return { all: [...all], prefix: [...prefix] };
}

describe("emitOmegaGConfig", () => {
  test("emits all 42 button keys with tmux-oriented defaults", () => {
    const result = emitOmegaGConfig({});
    expect(result.warnings).toEqual([]);
    expect(result.toml.endsWith("\n")).toBe(true);

    const parsed = parseToml(result.toml);
    expect(parsed.profiles).toBe(2);
    expect(parsed.long_press_ms).toBe(OMEGAG_LONG_PRESS_MS);
    expect(OMEGAG_LONG_PRESS_MS).toBe(750);

    const buttons = parsed.buttons as Record<string, string>;
    expect(OMEGAG_BUTTON_CONTROLS.length).toBe(21);
    expect(Object.keys(buttons).sort()).toEqual([...OMEGAG_BUTTON_KEYS].sort());
    expect(Object.keys(buttons).length).toBe(42);

    for (const key of OMEGAG_BUTTON_KEYS) {
      expect(typeof buttons[key]).toBe("string");
    }
    // All `_long` keys are explicitly empty; unmapped controls are explicitly empty.
    for (const control of OMEGAG_BUTTON_CONTROLS) {
      expect(buttons[`${control}_long`]).toBe("");
    }
    expect(buttons.l2_full).toBe("");
    expect(buttons.r2_full).toBe("");
    expect(buttons.r3).toBe("");

    expect(buttons.dpad_up).toBe("tmux:select-pane -t main:0 -U");
    expect(buttons.dpad_down).toBe("tmux:select-pane -t main:0 -D");
    expect(buttons.dpad_left).toBe("tmux:select-pane -t main:0 -L");
    expect(buttons.dpad_right).toBe("tmux:select-pane -t main:0 -R");
    expect(buttons.l1).toBe("tmux:previous-window -t main");
    expect(buttons.r1).toBe("tmux:next-window -t main");
    expect(buttons.l3).toBe("tmux:last-window -t main");
    expect(buttons.l2).toBe("tmux:resize-pane -t main:0 -L 2");
    expect(buttons.r2).toBe("tmux:resize-pane -t main:0 -R 2");
    expect(buttons.cross).toBe("tmux:display-message -t main:0 bettermux");
    expect(buttons.circle).toBe("tmux:copy-mode -t main:0");
    expect(buttons.square).toBe("tmux:resize-pane -Z -t main:0");
    expect(buttons.triangle).toBe("tmux:split-window -h -t main:0");
    expect(buttons.share).toBe("tmux:new-window -t main");
    expect(buttons.options).toBe("tmux:select-layout -t main:0 tiled");
    expect(buttons.ps).toBe("profile:next");
    expect(buttons.mute).toBe("mic:toggle");
    expect(buttons.touchpad).toBe("tmux:copy-mode -t main:0");

    for (const value of Object.values(buttons)) {
      if (value !== "") expect(validateOmegaGAction(value).ok).toBe(true);
    }
    for (const value of Object.values(buttons)) {
      if (value.startsWith("tmux:")) expect(value).toContain(" -t ");
    }

    expect(parsed.tmux).toEqual({ auto_detect: false });
    expect(parsed.lightbar).toEqual({ r: 255, g: 140, b: 0 });
    expect(parsed.touchpad).toEqual({ enabled: false, sensitivity: 1.0 });
    expect(parsed.gyro).toEqual({ enabled: false });
    expect(parsed.stick_mouse).toEqual({ enabled: true, sensitivity: 7.0, dead_zone: 6 });
    expect(parsed.scroll).toEqual({ dead_zone: 20, sensitivity: 1.0, horizontal: true });
    expect(parsed.profile_1).toBeUndefined();
    expect(parsed.profile_2).toBeUndefined();
  });

  test("honors session/window targets and button overrides", () => {
    const result = emitOmegaGConfig({
      session: "dev",
      window: "dev:2",
      buttons: {
        r3: "tmux:swap-pane -U -t dev:2",
        l1_long: "tmux:display-message -t dev:2 held",
      },
    });
    expect(result.warnings).toEqual([]);
    const parsed = parseToml(result.toml);
    expect(parsed.buttons.l1).toBe("tmux:previous-window -t dev");
    expect(parsed.buttons.dpad_up).toBe("tmux:select-pane -t dev:2 -U");
    expect(parsed.buttons.cross).toBe("tmux:display-message -t dev:2 bettermux");
    expect(parsed.buttons.r3).toBe("tmux:swap-pane -U -t dev:2");
    expect(parsed.buttons.l1_long).toBe("tmux:display-message -t dev:2 held");
  });

  test("warns on unknown or non-string button keys", () => {
    const result = emitOmegaGConfig({
      buttons: {
        bogus: "tmux:kill-server",
        r3: "tmux:swap-pane -U -t main:0",
        circle_long: 42 as unknown as string,
      },
    });
    expect(result.warnings).toEqual([
      'unknown button key "bogus" ignored',
      'button "circle_long" value must be a string; ignored',
    ]);
    const parsed = parseToml(result.toml);
    expect(parsed.buttons.bogus).toBeUndefined();
    expect(parsed.buttons.circle_long).toBe("");
    expect(parsed.buttons.r3).toBe("tmux:swap-pane -U -t main:0");
  });

  test("clamps profiles to 1..5 and does not emit profile tables", () => {
    const over = emitOmegaGConfig({ profiles: 9 });
    expect(over.warnings).toEqual(["profiles must be 1..5; clamping 9 to 5"]);
    expect(parseToml(over.toml).profiles).toBe(5);
    const under = emitOmegaGConfig({ profiles: 0 });
    expect(under.warnings).toEqual(["profiles must be 1..5; clamping 0 to 1"]);
    expect(parseToml(under.toml).profiles).toBe(1);
    const four = emitOmegaGConfig({ profiles: 4 });
    expect(four.warnings).toEqual([]);
    const parsed = parseToml(four.toml);
    expect(parsed.profiles).toBe(4);
    expect(parsed.profile_1).toBeUndefined();
    expect(parsed.profile_3).toBeUndefined();
    const fractional = emitOmegaGConfig({ profiles: 2.5 });
    expect(fractional.warnings).toEqual(["profiles must be an integer 1..5; using 2"]);
    expect(parseToml(fractional.toml).profiles).toBe(2);
  });

  test("maps theme base RGB / lightbar overrides to [lightbar]", () => {
    const themed = emitOmegaGConfig({ theme: makeTheme([10, 20, 30]) });
    expect(parseToml(themed.toml).lightbar).toEqual({ r: 10, g: 20, b: 30 });
    const overridden = emitOmegaGConfig({ theme: makeTheme([10, 20, 30]), lightbar: [1, 2, 3] });
    expect(parseToml(overridden.toml).lightbar).toEqual({ r: 1, g: 2, b: 3 });
    const invalid = emitOmegaGConfig({ lightbar: [300, 0, 0], theme: makeTheme([4, 5, 6]) });
    expect(invalid.warnings).toEqual(["invalid lightbar rgb; ignoring"]);
    expect(parseToml(invalid.toml).lightbar).toEqual({ r: 4, g: 5, b: 6 });
    const invalidBoth = emitOmegaGConfig({ lightbar: [1, 2] as unknown as [number, number, number] });
    expect(invalidBoth.warnings).toEqual(["invalid lightbar rgb; ignoring"]);
    expect(parseToml(invalidBoth.toml).lightbar).toEqual({ r: 255, g: 140, b: 0 });
  });

  test("emits touchpad and gyro options", () => {
    const result = emitOmegaGConfig({
      touchpad: { enabled: true, sensitivity: 2.5 },
      gyro: { enabled: true },
    });
    expect(result.warnings).toEqual([]);
    const parsed = parseToml(result.toml);
    expect(parsed.touchpad).toEqual({ enabled: true, sensitivity: 2.5 });
    expect(parsed.gyro).toEqual({ enabled: true });
    const bad = emitOmegaGConfig({ touchpad: { sensitivity: -1 } });
    expect(bad.warnings).toEqual(['invalid touchpad sensitivity "-1"; using 1.0']);
    expect(parseToml(bad.toml).touchpad).toEqual({ enabled: false, sensitivity: 1.0 });
  });

  test("converts tmux prefix notation and omits None/null", () => {
    const cspace = emitOmegaGConfig({ prefix: "C-Space" });
    expect(cspace.warnings).toEqual([]);
    const parsedSpace = parseToml(cspace.toml);
    expect(parsedSpace.tmux).toEqual({ auto_detect: false, prefix: "Ctrl+Space" });
    expect(parseOmegaGCombo("Ctrl+Space")).not.toBeNull();

    const cb = emitOmegaGConfig({ prefix: "C-b" });
    expect(parseToml(cb.toml).tmux.prefix).toBe("Ctrl+b");
    expect(parseOmegaGCombo("Ctrl+b")).not.toBeNull();

    const mc = emitOmegaGConfig({ prefix: "M-C-a" });
    expect(parseToml(mc.toml).tmux.prefix).toBe("Alt+Ctrl+a");
    const ms = emitOmegaGConfig({ prefix: "M-S-Left" });
    expect(parseToml(ms.toml).tmux.prefix).toBe("Alt+Shift+Left");
    const cm = emitOmegaGConfig({ prefix: "C-M-b" });
    expect(parseToml(cm.toml).tmux.prefix).toBe("Ctrl+Alt+b");
    const plus = emitOmegaGConfig({ prefix: "Ctrl+B" });
    expect(parseToml(plus.toml).tmux.prefix).toBe("Ctrl+B");

    for (const prefix of [null, undefined, "None", "none", ""]) {
      const result = emitOmegaGConfig({ prefix });
      expect(result.warnings).toEqual([]);
      expect(parseToml(result.toml).tmux).toEqual({ auto_detect: false });
      expect(result.toml).not.toContain("prefix =");
    }

    const bad = emitOmegaGConfig({ prefix: "C-" });
    expect(bad.warnings).toEqual(['unsupported tmux prefix "C-"']);
    expect(parseToml(bad.toml).tmux).toEqual({ auto_detect: false });
  });

  test("quotes TOML strings with literal/basic escaping and round-trips", () => {
    expect(tomlString("tmux:select-pane -t main:0 -U")).toBe("'tmux:select-pane -t main:0 -U'");
    expect(tomlString('macro:"/switch" +enter ~15 -enter')).toBe(
      `'macro:"/switch" +enter ~15 -enter'`,
    );
    expect(tomlString("text:it's")).toBe(`"text:it's"`);
    expect(tomlString('text:it\'s "quoted" \\ path')).toBe(
      `"text:it's \\"quoted\\" \\\\ path"`,
    );
    expect(tomlString("text:a\nb\tc")).toBe('"text:a\\nb\\tc"');
    expect(tomlString("text:a\u0001b")).toBe('"text:a\\u0001b"');

    const values = {
      circle: 'macro:"/switch" +enter ~15 -enter',
      triangle: 'text:it\'s "quoted" \\ path',
      share: "line:a\nb\tc",
      options: "text:a\u0001b",
      cross: `tmux:if-shell -F -t main:0 '#{pane_in_mode}' 'send-keys -X -t main:0 scroll-up' 'copy-mode -t main:0'`,
    };
    const result = emitOmegaGConfig({ buttons: values });
    expect(result.warnings).toEqual([]);
    expect(result.toml).toContain(`circle = 'macro:"/switch" +enter ~15 -enter'`);
    expect(result.toml).toContain(`triangle = "text:it's \\"quoted\\" \\\\ path"`);
    const parsed = parseToml(result.toml);
    for (const [key, value] of Object.entries(values)) {
      expect(parsed.buttons[key]).toBe(value);
    }
  });

  test("is deterministic and ignores key ordering", () => {
    const a = emitOmegaGConfig({ session: "s", prefix: "C-a", buttons: { l1: "x", r1: "y" } });
    const b = emitOmegaGConfig({ session: "s", prefix: "C-a", buttons: { r1: "y", l1: "x" } });
    expect(a).toEqual(b);
  });
});

describe("checkOmegaGKeyCompat", () => {
  const expected = {
    "3.4": {
      all: { unique: 168, accepted: 145, mouse: 18, rejected: 5 },
      prefix: { unique: 85, accepted: 83, mouse: 0, rejected: 2 },
      rejected: ['"M-{"', '"M-}"', "DC", "NPage", "PPage"],
    },
    "3.7": {
      all: { unique: 179, accepted: 145, mouse: 26, rejected: 8 },
      prefix: { unique: 88, accepted: 86, mouse: 0, rejected: 2 },
      rejected: ['"M-{"', '"M-}"', "C-M-b", "C-M-f", "C-[", "DC", "NPage", "PPage"],
    },
  } as const;

  for (const version of ["3.4", "3.7"] as const) {
    test(`fixtures match measured counts for tmux ${version}`, () => {
      const tokens = fixtureTokens(version);
      const all = checkOmegaGKeyCompat(tokens.all, { version });
      expect(tokens.all.length).toBe(expected[version].all.unique);
      expect(all.accepted.length).toBe(expected[version].all.accepted);
      expect(all.mouse.length).toBe(expected[version].all.mouse);
      expect(all.rejected.length).toBe(expected[version].all.rejected);
      expect(all.accepted.length + all.mouse.length + all.rejected.length).toBe(tokens.all.length);
      expect([...all.rejected].sort()).toEqual([...expected[version].rejected].sort());

      const prefix = checkOmegaGKeyCompat(tokens.prefix, { version });
      expect(tokens.prefix.length).toBe(expected[version].prefix.unique);
      expect(prefix.accepted.length).toBe(expected[version].prefix.accepted);
      expect(prefix.mouse.length).toBe(0);
      expect([...prefix.rejected].sort()).toEqual(["DC", "PPage"]);
    });
  }

  test("classifies mouse/wheel/click tokens as mouse, not rejected", () => {
    const tokens = [
      "MouseDown1Pane",
      "WheelUpPane",
      "WheelDownStatus",
      "DoubleClick1Pane",
      "TripleClick1Pane",
      "SecondClick1Pane",
      "M-MouseDown3Pane",
      "C-MouseDown1Pane",
      "M-SecondClick1Status",
      "MouseDragEnd1Pane",
    ];
    const report = checkOmegaGKeyCompat(tokens);
    expect(report.mouse).toEqual(tokens);
    expect(report.rejected).toEqual([]);
    expect(report.accepted).toEqual([]);
    expect(isOmegaGMouseToken("M-WheelUpPane")).toBe(true);
    expect(isOmegaGMouseToken("C-MouseDown1Status")).toBe(true);
    expect(isOmegaGMouseToken("SecondClick1Pane")).toBe(true);
    expect(isOmegaGMouseToken("MouseDown1ScrollbarSlider")).toBe(true);
    expect(isOmegaGMouseToken("MouseDown1Empty")).toBe(true);
    expect(isOmegaGMouseToken("C-a")).toBe(false);
    expect(isOmegaGMouseToken("Mouse")).toBe(false);
    expect(isOmegaGMouseToken("MouseDown1")).toBe(false);
    expect(isOmegaGMouseToken("WheelFooPane")).toBe(false);
    expect(isOmegaGMouseToken("MouseDown4Pane")).toBe(false);
  });

  test("canonicalizes VK names and raw codes to the alias key ids", () => {
    expect(parseOmegaGCombo("VK_LWIN")).toEqual(["Super"]);
    expect(parseOmegaGCombo("vk:0x5B")).toEqual(["Super"]);
    expect(parseOmegaGCombo("vk:91")).toEqual(["Super"]);
    expect(parseOmegaGCombo("VK_LSHIFT")).toEqual(["Shift"]);
    expect(parseOmegaGCombo("vk:0xA0")).toEqual(["Shift"]);
    expect(parseOmegaGCombo("VK_LCONTROL")).toEqual(["Ctrl"]);
    expect(parseOmegaGCombo("vk:0xA1")).toEqual(["Ctrl"]);
    expect(parseOmegaGCombo("VK_A")).toEqual(["Char:a"]);
    expect(parseOmegaGCombo("vk:0x41")).toEqual(["Char:a"]);
    expect(parseOmegaGCombo("VK_OEM_1")).toEqual(["Char:;"]);
    expect(parseOmegaGCombo("vk:0xBA")).toEqual(["Char:;"]);
    expect(parseOmegaGCombo("vk:0x0D")).toEqual(["Enter"]);
    expect(parseOmegaGCombo("VK_NUMPAD7")).toEqual(["Kp7"]);
    expect(parseOmegaGCombo("vk:0x67")).toEqual(["Kp7"]);
    expect(parseOmegaGCombo("VK_OEM_102")).toEqual(["Iso102nd"]);
    expect(parseOmegaGCombo("vk:0xE2")).toEqual(["Iso102nd"]);
    expect(parseOmegaGCombo("VK_RETURN")).toEqual(parseOmegaGCombo("enter"));
  });

  test("trims + parts with Rust White_Space semantics, not JS trim", () => {
    for (const token of [
      "Ctrl+\uFEFFa",
      "Ctrl+a\uFEFF",
      "\uFEFFCtrl+a",
      "a+\uFEFFb",
      "Ctrl+\uFEFFSpace",
    ]) {
      expect(parseOmegaGCombo(token), token).toBeNull();
    }
    for (const token of [
      "Ctrl+\u0085a",
      "Ctrl+a\u0085",
      "\u0085Ctrl+a",
      "a+\u0085b",
      "Ctrl+\u0085Space",
      "Ctrl+\u00A0a",
    ]) {
      expect(parseOmegaGCombo(token), token).not.toBeNull();
    }
  });

  test("matches measured 3.8 fixture counts via 3.8 key families", () => {
    const tokens = fixtureTokens("3.8");
    const all = checkOmegaGKeyCompat(tokens.all, { version: "3.8" });
    expect(tokens.all.length).toBe(190);
    expect([all.accepted.length, all.mouse.length, all.rejected.length]).toEqual([147, 32, 11]);
    expect([...all.rejected].sort()).toEqual(
      ['"M-{"', '"M-}"', "BTab", "C-M-Down", "C-M-Up", "C-M-b", "C-M-f", "C-[", "DC", "NPage", "PPage"].sort(),
    );
    const prefix = checkOmegaGKeyCompat(tokens.prefix, { version: "3.8" });
    expect([prefix.accepted.length, prefix.mouse.length, prefix.rejected.length]).toEqual([90, 0, 3]);
    expect([...prefix.rejected].sort()).toEqual(["BTab", "DC", "PPage"]);
  });

  test("rejects the measured grammar gaps", () => {
    const rejected = [
      "NPage",
      "PPage",
      "BTab",
      "DC",
      "IC",
      '"M-{"',
      '"M-}"',
      '"C-;"',
      "C-+",
      "M-+",
      "KP+",
      "KP/",
      "KP*",
      "KP-",
      "KP.",
      "C-\\",
      "C-^",
      "C-_",
      "C-?",
      "C-]",
      "C-@",
      "C-M-a",
      "C-S-a",
      "M-S-C-x",
      "[NUL]",
      "[US]",
      "None",
      "Any",
      "Unknown",
      "User100",
      "F25",
      "f0",
    ];
    const report = checkOmegaGKeyCompat(rejected);
    expect(report.rejected).toEqual(rejected);
    expect(report.accepted).toEqual([]);
    expect(report.mouse).toEqual([]);
  });

  test("accepts tmux and plus-notation combos", () => {
    const accepted = [
      "Up",
      "Down",
      "Left",
      "Right",
      "Home",
      "End",
      "BSpace",
      "Enter",
      "Escape",
      "Space",
      "Tab",
      "F1",
      "F12",
      "F13",
      "F24",
      "a",
      "A",
      "&",
      "\\#",
      "\\;",
      ";",
      "C-b",
      "C-A",
      "M-x",
      "S-Left",
      "C-Space",
      "C-Enter",
      "M-C-b",
      "M-S-7",
      "C-Up",
      "Insert",
      "Delete",
      "pageup",
      "pagedown",
      "kp1",
      "Ctrl+Space",
      "Ctrl+B",
      "ctrl+shift+b",
      "shift+7",
      "vk:0x0D",
      "vk:91",
      "VK_RETURN",
      "VK_LWIN",
      "VK_OEM_1",
    ];
    const report = checkOmegaGKeyCompat(accepted);
    expect(report.accepted).toEqual(accepted);
    expect(report.rejected).toEqual([]);
    expect(parseOmegaGCombo("M-S-7")).toEqual(["Alt", "Shift", "Char:7"]);
  });

  test("deduplicates tokens preserving first-seen order", () => {
    const report = checkOmegaGKeyCompat(["C-a", "DC", "C-a", "MouseDown1Pane", "DC"]);
    expect(report).toEqual({
      accepted: ["C-a"],
      rejected: ["DC"],
      mouse: ["MouseDown1Pane"],
    });
  });

  test("rejects Object.prototype names instead of leaking inherited properties", () => {
    for (const token of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "vk_constructor",
      "vk___proto__",
      "C-constructor",
      "M-__proto__",
      "a+constructor",
      "Ctrl+constructor",
    ]) {
      expect(parseOmegaGCombo(token), token).toBeNull();
    }
    const report = checkOmegaGKeyCompat(["constructor", "__proto__", "vk_constructor", "C-a"]);
    expect(report.accepted).toEqual(["C-a"]);
    expect(report.rejected).toEqual(["constructor", "__proto__", "vk_constructor"]);
  });
});

describe("actions", () => {
  test("tokenizeOmegaGArgv matches commands::parse_argv", () => {
    expect(tokenizeOmegaGArgv("select-pane -t main:0 -U")).toEqual([
      "select-pane", "-t", "main:0", "-U",
    ]);
    expect(tokenizeOmegaGArgv("new-window -c '~/code dir'")).toEqual([
      "new-window", "-c", "~/code dir",
    ]);
    expect(tokenizeOmegaGArgv("new-window -c '#{pane_current_path}'")).toEqual([
      "new-window", "-c", "#{pane_current_path}",
    ]);
    expect(tokenizeOmegaGArgv("a '' \"\" b")).toEqual(["a", "", "", "b"]);
    expect(tokenizeOmegaGArgv("''")).toEqual([""]);
    expect(tokenizeOmegaGArgv("")).toEqual([]);
    expect(tokenizeOmegaGArgv("  a\t\tb\nc  ")).toEqual(["a", "b", "c"]);
    expect(tokenizeOmegaGArgv("foo\\ bar baz")).toEqual(["foo bar", "baz"]);
    expect(tokenizeOmegaGArgv("echo $HOME ~")).toEqual(["echo", "$HOME", "~"]);
    expect(tokenizeOmegaGArgv('a "b \\"c\\" \\\\d \\$e" f')).toEqual([
      "a", 'b "c" \\d $e', "f",
    ]);
    expect(tokenizeOmegaGArgv('"line1\\\nline2"')).toEqual(["line1line2"]);
    expect(tokenizeOmegaGArgv('"a\\qb"')).toEqual(["a\\qb"]);

    expect(() => tokenizeOmegaGArgv("send-keys 'unterminated")).toThrow();
    expect(() => tokenizeOmegaGArgv('send-keys "unterminated')).toThrow();
    expect(() => tokenizeOmegaGArgv("send-keys foo\\")).toThrow();
    expect(() => tokenizeOmegaGArgv('send-keys "foo\\')).toThrow();

    // Rust char::is_whitespace: U+0085 splits, U+FEFF stays literal.
    expect(tokenizeOmegaGArgv("a\u0085b")).toEqual(["a", "b"]);
    expect(tokenizeOmegaGArgv("a\uFEFFb")).toEqual(["a\uFEFFb"]);
    expect(quoteOmegaGArgv(["a\u0085b"])).toBe("'a\u0085b'");
    expect(tokenizeOmegaGArgv(quoteOmegaGArgv(["a\u0085b"]))).toEqual(["a\u0085b"]);
    expect(parseOmegaGCombo("Ctrl\u0085+b")).not.toBeNull();
    expect(parseOmegaGCombo("Ctrl\uFEFF+b")).toBeNull();
    expect(validateOmegaGAction("seq:a\u0085b").ok).toBe(true);
    expect(validateOmegaGAction("new-window\u0085-c\u0085/tmp").kind).toBe("tmux-action");
    expect(validateOmegaGAction("a\uFEFFb").ok).toBe(false);
  });

  test("quoteOmegaGArgv round-trips and omegaGTmuxAction prefixes tmux:", () => {
    expect(quoteOmegaGArgv(["select-pane", "-t", "main:0", "-U"])).toBe(
      "select-pane -t main:0 -U",
    );
    expect(quoteOmegaGArgv(["new-window", "-c", "~/code dir"])).toBe(
      "new-window -c '~/code dir'",
    );
    expect(quoteOmegaGArgv(["send-keys", "it's"])).toBe(`send-keys "it's"`);
    expect(quoteOmegaGArgv(["text", 'a"b'])).toBe(`text 'a"b'`);
    expect(quoteOmegaGArgv(["", "x"])).toBe("'' x");

    const cases: string[][] = [
      ["select-pane", "-t", "main:0", "-U"],
      ["new-window", "-c", "#{pane_current_path}"],
      ["new-window", "-c", "~/code dir"],
      ["if-shell", "-F", "-t", "main:0", "#{pane_in_mode}", "send-keys -X -t main:0 scroll-up", "copy-mode -t main:0"],
      ["echo", "", " ", "it's", 'say "hi"', "both 'and\"", "back\\slash", "trail\\", "$HOME", "`cmd`"],
      ["line", "a\nb", "tab\there", "lead\\\nnewline"],
      ["send-keys", "-l", "--", "-x", "~", "#comment", ";"],
    ];
    for (const argv of cases) {
      const quoted = quoteOmegaGArgv(argv);
      expect(tokenizeOmegaGArgv(quoted)).toEqual(argv);
    }

    const action = omegaGTmuxAction(["select-pane", "-t", "main:0", "-U"]);
    expect(action).toBe("tmux:select-pane -t main:0 -U");
    const complex = omegaGTmuxAction(cases[3]!);
    expect(complex.startsWith("tmux:")).toBe(true);
    expect(tokenizeOmegaGArgv(complex.slice("tmux:".length))).toEqual(cases[3]!);
    expect(omegaGTmuxAction([])).toBe("tmux:");
    expect(validateOmegaGAction(omegaGTmuxAction([])).ok).toBe(false);
  });

  test("validateOmegaGAction accepts valid mappings", () => {
    const valid = [
      ["", "empty"],
      ["previous-window", "tmux-action"],
      ["next-window", "tmux-action"],
      ["new-window", "tmux-action"],
      ["new-window -c ~", "tmux-action"],
      ["new-window -c /tmp", "tmux-action"],
      ["kill-window", "tmux-action"],
      ["copy-mode", "tmux-action"],
      ["resize-pane -Z", "tmux-action"],
      ["split-window -h", "tmux-action"],
      ["split-window -v -c", "tmux-action"],
      ["detach-client", "tmux-action"],
      ["tmux:select-pane -t main:0 -U", "tmux"],
      ["tmux:new-window -c '~/code dir'", "tmux"],
      ["tmux:if-shell -F -t main:0 '#{pane_in_mode}' 'send-keys -X -t main:0 scroll-up' 'copy-mode -t main:0'", "tmux"],
      ["hypr:workspace 1", "hypr"],
      ["exec:notify-send 'hi there'", "exec"],
      ["sh:notify-send omegaG R2", "sh"],
      ["rumble:1,2,3", "rumble"],
      ["rumble:0,96,60", "rumble"],
      ["profile:next", "profile"],
      ["profile:prev", "profile"],
      ["profile:1", "profile"],
      ["profile:5", "profile"],
      ["profile:+5", "profile"],
      ["rumble:+1,+2,+3", "rumble"],
      ["workspace:next:+1-+5", "workspace"],
      ["workspace:prev:+2147483647-+2147483647", "workspace"],
      ["mouse:left", "mouse"],
      ["mouse:middle", "mouse"],
      ["mic:toggle", "mic"],
      ["launcher:godspeed", "launcher"],
      ["text:hello world", "text"],
      ["line:hello", "line"],
      ["workspace:prev", "workspace"],
      ["workspace:next:1-5", "workspace"],
      ["workspace:prev:2-4", "workspace"],
      ["hold:ctrl+super", "hold"],
      ["hold:C-Space", "hold"],
      ["hold:mouse:left", "hold"],
      ["repeat:up", "repeat"],
      ["seq:ctrl+a ctrl+b", "seq"],
      ["macro:\"/switch\" +enter ~15 -enter", "macro"],
      ["macro:+super ~5 +a ~5 -super ~5 -a", "macro"],
      ["macro:+enter ~0", "macro"],
      ["ctrl+u", "keys"],
      ["g c", "keys"],
      ["C-Space", "keys"],
    ] as const;
    for (const [value, kind] of valid) {
      const result = validateOmegaGAction(value);
      expect(result.ok, `${value}: ${result.error ?? ""}`).toBe(true);
      expect(result.kind).toBe(kind);
      expect(result.error).toBeUndefined();
    }
  });

  test("validateOmegaGAction rejects invalid mappings", () => {
    const invalid = [
      "tmux:",
      "tmux:   ",
      "tmux:send-keys 'unterminated",
      "new-windowx",
      "split-window -h extra",
      "resize-pane",
      "profile:+6",
      "rumble:+256,0,0",
      "workspace:prev:+2147483648-+2147483648",
      "workspace:prev:+1-+5-+9",
      "hypr:",
      "exec:",
      "exec:'unterminated",
      "sh:",
      "rumble:1,2,3,4",
      "rumble:1,2",
      "rumble:256,0,0",
      "rumble:-1,0,0",
      "rumble: 1,2,3",
      "rumble:1,2,x",
      "profile:0",
      "profile:6",
      "profile:256",
      "profile:foo",
      "mouse:up",
      "mic:other",
      "launcher:",
      "text:",
      "line:",
      "workspace:foo",
      "workspace:prev:0-5",
      "workspace:next:5-2",
      "workspace:prev:1",
      "hold:mouse:up",
      "hold:nosuchkey",
      "hold:constructor",
      "repeat:__proto__",
      "macro:+constructor",
      "seq:constructor a",
      "C-constructor",
      "vk_constructor",
      "seq:ctrl+a",
      "seq:",
      "macro:",
      "macro:+enter ~5001",
      "macro:+enter ~abc",
      "macro:+&",
      "macro:\"unterminated",
      "macro:\"text\"junk",
      "macro:!bad",
      "nosuchtoken",
      "C-+",
      "MouseDown1Pane",
    ];
    for (const value of invalid) {
      const result = validateOmegaGAction(value);
      expect(result.ok, `expected rejection for ${JSON.stringify(value)}`).toBe(false);
      expect(typeof result.error).toBe("string");
      expect(result.error!.length).toBeGreaterThan(0);
    }
  });

  test("ds4cc dry-run accepts emitted config when the binary exists", () => {
    const binary = "/home/vgpnk/Projects/omegag/target/release/ds4cc";
    if (!existsSync(binary)) return; // graceful skip: omegag release binary absent
    const tmp = mkdtempSync(join(tmpdir(), "bettermux-omegag-"));
    try {
      const configHome = join(tmp, "config");
      mkdirSync(join(configHome, "ds4cc"), { recursive: true });
      const cfg = emitOmegaGConfig({
        session: "main",
        prefix: "C-Space",
        buttons: {
          cross: "tmux:display-message -t main:0 bettermux",
          options: "tmux:select-layout -t main:0 tiled",
        },
      });
      writeFileSync(join(configHome, "ds4cc", "config.toml"), cfg.toml);
      const result = spawnSync(binary, ["--dry-run", "--no-tray", "-v"], {
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: tmp,
          XDG_CONFIG_HOME: configHome,
          XDG_RUNTIME_DIR: join(tmp, "runtime"),
          TMPDIR: tmp,
          TMUX_TMPDIR: join(tmp, "tmux"),
        },
        encoding: "utf8",
        timeout: 2500,
      });
      const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
      expect(output).toContain("Loaded config from");
      expect(output).not.toContain("unknown button mapping");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
