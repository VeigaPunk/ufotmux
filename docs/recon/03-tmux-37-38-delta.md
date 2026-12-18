# 03 — tmux 3.7 vs 3.8 delta（host 3.8 对 bettermux 的含义）

## Verdict
- [MEASURED] host `/usr/bin/tmux` = `tmux 3.8`（`pacman -Q tmux` → `tmux 3.8-1`）；隔离 `-L` + `-f /dev/null` probe：`show-options -g | grep -i cursor` → 4 行 `prompt-cursor-colour ''` / `prompt-command-cursor-colour ''` / `prompt-cursor-style default` / `prompt-command-cursor-style default`。3.7 为 3 行（`prompt-cursor-colour none`，无 prompt-command-cursor-colour）；3.4 的历史 probe 0 行（无 prompt-cursor-*）。
- [MEASURED+SOURCE] cursor 查询协议 3.7→3.8 **无变化**：3.7/3.8 的 `input_handle_decrqss()` 与 DECRQM `?12` 分支字节级一致；实测两者对 `\x1bP$q q\x1b\\` 与 `\x1b[?12$p` 回复完全相同（`\x1bP1$r q0 q\x1b\\`、`\x1b[?12;2$y`）。3.8 的 cursor 专项 delta 主要是**选项类型/默认值**和 **Ss/Se terminfo 保留**，不是 DECRQSS/DECRQM 回复格式。
- [SOURCE+MEASURED] Ss/Se 保留：3.8 `tty_feature_cstyle` 标 `TERM_NOREPLACE`（`tty-features.c:204-214`），`tty_term_apply()` 遇到已有 capability 跳过（`tty-term.c:411-413`）；3.7 flags=0，会覆盖 terminfo。host `infocmp -x` 实测：xterm-kitty/alacritty `Se=\E[0 q`、foot `Se=\E[ q`、xterm-256color/tmux-256color/ghostty `Se=\E[2 q`。3.8 恢复光标发 `TTYC_SE` else `Ss 0`（`tty.c:490-493, 841-845`）；`terminal-overrides` 仍传 flags=0 可显式覆盖。
- [SOURCE] 3.8 光标/颜色选项：`cursor-colour`（window|pane）与 `prompt-cursor-colour`（session）由 `OPTIONS_TABLE_COLOUR` default -1/`none` 改为 `OPTIONS_TABLE_STRING` + `OPTIONS_TABLE_IS_COLOUR` default `""`/`''`；新增 session `prompt-command-cursor-colour`（vi command mode prompt cursor，`prompt.c:131-156, 613-621`）。`style_apply()` + format 展开取代 `options_get_number`（`screen.c:206-215`, `prompt.c:146-153`）。
- [SOURCE] 3.8 新增 theme 颜色体系（3.7 无）：10 个名字 `themeblack/themewhite/themelightgrey/themedarkgrey/themegreen/themeyellow/themered/themeblue/themecyan/thememagenta` → `i|COLOUR_FLAG_THEME (0x04000000)`（`colour.c:30-88, 421-427`, `tmux.h:747,754-765`）；server 选项 `theme` {detect,terminal,light,dark} default `detect`（`options-table.c:111-113,565-572`），20 个 `dark-theme-*`/`light-theme-*` 默认值为含 `#{?#{e|>=:#{client_colours},256},...}` 的 format（`options-table.c:574-745`，实测 `show-options -s`）；`server_client_update_theme_colours()`（`server-client.c:1274-1315`）与 `tty_map_theme_colour()`（`tty.c:2820-2840`）。
- [SOURCE] 3.8 pane 主题优先级反转：`window_pane_get_theme()` 先取 attached client 的 theme（mode 2031 / DSR 996），无 client theme 才回退 pane bg 猜测（`window.c:2795-2831`）；3.7 先 pane bg（3.7 `window.c:2009-2052`）。3.7/3.8 都已实现 `\x1b[?996n` → `\x1b[?997;1n|2n`（3.7 `input.c:1608,3577`；3.8 `input.c:1633,3723-3744`）。
- [SOURCE+MEASURED] 样式/选项默认值大改：3.8 `style.c` 新增 `dim=N%`、`link=`/`nolink`（`style.c:211-286`）；默认样式改用 theme 色并含 format（`message-style "bg=themeyellow,fg=themeblack,#{...}"`，`status-style bg=themegreen,fg=themeblack`，`pane-active-border-style` 等）；`mouse` 默认改由 `-DTMUX_MOUSE=1` 编译宏打开（3.8 `Makefile.am:17`，`tmux.h:106-107` 默认 0；host 实测 `mouse on`）；`clear-on-attach on`（server flag，`options-table.c:312-320`）；`pane-/session-/window-status-current-style` 默认 `underscore`。
- [MEASURED+SOURCE] option 集合 3.7 153 → 3.8 183（+30，无删除）：新增 `clear-on-attach`、`theme`、20 theme colours、`prompt-command-cursor-colour`、`display-panes-border-style`/`display-panes-format`、`copy-mode-current-line-style`、`pane-scrollbars-timeout 500`、`switch-mode-match-style`、`tree-mode-border-style`、`tree-mode-selection-style`；`display-panes-active-colour|colour|time` scope SESSION→WINDOW（3.8 `options-table.c:1338-1376`）；`pane-border-lines|status` scope 增 PANE。
- [MEASURED+SOURCE] key/命令 delta：`list-keys` 275→308 行（+ `move` 表 19 绑定；prefix +5、root +6、copy-mode +3）；`list-commands` 91→92（新增 `switch-mode`，大量既有命令 flags 扩展）。新 key tokens：`@ BTab Tab C-M-Up C-M-Down M-Left M-Right MouseDown1Control7 MouseDown3Empty M-MouseDown3Empty M-MouseDrag1Pane M-MouseDrag1Border C-MouseDrag1Pane C-MouseDrag1Empty`；移除 `C-MouseDown1Pane`。`key-string.c` 无改动；`tty-keys.c` 新增 `tty_keys_sync()` 消费 `\x1b[?2026;Ps$y`，3.8 `tty.c:418-419` 新增外层查询 `\x1b[?2026$p`（3.7 无 TTY_HAVESYNC/2026 查询）。
- [SOURCE] terminals/terminfo：3.8 新能力 `Dsesc`/`Enesc`/`ind`（`tty-term.c:93,105,116`），新 feature `appesc`（`Enesc=\E[?7727h`,`Dsesc=\E[?7727l`，`tty-features.c:191-202`）与 `utf8`（`383-388`，置 `CLIENT_UTF8`）；`terminal-features` 支持 `name@` 禁用（`tty-features.c:426-470`）；默认表仅 mintty 含 `appesc`（3.7 对所有 VT100-like 硬编码发 `\033[?7727h/l`）；`tty_term_validate()` 校验 `Ms`，无效则移除并置 `TERM_INVALIDMS`（`tty-term.c:535-550`, `tmux.h:1742`）。
- [MEASURED+SOURCE] `show-options`/`show-hooks` 3.8 支持 `-F format`，默认输出走 format 模板（`cmd-show-options.c:29-40,192-260`）；字符串值经 `#{q/a:}`=`args_escape`（空串→`''`；含 ` #';${}%` → 双引号转义；`arguments.c:606-640`）。所以 3.8 输出 `prompt-cursor-colour ''`、`message-style "..."`、`dark-theme-black "#{...}"`；3.7 输出 `none` / 无引号。3.8 的 `show-options -g/-gw/-s` 分别为 66/84/54 行，3.7 为 68/74/32。

