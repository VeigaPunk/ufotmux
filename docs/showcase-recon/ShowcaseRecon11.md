# ShowcaseRecon11 — tmux fixtures & probe facts

All non-labeled claims are [MEASURED]; [SOURCE]/[INFERENCE] marked inline.

## Method (isolated, read-only)
- Live probes per version with fresh server: `env -u TMUX TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon11/tmux TMPDIR=$SCR/tmp <bin> -L recon11-<ver> -f /dev/null new-session -d -s live -x 80 -y 24`; collected `-V`, `display-message -p '#{version}'`, `show-options -g|-gw|-s|-gs`, `list-keys`, `list-commands`; cleanup trap `kill-server` + unlink socket. No servers/sockets remain; no tools installed/updated.
- Binaries: `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux`, `/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux`, `/usr/bin/tmux` (3.8). Raw outputs + probe script: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon11/{cursor_probe.py,live/}`.
- `show-options -s` and `-gs` are byte-identical on all three versions. Fixture mapping: `options-global` = `show-options -g` (session scope), `options-window` = `-gw`, `options-server` = `-s`.

## Fixture verification (all 21 fixture files + cursor.json)
| ver | version.txt | keys | commands | option lines g/gw/s | unique option names g/gw/s | cursor.json (decrqss / decrqm12) |
|---|---:|---:|---:|---:|---:|---|
| 3.4 | `tmux 3.4` | 260 | 90 | 56/55/25 | 48/55/18 | `""` / `""` |
| 3.7 | `tmux 3.7` | 275 | 91 | 68/74/32 | 54/74/25 | `1b5031247220713020711b5c` / `1b5b3f31323b322479` |
| 3.8 | `tmux 3.8` | 308 | 92 | 66/84/54 | 52/84/47 | `1b5031247220713020711b5c` / `1b5b3f31323b322479` |

- `cmp` vs live fresh-server outputs: EXACT for `version.txt`, `options-{global,window,server}.txt`, `keys.txt`, `commands.txt` in all three versions. Total unique option names: 121/153/183.
- `cursor.json` schema `{"decrqssReplyHex": string, "decrqm12ReplyHex": string}`; live default DECRQSS/DECRQM matched fixtures exactly on all three.
- [SOURCE] `docs/recon/28-options-safety-matrix.md:93-96` name counts and `docs/recon/27-key-token-diff-34-37.md:49` table counts match.

## Binding / command / option details
- Binding table counts (3.4/3.7/3.8): `copy-mode` 72/75/78, `copy-mode-vi` 87/88/88, `move` 0/0/19, `prefix` 85/88/93, `root` 16/24/30; totals **260/275/308**. Repeat `-r` bindings: 17 each. Unique raw key tokens: 168/179/190.
- Commands: **90/91/92** lines = unique command names; no removals. 3.7 adds `new-pane (newp) ...`; 3.8 adds `switch-mode [-kswZ] [-F format] [-t target-pane] [command]` (and expands `new-pane` flags).
- Keys 3.8 new table `move` (19 bindings); prefix `g -> switch-client -T move` (keys.txt:230), prefix `* -> new-pane` (3.7:174, 3.8:197). 3.4/3.7 have no `move` table.
- Options: 3.8 args-escapes values (`prompt-cursor-colour ''`, quoted styles with spaces/`#{}`); 3.7 uses `none`. Array indices (`status-format[N]`, `update-environment[N]`, `terminal-overrides[N]`, `command-alias[N]`) must be stripped for unique-name counts.
- [SOURCE] `docs/recon/01-tmux-34-37-source-delta.md` (source delta), `02-tmux-34-37-live-probe.md`, `03-tmux-37-38-delta.md`, `24-tmux-cursor-protocol.md`, `27-key-token-diff-34-37.md`, `28-options-safety-matrix.md`.

## Cursor probe exact replies (raw-tty pane, detached server, DSR6 sentinel)
| sequence (send hex) | 3.4 | 3.7 | 3.8 |
|---|---|---|---|
| DECRQSS default (`1b50247120711b5c`) | empty | `1b5031247220713020711b5c` | same as 3.7 |
| DECRQM ?12 (`1b5b3f31322470`) | empty | `1b5b3f31323b322479` | same as 3.7 |
| DECSCUSR 5 (`1b5b352071`) -> DECRQSS | empty | `1b5031247220713520711b5c` | same |
| DECSCUSR 5 -> DECRQM ?12 | empty | `1b5b3f31323b312479` | same |
| DECSCUSR 2 (`1b5b322071`) -> DECRQSS / DECRQM | empty | `1b5031247220713220711b5c` / `1b5b3f31323b322479` | same |
| unknown DECRQSS SGR (`1b5024716d1b5c`) | empty | `1b503024721b5c` | same |
| DSR6 sentinel (`1b5b366e`) | `1b5b313b3152` | `1b5b313b3152` | `1b5b313b3152` |

