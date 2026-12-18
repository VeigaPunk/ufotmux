import { readFileSync } from "node:fs";
import { TMUX_FACET_NAMES } from "../contracts";
import type {
  DictionarySummary,
  TmuxCapabilities,
  TmuxFacet,
  TmuxFacetName,
  TmuxProbeRaw,
} from "../contracts";
import { fixturePath } from "../paths";
import { parseTmuxVersion } from "./version";

export type FixtureTmuxVersion = "3.4" | "3.7" | "3.8";

export interface DecrqssReply {
  replied: boolean;
  cursorStyle: number | null;
  replyHex: string;
}

export interface Decrqm12Reply {
  replied: boolean;
  blink: "blink" | "steady" | null;
  replyHex: string;
}

/** Read one committed raw probe fixture snapshot (`src/fixtures/tmux/<version>`). */
export function readFixtureRaw(version: FixtureTmuxVersion): TmuxProbeRaw {
  const read = (file: string) => readFileSync(fixturePath("tmux", version, file), "utf8");
  const cursorData: unknown = JSON.parse(read("cursor.json"));
  let decrqssReplyHex = "";
  let decrqm12ReplyHex = "";
  if (typeof cursorData === "object" && cursorData !== null) {
    if ("decrqssReplyHex" in cursorData && typeof cursorData.decrqssReplyHex === "string") {
      decrqssReplyHex = cursorData.decrqssReplyHex;
    }
    if ("decrqm12ReplyHex" in cursorData && typeof cursorData.decrqm12ReplyHex === "string") {
      decrqm12ReplyHex = cursorData.decrqm12ReplyHex;
    }
  }
  return {
    version: read("version.txt").trim(),
    optionsGlobal: read("options-global.txt"),
    optionsWindow: read("options-window.txt"),
    optionsServer: read("options-server.txt"),
    commands: read("commands.txt"),
    listKeys: read("keys.txt"),
    decrqssReplyHex,
    decrqm12ReplyHex,
  };
}

function decodeHex(hex: string): string | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  let decoded = "";
  for (let i = 0; i < hex.length; i += 2) {
    decoded += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16));
  }
  return decoded;
}

/**
 * Parse a pane DECRQSS cursor reply (`DCS 1 $ r SP q <Ps> SP q ST`).
 * Empty hex means no reply (tmux 3.4); `ESC P 0 $ r ESC \` is a reply with no cursor style.
 */
export function parseDecrqssReply(hex: string): DecrqssReply {
  const replyHex = hex.trim();
  if (replyHex === "") return { replied: false, cursorStyle: null, replyHex: "" };
  const text = decodeHex(replyHex);
  if (text === null) return { replied: false, cursorStyle: null, replyHex };
  const valid = /^\x1bP1\$r q([0-6]) q\x1b\\$/.exec(text);
  if (valid !== null) {
    return { replied: true, cursorStyle: Number.parseInt(valid[1]!, 10), replyHex };
  }
  // The unknown-query error reply (ESC P 0 $ r ESC \) still proves the query was answered.
  if (/^\x1bP0\$r[\s\S]*\x1b\\$/.test(text)) {
    return { replied: true, cursorStyle: null, replyHex };
  }
  return { replied: false, cursorStyle: null, replyHex };
}

/** Parse a pane DECRQM `?12` cursor-blink reply (`CSI ? 12 ; 1 $ y` = blink, `; 2 $ y` = steady). */
export function parseDecrqm12Reply(hex: string): Decrqm12Reply {
  const replyHex = hex.trim();
  if (replyHex === "") return { replied: false, blink: null, replyHex: "" };
  const text = decodeHex(replyHex);
  if (text === null) return { replied: false, blink: null, replyHex };
  const match = /^\x1b\[\?12;(\d+)\$y$/.exec(text);
  if (match === null) return { replied: false, blink: null, replyHex };
  const state = match[1];
  return {
    replied: true,
    blink:
      state === "1" || state === "3"
        ? "blink"
        : state === "2" || state === "4"
          ? "steady"
          : null,
    replyHex,
  };
}

const OPTION_LINE_RE = /^([A-Za-z@][A-Za-z0-9_-]*(?:\[\d+\])?)\*?(?:\s+(.*))?$/;

const DIAGNOSTIC_RE =
  /^(?:no\s+(?:server|sessions?|clients?|buffers?|windows?|panes?)\b|error\b|can't\b|unknown\s+option\b|invalid\s+option\b|bad\s+value\b|unknown\s+value\b|usage\b)/i;

function decodeDoubleQuoted(body: string): string {
  let out = "";
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= body.length) {
      out += "\\";
      break;
    }
    const esc = body[i]!;
    switch (esc) {
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "v":
        out += "\v";
        break;
      case "a":
        out += "\x07";
        break;
      case "e":
        out += "\x1b";
        break;
      default:
        out += esc;
        break;
    }
  }
  return out;
}