## Evidence

### 1. host 3.8 隔离 probe（MEASURED）
```sh
cd /fast/scratch/ufotmux/recon-tmp/03-tmux-37-38-delta
export TMPDIR=$PWD TMUX_TMPDIR=$PWD/tmux; unset TMUX
S() { /usr/bin/tmux -f /dev/null -L ufotmux-l03-38e "$@"; }
S new-session -d -s l03 -x 80 -y 24
S show-options -g | grep -i cursor
S show-options -gw | grep -i cursor
S show-options -s | grep -E 'theme|clear-on-attach' | head -8
S show-options -g | grep -E '^(mouse|status-style|message-style) '
S kill-server
```
输出：
```
prompt-cursor-colour ''
prompt-command-cursor-colour ''
prompt-cursor-style default
prompt-command-cursor-style default
cursor-colour ''
cursor-style default
clear-on-attach on
theme detect
dark-theme-black "#{?#{e|>=:#{client_colours},256},gray5,black}"
...
message-style "bg=themeyellow,fg=themeblack,#{?#{m/r:(^|#,)IS(PANE|MODE)($|#,),#{prompt_flags}},,fill=themeyellow}"
mouse on
status-style bg=themegreen,fg=themeblack
```
3.7 同命令（`/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux`）：`show-options -g | grep -i cursor` →
`prompt-cursor-colour none` / `prompt-cursor-style default` / `prompt-command-cursor-style default`；
`show-options -gw | grep -i cursor` → `cursor-colour none` / `cursor-style default`；
`show-options -g` 68 行、`-gw` 74 行、`-s` 32 行（3.8：66/84/54）。
3.4 历史 probe `/fast/scratch/ufotmux/probe/opts-3.4.txt` grep cursor 为空。

