import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  TMUX_FACET_NAMES,
  compareVersions,
  deriveCapabilities,
  gateOptionLines,
  optionExists,
  parseDecrqm12Reply,
  parseDecrqssReply,
  parseDictionary,
  parseShowOptionNames,
  parseShowOptions,
  parseTmuxVersion,
  probeTmux,
  readFixtureRaw,
  resolveKeySequence,
} from "../src/tmux/index";
import type { DictionarySummary, TmuxCapabilities, TmuxProbeRaw } from "../src/contracts";

type FixtureVersion = "3.4" | "3.7" | "3.8";

const BIN_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const BIN_37 = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const HOST_TMUX = "/usr/bin/tmux";
const SCRATCH_ROOT = process.env.BETTERMUX_TEST_TMPDIR ?? "/fast/scratch/ufotmux";
const SCRATCH_TMP = join(SCRATCH_ROOT, `bmt-${process.pid}`);

afterAll(() => {
  rmSync(SCRATCH_TMP, { recursive: true, force: true });
});

const EXPECTED_FACETS: Record<FixtureVersion, Record<string, boolean>> = {
  "3.4": {
    cursor_query: false,
    decrqm_cursor_blink: false,
    prompt_cursor_options: false,
    prompt_command_cursor_colour: false,
    floating_panes: false,
    copy_mode_line_numbers: false,
    move_table: false,
    extended_keys_format: false,
    theme_colors: false,
    style_fill: false,
    mouse_default_on: false,
  },
  "3.7": {
    cursor_query: true,
    decrqm_cursor_blink: true,
    prompt_cursor_options: true,
    prompt_command_cursor_colour: false,
    floating_panes: true,
    copy_mode_line_numbers: true,
    move_table: false,
    extended_keys_format: true,
    theme_colors: false,
    style_fill: true,
    mouse_default_on: false,
  },
  "3.8": {
    cursor_query: true,
    decrqm_cursor_blink: true,
    prompt_cursor_options: true,
    prompt_command_cursor_colour: true,
    floating_panes: true,
    copy_mode_line_numbers: true,
    move_table: true,
    extended_keys_format: true,
    theme_colors: true,
    style_fill: true,
    mouse_default_on: true,
  },
};

const EXPECTED_DICTIONARY: Record<
  FixtureVersion,
  { bindings: number; tables: Record<string, number>; hasMoveTable: boolean }
> = {
  "3.4": {
    bindings: 260,
    tables: { "copy-mode": 72, "copy-mode-vi": 87, prefix: 85, root: 16 },
    hasMoveTable: false,
  },
  "3.7": {
    bindings: 275,
    tables: { "copy-mode": 75, "copy-mode-vi": 88, prefix: 88, root: 24 },
    hasMoveTable: false,
  },
  "3.8": {
    bindings: 308,
    tables: { "copy-mode": 78, "copy-mode-vi": 88, move: 19, prefix: 93, root: 30 },
    hasMoveTable: true,
  },
};

async function fixtureCapabilities(
  version: FixtureVersion,
): Promise<{ raw: TmuxProbeRaw; dict: DictionarySummary; caps: TmuxCapabilities }> {
  const raw = readFixtureRaw(version);
  const dict = await parseDictionary(raw);
  const caps = deriveCapabilities(raw, dict);
  return { raw, dict, caps };
}

function liveTempDir(): string {
  mkdirSync(SCRATCH_TMP, { recursive: true });
  return SCRATCH_TMP;
}

function normalizeEnvSensitiveRaw(raw: TmuxProbeRaw): TmuxProbeRaw {
  return {
    ...raw,
    optionsGlobal: raw.optionsGlobal.replace(/^default-shell .*$/m, "default-shell <env>"),
    optionsServer: raw.optionsServer.replace(/^editor .*$/m, "editor <env>"),
  };
}

function expectRawMatchesFixture(raw: TmuxProbeRaw, version: FixtureVersion): void {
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
}

function emittedOptionNames(lines: string[]): string[] {
  return lines.map((line) => {
    const match = /^set -g ([A-Za-z0-9_-]+) /.exec(line);
    if (match === null) throw new Error(`unexpected option line: ${line}`);
    return match[1]!;
  });
}

