import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { TMUX_FACET_NAMES } from "../src/contracts.ts";
import type { BindingSummary, DictionarySummary, TmuxCapabilities } from "../src/contracts.ts";
import { applyConfigToServer, normalizeBindingKey, planBindings, renderConfig } from "../src/bootstrap/index.ts";

const SCRATCH_ROOT = process.env.BETTERMUX_TEST_TMPDIR ?? "/fast/scratch/ufotmux/leads/bootstrap/tmp";
const LIVE_BINS = [
  {
    version: "3.4",
    major: 3,
    minor: 4,
    path: "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux",
  },
  {
    version: "3.7",
    major: 3,
    minor: 7,
    path: "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux",
  },
].filter((entry) => existsSync(entry.path));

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
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const tmpdir = mkdtempSync(join(SCRATCH_ROOT, `${label}-`));
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const tmuxDir = join(tmpdir, `tmux-${uid}`);
  const socket = `bm-${process.pid}-${randomBytes(4).toString("hex")}`;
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

  test("quotes keys containing tmux config metacharacters", () => {
    const plan = planBindings(makeDictionary([]), {
      entryKey: ";",
      bindings: [
        { key: ";", command: "display-message semi" },
        { key: "#", command: "display-message hash" },
      ],
    });
    expect(plan.entryKey).toBe(";");
    expect(plan.conflicts).toEqual([]);
    expect(plan.lines).toContain('bind-key -T bettermux ";" "display-message semi"');
    expect(plan.lines).toContain('bind-key -T bettermux "#" "display-message hash"');
    expect(plan.lines).toContain('bind-key -T prefix ";" switch-client -T bettermux');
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
    mkdirSync(SCRATCH_ROOT, { recursive: true });
    const tmpdir = mkdtempSync(join(SCRATCH_ROOT, "invalid-"));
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
    mkdirSync(SCRATCH_ROOT, { recursive: true });
    const tmpdir = mkdtempSync(join(SCRATCH_ROOT, "occupied-"));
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

if (LIVE_BINS.length === 0) {
  test.skip("applyConfigToServer live tmux 3.4/3.7", () => {});
}

for (const entry of LIVE_BINS) {
  test(`applyConfigToServer applies and verifies config on tmux ${entry.version}`, async () => {
    mkdirSync(SCRATCH_ROOT, { recursive: true });
    const tmpdir = mkdtempSync(join(SCRATCH_ROOT, `live-${entry.version.replace(".", "")}-`));
    const socket = `bm${entry.version.replace(".", "")}-${process.pid}-${randomBytes(4).toString("hex")}`;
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
    mkdirSync(SCRATCH_ROOT, { recursive: true });
    const tmpdir = mkdtempSync(join(SCRATCH_ROOT, `bad-${entry.version.replace(".", "")}-`));
    const socket = `bmbad${entry.version.replace(".", "")}-${process.pid}-${randomBytes(4).toString("hex")}`;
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
}