### 2. cursor query 实测 3.7 vs 3.8（MEASURED）
`probe_cursor.py` 在各自隔离 tmux pane 内 raw 发送 `\x1bP$q q\x1b\\` 与 `\x1b[?12$p`（`new-session -d ... "python3 ...; sleep 2"`，`-f /dev/null -L ...`）：
- 3.7：`b'\x1bP1$r q0 q\x1b\\'`，`b'\x1b[?12;2$y'`（hex `1b5031247220713020711b5c`, `1b5b3f31323b322479`）
- 3.8：完全相同两项。
源码对照：3.7 `input.c:2529-2591` vs 3.8 `input.c:2554-2614`（`input_handle_decrqss`；实现逐字相同：优先 `s->cstyle` 映射 1..6，否则读 window/pane `cursor-style` 0..6）；DECRQM `case 12` 3.7 `input.c:1641` vs 3.8 `input.c:1666`（逐字相同，回复 1=blink / 2=steady）。3.8 新 DECRQM 相关只在外层终端：`tty.c:418-419` 发 `\x1b[?2026$p`，`tty-keys.c:1551-1595` `tty_keys_sync()` 解析 `\x1b[?2026;Ps$y`（Ps 1..3 启用 `sync` feature），3.7 无 `TTY_HAVESYNC`/2026 查询。

### 3. Ss/Se 保留与 terminfo（MEASURED+SOURCE）
```sh
for t in tmux-256color xterm-256color xterm-kitty foot alacritty ghostty; do
  printf "%s: " "$t"; infocmp -x "$t" 2>/dev/null | grep -oE '\b(Ss|Se)=[^,]*' | tr '\n' ' '; echo
done
```
```
tmux-256color: Se=\E[2 q Ss=\E[%p1%d q
xterm-256color: Se=\E[2 q Ss=\E[%p1%d q
xterm-kitty: Se=\E[0 q Ss=\E[%p1%d q
foot: Se=\E[ q Ss=\E[%p1%d q
alacritty: Se=\E[0 q Ss=\E[%p1%d q
ghostty: Se=\E[2 q Ss=\E[%p1%d q
```
3.7 `tty-features.c:193-202`：`tty_feature_cstyle = {"cstyle", {"Ss=\\E[%p1%d q", "Se=\\E[2 q"}, 0}`。
3.8 `tty-features.c:204-214`：同能力但 flags=`TERM_NOREPLACE`；`tty-term.c:367-430` `tty_term_apply(..., flags)` 在 411-413 `if ((flags & TERM_NOREPLACE) && code->type != TTYCODE_NONE) continue;`；`tty_term_apply_overrides()` 在 `tty-term.c:466` 传 flags 0（用户 override 仍可改）。
恢复路径：`tty.c:490-493`（`tty_stop_tty`：`TTYC_SE` else `TTYC_SS 0`）、`tty.c:841-845`（cursor style default 恢复时 `TTYC_SE` else `TTYC_SS 0`）。3.7 相同逻辑（3.7 `tty.c:470-473,818-823`），但 Ss/Se 值被 cstyle feature 覆盖为 `Se=\E[2 q`。
其他 terminfo：3.8 新 `TTYC_DSESC`/`TTYC_ENESC`/`TTYC_IND`（`tty-term.c:93,105,116`）；`tty_term_validate()` 校验 `MS` 能力（`tty-term.c:535-550`，无效则清除并设 `TERM_INVALIDMS`；`tmux.h:1742`，`window-client.c:279` 使用）；`tty_term_has_name()` 新函数（`tty-term.c:809`）。
3.8 `tty_start_tty`/`tty_stop_tty` 用 `TTYC_ENESC`/`TTYC_DSESC` 替代 3.7 硬编码 `\033[?7727h/l`（3.8 `tty.c:506,565`；3.7 `tty.c:487,544`）；3.7 对所有 `TERM_VT100LIKE` 都发，3.8 仅当 `appesc` feature/能力存在（默认仅 mintty，`tty-features.c:582-592`）。

