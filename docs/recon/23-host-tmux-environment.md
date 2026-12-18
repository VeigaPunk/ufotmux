# 23 — Host tmux 3.8 environment（~/.tmux.conf / ~/.config/tmux/tmux.conf）

## Verdict
- **版本与隔离方式 [MEASURED]**：`/usr/bin/tmux` 为 `tmux 3.8`（Arch 包 `tmux 3.8-1`，build 2026-10-08，1,447,600 bytes）；源码为 `/fast/scratch/rosebutton/src-tmux/tmux-3.8.tar.gz`。所有探针均在 `TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/23-host-tmux-environment/tmux` + 独立 `-L lane23-*` + `-f /dev/null`（或显式配置文件）下运行；未触碰默认 server；探针结束均已 `kill-server` 并确认无残留 socket/进程。
- **3.8 默认值及与 3.7 的主机差异 [MEASURED + SOURCE]**：`-f /dev/null` 默认 prefix `C-b`、prefix2 `None`、base-index/pane-base-index `0`、renumber-windows `off`、escape-time `10`、extended-keys `off` / format `xterm`、focus-events `off`、default-terminal `tmux-256color`、set-clipboard `external`、history-limit `2000`、mode-keys `emacs`、window-size `latest`、status-position `bottom`、prompt-cursor-style `default`、prompt-command-cursor-style `default`。**意外差异：3.8 默认 `mouse on`**（实测 host 3.8 为 `mouse on`，本地 3.7 构建为 `mouse off`）；3.8 源码 `Makefile.am:17` 新增 `-DTMUX_MOUSE=1`，3.7 的 `Makefile.am` 无此宏（`tmux.h:106-108` fallback `0`）。
- **配置加载顺序（纠正 ~/.tmux.conf 注释） [MEASURED + SOURCE]**：3.8 不是 XDG 替换 `~/.tmux.conf`，而是按 `TMUX_CONF` 依次加载所有存在路径。隔离 server 的 `#{config_files}` 实测为 `/etc/tmux.conf,/home/vgpnk/.tmux.conf,/home/vgpnk/.config/tmux/tmux.conf`（`XDG_CONFIG_HOME=/home/vgpnk/.config`，第四条与第三条重复被去重）。因此启动时 `~/.tmux.conf` 先加载，随后 XDG 配置加载，随后 XDG:108 的 `source-file -q ~/.tmux.conf` 再加载 home 一次。直接证据：无 `-f` 启动后 `terminal-features` 有 3 条 `xterm-kitty:extkeys`（`[3][4][5]`），`terminal-overrides` 为 `[1] *:Tc`、`[2] *:RGB`、`[3] *:Tc`；而 `-f ~/.config/tmux/tmux.conf` 只有 2 条 / 1 条（XDG + XDG 内 source home）。`~/.tmux.conf` 中“XDG 取代 ~/.tmux.conf”的注释在 3.8 主机上不成立。
- **最终生效配置 [MEASURED]**：prefix `C-Space`、prefix2 `C-b`；base-index/pane-base-index `1`；renumber-windows `off`；mouse `on`；escape-time `10`（server；XDG:71 先设 `0`，XDG:80 设 `10`，home:32 再设 `10`）；extended-keys `on` + `extended-keys-format csi-u`（server；XDG:77-78 / home:38-39）；focus-events `on`（server）；default-terminal `tmux-256color`；set-clipboard `on`；history-limit `100000`；mode-keys `vi`；window-size `latest`；aggressive-resize `on`（仅 XDG:75）；allow-passthrough `on`；automatic-rename `off`；allow-rename `off`；status-position `bottom`；status-interval `5`；detach-on-destroy `off`；display-time `2000`；display-panes-time `4000`；set-titles `on`，`set-titles-string`=`#S:#I.#P #W`；`/usr/bin/wl-copy` 存在。配置加载无 stderr/报错（`user-load.err` 0 字节，`show-messages` 无 config error）。
- **绑定冲突面 [MEASURED]**：默认 `prefix` 93 / `root` 30 / `copy-mode-vi` 88 条；生效 `prefix` 107 / `root` 56 / `copy-mode-vi` 89 条。prefix 新增 14 键（`B C-Space H J K N P R S h j k v |`），覆写 9 个默认键（`- C C-z L c l q r x`），无删除；root 新增 26 个非鼠标键（`M-1..9 M-Enter M-S-Enter M-Escape M-Up/Down/Left/Right M-S-Left/Right C-M-Up/Down/Left/Right C-M-S-Up/Down/Left/Right`），无删除；copy-mode-vi 新增 `y` 并覆写 `H L MouseDragEnd1Pane v`。**XDG 配置中的 `h`(split)、`k`(kill-window)、`r`(rename-window)、`R`(rename-session) 被 `~/.tmux.conf` 覆盖**（最终分别为 `select-pane -L/U`、`source-file ~/.tmux.conf`、`respawn-pane -k`）；XDG 仅 `C,N,P,q,v,x` 六个 prefix 绑定存活到最终表。`prefix q` 重载 XDG 配置，`prefix r` 只重载 `~/.tmux.conf`。
- **安全 bootstrap 结论 [MEASURED + SOURCE]**：不要改用户全局选项/配置；采用**专用 key table**（如 `bettermux`）+ 单个经冲突检测的 prefix 入口。实测 host 配置下 prefix 表空闲单字符键（22 个）：``+ A F G I O Q U V W X Y Z \ ^ _ ` a b e u y``（字母 `a/b/e/u/y` 最易用）。冲突检测实测可用：`tmux list-keys -T prefix <key>` 已绑定 exit 0、未绑定 exit 1 且报 `unknown key: <key>`；在配置加载期 `if-shell` 内 `$TMUX` 已设置，嵌套 `tmux list-keys` 能连当前隔离 server（实测 `TMUX=.../lane23-cfgload,255076,-1`，绑定前 `@cfgprobe_before free`、绑定后 `@cfgprobe_after bound`）。
- **Key table 机制与坑 [MEASURED + SOURCE]**：`bind-key -T bettermux ...` 自动建表；`-T` 优先于 `-n`；`switch-client -T <table>` 对不存在的表报 `table <name> doesn't exist`，CLI 无 client 时实测报 `no current client`，必须放进按键绑定（并确保表已存在）。**自定义表默认是一次性**：非 `-r` 绑定会在执行前把 client 重置回默认表（session `key-table`，默认 `root`）；`prefix`/`prefix2` 始终优先切到 `prefix` 表；自定义表未命中键先试 `Any`，再回退 root（用户 root 的 `M-*`/`C-M-*` 仍可能触发），若 root 也未命中则被吞掉并回到默认表。实测 `unbind-key -a -T bettermux` 后表消失（`list-keys -T bettermux` 报 `table bettermux doesn't exist`）。

## Evidence

### 1) 隔离探针与 3.8 默认值
```bash
LANE=/fast/scratch/ufotmux/recon-tmp/23-host-tmux-environment
export TMUX_TMPDIR=$LANE/tmux TMPDIR=$LANE; unset TMUX
/usr/bin/tmux -V                                   # tmux 3.8
/usr/bin/tmux -L lane23-def -f /dev/null new-session -d -s probe -x 120 -y 30
/usr/bin/tmux -L lane23-def show-options -g        # default-gopts.txt
/usr/bin/tmux -L lane23-def show-options -s        # default-sopts.txt
/usr/bin/tmux -L lane23-def show-options -gw       # default-gwopts.txt
/usr/bin/tmux -L lane23-def list-keys -T prefix    # default-keys-prefix.txt (93)
/usr/bin/tmux -L lane23-def list-keys -T root      # default-keys-root.txt (30)
/usr/bin/tmux -L lane23-def list-keys -T copy-mode-vi  # (88)
```
默认值关键实测输出：
```text
prefix C-b
prefix2 None
base-index 0
pane-base-index 0
renumber-windows off
mouse on                 # host 3.8; 3.7 built binary measured mouse off
escape-time 10           # server option
extended-keys off        # server option
extended-keys-format xterm
focus-events off         # server option
default-terminal tmux-256color
set-clipboard external   # server option
terminal-overrides[0] linux*:AX@
terminal-features[0] xterm*:clipboard:ccolour:cstyle:focus:title
terminal-features[1] screen*:title
terminal-features[2] rxvt*:ignorefkeys
history-limit 2000
mode-keys emacs
window-size latest
status-position bottom
prompt-cursor-colour ''
prompt-cursor-style default
prompt-command-cursor-colour ''
prompt-command-cursor-style default
```
3.7 对照（相同隔离方式，`inst-3.7/bin/tmux -f /dev/null`）：`mouse off`、`escape-time 10`、`extended-keys off`、`extended-keys-format xterm`、`set-clipboard external`、`focus-events off`、`default-terminal tmux-256color`、`base-index 0`、`pane-base-index 0`、`renumber-windows off`。

源码依据（`tmux-3.8.tar.gz!tmux-3.8/`）：
- `Makefile.am:14`：`TMUX_CONF='"$(sysconfdir)/tmux.conf:~/.tmux.conf:$$XDG_CONFIG_HOME/tmux/tmux.conf:~/.config/tmux/tmux.conf"'`
- `Makefile.am:16-17`：`-DTMUX_TERM='"@DEFAULT_TERM@"' -DTMUX_MOUSE=1`；`tmux.h:100-108` fallback `TMUX_TERM "screen"` / `TMUX_MOUSE 0`；3.7 的 `Makefile.am:16` 只有 `-DTMUX_TERM`、无 `TMUX_MOUSE=1`。
- `options-table.c:377-382`（default-terminal=TMUX_TERM）、`:391-397`（escape-time=10）、`:416-438`（extended-keys 0 / format 1=xterm / focus-events 0）、`:534-542`（set-clipboard=1=external）、`:544-560`（terminal-overrides / terminal-features）、`:773-779`（base-index 0）、`:848-855`（history-limit 2000）、`:872-878`（key-table=root）、`:942-949`（mouse=TMUX_MOUSE）、`:951-963`（prefix=C-b / prefix2=NONE）、`:965-971`（renumber-windows 0）、`:1093-1099`（status-position 1=bottom）、`:1174-1188`（prompt-cursor-style / prompt-command-cursor-style）、`:1262-1280`（aggressive-resize=0 / allow-passthrough=0）、`:1497-1502`（mode-keys=emacs）、`:1567-1573`（pane-base-index=0）、`:1821-1828`（window-size=latest）。

### 2) 配置自动加载、生效值与来源
```bash
/usr/bin/tmux -L lane23-cfg new-session -d -s probe -x 120 -y 30   # 无 -f
/usr/bin/tmux -L lane23-cfg display-message -p '#{config_files}'
# /etc/tmux.conf,/home/vgpnk/.tmux.conf,/home/vgpnk/.config/tmux/tmux.conf
/usr/bin/tmux -L lane23-cfg show-options -s terminal-features
# [3] xterm-kitty:extkeys, [4] xterm-kitty:extkeys, [5] xterm-kitty:extkeys
/usr/bin/tmux -L lane23-cfg show-options -s terminal-overrides
# [0] linux*:AX@, [1] *:Tc, [2] *:RGB, [3] *:Tc
```
`-f ~/.config/tmux/tmux.conf`（仅 XDG + 其内部 source home）对照：`terminal-features` 2 条 `xterm-kitty:extkeys`（[3][4]），`terminal-overrides` 为 `[1] *:RGB`、`[2] *:Tc`；无 `-f` 的 auto 启动与 `-f XDG` 的 `show-options -g` / `-gw` 完全一致，仅 server 选项的数组重复项有上述差异。

源码依据：`tmux.c:423` 调用 `expand_paths(TMUX_CONF, &cfg_files, &cfg_nfiles, 1)`；`cfg.c:90` `for (i = 0; i < cfg_nfiles; i++) load_cfg(cfg_files[i], ...)`；`cfg.c:96-120` 按路径逐个打开加载；`XDG_CONFIG_HOME=/home/vgpnk/.config`（环境实测）；`~/.config/tmux/tmux.conf:108` 为 `source-file -q ~/.tmux.conf`；`/etc/tmux.conf` 不存在；`~/.tmux.conf` 138 行、`~/.config/tmux/tmux.conf` 108 行。

生效选项来源（关键行）：
| 选项 | 默认 | 生效 | 来源 |
|---|---|---|---|
| prefix / prefix2 | `C-b` / `None` | `C-Space` / `C-b` | home:21-22, XDG:2-3（均执行 `bind C-Space send-prefix`；默认 `C-b send-prefix` 保留） |
| base-index / pane-base-index | `0` / `0` | `1` / `1` | home:51-52, XDG:67-68 |
| renumber-windows | `off` | `off` | XDG:69 设 `on` → home:53 设 `off` |
| mouse | `on` (3.8) | `on` | 3.8 默认 + XDG:66 + home:43 |
| escape-time（server） | `10` | `10` | XDG:71 `0` → XDG:80 `10` → home:32 `10` |
| extended-keys / format（server） | `off` / `xterm` | `on` / `csi-u` | XDG:77-78, home:38-39 |
| focus-events（server） | `off` | `on` | XDG:72, home:33 |
| set-clipboard（server） | `external` | `on` | XDG:73, home:44 |
| default-terminal（server） | `tmux-256color` | `tmux-256color` | 默认 + XDG:64 / home:26 |
| terminal-overrides（server） | `linux*:AX@` | `linux*:AX@`, `*:Tc`, `*:RGB`, `*:Tc`(auto) | home:27 (`Tc`) ×2 + XDG:65 (`RGB`) |
| terminal-features（server） | xterm*/screen*/rxvt* | 默认 + `xterm-kitty:extkeys` ×3(auto) | home:40 ×2（双加载）+ XDG:79 |
| history-limit | `2000` | `100000` | XDG:70 `50000` → home:48 `100000` |
| mode-keys（window） | `emacs` | `vi` | XDG:10, home:100 |
| window-size（window） | `latest` | `latest` | 默认 + home:56 |
| aggressive-resize（window） | `off` | `on` | XDG:75 |
| allow-passthrough | `off` | `on` | home:28（XDG:74 也设；`show-options -gw` 可见） |
| automatic-rename / allow-rename | `on` / `off` | `off` / `off` | XDG:88 `on` → home:54 `off`；home:55 |
| status-position / status-interval | `bottom` / `15` | `bottom` / `5` | XDG:83 `top` → home:78 `bottom`；home:77 |
| detach-on-destroy | `on` | `off` | home:97, XDG:76 |
| display-time / display-panes-time | `750` / `1000` | `2000` / `4000` | home:92-93 |
| set-titles / set-titles-string | `off` / `#S:#I:#W - "#T" #{session_alerts}` | `on` / `#S:#I.#P #W` | XDG:90-91 (`#h:#W`) → home:34-35 覆盖 |
| pane-border-status / monitor-activity | `off` / `off` | `top` / `on` | home:59, home:67；`pane-border-format` home:60 |
| activity-action / bell-action | `other` / `any` | `none` / `other` | home:69, home:72 |

