import type { OptionLineResult, TmuxCapabilities } from "../contracts";
import { tmuxVersionLabel } from "./version";

export type OptionScope = "session" | "window" | "server";

export interface GateOptionOptions {
  cursorStyle?: string;
  cursorColour?: string;
}

const CURSOR_STYLES: Record<string, true> = {
  default: true,
  block: true,
  underline: true,
  bar: true,
  "blinking-block": true,
  "blinking-underline": true,
  "blinking-bar": true,
};

const BASIC_COLOURS: Record<string, true> = {
  black: true,
  red: true,
  green: true,
  yellow: true,
  blue: true,
  magenta: true,
  cyan: true,
  white: true,
  brightblack: true,
  brightred: true,
  brightgreen: true,
  brightyellow: true,
  brightblue: true,
  brightmagenta: true,
  brightcyan: true,
  brightwhite: true,
  default: true,
  terminal: true,
};

function isValidColour(value: string): boolean {
  if (value === "") return false;
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return true;
  const indexed = /^colour(\d{1,3})$/.exec(value);
  if (indexed !== null) {
    const index = Number.parseInt(indexed[1]!, 10);
    return index >= 0 && index <= 255;
  }
  return BASIC_COLOURS[value.toLowerCase()] === true;
}

/** True when the option exists in the given scope (array options match by base name). */
export function optionExists(caps: TmuxCapabilities, name: string, scope: OptionScope): boolean {
  const names = caps.options?.[scope];
  if (!Array.isArray(names)) return false;
  return names.includes(name) || names.some((candidate) => candidate.startsWith(`${name}[`));
}

/**
 * Emit capability-gated cursor option lines (`set -g ...`) for the detected tmux version.
 * Unsupported prompt-cursor options are reported in `skipped` and never emitted.
 */
export function gateOptionLines(
  caps: TmuxCapabilities,
  opts: GateOptionOptions = {},
): OptionLineResult {
  const lines: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  const facets = caps.facets;
  const promptSupported = facets?.prompt_cursor_options?.supported === true;
  const promptCommandColourSupported =
    facets?.prompt_command_cursor_colour?.supported === true;
  const versionLabel = tmuxVersionLabel(caps.tmux?.version);

  const style = opts.cursorStyle;
  if (style !== undefined) {
    if (CURSOR_STYLES[style] !== true) {
      skipped.push({ name: "cursor-style", reason: `invalid cursor-style: ${JSON.stringify(style)}` });
    } else {
      lines.push(`set -g cursor-style ${style}`);
      if (promptSupported) {
        lines.push(`set -g prompt-cursor-style ${style}`);
        lines.push(`set -g prompt-command-cursor-style ${style}`);
      } else {
        for (const name of ["prompt-cursor-style", "prompt-command-cursor-style"]) {
          skipped.push({ name, reason: `prompt_cursor_options not supported (${versionLabel})` });
        }
      }
    }
  }

  const colour = opts.cursorColour;
  if (colour !== undefined) {
    if (!isValidColour(colour)) {
      skipped.push({ name: "cursor-colour", reason: `invalid cursor-colour: ${JSON.stringify(colour)}` });
    } else {
      // A bare #rrggbb starts a tmux config comment; quote hex colours so the value survives sourcing.
      const colourArg = colour.startsWith("#") ? `"${colour}"` : colour;
      lines.push(`set -g cursor-colour ${colourArg}`);
      if (promptSupported) {
        lines.push(`set -g prompt-cursor-colour ${colourArg}`);
      } else {
        skipped.push({
          name: "prompt-cursor-colour",
          reason: `prompt_cursor_options not supported (${versionLabel})`,
        });
      }
      if (promptCommandColourSupported) {
        lines.push(`set -g prompt-command-cursor-colour ${colourArg}`);
      } else {
        skipped.push({
          name: "prompt-command-cursor-colour",
          reason: `prompt_command_cursor_colour not supported (${versionLabel})`,
        });
      }
    }
  }

  return { lines, skipped };
}