describe("version", () => {
  test("parses tmux version strings and trailing junk", () => {
    expect(parseTmuxVersion("tmux 3.7")).toEqual({ raw: "tmux 3.7", major: 3, minor: 7, patch: 0 });
    expect(parseTmuxVersion("tmux 3.4")).toEqual({ raw: "tmux 3.4", major: 3, minor: 4, patch: 0 });
    expect(parseTmuxVersion("tmux 3.8\n")).toEqual({ raw: "tmux 3.8", major: 3, minor: 8, patch: 0 });
    expect(parseTmuxVersion("tmux 3.8-1")).toEqual({ raw: "tmux 3.8-1", major: 3, minor: 8, patch: 0 });
    expect(parseTmuxVersion("tmux 3.8.2")).toEqual({ raw: "tmux 3.8.2", major: 3, minor: 8, patch: 2 });
    expect(() => parseTmuxVersion("not tmux")).toThrow(/Invalid tmux version/);
    expect(() => parseTmuxVersion("3.8")).toThrow(/Invalid tmux version/);
    expect(() => parseTmuxVersion("")).toThrow(/Invalid tmux version/);
    expect(() => parseTmuxVersion("tmux 3")).toThrow(/Invalid tmux version/);
  });

  test("compares versions numerically", () => {
    expect(compareVersions(parseTmuxVersion("tmux 3.4"), parseTmuxVersion("tmux 3.7"))).toBeLessThan(0);
    expect(compareVersions(parseTmuxVersion("tmux 3.8"), parseTmuxVersion("tmux 3.7"))).toBeGreaterThan(0);
    expect(compareVersions(parseTmuxVersion("tmux 3.7"), parseTmuxVersion("tmux 3.7"))).toBe(0);
    expect(compareVersions(parseTmuxVersion("tmux 3.8.2"), parseTmuxVersion("tmux 3.8.1"))).toBeGreaterThan(0);
    expect(compareVersions("tmux 3.10", "tmux 3.9")).toBeGreaterThan(0);
  });
});

describe("cursor protocol replies", () => {
  test("parses DECRQSS cursor replies", () => {
    expect(parseDecrqssReply("")).toEqual({ replied: false, cursorStyle: null, replyHex: "" });
    expect(parseDecrqssReply("1b5031247220713020711b5c")).toEqual({
      replied: true,
      cursorStyle: 0,
      replyHex: "1b5031247220713020711b5c",
    });
    expect(parseDecrqssReply("1b5031247220713220711b5c").cursorStyle).toBe(2);
    expect(parseDecrqssReply("1b5031247220713520711b5c").cursorStyle).toBe(5);
    expect(parseDecrqssReply("1b503024721b5c")).toEqual({
      replied: true,
      cursorStyle: null,
      replyHex: "1b503024721b5c",
    });
    expect(parseDecrqssReply("41")).toEqual({ replied: false, cursorStyle: null, replyHex: "41" });
    expect(parseDecrqssReply("1b50312472")).toEqual({
      replied: false,
      cursorStyle: null,
      replyHex: "1b50312472",
    });
    expect(parseDecrqssReply("1b5b3f31323b322479").replied).toBe(false);
  });

  test("parses DECRQM ?12 cursor blink replies", () => {
    expect(parseDecrqm12Reply("")).toEqual({ replied: false, blink: null, replyHex: "" });
    expect(parseDecrqm12Reply("1b5b3f31323b312479")).toEqual({
      replied: true,
      blink: "blink",
      replyHex: "1b5b3f31323b312479",
    });
    expect(parseDecrqm12Reply("1b5b3f31323b322479")).toEqual({
      replied: true,
      blink: "steady",
      replyHex: "1b5b3f31323b322479",
    });
    expect(parseDecrqm12Reply("41")).toEqual({ replied: false, blink: null, replyHex: "41" });
    expect(parseDecrqm12Reply("1b5b3f31323b")).toEqual({
      replied: false,
      blink: null,
      replyHex: "1b5b3f31323b",
    });
    expect(parseDecrqm12Reply("1b5031247220713020711b5c").replied).toBe(false);
    expect(parseDecrqm12Reply("1b5b3f31323b302479")).toEqual({
      replied: true,
      blink: null,
      replyHex: "1b5b3f31323b302479",
    });
    expect(parseDecrqm12Reply("1b5b3f31323b332479").blink).toBe("blink");
    expect(parseDecrqm12Reply("1b5b3f31323b342479").blink).toBe("steady");
  });
});