- Decode: default DECRQSS = `ESC P 1 $ r SP q 0 SP q ESC \` (note SP q before AND after Ps; `\x1bP1$r q%d q\x1b\\`); unknown = `ESC P 0 $ r ESC \`; DECRQM `?12;2$y` = steady, `?12;1$y` = blink. [SOURCE] docs/24:74-75.
- Default style gives DECRQSS Ps=0 but DECRQM Pm=2 (steady); parse independently. 3.4 is silent on both queries (timeout/sentinel required); `ESC P 0 $ r` means protocol exists but query unsupported, not cursor support.

## 11 capability facets (`src/contracts.ts:37-50`) — support matrix + evidence to derive
```
facet                        3.4 3.7 3.8 derive rule -> recommended evidence (supported / unsupported)
cursor_query                 F   T   T   decrqss hex matches ^1b5031247220713[0-6]20711b5c$ -> "decrqss reply=1b5031247220713020711b5c (Ps=0)" / "decrqss reply=<empty>"
decrqm_cursor_blink          F   T   T   decrqm hex matches ^1b5b3f31323b[12]2479$ (1=blink,2=steady) -> "decrqm ?12 reply=1b5b3f31323b322479 (steady)" / "decrqm ?12 reply=<empty>"
prompt_cursor_options        F   T   T   session options prompt-cursor-colour AND prompt-cursor-style -> "option session prompt-cursor-colour=none; prompt-cursor-style=default" (3.8 colour='') / both absent
prompt_command_cursor_colour F   F   T   session option prompt-command-cursor-colour -> "option session prompt-command-cursor-colour=''" / "option session prompt-command-cursor-colour absent"
floating_panes               F   T   T   command new-pane (alias newp) + prefix * binding -> "command new-pane present; key prefix * -> new-pane" / "command new-pane absent"
copy_mode_line_numbers       F   T   T   window option copy-mode-line-numbers (-gw) -> "option window copy-mode-line-numbers=off" / "option window copy-mode-line-numbers absent"
move_table                   F   F   T   key table move (19 bindings) + prefix g -> "key table move bindings=19; key prefix g -> switch-client -T move" / "key table move absent"
extended_keys_format         F   T   T   server option extended-keys-format -> "option server extended-keys-format=xterm" / "option server extended-keys-format absent"
theme_colors                 F   F   T   server theme + 20 dark-theme-*/light-theme-* -> "option server theme=detect; theme colour options=20 (10+10)" / "option server theme absent"
style_fill                   F   T   T   default session style contains fill= -> "option session message-style contains fill=yellow; message-command-style contains fill=black" (3.8 theme colors) / "no default style option contains fill="
mouse_default_on             F   F   T   session option mouse == on -> "option session mouse=on" / "option session mouse=off"
```
- Support vector: 3.4 **0/11**, 3.7 **7/11** (all except prompt_command_cursor_colour, move_table, theme_colors, mouse_default_on), 3.8 **11/11**.
- Required `probes` object: 3.4 `decrqss={replied:false,cursorStyle:null,replyHex:""}`, `decrqm12={replied:false,blink:null,replyHex:""}`; 3.7/3.8 `decrqss={replied:true,cursorStyle:0,replyHex:"1b5031247220713020711b5c"}`, `decrqm12={replied:true,blink:"steady",replyHex:"1b5b3f31323b322479"}`. After DECSCUSR 5: `cursorStyle=5`, `blink:"blink"`, DECRQM hex `1b5b3f31323b312479`.

## Pitfalls
- Signals live in different scopes: prompt-cursor-*, prompt-command-cursor-*, mouse, message-style in `-g`; copy-mode-line-numbers in `-gw`; extended-keys-format + theme/theme-* in `-s`. 3.7 has `prompt-command-cursor-style` but **not** `prompt-command-cursor-colour` (3.8 only).
- 3.8 moved `display-panes-active-colour/colour/time` from session (`-g`) to window (`-gw`, still resolvable via `set -g` by name). [SOURCE] docs/03 §4, docs/28:94-96.
- Do not scan keys.txt for `-T` globally: nested commands contain `-T target/client/window-target` (fake tables `search`, `target`, `window-target`); parse bind-key syntax. `-r` appears as `bind-key -r -T <table> ...` (17 rows/version).
- [SOURCE] `style_fill` caveat: tmux 3.4 `style.c:189-192,306-308` already parses/serializes `fill=`; the fixture-derivable facet signal is default message styles gaining `fill=` in 3.7. Do not claim 3.4 parser rejects `fill=`.
- [SOURCE] 3.8 `mouse` default comes from build macro `TMUX_MOUSE=1`; read the session `mouse` option (3.8 `on`), never infer from version. docs/03 §4.
- [SOURCE] tmux format `>=` is `strcmp` (`3.4 >= 3.10` = 1, docs/28:101); parse semver numerically for gating.
- [INFERENCE] `TmuxCapabilities.options` and `.commands` should be unique names (`[N]` stripped) so 3.7/3.8 array/reformatting differences don't break tests; raw line counts are in the table above if the contract expects raw lines instead.
