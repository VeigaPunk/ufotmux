# 02 — tmux 3.4 vs 3.7 live binary probe

## Verdict
- **[MEASURED]** Binaries are `tmux 3.4` and `tmux 3.7` (`-V`), probed on isolated sockets (`TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/02-live-probe/tmux`, `-L lane02-tmux34` / `lane02-tmux37`, `-f /dev/null`, `-x 80 -y 24`); both servers killed, no leftover processes or socket files.
- **[MEASURED]** Cursor reporting is 3.7-only:
  - DECRQSS `ESC P $ q SP q ESC \`: **3.4 no reply** (also after DECSCUSR 2/5); **3.7 replies `\x1bP1$r q<Ps> q\x1b\\`** (`Ps=0` default, `2` after DECSCUSR 2, `5` after DECSCUSR 5). Unrecognized DECRQSS on 3.7 replies `\x1bP0$r\x1b\\`.
  - DECRQM `?12` (`CSI ? 12 $ p`): **3.4 no reply**; **3.7 replies `\x1b[?12;2$y`** (steady) by default and after DECSCUSR 2, **`\x1b[?12;1$y`** (blink) after DECSCUSR 5.
  - DECSCUSR (`CSI Ps SP q`) is parsed by **both** versions (3.4 `input.c:1639-1643`, 3.7 `input.c:1850-1859`); 3.4 simply cannot answer queries.
- **[MEASURED]** OSC 12 query `ESC ] 12 ; ? BEL`: **no reply on either binary by default** (`cursor-colour` default `none`/`-1`). After setting colour (`ESC ] 12 ; red BEL`), **both 3.4 and 3.7 reply `\x1b]12;rgb:ffff/0000/0000\x07`** for BEL query and `\x1b]12;rgb:ffff/0000/0000\x1b\\` for ST query. Terminator mirrors request; no version delta.
- **[MEASURED]** `prompt-cursor-style`, `prompt-command-cursor-style`, `prompt-cursor-colour` are **3.7-only**: 3.4 returns `rc=1` / `invalid option: <name>` on both `show-options` and `set-option`; 3.7 returns `rc=0` with defaults `default`/`default`/`none` (and `unknown value: bogus` on bad choice). `cursor-style`/`cursor-colour` exist in both (`show-options -gw`: `default`/`none`), but 3.4 ignores DECRQSS/DECRQM.
- **[MEASURED]** Floating panes are **3.7-only**: 3.4 has no `new-pane` command (`unknown command: new-pane`, rc=1) and `#{pane_floating_flag}` expands to empty; 3.7 adds `new-pane (newp)`, creates a floating pane by default (`pane_floating_flag=1`, tiled panes `0`), while `split-window` stays tiled. 3.7 binds `prefix *` to `new-pane`.
- **[MEASURED]** Inventory delta (fresh `-f /dev/null` server): session options `show-options -g` 56 → 68 (+12), global window `-gw` 55 → 74 (+19), global server `-gs` 25 → 32 (+7 real; one representation change `terminal-overrides` → `terminal-overrides[0] linux*:AX@`), global pane `-gp` empty rc=0 on both; `list-keys` 260 → 275 lines (also reformatting/alias changes); `list-commands` 90 → 91 (only `new-pane` added).

## Evidence
### Setup / artifacts
- Binaries: `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux`, `/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux`.
- Probe scripts: `/fast/scratch/ufotmux/recon-tmp/02-live-probe/{probe.py,query.py}`; raw captures in `raw/`; normalized summaries:
  - `summary.json`, `summary-3.4.json`, `summary-3.7.json`, `delta.json`.
- Each query runs a raw-mode Python pane (`query.py`) that writes the query bytes, waits up to 0.8 s (shortened to 0.2 s after first byte), and records hex/repr JSON; queries run in fresh windows so no reply can bleed across probes. Servers started with stdout/stderr redirected to a regular log file and `start_new_session=True`; killed via `kill-server` in `finally`.
- Tooling: no packages installed/updated. Scratch size ~552 KB.

