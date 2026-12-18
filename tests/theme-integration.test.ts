/**
 * Integration checks for the theme/emit axis: universal muted contrast floor,
 * exported version label helper and emitter skipped propagation into bootstrap.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO_ROOT } from "../src/paths.ts";
import { contrastRatio, themeFromColor } from "../src/theme/index.ts";
import { tmuxVersionLabel } from "../src/tmux/index.ts";

function runCli(args: string[]) {
  return spawnSync("/home/vgpnk/.local/bin/bun", [join(REPO_ROOT, "bin", "bettermux.ts"), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60000,
  });
}

describe("theme integration hardening", () => {
  test("tmuxVersionLabel is re-exported from the tmux slice index", () => {
    expect(tmuxVersionLabel(undefined)).toBe("unknown");
    expect(tmuxVersionLabel({ raw: "tmux 3.7\n", major: 3, minor: 7, patch: 0 })).toBe("3.7");
    expect(tmuxVersionLabel({ raw: " \t", major: 3, minor: 8, patch: 2 })).toBe("3.8.2");
  });

  test("muted stays at least 2:1 against bg across threshold and dark bases", () => {
    const inputs = [
      "#1e90ff",
      "#663399",
      "#c70904",
      "#000000",
      "#ffffff",
      "#6c6c6c",
      "#6d6d6d",
      "#767676",
      "#d90000",
      "#123456",
      "#800000",
      "#00ff00",
      "#ff8800",
      "#101010",
      "#202020",
    ];
    for (const input of inputs) {
      const model = themeFromColor(input);
      expect(model.roles.muted.hex6).not.toBe(model.roles.bg.hex6);
      expect(contrastRatio(model.roles.muted.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(model.roles.fg.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(model.roles.alert.rgb, model.roles.bg.rgb)).toBeGreaterThanOrEqual(4.5);
    }
    const pinned = themeFromColor("#1e90ff");
    expect(pinned.roles.muted.hex6).toBe("#1563af");
    expect(pinned.roles.fg.hex6).toBe("#78bcff");
  });

  test("bootstrap --json surfaces emitter-skipped prompt options per tmux version", () => {
    const cases: { version: "3.4" | "3.7" | "3.8"; skipped: string[]; forbidden: string[] }[] = [
      {
        version: "3.4",
        skipped: [
          "prompt-cursor-style",
          "prompt-cursor-colour",
          "prompt-command-cursor-colour",
          "prompt-command-cursor-style",
        ],
        forbidden: ["prompt-cursor-", "prompt-command-cursor-"],
      },
      {
        version: "3.7",
        skipped: ["prompt-command-cursor-colour"],
        forbidden: ["prompt-command-cursor-colour"],
      },
      { version: "3.8", skipped: [], forbidden: [] },
    ];
    for (const { version, skipped, forbidden } of cases) {
      const result = runCli(["bootstrap", "--fixture", version, "--color", "#1e90ff", "--json"]);
      expect(result.status).toBe(0);
      const payload = JSON.parse(result.stdout) as {
        ok: boolean;
        conf: string;
        skipped: { name: string; reason: string }[];
      };
      expect(payload.ok).toBe(true);
      expect(payload.skipped.map((entry) => entry.name)).toEqual(skipped);
      for (const name of skipped) {
        const entry = payload.skipped.find((candidate) => candidate.name === name);
        expect(entry?.reason.length).toBeGreaterThan(0);
      }
      for (const name of forbidden) {
        expect(payload.conf).not.toContain(`set -g ${name}`);
      }
      expect(payload.conf).toContain("set -g status-style");
      expect(payload.conf).toContain("bind-key -T prefix");
    }
  });
});