其他生效面：`pane-border-indicators colour`、`pane-active-border-style "fg=colour39,bold"`、`mode-style bg=colour39,fg=colour234`、`window-status-activity-style fg=colour214,bold`、`status-left-length 48`、`status-right-length 120`、`window-status-separator ''`、`status-style bg=colour234,fg=colour250`、`message-style bg=colour39,fg=colour234,bold` 等（`user-gopts.txt` / `user-gwopts.txt`）。

### 3) 用户绑定与冲突面
```bash
# 解析 list-keys -T <table>；默认 vs 生效
# 计数（wc -l）：prefix 93 -> 107, root 30 -> 56, copy-mode-vi 88 -> 89, copy-mode 78 -> 78
# prefix 仅新增（相对默认）：B C-Space H J K N P R S h j k v |
# prefix 覆写默认：
'-'  delete-buffer            -> split-window -v -c "#{pane_current_path}"
'C'  customize-mode -Z        -> new-session -c "#{pane_current_path}"
'C-z' suspend-client          -> resize-pane -Z ; display-message "zoom #{?window_zoomed_flag,on,off}"
'L'  switch-client -l         -> resize-pane -R 5
'c'  new-window               -> new-window -c "#{pane_current_path}"
'l'  last-window              -> select-pane -R
'q'  display-panes            -> source-file /home/vgpnk/.config/tmux/tmux.conf ; display-message "Configuration reloaded"
'r'  refresh-client           -> source-file /home/vgpnk/.tmux.conf ; display-message "reloaded ~/.tmux.conf"
'x'  confirm-before ... kill-pane -> kill-pane
# root 仅新增 26 键（默认 root 只有鼠标/滚轮绑定）：
#   M-1..M-9, M-Enter, M-S-Enter, M-Escape, M-Up, M-Down, M-Left, M-Right,
#   M-S-Left, M-S-Right, C-M-Up, C-M-Down, C-M-Left, C-M-Right,
#   C-M-S-Up, C-M-S-Down, C-M-S-Left, C-M-S-Right
# copy-mode-vi 覆写/新增：
#   H: top-line -> start-of-line; L: bottom-line -> end-of-line
#   v: rectangle-toggle -> begin-selection
#   y: 新增 copy-pipe-and-cancel wl-copy
#   MouseDragEnd1Pane: copy-pipe-and-cancel -> copy-pipe-and-cancel wl-copy
```
- `~/.tmux.conf` 与 XDG 冲突后的幸存关系：home alone 有 104 个 prefix 键，最终 107 个；XDG 仅新增 `N,P,v` 三个新键并覆写 `C,q,x` 三个默认键；XDG 的 `h`、`k`、`r`、`R` 被 home 覆盖（详见上）。XDG:34 `bind r rename-window`、XDG:36 `bind k kill-window`、XDG:54 `bind R rename-session` 均非最终生效值。
- `wl-copy` 实测为 `/usr/bin/wl-copy`；home:108 `if-shell "command -v wl-copy..."` 走 true 分支，因此 `copy-mode-vi y` 与 `MouseDragEnd1Pane` 含 `wl-copy`。
- 空闲 prefix 键实测（逐个 `list-keys -T prefix <key>`，均 `unknown key` exit 1）：``+ A F G I O Q U V W X Y Z \ ^ _ ` a b e u y``；对照已绑定（exit 0）示例：`B C-Space C-z c h j k l q r v x |` 等。
- 已占用的 root 组合键实测（`list-keys -T root <key>` exit 0）：`M-1 M-Enter M-S-Enter M-Escape M-Left M-Right M-Up M-Down M-S-Left M-S-Right C-M-Left C-M-Right C-M-Up C-M-Down C-M-S-Left C-M-S-Right C-M-S-Up C-M-S-Down`。

### 4) Key table 语义与冲突检测探针
在独立 `/dev/null` server 上的实测结果：
```text
bind-key -T bettermux b display-message "bettermux ok"    -> exit 0（自动建表）
list-keys -T bettermux b                                  -> bind-key -T bettermux b ...，exit 0
list-keys -T bettermux z                                  -> unknown key: z，exit 1
list-keys -T nosuchtable z                                -> table nosuchtable doesn't exist，exit 1
bind-key -T prefix a ...（执行两次）                        -> 第二次静默覆盖，exit 0
bind-key -T bettermux -n x display-message hi              -> exit 0；-T 优先，绑定落在 bettermux
bind-key -T bettermux -N "bettermux quit" q display-message hi -> exit 0（-N note 可用）
unbind-key -a -T bettermux                                -> exit 0；随后 list-keys -T bettermux 报 table doesn't exist
switch-client -T bettermux（CLI，无 client）               -> no current client，exit 1
```
启动配置内 `if-shell` 冲突探针（隔离 `-f cfgload-test.conf`，真实输出）：
```text
TMUX=/fast/scratch/ufotmux/recon-tmp/23-host-tmux-environment/tmux/tmux-1000/lane23-cfgload,255076,-1
@cfgprobe_before free      # bind 前：tmux list-keys -T prefix b 未命中
@cfgprobe_after bound      # bind 后：tmux list-keys -T prefix b 命中
```
源码依据（`tmux-3.8.tar.gz!tmux-3.8/`）：
- `cmd-bind-key.c:71-76`：`-T` > `-n`（`root`）> 默认 `prefix`；`:72-76` 及 `:96-98` unknown key 检查；`key-bindings.c:224-260` 同表已有绑定直接 `RB_REMOVE` + `key_bindings_free`（静默覆写），commmand 为 NULL 时仅改 note/repeat。
- `cmd-switch-client.c:96-106`：`-T` 查 `key_bindings_get_table(tablename, 0)`，不存在报 `table %s doesn't exist`；`cmd-list-keys.c:198-204` 同样检查；`:226-230` 指定 key 但过滤后为空报 `unknown key: %s`。
- `server-client.c:1540-1554`：`prefix`/`prefix2` 在非 `prefix` 表时总是切到 `prefix` 表并消费该键；`:1566-1568` 当前表查找；`:1618-1638` 非 repeat 绑定在执行前 `server_client_set_key_table(c, NULL)`（默认表来自 session `key-table`，见 `:251-272`）；`:1658-1680` 未命中先试 `KEYC_ANY`，再回退默认表；若首表非 root 且 root 也无绑定则吞键并重置表（不会转发给 pane）。
- `tmux.1:1765-1785`（`switch-client -T`：下一个键后返回默认表）、`tmux.1:4335-4390`（`bind-key` key table、`-n` 是 root 别名、`-r`、`-N` note）。

