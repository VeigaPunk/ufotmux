# 33 — rosebuttonxxt colour core and 43-notation parity (showcase inst-05)

Observed on 2026-12-18 in worktree `/home/vgpnk/Projects/ufotmux/.tower/showcase-wt/inst-05`
(branch `ufo/showcase-inst-05`) against read-only sibling `rosebuttonxxt` at `9b7af43`.

Axes named before work: **core parity** (43 registry rows / 37 parseable, Node 24 vs Bun 1.4),
**consumer boundary** (bettermux delegates parse/format/PNG to the sibling core; local palette math
only where core has no numeric API), **tmux tokens** (`colourN` vs `#rrggbb`, quoting, 3.4/3.7
gating), **contrast rules** (WCAG labels truncate; active border and message style remain readable),
**evidence** (dual-runtime executable gates + exact outputs).

Recon (one batched wave, 3 read-only `ufo-scout-m_flash` lanes):
`/fast/scratch/ufotmux/instances/inst-05/recon/lane-01-color-matrix.md`,
`lane-02-consumer-parity.md`, `lane-03-test-gaps.md`.
Tower (2 `mflash-lead` lanes): `ColorParityGateLead` (`scripts/verify-color-parity.ts`,
`package.json`) with 1 nested `astra-high` reviewer, and `ThemeParityTestsLead`
(`tests/theme-parity.test.ts`) with 1 nested `astra-high` reviewer; both nested reviewers were
switched to effort `off` immediately after spawn and their evidence-backed findings were addressed.

## 1. Registry and 43-row matrix (measured)

`rosebuttonxxt/src/color/index.js` exports `{ parseColor, fromRgba8, formatAll, registry }`.
Measured registry: **43 entries, 37 parseable, 6 format-only**, registry and every entry frozen.

| familyId | total | parseable | format-only | IDs (registry order) |
|---|---:|---:|---:|---|
| `css-srgb` | 9 | 9 | 0 | `hex3, hex4, hex6, hex8, rgb, rgb-legacy, named, hsl, hwb` |
| `css-wide` | 12 | 12 | 0 | `lab, lch, oklab, oklch, color-srgb, color-srgb-linear, color-display-p3, color-a98-rgb, color-prophoto-rgb, color-rec2020, color-xyz-d50, color-xyz-d65` |
| `numeric` | 7 | 7 | 0 | `hex-0x, tuple-8bit, tuple-float, hsv, okhsl, okhsv, cmyk` |
| `terminal` | 6 | 5 | 1 | `ansi-truecolor, xterm-256 (format-only), tmux-colour, tmux-rgb, nvim-guifg, nvim-set-hl` |
| `platform` | 5 | 4 | 1 | `android-argb (format-only), compose, swiftui, glsl-vec3, glsl-vec4` |
| `derived` | 4 | 0 | 4 | `luminance, contrast-black, contrast-white, nearest-name` |

Format-only IDs exactly: `xterm-256, android-argb, luminance, contrast-black, contrast-white,
nearest-name`.

Representative exact rows for `#663399` (`fromRgba8(102, 51, 153)`):

| row | text | row | text |
|---|---|---|---|
| `hex6` | `#663399` | `tmux-colour` | `colour60` |
| `hex8` | `#663399ff` | `tmux-rgb` | `fg=#663399` |
| `rgb` | `rgb(102 51 153)` | `xterm-256` | `60` |
| `named` | `rebeccapurple` | `android-argb` | `#FF663399` |
| `hsl` | `hsl(270 50% 40%)` | `luminance` | `0.0749` |
| `oklch` | `oklch(0.44027 0.1603 303.37299)` | `contrast-black` | `2.49:1` |
| `ansi-truecolor` | `\x1b[38;2;102;51;153m` | `contrast-white` | `8.4:1` |
| `nearest-name` | `rebeccapurple` | | |

Wide gamut `oklch(70% 0.3 150)` maps to `hex6=#00c248`, `tmux-colour=colour35`,
`tmux-rgb=fg=#00c248`; all three rows report `inGamut=false, mapped=true`. The exact-notation
`color-srgb`, `color-display-p3`, and `oklch` rows keep their unclamped values with `mapped=false`.