### 4. options/scope/default 结构化 diff（MEASURED+SOURCE）
`optdiff.py` 解析 `options-table.c`：3.7 153 条 → 3.8 183 条（+30，无删除）。
新增：
`clear-on-attach`(server FLAG default on，3.8:312-320)、`theme`(server CHOICE detect|terminal|light|dark default detect，3.8:565-572)、`dark-theme-*`/`light-theme-*` 20 项(server STRING+IS_COLOUR，3.8:574-745，默认 format)、`prompt-command-cursor-colour`(session STRING+IS_COLOUR default ""，3.8:1165-1172)、`display-panes-border-style`/`display-panes-format`(window，3.8:1346-1371)、`copy-mode-current-line-style`(window default default，3.8:1448)、`pane-scrollbars-timeout`(window NUMBER 500，3.8:1645)、`switch-mode-match-style`(window|pane default `"bg=cyan fg=black"`，3.8:1731)、`tree-mode-border-style`/`tree-mode-selection-style`(window，3.8:1757,1788)。
变化（节选）：
- `cursor-colour`: 3.7 `options-table.c:329-334` COLOUR default -1 → 3.8 `354-360` STRING+IS_COLOUR default `""`；`screen_set_default_cursor()` 3.8 `style_apply(&gc, oo, "cursor-colour", NULL); s->default_ccolour = gc.fg;`（`screen.c:206-215`）。
- `prompt-cursor-colour`: 3.7 `982-987` COLOUR default -1 → 3.8 `1157-1163` STRING+IS_COLOUR default `""`；`prompt_set_options()` `style_apply(&gc, oo, "prompt-cursor-colour", NULL)`（`prompt.c:146-153`）；`prompt-command-cursor-colour` 用于 `PROMPT_COMMANDMODE`（`prompt.c:613-621`）。
- `cursor-style` / `prompt-cursor-style` / `prompt-command-cursor-style` 的 choices 未变（两版 `options-table.c:62-65`：`default,blinking-block,block,blinking-underline,underline,blinking-bar,bar`）。
- `display-panes-active-colour`/`display-panes-colour`/`display-panes-time`: 3.7 session（`636-655`）→ 3.8 window（`1338-1376`）；前两者 COLOUR→STRING+IS_COLOUR（`themered`/`themeblue`）；新增 `display-panes-border-style`/`display-panes-format`。
- `pane-border-lines`、`pane-border-status` scope 增 `OPTIONS_TABLE_PANE`；`pane-status-current-style`/`session-status-current-style`/`window-status-current-style` 默认 `default`→`underscore`。
- `mouse`: default 0 → `TMUX_MOUSE`（3.8 `options-table.c:942-949`；`Makefile.am:17` `-DTMUX_MOUSE=1`，`tmux.h:106-107` fallback 0；host 实测 `mouse on`）。
- `status-style bg=green,fg=black` → `bg=themegreen,fg=themeblack`；`message-style`/`message-command-style` 改 `themeyellow`/`themeblack` + `#{?...,#{prompt_flags},,fill=...}`；`clock-mode-colour`/`copy-mode-*`/`menu-*`/`popup-*`/`pane-*`/`tree-mode-*` 等默认改 theme 色；`fill-character` 默认 `""` → `"#{?is_inside,...}"`。
- `status-format[1]/[2]` 默认用新 format 语法（`#{e|-:...}`, `#{q/h:session_alert}`, `loop_last_flag`）。
- 3.8 `theme` 颜色实现：`colour_fromstring()` 在 `colour.c:421-427` 匹配 `colour_theme_table`（`colour.c:30-88`）→ `i|COLOUR_FLAG_THEME`；`colour_theme_option()`（`colour.c:90-99`）、`colour_theme_terminal_colour()`（`colour.c:101-110`）；client 上 `int theme_colours[COLOUR_THEME_COUNT]`（`tmux.h:2356`）；`tty_map_theme_colour()`（`tty.c:2820-2840`）将 theme 色映射到 client 的实际色（-1 或仍 theme 则 default 8）；`tty_dim_default_colour()`（`tty.c:2618-2637`）使用 `tty->client->theme`；`style_parse()` 新 `dim=`/`link=`/`nolink`（`style.c:211-286`），`style_add()`/`style_apply()`（`style.c:441-475`）走 `options_string_to_style` + format 展开。
- 3.8 `window_pane_get_theme()`（`window.c:2795-2831`）：先循环 attached clients 看 `THEME_LIGHT/DARK`，再 `colour_totheme(window_pane_get_bg(wp))`；3.7 `window.c:2009-2052` 相反（bg 优先）。`window_pane_send_theme_update()` 均写 `\x1b[?997;1n`(dark)/`2n`(light)（3.8 `window.c:2838-2868`，3.7 `window.c:2054-2085`）。

