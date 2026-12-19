/**
 * Demo: live isolated tmux probe (raw). No sibling checkouts, no dictionary:
 * the probe runs a private `tmux -L <unique> -f /dev/null` server, reads a pane
 * pty for DECRQSS/DECRQM replies, then always kills the server + unlinks the socket.
 *
 * Usage: bun demos/probe-live.ts [--tmux-bin /path/to/tmux]
 */
import { probeTmux } from "../src/tmux/probe.ts";

const index = process.argv.indexOf("--tmux-bin");
const bin = index >= 0 ? process.argv[index + 1] : "tmux";
if (bin === undefined) throw new Error("--tmux-bin requires a path");
const result = await probeTmux(bin, { tempDir: process.env.BETTERMUX_PROBE_TMPDIR });
const counts = {
  version: result.raw.version.trim(),
  global_options: result.raw.optionsGlobal.split("\n").filter(Boolean).length,
  window_options: result.raw.optionsWindow.split("\n").filter(Boolean).length,
  server_options: result.raw.optionsServer.split("\n").filter(Boolean).length,
  commands: result.raw.commands.split("\n").filter(Boolean).length,
  list_keys_lines: result.raw.listKeys.split("\n").filter(Boolean).length,
  decrqss: result.raw.decrqssReplyHex,
  decrqm12: result.raw.decrqm12ReplyHex,
  cleaned: result.cleaned,
};
process.stdout.write(`${JSON.stringify({ demo: "probe-live", counts }, null, 2)}\n`);