## 2. Node 24 vs Bun 1.4 parity (measured)

Runtimes: Node `v24.23.0` (`/home/vgpnk/.local/share/fnm/aliases/default/bin/node`) and Bun
`1.4.4`. Lane 01 compared a 51-case matrix covering all 37 parseable notations (41 valid × 43 rows
= 1,763 rows): Node and Bun output were byte-identical (SHA-256
`9e72152b27baeb2740c6a143e785e4e413c01297ca3334b3e44204a57ed92762`), plus byte-identical
extra/derived probes; only non-string `TypeError` wording differs.

The executable gate is `scripts/verify-color-parity.ts` (Node 24 and Bun compatible). Its
`--json --scratch <dir>` report is deterministic and byte-identical across runtimes (see §7).

## 3. Consumer boundary: delegation vs local math (source + measured)

Delegated to rosebuttonxxt (no parser or formatter duplicated in bettermux):

- `src/theme/color.ts:34,45,79,88` — `parseColor`, `fromRgba8`, and one `formatAll` call per
  conversion; reads only rows `hex6`, `tmux-colour`, `tmux-rgb` and extracts RGB from `hex6`.
- `src/theme/png.ts:36,39,59,70,95` — `tools/png.mjs` for `pngSize`, `readPng`, `readPngPixel`,
  `encodePng`; local only wraps `PngError` and counts RGBA keys for `pngPalette`.

Local math (core exposes only formatted derived rows, not numeric functions):

- `src/theme/palette.ts` — `mix`/`darken`/`lighten` (sRGB-encoded 8-bit interpolation) and WCAG
  relative luminance / contrast ratio. On opaque 8-bit inputs it matches core derived rows;
  wide-gamut inputs are quantized through `hex6` bytes, while core derived rows evaluate unrounded
  `displayRgb` floats (documented limit, not a parser divergence).
- `src/theme/color.ts:113-118` — `isValidTmuxColourToken` deliberately mirrors the small tmux token
  grammar (`#rrggbb`, `colour/color0..255`) because core exports no token-level validator.
- `src/theme/emit.ts` — tmux `set -g` emission and capability gating; core has no emitter.

## 4. Input guards, edge cases and alpha contract (measured)