### 5. keys / commands（MEASURED+SOURCE）
`list-keys` diff（去时间后 `<` 40 行 / `>` 73 行；275→308）关键新增/变更：
- 新表 `move`（19 绑定）：prefix `g` → `switch-client -T move`；`,`/`.` → `display-menu`（floating move/resize）；`0-4`/`Up/Down/Left/Right`/`M-1..4`/`M-arrows` → `move-pane -P ...` / `resize-pane`（`keys-3.8.txt:167-185`）。
- prefix 新增：`Tab`、`BTab` → `new-pane -E -X 0 -Y 0 -x "75%" -y "30%" \; move-pane -P bottom-centre \; switch-mode -kw/-ks`；`@` → `if-shell -F "#{pane_floating_flag}" { join-pane } { break-pane -W }`；`T` → `command-prompt -I "#T" { select-pane -T "%%" }`；`g` → `switch-client -T move`（`keys-3.8.txt:186,230,249,218,224`）。
- root 新增：`MouseDown1Control7` → floating join/break；`MouseDown3Empty`/`M-MouseDown3Empty` → `display-menu`；`M-MouseDrag1Pane`/`M-MouseDrag1Border` → `move-pane -M`；`C-MouseDrag1Pane`/`C-MouseDrag1Empty` → `new-pane -M`；移除 `C-MouseDown1Pane`（3.7 有）；`MouseDown3StatusLeft`/`M-MouseDown3StatusLeft` 改为 `run-shell -C "display-menu -t= -xM -yW -T '#[align=centre]#{session_name}' #{S/t:#{...},}} ..."`（`keys-3.8.txt:284-308`）。
- copy-mode：新增 `L` → `send-keys -X line-numbers-toggle`、`C-M-Up/C-M-Down` → `previous-prompt/next-prompt`；`r` 从 `refresh-from-pane` 改为 `refresh-now`；多个 `command-prompt` 加 `-P`/`-NP`（pane 内 prompt，`keys-3.8.txt:5-17,77-78,33-41`）。
- key token 集合（按第 4 列）：3.8 独有 `@ BTab C-M-Down C-M-Up C-MouseDrag1Empty C-MouseDrag1Pane M-Left M-MouseDown3Empty M-MouseDrag1Border M-MouseDrag1Pane M-Right MouseDown1Control7 MouseDown3Empty Tab`；3.7 独有 `C-MouseDown1Pane`。`key-string.c` 无源码 diff（仅 `$OpenBSD` 头），`input-keys.c` 仅 const/`window_pane_is_visible` 重命名（3.8 `input-keys.c:483,806`）。
- `list-commands`：3.7 91 → 3.8 92（+`switch-mode [-kswZ] [-F format] [-t target-pane] [command]`）；flags 变更示例：`new-pane (newp) [-AbCDefhIkKLMOPvWZ]`（浮窗/modal：`-T -B -W -O -C -K -D -A -M -L -R -P -X -Y` 等）、`split-window [-bdefhIklPvWZ]`、`break-pane [-abdPW]`、`command-prompt [-1CbeFiklNP]`、`copy-mode [-dekHMqSu]`、`choose-* [-kNrZ]`/`[-hikNrZ]`、`show-options/show-hooks [-F format]`、`set-hook [-agpERTuw] [-B ...]`、`show-hooks [-Bgpw]`、`wait-for [-ELSUlv] [-F format] [-w waiter]`、`kill-pane/kill-window/kill-session -f filter`、`display-message -j`、`display-panes [-kNZ] [-d duration] [-s source-window]`、`capture-pane -I -R`、`resize-pane -M`、`move-pane [-D -L -P -R]`、`new-window/respawn-*-E`、`server-access -g`。
- `tty-keys.c`：3.8 新增 `tty_keys_sync()`（`1551-1595`；仅在未设 `TTY_HAVESYNC` 时匹配 `\x1b[?2026;Ps$y`，Ps 1..3 → `tty_parse_client_features(c,"sync",",")`，置 `TTY_HAVESYNC`）；无 session 时丢弃键（`761-770`）；颜色回报变化时 `server_client_update_theme_colours(c)`（`830-845`）；`tty_default_features(c, ...)` 改带 client 且新增 ghostty/Rio 识别（`1726-1731`）；3.8 `tty.c:418-419` 发 `\x1b[?2026$p`。3.8 `input.c` 对 pane 的 2026 用 `screen_write_end_sync`/`start_sync`（`1981-1984,2087-2090`）；3.7 用 `stop_sync`+`PANE_REDRAW`。
- `cmd-send-keys.c`：`send-keys -K` 改为 `server_client_handle_key_after()` 保序（`cmd-send-keys.c:73-92,236-244`）。
- `tty-features.c`：`tty_parse_features()` 支持 `@` 后缀移除 feature（`426-470`），`c->term_nofeatures`；新 `tty_parse_client_features()`（`419-422`）；`tty_feature_present()` 检查实际能力（`490-530`）；`tty_apply_features()` 使用 `applied_features` 且 `term->flags |= (tf->flags & ~TERM_NOREPLACE)`（`534-569`）；`appesc` 仅 mintty 默认（`582-592`）；`utf8`（`383-388`，`562-563` `CLIENT_UTF8`）。