function decodeOptionValue(raw: string): string {
  const value = raw.trim();
  if (value === "") return "";
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return decodeDoubleQuoted(value.slice(1, -1));
  }
  return value;
}

function parseOptionLine(line: string): { name: string; value: string } | null {
  const trimmed = line.trim();
  if (trimmed === "") return null;
  if (DIAGNOSTIC_RE.test(trimmed)) return null;
  const match = OPTION_LINE_RE.exec(trimmed);
  if (match === null) return null;
  const name = match[1]!;
  const rawValue = match[2];
  if (rawValue !== undefined) {
    const value = rawValue.trim();
    const quoted =
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")));
    // tmux always quotes values containing whitespace; an unquoted multi-token line is a diagnostic.
    if (!quoted && /\s/.test(value)) return null;
  }
  return { name, value: rawValue === undefined ? "" : decodeOptionValue(rawValue) };
}

/** Parse `show-options` output into option name (including `name[index]`) → decoded value. */
export function parseShowOptions(raw: string): Record<string, string> {
  const options: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const parsed = parseOptionLine(line);
    if (parsed !== null) options[parsed.name] = parsed.value;
  }
  return options;
}

/** Parse `show-options` output into option names in order, keeping `name[index]` array entries. */
export function parseShowOptionNames(raw: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const parsed = parseOptionLine(line);
    if (parsed !== null && !seen.has(parsed.name)) {
      seen.add(parsed.name);
      names.push(parsed.name);
    }
  }
  return names;
}

function parseCommands(raw: string): string[] {
  const commands: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const name = trimmed.split(/\s+/)[0] ?? "";
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    commands.push(name);
  }
  return commands;
}

function hasOption(names: string[], name: string): boolean {
  return names.includes(name) || names.some((candidate) => candidate.startsWith(`${name}[`));
}

