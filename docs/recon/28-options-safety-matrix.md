# 28 — tmux 选项安全矩阵：3.4 vs 3.7 vs 3.8

## Verdict
- **MEASURED** `show-options -g`（session 作用域）3.4 → 3.7 新增 6 个选项：`focus-follows-mouse`、`initial-repeat-time`、`message-format`、`prompt-command-cursor-style`、`prompt-cursor-colour`、`prompt-cursor-style`；没有删除任何名字。另有同名的默认值/数组变化：`message-style`/`message-command-style` 默认多出 `fill=`，`status-format` 数组默认从 2 项变 3 项，`update-environment` 默认从 8 个变量变 13 个，`escape-time` 默认 500ms → 10ms。
- **MEASURED** 在 tmux 3.4 上对运行中 server 执行 `set -g <3.7-only-option> <value>` 一律 `rc=1`，stderr 为 `invalid option: <name>`（`focus-follows-mouse on`、`initial-repeat-time 100`、`prompt-cursor-style block`、`prompt-command-cursor-style block`、`prompt-cursor-colour red`、`message-format ...` 全部如此）。在 3.7 上同一批命令 `rc=0`，无输出。
- **MEASURED** `set -gq <未知选项> <值>` 在 3.4（以及 3.7/3.8）上静默返回 `rc=0`（当作 no-op），可作兜底；但 **不校验已知选项的值**：`set -gq cursor-style bogus` 在 3.4/3.7 仍 `rc=1` `unknown value: bogus`，3.7 的 `set -gq focus-follows-mouse bogus` `rc=1` `bad value: bogus`。`set -gu <未知选项>` 无 `-q` 时在 3.4 仍 `rc=1`，`set -gqu` 则 `rc=0`。
- **MEASURED** `cursor-style` / `cursor-colour` 在 3.4/3.7/3.8 都是 **window 作用域** 选项，但 `set -g cursor-style block` / `set -g cursor-colour red` 在 3.4 直接成功（`rc=0`），因为 tmux 的 `set -g` 和 `show-options -gv <name>` 都按名字跨作用域解析。合法取值：`cursor-style` ∈ `default, blinking-block, block, blinking-underline, underline, blinking-bar, bar`；非法值 `steady-block` → `rc=1` `unknown value: steady-block`。`cursor-colour` 接受 `red, brightred, colour196, #ff0000, default, terminal`；拒绝 `none`/`block` → `rc=1` `bad colour: ...`。
- **MEASURED** 配置加载容错：3.4/3.7 启动时 `tmux -L ... -f <含非法选项的配置> new-session -d` 返回 `rc=0`、stderr 为空，且错误行之后的有效行（`set -g history-limit 4321`）照常生效；运行时 `source-file <cfg>` 返回 `rc=1` 并在 stderr 逐行打印 `invalid option: ...`，但 **仍继续执行后续行**（`history-limit=4321` 生效）；`source-file -q` 不抑制选项错误；含 `set -gq` 的配置在 `source-file` 下 `rc=0`。
- **MEASURED** 3.7 → 3.8 变化：session 作用域新增 `prompt-command-cursor-colour`（string/IS_COLOUR，默认 `''`，拒绝 `none` 并报 `invalid colour: none`）；`display-panes-active-colour/colour/time` 从 session 作用域 **移到 window 作用域**（`show-options -g` 列表不再出现，但 `set -g display-panes-colour red` 在 3.8 仍 `rc=0`，按名字解析把值落到全局 window 选项）；3.8 默认值显示为主题色名（`display-panes-colour themeblue`）；新增 3.8 专属 server 选项 `theme`（`detect/terminal/light/dark`）与 `dark-theme-*`/`light-theme-*`、`clear-on-attach`，以及 window 选项 `display-panes-format`、`display-panes-border-style` 等。
- **MEASURED / SOURCE** 能力门控：`show-options -gv <name>` 的 **退出码** 可跨作用域探测选项存在性（3.4/3.7/3.8 上均：存在 `rc=0`，不存在 `rc=1` + `invalid option: <name>`），注意不要用 `-gq`（总能 `rc=0`，不存在时输出为空）也别用 `-g` 全量列表推断作用域；`display-message -p '#{version}'` 返回 `3.4/3.7/3.8`，`if-shell -F '#{>=:#{version},3.7}' ...` 在配置启动期即生效；但 tmux 的 `>=` 是 `strcmp` 字典序（`format.c:4592-4625`），实测 `3.4 >= 3.10` 为 `1`，未来 3.10 会翻车。
- **建议**：bettermux 按「全版本公共集 + 3.7+ 集 + 3.8+ 集」三层输出配置，并在写入前用版本/`show-options -gv` 探测裁剪；3.4 绝不输出 3.7-only 名字（除非显式用 `set -gq` 兼容垫片），且值校验必须由 bettermux 自己做，不能依赖 tmux 配置加载报错。