### 6. show-options 输出格式（MEASURED+SOURCE）
3.8 `cmd-show-options.c:29-40` 默认模板：
```
"#{?option_value_only,#{option_value},"
"#{option_name}#{?option_has_array_key,[#{option_array_key}],}"
"#{?option_is_parent,*,}"
"#{?option_has_value, "
"#{?option_is_string,#{q/a:option_value},#{option_value}},}}"
```
`#{q/a:}` → `FORMAT_QUOTE_ARGUMENTS` → `args_escape()`（`arguments.c:606-640`）：空串 → `''`；命中 ` #';${}%` → 双引号并 `VIS_CSTYLE|VIS_DQ` 转义；含空格/双引号 → 单引号；单字符特殊 → `\c`。3.8 `-F format`（`cmd-show-options.c:51-66`）使 `option_value` 可 raw 输出；提供变量 `option_name, option_value, option_value_only, option_is_parent, option_is_array, option_is_string, option_is_hook, option_is_user, option_has_value, option_array_key, option_has_array_key`（`215-245`）。3.7 无 `-F`（3.7 `cmd-show-options.c` 旧模板 `%s* %s`，字符串经 `args_escape`）。

## Implications for bettermux
1. **Cursor capability gate 用两套探针，别混用 scope**：
   - 选项探针：`show-options -g | grep -i cursor` 只能分辨 `3.4: 0 行` → `3.7: 3 行（prompt-cursor-colour none）` → `3.8: 4 行（多 prompt-command-cursor-colour；prompt-cursor-colour ''）`。`cursor-colour`/`cursor-style` 在 `show-options -gw`（3.7 `none`/3.8 `''`）；`theme`/`clear-on-attach`/`dark-theme-*` 在 `show-options -s`，不在 `-g`。
   - 协议探针：3.7/3.8 的 DECRQSS `\x1bP$q q\x1b\\` 与 DECRQM `\x1b[?12$p` 回复一致（`\x1bP1$r q0 q\x1b\\`, `\x1b[?12;2$y` 默认 steady/default style），无需为 3.8 改回复解析；3.4 无回复 → 超时 fallback。3.8 的 `prompt-cursor-*` 新选项只影响 prompt 光标样式/颜色写入，不影响 pane 内查询回复格式。
