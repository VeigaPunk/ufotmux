# ShowcaseRecon18 — omegag key compatibility (3.4 / 3.7 fixture parse)

## Verdict
- **MEASURED (all fixture counts reproduce `docs/recon/14-omegag-tmux-detect.md:4-6` exactly, zero count discrepancies).** Using unmodified copies of `omegag/src/keys.rs` + `tmux_detect.rs`, `parse_combo` accepts 145/168 unique tokens on 3.4 and 145/179 on 3.7; all accepted/rejected/per-table/mouse counts match doc 14.
- **MEASURED**: every mouse/wheel/click token fails (3.4: 18 unique; 3.7: 26 unique; 0 accepted); prefix table has 0 mouse tokens. Rejections are `key_from_name` misses (`keys.rs:627-734`); `C-MouseDown*` also dies at the `C-` branch (`tmux_ctrl_key` rejects multi-char non-name at `keys.rs:770-780`).
- **MEASURED**: real `tmux_detect::parse` on prefix table yields 69 (3.4) / 70 (3.7) actions-map keys from 85/88 lines; 79/82 lines produce >=1 action, 6 lines each produce none (same drop classes). Matches doc 14:6.
- **MEASURED discrepancy in wording (not counts) vs `docs/recon/14-omegag-tmux-detect.md:7`**: several listed "known failures" are **not in the 3.4/3.7 fixtures at all**: `BTab`, `IC`, all `KP*` (`KP+`, `KP-`, `KP/`, `KP*`, `KP.`), `C-+`/`M-+`, `C-\`/`C-^`/`C-_`/`C-?`/`C-]`/`C-@`, `S-C-*`/`M-S-C-*`, `"C-;"`, and C0 `[NUL]`…`[US]` (0 occurrences; verified with grep on both fixtures). Fixtures only contain failure classes: short names `NPage`,`PPage`,`DC`; quoted `"M-{"`,`"M-}"`; mouse tokens; plus 3.7-only `C-M-b`,`C-M-f`,`C-[`. Synthetic probes confirm the doc's parser-rejects claims for all absent tokens.
- **MEASURED**: doc's line-7 attribution "3.4 的 `S-C-*`/`M-S-C-*`" is synthetic only — 3.4 `keys.txt` has zero `S-C-*` or `M-S-C-*` tokens (only `M-C-b`/`M-C-f`, both accepted). `"C-;"` also absent because 3.4/3.7 only emit escaped single chars `\;` and quoted 3-char `"M-{"`/`"M-}"`.
- **MEASURED**: `tmux_detect` prefix/config edge cases in doc 14 lines 8,10,42-45 reproduce: unparsable server prefix (`prefix None`, `prefix C-M-a`, `prefix C-[`, `prefix C-@`) returns `NONE` immediately with no conf fallback; a `status-left "#{?client_prefix,...}"` line before `set -g prefix` returns `NONE`; `bind -n p ...` is misread as a prefix binding; `bind -T root` skipped; quoted `set -g prefix 'C-a'` and `bind ';'` rejected while `bind \;` accepted.

## Method (read-only; scratch `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon18`)
- **MEASURED**: copied `keys.rs`, `tmux_detect.rs` to scratch `keys_copy.rs`, `tmux_detect_copy.rs`; generated `evdev`/`log` stub rlibs from `KeyCode::KEY_*` symbols; built with `rustc --edition 2024 --extern evdev=libevdev.rlib --extern log=liblog.rlib harness.rs -o harness`.
- **MEASURED**: token extraction from `/home/vgpnk/Projects/ufotmux/src/fixtures/tmux/{3.4,3.7}/keys.txt` (identical to `/fast/scratch/ufotmux/probe/keys-{3.4,3.7}.txt`):
  `awk '{for(i=2;i<=NF;i++) if($i=="-T"){tbl=$(i+1); key=$(i+2); break} print tbl "\t" key}'` → per-table token files; `./harness < tokens` calls real `keys::parse_combo` per token.
- **MEASURED**: prefix binding check: filtered `-T prefix` lines (3.4 85 lines, 3.7 88), fed whole file + per-line to `./harness tmuxparse prefix-out.txt <keys> empty.txt` (`tmux_detect::parse("prefix C-b\n", ...)`); read `INFO: Detected N tmux key bindings` from stderr.
- **MEASURED**: targeted synthetic tokens through the same `./harness` binary (not fixture tokens; marked below). No tmux server/socket used; no sibling/substrate edits.

## Fixture token counts (MEASURED, exact)
| fixture | lines | tables (copy-mode / copy-mode-vi / prefix / root) | unique tokens | OK | FAIL |
|---|---|---|---|---|---|
| 3.4 | 260 | 72 / 87 / 85 / 16 | 168 | 145 | 23 |
| 3.7 | 275 | 75 / 88 / 88 / 24 | 179 | 145 | 34 |

Per-table unique token OK/FAIL (MEASURED):
- 3.4: prefix 83/85 (FAIL `DC`,`PPage`), copy-mode 61/72, copy-mode-vi 78/87, root 0/16.
- 3.7: prefix 86/88 (FAIL `DC`,`PPage`), copy-mode 61/75, copy-mode-vi 78/88, root 0/24.

Exact FAIL classes (MEASURED):
- 3.4 all 23: short names 3 (`DC`, `NPage`, `PPage`); quoted 2 (`"M-{"`, `"M-}"`); mouse/wheel/click 18.
- 3.7 all 34: short names 3 (`DC`, `NPage`, `PPage`); quoted 2 (`"M-{"`, `"M-}"`); mouse/wheel/click 26; multi-modifier 2 (`C-M-b`, `C-M-f`); bracket 1 (`C-[`).
- Mouse/wheel/click tokens rejected: copy-mode 7 and copy-mode-vi 7 (overlapping), root 16 (3.4) / 24 (3.7), union unique 18 / 26; prefix 0. Examples: `MouseDown1Pane`, `MouseDrag1Pane`, `MouseDragEnd1Pane`, `WheelUpPane`, `WheelDownPane`, `DoubleClick1Pane`, `TripleClick1Pane`, `M-MouseDown3Pane`, `C-MouseDown1Pane`, `MouseDown1ScrollbarDown`.
- 3.4→3.7 token delta (MEASURED): removed `M-C-b M-C-f` (accepted `[Alt,Ctrl,Char('b'/'f')]`); added `C-M-b C-M-f` (FAIL), `C-[` (FAIL), `C-MouseDown1Pane C-MouseDown1Status` (FAIL), `C-l M-l` (OK), and 6 mouse tokens (`MouseDown1Border`, `MouseDown1Control8/9`, `MouseDown1ScrollbarDown/Up`, `MouseDrag1ScrollbarSlider`) — all FAIL. 3.7 prefix adds `*`→`[Shift, Char('8')]`, `M-6`/`M-7`→`[Alt, Char('6'/'7')]` (all OK).

## Parser rules (SOURCE omegag/src/keys.rs; confirmed by synthetic harness)
- `parse_combo`: `keys.rs:815-868`. Empty → `None`; if byte-len > 1 strip one leading `\` (`:823-827`); if contains `+` and `!= "+"` split on `+` and `key_from_name` each part (`:833-838`) **before** tmux prefix parsing; fixed prefix order `C-` (:841), `M-C-` (:844), `M-S-` (:847), `M-` (:852), `S-` (:856); single char → `symbol_to_keys` (:862); else `key_from_name` (:867).
- `tmux_ctrl_key` (`:770-780`): after `C-`, single char must be ASCII alphanumeric (letters lowercased); otherwise `key_from_name`. Thus `C-Space`, `C-Enter`, `C-Tab`, `C-F1`, `C-A` OK; `C-@`, `C-[`, `C-\`, `C-;`, `C-^`, `C-_`, `C-?`, `C-]`, `C-+` FAIL.
- `tmux_modified_key` (`:784-789`): single char → `symbol_to_keys` (so `M-{` → `[Alt, Shift, Char('[')]`), else `key_from_name`.
- Multi-modifier: only `C-`, `M-C-`, `M-S-`, `M-`, `S-` supported. Synthetic FAIL: `C-M-a`, `C-M-b`, `C-S-a`, `C-M-S-a`, `S-C-a`, `M-S-C-a`; OK: `M-C-b`, `M-S-7`, `S-Left`, `M-Up`, `C-Space`, `C-Enter`, `C-Tab`, `C-F1`.
- Name table (`key_from_name`, `:627-734`): **missing** `NPage`, `PPage`, `BTab`, `DC`, `IC`, `KP-`, `KP/`, `KP*`, `KP.`, `KP+`, C0 names `[NUL]`…`[US]`, all mouse/wheel/click names. Present: `PageUp`/`PgUp`, `PageDown`/`PgDn`, `Insert`/`Ins`, `Delete`/`Del`, `BSpace`/`Backspace`, `Tab`, `Escape`/`Esc`, `kp0`…`kp9`, `kpenter`, `kpadd`/`kpplus`, `kpminus`/`kpsubtract`, `kpstar`/`kpmultiply`, `kpslash`/`kpdivide`, `kpdot`/`kpdecimal` (so `KPAdd` and lowercase `kpplus` OK; fixture-style `KP+`/`KP/`/`KP*`/`KP-`/`KP.` FAIL).
- `+` rule: bare `+` OK (`[Shift, Char('=')]`); `C-+`, `M-+`, `KP+` FAIL at split (`keys.rs:833-838`); mapper syntax `ctrl+shift+b`, `Ctrl+B`, `Shift+7` OK.
- Braces/escapes: unquoted `{`,`}`,`\{`,`\}`,`M-{`,`M-}`,`\;`,`\"`,`\#`,`\$`,`\%`,`\'`,`\~` OK; quoted `"M-{"`, `"M-}"`, `"C-;"` FAIL (no quote stripping; `parse_binding_line` uses `split_whitespace`, `tmux_detect.rs:183`). Fixture prefix escape tokens `\" \# \$ \% \' \; \{ \} \~` all parse OK via single-backslash strip.
- C0/misc synthetic FAIL: `[NUL]`, `[US]`, `None`, `Any`, `^X`, `0x1b`.

## tmux_detect measurements (MEASURED)
- Prefix binding parse with `prefix_out="prefix C-b\n"`, `conf=""`:
  - 3.4 85 prefix lines → actions map **69** keys; 79 lines yield ≥1 action; 6 yield none: `C-b` (`send-prefix`), `:` (bare `command-prompt`), `<` (`display-menu`), `>` (`display-menu`), `DC`, `PPage`. 124 entry inserts (45 lines insert base alias), collapsing to 69 keys first-wins.
  - 3.7 88 prefix lines → actions map **70** keys; 82 lines accepted; 6 yield none: `:`/`<`/`>`/`DC`/`PPage`/`C-b` (`send-prefix`, line 78). 127 inserts, 70 keys.
  - Feeding the whole multi-table `keys.txt` to `parse` gives the same 69/70 (`prefix` token appears only on prefix-table lines).
  - Collisions verified: `select-pane` → `[Shift, Char('m')]`, `choose-tree` → `Char('s')`, `resize-pane -U` → `[Alt, Up]` (M-Up before C-Up); `resize-pane` base → `Char('z')`.
- Prefix/config probes (`tmuxparse`): `prefix C-b`→`Some([Ctrl, Char('b')])`; `prefix C-Space`→`Some([Ctrl, Space])`; `prefix M-C-a`→`Some([Alt, Ctrl, Char('a')])`; `prefix C-M-a`/`prefix None`/`prefix C-[`/`prefix C-@`→`NONE` (early return `tmux_detect.rs:58`); conf `set -g prefix C-f`→`Some([Ctrl, Char('f')])`; `status-left "...client_prefix..."` then `set -g prefix C-f`→`NONE`; `set -g prefix 'C-a'`→`NONE`; `bind -n p select-pane -t :.1`→actions `select-pane` + `select-pane -t`; `bind -T root p`→`NONE`; `bind ';' last-pane`→`NONE`; `bind \; last-pane`→`Some` 1 key.

## Discrepancies vs docs/recon/14-omegag-tmux-detect.md
- **MEASURED**: lines 4,5,6,15-19 counts all reproduced exactly (168/145/23, 179/145/34, per-table 83/85, 61/72, 78/87, 0/16 and 86/88, 61/75, 78/88, 0/24; actions 69/70; accepted bindings 79/82; prefix additions `*`, `M-6`, `M-7`; delta list `C-M-b C-M-f C-MouseDown1Pane C-MouseDown1Status C-[ C-l M-l` + 6 mouse tokens; removed `M-C-b M-C-f`). Fixture line refs `keys-3.4.txt:46-47`, `keys-3.7.txt:74-75` match.
- **MEASURED**: line 7 bundles synthetic-only failures with fixture failures; `BTab`, `IC`, `KP*`, `C-*` punctuation, `S-C-*`/`M-S-C-*`, `"C-;"`, C0 names are absent from both 3.4/3.7 fixtures (0 matches). Golden tests against these fixtures must add synthetic tokens to cover those parser gaps, and must not cite `S-C-*`/`M-S-C-*` as 3.4 fixture tokens.
- **NOTE/INFERENCE**: doc 14 tmux binary normalization claims (`key-string.c` behavior, config-file load order, tmux server probes) were not re-probed here (parse-token-only scope; no tmux socket opened).

## Remaining unknowns
- 3.4/3.7 live tmux canonicalization and server/config precedence remain as documented in doc 14, not independently re-measured in this lane.
- Whether bettermux needs mouse bindings parsed (vs classified/skipped) is an integration decision; parser evidence shows all mouse tokens currently fail and are dropped silently.