## Evidence

### 1. opts-3.4.txt vs opts-3.7.txt diff（`show-options -g`）
```diff
+focus-follows-mouse off
+initial-repeat-time 0
-message-command-style bg=black,fg=yellow
+message-command-style bg=black,fg=yellow,fill=black
+message-format "#[#{?#{command_prompt},#{E:message-command-style},#{E:message-style}}]#{message}"
-message-style bg=yellow,fg=black
+message-style bg=yellow,fg=black,fill=yellow
-status-format[0] ... #{?window_end_flag,,...
+status-format[0] ... #{?loop_last_flag,,...
+status-format[1] "...P: ..."   (3.7 everywhere; 3.4 的 [1] 是 align=centre P: 行)
+status-format[2] "...S: ..."   (3.7 新增 session status 行)
+prompt-cursor-colour none
+prompt-cursor-style default
+prompt-command-cursor-style default
update-environment: 3.4 8 项 (DISPLAY KRB5CCNAME SSH_ASKPASS SSH_AUTH_SOCK
  SSH_AGENT_PID SSH_CONNECTION WINDOWID XAUTHORITY) vs 3.7 13 项
  (+MSYSTEM WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_DESKTOP XDG_SESSION_TYPE)
```
- 源码确认：`/fast/scratch/ufotmux/tmux/tmux-3.4/options-table.c:800-808` vs `tmux-3.7/options-table.c:1025-1035`（update-environment）；`tmux-3.4/options-table.c:283-291`（escape-time 500）vs `tmux-3.7/options-table.c:365-373`（10）；`tmux-3.4/options-table.c:595-601`（message-style 无 fill）vs `tmux-3.7/options-table.c:755-762`；`tmux-3.4/options-table.c:169-171`（status-format 默认 2 项）vs `tmux-3.7/options-table.c:231-236`（3 项）。
- `loop_last_flag` 在 3.4 `format.c` 中 0 次出现、3.7 中 4 次；实测 3.4 `display-message -p '#{loop_last_flag}'` 输出空，3.7 输出 `0`。因此不要把 3.7 默认 `status-format[0]` 原样搬到 3.4。
- 3.4 `options_table_status_format_default[1]` 是 `OPTIONS_TABLE_STATUS_FORMAT2`，3.7 变为 `STATUS_FORMAT2`（pane status）+ `STATUS_FORMAT3`（session status）；`status` 取值列表两版相同 `off,on,2,3,4,5`（`options-table.c:41-43`）。

### 2. 在 3.4 隔离 server 上的实测（`TMUX_TMPDIR=.../tmux34`，`-L lane28t-3.4 -f /dev/null`）
```
CMD[set -g focus-follows-mouse on]             rc=1 out=invalid option: focus-follows-mouse
CMD[set -g initial-repeat-time 100]            rc=1 out=invalid option: initial-repeat-time
CMD[set -g prompt-cursor-style block]          rc=1 out=invalid option: prompt-cursor-style
CMD[set -g prompt-command-cursor-style block]  rc=1 out=invalid option: prompt-command-cursor-style
CMD[set -g prompt-cursor-colour red]           rc=1 out=invalid option: prompt-cursor-colour
CMD[set -g prompt-command-cursor-colour red]   rc=1 out=invalid option: prompt-command-cursor-colour
CMD[set -g message-format "#{message}"]        rc=1 out=invalid option: message-format
CMD[set -g cursor-style block]                 rc=0 out=<empty>
CMD[set -gw cursor-style block]                rc=0 out=<empty>
CMD[set -g cursor-colour red]                  rc=0 out=<empty>
CMD[set -g cursor-style bogus]                 rc=1 out=unknown value: bogus
CMD[set -g display-panes-colour red]           rc=0 out=<empty>
CMD[set -gq focus-follows-mouse on]            rc=0 out=<empty>
CMD[set -gq prompt-cursor-style block]         rc=0 out=<empty>
CMD[show-options -gv focus-follows-mouse]      rc=1 out=invalid option: focus-follows-mouse
CMD[show-options -gwv cursor-style]            rc=0 out=block
```
- 3.7 上相同命令：上述 3.7-only 选项全部 `rc=0`；`set -g prompt-command-cursor-colour red` `rc=1` `invalid option: prompt-command-cursor-colour`；3.8 上该命令 `rc=0`。
- 3.4 上 `set -gq prompt-cursor-style bogus` `rc=0`（未知名字先被吞），3.7 上同命令 `rc=1` `unknown value: bogus`。

