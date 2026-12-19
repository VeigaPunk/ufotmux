/**
 * Demo: omegag-compatible TOML, deterministic, zero siblings.
 *
 * The CLI wires [lightbar] from the theme base colour via lightbarRgb()
 * (src/theme/emit.ts:102-104); this demo passes that RGB directly, so the
 * emitter is exercised without importing the theme slice.
 *
 * TOML is asserted with plain line/regex extraction so the demo runs on Bun
 * and Node 24 alike (no Bun.TOML dependency).
 */
import { createHash } from "node:crypto";
import { emitOmegaGConfig } from "../src/omegag/index.ts";

const result = emitOmegaGConfig({ prefix: "C-Space", profiles: 2, lightbar: [30, 144, 255] });
const { toml, warnings } = result;

const buttonSection = toml.split(/^\[/m).find((block) => block.startsWith("buttons]")) ?? "";
const buttonKeys = buttonSection
  .split("\n")
  .map((line) => /^([a-z0-9_]+) = /.exec(line)?.[1])
  .filter((key): key is string => key !== undefined);
const lightbarBlock = toml.split(/^\[/m).find((block) => block.startsWith("lightbar]")) ?? "";
const lightbar = Object.fromEntries(
  lightbarBlock
    .split("\n")
    .map((line) => /^([rgb]) = (\d+)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => [match[1]!, Number(match[2])]),
);

process.stdout.write(
  `${JSON.stringify(
    {
      demo: "omegag-emit",
      toml_sha256: createHash("sha256").update(toml).digest("hex"),
      toml_bytes: Buffer.byteLength(toml, "utf8"),
      toml_lines: toml.split("\n").length - 1,
      button_keys: buttonKeys.length,
      controls: buttonKeys.filter((key) => !key.endsWith("_long")).length,
      warnings,
      auto_detect_false: /^auto_detect = false$/m.test(toml),
      prefix: /^prefix = '([^']*)'$/m.exec(toml)?.[1] ?? null,
      lightbar,
    },
    null,
    2,
  )}\n`,
);