describe("show-options parsing", () => {
  test("keeps array names, empty values and none; ignores diagnostics", () => {
    const raw = [
      "no server running on /tmp/tmux-1000/default",
      "no sessions",
      "prompt-cursor-colour ''",
      "prompt-cursor-style default",
      "status-format[0] \"#[align=left]\"",
      "terminal-overrides[0] linux*:AX@",
      "terminal-overrides",
      "message-style none",
      "unknown option: nope",
      "error connecting to /tmp/tmux-1000/x (No such file or directory)",
    ].join("\n");
    expect(parseShowOptions(raw)).toEqual({
      "prompt-cursor-colour": "",
      "prompt-cursor-style": "default",
      "status-format[0]": "#[align=left]",
      "terminal-overrides[0]": "linux*:AX@",
      "terminal-overrides": "",
      "message-style": "none",
    });
    expect(parseShowOptionNames(raw)).toEqual([
      "prompt-cursor-colour",
      "prompt-cursor-style",
      "status-format[0]",
      "terminal-overrides[0]",
      "terminal-overrides",
      "message-style",
    ]);
  });
});

describe("fixture capabilities", () => {
  for (const version of ["3.4", "3.7", "3.8"] as const) {
    test(`tmux ${version} fixture facets match measured truth`, async () => {
      const { raw, dict, caps } = await fixtureCapabilities(version);
      expect(caps.tmux.bin).toBeNull();
      expect(caps.tmux.version.minor).toBe(Number.parseInt(version.split(".")[1]!, 10));
      expect(caps.dictionary).toBe(dict);
      expect(Object.keys(caps.facets).sort()).toEqual([...TMUX_FACET_NAMES].sort());
      for (const name of TMUX_FACET_NAMES) {
        const facet = caps.facets[name];
        expect(facet.evidence.length).toBeGreaterThan(0);
        expect(facet.supported).toBe(EXPECTED_FACETS[version][name]!);
      }
      expect(caps.commands.length).toBe({ "3.4": 90, "3.7": 91, "3.8": 92 }[version]);
      expect(caps.options.session.length).toBe({ "3.4": 56, "3.7": 68, "3.8": 66 }[version]);
      expect(caps.options.window.length).toBe({ "3.4": 55, "3.7": 74, "3.8": 84 }[version]);
      expect(caps.options.server.length).toBe({ "3.4": 25, "3.7": 32, "3.8": 54 }[version]);
      expect(raw.version).toBe(`tmux ${version}`);
    });
  }

  test("cursor probes and option values reflect the fixture data", async () => {
    const c34 = (await fixtureCapabilities("3.4")).caps;
    expect(c34.probes.decrqss).toEqual({ replied: false, cursorStyle: null, replyHex: "" });
    expect(c34.probes.decrqm12).toEqual({ replied: false, blink: null, replyHex: "" });
    expect(c34.options.server).toContain("terminal-overrides");

    const c37 = (await fixtureCapabilities("3.7")).caps;
    expect(c37.probes.decrqss).toEqual({
      replied: true,
      cursorStyle: 0,
      replyHex: "1b5031247220713020711b5c",
    });
    expect(c37.probes.decrqm12).toEqual({
      replied: true,
      blink: "steady",
      replyHex: "1b5b3f31323b322479",
    });
    expect(c37.options.session).toContain("prompt-cursor-colour");
    expect(c37.options.session).toContain("prompt-command-cursor-style");
    expect(c37.options.window).toContain("copy-mode-line-numbers");
    expect(c37.options.server).toContain("terminal-overrides[0]");
    expect(parseShowOptions(readFixtureRaw("3.7").optionsGlobal)["prompt-cursor-colour"]).toBe("none");

    const c38 = (await fixtureCapabilities("3.8")).caps;
    expect(c38.probes.decrqss.cursorStyle).toBe(0);
    expect(c38.options.session).toContain("prompt-command-cursor-colour");
    expect(c38.options.session).toContain("status-format[0]");
    expect(c38.options.server).toContain("theme");
    expect(c38.options.server).toContain("dark-theme-black");
    expect(parseShowOptions(readFixtureRaw("3.8").optionsGlobal)["prompt-cursor-colour"]).toBe("");

    const unknownModeRaw: TmuxProbeRaw = {
      ...readFixtureRaw("3.7"),
      decrqm12ReplyHex: "1b5b3f31323b302479",
    };
    const unknownMode = deriveCapabilities(unknownModeRaw, (await fixtureCapabilities("3.7")).dict);
    expect(unknownMode.probes.decrqm12).toEqual({
      replied: true,
      blink: null,
      replyHex: "1b5b3f31323b302479",
    });
    expect(unknownMode.facets.decrqm_cursor_blink.supported).toBe(false);
  });

  test("move_table also derives from list-keys when dictionary lacks the table", async () => {
    const { raw, dict } = await fixtureCapabilities("3.4");
    expect(dict.hasMoveTable).toBe(false);
    const synthetic: TmuxProbeRaw = {
      ...raw,
      listKeys: `${raw.listKeys}bind-key -T move 1 move-pane -P top-left\n`,
    };
    const caps = deriveCapabilities(synthetic, dict);
    expect(caps.facets.move_table.supported).toBe(true);
    expect(caps.facets.move_table.evidence.join(" ")).toContain("-T move");

    const commandOnly: TmuxProbeRaw = {
      ...raw,
      listKeys: "bind-key -T prefix g switch-client -T move\n",
    };
    expect(deriveCapabilities(commandOnly, dict).facets.move_table.supported).toBe(false);
  });
});

