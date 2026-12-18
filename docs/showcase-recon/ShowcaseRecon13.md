# ShowcaseRecon13 — rosebuttonxxt color core

Read-only scout. Repo `/home/vgpnk/Projects/rosebuttonxxt` HEAD `9b7af430d2d95b9d067286dcbb93a9ded4e2919e`, `git status --porcelain` 0 lines. Scratch: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon13/{probe.mjs,probe-node.txt,probe-bun.txt,rows-full.txt,tmux-probe.sh,tmux-probe.out}`. Runtimes: Node `v24.23.0` (`/home/vgpnk/.local/share/fnm/aliases/default/bin/node`), Bun `1.4.4` (`/home/vgpnk/.local/bin/bun`). Probe command: `cd <scratch> && node probe.mjs > probe-node.txt 2> probe-node.err; bun probe.mjs > probe-bun.txt 2> probe-bun.err` (both rc=0).

## SOURCE: exports, registry, schemas

`/home/vgpnk/Projects/rosebuttonxxt/src/color/index.js`
- **4 exports (MEASURED `Object.keys`)**: `formatAll`, `fromRgba8`, `parseColor`, `registry` (no default).
  - `registry` `:17` — frozen array of 43 frozen entries; keys `id,label,family,familyId,parse,format` (internal `gamut`/`exact` stripped at `:18`).
  - `fromRgba8(r,g,b,a=255)` `:27` — `byte()` rounds/clamps 0–255, non-finite→0 (`:21-25`), returns Color `{space:"rgb",coordinates:[r/255,g/255,b/255],alpha:a/255}` (`parse.js:70-72`).
  - `formatAll(color)` `:42` — 43 rows in registry order, schema `{id,label,family,familyId,text,inGamut,mapped}`; catches `NonFiniteColor`→`text:""`; `mapped = exact !== true && !srgb && written !== ""`.
  - `parseColor(text)` `:63` — raw `text.length > MAX_INPUT` (1024, `:60`) checked **before** trim → `{ok:false,error:{kind:"unrecognized",...}}`; trimmed empty → `kind:"empty"`; first parseable entry in registry order wins → `{ok:true,color,notation}`; failure `kind:"invalid"` for `#`/`name(`-shaped input, else `"unrecognized"`.
- **Counts (MEASURED)**: 43 registry rows; 37 parseable; 6 format-only = `xterm-256`, `android-argb`, `luminance`, `contrast-black`, `contrast-white`, `nearest-name`; families `{css-srgb:9, css-wide:12, numeric:7, terminal:6, platform:5, derived:4}`. `export_lengths`: `parseColor:1`, `formatAll:1`, `fromRgba8:3`.
- **Schema JSDoc**: `src/color/schema.js:18-57` (`ColorSpaceId` 18 spaces, `Color {space, coordinates, alpha}`, `ParsedColor`, `ParseFailure`, `FormattedNotation`). `package.json`: `private:true`, `type:"module"`, no `exports`/`main` → import by file path.
- Entry locations: `src/color/srgb.js:96` `hex6`, `:102` `rgb`, `:105` `rgb-legacy`; `src/color/terminal.js:52` `ansi-truecolor`, `:60` `xterm-256`, `:62` `tmux-colour`, `:69` `tmux-rgb`.

## Requested notation rows (exact ids and outputs)

| Row id | label / familyId | parseable | parse shape (`SOURCE`) | `#1e90ff` | `rgb(199,9,4)` |
|---|---|---|---|---|---|
| `hex6` | `#RRGGBB` / `css-srgb` | yes | `/^#[0-9a-f]{6}$/i` | `#1e90ff` | `#c70904` |
| `rgb` | `rgb() modern` / `css-srgb` | yes | `/^rgba?\([^,]*\)$/i` (no commas) | `rgb(30 144 255)` | `rgb(199 9 4)` |
| `rgb-legacy` | `rgb() / rgba() legacy` / `css-srgb` | yes | `/^rgba?\([^,]*,[^,]*,[^,]*(,[^,]*)?\)$/i` | `rgb(30, 144, 255)` | `rgb(199, 9, 4)` |
| `tmux-colour` | `tmux colour<n> (nearest)` / `terminal` | yes | `/^colou?r(\d{1,3})$/i`, index ≤255 | `colour33` | `colour160` |
| `tmux-rgb` | `tmux fg=#rrggbb` / `terminal` | yes | `/^(?:fg\|bg)=#([0-9a-f]{6})$/i` | `fg=#1e90ff` | `fg=#c70904` |
| `xterm-256` | `xterm-256 index (nearest, 16–255)` / `terminal` | **no** (format-only) | — | `33` | `160` |