function listKeysHasMoveTable(listKeys: string): boolean {
  for (const line of listKeys.split(/\r?\n/)) {
    const tokens = line.match(/"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\S+/g);
    if (tokens === null) continue;
    const first = tokens[0];
    if (first !== "bind-key" && first !== "bind") continue;
    let index = 1;
    while (index < tokens.length) {
      const token = tokens[index]!;
      if (token === "--" || !token.startsWith("-")) break;
      if (token === "-T") {
        if (tokens[index + 1] === "move") return true;
        index += 2;
        continue;
      }
      if (token === "-N") {
        index += 2;
        continue;
      }
      if (token.startsWith("-T") && token.slice(2) === "move") return true;
      index += 1;
    }
  }
  return false;
}

function facet(supported: boolean, evidence: string[]): TmuxFacet {
  return { supported, evidence };
}

/**
 * Derive capability facets, option inventories, command names and probe results from one raw
 * snapshot plus its parsed dictionary. Every facet is backed by data, not the version string.
 */
export function deriveCapabilities(raw: TmuxProbeRaw, dictionary: DictionarySummary): TmuxCapabilities {
  const session = parseShowOptionNames(raw.optionsGlobal);
  const window = parseShowOptionNames(raw.optionsWindow);
  const server = parseShowOptionNames(raw.optionsServer);
  const sessionValues = parseShowOptions(raw.optionsGlobal);
  const windowValues = parseShowOptions(raw.optionsWindow);
  const serverValues = parseShowOptions(raw.optionsServer);
  const commands = parseCommands(raw.commands);
  const decrqss = parseDecrqssReply(raw.decrqssReplyHex);
  const decrqm12 = parseDecrqm12Reply(raw.decrqm12ReplyHex);

  const promptOptionNames = [
    "prompt-cursor-colour",
    "prompt-cursor-style",
    "prompt-command-cursor-style",
  ];
  const missingPromptOptions = promptOptionNames.filter((name) => !hasOption(session, name));
  const promptCursorOptions = missingPromptOptions.length === 0;

  let styleFill = false;
  let fillEvidence: string[] = ["no option value contains fill="];
  outer: for (const [scope, values] of [
    ["session", sessionValues],
    ["window", windowValues],
    ["server", serverValues],
  ] as const) {
    for (const [name, value] of Object.entries(values)) {
      if (value.includes("fill=")) {
        styleFill = true;
        fillEvidence = [`${scope} option ${name} contains fill=`];
        break outer;
      }
    }
  }

  const themeEvidence: string[] = [];
  if (hasOption(server, "theme")) themeEvidence.push("server option theme");
  if (hasOption(server, "dark-theme-black")) themeEvidence.push("server option dark-theme-black");
  const themeColors = themeEvidence.length > 0;
  if (!themeColors) themeEvidence.push("server options lack theme and dark-theme-black");

  const extendedKeysScopes: string[] = [];
  if (hasOption(session, "extended-keys-format")) extendedKeysScopes.push("session");
  if (hasOption(server, "extended-keys-format")) extendedKeysScopes.push("server");
  const extendedKeysFormat = extendedKeysScopes.length > 0;
  const extendedKeysEvidence = extendedKeysFormat
    ? extendedKeysScopes.map((scope) => `${scope} option extended-keys-format`)
    : ["session and server options lack extended-keys-format"];

  const moveInListKeys = listKeysHasMoveTable(raw.listKeys);
  const moveTable = dictionary.hasMoveTable || moveInListKeys;
  const moveEvidence = dictionary.hasMoveTable
    ? ["dictionary contains move table"]
    : moveInListKeys
      ? ["list-keys contains -T move binding"]
      : ["dictionary has no move table and list-keys has no -T move binding"];

  const mouse = sessionValues.mouse;
  const mouseDefaultOn = mouse === "on";
  const mouseEvidence =
    mouse === undefined ? ["session option mouse not found"] : [`session option mouse is ${mouse}`];

  const decrqssEvidence = decrqss.replied
    ? [
        decrqss.cursorStyle === null
          ? `decrqss reply ${decrqss.replyHex} (no cursor style parsed)`
          : `decrqss reply ${decrqss.replyHex} (cursorStyle ${decrqss.cursorStyle})`,
      ]
    : ["decrqss query received no reply"];
  const decrqmEvidence = decrqm12.replied
    ? [
        decrqm12.blink === null
          ? `decrqm ?12 reply ${decrqm12.replyHex} (blink state not parsed)`
          : `decrqm ?12 reply ${decrqm12.replyHex} (${decrqm12.blink})`,
      ]
    : ["decrqm ?12 query received no reply"];

  const floatingPanes = commands.includes("new-pane");
  const copyModeLineNumbers = hasOption(window, "copy-mode-line-numbers");
  const promptCommandCursorColour = hasOption(session, "prompt-command-cursor-colour");

  const facetMap: Record<TmuxFacetName, TmuxFacet> = {
    cursor_query: facet(decrqss.replied, decrqssEvidence),
    decrqm_cursor_blink: facet(decrqm12.replied && decrqm12.blink !== null, decrqmEvidence),
    prompt_cursor_options: facet(
      promptCursorOptions,
      promptCursorOptions
        ? promptOptionNames.map((name) => `session option ${name}`)
        : missingPromptOptions.map((name) => `missing session option ${name}`),
    ),
    prompt_command_cursor_colour: facet(
      promptCommandCursorColour,
      [
        promptCommandCursorColour
          ? "session option prompt-command-cursor-colour"
          : "missing session option prompt-command-cursor-colour",
      ],
    ),
    floating_panes: facet(
      floatingPanes,
      [floatingPanes ? "list-commands includes new-pane" : "list-commands lacks new-pane"],
    ),
    copy_mode_line_numbers: facet(
      copyModeLineNumbers,
      [
        copyModeLineNumbers
          ? "window option copy-mode-line-numbers"
          : "window options lack copy-mode-line-numbers",
      ],
    ),
    move_table: facet(moveTable, moveEvidence),
    extended_keys_format: facet(extendedKeysFormat, extendedKeysEvidence),
    theme_colors: facet(themeColors, themeEvidence),
    style_fill: facet(styleFill, fillEvidence),
    mouse_default_on: facet(mouseDefaultOn, mouseEvidence),
  };

  const facets = {} as TmuxCapabilities["facets"];
  for (const name of TMUX_FACET_NAMES) facets[name] = facetMap[name];

  return {
    tmux: { version: parseTmuxVersion(raw.version), bin: null },
    facets,
    options: { session, window, server },
    commands,
    dictionary,
    probes: { decrqss, decrqm12 },
  };
}