describe("dictionary", () => {
  for (const version of ["3.4", "3.7", "3.8"] as const) {
    test(`tmux ${version} dictionary counts`, async () => {
      const dict = await parseDictionary(readFixtureRaw(version));
      const expected = EXPECTED_DICTIONARY[version];
      expect(dict.version).toBe(`tmux ${version}`);
      expect(dict.prefix).toBe("C-b");
      expect(dict.prefix2).toBeNull();
      expect(dict.bindings.length).toBe(expected.bindings);
      expect(dict.tables).toEqual(expected.tables);
      expect(dict.bindingErrors).toBe(0);
      expect(dict.issueCount).toBe(0);
      expect(dict.hasMoveTable).toBe(expected.hasMoveTable);
    });
  }

  test("prefix/prefix2 come from raw fields or optionsGlobal", async () => {
    const raw = readFixtureRaw("3.7");
    const fromRaw = await parseDictionary({
      ...raw,
      prefix: "prefix C-Space",
      prefix2: "prefix2 C-b",
    });
    expect(fromRaw.prefix).toBe("C-Space");
    expect(fromRaw.prefix2).toBe("C-b");

    const none = await parseDictionary({ ...raw, prefix: "None", prefix2: "None" });
    expect(none.prefix).toBeNull();
    expect(none.prefix2).toBeNull();

    const fromOptions = await parseDictionary({
      ...raw,
      prefix: null,
      prefix2: undefined,
      optionsGlobal: "prefix C-x\nprefix2 None\n",
    });
    expect(fromOptions.prefix).toBe("C-x");
    expect(fromOptions.prefix2).toBeNull();
  });

  test("resolves key sequences", async () => {
    const move = await resolveKeySequence(readFixtureRaw("3.8"), ["C-b", "g", "1"]);
    expect(move.status).toBe("complete");
    expect(move.table).toBe("move");
    expect(move.command).toContain("move-pane");
    expect(move.binding).toBeDefined();

    for (const version of ["3.4", "3.7"] as const) {
      const next = await resolveKeySequence(readFixtureRaw(version), ["C-b", "c"]);
      expect(next.status).toBe("complete");
      expect(next.table).toBe("prefix");
      expect(next.command).toBe("new-window");
    }

    const partial = await resolveKeySequence(readFixtureRaw("3.8"), ["C-b"]);
    expect(partial.status).toBe("partial");
    expect(partial.table).toBe("prefix");
    expect(partial.command).toBeNull();
  });
});