### `-V`, inventories, delta
```
$ inst-3.4/bin/tmux -V   -> tmux 3.4
$ inst-3.7/bin/tmux -V   -> tmux 3.7
show-options -g    : 56 options (3.4) / 68 options (3.7)
show-options -gs   : 25 / 32
show-options -gw   : 55 / 74
show-options -gp   : 0 (rc=0, empty) / 0 (rc=0, empty)
list-keys          : 260 / 275 lines
list-commands      : 90 / 91 entries
```
- **[MEASURED]** Session options added in 3.7 (`delta.json:options_added_in_3_7`): `focus-follows-mouse=off`, `initial-repeat-time=0`, `message-format=...`, `prompt-cursor-colour=none`, `prompt-cursor-style=default`, `prompt-command-cursor-style=default`, `status-format[2]`, plus `update-environment[8..12]` (WAYLAND_DISPLAY, XDG_CURRENT_DESKTOP, XDG_SESSION_DESKTOP, XDG_SESSION_TYPE and reindexed entries). None removed.
- **[MEASURED]** Session defaults changed in 3.7: `message-style`/`message-command-style` gain `fill=...`; `status-format[0]` and `[1]` rewritten (3.7 adds pane/session status lists); `update-environment[2..7]` reindexed (MSYSTEM and WAYLAND/XDG entries inserted).
- **[MEASURED]** Server options added in 3.7: `codepoint-widths=''`, `default-client-command=new-session`, `extended-keys-format=xterm`, `get-clipboard=buffer`, `input-buffer-size=1048576`, `prefix-timeout=0`, `variation-selector-always-wide=on`, and array-form `terminal-overrides[0]=linux*:AX@` (3.4 prints bare `terminal-overrides` with no value). Changed default: `escape-time 500 → 10`.
- **[MEASURED]** Window options added in 3.7 (19): `allow-set-title=on`; copy-mode: `copy-mode-line-numbers=off`, `copy-mode-line-number-style=fg=white,dim`, `copy-mode-current-line-number-style=fg=yellow`, `copy-mode-position-format=...`, `copy-mode-position-style`, `copy-mode-selection-style`; `pane-scrollbars=off`, `pane-scrollbars-position=right`, `pane-scrollbars-style`; `pane-status-style`, `pane-status-current-style`, `session-status-style`, `session-status-current-style`; `tiled-layout-max-columns=0`; `tree-mode-preview-format/style`; `window-pane-status-format`, `window-pane-current-status-format`. Changed: `mode-style` adds `noattr`; `pane-border-format` adds mouse control ranges.
- **[MEASURED]** `list-commands`: only `new-pane` added. Live usage line:
  `new-pane (newp) [-bdefhIklPvZ] [-c start-directory] [-e environment] [-F format] [-l size] [-m message] [-p percentage] [-s style] [-S active-border-style] [-R inactive-border-style] [-x width] [-y height] [-X x-position] [-Y y-position] [-t target-pane] [shell-command [argument ...]]`
- **[MEASURED]** `list-keys`: 3.7 includes `bind-key -T prefix * new-pane`; normalized raw diff also shows 3.7 `--` argument separators and key renames (`M-C-b`→`C-M-b`, `M-C-f`→`C-M-f`, new `C-[`, `C-l`, `C-MouseDown*`, `M-6/M-7` layouts, etc.). Counts include format alignment differences; see `raw/3.{4,7}-keys.txt`.

### Terminal protocol replies (exact hex)
Queries: DECRQSS=`1b50247120711b5c`, DECRQM=`1b5b3f31322470`, OSC12 BEL=`1b5d31323b3f07`, OSC12 ST=`1b5d31323b3f1b5c`, DECSCUSR2=`1b5b322071`, DECSCUSR5=`1b5b352071`, set-red prelude=`1b5d31323b72656407`.

