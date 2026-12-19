/**
 * Demo: capability facets + raw catalogue derived from committed tmux probe
 * fixtures. Pure: no sibling checkouts, no tmux binary, no network.
 *
 * Facet derivation takes a DictionarySummary. The probe's own facet logic reads
 * `dictionary.hasMoveTable` plus `listKeys`, so an empty dictionary is supplied
 * here and the raw `-T move` scan is applied directly (src/tmux/capabilities.ts:311).
 */
import { deriveCapabilities, readFixtureRaw } from "../src/tmux/index.ts";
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

const lines = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "");
// Count the binding table from the `bind-key -T <table>` argument only: the same
// `-T` flag also appears inside binding commands (command-prompt -T target/window-target)
// and inside quoted display-menu arguments, which is why a whole-line scan overcounts.
const tables = (keys: string): string[] =>
  [
    ...new Set(
      lines(keys)
        .map((line) => /^bind-key\s+-T\s+([A-Za-z0-9_-]+)\s/.exec(line)?.[1])
        .filter((name): name is string => name !== undefined),
    ),
  ].sort();

const versions = (["3.4", "3.7", "3.8"] as const).map((version) => {
  const raw = readFixtureRaw(version);
  const keys = raw.listKeys;
  const caps = deriveCapabilities(raw, EMPTY);
  const facets = Object.fromEntries(
    Object.entries(caps.facets).map(([name, facet]) => [name, facet.supported]),
  );
  return {
    version,
    facet_count: Object.values(facets).filter(Boolean).length,
    facets,
    raw: {
      commands: lines(raw.commands).length,
      bindings: lines(keys).length,
      binding_tables: tables(keys).length,
      global_options: lines(raw.optionsGlobal).length,
      window_options: lines(raw.optionsWindow).length,
      server_options: lines(raw.optionsServer).length,
      decrqss_reply: raw.decrqssReplyHex,
      decrqm12_reply: raw.decrqm12ReplyHex,
    },
  };
});

process.stdout.write(`${JSON.stringify({ demo: "tmux-probe-fixtures", versions }, null, 2)}\n`);