describe("option gating", () => {
  const opts = { cursorStyle: "block", cursorColour: "#ff8800" };

  test("3.4 skips prompt-cursor options and emits no invalid names", async () => {
    const { caps } = await fixtureCapabilities("3.4");
    const result = gateOptionLines(caps, opts);
    expect(result.lines).toEqual(["set -g cursor-style block", 'set -g cursor-colour "#ff8800"']);
    expect(result.lines.some((line) => line.includes("prompt-"))).toBe(false);
    expect(result.skipped.map((entry) => entry.name).sort()).toEqual([
      "prompt-command-cursor-colour",
      "prompt-command-cursor-style",
      "prompt-cursor-colour",
      "prompt-cursor-style",
    ]);
    for (const name of emittedOptionNames(result.lines)) {
      expect(
        optionExists(caps, name, "session") ||
          optionExists(caps, name, "window") ||
          optionExists(caps, name, "server"),
      ).toBe(true);
    }
  });

  test("3.7 emits prompt-cursor-* and skips prompt-command-cursor-colour", async () => {
    const { caps } = await fixtureCapabilities("3.7");
    const result = gateOptionLines(caps, opts);
    expect(result.lines).toContain("set -g cursor-style block");
    expect(result.lines).toContain('set -g cursor-colour "#ff8800"');
    expect(result.lines).toContain("set -g prompt-cursor-style block");
    expect(result.lines).toContain("set -g prompt-command-cursor-style block");
    expect(result.lines).toContain('set -g prompt-cursor-colour "#ff8800"');
    expect(result.lines).not.toContain('set -g prompt-command-cursor-colour "#ff8800"');
    expect(result.lines).not.toContain("set -g cursor-colour #ff8800");
    expect(result.skipped.map((entry) => entry.name)).toEqual(["prompt-command-cursor-colour"]);
    for (const name of emittedOptionNames(result.lines)) {
      expect(
        optionExists(caps, name, "session") ||
          optionExists(caps, name, "window") ||
          optionExists(caps, name, "server"),
      ).toBe(true);
    }
  });

  test("3.8 emits prompt-command-cursor-colour", async () => {
    const { caps } = await fixtureCapabilities("3.8");
    const result = gateOptionLines(caps, opts);
    expect(result.lines).toContain('set -g prompt-command-cursor-colour "#ff8800"');
    expect(result.skipped).toEqual([]);
    for (const name of emittedOptionNames(result.lines)) {
      expect(
        optionExists(caps, name, "session") ||
          optionExists(caps, name, "window") ||
          optionExists(caps, name, "server"),
      ).toBe(true);
    }
  });

  test("rejects invalid cursor values and accepts valid colour forms", async () => {
    const { caps } = await fixtureCapabilities("3.8");
    const badStyle = gateOptionLines(caps, { cursorStyle: "bogus" });
    expect(badStyle.lines).toEqual([]);
    expect(badStyle.skipped.map((entry) => entry.name)).toEqual(["cursor-style"]);

    for (const bad of ["", "none", "#12345", "#gggggg", "colour256", "block"]) {
      const result = gateOptionLines(caps, { cursorColour: bad });
      expect(result.lines).toEqual([]);
      expect(result.skipped.map((entry) => entry.name)).toEqual(["cursor-colour"]);
    }

    for (const good of ["red", "brightred", "colour196", "#AABBCC", "default", "terminal"]) {
      const result = gateOptionLines(caps, { cursorColour: good });
      const expected = good.startsWith("#") ? `"${good}"` : good;
      expect(result.lines[0]).toBe(`set -g cursor-colour ${expected}`);
    }
  });

  test("optionExists checks the requested scope and array base names", async () => {
    const { caps } = await fixtureCapabilities("3.7");
    expect(optionExists(caps, "prompt-cursor-style", "session")).toBe(true);
    expect(optionExists(caps, "prompt-cursor-style", "window")).toBe(false);
    expect(optionExists(caps, "copy-mode-line-numbers", "window")).toBe(true);
    expect(optionExists(caps, "copy-mode-line-numbers", "session")).toBe(false);
    expect(optionExists(caps, "terminal-overrides", "server")).toBe(true);
    expect(optionExists(caps, "status-format", "session")).toBe(true);
    expect(optionExists(caps, "no-such-option", "server")).toBe(false);
  });
});

