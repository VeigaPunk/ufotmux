import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  parseBridgeDictionary,
  runBridgeProbe,
} from "../src/bridge/index.ts";
import type { BridgeDictionaryResponse } from "../src/bridge/index.ts";
import { runCli } from "../src/cli.ts";
import { REPO_ROOT, siblingDir } from "../src/paths.ts";

const BIN_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";
const BIN_37 = "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux";
const ROSEBUTTON_DIR = siblingDir("rosebutton");
const BRIDGE_SCRIPT = join(ROSEBUTTON_DIR, "bridge", "server.mjs");
const LIVE_37 = existsSync(BIN_37) && existsSync(BRIDGE_SCRIPT);
const LIVE_34 = existsSync(BIN_34) && existsSync(BRIDGE_SCRIPT);

const TEST_ROOT = process.env.BETTERMUX_TEST_TMPDIR ?? resolve(REPO_ROOT, "out");
let tempRoot = "";

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function minimalResponse(): BridgeDictionaryResponse {
  return {
    sections: {
      version: "tmux 3.7\n",
      prefix: "prefix C-b\n",
      prefix2: "prefix2 None\n",
      listKeys: [
        "bind-key -T prefix c new-window",
        "bind-key -T bettermux c new-window",
        "bind-key -T bettermux x kill-pane",
      ].join("\n"),
      listCommands: "new-window [command]\nkill-pane [command]\n",
    },
    errors: [],
    usedProbe: false,
    probeSocket: null,
  };
}

function leftoverScratchEntries(): string[] {
  const names = readdirSync(tempRoot).filter((name) => /^(token-|bettermux-|bin-|home-)/.test(name));
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const tmuxDir = join(tempRoot, `tmux-${uid}`);
  if (existsSync(tmuxDir)) {
    for (const name of readdirSync(tmuxDir)) names.push(`tmux-${uid}/${name}`);
  }
  return names;
}

const EXPECTED_CLEANUP = {
  bridgeExited: true,
  portClosed: true,
  tmuxServerGone: true,
  socketRemoved: true,
  filesRemoved: true,
  cleaned: true,
};

const FAKE_BRIDGE_SCRIPT = String.raw`#!/usr/bin/env node
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
function arg(name) {
  const index = argv.indexOf(name);
  return index === -1 ? null : argv[index + 1];
}
const tokenFile = arg("--token-file");
const token = randomBytes(32).toString("base64url");
writeFileSync(tokenFile, token, { mode: 0o600 });
const server = createServer((req, res) => {
  const send = (status, value) => {
    const body = Buffer.from(JSON.stringify(value));
    res.writeHead(status, { "Content-Type": "application/json", "Content-Length": body.length });
    res.end(body);
  };
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const auth = req.headers.authorization === "Bearer " + token;
  if (url.pathname === "/health" && req.method === "GET") {
    if (!auth) {
      send(401, { error: "auth required" });
      return;
    }
    send(200, {
      ok: true,
      service: "rosebutton-bridge",
      version: 1,
      cdpUrl: "http://127.0.0.1:9222",
      evdev: { enabled: false, discoveryError: null, devices: [] },
      sessions: 0,
    });
    return;
  }
  if (!auth) {
    send(401, { error: "auth required" });
    return;
  }
  if (url.pathname === "/clock") {
    send(200, {
      monoUs: 123456789,
      realtimeUs: Date.now() * 1000,
      evdevClock: "realtime",
      monotonicSource: "fake",
      realtimeSource: "fake",
    });
    return;
  }
  if (url.pathname === "/tmux/dictionary") {
    send(200, {
      sections: {
        version: "tmux 0.0\n",
        prefix: "prefix C-b\n",
        prefix2: "prefix2 None\n",
        listKeys: "bind-key -T prefix c new-window\n",
        listCommands: "new-window [command]\n",
      },
      errors: [],
      usedProbe: true,
      probeSocket: "fake-probe",
    });
    return;
  }
  send(404, { error: "not found" });
});
server.listen(0, "127.0.0.1", () => {
  const port = server.address().port;
  process.stdout.write("rosebutton bridge: http://127.0.0.1:" + port + "\n");
  process.stdout.write("ROSEBUTTON_TOKEN_FILE=" + tokenFile + "\n");
});
process.once("SIGTERM", () => {
  server.close();
  process.exit(0);
});
process.once("SIGINT", () => {
  server.close();
  process.exit(0);
});
`;