### 3. 取值校验（3.4/3.7/3.8 行为一致，除标注）
- `cursor-style`：`default/block/underline/bar/blinking-block/blinking-bar/blinking-underline` → `rc=0`；`steady-block/default`-外的字符串/颜色 → `rc=1` `unknown value: <v>`。
- `cursor-colour`：`red/brightred/colour196/#ff0000/default/terminal` → `rc=0`；`none/block/underline/...` → `rc=1` `bad colour: <v>`。
- 3.7 `prompt-cursor-colour`：`red/#ff0000/default/terminal` → `rc=0`；`none/block` → `rc=1` `bad colour: none`（显示默认值是 `prompt-cursor-colour none`，但 **`none` 不是合法输入值**，重置用 `set -gu` 或 `default`/`terminal`）。
- 3.7 数值范围：`initial-repeat-time -1` → `rc=1` `value is too small: -1`；`2000001` → `rc=1` `value is too large: 2000001`。
- 3.7 flag：`focus-follows-mouse bogus` → `rc=1` `bad value: bogus`。
- 3.8 `prompt-command-cursor-colour bogus` → `rc=1` `invalid colour: bogus`（3.8 该选项为 string+IS_COLOUR，错误措辞与 3.7 的 `bad colour` 不同）。

### 4. 作用域解析与 3.8 迁移
```
3.4 set -g cursor-style block     -> show-options -gwv cursor-style = block（-g 跨表解析到 window 作用域）
3.8 set -g display-panes-colour red -> show-options -gv = red, -gwv = red（3.8 已移到 WINDOW）
3.8 默认 show-options -gq display-panes-colour => display-panes-colour themeblue（3.4/3.7 为 blue）
```
- 3.8 源码（tarball `tmux-3.8/options-table.c:1355-1361`）`display-panes-colour` scope = `OPTIONS_TABLE_WINDOW`、default `themeblue`；3.8 `prompt-command-cursor-colour` 在 `options-table.c:1165-1171` scope=SESSION、type=STRING、flags=IS_COLOUR、default `""`；`prompt-cursor-colour` 在 `options-table.c:1157-1163` 同样改为 STRING+IS_COLOUR；`theme` 在 `565-572`（choices `detect,terminal,light,dark`，`options-table.c:111-113`），`dark-theme-red` 等在 `622-628`。
- 3.8 上 `set -s theme dark` `rc=0`，`set -s theme bogus` `rc=1` `unknown value: bogus`；但 `set -g status-style bg=theme-red` `rc=1` `invalid style: bg=theme-red`（主题色名不能用于 style，仅 IS_COLOUR 选项默认值可见如 `themeblue`）。

### 5. 配置文件 / source-file 行为
```
3.4 startup cfg-invalid:  set -g focus-follows-mouse on / set -g history-limit 4321
  new-session -d -f cfg  -> rc=0 stderr=[] history-limit=4321
3.4 startup cfg-quiet:    set -gq focus-follows-mouse on / set -g history-limit 4322
  new-session -d -f cfg  -> rc=0 stderr=[] history-limit=4322
3.4 runtime source-file cfg-invalid -> rc=1 out=[invalid option: focus-follows-mouse
  invalid option: prompt-cursor-style] history-limit=4321（继续执行后续行）
3.4 runtime source-file -q cfg-invalid -> rc=1 out=[invalid option: ...]（-q 不抑制）
3.4 runtime source-file cfg-quiet -> rc=0 out=[] history-limit=4322
3.4 set -gu focus-follows-mouse -> rc=1 invalid option; set -gqu -> rc=0
```
- `if-shell -F '#{>=:#{version},3.7}' 'set -g focus-follows-mouse on; set -g history-limit 7777' 'set -g history-limit 4444'`：3.4 得 `history-limit=4444`、`focus-follows-mouse` 不存在；3.7 得 `history-limit=7777`、`focus-follows-mouse=on`。
- 版本格式比较实测：3.4 `#{>=:#{version},3.7}`=0、`#{>=:#{version},3.10}`=1；3.7 `>=3.7`=1、`>=3.10`=1；3.8 `>=3.7`=1、`>=3.8`=1。源码 `tmux-3.4/format.c:4592-4625` 用 `strcmp` 实现 `==/!=/</>/<=/>=`。

