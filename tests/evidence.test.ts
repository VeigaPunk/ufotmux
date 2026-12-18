import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";
import {
  evaluateProbe,
  evaluateUploadsDryRun,
  evaluateWallStatus,
  parseSha256Sums,
  pngDimensions,
  sha256Hex,
  verifySha256Sums,
} from "../scripts/verify-evidence.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const out = join(REPO_ROOT, "out");
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(join(out, "evidence-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface UploadEntryFixture {
  platform: string;
  surface: string;
  executed: boolean;
  live_upload: boolean;
  result_code: string;
  result: { code: string; success: boolean; message?: string };
  commands?: string[][];
  argv?: string[];
}

interface UploadsFixture {
  entries: UploadEntryFixture[];
  summary?: { entries: number; status_dry_run: number; status_unavailable: number; status_other: number };
  live_uploads_executed?: number;
  executed_live?: number;
  executed_flag_used?: boolean;
  ack_disclosure_passed?: boolean;
}

function validUploadsDryRun(): UploadsFixture {
  const entries: UploadEntryFixture[] = [];
  for (let i = 0; i < 11; i++) {
    entries.push({
      platform: "youtube",
      surface: "webbridge",
      executed: false,
      live_upload: false,
      result_code: "dry_run",
      result: { code: "dry_run", success: true, message: "rerun with --execute --yes to attach" },
      commands: [["agent-browser", "--session", "demo", "upload", "input[type=file]", "video.mp4"]],
    });
  }
  for (let i = 0; i < 4; i++) {
    entries.push({
      platform: "youtube",
      surface: "api",
      executed: false,
      live_upload: false,
      result_code: "unavailable",
      result: { code: "unavailable", success: false },
    });
  }
  return {
    entries,
    summary: { entries: 15, status_dry_run: 11, status_unavailable: 4, status_other: 0 },
    live_uploads_executed: 0,
    executed_flag_used: false,
    ack_disclosure_passed: true,
  };
}

interface ProbeFixture {
  cleaned: boolean;
  tmux: { bin: string };
  dictionary: {
    bindings: unknown[];
    tables: Record<string, unknown>;
    bindingErrors: number;
    issueCount: number;
  };
  commands: string[];
  facets: Record<string, { supported: boolean }>;
  probes: Record<string, { replied: boolean; replyHex: string }>;
}

function validProbe(version: "3.4" | "3.7" | "3.8"): ProbeFixture {
  const counts = {
    "3.4": { bindings: 260, tables: 4, commands: 90, bin: "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux" },
    "3.7": { bindings: 275, tables: 4, commands: 91, bin: "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux" },
    "3.8": { bindings: 308, tables: 5, commands: 92, bin: "/usr/bin/tmux" },
  }[version];
  const tables: Record<string, unknown> = {};
  for (let i = 0; i < counts.tables; i++) tables[`table-${i}`] = {};
  const facets = {
    cursor_query: { supported: version !== "3.4" },
    decrqm_cursor_blink: { supported: version !== "3.4" },
    prompt_cursor_options: { supported: version !== "3.4" },
    prompt_command_cursor_colour: { supported: version === "3.8" },
    floating_panes: { supported: version !== "3.4" },
    copy_mode_line_numbers: { supported: version !== "3.4" },
    move_table: { supported: version === "3.8" },
  };
  const probes =
    version === "3.4"
      ? {
          decrqss: { replied: false, replyHex: "" },
          decrqm12: { replied: false, replyHex: "" },
        }
      : {
          decrqss: { replied: true, replyHex: "1b5031247220713020711b5c" },
          decrqm12: { replied: true, replyHex: "1b5b3f31323b322479" },
        };
  return {
    cleaned: true,
    tmux: { bin: counts.bin },
    dictionary: {
      bindings: Array.from({ length: counts.bindings }, () => ({})),
      tables,
      bindingErrors: 0,
      issueCount: 0,
    },
    commands: Array.from({ length: counts.commands }, () => "cmd"),
    facets,
    probes,
  };
}

function validWallStatus(): Record<string, unknown> {
  return {
    status: "attached",
    hatch: "open",
    wallId: "e7d471d2-ee07-435a-a8ad-c2b4f6441828",
    missionCount: 18,
    capacity: 18,
    phaseCounts: { queued: 0, working: 18, suspended: 0, completed: 0, failed: 0 },
    levels: { l1: 18, l2: null, l3: 0 },
    profile: "21:9",
    geometry: { physicalWidth: 3440, physicalHeight: 1440, rows: 3, maxColumns: 6 },
  };
}

describe("parseSha256Sums / verifySha256Sums", () => {
  test("parses comments, blank lines and entries", () => {
    const text = [
      "# sha256  relative-path",
      "",
      `${"a".repeat(64)}  assets/a.txt`,
      `${"B".repeat(64)}  deliverables/b.bin`,
      "",
    ].join("\n");
    const entries = parseSha256Sums(text);
    expect(entries.length).toBe(2);
    expect(entries[0]).toEqual({ hash: "a".repeat(64), path: "assets/a.txt", line: 3 });
    expect(entries[1]).toEqual({ hash: "b".repeat(64), path: "deliverables/b.bin", line: 4 });
  });

  test("rejects malformed lines", () => {
    expect(() => parseSha256Sums("not-a-hash  file.txt")).toThrow();
    expect(() => parseSha256Sums(`${"a".repeat(63)}  file.txt`)).toThrow();
  });

  test("valid fixture passes; tampered and missing files fail", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "a.txt"), "alpha", "utf8");
    writeFileSync(join(dir, "b.txt"), "bravo", "utf8");
    const text = `${sha256Hex("alpha")}  a.txt\n${sha256Hex("bravo")}  b.txt\n`;

    const ok = verifySha256Sums(dir, text);
    expect(ok.ok).toBe(true);
    expect(ok.count).toBe(2);
    expect(ok.errors).toEqual([]);

    writeFileSync(join(dir, "a.txt"), "tampered", "utf8");
    const tampered = verifySha256Sums(dir, text);
    expect(tampered.ok).toBe(false);
    expect(tampered.errors.some((e) => e.includes("hash mismatch: a.txt"))).toBe(true);

    rmSync(join(dir, "b.txt"));
    const missing = verifySha256Sums(dir, text);
    expect(missing.ok).toBe(false);
    expect(missing.errors.some((e) => e.includes("missing: b.txt"))).toBe(true);
  });

  test("rejects path traversal, absolute paths and non-file entries", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "subdir"));
    writeFileSync(join(dir, "a.txt"), "alpha", "utf8");
    const hash = sha256Hex("alpha");

    const traversal = verifySha256Sums(dir, `${hash}  ../outside.txt\n`);
    expect(traversal.ok).toBe(false);
    expect(traversal.errors.some((e) => e.includes("path escapes dir"))).toBe(true);

    const absolute = verifySha256Sums(dir, `${hash}  /etc/hostname\n`);
    expect(absolute.ok).toBe(false);
    expect(absolute.errors.some((e) => e.includes("path escapes dir"))).toBe(true);

    const directory = verifySha256Sums(dir, `${hash}  subdir\n`);
    expect(directory.ok).toBe(false);
    expect(directory.errors.some((e) => e.includes("not a regular file"))).toBe(true);
  });
});