2. **解析 3.8 `show-options` 必须做 args 反转义**（不能按首空格 split）：值可能是 `''`（空串）、单引号、双引号转义，或含 `#{...}` format 的默认值（`message-style`、`fill-character`、`pane-active-border-style`、`dark-theme-*` 等）。在 3.8 优先用 `show-options -F '#{option_name} #{option_value}'` 取 raw 值（3.7 无 `-F`，走 legacy `args_escape` 逆解析）。字符串类型判定需保留：`cursor-colour` 在 3.7 为 COLOUR（`none`/数字），3.8 为 STRING（`''`/颜色名/theme 名/RGB/format）。
3. **选项写入/读取的版本 gate**：
   - `prompt-command-cursor-colour`、`theme`、`dark-theme-*`/`light-theme-*`、`display-panes-border-style`/`display-panes-format`、`pane-scrollbars-timeout`、`switch-mode-match-style`、`copy-mode-current-line-style`、`tree-mode-border-style`、`tree-mode-selection-style`、`clear-on-attach` 仅 3.8 存在；写 3.7/3.4 配置会 `unknown option`。
   - `display-panes-active-colour|colour|time` 在 3.7 是 session option，在 3.8 是 window option：读取分别用 `-g` vs `-gw`；写入时用 `set -g` vs `set -gw`（或直接写 `set -g window`? 按 scope）。
   - `prompt-cursor-colour`/`cursor-colour`：3.7 默认 `none`/`-1`，3.8 默认 `''`；解析层把 `''` 归一为“无颜色/default”（等价 `none`/`-1`）；3.8 另可接受 10 个 `theme*` 名与 format，3.7 只能数字色（把 theme 名写进 3.7 会判 invalid colour）。
   - `mouse` 3.8 默认 on（host `mouse on`）；若 bettermux 依赖鼠标关闭/透传，显式 `set -g mouse off`。`mouse` 构建宏 `TMUX_MOUSE` 可被 packager 关，故只能实测 `show-options -g mouse`，不能仅凭版本号假设。
4. **Ss/Se 与终端能力**：
   - 3.8 保留外层 terminfo 的 Ss/Se（kitty/alacritty `Se=\E[0 q`、foot `Se=\E[ q`、xterm/tmux `Se=\E[2 q`）；bettermux 若模拟/记录 tmux 输出，恢复光标应以 `infocmp`/实际能力为准，不要硬编码 `CSI 2 q`（3.7 会强制 feature 值，3.8 不会）。`terminal-features` 里 `cstyle` 在 3.8 只补缺省，不覆盖已有 terminfo；显式覆盖要用 `terminal-overrides`。
   - 3.8 `appesc`：`\033[?7727h/l` 改为 `Enesc`/`Dsesc` 能力，默认仅 mintty 启用；不要假设 3.8 非 mintty 终端会收到 7727。`terminal-features` 3.8 支持 `feature@` 移除；3.8 新增 `utf8` feature、`Dsesc`/`Enesc`/`ind` 能力、`Ms` 校验。
   - `tty_feature_present()` 说明 3.8 的 `#{client_termfeatures}`/feature 判断会检查实际 terminfo 能力；如果 bettermux 解析该 format 变量，需要按 3.8 语义（存在 capability 才算，即使位未置）。
5. **颜色/样式解析扩展**（rosebuttonxxt 需对照，本 lane 只记录）：
   - 新增 10 个 `theme*` 颜色名（`COLOUR_FLAG_THEME=0x04000000` 位 + 0..9 槽位），`colour_fromstring` 识别；样式字符串的**颜色值是 formats**（3.8 会先展开 `#{}`，可能产出 `theme*`/颜色名/RGB），解析器不能把 `#{...}` 当非法色直接丢弃；默认样式大量使用 theme 名 + 条件 format。
   - 样式属性新增 `dim=N%`、`link=URI`、`nolink`；`switch-mode-match-style` 默认 `"bg=cyan fg=black"`（空格分隔属性），确认样式解析支持空格分隔。
   - 3.8 `theme` 颜色在无 attached client/未知主题时映射到 default 色 8（`tty_map_theme_colour`）；真实渲染色需 `theme_colours[]`（由 `theme detect|terminal|light|dark` + client 决定）。
