/**
 * Parent-owned assembly helpers shared by the CLI, verification harness and
 * integration tests.
 */

function optionName(line: string): string | null {
  const match = /^set -g ([A-Za-z0-9_-]+)/.exec(line);
  return match === null ? null : match[1]!;
}

/**
 * Return capability-gated option lines that the theme did not already set.
 * `emitThemeLines` owns cursor colours/styles and prompt-cursor colour/style;
 * `gateOptionLines` additionally contributes `prompt-command-cursor-style`
 * (and any future gated options), so the two lists are combined without
 * emitting the same `set -g <name>` twice.
 */
export function extraOptionLines(optionLines: readonly string[], themeLines: readonly string[]): string[] {
  const covered = new Set<string>();
  for (const line of themeLines) {
    const name = optionName(line);
    if (name !== null) covered.add(name);
  }
  return optionLines.filter((line) => {
    const name = optionName(line);
    return name === null || !covered.has(name);
  });
}
