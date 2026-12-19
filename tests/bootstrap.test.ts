import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TMUX_FACET_NAMES } from "../src/contracts.ts";
import type { BindingPlan, BindingSummary, DictionarySummary, TmuxCapabilities } from "../src/contracts.ts";
import { parseDictionary, readFixtureRaw } from "../src/tmux/index.ts";
import { applyConfigToServer, normalizeBindingKey, planBindings, renderConfig } from "../src/bootstrap/index.ts";

type FixtureVersion = "3.4" | "3.7" | "3.8";
const FIXTURE_VERSIONS: readonly FixtureVersion[] = ["3.4", "3.7", "3.8"];
const FIXTURE_BINDING_COUNTS: Record<FixtureVersion, number> = { "3.4": 260, "3.7": 275, "3.8": 308 };
const fixtureDictionaryCache = new Map<FixtureVersion, Promise<DictionarySummary>>();

function fixtureDictionary(version: FixtureVersion): Promise<DictionarySummary> {
  let cached = fixtureDictionaryCache.get(version);
  if (cached === undefined) {
    cached = parseDictionary(readFixtureRaw(version));
    fixtureDictionaryCache.set(version, cached);
  }
  return cached;
}

function prefixLine(plan: BindingPlan): string | undefined {
  return plan.lines.find((line) => line.startsWith("bind-key -T prefix "));
}

function prefixLineToken(line: string): string {
  const start = "bind-key -T prefix ".length;
  const end = line.lastIndexOf(" switch-client -T ");
  return line.slice(start, end);
}

function envBin(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  return value !== "" && existsSync(value) ? value : "";
}

const LIVE_BIN_ENV: Record<"3.4" | "3.7", string> = {
  "3.4": "BETTERMUX_TMUX_34_BIN",
  "3.7": "BETTERMUX_TMUX_37_BIN",
};
const LIVE_BINS = [
  {
    version: "3.4",
    major: 3,
    minor: 4,
    path: envBin(LIVE_BIN_ENV["3.4"]),
  },
  {
    version: "3.7",
    major: 3,
    minor: 7,
    path: envBin(LIVE_BIN_ENV["3.7"]),
  },
].filter((entry) => entry.path !== "");

function testTempBase(): string {
  const configured = process.env.BETTERMUX_TEST_TMPDIR?.trim();
  if (configured !== undefined && configured !== "") return configured;
  return process.env.TMPDIR?.trim() || tmpdir();
}