beforeAll(() => {
  mkdirSync(TEST_ROOT, { recursive: true });
  tempRoot = mkdtempSync(join(TEST_ROOT, "bt-"));
});

afterAll(() => {
  if (tempRoot !== "") rmSync(tempRoot, { recursive: true, force: true });
});

describe("parseBridgeDictionary", () => {
  test("rejects empty listKeys/listCommands and never mutates the response", async () => {
    const base = minimalResponse();
    const frozen = deepFreeze(structuredClone(base));
    const before = JSON.stringify(frozen);

    const parsed = await parseBridgeDictionary(frozen);
    expect(parsed.summary.bindings.length).toBe(3);
    expect(parsed.summary.tables).toEqual({ prefix: 1, bettermux: 2 });
    expect(parsed.bettermuxBindings).toBe(2);
    expect(parsed.summary.prefix).toBe("C-b");
    expect(parsed.summary.prefix2).toBeNull();
    expect(parsed.summary.bindingErrors).toBe(0);
    expect(parsed.summary.issueCount).toBe(0);
    expect(JSON.stringify(frozen)).toBe(before);

    const emptyKeys = deepFreeze(
      structuredClone({ ...base, sections: { ...base.sections, listKeys: " \n" } }),
    );
    await expect(parseBridgeDictionary(emptyKeys)).rejects.toThrow(/listKeys is empty/);

    const emptyCommands = deepFreeze(
      structuredClone({ ...base, sections: { ...base.sections, listCommands: "" } }),
    );
    await expect(parseBridgeDictionary(emptyCommands)).rejects.toThrow(/listCommands is empty/);
  });
});

describe("runBridgeProbe validation", () => {
  test("rejects relative tmpdir and invalid socket names before starting anything", async () => {
    await expect(runBridgeProbe({ tmuxBin: BIN_37, tmpdir: "relative/out" })).rejects.toThrow(
      /absolute/,
    );
    await expect(runBridgeProbe({ tmuxBin: BIN_37, tmpdir: tempRoot, socket: "bad/name" })).rejects.toThrow(
      /socket name/,
    );
    await expect(runBridgeProbe({ tmuxBin: BIN_37, tmpdir: tempRoot, socket: "has space" })).rejects.toThrow(
      /socket name/,
    );
  });

  test("rejects a missing tmux binary and leaves the caller tmpdir intact", async () => {
    const before = readdirSync(tempRoot).sort();
    await expect(
      runBridgeProbe({ tmuxBin: join(tempRoot, "no-such-tmux"), tmpdir: tempRoot }),
    ).rejects.toThrow(/failed|ENOENT/i);
    expect(existsSync(tempRoot)).toBe(true);
    expect(readdirSync(tempRoot).sort()).toEqual(before);
  });
});