## Implications for bettermux
- **配置读取**：不要假设 XDG 替换 `~/.tmux.conf`；不要只解析原配置文件。必须读取运行时有效状态：`tmux show-options -g/-s/-gw` 与 `tmux list-keys -T <table>`（或按 3.8 逻辑模拟 `TMUX_CONF` 顺序 + 双加载），否则会把被覆盖的 XDG `h/k/r/R` 当成生效绑定。首选项/主题/状态栏/边框格式全部由用户配置占满，bettermux 默认不应覆盖。
- **安全 bootstrap**：生成独立 snippet（如 `~/.config/tmux/bettermux.conf`）并通过 `source-file -q` 或显式 `tmux source-file` 加载，不编辑用户两个配置文件。用专用 key table（如 `bettermux`）承载所有新绑定，仅在 prefix 表加一个冲突检测后的入口：
  ```tmux
  unbind-key -a -T bettermux
  bind-key -T bettermux b display-message "bettermux"
  if-shell 'tmux list-keys -T prefix b >/dev/null 2>&1' \
    'display-message "bettermux: prefix b already bound, skipped"' \
    'bind-key -T prefix b switch-client -T bettermux'
  ```
  候选入口键优先用实测空闲字母 `a b e u y`（或 `+ A F G I O Q U V W X Y Z`）；避开 prefix 已占键与 root 的 `M-*`/`C-M-*` 组合。若在外部 CLI 安装/重载，直接执行 `tmux list-keys -T prefix <key>` 判 exit code（0=已绑定、1=空闲）更简单，并避免每次加载多起 shell。