| probe | tmux 3.4 | tmux 3.7 |
|---|---|---|
| DECRQSS cursor | **no reply** (0.8 s) | `1b5031247220713020711b5c` = `\x1bP1$r q0 q\x1b\\` |
| DECRQSS after DECSCUSR 2 | **no reply** | `1b5031247220713220711b5c` = `\x1bP1$r q2 q\x1b\\` |
| DECRQSS after DECSCUSR 5 | **no reply** | `1b5031247220713520711b5c` = `\x1bP1$r q5 q\x1b\\` |
| DECRQSS unknown (`$ q xx`) | **no reply** | `1b503024721b5c` = `\x1bP0$r\x1b\\` |
| DECRQM `?12` | **no reply** | `1b5b3f31323b322479` = `\x1b[?12;2$y` |
| DECRQM after DECSCUSR 2 | **no reply** | `1b5b3f31323b322479` = `\x1b[?12;2$y` |
| DECRQM after DECSCUSR 5 | **no reply** | `1b5b3f31323b312479` = `\x1b[?12;1$y` |
| OSC 12 query BEL/ST (default) | **no reply** | **no reply** |
| prelude set red, OSC 12 query BEL | `1b5d31323b7267623a666666662f303030302f3030303007` (`\x1b]12;rgb:ffff/0000/0000\x07`) | identical |
| prelude set red, OSC 12 query ST | `1b5d31323b7267623a666666662f303030302f303030301b5c` (`\x1b]12;rgb:ffff/0000/0000\x1b\\`) | identical |

- **[SOURCE]** 3.7 handlers: `input.c:341` (`{ 'p', "?$", INPUT_CSI_QUERY_PRIVATE }`), `input.c:1626-1655` (DECRQM private incl. case 12), `input.c:2531-2597` (`input_handle_decrqss`; reply format + `Ps` from `s->cstyle`/`cursor-style`), `input.c:2637-2641` (DCS `$` dispatch), `input.c:3141-3156` (OSC 12), `input.c:2875-2905` (OSC colour reply, BEL vs ST). `options-table.c:62-65` choices `default,blinking-block,block,blinking-underline,underline,blinking-bar,bar`.
- **[SOURCE]** 3.4 handlers: `input.c:1639-1643` DECSCUSR only; `input.c:2292-2338` `input_dcs_dispatch` has no `$`/DECRQSS branch; `input.c:2782-2801` OSC 12 (same query logic, same no-reply when colour `-1`); no `INPUT_CSI_QUERY_PRIVATE`/`$y` handling in `input.c`.

### Option set/get probes
- **[MEASURED]** 3.4: `show-options -g -v {prompt-cursor-style,prompt-command-cursor-style,prompt-cursor-colour}` and `set-option -g ...` all `rc=1`, stderr `invalid option: <name>\n`. `set-option -g cursor-style block` `rc=0`; `show-options -g -v cursor-style` `default` → `block`. Bogus value for prompt option still reports `invalid option: prompt-cursor-style`.
- **[MEASURED]** 3.7: before/after `set-option -g prompt-cursor-style block` (`default`→`block`), `prompt-command-cursor-style underline` (`default`→`underline`), `prompt-cursor-colour red` (`none`→`red`), `cursor-style block` (`default`→`block`), all `rc=0`. `set-option -g prompt-cursor-style bogus` → `rc=1`, stderr `unknown value: bogus\n`.
- **[MEASURED]** `show-options -v <prompt-opt>` (session-level override without `-g`) returns `rc=0` and empty stdout on 3.7 (not set locally) and `rc=1 invalid option` on 3.4.
- **[SOURCE]** 3.7 `options-table.c:329-342` (`cursor-colour`/`cursor-style`, window|pane scope), `options-table.c:982-1005` (`prompt-cursor-colour`, `prompt-cursor-style`, `prompt-command-cursor-style`, session scope; choices list). 3.4 `options-table.c:254-267` has `cursor-colour`/`cursor-style` only.

### Floating pane probes (session `floats`, `-x 80 -y 24`)
- **[MEASURED]** 3.4:
  - `new-pane -t floats -x 20 -y 6 sleep 30` → `rc=1`, stderr `unknown command: new-pane\n`.
  - `list-panes -t floats -F '#{pane_id} #{pane_floating_flag} #{pane_width}x#{pane_height} ...'` → `%1  80x24 sleep 1` (flag empty).
  - after `split-window -d -t %1 sleep 30`: `%1  80x12`, `%2  80x11`; format probe `#{pane_id}=#{pane_floating_flag}` → `%1=\n%2=\n`.