function makeTempDir(prefix: string): string {
  const base = testTempBase();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

const ENTRY_CANDIDATES = [
  "b",
  "a",
  "e",
  "u",
  "y",
  "g",
  "r",
  "t",
  "w",
  "s",
  "d",
  "f",
  "h",
  "j",
  "k",
  "l",
  "n",
  "p",
  "z",
  "x",
  "c",
  "v",
  "q",
  "B",
  "U",
  "Y",
  "E",
];

function prefixBinding(key: string, command = `bound-${key}`): BindingSummary {
  return { table: "prefix", key, canonicalKey: null, command, repeat: false };
}

function makeDictionary(bindings: BindingSummary[]): DictionarySummary {
  const tables: Record<string, number> = {};
  for (const binding of bindings) {
    tables[binding.table] = (tables[binding.table] ?? 0) + 1;
  }
  return {
    version: "test",
    prefix: "C-Space",
    prefix2: "C-b",
    bindings,
    tables,
    bindingErrors: 0,
    issueCount: 0,
    hasMoveTable: false,
  };
}

function tmuxEnv(tmpdir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.TMUX;
  delete env.TMUX_PANE;
  env.TMUX_TMPDIR = tmpdir;
  return env;
}

async function withScratch<T>(
  label: string,
  fn: (ctx: { tmpdir: string; uid: number; tmuxDir: string; socket: string; socketFile: string }) => Promise<T>,
): Promise<T> {
  const tmpdir = makeTempDir(`${label}-`);
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const tmuxDir = join(tmpdir, `tmux-${uid}`);
  const socket = `bm-${process.pid.toString(36)}${randomBytes(2).toString("hex")}`;
  try {
    return await fn({ tmpdir, uid, tmuxDir, socket, socketFile: join(tmuxDir, socket) });
  } finally {
    rmSync(tmpdir, { recursive: true, force: true });
  }
}

function expectScratchCleaned(ctx: { tmpdir: string; tmuxDir: string; socketFile: string }): void {
  expect(existsSync(ctx.socketFile)).toBe(false);
  expect(existsSync(ctx.tmuxDir)).toBe(false);
  expect(readdirSync(ctx.tmpdir)).toEqual([]);
}

function makeCapabilities(
  version: { raw: string; major: number; minor: number; patch: number },
  supported: boolean,
  dictionary: DictionarySummary = makeDictionary([]),
): TmuxCapabilities {
  const facets = Object.fromEntries(
    TMUX_FACET_NAMES.map((name) => [name, { supported, evidence: [] as string[] }]),
  ) as TmuxCapabilities["facets"];
  return {
    tmux: { version, bin: null },
    facets,
    options: { session: [], window: [], server: [] },
    commands: [],
    dictionary,
    probes: {
      decrqss: supported
        ? { replied: true, cursorStyle: 0, replyHex: "1b5031247220713020711b5c" }
        : { replied: false, cursorStyle: null, replyHex: "" },
      decrqm12: supported
        ? { replied: true, blink: "steady", replyHex: "1b5b3f31323b322479" }
        : { replied: false, blink: null, replyHex: "" },
    },
  };
}

describe("normalizeBindingKey", () => {
  test("canonicalizes modifier order and strips surrounding quotes", () => {
    expect(normalizeBindingKey("M-C-b")).toBe("C-M-b");
    expect(normalizeBindingKey("S-C-Tab")).toBe("C-S-Tab");
    expect(normalizeBindingKey("M-S-C-x")).toBe("C-M-S-x");
    expect(normalizeBindingKey("C-M-S-Left")).toBe("C-M-S-Left");
    expect(normalizeBindingKey('"M-;"')).toBe("M-;");
    expect(normalizeBindingKey("C-Space")).toBe("C-Space");
    expect(normalizeBindingKey("C-@")).toBe("C-@");
    expect(normalizeBindingKey("B")).toBe("B");
    expect(normalizeBindingKey("b")).toBe("b");
    expect(normalizeBindingKey("  b  ")).toBe("b");
  });

  test("accepts lowercase modifiers and folds duplicates while preserving base case", () => {
    expect(normalizeBindingKey("c-b")).toBe("C-b");
    expect(normalizeBindingKey("c-B")).toBe("C-B");
    expect(normalizeBindingKey("m-c-b")).toBe("C-M-b");
    expect(normalizeBindingKey("s-c-b")).toBe("C-S-b");
    expect(normalizeBindingKey("s-m-c-b")).toBe("C-M-S-b");
    expect(normalizeBindingKey("c-c-b")).toBe("C-b");
    expect(normalizeBindingKey("M-M-b")).toBe("M-b");
    expect(normalizeBindingKey("S-S-b")).toBe("S-b");
  });

  test("folds caret notation into canonical control keys", () => {
    expect(normalizeBindingKey("^b")).toBe("C-b");
    expect(normalizeBindingKey("^B")).toBe("C-b");
    expect(normalizeBindingKey("^C-b")).toBe("C-b");
    expect(normalizeBindingKey("^c-b")).toBe("C-b");
    expect(normalizeBindingKey("^M-b")).toBe("C-M-b");
    expect(normalizeBindingKey("^@")).toBe("C-@");
    expect(normalizeBindingKey("^[")).toBe("C-[");
    expect(normalizeBindingKey("^?")).toBe("C-?");
    expect(normalizeBindingKey("^")).toBe("^");
  });

  test("decodes config escapes and distinguishes quoted/escaped space from raw 0x20", () => {
    expect(normalizeBindingKey("\\;")).toBe(";");
    expect(normalizeBindingKey("\\{")).toBe("{");
    expect(normalizeBindingKey("\\~")).toBe("~");
    expect(normalizeBindingKey("\\#")).toBe("#");
    expect(normalizeBindingKey('\\"')).toBe('"');
    expect(normalizeBindingKey("\\\\")).toBe("\\");
    expect(normalizeBindingKey("\\")).toBe("\\");
    expect(normalizeBindingKey("\\142")).toBe("b");
    expect(normalizeBindingKey("\\u0062")).toBe("b");
    expect(normalizeBindingKey("\\U00000062")).toBe("b");
    expect(normalizeBindingKey("\\\\142")).toBe("\\142");

    expect(normalizeBindingKey('" "')).toBe("Space");
    expect(normalizeBindingKey("' '")).toBe("Space");
    expect(normalizeBindingKey("\\ ")).toBe("Space");
    expect(normalizeBindingKey('"\\ "')).toBe("Space");
    expect(normalizeBindingKey("\\040")).toBe("Space");
    expect(normalizeBindingKey("Space")).toBe("Space");
    expect(normalizeBindingKey("0x20")).toBe("0x20");
    expect(normalizeBindingKey(" ")).not.toBe("Space");
    expect(normalizeBindingKey(" ")).toBe("");
    expect(normalizeBindingKey('""')).toBe("");
  });

  test("matches canonicalKey for every fixture binding across tmux 3.4/3.7/3.8", async () => {
    let total = 0;
    for (const version of FIXTURE_VERSIONS) {
      const dictionary = await fixtureDictionary(version);
      expect(dictionary.bindings.length).toBe(FIXTURE_BINDING_COUNTS[version]);
      const mismatches = dictionary.bindings.filter(
        (binding) => normalizeBindingKey(binding.key) !== binding.canonicalKey,
      );
      expect(mismatches).toEqual([]);
      total += dictionary.bindings.length;
    }
    expect(total).toBe(843);
  });
});

describe("planBindings", () => {
  test("picks the next free candidate and emits table + prefix lines", () => {
    const dictionary = makeDictionary([
      prefixBinding("b", "new-window"),
      prefixBinding('"C-Space"', "send-prefix"),
    ]);
    const plan = planBindings(dictionary);
    expect(plan.tableName).toBe("bettermux");
    expect(plan.entryKey).toBe("a");
    expect(plan.conflicts).toEqual([]);
    expect(plan.skipped).toEqual([]);
    expect(plan.lines[0]).toMatch(/^#/);
    expect(plan.lines[0]).toContain("free");
    expect(plan.lines[0]).toContain("-r");
    expect(plan.lines).toContain("unbind-key -a -q -T bettermux");
    expect(plan.lines).toContain("bind-key -T bettermux c new-window");
    expect(plan.lines).toContain('bind-key -T bettermux z "resize-pane -Z"');
    expect(plan.lines).toContain("bind-key -T bettermux v \"split-window -h\"");
    expect(plan.lines).toContain('bind-key -T bettermux r "display-message \\"bettermux\\""');
    expect(plan.lines).toContain('bind-key -T bettermux q "switch-client -T root"');
    expect(plan.lines).toContain('bind-key -T bettermux Escape "switch-client -T root"');
    expect(plan.lines).toContain("bind-key -T prefix a switch-client -T bettermux");
  });

  test("honors prefix canonicalKey and ignores non-prefix tables", () => {
    const dictionary = makeDictionary([
      { table: "prefix", key: "opaque-key", canonicalKey: "b", command: "existing", repeat: false },
      { table: "root", key: "a", canonicalKey: "a", command: "root-only", repeat: false },
    ]);
    const plan = planBindings(dictionary);
    expect(plan.entryKey).toBe("a");
    expect(plan.conflicts).toEqual([]);
  });

  test("records explicit entryKey conflict and falls back to the next free candidate", () => {
    const dictionary = makeDictionary([
      prefixBinding("b", "new-window"),
      prefixBinding("a", "select-pane -L"),
    ]);
    const plan = planBindings(dictionary, { entryKey: "b", tableName: "bm" });
    expect(plan.tableName).toBe("bm");
    expect(plan.entryKey).toBe("e");
    expect(plan.conflicts).toEqual([{ key: "b", command: "new-window" }]);
    expect(plan.lines).toContain("unbind-key -a -q -T bm");
    expect(plan.lines).toContain("bind-key -T prefix e switch-client -T bm");
    expect(plan.lines.some((line) => line.startsWith("bind-key -T prefix b "))).toBe(false);
  });

  test("uses a free explicit entryKey without conflict", () => {
    const dictionary = makeDictionary([prefixBinding("b", "new-window")]);
    const plan = planBindings(dictionary, { entryKey: "B" });
    expect(plan.entryKey).toBe("B");
    expect(plan.conflicts).toEqual([]);
    expect(plan.lines).toContain("bind-key -T prefix B switch-client -T bettermux");
  });

  test("records a skip and emits no prefix binding when no candidate is free", () => {
    const dictionary = makeDictionary(ENTRY_CANDIDATES.map((key) => prefixBinding(key)));
    const plan = planBindings(dictionary, { entryKey: "b" });
    expect(plan.entryKey).toBe("");
    expect(plan.conflicts).toEqual([{ key: "b", command: "bound-b" }]);
    expect(plan.skipped).toEqual([
      { key: "b", reason: "no free prefix-table candidate key available" },
    ]);
    expect(plan.lines.some((line) => line.startsWith("bind-key -T prefix"))).toBe(false);
    expect(plan.lines).toContain("unbind-key -a -q -T bettermux");
    expect(plan.lines[0]).toContain("no free");
  });

  test("custom bindings replace defaults and support repeat", () => {
    const plan = planBindings(makeDictionary([]), {
      bindings: [
        { key: "g", command: "select-pane -L" },
        { key: "Q", command: "kill-window", repeat: true },
        { key: "s", command: "resize-pane -L 2" },
      ],
    });
    expect(plan.entryKey).toBe("b");
    expect(plan.lines).toContain('bind-key -T bettermux g "select-pane -L"');
    expect(plan.lines).toContain("bind-key -r -T bettermux Q kill-window");
    expect(plan.lines).toContain('bind-key -T bettermux s "resize-pane -L 2"');
    expect(plan.lines.some((line) => line.includes("new-window"))).toBe(false);
    expect(plan.lines.some((line) => line.includes("bind-key -T bettermux c "))).toBe(false);
  });

  test("escapes keys containing tmux config metacharacters with backslashes", () => {
    const plan = planBindings(makeDictionary([]), {
      entryKey: ";",
      bindings: [
        { key: ";", command: "display-message semi" },
        { key: "#", command: "display-message hash" },
        { key: "\\142", command: "display-message b" },
        { key: "~", command: "display-message tilde" },
        { key: "\\", command: "display-message slash" },
        { key: '" "', command: "display-message space" },
      ],
    });
    expect(plan.entryKey).toBe(";");
    expect(plan.conflicts).toEqual([]);
    expect(plan.lines).toContain('bind-key -T bettermux \\; "display-message semi"');
    expect(plan.lines).toContain('bind-key -T bettermux \\# "display-message hash"');
    expect(plan.lines).toContain('bind-key -T bettermux b "display-message b"');
    expect(plan.lines).toContain('bind-key -T bettermux \\~ "display-message tilde"');
    expect(plan.lines).toContain('bind-key -T bettermux \\\\ "display-message slash"');
    expect(plan.lines).toContain('bind-key -T bettermux Space "display-message space"');
    expect(plan.lines).toContain("bind-key -T prefix \\; switch-client -T bettermux");
    expect(plan.lines.some((line) => line.includes('""'))).toBe(false);
  });

  test("matches the same default plan against real tmux 3.4/3.7/3.8 fixtures", async () => {
    const defaultLines: string[][] = [];
    for (const version of FIXTURE_VERSIONS) {
      const dictionary = await fixtureDictionary(version);
      const plan = planBindings(dictionary);
      expect(plan.entryKey).toBe("b");
      expect(plan.tableName).toBe("bettermux");
      expect(plan.conflicts).toEqual([]);
      expect(plan.skipped).toEqual([]);
      const tableLines = plan.lines.filter((line) => line.startsWith("bind-key -T bettermux "));
      expect(tableLines.length).toBe(11);
      expect(plan.lines).toContain("bind-key -T bettermux \\[ copy-mode");
      expect(prefixLine(plan)).toBe("bind-key -T prefix b switch-client -T bettermux");
      expect(plan.lines.length).toBe(14);
      defaultLines.push(plan.lines);
    }
    expect(defaultLines[1]).toEqual(defaultLines[0]);
    expect(defaultLines[2]).toEqual(defaultLines[0]);
  });

  test("resolves requested entry keys and conflicts against real fixtures", async () => {
    for (const version of FIXTURE_VERSIONS) {
      const dictionary = await fixtureDictionary(version);

      const gPlan = planBindings(dictionary, { entryKey: "g" });
      if (version === "3.8") {
        expect(gPlan.entryKey).toBe("b");
        expect(gPlan.conflicts).toEqual([{ key: "g", command: "switch-client -T move" }]);
      } else {
        expect(gPlan.entryKey).toBe("g");
        expect(gPlan.conflicts).toEqual([]);
      }
      expect(prefixLine(gPlan)).toBe(`bind-key -T prefix ${gPlan.entryKey} switch-client -T bettermux`);

      const cPlan = planBindings(dictionary, { entryKey: "c" });
      expect(cPlan.entryKey).toBe("b");
      expect(cPlan.conflicts).toEqual([{ key: "c", command: "new-window" }]);

      const spacePlan = planBindings(dictionary, { entryKey: '" "' });
      expect(spacePlan.entryKey).toBe("b");
      expect(spacePlan.conflicts).toEqual([{ key: "Space", command: "next-layout" }]);
      expect(prefixLine(spacePlan)).toBe("bind-key -T prefix b switch-client -T bettermux");
      expect(spacePlan.lines.some((line) => line.startsWith('bind-key -T prefix ""'))).toBe(false);

      for (const requested of ["c-b", "^b"]) {
        const ctrlPlan = planBindings(dictionary, { entryKey: requested });
        expect(ctrlPlan.entryKey).toBe("b");
        expect(ctrlPlan.conflicts).toEqual([{ key: "C-b", command: "send-prefix" }]);
      }

      const semiPlan = planBindings(dictionary, { entryKey: "\\;" });
      expect(semiPlan.entryKey).toBe("b");
      expect(semiPlan.conflicts).toEqual([{ key: ";", command: "last-pane" }]);

      const octalBPlan = planBindings(dictionary, { entryKey: "\\142" });
      expect(octalBPlan.entryKey).toBe("b");
      expect(octalBPlan.conflicts).toEqual([]);
    }
  });

  test("normalizes requested m-c-b, octal and raw 0x20 keys against synthetic dictionaries", () => {
    const ctrlMeta = makeDictionary([
      { table: "prefix", key: "M-C-b", canonicalKey: "C-M-b", command: "existing", repeat: false },
    ]);
    const metaPlan = planBindings(ctrlMeta, { entryKey: "m-c-b" });
    expect(metaPlan.entryKey).toBe("b");
    expect(metaPlan.conflicts).toEqual([{ key: "C-M-b", command: "existing" }]);

    const bOccupied = makeDictionary([prefixBinding("b", "new-window")]);
    const octalPlan = planBindings(bOccupied, { entryKey: "\\142" });
    expect(octalPlan.entryKey).toBe("a");
    expect(octalPlan.conflicts).toEqual([{ key: "b", command: "new-window" }]);

    const unicodeSpace = makeDictionary([
      { table: "prefix", key: " ", canonicalKey: "0x20", command: "unicode-space", repeat: false },
    ]);
    const quotedSpace = planBindings(unicodeSpace, { entryKey: '" "' });
    expect(quotedSpace.entryKey).toBe("Space");
    expect(quotedSpace.conflicts).toEqual([]);
    const hexSpace = planBindings(unicodeSpace, { entryKey: "0x20" });
    expect(hexSpace.entryKey).toBe("b");
    expect(hexSpace.conflicts).toEqual([{ key: "0x20", command: "unicode-space" }]);
  });

  test("falls back cleanly when a requested entry key normalizes to empty", () => {
    for (const entryKey of ['""', " "]) {
      const plan = planBindings(makeDictionary([]), { entryKey });
      expect(plan.entryKey).toBe("b");
      expect(plan.conflicts).toEqual([]);
      expect(plan.skipped).toEqual([]);
      expect(prefixLine(plan)).toBe("bind-key -T prefix b switch-client -T bettermux");
      expect(plan.lines.some((line) => line.startsWith('bind-key -T prefix ""'))).toBe(false);
    }

    const blocked = planBindings(
      makeDictionary(ENTRY_CANDIDATES.map((key) => prefixBinding(key))),
      { entryKey: '""' },
    );
    expect(blocked.entryKey).toBe("");
    expect(prefixLine(blocked)).toBeUndefined();
    expect(blocked.skipped).toEqual([
      { key: "entryKey", reason: "no free prefix-table candidate key available" },
    ]);
  });

  test("emits tmux-valid escaped tokens for edge entry keys", async () => {
    const expectedOnEmpty: [string, string][] = [
      ["\\", "\\\\"],
      ["\\;", "\\;"],
      ["~", "\\~"],
      ["{", "\\{"],
      ["}", "\\}"],
      ['" "', "Space"],
      ["c-b", "C-b"],
      ["^b", "C-b"],
      ["\\142", "b"],
    ];
    const assertLexicalToken = (token: string | undefined) => {
      expect(token).toBeDefined();
      expect(token).not.toBe("");
      expect(token).not.toBe('""');
      expect(token!.startsWith(" ")).toBe(false);
      expect(token!.endsWith(" ")).toBe(false);
      let trailing = 0;
      for (let i = token!.length - 1; i >= 0 && token![i] === "\\"; i -= 1) trailing += 1;
      expect(trailing % 2).toBe(0);
    };

    const emptyDictionary = makeDictionary([]);
    for (const [entryKey, expectedToken] of expectedOnEmpty) {
      const plan = planBindings(emptyDictionary, { entryKey });
      expect(plan.entryKey).toBe(normalizeBindingKey(entryKey));
      expect(plan.conflicts).toEqual([]);
      const line = prefixLine(plan);
      expect(line).toBe(`bind-key -T prefix ${expectedToken} switch-client -T bettermux`);
      assertLexicalToken(line === undefined ? undefined : prefixLineToken(line));
    }

    for (const version of FIXTURE_VERSIONS) {
      const dictionary = await fixtureDictionary(version);
      for (const [entryKey] of expectedOnEmpty) {
        const plan = planBindings(dictionary, { entryKey });
        const line = prefixLine(plan);
        expect(line).toBeDefined();
        assertLexicalToken(prefixLineToken(line!));
        expect(plan.lines.some((candidate) => /^bind-key\s+(?:-r\s+)?-T\s+\S+\s+\s/.test(candidate))).toBe(false);
      }
    }
  });

  test("falls back safely for reserved or invalid table names", () => {
    const reserved = planBindings(makeDictionary([]), { tableName: "prefix" });
    expect(reserved.tableName).toBe("bettermux");
    expect(reserved.lines).toContain("unbind-key -a -q -T bettermux");
    expect(reserved.lines.some((line) => line.startsWith("unbind-key") && line.includes("prefix"))).toBe(false);
    expect(reserved.skipped).toEqual([
      { key: "tableName", reason: 'invalid or reserved table name "prefix"; using "bettermux"' },
    ]);

    const invalid = planBindings(makeDictionary([]), { tableName: "bad table" });
    expect(invalid.tableName).toBe("bettermux");
    expect(invalid.skipped[0]?.key).toBe("tableName");
  });
});

describe("renderConfig", () => {
  test("assembles header, option, theme and binding lines deterministically", () => {
    const dictionary = makeDictionary([prefixBinding("b", "new-window")]);
    const caps = makeCapabilities(
      { raw: "tmux 3.7", major: 3, minor: 7, patch: 0 },
      true,
      dictionary,
    );
    const input = {
      capabilities: caps,
      dictionary,
      optionLines: ["set -g status-style bg=colour234,fg=colour250"],
      themeLines: ["set -g pane-active-border-style fg=colour39"],
    };
    const first = renderConfig(input);
    const second = renderConfig(input);
    expect(first.conf).toBe(second.conf);
    expect(first.conf).toBe(`${first.lines.join("\n")}\n`);
    expect(first.conf.endsWith("\n")).toBe(true);
    expect(first.conf.endsWith("\n\n")).toBe(false);
    expect(first.lines[0]).toBe(
      `# bettermux config — generated for tmux 3.7 (${Object.keys(caps.facets)
        .sort()
        .map((name) => `${name}=on`)
        .join(", ")})`,
    );
    expect(first.lines[1]).toContain("query=yes");
    expect(first.lines[1]).toContain("blink=steady");
    const optionIndex = first.conf.indexOf("set -g status-style bg=colour234,fg=colour250");
    const themeIndex = first.conf.indexOf("set -g pane-active-border-style fg=colour39");
    const bindIndex = first.conf.indexOf("unbind-key -a -q -T bettermux");
    expect(optionIndex).toBeGreaterThan(0);
    expect(themeIndex).toBeGreaterThan(optionIndex);
    expect(bindIndex).toBeGreaterThan(themeIndex);
    expect(first.conf).toContain("bind-key -T prefix a switch-client -T bettermux");
    expect(first.conflicts).toEqual([]);
    expect(first.skipped).toEqual([]);
  });

  test("reports missing option/theme lines as skipped but trusts explicitly empty arrays", () => {
    const dictionary = makeDictionary([]);
    const caps = makeCapabilities(
      { raw: "tmux 3.4", major: 3, minor: 4, patch: 0 },
      false,
      dictionary,
    );
    const missing = renderConfig({ capabilities: caps, dictionary });
    expect(missing.lines[0]).toContain("generated for tmux 3.4");
    expect(missing.lines[0]).toContain("cursor_query=off");
    expect(missing.lines[1]).toContain("cursorStyle=none");
    expect(missing.skipped).toEqual([
      { name: "options", reason: "not supplied" },
      { name: "theme", reason: "not supplied" },
    ]);

    const suppliedEmpty = renderConfig({
      capabilities: caps,
      dictionary,
      optionLines: [],
      themeLines: [],
    });
    expect(suppliedEmpty.skipped).toEqual([]);
  });

  test("passes binding conflicts and binding skips through", () => {
    const caps = makeCapabilities({ raw: "tmux 3.7", major: 3, minor: 7, patch: 0 }, true);
    const conflictDictionary = makeDictionary([prefixBinding("b", "new-window")]);
    const conflicted = renderConfig({
      capabilities: caps,
      dictionary: conflictDictionary,
      entryKey: "b",
      optionLines: [],
      themeLines: [],
    });
    expect(conflicted.conflicts).toEqual([{ key: "b", command: "new-window" }]);
    expect(conflicted.conf.includes("bind-key -T prefix a switch-client -T bettermux")).toBe(true);

    const fullDictionary = makeDictionary(ENTRY_CANDIDATES.map((key) => prefixBinding(key)));
    const blocked = renderConfig({
      capabilities: caps,
      dictionary: fullDictionary,
      optionLines: [],
      themeLines: [],
    });
    expect(blocked.skipped).toEqual([
      { name: "entryKey", reason: "no free prefix-table candidate key available" },
    ]);
    expect(blocked.conf.includes("bind-key -T prefix")).toBe(false);
  });
});

describe("applyConfigToServer validation", () => {
  test("rejects invalid socket, relative tmpdir, over-long socket path, and missing bin", async () => {
    const tmpdir = makeTempDir("invalid-");
    try {
      const badSocket = await applyConfigToServer({
        bin: "tmux",
        socket: "bad/name",
        tmpdir,
        conf: "unbind-key -a -q -T bettermux\n",
      });
      expect(badSocket.ok).toBe(false);
      expect(badSocket.applied).toEqual([]);
      expect(badSocket.errors.join("\n")).toContain("invalid socket name");

      const tooLong = await applyConfigToServer({
        bin: "tmux",
        socket: "s".repeat(80),
        tmpdir,
        conf: "unbind-key -a -q -T bettermux\n",
      });
      expect(tooLong.ok).toBe(false);
      expect(tooLong.errors.join("\n")).toContain("socket path too long");

      const relativeTmp = await applyConfigToServer({
        bin: "tmux",
        socket: "bmvalid",
        tmpdir: "relative/tmp",
        conf: "",
      });
      expect(relativeTmp.ok).toBe(false);
      expect(relativeTmp.errors.join("\n")).toContain("absolute");

      const missingBin = await applyConfigToServer({
        bin: "/nonexistent/tmux-bin",
        socket: "bmvalid",
        tmpdir,
        conf: "",
      });
      expect(missingBin.ok).toBe(false);
      expect(missingBin.errors.join("\n")).toContain("invalid bin");
      expect(readdirSync(tmpdir)).toEqual([]);
    } finally {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });

  test("rejects a pre-existing socket without touching it", async () => {
    const tmpdir = makeTempDir("occupied-");
    const socket = "bmoccupied";
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const socketFile = join(tmpdir, `tmux-${uid}`, socket);
    mkdirSync(join(tmpdir, `tmux-${uid}`), { recursive: true });
    writeFileSync(socketFile, "dummy");
    try {
      const result = await applyConfigToServer({
        bin: "tmux",
        socket,
        tmpdir,
        conf: "unbind-key -a -q -T bettermux\n",
      });
      expect(result.ok).toBe(false);
      expect(result.applied).toEqual([]);
      expect(result.errors.join("\n")).toContain("socket already in use");
      expect(readFileSync(socketFile, "utf8")).toBe("dummy");
    } finally {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });
});

const configuredLiveVersions = new Set(LIVE_BINS.map((entry) => entry.version));
for (const missing of ["3.4", "3.7"] as const) {
  if (!configuredLiveVersions.has(missing)) {
    test.skip(
      `applyConfigToServer live tmux ${missing} (set ${LIVE_BIN_ENV[missing]} to enable)`,
      () => {},
    );
  }
}

for (const entry of LIVE_BINS) {
  test(`applyConfigToServer applies and verifies config on tmux ${entry.version}`, async () => {
    const tmpdir = makeTempDir(`l${entry.version.replace(".", "")}-`);
    const socket = `b${entry.version.replace(".", "")}-${process.pid}`;
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const socketFile = join(tmpdir, `tmux-${uid}`, socket);
    try {
      const dictionary = makeDictionary([
        prefixBinding("b", "new-window"),
        prefixBinding("C-Space", "send-prefix"),
      ]);
      const caps = makeCapabilities(
        { raw: `tmux ${entry.version}`, major: entry.major, minor: entry.minor, patch: 0 },
        entry.version !== "3.4",
        dictionary,
      );
      const rendered = renderConfig({
        capabilities: caps,
        dictionary,
        optionLines: ["set -g status-style bg=colour234,fg=colour250"],
        themeLines: ["set -g pane-active-border-style fg=colour39"],
      });
      expect(rendered.conf).toContain("unbind-key -a -q -T bettermux");
      expect(rendered.conf).toContain("bind-key -T prefix a switch-client -T bettermux");

      const result = await applyConfigToServer({
        bin: entry.path,
        socket,
        tmpdir,
        conf: rendered.conf,
        timeoutMs: 8000,
      });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.applied.length).toBe(11);
      expect(result.applied).toContain("c");
      expect(result.applied).toContain("z");
      expect(result.applied).toContain("Escape");

      expect(existsSync(socketFile)).toBe(false);
      expect(existsSync(join(tmpdir, `tmux-${uid}`))).toBe(false);
      expect(readdirSync(tmpdir)).toEqual([]);

      const probe = spawnSync(entry.path, ["-L", socket, "has-session"], {
        env: tmuxEnv(tmpdir),
        encoding: "utf8",
        timeout: 5000,
      });
      expect(probe.status).not.toBe(0);
      expect(existsSync(socketFile)).toBe(false);
    } finally {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });

  test(`applyConfigToServer reports invalid config on tmux ${entry.version}`, async () => {
    const tmpdir = makeTempDir(`x${entry.version.replace(".", "")}-`);
    const socket = `x${entry.version.replace(".", "")}-${process.pid}`;
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const socketFile = join(tmpdir, `tmux-${uid}`, socket);
    try {
      const conf = [
        "set -g definitely-not-a-tmux-option on",
        "unbind-key -a -q -T bettermux",
        "bind-key -T bettermux c new-window",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket,
        tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.ok).toBe(false);
      expect(result.errors.join("\n")).toContain("invalid option");
      expect(existsSync(socketFile)).toBe(false);
      expect(existsSync(join(tmpdir, `tmux-${uid}`))).toBe(false);
      expect(readdirSync(tmpdir)).toEqual([]);
      const probe = spawnSync(entry.path, ["-L", socket, "has-session"], {
        env: tmuxEnv(tmpdir),
        encoding: "utf8",
        timeout: 5000,
      });
      expect(probe.status).not.toBe(0);
      expect(existsSync(socketFile)).toBe(false);
    } finally {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });

  test(`applyConfigToServer verifies custom bindings and option readback skips set -gq/comments on tmux ${entry.version}`, async () => {
    await withScratch(`custom-${entry.version.replace(".", "")}`, async (ctx) => {
      const conf = [
        "# set -g definitely-not-a-tmux-option on",
        "set -gq definitely-not-a-tmux-option on",
        "set -g status on # inline comment",
        "unbind-key -a -q -T bettermux",
        "bind-key -r -T bettermux Q kill-window",
        'bind-key -T bettermux g "select-pane -L"',
        'bind-key -T bettermux r "display-message \\"bettermux\\""',
        "bind-key -T prefix a switch-client -T bettermux",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket: ctx.socket,
        tmpdir: ctx.tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.applied).toEqual(["Q", "g", "r"]);
      expectScratchCleaned(ctx);
    });
  });

  test(`applyConfigToServer rejects invalid option values via readback on tmux ${entry.version}`, async () => {
    await withScratch(`optval-${entry.version.replace(".", "")}`, async (ctx) => {
      const conf = [
        "unbind-key -a -q -T bettermux",
        "bind-key -T bettermux c new-window",
        "bind-key -T prefix a switch-client -T bettermux",
        "set -g history-limit abc",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket: ctx.socket,
        tmpdir: ctx.tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.ok).toBe(false);
      const joined = result.errors.join("\n");
      expect(joined).toContain("invalid option");
      expect(joined).toContain("history-limit");
      expectScratchCleaned(ctx);
    });
  });

  test(`applyConfigToServer rejects missing and mismatched prefix bindings on tmux ${entry.version}`, async () => {
    await withScratch(`prefix-${entry.version.replace(".", "")}`, async (ctx) => {
      const conf = [
        "unbind-key -a -q -T bettermux",
        "bind-key -T bettermux c new-window",
        "bind-key -T prefix a switch-client -T bettermux",
        "unbind-key -T prefix a",
        "bind-key -T prefix b switch-client -T bettermux",
        "bind-key -T prefix b display-message wrong",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket: ctx.socket,
        tmpdir: ctx.tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.ok).toBe(false);
      expect(result.applied).toEqual(["c"]);
      const joined = result.errors.join("\n");
      expect(joined).toContain("prefix binding not applied: a");
      expect(joined).toContain("prefix binding b: command mismatch");
      expectScratchCleaned(ctx);
    });
  });

  test(`applyConfigToServer rejects table command and repeat mismatches on tmux ${entry.version}`, async () => {
    await withScratch(`table-${entry.version.replace(".", "")}`, async (ctx) => {
      const conf = [
        "unbind-key -a -q -T bettermux",
        "bind-key -T bettermux c new-window",
        "bind-key -T bettermux c kill-pane",
        "bind-key -r -T bettermux Q kill-window",
        "bind-key -T bettermux Q kill-window",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket: ctx.socket,
        tmpdir: ctx.tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.ok).toBe(false);
      expect(result.applied).toEqual([]);
      const joined = result.errors.join("\n");
      expect(joined).toContain("binding bettermux c: command mismatch");
      expect(joined).toContain("binding bettermux Q: repeat mismatch");
      expectScratchCleaned(ctx);
    });
  });

  test(`applyConfigToServer preserves a pre-existing tmux-uid directory on tmux ${entry.version}`, async () => {
    await withScratch(`keep-${entry.version.replace(".", "")}`, async (ctx) => {
      mkdirSync(ctx.tmuxDir, { recursive: true, mode: 0o700 });
      const conf = [
        "unbind-key -a -q -T bettermux",
        "bind-key -T bettermux c new-window",
        "bind-key -T prefix a switch-client -T bettermux",
      ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket: ctx.socket,
        tmpdir: ctx.tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.applied).toEqual(["c"]);
      expect(existsSync(ctx.socketFile)).toBe(false);
      expect(existsSync(ctx.tmuxDir)).toBe(true);
      expect(readdirSync(ctx.tmuxDir)).toEqual([]);
      expect(readdirSync(ctx.tmpdir)).toEqual([`tmux-${ctx.uid}`]);
    });
  });

  test(`applyConfigToServer rejects an unbound prefix entry on tmux ${entry.version}`, async () => {
    const versionTag = entry.version.replace(".", "");
    const tmpdir = makeTempDir(`p${versionTag}-`);
    const socket = `bmp${versionTag}-${randomBytes(3).toString("hex")}`;
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const socketFile = join(tmpdir, `tmux-${uid}`, socket);
    try {
      const conf =
        [
          "unbind-key -a -T bettermux",
          "bind-key -T bettermux c new-window",
          "bind-key -T bettermux x kill-pane",
          "bind-key -T prefix a switch-client -T bettermux",
          "unbind-key -T prefix a",
        ].join("\n") + "\n";
      const result = await applyConfigToServer({
        bin: entry.path,
        socket,
        tmpdir,
        conf,
        timeoutMs: 8000,
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toContain("prefix binding not applied: a");
      expect(result.applied).toEqual(["c", "x"]);
      expect(existsSync(socketFile)).toBe(false);
      expect(readdirSync(tmpdir).filter((name) => name.startsWith("bettermux-"))).toEqual([]);
      expect(existsSync(join(tmpdir, `tmux-${uid}`))).toBe(false);
    } finally {
      rmSync(tmpdir, { recursive: true, force: true });
    }
  });
}