- **Non-string guard:** `themeColorFromText` throws `TypeError` with
  `themeColorFromText: expected a string color, got <null|undefined|number|object>` for `null`,
  `undefined`, numbers, objects, arrays. Direct core `parseColor` also throws `TypeError` on the
  same inputs (the schema's "never throws" applies only to string input).
- **Length cap:** raw `text.length > 1024` is checked **before** trim. `1025` spaces,
  `1024` spaces + `#1e90ff` (1031 chars), and `#` + 1024 `f`s are rejected with
  `themeColorFromText: color text is <N> characters; the limit is 1024`. Exactly 1024 chars
  (`1017` spaces + `#1e90ff`) parses; `1024` spaces reach core and fail as `empty`.
- **Error kinds:** empty/whitespace → `empty: Enter a color.`; `#zzzzzz`, `#12345`,
  `rgb(102 51 153` → `invalid: ... malformed or out of range`; `not-a-color`, `fg=#zzzzzz` →
  `unrecognized: No registered notation matches ...`.
- **Parsing matrix:** `fg=#663399`, `bg=#663399`, `FG=#663399`, `colour60`/`color60`/`colour060`/
  `COLOR60` are accepted; `fg=#663399ff`, `fg=#639`, `fg=colour60`, `fg=default`, `fg=red`,
  `fg=#663399,bold`, `fg=#663399,bg=#000000`, bare `60`, `colour256`, `colour-1`, `colour1000`,
  `colour0060` are rejected. `colour60` parses to `#5f5f87` (xterm palette); parsing `colour0..15`
  uses xterm values while formatting uses nearest `16..255` (9/16 change RGB on reparse).
- **Alpha contract:** `ThemeColor` is opaque 8-bit sRGB; alpha is projected away (matching core's
  `tmux-colour`/`tmux-rgb` formatters), not composited. Measured: `#66339980`, `#66339900`,
  `rgb(102 51 153 / 0.5)`, `rgb(102 51 153 / none)`, `transparent`, and
  `themeColorFromRgba8(102,51,153, 0|128|254|255)` project to opaque
  `{hex6:"#663399", rgb:[102,51,153], tmuxColour:"colour60", tmuxRgb:"fg=#663399"}` (or `#000000`
  / `colour16` for `transparent`). Core derived rows composite alpha separately:
  `#66339980` → `luminance=""`, `contrast-black="1.39:1"`, `contrast-white="2.53:1"`.
  `themeFromImage` samples the PNG pixel and passes RGBA8 through the same opaque projection.

## 5. tmux colour tokens (`colourN` vs `#rrggbb`) (measured + live)

- Core `tmux-colour` formats bare `colour<n>` (nearest xterm 16..255) and `tmux-rgb` formats
  `fg=#rrggbb`; `xterm-256` is bare decimal `60` and is **not** a tmux token.
- `tmuxStyleToken(color, slot, truecolor)` emits `fg=`/`bg=` + `#rrggbb` (default) or `colourN`
  (`truecolor=false`): `#663399` → `fg=#663399`, `bg=#663399`, `fg=colour60`, `bg=colour60`.
- `isValidTmuxColourToken` accepts `#rrggbb` (either case) and `colourN`/`colorN` 0..255 (including
  leading zeros); rejects short/alpha hex, `colour256`, negative/4-digit/index >255, `none`,
  `default`, `red`, bare decimals, `fg=`/`bg=` style components, and non-strings.
- Emitter always quotes colour-bearing values so leading `#` is not a tmux comment. Isolated built
  tmux 3.4 and 3.7 probes (unique `-L`, `-f /dev/null`, scratch `TMUX_TMPDIR`, `kill-server` + socket
  unlink in `finally`) accepted `fg=colour60`, `bg=#663399`, `fg=#1e90ff`, `fg=colour0`,
  `fg=colour255`, `bg=colour33,fg=#78bcff` with exact `show-options -gv status-style` readback, and
  rejected `fg=#639`, `fg=#663399ff`, `fg=colour256`, `fg=colour-1` (rc=1 `invalid style`).
  Emitted 3.4/3.7 configs source cleanly on their matching binaries; `prompt-cursor-*` and
  `prompt-command-cursor-colour` are emitted only when their capability facets are true.

## 6. Theme contrast rules and changes (measured)

Changes landed in the theme slice:

1. **Contrast labels truncate, never round up** (`src/theme/palette.ts`). `formatContrast` now uses
   `Math.floor(ratio * 100 + 1e-9) / 100`, matching rosebuttonxxt's `derived.js` truncation intent
   while keeping fixed 2-decimal width. Before: `#009bd7` raw accent contrast `4.497694...`
   displayed `"4.50:1"` even though `message-style` fell back because raw <4.5. After:
   `#009bd7` → `"4.49:1"`; `#1e90ff` → `{fgOnBg:"7.12:1", accentOnBg:"4.43:1"}`;
   `#663399` → `{fgOnBg:"7.16:1", accentOnBg:"1.00:1"}`;
   `#000000` → `{fgOnBg:"7.37:1", accentOnBg:"1.00:1"}`.
2. **Active pane border contrast** (`src/theme/emit.ts`). `pane-active-border-style` uses `accent`
   only when it reaches **3:1** against `bg`; otherwise it falls back to `fg`. Before, dark bases
   such as `#000000` and `#663399` emitted `accent == bg` (1:1, invisible border). After:
   `#1e90ff` keeps `fg=#1e90ff,bold` (4.43:1); `#000000` emits `fg=#999999,bold`; `#663399` emits
   `fg=#c0a7db,bold`. Measured over the 4096-colour 16-step grid: minimum active-border contrast
   **3.087** (at `#5566bb`), 0 values below 3; minimum `fgOnBg` **4.820** (at `#aa4499`);
   minimum `alertOnBg` **4.50002** (at `#114466`); minimum `message-style` **4.50198** (at
   `#7788ff`), 0 values below 4.5.
3. **Documented alpha projection** (`src/theme/color.ts`, `src/theme/palette.ts`): `ThemeColor`
   drops alpha as above; docs and tests make the behavior explicit.

Existing rules retained: `bg` is base when luminance < 0.15 else base darkened 70%; `fg` lightens
toward white to 7:1 or falls back to `#f5f5f5` (4.820 minimum on grid); `alert` starts `#e63946`
→ `#ff6b6b` → lighter until 4.5:1; `message-style` uses accent-on-bg only when raw contrast ≥4.5,
else bg/fg.

## 7. Verification gates and observed results

Commands below were run after the last edit; exact observed results:

- `bun test tests/theme.test.ts tests/theme-parity.test.ts` → **44 pass / 0 fail, 2107 expect()
  calls across 2 files** (`51.00ms`); `tests/theme.test.ts` is 28 tests, `tests/theme-parity.test.ts`
  is 16 tests.
- `/home/vgpnk/.local/share/fnm/aliases/default/bin/node scripts/verify-color-parity.ts --json --scratch /fast/scratch/ufotmux/instances/inst-05/final-tmux`
  and `bun scripts/verify-color-parity.ts --json --scratch ...` → both exit 0, JSON byte-identical
  (SHA-256 `42a2bbeea3f0f3b2d61e31d32edef700ebcd2b1588f3692edd8af17b75e85969`), live tmux
  detail `tmux 3.4: 6/6 accepted, 4/4 rejected; tmux 3.7: 6/6 accepted, 4/4 rejected`, scratch empty
  and no `-L parity-*` processes left.
- `bun run verify:color` → runs Node then Bun gate (default no `--scratch`); both print
  `SUMMARY: PASS (9/9 passed, 0 failed)` and the command exits 0.
- `bun test tests/integration.test.ts --test-name-pattern 'theme|bootstrap|config'` → **6 pass /
  8 filtered out / 0 fail, 102 expect() calls**. The full `tests/integration.test.ts` run on this
  deep worktree had 2 unrelated failures in `live tmux 3.4 / 3.7 probe + isolated apply` because
  `out/int-tmp/probe-3.4/tmux-...` is 93 bytes, over the existing 90-byte `MAX_TMUX_TMPDIR_BYTES`
  guard in `src/tmux/probe.ts:231`; theme/color tests all pass.
- Showcase artifact `out/showcase/cli/theme-3.7.json`: unchanged emitted lines for `#1e90ff`;
  `contrast.fgOnBg` changes from `"7.13:1"` to `"7.12:1"` because labels now truncate. Regenerate
  with `bun bin/bettermux.ts theme '#1e90ff' --fixture 3.7 --emit --json` when refreshing showcase
  artifacts.

## 8. Limits and gaps

 - No live DualSense hardware; no paid image generation; no live uploads/publishing. Only local
   fixture/live-tmux probes.
- Full `tests/integration.test.ts` on this worktree hits 2 pre-existing path-length failures for
  live tmux probes (`out/int-tmp/...` = 93 bytes > `MAX_TMUX_TMPDIR_BYTES` 90); unrelated to the
  theme/color changes, and the theme/config integration subset passes 6/6.
- `ThemeColor` is opaque 8-bit sRGB by contract: alpha is dropped, and wide-gamut theme roles are
  quantized to `hex6` bytes; core's derived luminance/contrast rows use unrounded `displayRgb` floats
  and composite alpha, so wide-gamut/translucent core rows can differ from theme-local palette math.
- Emitter emits truecolor `#rrggbb` only; `colourN` is available via `tmuxStyleToken(..., false)`
  and the core `tmux-colour` row but not used for theme config lines.
- `colour0..15` parse with xterm's default palette, whereas tmux's internal `colour_256toRGB` table
  differs on 9/16 entries; theme emission avoids 0..15 (nearest search is 16..255).
- Inactive `pane-border-style` uses `muted` (a 45% mix toward bg) and is not guaranteed ≥3:1; on
  the 4096 grid 3117 colours were below 3 (minimum 1 at `#000000`). Active border and text/message
  contrast rules are enforced.
