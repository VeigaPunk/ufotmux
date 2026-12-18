/**
 * End-to-end gate for the theme/emit verification script.
 *
 * Runs `bun scripts/verify-theme.ts --json` from the repo root and validates
 * the JSON report, the gitignored `out/verify-theme.json` artifact, and the
 * required check names (including live tmux 3.4/3.7/3.8, which are honestly
 * skipped when the binaries are absent).
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";

interface VerifyCheck {
  name: string;
  ok: boolean;
  detail: string;
}

interface VerifyReport {
  schema: string;
  ok: boolean;
  total: number;
  failed: number;
  checks: VerifyCheck[];
}

const OUT_DIR = join(REPO_ROOT, "out");
const REPORT_PATH = join(OUT_DIR, "verify-theme.json");
const BUN_BIN = process.execPath || "/home/vgpnk/.local/bin/bun";

const REQUIRED_CHECKS = [
  "color-core",
  "roles",
  "emit-fixture-3.4",
  "emit-fixture-3.7",
  "emit-fixture-3.8",
  "live-3.4",
  "live-3.7",
  "live-3.8",
  "omegag-lightbar",
] as const;

describe("theme live verification gate", () => {
  test(
    "scripts/verify-theme.ts --json passes and writes out/verify-theme.json",
    () => {
      rmSync(REPORT_PATH, { force: true });
      const result = spawnSync(BUN_BIN, ["scripts/verify-theme.ts", "--json"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      const stdout = typeof result.stdout === "string" ? result.stdout : "";
      const stderr = typeof result.stderr === "string" ? result.stderr : "";
      const diagnostics = `status=${String(result.status)} error=${result.error?.message ?? "none"}\nstderr=${stderr}\nstdout=${stdout}`;
      if (result.error !== undefined) {
        throw new Error(`failed to spawn verify-theme: ${diagnostics}`);
      }
      expect(result.status).toBe(0);
      if (result.status !== 0) {
        throw new Error(`verify-theme exited non-zero: ${diagnostics}`);
      }

      let report: VerifyReport;
      try {
        report = JSON.parse(stdout) as VerifyReport;
      } catch (error) {
        throw new Error(
          `verify-theme --json stdout is not JSON: ${error instanceof Error ? error.message : String(error)}\n${diagnostics}`,
        );
      }
      expect(report.schema).toBe("bettermux-verify-theme-v1");
      expect(report.ok).toBe(true);
      expect(report.failed).toBe(0);
      expect(report.total).toBe(report.checks.length);
      expect(report.total).toBeGreaterThanOrEqual(12);

      const names = report.checks.map((check) => check.name);
      for (const required of REQUIRED_CHECKS) {
        const found = report.checks.find((check) => check.name === required);
        if (found === undefined) {
          throw new Error(`missing check ${required}; got [${names.join(", ")}]`);
        }
        expect(found.detail.length).toBeGreaterThan(0);
        expect(found.ok).toBe(true);
      }
      const fixtureChecks = report.checks.filter((check) =>
        check.name.startsWith("emit-fixture-"),
      );
      expect(fixtureChecks.length).toBeGreaterThanOrEqual(3);
      expect(fixtureChecks.every((check) => check.ok)).toBe(true);
      expect(report.checks.some((check) => check.name.includes("omegag") && check.ok)).toBe(true);
      expect(report.checks.some((check) => check.name === "theme-from-image" && check.ok)).toBe(
        true,
      );
      expect(report.checks.some((check) => check.name === "option-names" && check.ok)).toBe(true);

      for (const { name, path } of [
        { name: "live-3.4", path: "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux" },
        { name: "live-3.7", path: "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux" },
      ]) {
        const live = report.checks.find((check) => check.name === name);
        if (live === undefined) throw new Error(`missing ${name} check`);
        if (!existsSync(path)) {
          expect(live.detail).toBe(`skipped: ${path} absent`);
        } else {
          expect(live.detail.includes("cleanup=ok")).toBe(true);
        }
      }
      const live38 = report.checks.find((check) => check.name === "live-3.8");
      if (live38 === undefined) throw new Error("missing live-3.8 check");
      const pathHasTmux = (process.env.PATH ?? "")
        .split(":")
        .filter((entry) => entry !== "")
        .some((entry) => existsSync(join(entry, "tmux")));
      if (!existsSync("/usr/bin/tmux") && !pathHasTmux) {
        expect(live38.detail).toBe("skipped: /usr/bin/tmux absent");
      } else {
        expect(live38.detail.includes("cleanup=ok")).toBe(true);
      }

      expect(existsSync(REPORT_PATH)).toBe(true);
      const onDisk = JSON.parse(readFileSync(REPORT_PATH, "utf8")) as VerifyReport;
      expect(onDisk.schema).toBe("bettermux-verify-theme-v1");
      expect(onDisk.ok).toBe(true);
      expect(onDisk.failed).toBe(0);
      expect(onDisk.total).toBe(onDisk.checks.length);
      expect(onDisk).toEqual(report);

      if (typeof result.pid === "number" && result.pid > 0) {
        for (const version of ["3.4", "3.7", "3.8"]) {
          expect(
            existsSync(join(OUT_DIR, "theme-verify-tmp", `run-${version}-${result.pid}`)),
          ).toBe(false);
          expect(
            existsSync(join(OUT_DIR, "theme-verify-tmp", `probe-${version}`)),
          ).toBe(false);
        }
        expect(
          existsSync(join(OUT_DIR, "theme-verify-tmp", `image-fallback-${result.pid}`)),
        ).toBe(false);
      }
      try {
        rmdirSync(join(OUT_DIR, "theme-verify-tmp"));
      } catch {
        // missing or still holds another run's temp dirs
      }
    },
    60_000,
  );
});
