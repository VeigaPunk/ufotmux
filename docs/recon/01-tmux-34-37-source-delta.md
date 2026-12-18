# 01 — tmux 3.4 vs 3.7 source capability delta

来源树：`/fast/scratch/ufotmux/tmux/tmux-3.4`、`tmux-3.7`（均为官方发行 tarball，`tar -xOf` 与磁盘文件 sha256 一致，见证据）。行号均相对各自树根。

## Verdict
- **光标查询协议（核心差异）**：3.7 实现 DECRQSS `DCS $ q SP q` 与 DECRQM `CSI Ps $ p` / `CSI ? Ps $ p`；3.4 完全无此路径，收到查询零字节回复（`MEASURED`）。
  - DECRQSS：`SOURCE tmux-3.7/input.c:2529-2593`（`input_handle_decrqss`），DCS `$` 分发 `input.c:2637-2645`；答复 `ESC P 1 $ r SP q <Ps> SP q ESC \`，未识别回 `ESC P 0 $ r ESC \`。`Ps` 优先取运行时 `screen->cstyle` + `MODE_CURSOR_BLINKING`（block 1/2、underline 3/4、bar 5/6），否则回退 `cursor-style` 选项（clamp 0..6）`input.c:2545-2587`。
  - DECRQM：枚举/表 `input.c:284-285,340-341`；分发 `input.c:1613-1699`，支持 ANSI 4 (IRM)、private 1,3,6,7,12,25,47,1047,1049,1000,1002,1003,1004,1005,1006,2004,2026,2031，未知/默认回 `n=0`，回复 `CSI [ ? ] Ps ; n $ y`。`?12` 光标闪烁 `input.c:1641-1656`：若运行时设置过 DECSCUSR 则读 `MODE_CURSOR_BLINKING`，否则由 `cursor-style` 选项推导（1/3/5 闪，0/2/4/6 稳）`MEASURED`。
  - 3.4 侧：`tmux-3.4/input.c:230-268` 枚举无 `INPUT_CSI_QUERY*`，表 `272-322` 无 `p,$`/`p,?$`，`input_dcs_dispatch` (`input.c:2292+`) 无 DECRQSS 分支；9 项查询全部 `REPLY_HEX=`（空）`MEASURED`。
- **prompt-cursor-* 选项（仅 3.7）**：新增 session 选项 `prompt-cursor-colour`（默认 -1/`none`）、`prompt-cursor-style`、`prompt-command-cursor-style`（默认 `default`）`SOURCE tmux-3.7/options-table.c:982-1004`，别名 `prompt-cursor-color` `options-table.c:272`，文档 `tmux.1:4952-4964`。3.7 在 `status.c:880-886` 把光标样式/颜色写入 prompt screen 的默认光标；3.4 无这些选项，靠反色单元格模拟光标（`tmux-3.4/status.c:723,744-802`）。
- **cursor-style "重命名" 澄清**：源码里**没有**选项名或 scope 变更。3.4 与 3.7 的 `cursor-style` 都是 `OPTIONS_TABLE_WINDOW|OPTIONS_TABLE_PANE`、默认 0、同一 choices 列表（`tmux-3.4/options-table.c:261-266` vs `tmux-3.7/options-table.c:336-341,62-65`）。3.7 的改动是把默认光标初始化抽成 `screen_set_default_cursor(screen, options)`（`screen.c:191-201`），被窗格（`window.c:1883-1886`）、popup（`popup.c:836`）与 copy-mode 屏幕（`window-copy.c:457`）调用；popup/copy-mode 用 `global_w_options`，DECRQM/DECRQSS 在无 pane 时也回退 `global_w_options`（`input.c:1645-1651,2571-2575`）。这与 `CHANGES:140`（issue 4942）一致（`SOURCE`；"rename"前提被源码否定）。
- **浮动窗格（floating panes，仅 3.7）**：新增命令 `new-pane`（别名 `newp`，默认前缀绑定 `*`），`cmd-split-window.c:37-54,86-97`，`key-bindings.c:365`，`tmux.1:302,3332-3425`，`CHANGES:3-15`。布局用 `LAYOUT_CELL_FLOATING` / `layout_floating_pane` / `layout_get_floating_cell`（`layout.c:1173-1200,1370-1425`，`tmux.h:1483,2361`）；鼠标可拖移/缩放（`server-client.c:661-665,698`，`cmd-resize-pane.c:162-177`），可被裁剪/叠放（`screen-redraw.c:450-451,885-886`），swap-pane 明确拒绝浮动（`cmd-swap-pane.c:82-84,117`），`list-panes`/格式变量 `pane_floating_flag,pane_x,pane_y,pane_z`（`format.c:1034,3443-3444`，`tmux.1:6577`，`cmd-list-panes.c:114-132`）。限制：目前仅鼠标移动/缩放，不能 swap/resize-pane/切回 tiled/自定义布局保存（`CHANGES:9-14`）。
- **copy-mode 行号（仅 3.7）**：新增 `copy-mode-line-numbers`（off/default/absolute/relative/hybrid，默认 off）、`copy-mode-line-number-style`（默认 `fg=white,dim`）、`copy-mode-current-line-number-style`（默认 `fg=yellow`）`options-table.c:111-113,1208-1233`，`tmux.1:5302-5329`。实现在 `window-copy.c:218,454,4774-4813,4865-4875,4918-4961`；鼠标进入 copy-mode 时关闭行号（`cmd-copy-mode.c:90-98`）。新增 copy-mode 命令：`cursor-centre-vertical/horizontal`、`recentre-top-bottom`、`scroll-exit-on/off/toggle`、`scroll-to-mouse`、`selection-mode`（`window-copy.c:3043,3049,3259,3307-3317,3328,3406`）。
- **按键/扩展键大幅重写（3.5 起）**：3.7 请求扩展键模式 2（`Eneks=\E[>4;2m` vs 3.4 `>4;1m`，`tty-features.c:240`），新增 `extended-keys-format`（`csi-u|xterm`，默认索引 1=xterm）`options-table.c:399-407`，`tmux.1:4440-4448`；编码函数 `input-keys.c:426-472`（`input_key_extended`）、`482-545`（`input_key_vt10x`）、分发 `691-708`；新增 `MODE_KEYS_EXTENDED_2`（`tmux.h:682-693`）。键名语法新增 C0 方括号名 `[NUL]`…`[US]`（`key-string.c:63-100`）、短 `^x` Ctrl（`key-string.c:282-286`）、`ReportDarkTheme`/`ReportLightTheme`（`key-string.c:386-391`，`tty-keys.c:219-220`）；`UserN` 上界改为 `<= KEYC_NUSER`（`key-string.c:205`，`tmux.h:158,207`），移除了输出中的 `E` 扩展标志。
- **其余与 bettermux 相关的增量**：OSC 9;4 进度条（`input.c:2995-3040`，`screen.c:330-340`，格式变量 `pane_pb_state/pane_pb_progress` `format.c:3485-3491`，能力 `Spb` `tty-term.c:283`、`tty-features.c:361-367`，`tmux.1:6594-6595,8070`）；DECSET 2026 同步输出（`input.c:1685-1687,1961,2068`，`tmux.1:8079`）；mode 2031 主题（`input.c:1603-1609,3577-3597`，`tty.c:371-373`，hooks `client-light-theme/client-dark-theme` `options-table.c:1691-1692`，`tmux.1:5898-5901`）；新增 32 个选项（见证据）；`escape-time` 默认 500→10ms（`options-table.c` 3.4:288 vs 3.7:370）；默认 `status-format` 变为 3 行（第 2 行窗格列表）`options-table.c:181-234,855-865`；`message-format` 与 `message-style` 加 `fill`（`options-table.c:736-767`）。
- **3.8 宿主机差异（`SOURCE` tarball）**：`tmux -V`=3.8（`MEASURED`）；3.8 保留同一 DECRQSS/DECRQM 逻辑（3.8 `input.c:2552-2613,1666`），并再增 `prompt-command-cursor-colour` 与别名 `prompt-command-cursor-color`，且 `prompt-cursor-colour` 改为 STRING/IS_COLOUR 默认 `""`（3.8 `options-table.c:286-287,1157-1187`）。

## Evidence

### 版本与来源校验（MEASURED）
```
/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux -V -> tmux 3.4
/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux -V -> tmux 3.7
/usr/bin/tmux -V -> tmux 3.8
tar -xOf tmux-3.7.tar.gz tmux-3.7/{input.c,options-table.c,key-string.c,input-keys.c,tty-keys.c,screen.c,cmd-split-window.c} 与磁盘 sha256 全部 SAME；3.4 input.c/options-table.c 亦 SAME
```

### 光标查询实测（MEASURED；TMUX_TMPDIR=本 lane scratch，`-L ufo01 -f /dev/null`，结束即 kill-server）
对 pane 内 tty 发送查询并读 stdin（脚本在 `recon-tmp/01-.../probe_queries.py`）：
```
3.4: 九项全部空（DECRQSS_cursor, DECRQM ?12/?25/?2004/?2026/?2031/?1004/?1006, ANSI 4）
3.7:
  DECRQSS_cursor=1b5031247220713020711b5c   # ESC P 1 $ r SP q 0 SP q ESC \
  DECRQM_priv_12=1b5b3f31323b322479          # CSI ? 12 ; 2 $ y
  DECRQM_priv_25=1b5b3f32353b312479          # CSI ? 25 ; 1 $ y
  DECRQM_priv_2004=1b5b3f323030343b322479    # CSI ? 2004 ; 2 $ y
  DECRQM_priv_2026=1b5b3f323032363b322479    # CSI ? 2026 ; 2 $ y
  DECRQM_priv_2031=1b5b3f323033313b322479    # CSI ? 2031 ; 2 $ y
  DECRQM_priv_1004=1b5b3f313030343b322479    # CSI ? 1004 ; 2 $ y
  DECRQM_priv_1006=1b5b3f313030363b322479    # CSI ? 1006 ; 2 $ y
  DECRQM_ansi_4=1b5b343b322479               # CSI 4 ; 2 $ y (IRM replace)
```
3.7 光标样式联动（`probe_cursor.py`）：
```
default:     initial_dcrqss Ps=0 (?12=2)；DECSCUSR 3 -> Ps=3, ?12=1；DECSCUSR 0 -> Ps=0, ?12=2
config set -gw cursor-style underline:
             initial_dcrqss Ps=4 (?12=2)；DECSCUSR 3 -> Ps=3, ?12=1；DECSCUSR 0 -> Ps=4, ?12=2
3.4 同一组查询全程无回复
```
3.4 侧无实现证据：`tmux-3.4/input.c:231-268` 无 QUERY 枚举、`272-322` 无 `$` 查询表项；`tmux-3.7/input.c:284-285,340-341,2529-2593,2637-2645`。

### 选项增量（3.7 新增 32 个，无删除）
`allow-set-title`(1105), `codepoint-widths`(312), `copy-mode-current-line-number-style`(1208), `copy-mode-line-number-style`(1217), `copy-mode-line-numbers`(1226), `copy-mode-position-format`(1178), `copy-mode-position-style`(1191), `copy-mode-selection-style`(1199), `default-client-command`(344), `extended-keys-format`(399), `focus-follows-mouse`(670), `get-clipboard`(414), `initial-repeat-time`(689), `input-buffer-size`(434), `message-format`(736), `pane-scrollbars`(1391), `pane-scrollbars-position`(1408), `pane-scrollbars-style`(1399), `pane-status-current-style`(963), `pane-status-style`(972), `prefix-timeout`(488), `prompt-command-cursor-style`(997), `prompt-cursor-colour`(982), `prompt-cursor-style`(989), `session-status-current-style`(1006), `session-status-style`(1015), `tiled-layout-max-columns`(1481), `tree-mode-preview-format`(1491), `tree-mode-preview-style`(1500), `variation-selector-always-wide`(550), `window-pane-current-status-format`(1522), `window-pane-status-format`(1529)（均在 `tmux-3.7/options-table.c`）。
别名表 3.7 增 `prompt-cursor-color`（`options-table.c:267-276`）；`update-environment` 增 `MSYSTEM WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_DESKTOP XDG_SESSION_TYPE`（`options-table.c:1025-1035` vs 3.4:800-808）。
新增 format 变量（`format.c` 表 diff）：`bracket_paste_flag buffer_full client_theme cursor_blinking cursor_colour cursor_shape cursor_very_visible loop_last_flag pane_flags pane_floating_flag pane_key_mode pane_pb_progress pane_pb_state pane_pipe_pid pane_x pane_y pane_z pane_zoomed_flag session_active session_activity_flag session_alert session_bell_flag session_silence_flag sixel_support synchronized_output_flag`。

### 命令与参数增量（`cmd-*.c` + 父级 `probe/cmds-{3.4,3.7}.txt`）
- `new-pane`（`newp`）：`cmd-split-window.c:37-54,86-97,117-118,195-220`；支持 `-x/-y/-X/-Y` 浮动几何（`layout.c:1372-1425`）、`-m message`、`-k` remain-on-exit key、`-s/-S/-R` 样式、`-I/-E` 空 pane。
- `list-commands [-F format] [command]`：独立文件 `cmd-list-commands.c:31-39`，`tmux.1:1255-1263`。
- `copy-mode`：`-d -S` 与 `CMD_READONLY`（`cmd-copy-mode.c:33-39,90-110`）；新增 8 个 `-X` 命令见上；`copy-mode-position-*`/`selection-mode`。
- `command-prompt`：`-C`(不冻结 pane)、`-e`(空则关闭)、`-l`(不拆分多 prompt) `cmd-command-prompt.c:45-46,120,166,168`。
- `capture-pane`：`-F`(显示 flags)、`-H`(hyperlink)、`-L`(行号)、`-M`(copy-mode 屏幕) `cmd-capture-pane.c:45-46,178,241-243,319-325`。
- `display-menu`：`-M`(总启用鼠标)，key/command 可省略 `cmd-display-menu.c:37-44,369`。
- `display-message -C`：`cmd-display-message.c:42-43,72,155`。
- `display-popup`（实现于 `cmd-display-menu.c:53-59`，3.4/3.7 同文件）：`-k`(命令退出后任意键关闭)、`-N`(嵌套时不修改已有 popup) `cmd-display-menu.c:490,501`。
- `kill-session -g`(杀 session group)：`cmd-kill-session.c:36-37,67`。
- `paste-buffer -S`(禁用 vis(3) 清洗)：`cmd-paste-buffer.c:36-37,108,118`。
- `refresh-client -r pane:report`(control client 提供 OSC 10/11 回复)：`cmd-refresh-client.c:37-39,167,265-266`。
- `run-shell -E`(转 stderr) 及 shell 参数 `#{1}..` 展开：`cmd-run-shell.c:47-48,70-170`。
- `split-window` 扩 flag：`cmd-split-window.c:55-66`；`list-*` 加 `-O order` 与 `-r`（共享 `sort.c` 新文件），`list-keys -F format`：`cmd-list-keys.c:41-46`，`tmux.1:3963-3979`；`switch-client -O order`；`bind-key ... [argument ...]`。
- `list-keys` 输出不再用 `;;` 分组（`CHANGES:260`），`cmd.c:680-712` 的 `cmd_list_print` 增 `CMD_LIST_PRINT_NO_GROUPS`；解析/序列化配置时不可假设旧 `;;` 格式。

### 按键/默认绑定增量（`key-bindings.c`、`key-string.c`、`tty-keys.c`、`input-keys.c`）
- 默认绑定新增/变化：`*`→`new-pane`(365)；`M-6/M-7` 镜像布局(422-423)；`C-MouseDown1Pane` swap-pane(447)；`MouseDown1Border` select-pane -M(465)；`MouseDown1Control8/9` resize-pane -Z / kill 菜单(475-476)；滚条鼠标绑定(497-499)；`copy-mode C-l` recentre-top-bottom、`M-l` cursor-centre-horizontal(510-511)；`C-[` 在 copy-mode/vi 绑定 cancel/clear-selection(519,593)；`WheelUpPane` 增 `alternate_on` 条件(453)；窗口菜单 `n`→`r` rename。
- 键名/语法：C0 `[NUL]`..`[US]`、`Tab/Enter/Escape` 仍为原名（`key-string.c:63-100`）；短 `^x` Ctrl（282-286）；`User0..User1000`（`<= KEYC_NUSER`，205，`tmux.h:158`）；`KEYC_IS_USER`（421）；`ReportDarkTheme/ReportLightTheme`（386-391）；3.7 输出不再附 `E` 扩展标志（key-string.c diff 末尾）。`tty-keys.c:1065+` 解析扩展键；粘贴结束符部分匹配延长 escape 延迟（`tty-keys.c:609-616,974`）；粘贴序列带 `KEYC_IMPLIED_META`（`tty-keys.c:211-215` 附近）。
- `input-reply` 机制变化：3.4 `input_reply(ictx, fmt, ...)` 立即写回（`tmux-3.4/input.c:1084-1100`）；3.7 改为 `input_reply(ictx, add, fmt, ...)` 并支持请求队列（`tmux-3.7/input.c:1153-1176,3384-3552`），用于转发 pane 发起的颜色/剪贴板/DECRQSS 查询。

### 文档与 CHANGES 锚点
`tmux-3.7/tmux.1`：`prompt\-cursor\-*` 4952-4964；`copy\-mode\-line\-numbers` 5302-5329；`cursor\-style` 5733-5742；`new\-pane` 3332-3425；`extended\-keys\-format` 4440-4448；`focus\-follows\-mouse` 4465；`get\-clipboard` 4471；`allow\-set\-title` 5710；`tree\-mode\-preview\-*` 5587-5590；`message\-format` 4875；`prefix\-timeout` 4945；新格式 6577/6594-6595/6625/6656；主题 hooks 5898-5901；`progressbar` 4611；`Spb` 8070；`Sync` 8079。3.7 man 页连字符全面改 `\-`（`CHANGES:155` 附近），任何解析 tmux.1 文本的工具需反转义。
`tmux-3.7/CHANGES`：floating 3-15；copy-mode line numbers 61-68；progress bar 79,117；cursor-style issue 4942 140；DECRQM 191；prompt-command-cursor-style 271；DECRQSS/DECRQM 410-411；mode 2031 470；prompt-cursor-colour/style 527；extended keys revamp 577。

## Implications for bettermux
- **能力探测/门控**：不要向 3.4 发 DECRQSS/DECRQM 并等待回复（会静默无响应）；先按版本（`tmux -V` 或 `show-options` 含 `prompt-cursor-colour`/`copy-mode-line-numbers`）判定。3.7+ 可用 `?12`/`DECRQSS` 探针并解析 `ESC[?12;n$y`（n=1 闪/2 稳）与 `ESC P 1 $ r SP q <Ps> SP q ESC \`（Ps=0..6 对应 cursor-style choices 索引：0 default,1 blinking-block,2 block,3 blinking-underline,4 underline,5 blinking-bar,6 bar；注意 DECSCUSR 0 会回退到选项值）。
- **cursor 配置生成**：3.4 不要发 `prompt-cursor-*`/`prompt-cursor-color`（未知选项报错）；3.7 应通过 `prompt-cursor-style`/`prompt-cursor-colour`/`prompt-command-cursor-style` 控制 prompt 光标，而非旧反色模拟。`cursor-style` 名称与 scope 在 3.4/3.7 一致（window|pane），可按共同语法生成；3.8 额外有 `prompt-command-cursor-colour` 且 colour 类型改 string（`none`/`""` 兼容处理）。
- **配置/键位解析**：扩展键方面 3.7 请求 mode 2 并按 `extended-keys-format` 输出（默认 xterm `CSI 27;mod;key~`，可配 csi-u `CSI key;mod u`）；键名语法需接受 `^x`、`[NUL]`..、`Report*Theme`、`User0..1000`，且不再有 `E` 后缀；`list-keys` 输出无 `;;` 分组、默认顺序/格式在 3.7 可被 `-O/-F/-r` 改变，rosebutton 的 tmux 字典解析不应依赖行序或 `;;`。
- **floating pane**：3.7 配置/键位中 `new-pane`、`pane_floating_flag`、`pane_x/y/z`、`status-format` 3 行默认（第 2 行 pane 状态）；3.4 无法识别 `new-pane` 或这些格式变量，需按能力降级到 `split-window` 与 2 行 status-format。鼠标调整/交换限制（不可 `swap-pane`、不可 `resize-pane`）影响键位映射。
- **copy-mode 行号**：仅在 3.7 有 `copy-mode-line-numbers`/两个 style 选项，且只对键盘进入 copy-mode 生效（鼠标进入强制关闭）；默认 off，需显式设置 `absolute|relative|hybrid|default`；`default` 与 position indicator/goto-line 编号一致，而 absolute/relative/hybrid 下 position indicator/goto-line 用绝对行号。`capture-pane -L/-F/-H/-M`、`copy-mode -d/-S` 也需 3.7 门控。
- **主题/终端协议**：3.7 支持 DECSET 2026 同步输出、mode 2031 主题订阅（`\033[?2031h\033[?996n`，收 `\033[?997;1n` 暗 / `2n` 亮）、OSC 9;4 进度条（格式化 `pane_pb_state/pane_pb_progress`，terminfo `Spb`）；3.4 均无。betermux 主题生成应考虑 `message-format`/`message-style fill` 与 3.7 三行默认状态栏，显式写 status-format 更稳妥。
- **屏幕查询转发**：3.7 `input_reply` 队列化，pane 内应用查询可被转发（颜色/剪贴板/DECRQSS）；3.4 仅直接回写。若 bettermux 通过控制模式/嵌套终端代理响应，需区分此路径。

## Open questions
- 3.7 的 `extended-keys-format` 默认值：`options-table.c:403` 为 `default_num=1` 对应 `xterm`（choices `csi-u,xterm`），是否在 `tmux.1:4440` 有明确默认说明未逐行核对（`SOURCE` 足够，未做运行实测）。
- `cursor-style` issue 4942 的精确崩溃场景（"no pane"）未在 3.4/3.7 间做运行时复现，只确认了初始化路径重构与 `global_w_options` 回退。
- 3.8 宿主机 `status.c`/prompt 绘制对 `prompt-command-cursor-colour` 的实际使用未逐行追踪（3.8 tar 中 `status.c` 未命中 `prompt-cursor` 关键字，可能移入其他文件）。
- 未穷举 `cmd-parse.y`/格式表达式（新增 `!`/`!!`、多参数 `&&`/`||`、`#?` else-if）对 config 语法解析的兼容影响；lane 02/键位解析可能需要补充。