describe("evaluateUploadsDryRun", () => {
  test("accepts 15 entries with 11 dry_run / 4 unavailable and no execution", () => {
    const res = evaluateUploadsDryRun(validUploadsDryRun());
    expect(res).toEqual({ ok: true, errors: [] });
  });

  test("accepts main-style entries using result.code and executed_live", () => {
    const root = validUploadsDryRun();
    const entries = root.entries.map((entry) => ({
      platform: entry.platform,
      surface: entry.surface,
      executed: false,
      result: { code: entry.result_code, success: entry.result_code === "dry_run" },
    }));
    const mainStyle = { entries, executed_live: 0 };
    expect(evaluateUploadsDryRun(mainStyle)).toEqual({ ok: true, errors: [] });
  });

  test("rejects executed:true or live_upload:true on any entry", () => {
    const executed = validUploadsDryRun();
    executed.entries[3]!.executed = true;
    expect(evaluateUploadsDryRun(executed).ok).toBe(false);

    const live = validUploadsDryRun();
    live.entries[12]!.live_upload = true;
    expect(evaluateUploadsDryRun(live).ok).toBe(false);
  });

  test("rejects wrong count, wrong result code, or non-zero live counter", () => {
    const wrongCount = validUploadsDryRun();
    wrongCount.entries.pop();
    expect(evaluateUploadsDryRun(wrongCount).ok).toBe(false);

    const wrongCode = validUploadsDryRun();
    wrongCode.entries[0]!.result_code = "executed";
    expect(evaluateUploadsDryRun(wrongCode).ok).toBe(false);

    const liveCounter = validUploadsDryRun();
    liveCounter.live_uploads_executed = 1;
    expect(evaluateUploadsDryRun(liveCounter).ok).toBe(false);

    const flagUsed = validUploadsDryRun();
    flagUsed.executed_flag_used = true;
    expect(evaluateUploadsDryRun(flagUsed).ok).toBe(false);

    const noSafetyCounters = { entries: validUploadsDryRun().entries };
    expect(evaluateUploadsDryRun(noSafetyCounters).ok).toBe(false);

    const missingFlag = validUploadsDryRun();
    delete missingFlag.executed_flag_used;
    expect(evaluateUploadsDryRun(missingFlag).ok).toBe(false);

    const badSummaryEntries = validUploadsDryRun();
    badSummaryEntries.summary!.entries = 99;
    expect(evaluateUploadsDryRun(badSummaryEntries).ok).toBe(false);
  });

  test("rejects --execute or --yes tokens in argv/commands arrays but allows message text", () => {
    const base = validUploadsDryRun();
    // Message strings mentioning flags are fine (dry-run handoff text).
    expect(evaluateUploadsDryRun(base).ok).toBe(true);

    const withExecute = validUploadsDryRun();
    withExecute.entries[0]!.commands = [["media", "upload", "attach", "--execute", "--yes"]];
    const resExec = evaluateUploadsDryRun(withExecute);
    expect(resExec.ok).toBe(false);
    expect(resExec.errors.some((e) => e.includes("--execute"))).toBe(true);

    const withArgv = validUploadsDryRun();
    withArgv.entries[1]!.argv = ["media", "--yes"];
    const resYes = evaluateUploadsDryRun(withArgv);
    expect(resYes.ok).toBe(false);
    expect(resYes.errors.some((e) => e.includes("--yes"))).toBe(true);
  });
});