### 6. 完整作用域集合差（实测 `show-options -{g,gw,s}` 名字去索引排序）
- `-g`：3.4 48 名 → 3.7 54 名（+6 见上）；3.7 → 3.8：+`prompt-command-cursor-colour`，-`display-panes-active-colour/colour/time`（移到 -gw，不是删除）。
- `-gw`：3.4 55 名 → 3.7 74 名；3.7 → 3.8：84 名，新增 10 个（其中 3 个是 display-panes-* 迁移）：`copy-mode-current-line-style, display-panes-active-colour, display-panes-border-style, display-panes-colour, display-panes-format, display-panes-time, pane-scrollbars-timeout, switch-mode-match-style, tree-mode-border-style, tree-mode-selection-style`。
- `-s`：3.4 18 名 → 3.7 25 名 → 3.8 47 名。

## Implications for bettermux

### 能力探测 API（建议实现）
1. **版本**：调用 `tmux -V`（输出 `tmux 3.4`/`tmux 3.7`/`tmux 3.8`）或对运行中 server `display-message -p '#{version}'`，在 bettermux 内部按 semver `(major, minor)` 比较，**不要**把 `#{>=:#{version},3.7}` 作为主门控（字典序对 3.10 错误）。
2. **选项存在性**：对已有 server 用 `tmux show-options -gv <name>` 的退出码（0 存在 / 1 不存在），它跨 session/window/server 作用域解析（3.4 上 `cursor-style`、`display-panes-colour` 均能查到）。不要用 `-gq` 退出码，也不要用 `show-options -g` 列表判断（3.8 作用域迁移会误判）。无 server 时用静态表 + 版本号。
3. **写出配置**：只输出探测/静态表确认存在的选项名（零 `invalid option`）；对可选 3.7+ 选项要么按版本裁剪，要么用 `set -gq` 兼容垫片（3.4 静默 no-op），但值必须由 bettermux 校验——`set -gq` 不吞已知选项的非法值，也掩盖拼写错误。
4. **不要用 `source-file` 退出码验收生成配置**：错误行会被跳过并继续执行，配置可能「半生效」；生成后可用 `show-options -g`/`show-options -gv` 回读校验。
5. **作用域**：统一用 `set -g <name>` 让 tmux 按名字解析（3.8 的 display-panes-* 作用域迁移不影响）；只有 server 选项必须 `set -s`。

### 建议的 capability-gated 选项集（全部名字均实测存在于对应版本）
**A. 全版本公共集（3.4/3.7/3.8 均有效）**
- Session（`set -g`，48 个，含 3.8 迁到 window 仍可 `set -g` 的 3 个 display-panes-*）：
  `activity-action, assume-paste-time, base-index, bell-action, default-command, default-shell, default-size, destroy-unattached, detach-on-destroy, display-panes-active-colour*, display-panes-colour*, display-panes-time*, display-time, history-limit, key-table, lock-after-time, lock-command, message-command-style, message-line, message-style, mouse, prefix, prefix2, renumber-windows, repeat-time, set-titles, set-titles-string, silence-action, status, status-bg, status-fg, status-format, status-interval, status-justify, status-keys, status-left, status-left-length, status-left-style, status-position, status-right, status-right-length, status-right-style, status-style, update-environment, visual-activity, visual-bell, visual-silence, word-separators`（`*` 在 3.8 为 window 作用域；3.8 默认显示 `themeblue` 等主题色名）。
- Window（`set -g` 或 `set -gw`，55 个）：
  `aggressive-resize, allow-passthrough, allow-rename, alternate-screen, automatic-rename, automatic-rename-format, clock-mode-colour, clock-mode-style, copy-mode-current-match-style, copy-mode-mark-style, copy-mode-match-style, cursor-colour, cursor-style, fill-character, main-pane-height, main-pane-width, menu-border-lines, menu-border-style, menu-selected-style, menu-style, mode-keys, mode-style, monitor-activity, monitor-bell, monitor-silence, other-pane-height, other-pane-width, pane-active-border-style, pane-base-index, pane-border-format, pane-border-indicators, pane-border-lines, pane-border-status, pane-border-style, pane-colours, popup-border-lines, popup-border-style, popup-style, remain-on-exit, remain-on-exit-format, scroll-on-clear, synchronize-panes, window-active-style, window-size, window-status-activity-style, window-status-bell-style, window-status-current-format, window-status-current-style, window-status-format, window-status-last-style, window-status-separator, window-status-style, window-style, wrap-search, xterm-keys`。