- **[MEASURED]** 3.7:
  - `new-pane -t floats -x 20 -y 6 sleep 30` → `rc=0`.
  - `list-panes` → `%1 0 80x24 sleep 0` and `%2 1 20x6 sleep 1` (floating pane flag `1`, 20x6).
  - after `split-window -d -t %1 sleep 30`: `%1 0 80x12`, `%3 0 80x11`, `%2 1 20x6` (split stays tiled).
  - format probe → `%1=0\n%3=0\n%2=1`.
- **[SOURCE]** 3.7 `cmd-split-window.c:37-51` (`cmd_new_pane_entry` `new-pane`/`newp`, args `L` accepted), `cmd-split-window.c:86-96` (`is_floating = !args_has(args,'L')` only for `cmd_new_pane_entry`; `split-window` always tiled), `format.c:1032-1043,3443-3444` (`pane_floating_flag`), `key-bindings.c:365` (`bind -N 'New floating pane' * { new-pane }`). 3.4 has no `new-pane` entry or `pane_floating_flag` (source grep empty; live `list-commands`/format confirm).

## Implications for bettermux
- Capability-gate cursor queries on **actual reply**, not version string alone: send DECRQSS and DECRQM `?12` with a short timeout (~0.25–0.5 s); 3.4 returns nothing and must fall back to config (`cursor-style` exists in both) or disable cursor-status UI. Parse 3.7 DECRQSS as `\x1bP1$r q<0-6> q\x1b\\` and treat `\x1bP0$r\x1b\\` as unsupported/unknown request, never as a cursor value.
- Parse DECRQM `\x1b[?12;<1|2>$y` (`1`=blink, `2`=steady); use `DECSCUSR` `CSI Ps SP q` for setting on both 3.4/3.7, but do not expect readback on 3.4.
- OSC 12 query: expect **no response** while `cursor-colour` is `none`/unset (both binaries); client timeout is normal. If set, handle both BEL and ST terminators; reply format `\x1b]12;rgb:rrrr/gggg/bbbb<BEL|ST>` identical across 3.4/3.7.
- Option gates: probe `prompt-cursor-style`, `prompt-command-cursor-style`, `prompt-cursor-colour` via `show-options -g -v` rc (3.4 `invalid option`, 3.7 `default`/`none`). When emitting config, avoid setting these on 3.4; guard `set-option` with rc/stderr check (3.4 `invalid option: ...`; 3.7 invalid value `unknown value: ...`). Remember `show-options -g` = session scope; use `-gw`/`-gs` to enumerate window/server options (e.g. `cursor-style` lives in `-gw`).
- Floating panes: detect `new-pane` in `list-commands` (or `command -v new-pane`) before use; it defaults to floating and requires 3.7; `#{pane_floating_flag}` yields empty on 3.4 and `0`/`1` on 3.7 — parser must accept empty as "non-floating/unsupported", not boolean false. Key `prefix *` is bound to it in 3.7.
- Inventory parser (rosebutton/ betermux) should tolerate: `show-options -gw/-gs` array-index keys (`terminal-overrides[0]` in 3.7 vs bare `terminal-overrides` in 3.4, `update-environment[N]`, `status-format[N]`), list-keys alignment/`--`/alias changes (260 vs 275 lines), and new 3.7 options (copy-mode line numbers/position, pane-scrollbars, status formats, `escape-time=10`, `extended-keys-format`, `prefix-timeout`, etc.).

## Open questions
- Host tmux 3.8 behavior (`/usr/bin/tmux`) was not probed in this lane; same matrix should be rerun for 3.8 if bettermux targets it (3.7→3.8 delta).
- Prompt cursor options were validated only at option table level; actual visual cursor behavior in an attached command prompt / vi command mode was not exercised (no interactive client).
- `show-options -gp` returns empty rc=0 on both even with a live pane; whether tmux intends global pane option enumeration or requires `-t <pane>` was not resolved.
- `terminal-overrides` bare vs `[0]` output shape (and `update-environment` env-dependent defaults) may reflect array printing or environment; bettermux should parse both forms and not assume fixed counts.