- **dispatch 语义**：自定义表默认一次性执行；如需连续菜单，给绑定加 `-r` 或在命令尾部 `\; switch-client -T bettermux` 重新切入；用 `bind -T bettermux Escape switch-client -T root`（或 `q`）退出。注意：prefix/prefix2 始终截获并切到 `prefix` 表；自定义表未命中键会回退 root（用户 `M-Enter`/`M-Escape`/`C-M-*` 等可能仍生效），若想完全拦截需绑 `Any`，否则未命中且 root 无绑定的键会被吞并退出表。`switch-client -T` 要求表存在且有 client，不能从无 client 的 CLI 直接调用；应放进按键绑定。
- **重复加载与清理**：重建表前先 `unbind-key -a -T bettermux`；空表会被自动移除（实测）；`bind-key -T` 静默覆写，务必避免无意覆盖用户表。`bind -T` 与 `-n` 同用时 `-T` 胜出。
- **索引/窗口约束**：`base-index=1`、`pane-base-index=1`、`renumber-windows=off`（窗口号可留空洞，勿假设连续）、`detach-on-destroy=off`。bettermux 生成 `select-window`/`select-pane` 目标时用 `:=1` 或 `#{window_id}`/观测索引，不要硬编码 0-based。
- **终端/协议上下文**：`extended-keys on` + `extended-keys-format csi-u`、`focus-events on`、`escape-time 10`、真彩色 `terminal-overrides`（`*:RGB` 与 `*:Tc` 各在数组，且双加载重复）、`terminal-features` 已含 3 条 `xterm-kitty:extkeys`；bettermux 的键解析/探测需支持 CSI-u，且勿再盲目 `set -ag terminal-features "xterm-kitty:extkeys"`（会继续叠加；先用 `show-options -s` 检查）。3.8 默认 `mouse on`，不可沿用 3.7 的 `mouse off` 假设。
- **剪贴板/copy-mode**：`wl-copy` 存在且用户已覆写 `copy-mode-vi v/H/L/y/MouseDragEnd1Pane`、`set-clipboard on`；bettermux 若注入 copy bindings，应按 `command -v wl-copy` 分支或使用 OSC 52，不要覆盖用户 `y`/鼠标拖拽选择。
- **3.8 新选项**：host 3.8 已提供 `prompt-cursor-colour ''`、`prompt-cursor-style default`、`prompt-command-cursor-colour ''`、`prompt-command-cursor-style default`（完整 3.4/3.7/3.8 差异见 Delta3738 lane）；bettermux 能力探测应查询运行时选项/`list-keys`，而不是写死版本默认值。

## Open questions
- 真实附着 client 的 `TERM`（是否 `xterm-kitty` 等）未观测；所有探针均为 detached `new-session -d`，`terminal-features`/`extkeys` 在真实终端上的端到端序列解码仍需 LiveProbe/lane 实测。
- 未连接用户默认 tmux server（按要求禁止触碰）；主机当前是否有运行中的 tmux server 及其版本未测量。
- 未通过 pty client 实际按键触发 `switch-client -T`/自定义表；key table 行为依据 3.8 源码 + `list-keys`/`switch-client` 探针（源码级确定，但缺少客户端实测）。
- bettermux 入口键名/表名属于设计选择；本 lane 仅给出实测空闲键集合与冲突检测方法。
- 用户配置中 `xterm-kitty:extkeys` ×3、`*:Tc` ×2 是否清理出题范围（本 lane 只读），需 Main 决定是否建议用户修配置或由 bettermux 去重。