6. **Key/命令解析**：
   - 3.8 `list-keys` 需接受新 token（`BTab`,`Tab`,`@`,`C-M-Up/Down`,`M-Left/Right`,`MouseDown1Control7`,`M-MouseDrag1Pane`,`C-MouseDrag1Pane`,`M-MouseDown3Empty` 等）并处理 3.7 独有 `C-MouseDown1Pane` 的消失；新 `move` key table（19 条）与 `prefix g`；`prefix Tab/BTab` 绑定含 `\;` 与 `switch-mode -kw/-ks`。
   - 3.8 命令参数新增大量 flags/新命令 `switch-mode`；`list-commands` 3.7 91 / 3.8 92；若 bettermux 生成 config/调用命令（floating pane、modal、`command-prompt -P`、`set-hook -B/-E/-T`、`show-options -F`、`wait-for -E/-F/-w`），必须按版本 gate，尤其 3.7 不识别 `-P`/`switch-mode`/`-F`。
   - `cmd-send-keys.c` 3.8 保序 `-K` 不影响语法，但行为有差异。
7. **输入流/终端探测**：3.8 会主动向外层终端发 `\x1b[?2026$p`（sync 查询）并对回复 `\x1b[?2026;Ps$y` 消费（不传给 pane）；3.7/3.8 都发 `\x1b[?2031h\x1b[?996n` 并处理 `\x1b[?997;1n/2n`。若 bettermux 充当/模拟外层终端（测试 harness 或代理），须应答或安全忽略；不要把 `2026;Ps$y`/`997;1n` 当普通按键/应用输入。3.8 `tty-keys` 也会识别 ghostty/Rio extended DA 默认特征。
8. **pane theme 报告**：3.8 优先 attached client 报告（2031/996），其次 pane bg；3.7 先 pane bg。若 bettermux 根据 pane theme 选择配色/主题，3.8 行为可能不同；`theme` 服务端选项（默认 detect）只在 3.8 存在。`window_pane_send_theme_update` 的 997 回复格式两版相同。
9. **其他 3.8 解析面（gate 备查）**：`clear-on-attach on` 改变 attach 行为（3.8 默认不进 alt screen，滚动旧内容进 history）；layout 字符串 JSON subset（控制模式客户端需 `new-layouts` flag 才有新格式）；`refresh-from-pane` 命令被 `refresh-on/off/toggle/now` 取代（copy-mode `r` → `refresh-now`）；`display-panes` 变 mode；`show-options` 值含 `#{e|-:...}`、`#{q/h:...}`、`loop_last_flag` 等新 format 语法。

## Open questions
- 3.4 的 `DECRQM ?12` 回复未在本 lane 重测（3.4 仅历史 probe 无 cursor 选项、DECRQSS 无回复）；若需确认 3.4 对 `?12$p` 是否也无回复，应单独跑 lane 01/24 的 probe。bettermux 对 <3.7 建议统一超时 fallback。
- 3.8 `set -g cursor-colour none` / `set -g prompt-cursor-colour none` 是否报错未实测（选项已为 STRING+IS_COLOUR；默认是 `''`）；写入兼容值前建议实测或直接 `set -u`/省略。
- 3.8 `theme detect` 的真实终端探测（DSR 996/997、OSC 11、mode 2031、`client_colours`）未在无 TTY 隔离 probe 中覆盖，只在源码和 `show-options -s` 默认值层面确认；需要 pty 集成测试验证 `client_theme` 与 `theme_colours` 实际展开。
- rosebutton/rosebuttonxxt 解析器（lane 02/05/27）是否已覆盖 `''` 空串、`args_escape` 引号、10 个 `theme*` 颜色名、`dim=`/`link=`、3.8 新 key token / `move` 表：本 lane 未修改、未验证任何仓库代码，需在整合时对照。
- 3.8 `show-options -s` 输出的 `dark-theme-*` 默认值含未展开 format；若 bettermux 需计算主题实际色，需实现 format 展开或调用 `show-options -F`/`display-message -p`（3.7 无 `-F`）。