test.skipIf(!LIVE_37)(
  "runBridgeProbe validates the live bridge and tmux 3.7 dictionary",
  async () => {
    const result = await runBridgeProbe({ tmuxBin: BIN_37, tmpdir: tempRoot });
    expect(result.ok).toBe(true);
    expect(result.checks.filter((entry) => !entry.ok)).toEqual([]);
    expect(result.service).toBe("rosebutton-bridge");
    expect(result.bridge_version).toBe("tmux 3.7");
    expect(result.health.ok).toBe(true);
    expect(result.health.service).toBe("rosebutton-bridge");
    expect(result.health.version).toBe(1);
    expect(result.health.evdev.enabled).toBe(false);
    expect(result.unauth_health_http).toBe(401);
    expect(Number.isSafeInteger(result.clock.monoUs)).toBe(true);
    expect(Number.isSafeInteger(result.clock.realtimeUs)).toBe(true);
    expect(result.clock.monoUs).toBeGreaterThan(0);
    expect(result.clock.realtimeUs).toBeGreaterThan(0);
    expect(result.clock.evdevClock).toBe("realtime");
    expect(result.prefix).toBe("prefix C-b");
    expect(result.prefix2).toBe("prefix2 None");
    expect(result.listKeysLines).toBe(287);
    expect(result.listCommandsLines).toBe(91);
    expect(result.bettermux_bindings).toBe(11);
    expect(result.bindingErrors).toBe(0);
    expect(result.issueCount).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.usedProbe).toBe(false);
    expect(result.probeSocket).toBeNull();
    expect(result.dictionarySummary.tables["bettermux"]).toBe(11);
    expect(result.dictionarySummary.bindings.length).toBe(287);
    expect(result.dictionarySummary.bindingErrors).toBe(0);
    expect(result.dictionarySummary.issueCount).toBe(0);
    expect(result.expected.bettermux).toBe(11);
    expect(result.expected.prefixEntry).not.toBeNull();
    const entry = result.expected.prefixEntry ?? "";
    expect(
      result.dictionarySummary.bindings.some(
        (binding) =>
          binding.table === "prefix" &&
          (binding.key === entry || binding.canonicalKey === entry) &&
          binding.command.includes("switch-client") &&
          binding.command.includes("bettermux"),
      ),
    ).toBe(true);
    expect(result.cleanup).toEqual(EXPECTED_CLEANUP);
    expect(existsSync(tempRoot)).toBe(true);
    expect(leftoverScratchEntries()).toEqual([]);
    const serialized = JSON.stringify(result);
    expect(serialized.includes("ROSEBUTTON_TOKEN")).toBe(false);
    expect(serialized.includes("Bearer ")).toBe(false);
    expect(serialized.includes("Authorization")).toBe(false);
  },
  30000,
);

test.skipIf(!LIVE_34)(
  "runBridgeProbe validates the live bridge and tmux 3.4 dictionary",
  async () => {
    const result = await runBridgeProbe({ tmuxBin: BIN_34, tmpdir: tempRoot });
    expect(result.ok).toBe(true);
    expect(result.checks.filter((entry) => !entry.ok)).toEqual([]);
    expect(result.service).toBe("rosebutton-bridge");
    expect(result.bridge_version).toBe("tmux 3.4");
    expect(result.health.ok).toBe(true);
    expect(result.health.evdev.enabled).toBe(false);
    expect(result.unauth_health_http).toBe(401);
    expect(result.clock.evdevClock).toBe("realtime");
    expect(result.prefix).toBe("prefix C-b");
    expect(result.prefix2).toBe("prefix2 None");
    expect(result.listKeysLines).toBe(272);
    expect(result.listCommandsLines).toBe(90);
    expect(result.bettermux_bindings).toBe(11);
    expect(result.bindingErrors).toBe(0);
    expect(result.issueCount).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.usedProbe).toBe(false);
    expect(result.probeSocket).toBeNull();
    expect(result.dictionarySummary.tables["bettermux"]).toBe(11);
    expect(result.dictionarySummary.bindings.length).toBe(272);
    expect(result.expected.bettermux).toBe(11);
    expect(result.expected.prefixEntry).not.toBeNull();
    const entry = result.expected.prefixEntry ?? "";
    expect(
      result.dictionarySummary.bindings.some(
        (binding) =>
          binding.table === "prefix" &&
          (binding.key === entry || binding.canonicalKey === entry) &&
          binding.command.includes("switch-client") &&
          binding.command.includes("bettermux"),
      ),
    ).toBe(true);
    expect(result.cleanup).toEqual(EXPECTED_CLEANUP);
    expect(existsSync(tempRoot)).toBe(true);
    expect(leftoverScratchEntries()).toEqual([]);
  },
  30000,
);

