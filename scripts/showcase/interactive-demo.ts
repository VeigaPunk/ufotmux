#!/usr/bin/env bun
/**
 * Interactive and non-interactive public capability showcase.
 *
 * It drives the real CLI in child processes rather than reimplementing any
 * capability. Source checkouts use bin/bettermux.ts; release packages use the
 * adjacent bettermux.mjs. Fixture and image demonstrations need no network,
 * tmux binary, python3, or sibling checkout.
 *
 * Usage: bun scripts/showcase/interactive-demo.ts [--once] [--json] [--only ID]
 *        bun showcase.mjs --once --json
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SOURCE_ROOT = resolve(SCRIPT_DIR, "../..");
const ACTIONS = ["probe-3.4", "probe-3.7", "probe-3.8", "theme", "bootstrap", "omegag", "image"] as const;
type Action = (typeof ACTIONS)[number];
type JsonObject = Record<string, unknown>;

function object(value: unknown, label: string): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} did not return a JSON object`);
  }
  return value as JsonObject;
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} did not return an array`);
  return value;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function sourcePath(...parts: string[]): string {
  const fromSource = join(SOURCE_ROOT, ...parts);
  if (existsSync(fromSource)) return fromSource;
  return join(SCRIPT_DIR, ...parts);
}

const cliCandidates = [
  process.env.BETTERMUX_CLI,
  join(SOURCE_ROOT, "bin", "bettermux.ts"),
  join(SCRIPT_DIR, "bettermux.mjs"),
].filter((candidate): candidate is string => candidate !== undefined);
const cli = cliCandidates.find((candidate) => existsSync(candidate));
if (cli === undefined) {
  throw new Error("cannot locate bettermux CLI; set BETTERMUX_CLI to bin/bettermux.ts or bettermux.mjs");
}
const png = sourcePath("demos", "fixtures", "red8.png");
const sidecar = sourcePath("demos", "fixtures", "red8.png.generation.json");
if (!existsSync(png) || !existsSync(sidecar)) {
  throw new Error("showcase fixtures are missing: expected demos/fixtures/red8.png and its generation sidecar");
}

function commandFor(action: Action): string[] {
  switch (action) {
    case "probe-3.4":
    case "probe-3.7":
    case "probe-3.8":
      return ["probe", "--fixture", action.slice(-3), "--json"];
    case "theme":
      return ["theme", "#1e90ff", "--emit", "--fixture", "3.8", "--json"];
    case "bootstrap":
      return ["bootstrap", "#1e90ff", "--fixture", "3.8", "--json"];
    case "omegag":
      return ["omegag", "#1e90ff", "--session", "main", "--window", "main:0", "--prefix", "C-Space", "--json"];
    case "image":
      return [
        "verify-image", "--png", png, "--sidecar", sidecar, "--color", "ff0000",
        "--width", "8", "--height", "8", "--json",
      ];
  }
}

function execute(action: Action): JsonObject {
  // A verifier may orchestrate this Node-compatible driver while requiring Bun for every capability child.
  const runtime = process.env.BETVERIFY_BUN_BIN ?? process.execPath;
  const child = spawnSync(process.env.BUN_BIN ?? runtime, [cli, ...commandFor(action)], {
    cwd: SCRIPT_DIR,
    env: {
      ...process.env,
      RB_ROSEBUTTON_DIR: "/nonexistent/rosebutton",
      RB_XXT_DIR: "/nonexistent/rosebuttonxxt",
      RB_ROSEBUTTON_AGENT_DIR: "/nonexistent/rosebutton-agent",
      RB_OMEGAG_DIR: "/nonexistent/omegag",
      RB_OPDOMP_DIR: "/nonexistent/opdomp",
    },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  });
  if (child.error !== undefined) throw new Error(`${action}: ${child.error.message}`);
  if (child.status !== 0) {
    const detail = (child.stderr || child.stdout).trim().split("\n")[0] ?? "unknown error";
    throw new Error(`${action}: exit ${String(child.status)}: ${detail}`);
  }
  return object(JSON.parse(child.stdout), action);
}

function summarize(action: Action, payload: JsonObject): JsonObject {
  if (action.startsWith("probe-")) {
    const dictionary = object(payload.dictionary, `${action}.dictionary`);
    const facets = Object.values(object(payload.facets, `${action}.facets`))
      .map((facet) => object(facet, `${action}.facet`));
    return {
      bindings: dictionary.bindings === undefined ? 0 : array(dictionary.bindings, "bindings").length,
      binding_errors: dictionary.bindingErrors,
      facets_supported: facets.filter((facet) => facet.supported === true).length,
      facets_total: facets.length,
    };
  }
  if (action === "theme") {
    const theme = object(payload.theme, "theme");
    const emitted = object(payload.emitted, "emitted");
    return {
      base: object(theme.base, "theme.base").hex6,
      tmux_colour: object(theme.base, "theme.base").tmuxColour,
      emitted_lines: array(emitted.lines, "emitted.lines").length,
      skipped: array(emitted.skipped, "emitted.skipped").length,
    };
  }
  if (action === "bootstrap") {
    const lines = array(payload.lines, "bootstrap.lines");
    return {
      config_lines: lines.length,
      config_sha256: sha256(String(payload.conf)),
      skipped: array(payload.skipped, "bootstrap.skipped").length,
      conflicts: array(payload.conflicts, "bootstrap.conflicts").length,
    };
  }
  if (action === "omegag") {
    const toml = String(payload.toml);
    return {
      toml_lines: toml.split("\n").length - 1,
      toml_sha256: sha256(toml),
      warnings: array(payload.warnings, "omegag.warnings"),
    };
  }
  const checks = array(payload.checks, "image.checks");
  return {
    ok: payload.ok,
    checks: checks.length,
    failed: checks.filter((check) => object(check, "image.check").ok !== true).length,
    center: object(payload.metrics, "image.metrics").center,
    coverage: object(payload.metrics, "image.metrics").inToleranceFraction,
  };
}

function run(actions: readonly Action[]): { ok: boolean; results: Record<string, JsonObject>; errors: Record<string, string> } {
  const results: Record<string, JsonObject> = {};
  const errors: Record<string, string> = {};
  for (const action of actions) {
    try {
      results[action] = summarize(action, execute(action));
    } catch (error) {
      errors[action] = error instanceof Error ? error.message : String(error);
    }
  }
  return { ok: Object.keys(errors).length === 0, results, errors };
}

const args = process.argv.slice(2);
const known: Record<string, true> = { "--once": true, "--json": true, "--only": true, "--help": true, "-h": true };
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]!;
  if (known[arg] !== true) throw new Error(`unknown option ${arg}`);
  if (arg === "--only") {
    if (args[index + 1] === undefined) throw new Error("--only requires a capability id");
    index += 1;
  }
}
if (args.includes("--help") || args.includes("-h")) {
  console.log(`bettermux interactive showcase\n\nKeys: 1/2/3 probe tmux fixtures, t theme, b bootstrap, o omegag, i image, a all, q quit.\nNon-interactive: --once [--json] [--only ${ACTIONS.join("|")}]`);
} else {
  const onlyIndex = args.indexOf("--only");
  const only = onlyIndex >= 0 ? args[onlyIndex + 1] : undefined;
  if (only !== undefined && !ACTIONS.includes(only as Action)) {
    throw new Error(`--only must be one of ${ACTIONS.join(", ")}`);
  }
  const selected: readonly Action[] = only === undefined ? ACTIONS : [only as Action];
  if (args.includes("--once") || args.includes("--json") || !process.stdin.isTTY || !process.stdout.isTTY) {
    const report = run(selected);
    if (args.includes("--json")) {
      console.log(JSON.stringify({ kind: "bettermux-showcase-v1", ...report }, null, 2));
    } else {
      for (const action of selected) {
        const error = report.errors[action];
        console.log(error === undefined
          ? `PASS ${action} ${JSON.stringify(report.results[action])}`
          : `FAIL ${action}: ${error}`);
      }
      console.log(report.ok ? `showcase OK (${selected.length} capabilities)` : "showcase FAILED");
    }
    process.exitCode = report.ok ? 0 : 1;
  } else {
    const keyActions: Record<string, readonly Action[]> = {
      "1": ["probe-3.4"], "2": ["probe-3.7"], "3": ["probe-3.8"],
      t: ["theme"], b: ["bootstrap"], o: ["omegag"], i: ["image"], a: ACTIONS,
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const draw = (): void => {
      process.stdout.write("\x1b[2J\x1b[Hbettermux standalone showcase\r\n\r\n[1] probe tmux 3.4  [2] probe tmux 3.7  [3] probe tmux 3.8\r\n[t] theme  [b] bootstrap  [o] omegag  [i] image verify\r\n[a] run all  [q or Ctrl-C] quit\r\n");
    };
    const close = (): void => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\r\n");
    };
    let showingResult = false;
    draw();
    process.stdin.on("data", (chunk: Buffer) => {
      if (showingResult) return;
      const key = chunk.toString("utf8").toLowerCase();
      if (key === "q" || key === "\u0003") {
        close();
        return;
      }
      const actions = keyActions[key];
      if (actions === undefined) {
        draw();
        process.stdout.write("Unknown key; choose 1/2/3/t/b/o/i/a/q.\r\n");
        return;
      }
      showingResult = true;
      process.stdin.setRawMode(false);
      const report = run(actions);
      process.stdout.write("\x1b[2J\x1b[H");
      for (const action of actions) {
        process.stdout.write(`${report.errors[action] === undefined ? "PASS" : "FAIL"} ${action}\r\n`);
        process.stdout.write(`${JSON.stringify(report.results[action] ?? { error: report.errors[action] }, null, 2).replaceAll("\n", "\r\n")}\r\n\r\n`);
      }
      process.stdout.write("Press any key to return, q to quit.\r\n");
      process.stdin.setRawMode(true);
      process.stdin.once("data", (next: Buffer) => {
        showingResult = false;
        if (next.toString("utf8").toLowerCase() === "q" || next.toString("utf8") === "\u0003") close();
        else draw();
      });
    });
  }
}
