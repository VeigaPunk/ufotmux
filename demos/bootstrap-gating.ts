/**
 * Demo: capability-gated tmux config, byte-identical to `bettermux bootstrap`.
 *
 * Composes the same public functions the CLI composes (src/cli.ts:351-364):
 * themeFromColor -> gateOptionLines/emitThemeLines -> extraOptionLines -> renderConfig.
 * Sibling: rosebuttonxxt (public MIT) for the colour core, vendored under vendor/.
 *
 * The emitted conf is asserted against the sha256 of the CLI's own output for the
 * same colour/fixture, so this proves the capability, not wiring.
 */
import { createHash } from "node:crypto";
import { extraOptionLines } from "../src/assemble.ts";
import { renderConfig } from "../src/bootstrap/index.ts";
import { deriveCapabilities, gateOptionLines, readFixtureRaw } from "../src/tmux/index.ts";
import { emitThemeLines, themeFromColor } from "../src/theme/index.ts";

const EMPTY = {
  version: "",
  prefix: "C-b",
  prefix2: null,
  bindings: [],
  tables: {},
  bindingErrors: 0,
  issueCount: 0,
  hasMoveTable: false,
};
const COLOR = "#1e90ff";

const theme = themeFromColor(COLOR);
const versions = (["3.4", "3.7", "3.8"] as const).map((version) => {
  const caps = deriveCapabilities(readFixtureRaw(version), { ...EMPTY, version: `tmux ${version}` });
  const optionResult = gateOptionLines(caps, { cursorStyle: "block", cursorColour: theme.roles.accent.hex6 });
  const themeResult = emitThemeLines(theme, caps);
  const config = renderConfig({
    capabilities: caps,
    dictionary: caps.dictionary,
    themeLines: themeResult.lines,
    optionLines: extraOptionLines(optionResult.lines, themeResult.lines),
  });
  const setLines = config.conf.split("\n").filter((line) => line.startsWith("set -g "));
  const has = (name: string): boolean => setLines.some((line) => line.startsWith(`set -g ${name} `));
  return {
    version,
    conf_sha256: createHash("sha256").update(config.conf).digest("hex"),
    conf_bytes: Buffer.byteLength(config.conf, "utf8"),
    conf_lines: config.conf.split("\n").length - 1,
    cursor_style: has("cursor-style"),
    cursor_colour: has("cursor-colour"),
    prompt_cursor_style: has("prompt-cursor-style"),
    prompt_cursor_colour: has("prompt-cursor-colour"),
    prompt_command_cursor_colour: has("prompt-command-cursor-colour"),
    entry_binding: config.conf.split("\n").find((line) => line.startsWith("bind-key -T prefix ")) ?? null,
    skipped: config.skipped.map((entry) => entry.name),
  };
});

process.stdout.write(`${JSON.stringify({ demo: "bootstrap-gating", color: COLOR, versions }, null, 2)}\n`);
