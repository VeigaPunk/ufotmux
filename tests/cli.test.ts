/**
 * Scoped CLI contract tests for src/cli.ts (strict parsing, input validation,
 * exit codes, deterministic JSON and unchanged showcase outputs).
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSibling, REPO_ROOT } from "../src/paths.ts";

const CLI = join(REPO_ROOT, "bin", "bettermux.ts");
const BUN = process.execPath;
const TMP_ROOT = process.env.BETTERMUX_TEST_TMPDIR ?? join(REPO_ROOT, "out", "cli-test-root");
const TMP = join(TMP_ROOT, `cli-test-${process.pid}`);
const ENV_TMP = join(TMP_ROOT, "pt");
const FIXTURES = join(REPO_ROOT, "src", "spatial", "fixtures");
const REST_HEX = join(FIXTURES, "rest.hex");
const NOSE_UP_HEX = join(FIXTURES, "nose-up-60.hex");
const SHOWCASE = join(REPO_ROOT, "out", "showcase", "cli");
const TMUX_34 = "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux";

mkdirSync(TMP, { recursive: true });
afterAll(() => {
  rmSync(TMP, { recursive: true, force: true });
  rmSync(ENV_TMP, { recursive: true, force: true });
});

function runCli(args: string[], env?: Record<string, string>) {
  return spawnSync(BUN, [CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, BETTERMUX_TEST_TMPDIR: TMP_ROOT, ...env },
  });
}

const pngModule = await loadSibling<{
  encodePng: (options: { width: number; height: number; rgba: Uint8Array }) => Uint8Array;
}>("rosebuttonxxt", "tools/png.mjs");

function writeRedPng(path: string, width = 8, height = 8): string {
  const rgba = Buffer.alloc(width * height * 4);
  for (let offset = 0; offset < rgba.length; offset += 4) {
    rgba[offset] = 255;
    rgba[offset + 1] = 0;
    rgba[offset + 2] = 0;
    rgba[offset + 3] = 255;
  }
  writeFileSync(path, pngModule.encodePng({ width, height, rgba }));
  return path;
}

const RED_PNG = writeRedPng(join(TMP, "red.png"), 8, 8);
const MALFORMED_PNG = join(TMP, "malformed.png");
writeFileSync(MALFORMED_PNG, "not a png file");

const CLEAN_SUMMARY = {
  outcome: "capped",
  ompExitCode: 0,
  promptStatus: "completed",
  promptCompleted: true,
  guardFailedEver: false,
  auditFailedEver: false,
  outsideScope: [],
  baselineMetric: 25.0,
  bestMetric: 12.5,
};

function writeJson(name: string, value: unknown): string {
  const path = join(TMP, name);
  writeFileSync(path, JSON.stringify(value));
  return path;
}

const CLEAN_SUMMARY_PATH = writeJson("clean-summary.json", CLEAN_SUMMARY);
const HIGHER_SUMMARY_PATH = writeJson("higher-summary.json", {
  ...CLEAN_SUMMARY,
  direction: "higher",
  baselineMetric: 10,
  bestMetric: 20,
});
const GARBAGE_DIRECTION_PATH = writeJson("garbage-direction.json", {
  ...CLEAN_SUMMARY,
  direction: "HIGHER",
  baselineMetric: 10,
  bestMetric: 20,
});
const INVALID_SUMMARY_PATH = join(TMP, "invalid-summary.json");
writeFileSync(INVALID_SUMMARY_PATH, "{ not json");
const NON_REPO_DIR = join(TMP, "not-a-git-repo");
mkdirSync(NON_REPO_DIR, { recursive: true });

function expectUsageError(result: SpawnSyncReturns<string>, label = "") {
  expect(result.status, label).toBe(2);
  expect(result.stdout, label).toBe("");
  expect(result.stderr.length, label).toBeGreaterThan(0);
}

describe("argument parsing", () => {
  test("spatial accepts --copy-mode/--in-copy-mode booleans in any position", () => {
    for (const args of [
      ["spatial", "--fixture", REST_HEX, "--copy-mode", "--json"],
      ["spatial", "--fixture", REST_HEX, "--json", "--copy-mode"],
      ["spatial", "--fixture", REST_HEX, "--json", "--in-copy-mode"],
    ]) {
      const result = runCli(args);
      expect(result.status, args.join(" ")).toBe(0);
      expect(result.stderr).toBe("");
      const parsed = JSON.parse(result.stdout) as { ok: boolean; snapshot: { transport: string } };
      expect(parsed.ok).toBe(true);
      expect(parsed.snapshot.transport).toBe("usb");
    }
    const bad = runCli(["spatial", "--fixture", REST_HEX, "--copy-mode=true", "--json"]);
    expectUsageError(bad);
    expect(bad.stderr).toContain("--copy-mode takes no value");
  });

  test("rejects unknown commands, unknown options, and extra positionals", () => {
    const unknownCommand = runCli(["frobnicate"]);
    expectUsageError(unknownCommand);
    expect(unknownCommand.stderr).toContain("unknown command");

    const unknownLong = runCli(["probe", "--bogus"]);
    expectUsageError(unknownLong);
    expect(unknownLong.stderr).toContain("unknown option --bogus");

    const unknownShort = runCli(["theme", "-q"]);
    expectUsageError(unknownShort);
    expect(unknownShort.stderr).toContain("unknown option -q");

    const cases: string[][] = [
      ["probe", "extra"],
      ["verify-image", "--png", RED_PNG, "extra"],
      ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "extra"],
      ["theme", "#1e90ff", "extra", "--json"],
      ["bootstrap", "--fixture", "3.4", "--color", "#1e90ff", "one", "extra", "--json"],
      ["spatial", "--fixture", REST_HEX, "one", "extra", "--json"],
      ["omegag", "#1e90ff", "extra", "--json"],
    ];
    for (const args of cases) expectUsageError(runCli(args), args.join(" "));

    expect(runCli(["theme", "#1e90ff", "--json"]).status).toBe(0);
    expect(runCli(["spatial", REST_HEX, "--json"]).status).toBe(0);
    expect(runCli(["omegag", "#1e90ff", "--json"]).status).toBe(0);
    expect(runCli(["bootstrap", "--fixture", "3.4", "#1e90ff", "--json"]).status).toBe(0);
  });

  test("rejects missing values, empty equals values, and duplicate flags", () => {
    const missing = runCli(["probe", "--fixture", "--json"]);
    expectUsageError(missing);
    expect(missing.stderr).toContain("--fixture requires a value");

    const emptyEquals = runCli(["probe", "--fixture=", "--json"]);
    expectUsageError(emptyEquals);
    expect(emptyEquals.stderr).toContain("--fixture requires a value");

    expectUsageError(runCli(["theme", "--color=", "--json"]));
    expectUsageError(runCli(["theme", "#1e90ff", "--x"]));

    const dupValue = runCli(["probe", "--fixture", "3.4", "--fixture", "3.7", "--json"]);
    expectUsageError(dupValue);
    expect(dupValue.stderr).toContain("duplicate option --fixture");

    const dupBoolean = runCli(["probe", "--fixture", "3.4", "--json", "--json"]);
    expectUsageError(dupBoolean);
    expect(dupBoolean.stderr).toContain("duplicate option --json");

    expectUsageError(runCli(["spatial", "--fixture", REST_HEX, "--copy-mode", "--copy-mode", "--json"]));
  });

  test("subcommand --help/-h prints usage to stdout and exits 0", () => {
    for (const command of ["probe", "theme", "bootstrap", "spatial", "omegag", "verify-image", "verify-autoresearch"]) {
      for (const flag of ["--help", "-h"]) {
        const result = runCli([command, flag]);
        expect(result.status, `${command} ${flag}`).toBe(0);
        expect(result.stderr, `${command} ${flag}`).toBe("");
        expect(result.stdout, `${command} ${flag}`).toContain("Usage: bettermux <command>");
        expect(result.stdout, `${command} ${flag}`).toContain("Exit codes:");
        expect(result.stdout, `${command} ${flag}`).toContain("--temp-dir");
      }
    }
    expect(runCli(["probe", "--fixture", "3.4", "--help"]).status).toBe(0);
    expectUsageError(runCli(["probe", "--fixture", "--help"]));
    expectUsageError(runCli(["probe", "--bogus", "--help"]));
    expectUsageError(runCli(["theme", "--color", "-h"]));
  });
});

describe("input validation and exit codes", () => {
  test("rejects invalid fixture versions and invalid colours with rc 2", () => {
    for (const args of [
      ["probe", "--fixture", "3.9", "--json"],
      ["theme", "--fixture", "3.9", "--color", "#1e90ff", "--json"],
      ["bootstrap", "--fixture", "3.9", "--color", "#1e90ff", "--json"],
    ]) {
      const result = runCli(args);
      expectUsageError(result, args.join(" "));
      expect(result.stderr).toContain("--fixture");
    }
    for (const args of [
      ["theme", "--color", "not-a-colour", "--json"],
      ["theme", "nope", "--json"],
      ["omegag", "--color", "zzz", "--json"],
      ["omegag", "nope", "--json"],
      ["bootstrap", "--fixture", "3.4", "--color", "nope", "--json"],
      ["theme", "--image", RED_PNG, "--color", "not-a-colour", "--json"],
      ["omegag", "--image", RED_PNG, "--color", "not-a-colour", "--json"],
      ["bootstrap", "--fixture", "3.4", "--image", RED_PNG, "--color", "not-a-colour", "--json"],
      ["theme", "--image", RED_PNG, "nope", "--json"],
      ["verify-image", "--png", RED_PNG, "--color", "ff00", "--json"],
    ]) {
      expectUsageError(runCli(args), args.join(" "));
    }
  });

  test("validates numeric flags strictly (NaN/Infinity/hex/exponent/out of range)", () => {
    for (const value of ["abc", "-5", "0", "1e2", "0x10", "Infinity", "NaN"]) {
      const result = runCli(["spatial", "--fixture", REST_HEX, "--window-ms", value, "--json"]);
      expectUsageError(result, `window-ms ${value}`);
    }
    const windowOk = runCli(["spatial", "--fixture", REST_HEX, "--window-ms", "250", "--json"]);
    expect(windowOk.status).toBe(0);
    const windowParsed = JSON.parse(windowOk.stdout) as { snapshot: { window_ms: number } };
    expect(windowParsed.snapshot.window_ms).toBe(250);

    for (const args of [
      ["theme", "--image", RED_PNG, "--x", "abc", "--json"],
      ["theme", "--image", RED_PNG, "--x", "-1", "--json"],
      ["theme", "--image", RED_PNG, "--y", "0x10", "--json"],
      ["theme", "#1e90ff", "--x", "abc", "--json"],
      ["omegag", "#1e90ff", "--y", "1e1", "--json"],
      ["bootstrap", "--fixture", "3.4", "--color", "#1e90ff", "--x", "abc", "--json"],
      ["theme", "--image", RED_PNG, "--x", "8", "--json"],
      ["theme", "--image", RED_PNG, "--y", "99", "--json"],
    ]) {
      expectUsageError(runCli(args), args.join(" "));
    }
    const bounds = runCli(["theme", "--image", RED_PNG, "--x", "8", "--json"]);
    expect(bounds.stderr).toContain("out of bounds");
    const sampled = runCli(["theme", "--image", RED_PNG, "--x", "0", "--y", "0", "--json"]);
    expect(sampled.status).toBe(0);
    const sampledTheme = JSON.parse(sampled.stdout) as { theme: { source: string; base: { hex6: string } } };
    expect(sampledTheme.theme.source).toBe(`${RED_PNG}@0,0`);
    expect(sampledTheme.theme.base.hex6).toBe("#ff0000");

    for (const value of ["abc", "0", "6", "1e1", "0x10", "Infinity", "-1"]) {
      expectUsageError(runCli(["omegag", "#1e90ff", "--profiles", value, "--json"]), `profiles ${value}`);
    }
    const profilesOk = runCli(["omegag", "#1e90ff", "--profiles", "3", "--json"]);
    expect(profilesOk.status).toBe(0);
    const profilesParsed = JSON.parse(profilesOk.stdout) as { toml: string };
    expect(profilesParsed.toml.startsWith("profiles = 3\n")).toBe(true);

    for (const value of ["abc", "-5", "256", "Infinity", "0x10", "1e2", "NaN"]) {
      expectUsageError(
        runCli(["verify-image", "--png", RED_PNG, "--tolerance", value, "--json"]),
        `tolerance ${value}`,
      );
    }
    for (const value of ["0", "-1", "abc", "0x10", "Infinity", "1e2"]) {
      expectUsageError(runCli(["verify-image", "--png", RED_PNG, "--width", value, "--json"]), `width ${value}`);
      expectUsageError(runCli(["verify-image", "--png", RED_PNG, "--height", value, "--json"]), `height ${value}`);
    }
  });

  test("missing input files and bad tmux binaries are usage errors (rc 2)", () => {
    const missing = join(TMP, "does-not-exist");
    for (const args of [
      ["theme", "--image", missing, "--json"],
      ["omegag", "--image", missing, "--json"],
      ["bootstrap", "--fixture", "3.4", "--image", missing, "--json"],
      ["theme", "--image", TMP, "--json"],
      ["spatial", "--fixture", missing, "--json"],
      ["spatial", "--fixture", REST_HEX, "--calibration", missing, "--json"],
      ["verify-image", "--png", missing, "--color", "ff0000", "--json"],
      ["verify-image", "--png", TMP, "--color", "ff0000", "--json"],
      ["probe", "--tmux-bin", join(TMP, "no-such-tmux"), "--json"],
      ["theme", "#1e90ff", "--emit", "--tmux-bin", join(TMP, "no-such-tmux"), "--json"],
      ["bootstrap", "--tmux-bin", join(TMP, "no-such-tmux"), "--color", "#1e90ff", "--json"],
    ]) {
      expectUsageError(runCli(args), args.join(" "));
    }
    const missingPng = runCli(["verify-image", "--png", missing, "--color", "ff0000", "--json"]);
    expect(missingPng.stderr).toContain("PNG not found");

    const bareMissing = runCli([
      "probe",
      "--tmux-bin",
      "zz-no-such-tmux-binary",
      "--temp-dir",
      join(TMP, "missing-bin-probe"),
      "--json",
    ]);
    expectUsageError(bareMissing);
  });

  test("verify-image: missing PNG rc2 stderr; malformed PNG rc1 JSON domain failure", () => {
    const missing = runCli(["verify-image", "--png", join(TMP, "missing.png"), "--color", "ff0000", "--json"]);
    expectUsageError(missing);
    expect(missing.stderr).toContain("PNG not found");

    const malformed = runCli(["verify-image", "--png", MALFORMED_PNG, "--color", "ff0000", "--json"]);
    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toBe("");
    const parsed = JSON.parse(malformed.stdout) as {
      ok: boolean;
      checks: Array<{ name: string; ok: boolean }>;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.checks.find((check) => check.name === "png.decode")?.ok).toBe(false);

    const withDefaultColor = runCli([
      "verify-image",
      "--png",
      RED_PNG,
      "--width",
      "8",
      "--height",
      "8",
      "--json",
    ]);
    const explicitColor = runCli([
      "verify-image",
      "--png",
      RED_PNG,
      "--color",
      "ff0000",
      "--width",
      "8",
      "--height",
      "8",
      "--json",
    ]);
    expect(withDefaultColor.status).toBe(1);
    expect(withDefaultColor.stdout).toBe(explicitColor.stdout);
    const verified = JSON.parse(withDefaultColor.stdout) as {
      checks: Array<{ name: string; ok: boolean; detail: string }>;
    };
    expect(verified.checks.find((check) => check.name === "png.decode")?.ok).toBe(true);
    expect(verified.checks.find((check) => check.name.startsWith("pixel["))?.ok).toBe(true);
    expect(withDefaultColor.stdout).toContain("target=[255,0,0]");
    expect(withDefaultColor.stdout).toContain("tolerance=32");
  });

  test("verify-autoresearch validates iterations, max-seconds, model, kind, and direction", () => {
    for (const args of [
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--iterations", "abc", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--iterations", "0", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--iterations", "1e2", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--max-seconds", "0", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--max-seconds", "-1", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--max-seconds", "0x10", "--json"],
      ["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--max-seconds", "Infinity", "--json"],
      ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "--model", "   ", "--json"],
      ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "--direction", "HIGHER", "--json"],
      ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "--direction", "sideways", "--json"],
      ["verify-autoresearch", "--kind", "widget", "--dir", "relative", "--json"],
      ["verify-autoresearch", "--json"],
    ]) {
      expectUsageError(runCli(args), args.join(" "));
    }
  });

  test("verify-autoresearch summary read/parse/git errors are rc 2", () => {
    for (const args of [
      ["verify-autoresearch", "--summary", join(TMP, "missing-summary.json"), "--json"],
      ["verify-autoresearch", "--summary", INVALID_SUMMARY_PATH, "--json"],
      ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "--commits-from", NON_REPO_DIR, "--json"],
    ]) {
      expectUsageError(runCli(args), args.join(" "));
    }
    const gitError = runCli([
      "verify-autoresearch",
      "--summary",
      CLEAN_SUMMARY_PATH,
      "--commits-from",
      NON_REPO_DIR,
      "--json",
    ]);
    expect(gitError.stderr).toContain("git evidence failed");
  });

  test("verify-autoresearch honors summary.direction higher fallback and keeps payload shape", () => {
    const higher = runCli(["verify-autoresearch", "--summary", HIGHER_SUMMARY_PATH, "--json"]);
    expect(higher.status).toBe(1);
    expect(higher.stderr).toBe("");
    const parsed = JSON.parse(higher.stdout) as {
      ok: boolean;
      verdict: { ok: boolean; improved: boolean; checks: Array<{ name: string; detail: string }> };
      summary: { direction: string };
    };
    expect(Object.keys(parsed)).toEqual(["ok", "verdict", "summary"]);
    expect(parsed.ok).toBe(false);
    expect(parsed.verdict.improved).toBe(true);
    expect(parsed.verdict.checks.find((check) => check.name === "improved")?.detail).toContain("higher is better");
    expect(parsed.verdict.checks.find((check) => check.name === "commits")?.ok).toBe(false);

    const explicitLower = runCli([
      "verify-autoresearch",
      "--summary",
      HIGHER_SUMMARY_PATH,
      "--direction",
      "lower",
      "--json",
    ]);
    expect(explicitLower.status).toBe(1);
    const lowerParsed = JSON.parse(explicitLower.stdout) as { ok: boolean };
    expect(lowerParsed.ok).toBe(false);

    const garbageDirection = runCli(["verify-autoresearch", "--summary", GARBAGE_DIRECTION_PATH, "--json"]);
    expect(garbageDirection.status).toBe(1);
    const garbageParsed = JSON.parse(garbageDirection.stdout) as { ok: boolean; verdict: { improved: boolean } };
    expect(garbageParsed.ok).toBe(false);
    expect(garbageParsed.verdict.improved).toBe(false);
  });

  test("verify-autoresearch live validation failure propagates exit code and stderr", () => {
    const jsonResult = runCli(["verify-autoresearch", "--kind", "colour", "--dir", "relative", "--json"]);
    expect(jsonResult.status).toBe(2);
    expect(jsonResult.stderr).toBe("");
    const payload = JSON.parse(jsonResult.stdout) as {
      ok: boolean;
      exitCode: number;
      summaryPath: null;
      summary: null;
      verdict: null;
      stdout: string;
      stderr: string;
    };
    expect(Object.keys(payload)).toEqual([
      "ok",
      "exitCode",
      "summaryPath",
      "summary",
      "verdict",
      "stdout",
      "stderr",
    ]);
    expect(payload.ok).toBe(false);
    expect(payload.exitCode).toBe(2);
    expect(payload.stderr).toContain("repoDir must be absolute");

    const textResult = runCli(["verify-autoresearch", "--kind", "colour", "--dir", "relative"]);
    expect(textResult.status).toBe(2);
    expect(textResult.stdout).toContain("autoresearch loop FAILED (exit 2)");
    expect(textResult.stderr).toContain("repoDir must be absolute");
  });

  test("bootstrap validates apply flags before probing or writing --out", () => {
    const absTmp = join(TMP, "apply-tmp");
    const cases: string[][] = [
      ["--tmux-bin", "tmux", "--color", "#1e90ff", "--apply"],
      ["--fixture", "3.4", "--color", "#1e90ff", "--apply", "--tmpdir", absTmp],
      ["--tmux-bin", "tmux", "--color", "#1e90ff", "--apply", "--tmpdir", "relative-tmp"],
      ["--tmux-bin", "tmux", "--color", "#1e90ff", "--apply", "--tmpdir", absTmp, "--socket", "bad name!"],
      ["--color", "#1e90ff", "--apply", "--tmpdir", absTmp],
      ["--fixture", "3.4", "--color", "#1e90ff", "--x", "abc"],
    ];
    for (const [index, extra] of cases.entries()) {
      const outPath = join(TMP, `bootstrap-should-not-exist-${index}.conf`);
      rmSync(outPath, { force: true });
      expectUsageError(runCli(["bootstrap", ...extra, "--out", outPath, "--json"]), extra.join(" "));
      expect(existsSync(outPath), extra.join(" ")).toBe(false);
    }

    const probeFailOut = join(TMP, "bootstrap-probe-fail.conf");
    const probeFail = runCli([
      "bootstrap",
      "--tmux-bin",
      "zz-no-such-tmux-binary",
      "--temp-dir",
      join(TMP, "missing-bin-bootstrap"),
      "--color",
      "#1e90ff",
      "--out",
      probeFailOut,
      "--json",
    ]);
    expectUsageError(probeFail);
    expect(existsSync(probeFailOut)).toBe(false);

    const outPath = join(TMP, "bootstrap-3.4.conf");
    const ok = runCli(["bootstrap", "--fixture", "3.4", "--color", "#1e90ff", "--out", outPath, "--json"]);
    expect(ok.status).toBe(0);
    expect(ok.stderr).toBe("");
    const payload = JSON.parse(ok.stdout) as {
      ok: boolean;
      outPath: string;
      conf: string;
      install: null;
      cleaned: null;
    };
    expect(Object.keys(payload)).toEqual([
      "ok",
      "outPath",
      "conf",
      "lines",
      "conflicts",
      "skipped",
      "install",
      "cleaned",
    ]);
    expect(payload.ok).toBe(true);
    expect(payload.outPath).toBe(outPath);
    expect(payload.install).toBeNull();
    expect(payload.cleaned).toBeNull();
    expect(readFileSync(outPath, "utf8")).toBe(payload.conf);
    expect(payload.conf).toContain("unbind-key -a -q -T bettermux");
    expect(payload.conf).toContain("set -g cursor-style block");
    expect(payload.conf).toContain("bind-key -T bettermux");
  });
});

describe("deterministic output and preserved smoke semantics", () => {
  test("probe fixture JSON includes cleaned:null; text output has no duplicate tmux prefix", () => {
    const jsonResult = runCli(["probe", "--fixture", "3.4", "--json"]);
    expect(jsonResult.status).toBe(0);
    const parsed = JSON.parse(jsonResult.stdout) as {
      tmux: { version: { raw: string } };
      dictionary: { bindings: unknown[] };
      cleaned: null;
    };
    expect(parsed.tmux.version.raw).toBe("tmux 3.4");
    expect(parsed.dictionary.bindings).toHaveLength(260);
    expect(parsed.cleaned).toBeNull();
    expect(Object.keys(parsed).at(-1)).toBe("cleaned");

    const text = runCli(["probe", "--fixture", "3.7"]);
    expect(text.status).toBe(0);
    expect(text.stdout.startsWith("tmux 3.7: 275 bindings, 0 errors")).toBe(true);
    expect(text.stdout).not.toContain("tmux tmux");
  });

  test("theme and spatial preserve showcase semantics", () => {
    const theme = runCli([
      "theme",
      "#1e90ff",
      "--emit",
      "--fixture",
      "3.7",
      "--temp-dir",
      join(TMP, "theme-td"),
      "--json",
    ]);
    expect(theme.status).toBe(0);
    const themeParsed = JSON.parse(theme.stdout) as {
      ok: boolean;
      theme: { roles: { fg: { hex6: string } }; contrast: { fgOnBg: string; accentOnBg: string } };
      emitted?: { lines: string[] };
    };
    expect(themeParsed.ok).toBe(true);
    expect(themeParsed.theme.roles.fg.hex6).toBe("#78bcff");
    expect(themeParsed.theme.contrast).toEqual({ fgOnBg: "7.12:1", accentOnBg: "4.43:1" });
    expect(themeParsed.emitted?.lines ?? []).toContain("set -g prompt-cursor-style block");

    const spatial = runCli(["spatial", "--fixture", NOSE_UP_HEX, "--json"]);
    expect(spatial.status).toBe(0);
    const spatialParsed = JSON.parse(spatial.stdout) as { ok: boolean; snapshot: { pose: { tilt: string } } };
    expect(spatialParsed.ok).toBe(true);
    expect(spatialParsed.snapshot.pose.tilt).toBe("nose up 60 deg");

    const omegag = runCli(["omegag", "#1e90ff", "--prefix", "C-Space", "--out", join(TMP, "ds4cc.toml"), "--json"]);
    expect(omegag.status).toBe(0);
    const omegagParsed = JSON.parse(omegag.stdout) as { toml: string; warnings: string[] };
    expect(omegagParsed.warnings).toEqual([]);
    expect(omegagParsed.toml).toContain("[gyro]");
    expect(omegagParsed.toml).toContain("sensitivity = 12.0");
    expect(omegagParsed.toml).toContain("dead_zone = 1.5");
  });

  test("normal verb JSON is byte-identical across repeated runs", () => {
    const commands: Array<{ args: string[]; status: number }> = [
      { args: ["probe", "--fixture", "3.4", "--json"], status: 0 },
      { args: ["theme", "#1e90ff", "--emit", "--fixture", "3.7", "--json"], status: 0 },
      { args: ["spatial", "--fixture", NOSE_UP_HEX, "--json"], status: 0 },
      { args: ["omegag", "--color", "#1e90ff", "--prefix", "C-Space", "--json"], status: 0 },
      { args: ["verify-autoresearch", "--summary", CLEAN_SUMMARY_PATH, "--json"], status: 1 },
    ];
    for (const { args, status } of commands) {
      const first = runCli(args);
      const second = runCli(args);
      expect(first.status, args.join(" ")).toBe(status);
      expect(second.status, args.join(" ")).toBe(status);
      expect(first.stderr, args.join(" ")).toBe("");
      expect(second.stderr, args.join(" ")).toBe("");
      expect(first.stdout, args.join(" ")).toBe(second.stdout);
      expect(first.stdout.endsWith("\n"), args.join(" ")).toBe(true);
    }
  });

  test("live probe honors BETTERMUX_PROBE_TMPDIR fallback when --temp-dir is omitted", () => {
    if (!existsSync(TMUX_34)) return;
    if (Buffer.byteLength(join(ENV_TMP, "tmux-0000000000-zz")) > 90) return;
    rmSync(ENV_TMP, { recursive: true, force: true });
    const result = runCli(["probe", "--tmux-bin", TMUX_34, "--json"], { BETTERMUX_PROBE_TMPDIR: ENV_TMP });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    const parsed = JSON.parse(result.stdout) as { tmux: { bin: string }; cleaned: boolean };
    expect(parsed.tmux.bin).toBe(TMUX_34);
    expect(parsed.cleaned).toBe(true);
    if (existsSync(ENV_TMP)) expect(readdirSync(ENV_TMP)).toEqual([]);
    rmSync(ENV_TMP, { recursive: true, force: true });
  });

  test("bootstrap apply domain failure keeps rc 1 JSON and prints install errors in text mode", () => {
    if (!existsSync(TMUX_34)) return;
    const probeTd = join(TMP_ROOT, "pt3");
    if (Buffer.byteLength(join(probeTd, "tmux-0000000000-zz")) > 90) return;
    rmSync(probeTd, { recursive: true, force: true });
    const longTmp = join(TMP, "x".repeat(110));
    const args = [
      "bootstrap",
      "--tmux-bin",
      TMUX_34,
      "--temp-dir",
      probeTd,
      "--color",
      "#1e90ff",
      "--apply",
      "--tmpdir",
      longTmp,
      "--socket",
      "cli-test-domain-fail",
    ];
    try {
      const jsonResult = runCli([...args, "--json"]);
      expect(jsonResult.status).toBe(1);
      expect(jsonResult.stderr).toBe("");
      const payload = JSON.parse(jsonResult.stdout) as {
        ok: boolean;
        install: { ok: boolean; errors: string[] } | null;
      };
      expect(payload.ok).toBe(false);
      expect(payload.install?.ok).toBe(false);
      expect(payload.install?.errors.some((entry) => entry.includes("socket path too long"))).toBe(true);
      expect(existsSync(longTmp)).toBe(false);

      const textResult = runCli(args);
      expect(textResult.status).toBe(1);
      expect(textResult.stdout).toContain("FAIL bettermux config");
      expect(textResult.stderr).toContain("install error: socket path too long");
    } finally {
      rmSync(probeTd, { recursive: true, force: true });
    }
  });
});