`parseColor` results (MEASURED):
- `"#1e90ff"` → `{ok:true, notation:"hex6", color:{space:"rgb",coordinates:[0.11764705882352941,0.5647058823529412,1],alpha:1}}`.
- `"rgb(199,9,4)"` → `{ok:true, notation:"rgb-legacy", color:{space:"rgb",coordinates:[0.7803921568627451,0.03529411764705882,0.01568627450980392],alpha:1}}`. `"rgb(199 9 4)"` → notation `"rgb"`. `"rgba(199,9,4,0.5)"` → `"rgb-legacy"`, alpha `0.5`.
- `fromRgba8(199,9,4)` JSON-identical to parsed `rgb(199,9,4)` (MEASURED `pixel_equals_parsed: true`); matches apple.png center `#c70904` from prior recon.

## MEASURED: exact formatAll rows (Node and Bun identical; rows SHA256 `cda15c5ab48363edcbae1fd234504ead5b8583f38f425aec8f2e8131d8b93969`)

All 43 rows for both inputs have `inGamut:true, mapped:false` (full table in `rows-full.txt`). Key rows:

| Row id | `#1e90ff` | `rgb(199,9,4)` |
|---|---|---|
| `hex3` / `hex4` / `hex6` / `hex8` | `#28f` / `#28ff` / `#1e90ff` / `#1e90ffff` | `#c10` / `#c10f` / `#c70904` / `#c70904ff` |
| `rgb` / `rgb-legacy` | `rgb(30 144 255)` / `rgb(30, 144, 255)` | `rgb(199 9 4)` / `rgb(199, 9, 4)` |
| `named` / `nearest-name` | `dodgerblue` / `dodgerblue` | `""` / `firebrick` |
| `hsl` / `hwb` | `hsl(209.6 100% 55.88%)` / `hwb(209.6 11.76% 0%)` | `hsl(1.54 96.06% 39.8%)` / `hwb(1.54 1.57% 21.96%)` |
| `lab` / `lch` | `lab(58.3625 0.8885 -64.7792)` / `lch(58.3625 64.7853 270.7858)` | `lab(42.6278 66.231 56.5893)` / `lch(42.6278 87.1142 40.5113)` |
| `oklab` / `oklch` | `oklab(0.65201 -0.05493 -0.18201)` / `oklch(0.65201 0.19012 253.20541)` | `oklab(0.52341 0.18432 0.10356)` / `oklch(0.52341 0.21142 29.32826)` |
| `color-srgb` | `color(srgb 0.11765 0.56471 1)` | `color(srgb 0.78039 0.03529 0.01569)` |
| `color-display-p3` | `color(display-p3 0.27214 0.55646 0.969)` | `color(display-p3 0.71539 0.15844 0.10649)` |
| `hex-0x` / `tuple-8bit` | `0x1e90ff` / `30, 144, 255` | `0xc70904` / `199, 9, 4` |
| `ansi-truecolor` | `\x1b[38;2;30;144;255m` (literal backslash-x text) | `\x1b[38;2;199;9;4m` |
| `xterm-256` / `tmux-colour` / `tmux-rgb` | `33` / `colour33` / `fg=#1e90ff` | `160` / `colour160` / `fg=#c70904` |
| `nvim-guifg` | `guifg=#1e90ff` | `guifg=#c70904` |
| `android-argb` / `compose` | `#FF1E90FF` / `Color(0xFF1E90FF)` | `#FFC70904` / `Color(0xFFC70904)` |
| `luminance` / `contrast-black` / `contrast-white` | `0.2744` / `6.48:1` / `3.23:1` | `0.1235` / `3.46:1` / `6.05:1` |

## Defaults: `allowAlpha` and `colorSpace` (MEASURED + SOURCE)