test.skipIf(!LIVE_37)(
  "runBridgeProbe works when the caller tmpdir fits probeTmux's own socket budget",
  async () => {
    const shortDir = join(TEST_ROOT, `s${randomBytes(2).toString("hex")}`);
    mkdirSync(shortDir);
    try {
      const result = await runBridgeProbe({ tmuxBin: BIN_37, tmpdir: shortDir });
      expect(result.ok).toBe(true);
      expect(result.bridge_version).toBe("tmux 3.7");
      expect(result.listKeysLines).toBe(287);
      expect(result.bettermux_bindings).toBe(11);
      expect(result.cleanup).toEqual(EXPECTED_CLEANUP);
      expect(
        readdirSync(shortDir).filter((name) => /^(token-|bettermux-|bin-|home-)/.test(name)),
      ).toEqual([]);
    } finally {
      rmSync(shortDir, { recursive: true, force: true });
    }
  },
  30000,
);

test.skipIf(!LIVE_37)(
  "CLI bridge command returns JSON, writes --out, and leaks no token",
  async () => {
    const outPath = join(tempRoot, "cli-bridge-summary.json");
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCli(
      ["bridge", "--tmux-bin", BIN_37, "--tmpdir", tempRoot, "--out", outPath, "--json"],
      {
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
      },
    );
    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    const payload = JSON.parse(stdout.join("\n"));
    expect(payload.ok).toBe(true);
    expect(payload.bridge_version).toBe("tmux 3.7");
    expect(payload.prefix).toBe("prefix C-b");
    expect(payload.listKeysLines).toBe(287);
    expect(payload.bettermux_bindings).toBe(11);
    expect(payload.errors).toEqual([]);
    expect(payload.usedProbe).toBe(false);
    expect(payload.cleanup.cleaned).toBe(true);
    expect(JSON.parse(readFileSync(outPath, "utf8")).ok).toBe(true);
    expect(stdout.join("\n")).not.toContain("ROSEBUTTON_TOKEN");
    expect(stdout.join("\n")).not.toContain("Bearer ");
    expect(leftoverScratchEntries()).toEqual([]);
    rmSync(outPath, { force: true });
  },
  30000,
);

test.skipIf(!LIVE_37)(
  "runBridgeProbe returns ok=false with full cleanup for a bad dictionary response",
  async () => {
    const fakeDir = join(tempRoot, `fake-rb-${randomBytes(3).toString("hex")}`);
    mkdirSync(join(fakeDir, "bridge"), { recursive: true });
    writeFileSync(join(fakeDir, "bridge", "server.mjs"), FAKE_BRIDGE_SCRIPT, "utf8");
    symlinkSync(join(ROSEBUTTON_DIR, "src"), join(fakeDir, "src"));
    const previous = process.env.RB_ROSEBUTTON_DIR;
    process.env.RB_ROSEBUTTON_DIR = fakeDir;
    try {
      const result = await runBridgeProbe({ tmuxBin: BIN_37, tmpdir: tempRoot });
      expect(result.ok).toBe(false);
      expect(result.usedProbe).toBe(true);
      expect(result.probeSocket).toBe("fake-probe");
      expect(result.cleanup).toEqual(EXPECTED_CLEANUP);
      const failing = result.checks.filter((entry) => !entry.ok).map((entry) => entry.name);
      expect(failing).toContain("used_probe_false");
      expect(failing).toContain("probe_socket_null");
      expect(failing).toContain("bridge_version_matches_tmux");
      expect(failing).toContain("bettermux_bindings_expected");
      expect(failing).toContain("prefix_entry_present");
      expect(result.checks.some((entry) => entry.name === "cleanup_cleaned" && entry.ok)).toBe(true);
      expect(leftoverScratchEntries()).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.RB_ROSEBUTTON_DIR;
      else process.env.RB_ROSEBUTTON_DIR = previous;
      rmSync(fakeDir, { recursive: true, force: true });
    }
  },
  30000,
);
