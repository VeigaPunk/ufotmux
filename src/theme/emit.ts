/**
 * Capability-gated tmux style emission for a `ThemeModel`.
 *
 * Every colour is a truecolor `#rrggbb` token quoted so tmux does not read the
 * leading `#` as a comment (verified on tmux 3.4, 3.7 and 3.8). Options that do
 * not exist on the probed tmux version are reported in `skipped`, never emitted.
 * The active pane border uses `accent` only when it reaches 3:1 against `bg`;
 * otherwise it falls back to `fg` so dark base themes do not produce an
 * invisible 1:1 border.
 */
import type { ThemeColor, ThemeEmitResult, ThemeModel, TmuxCapabilities } from "../contracts.ts";
import { tmuxVersionLabel } from "../tmux/version.ts";
import { contrastRatio } from "./palette.ts";

function hexToken(color: ThemeColor, role: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(color.hex6)) {
    throw new Error(
      `emitThemeLines: role ${role} has invalid hex colour ${JSON.stringify(color.hex6)}`,
    );
  }
  const hex = color.hex6.toLowerCase();
  const expected = [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
  const rgb = color.rgb;
  const matchesHex =
    Array.isArray(rgb) &&
    rgb.length === 3 &&
    rgb.every(
      (channel, index) =>
        Number.isInteger(channel) &&
        channel >= 0 &&
        channel <= 255 &&
        channel === expected[index],
    );
  if (!matchesHex) {
    throw new Error(
      `emitThemeLines: role ${role} rgb ${JSON.stringify(rgb)} does not match hex6 ${JSON.stringify(color.hex6)}`,
    );
  }
  return hex;
}

const BORDER_MIN_CONTRAST = 3;

/**
 * Emit tmux `set -g` style lines for a theme, gated by `caps.facets`.
 *
 * The base lines are valid on every tmux version. `prompt-cursor-*` lines are
 * emitted only when `prompt_cursor_options.supported`; the 3.8-only
 * `prompt-command-cursor-colour` line only when that facet is supported.
 */
export function emitThemeLines(theme: ThemeModel, caps: TmuxCapabilities): ThemeEmitResult {
  const { bg, fg, accent, muted } = theme.roles;
  const bgHex = hexToken(bg, "bg");
  const fgHex = hexToken(fg, "fg");
  const accentHex = hexToken(accent, "accent");
  const mutedHex = hexToken(muted, "muted");
  const activeBorderHex =
    contrastRatio(accent.rgb, bg.rgb) >= BORDER_MIN_CONTRAST ? accentHex : fgHex;

  const messageStyle =
    contrastRatio(accent.rgb, bg.rgb) >= 4.5
      ? `bg=${accentHex},fg=${bgHex}`
      : `bg=${bgHex},fg=${fgHex}`;
  const lines: string[] = [
    `set -g status-style "bg=${bgHex},fg=${fgHex}"`,
    `set -g pane-border-style "fg=${mutedHex}"`,
    `set -g pane-active-border-style "fg=${activeBorderHex},bold"`,
    `set -g message-style "${messageStyle}"`,
    `set -g cursor-colour "${fgHex}"`,
    `set -g cursor-style block`,
  ];
  const skipped: { name: string; reason: string }[] = [];
  const version = tmuxVersionLabel(caps.tmux?.version);
  const facets = caps.facets;

  if (facets?.prompt_cursor_options?.supported === true) {
    lines.push(`set -g prompt-cursor-style block`);
    lines.push(`set -g prompt-cursor-colour "${fgHex}"`);
  } else {
    const reason = `tmux ${version} lacks prompt-cursor-*`;
    skipped.push({ name: "prompt-cursor-style", reason });
    skipped.push({ name: "prompt-cursor-colour", reason });
  }

  if (facets?.prompt_command_cursor_colour?.supported === true) {
    lines.push(`set -g prompt-command-cursor-colour "${fgHex}"`);
  } else {
    skipped.push({
      name: "prompt-command-cursor-colour",
      reason: `tmux ${version} lacks prompt-command-cursor-colour`,
    });
  }

  return { lines, skipped };
}

/** Base RGB for the omegag controller lightbar. */
export function lightbarRgb(theme: ThemeModel): [number, number, number] {
  return [theme.base.rgb[0], theme.base.rgb[1], theme.base.rgb[2]];
}