- Server（`set -s`，18 个）：
  `backspace, buffer-limit, command-alias, copy-command, default-terminal, editor, escape-time, exit-empty, exit-unattached, extended-keys, focus-events, history-file, message-limit, prompt-history-limit, set-clipboard, terminal-features, terminal-overrides, user-keys`（`escape-time` 默认 3.4=500 / 3.7+=10，显式设置安全）。
- 样式与值安全：`cursor-style` 仅用 `default|block|underline|bar|blinking-block|blinking-underline|blinking-bar`；`cursor-colour` 用颜色名/`colourN`/`#rrggbb`/`default`/`terminal`，**不要用 `none`**；`fill=` 属性 3.4 也接受并保留（`show-options` 回读含 `fill=yellow`），但 3.4 渲染是否等效未测（INFERENCE 可安全用于样式字符串）。

**B. 3.7+（3.8 也具备；3.4 必须省略或 `set -gq`）**
- Session（6）：`focus-follows-mouse`（on/off）、`initial-repeat-time`（0..2000000 ms）、`message-format`（string）、`prompt-cursor-colour`（颜色，3.7 默认显示 `none` 但 `none` 非法；重置用 `set -gu`）、`prompt-cursor-style`（cursor-style 同款枚举）、`prompt-command-cursor-style`（同款枚举）。
- Window（19）：`allow-set-title, copy-mode-current-line-number-style, copy-mode-line-number-style, copy-mode-line-numbers, copy-mode-position-format, copy-mode-position-style, copy-mode-selection-style, pane-scrollbars, pane-scrollbars-position, pane-scrollbars-style, pane-status-current-style, pane-status-style, session-status-current-style, session-status-style, tiled-layout-max-columns, tree-mode-preview-format, tree-mode-preview-style, window-pane-current-status-format, window-pane-status-format`。
- Server（7）：`codepoint-widths, default-client-command, extended-keys-format, get-clipboard, input-buffer-size, prefix-timeout, variation-selector-always-wide`。
- 语义：3.4 默认 `status-format` 仅 [0],[1] 且 [1] 是 pane-status 格式；3.7/3.8 为 [0],[1],[2]（新增 session-status）。3.4 上 `set -g status-format[2]` 虽 `rc=0`（数组扩到 3 项），但无 session-status 语义且 3.4 认不出 `loop_last_flag`；**status-format[2] 与 pane/session status 选项按 3.7+ 门控**。3.4 主题只改 `status-format[0]`（或版本专用模板）。

**C. 3.8+（3.7/3.4 必须省略）**
- Session（1）：`prompt-command-cursor-colour`（颜色字符串，默认 `''`，`none` 非法；3.7 上该名字 `invalid option`）。
- Window：新名字 `copy-mode-current-line-style, display-panes-border-style, display-panes-format, pane-scrollbars-timeout, switch-mode-match-style, tree-mode-border-style, tree-mode-selection-style`；另注意 `display-panes-active-colour/colour/time` 已在 3.8 迁入 window 作用域（名字仍在全版本集里，用 `set -g` 即可）。
- Server（21）：`theme`（`detect|terminal|light|dark`）、`dark-theme-{black,blue,cyan,dark-grey,green,light-grey,magenta,red,white,yellow}`、`light-theme-{black,blue,cyan,dark-grey,green,light-grey,magenta,red,white,yellow}`、`clear-on-attach`。不要将 `theme-*` 色名写入 `*-style`（实测 `invalid style`）。

## Open questions
- 启动配置错误在 **attach 的交互式 client** 上是否显示 `config error` 提示：本次仅测了分离式 `new-session -d`（`rc=0`、stderr 空、后续行生效）与运行时 `source-file`（`rc=1` 逐行报错仍继续）。
- 3.4 上 `status 2/3` 配合 `status-format[1]/[2]` 的实际渲染差异（是否把 `loop_last_flag` 缺失表现为窗口分隔符差异）未在 attach TTY 下抓屏验证。
- 3.8 主题色 token（如 `themeblue`）在 IS_COLOUR 选项与 style 选项中的完整允许语法未穷举；仅测了 `display-panes-colour` 默认显示与 `status-style bg=theme-red` 被拒。
- 未探测 3.8 之后版本（如 3.10）的选项增量与 `>=` 字典序门控风险；bettermux 需 semver 解析与 `show-options -gv` 探测双保险。
- 光标样式/颜色实际下发到终端的序列（DECSCUSR 等）与终端支持矩阵不在本 lane 范围（未 attach TTY 验证）。
