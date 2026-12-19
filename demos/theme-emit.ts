/** Demo: colour theme + capability-gated style emission (sibling: rosebuttonxxt, public MIT). */
import { createHash } from "node:crypto";
import { emitThemeLines, themeFromColor } from "../src/theme/index.ts";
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

const theme = themeFromColor("#1e90ff");
const out = (["3.4", "3.7"] as const).map((version) => {
  const caps = deriveCapabilities(readFixtureRaw(version), { ...EMPTY, version: `tmux ${version}` });
  const emitted = emitThemeLines(theme, caps);
  return {
    version,
    lines: emitted.lines,
    skipped: emitted.skipped,
    sha256: createHash("sha256").update(emitted.lines.join("\n")).digest("hex"),
  };
});

process.stdout.write(
  `${JSON.stringify(
    {
      demo: "theme-emit",
      base: theme.base,
      roles: theme.roles,
      contrast: theme.contrast,
      versions: out,
    },
    null,
    2,
  )}\n`,
);