- **`allowAlpha` does not exist** in rosebuttonxxt (`git grep -ni allowAlpha -- .` → 0 hits; also 0 in ufotmux/omegag/ytchan/opdomp/rosebutton-agent). Core functions take positional args only, no options object; extra arg `{allowAlpha:false, colorSpace:"p3"}` is silently ignored (`parseColor("#1e90ff", {...})` → same `hex6` result; `formatAll(..., {...})` unchanged).
- **Alpha defaults**: `fromRgba8` 4th param `a=255` → `alpha:1`; measured `a=0→0`, `a=128→0.5019607843137255`, `a=255→1`, `fromRgba8(300,-5,12.6,Infinity)`→`{coordinates:[1,0,0.050980392156862744],alpha:0}`. `parseColor("#1e90ff")` alpha `1`; `parseColor("#1e90ff80")` alpha `0.5019607843137255`, hex8 row `#1e90ff80`. Alpha handling in format rows: `hex6`/`tmux-colour`/`tmux-rgb`/`rgb`(opaque path) drop alpha; `hex8`/`tuple-8bit` preserve; `luminance` = `""` whenever `alpha !== 1` (measured translucent `#1e90ff80`: hex6 `#1e90ff`, hex8 `#1e90ff80`, tmux-colour `colour33`, tmux-rgb `fg=#1e90ff`, luminance `""`).
- **`colorSpace` is not a core option.** Every Color returned by `parseColor`/`fromRgba8` has `space:"rgb"` (sRGB-encoded 0–1 coordinates; `parse.js:70-72`). The only repo literal `colorSpace` is the browser canvas path `src/lib/pixel.js:185` (`new OffscreenCanvas(...).getContext("2d", {colorSpace:"srgb", willReadFrequently:true})`) paired with `createImageBitmap(..., {colorSpaceConversion:"none", premultiplyAlpha:"none"})` at `:232`; DOM-canvas fallback omits `colorSpace`. [INFERENCE] If bettermux wants `allowAlpha`/`colorSpace` defaults, they are new caller/theme-layer options, not inherited from rosebuttonxxt.

## tmux acceptance probe (isolated, MEASURED)

Command: `bash /fast/scratch/ufotmux/recon-tmp/ShowcaseRecon13/tmux-probe.sh` using `env -u TMUX TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon13/tmux <bin> -L s13-{34,37} -f /dev/null` (bins `/fast/scratch/ufotmux/tmux/inst-{3.4,3.7}/bin/tmux`); `kill-server` then socket unlink in cleanup.
- Both 3.4 and 3.7: `set-option -g status-style` rc=0 for `fg=#1e90ff`, `bg=colour33`, `fg=#c70904`, `bg=colour160`, `fg=colour33`, `bg=#1e90ff`; `show-options -gv status-style` echoes the exact token; `fg=#639` rejected. `kill-server` leaves socket files under `tmux/tmux-1000/s13-*`; removed manually, dir empty.

## Pitfalls / open unknowns

1. `parseColor` throws `TypeError` on non-string (`null` measured both runtimes; Bun message differs) despite schema wording; guard `typeof text === "string"`.
2. Length cap 1024 is raw pre-trim length: `" ".repeat(1024) + "#1e90ff"` → `unrecognized` (measured).
3. `rgb(199,9,4)` parses as `rgb-legacy`, not `rgb`; modern `rgb` requires space syntax. `rgb` formats modern space syntax regardless of input notation.
4. `tmux-colour` is quantized nearest 16–255 (`colour33` parses back to `#0087ff`; `colour160` → `#d70000`), yet `mapped:false` because `mapped` only signals gamut mapping. `tmux-rgb` preserves exact `#rrggbb`; both tmux formatters emit only `fg=` (swap to `bg=` for backgrounds) and discard alpha. `xterm-256` emits bare decimal `"33"`/`"160"`, format-only, not a tmux color token. `tmux-colour` parse accepts `colourN`/`colorN` incl. leading zeros; `tmux-rgb` accepts `fg=`/`bg=` 6-digit hex only.
5. `ansi-truecolor` is a printable `String.raw` literal `\x1b[38;2;...m`, not an ESC byte (`terminal.js:58`).
6. Do not call `registry[i].format(color)` directly; only `formatAll` catches `NonFiniteColor` (`index.js:32-40`). No palette/theme API exists in color core; contrast/luminance only as formatted black/white rows.
7. Unresolved: whether bettermux vendors `src/color/**` or imports sibling path, and exact `allowAlpha`/`colorSpace` option design (not present in rosebuttonxxt).