describe("live probe", () => {
  test("rejects a TMUX_TMPDIR path over the 90-byte limit", async () => {
    const tempDir = join(liveTempDir(), "x".repeat(60));
    await expect(probeTmux(BIN_34, { tempDir })).rejects.toThrow(/90-byte limit/);
  });

  test.skipIf(!existsSync(BIN_34))("tmux 3.4 isolated probe", async () => {
    const tempDir = liveTempDir();
    const before = readdirSync(tempDir);
    const { raw, cleaned } = await probeTmux(BIN_34, { tempDir });
    expect(cleaned).toBe(true);
    expectRawMatchesFixture(raw, "3.4");
    expect(raw.version).toBe("tmux 3.4");
    expect(raw.decrqssReplyHex).toBe("");
    expect(raw.decrqm12ReplyHex).toBe("");
    const dict = await parseDictionary(raw);
    expect(dict.bindings.length).toBe(260);
    expect(dict.tables).toEqual(EXPECTED_DICTIONARY["3.4"].tables);
    expect(dict.bindingErrors).toBe(0);
    const caps = deriveCapabilities(raw, dict);
    expect(caps.facets.cursor_query.supported).toBe(false);
    expect(caps.facets.decrqm_cursor_blink.supported).toBe(false);
    expect(caps.facets.prompt_cursor_options.supported).toBe(false);
    expect(caps.facets.floating_panes.supported).toBe(false);
    expect(caps.facets.copy_mode_line_numbers.supported).toBe(false);
    expect(caps.facets.move_table.supported).toBe(false);
    expect(caps.facets.theme_colors.supported).toBe(false);
    expect(caps.facets.mouse_default_on.supported).toBe(false);
    const after = readdirSync(tempDir);
    expect(after).toEqual(before);
  });

  test.skipIf(!existsSync(BIN_37))("tmux 3.7 isolated probe", async () => {
    const tempDir = liveTempDir();
    const before = readdirSync(tempDir);
    const { raw, cleaned } = await probeTmux(BIN_37, { tempDir });
    expect(cleaned).toBe(true);
    expectRawMatchesFixture(raw, "3.7");
    expect(raw.version).toBe("tmux 3.7");
    expect(raw.decrqssReplyHex).toBe("1b5031247220713020711b5c");
    expect(raw.decrqm12ReplyHex).toBe("1b5b3f31323b322479");
    const dict = await parseDictionary(raw);
    expect(dict.bindings.length).toBe(275);
    expect(dict.tables).toEqual(EXPECTED_DICTIONARY["3.7"].tables);
    expect(dict.bindingErrors).toBe(0);
    const caps = deriveCapabilities(raw, dict);
    expect(caps.probes.decrqss).toEqual({
      replied: true,
      cursorStyle: 0,
      replyHex: "1b5031247220713020711b5c",
    });
    expect(caps.probes.decrqm12).toEqual({
      replied: true,
      blink: "steady",
      replyHex: "1b5b3f31323b322479",
    });
    expect(caps.facets.cursor_query.supported).toBe(true);
    expect(caps.facets.decrqm_cursor_blink.supported).toBe(true);
    expect(caps.facets.prompt_cursor_options.supported).toBe(true);
    expect(caps.facets.prompt_command_cursor_colour.supported).toBe(false);
    expect(caps.facets.floating_panes.supported).toBe(true);
    expect(caps.facets.copy_mode_line_numbers.supported).toBe(true);
    expect(caps.facets.move_table.supported).toBe(false);
    expect(caps.facets.extended_keys_format.supported).toBe(true);
    expect(caps.facets.theme_colors.supported).toBe(false);
    expect(caps.facets.mouse_default_on.supported).toBe(false);
    const after = readdirSync(tempDir);
    expect(after).toEqual(before);
  });

  test.skipIf(!existsSync(HOST_TMUX))("tmux 3.8 host isolated probe", async () => {
    const tempDir = liveTempDir();
    const before = readdirSync(tempDir);
    const { raw, cleaned } = await probeTmux(HOST_TMUX, { tempDir });
    expect(cleaned).toBe(true);
    expectRawMatchesFixture(raw, "3.8");
    expect(raw.version).toBe("tmux 3.8");
    expect(raw.decrqssReplyHex).toBe("1b5031247220713020711b5c");
    expect(raw.decrqm12ReplyHex).toBe("1b5b3f31323b322479");
    const dict = await parseDictionary(raw);
    expect(dict.bindings.length).toBe(308);
    expect(dict.tables).toEqual(EXPECTED_DICTIONARY["3.8"].tables);
    expect(dict.bindingErrors).toBe(0);
    const caps = deriveCapabilities(raw, dict);
    expect(caps.probes.decrqss.cursorStyle).toBe(0);
    expect(caps.probes.decrqm12.blink).toBe("steady");
    expect(caps.facets.prompt_cursor_options.supported).toBe(true);
    expect(caps.facets.prompt_command_cursor_colour.supported).toBe(true);
    expect(caps.facets.floating_panes.supported).toBe(true);
    expect(caps.facets.copy_mode_line_numbers.supported).toBe(true);
    expect(caps.facets.move_table.supported).toBe(true);
    expect(caps.facets.mouse_default_on.supported).toBe(true);
    const after = readdirSync(tempDir);
    expect(after).toEqual(before);
  });
});