describe("evaluateProbe", () => {
  test("accepts valid 3.4 / 3.7 / 3.8 fixture structures", () => {
    expect(evaluateProbe("3.4", validProbe("3.4"))).toEqual({ ok: true, errors: [] });
    expect(evaluateProbe("3.7", validProbe("3.7"))).toEqual({ ok: true, errors: [] });
    expect(evaluateProbe("3.8", validProbe("3.8"))).toEqual({ ok: true, errors: [] });
  });

  test("gates version-specific facets", () => {
    const p34 = validProbe("3.4");
    p34.facets.prompt_command_cursor_colour!.supported = true;
    expect(evaluateProbe("3.4", p34).ok).toBe(false);

    const p37 = validProbe("3.7");
    p37.facets.move_table!.supported = true;
    expect(evaluateProbe("3.7", p37).ok).toBe(false);

    const p37NoMove = validProbe("3.7");
    p37NoMove.facets.prompt_command_cursor_colour!.supported = true;
    expect(evaluateProbe("3.7", p37NoMove).ok).toBe(false);
  });

  test("pins counts, tmux bin, and decrq replies per version", () => {
    const p34 = validProbe("3.4");
    p34.tmux.bin = "/usr/bin/tmux";
    expect(evaluateProbe("3.4", p34).ok).toBe(false);

    const p37 = validProbe("3.7");
    p37.probes.decrqss!.replyHex = "deadbeef";
    expect(evaluateProbe("3.7", p37).ok).toBe(false);

    const p34Reply = validProbe("3.4");
    p34Reply.probes.decrqss!.replied = true;
    expect(evaluateProbe("3.4", p34Reply).ok).toBe(false);

    const p38 = validProbe("3.8");
    p38.commands.pop();
    expect(evaluateProbe("3.8", p38).ok).toBe(false);
  });
});

describe("evaluateWallStatus", () => {
  test("accepts valid attached 18-mission status (l2 null or number)", () => {
    expect(evaluateWallStatus(validWallStatus())).toEqual({ ok: true, errors: [] });
    const withL2 = validWallStatus();
    (withL2.levels as Record<string, unknown>).l2 = 7;
    expect(evaluateWallStatus(withL2).ok).toBe(true);
  });

  test("rejects missionCount 17 or closed hatch", () => {
    const lowCount = validWallStatus();
    lowCount.missionCount = 17;
    expect(evaluateWallStatus(lowCount).ok).toBe(false);

    const closed = validWallStatus();
    closed.hatch = "closed";
    expect(evaluateWallStatus(closed).ok).toBe(false);
  });

  test("rejects wrong phase count, level, profile or geometry", () => {
    const notWorking = validWallStatus();
    (notWorking.phaseCounts as Record<string, unknown>).working = 16;
    expect(evaluateWallStatus(notWorking).ok).toBe(false);

    const badLevel = validWallStatus();
    (badLevel.levels as Record<string, unknown>).l1 = 17;
    expect(evaluateWallStatus(badLevel).ok).toBe(false);

    const badProfile = validWallStatus();
    badProfile.profile = "16:9";
    expect(evaluateWallStatus(badProfile).ok).toBe(false);

    const badGeometry = validWallStatus();
    (badGeometry.geometry as Record<string, unknown>).physicalWidth = 2560;
    expect(evaluateWallStatus(badGeometry).ok).toBe(false);
  });
});

describe("pngDimensions", () => {
  function makePngHeader(width: number, height: number, signatureMangle = false): Buffer {
    const buf = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    if (signatureMangle) buf[1] = 0x00;
    buf.writeUInt32BE(13, 8);
    buf.write("IHDR", 12, "ascii");
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    return buf;
  }

  test("reads width/height from a PNG header", () => {
    expect(pngDimensions(makePngHeader(3440, 1440))).toEqual({ width: 3440, height: 1440 });
    expect(pngDimensions(makePngHeader(860, 1414))).toEqual({ width: 860, height: 1414 });
  });

  test("rejects invalid signature, missing IHDR, zero dims and truncated buffers", () => {
    expect(() => pngDimensions(makePngHeader(3440, 1440, true))).toThrow();
    expect(() => pngDimensions(Buffer.from("not a png"))).toThrow();
    expect(() => pngDimensions(makePngHeader(0, 1440))).toThrow();
    const noIhdr = makePngHeader(10, 10);
    noIhdr.write("XXXX", 12, "ascii");
    expect(() => pngDimensions(noIhdr)).toThrow();
  });
});
