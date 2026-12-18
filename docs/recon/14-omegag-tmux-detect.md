# 14 — omegag tmux_detect + keys::parse_combo

## Verdict
- **MEASURED**: 当前 omegag `keys::parse_combo`（`keys.rs:815`）与 `tmux_detect::parse`（`tmux_detect.rs:30`）对 3.4/3.7 真实 `list-keys` 语料并不完整：3.4 全表 168 个唯一 key token 中 145 OK / 23 FAIL；3.7 全表 179 个中 145 OK / 34 FAIL。
- **MEASURED**: 默认 prefix 表本身基本可用：3.4 `85` 行中 `83` 个 token 可解析（失败仅 `DC`、`PPage`）；3.7 `88` 行中 `86` 个（失败 `DC`、`PPage`）。3.7 新增的 `*`、`M-6`、`M-7` 均可解析（`*` → `[Shift, Char('8')]`）。
- **MEASURED**: 但 `tmux_detect::parse` 处理真实 3.4/3.7 prefix 表后 actions map 只有 69/70 项（79/82 条绑定被接受，其余因 `DC`/`PPage` 解析失败、`send-prefix`/`display-menu`/裸 `command-prompt` 被 `extract_command` 丢弃，以及 base 命令 first-wins 别名互相覆盖）。
- **MEASURED**: 已知语法失败：`NPage`/`PPage`/`BTab`/`DC`/`IC`、所有 mouse/wheel/click token（3.4 18 个、3.7 26 个）、3.7 的 `C-M-*`/`C-[`、3.4 的 `S-C-*`/`M-S-C-*`、带引号的 `"M-{"`/`"M-}"`/`"C-;"`、`C-+`/`M-+`/`KP+`（`+` 先被 plus 语法切分）、`C-\`/`C-^`/`C-_`/`C-?`/`C-]`/`C-@`、`KP/`/`KP*`/`KP-`/`KP.`、3.7 C0 名 `[NUL]`…`[US]`。
- **MEASURED**: prefix 检测顺序为 `tmux show-options -g prefix` → `tmux list-keys -T prefix`（仅绑定）→ 配置回退；但 `parse_prefix` 在 server 输出存在但解析失败时 **直接 `return None`**（`tmux_detect.rs:58`），不会回退到配置文件；`prefix None`、3.7 的 `C-M-a`/`C-[` 都会触发该问题。
- **MEASURED**: 配置文件回退只读 `~/.tmux.conf`（存在则不再读 `~/.config/tmux/tmux.conf`），不读 `/etc/tmux.conf`、`$XDG_CONFIG_HOME/tmux/tmux.conf`，不合并多文件，不读 `prefix2`；而 tmux 3.4/3.7 实际按 `/etc/tmux.conf` → `~/.tmux.conf` → `$XDG_CONFIG_HOME/tmux/tmux.conf` → `~/.config/tmux/tmux.conf` 顺序加载全部存在文件，**后者覆盖前者**。
- **MEASURED**: 配置回退还有两个实打实的 bug：`set -g status-left "#{?client_prefix,...}"` 等任何包含子串 `prefix` 的 `set` 行会让扫描提前返回 `None`（即使后面有 `set -g prefix C-f`）；`bind -n p ...`（root 表）会被误当 prefix 绑定。
- **SOURCE**: omegag 的 recon 文档（`docs/recon/linux-integration.md:205-210`、`docs/recon/windows-mapping.md:226-238`）仍称 `C-Space`/`M-S-` 不支持、`keys::parse_combo` 未使用；当前代码已重构为 `parse_tmux_key` 委托 `keys::parse_combo`（`tmux_detect.rs:280-281`），`mapper.rs:442,528,601` 已在用，文档已过时。

## Evidence
- 静态测试方式：把 `omegag/src/keys.rs`、`tmux_detect.rs` 复制到 lane scratch，配 `evdev`/`log` stub，用 `rustc 1.101.0-nightly --edition 2024` 编译独立 harness（不运行 cargo、不写 repo）。逐 token 调用真实 `keys::parse_combo`，并用真实 prefix 表调用 `tmux_detect::parse`。
- **MEASURED**（全表 token，来自 `/fast/scratch/ufotmux/probe/keys-3.{4,7}.txt`）：
  - `3.4 all: total=168 ok=145 fail=23`；分类：short names 3（`DC NPage PPage`）、quoted 2（`"M-{" "M-}"`）、mouse/wheel/click 18。
  - `3.7 all: total=179 ok=145 fail=34`；分类：short names 3、quoted 2、mouse/wheel/click 26、`C-M-b`/`C-M-f`/`C-[` 3。
  - 分表：`3.4 prefix 83/85`，`copy-mode 61/72`，`copy-mode-vi 78/87`，`root 0/16`；`3.7 prefix 86/88`，`copy-mode 61/75`，`copy-mode-vi 78/88`，`root 0/24`。
  - 3.4→3.7 token 差异：新增 `C-M-b C-M-f C-MouseDown1Pane C-MouseDown1Status C-[ C-l M-l` 及 6 个 mouse token；删除 `M-C-b M-C-f`（3.4 copy-mode 用 `M-C-b/f`，3.7 改为 `C-M-b/f`，见 `keys-3.4.txt:46-47`、`keys-3.7.txt:74-75`）。
- **MEASURED**（真实 prefix 表解析）：
  - `./harness tmuxparse prefix-out.txt keys-prefix-3.4.txt /dev/null` → `SOME TmuxDetected { prefix: Some([Ctrl, Char('b')]), actions: {…69 keys…} }`；3.7 → 70 keys。
  - 默认 prefix 表 3.4 中 `DC`（`keys-3.4.txt:219`，`bind-key -r -T prefix DC refresh-client -c`）与 `PPage`（`:220`，`copy-mode -u`）解析失败被静默丢弃。
  - 3.4/3.7 prefix 表均有 `\" \# \$ \% \' \; \{ \} \~` 这类反斜杠转义单字符 token；`parse_combo` 仅剥一个前导 `\`（`keys.rs:826-830`），这些恰好能过（如 `\#` → `[Shift, Char('3')]`）。
- **MEASURED**（`parse_combo` 语法分支，`keys.rs:815-872`）：
  1. 空串 → `None`；长度 >1 时剥一个前导 `\`。
  2. 含 `+` 且不等于 `"+"` → 先按 `+` 切分并 `key_from_name`（**在 tmux 前缀之前**，所以 `C-+`→`["C-", ""]`、`M-+`、`KP+` 全失败；单独 `+` → `[Shift, Char('=')]`）。
  3. tmux 前缀依次：`C-`（`tmux_ctrl_key`：单字符仅 a-zA-Z0-9，或 `key_from_name`）、`M-C-`、`M-S-`、`M-`、`S-`（`tmux_modified_key`：单字符走 `symbol_to_keys`，否则 `key_from_name`）。
  4. 单字符 → `symbol_to_keys`（大写字母/Shift 符号展开为 `[Shift, base]`；空格 → `Space`）。
  5. 多字符 → `key_from_name`（大小写不敏感别名、`VK_*`、`vk:0xNN`、`f1..f24`、`kp0..9/kpenter` 等）。
  - **未实现**：`C-M-*`、`C-S-*`、`C-M-S-*`、`S-C-*`、`M-S-C-*`、`C-<标点>`（除 a-zA-Z0-9 外的单字符全部拒绝）、`^X` 短 Ctrl 记法、`0xNN` 十六进制 key、`Any`、`None`。
- **MEASURED**（tmux 3.4 vs 3.7 规范化差异；隔离 `-L` socket + `TMUX_TMPDIR` 于 lane scratch，结束后 kill-server）：
  - tmux 3.4：`bind C-M-z` → `M-C-z`；`C-S-z` → `S-C-z`；`C-M-S-z` → `M-S-C-z`；`C-@` → `C-Space`；`C-[` → `Escape`；`C-A` → `C-a`。
  - tmux 3.7：`bind C-M-z` → `C-M-z`；`C-S-z` → `C-S-z`；`C-M-S-z` → `C-M-S-z`；`C-@` → `C-@`；`C-[` → `C-[`；`C-A` → `C-A`；`M-C-a` 被规范化为 `C-M-a`。
  - 原因（SOURCE）：3.4 `key-string.c:291-303` 把 Ctrl+字母/控制键转换为 C0 字节并清掉 CTRL 标志，`lookup_key` 先打印 M-/S-/C-（`key-string.c:332-337`，对 C0 再渲染成 `C-x`，形成 `M-C-z`）；3.7 删除了该转换（`tmux-3.7/key-string.c:306-330` 直接 `return (key|modifiers)`），并按 `C- M- S-` 顺序打印（`:345-352`）。
  - 3.4/3.7 均接受 `C-\`、`C-;`、`C-^`、`C-_`、`C-?`、`C-+`、`M-+`、`KP+`、`BTab`、`NPage`、`PPage`、`DC`、`IC`、`M-{`；`list-keys` 输出 `C-\\`、`"C-;"`、`C-^`、`C-_`、`C-?`、`C-+`、`M-+`、`KP+`、`BTab`、`NPage`、`PPage`、`DC`、`IC`、`"M-{"`。
  - `arguments.c:590-625`（3.4）`args_escape`：含 ` #';${}%` 的字符串用双引号包裹；单字符特殊键用反斜杠转义（`\;`、`\"`、`\#` 等）。这解释了 `"M-{"`（3 字符含 `{`）与 `"C-;"` 的引号；`parse_binding_line` 用 `split_whitespace`（`tmux_detect.rs:183`）不去引号，直接失败。
- **MEASURED**（prefix 检测顺序与配置）：
  - `detect.rs:116-147` 依次执行：`tmux show-options -g prefix`（2s 超时）、`tmux list-keys -T prefix`（2s 超时）、`read_tmux_conf`、`~/.claude/keybindings.json`。Windows 路径（`detect.rs:53-84`）用 WSL 且只 `cat ~/.tmux.conf`。
  - `read_tmux_conf`（`detect.rs:189-195`）：`~/.tmux.conf` 是文件则读它，否则读 `~/.config/tmux/tmux.conf`；无 `/etc/tmux.conf`、无 `$XDG_CONFIG_HOME`、不合并、不读 `prefix2`。
  - **MEASURED** tmux 3.4/3.7 二进制内嵌配置路径（`strings inst-3.{4,7}/bin/tmux`，源码 `Makefile.am:14`）：`/etc/tmux.conf:~/.tmux.conf:$XDG_CONFIG_HOME/tmux/tmux.conf:~/.config/tmux/tmux.conf`；`cfg.c:89-90` 按序 `load_cfg` 所有存在文件。实测：`.tmux.conf=C-a` + `$XDG=.../tmux.conf=C-z` + `~/.config/tmux/tmux.conf=C-x` → `show-options -g prefix` 为 `C-x`；删掉 `~/.config` 后为 `C-z`（即后加载覆盖前者）。
  - **MEASURED** `show-options -g prefix` 输出：`prefix C-b`、`prefix C-Space`、3.4 `prefix M-C-a` / 3.7 `prefix C-M-a`、`prefix None`；`prefix2` 需单独 `show-options -g prefix2`（`prefix2 C-b`）。host 配置 `~/.tmux.conf:21-22` 与 `~/.config/tmux/tmux.conf:2-3` 都是 `set -g prefix C-Space` + `set -g prefix2 C-b`，且 `~/.tmux.conf:83` / `~/.config/tmux/tmux.conf:96` 含 `client_prefix` 字样。
  - **MEASURED**（harness，空 probe + 真实 host `~/.tmux.conf`）：`prefix: Some([Ctrl, Space])`（因第 21 行在前，尚未走到第 83 行）。但 `set -g status-left "#{?client_prefix,#[reverse],}"` 在 `set -g prefix C-f` 之前时 → 返回 `NONE`；`set -g @prefix "x"` / `set -g @x "prefix foo"` 同理。
  - **MEASURED** `set -g prefix 'C-a'`（带引号，tmux 合法）→ omegag 回退返回 `NONE`；`bind ';' last-pane`、`bind '"' split-window`（tmux 合法）→ 被忽略，只有 `bind \;` / `bind \"` 被接受。
  - **MEASURED** `bind -n p select-pane -t :.1`（root 表）→ actions 里出现 `"select-pane -t"` 与 `"select-pane"` → `p`（`parse_conf_bind` 把 `-n` 当普通 flag 跳过，`tmux_detect.rs:145-160`）。
  - **MEASURED** `bind -T root p ...` 正确跳过；`bind -T prefix` 的 `DC`/`PPage`/`MouseDown1Pane`/`C-M-b` 均被静默丢弃。
- **MEASURED**（actions map 覆盖/碰撞，`insert_binding` `tmux_detect.rs:119-134`）：
  - `select-pane` → `[Shift, Char('m')]`（来自 `M select-pane -M`，先于 `m`/`o` 出现），不是 mapper 默认的 `o`。
  - `choose-tree` → `s`（`choose-tree -Zs` 与 `-Zw` 因 `-Zs` 长度 3 被 `extract_command` 丢弃后缀后碰撞，`s` 先到先得）。
  - `resize-pane -U/-D/-L/-R`：`M-Up` 的 `resize-pane -U 5` 与 `C-Up` 的 `resize-pane -U` 都被提取成 `resize-pane -U`，`M-Up` 先到先得，`C-Up` 丢失（3.4/3.7 均如此）。
  - `prefix` 本身在 `tmux_detect.rs:58/81` 一旦匹配到 `prefix` 行即 `return parse_tmux_key(...)`：server 值失败或配置首个匹配项失败都会直接终止，不尝试后续行/回退。
  - `parse_bindings`（`tmux_detect.rs:92-117`）：只要 server 表解析出至少 1 条 action 就完全忽略 conf；若 server 表非空但全部 token 不受支持（actions 为空）反而回退到 conf。

## Implications for bettermux
- **prefix 发现顺序**：优先运行中 server：同时查询 `tmux show-options -g prefix` 与 `prefix2`（`show-options -gv prefix2`）；把 `None` 明确表示“无 prefix”，不要回退 Ctrl+B；`show-options` 值也要走完整 tmux key 语法（3.4/3.7 canonical 均要支持）。server 不可用再读配置，且按 tmux 真实顺序读取全部存在文件：`/etc/tmux.conf` → `~/.tmux.conf` → `$XDG_CONFIG_HOME/tmux/tmux.conf` → `~/.config/tmux/tmux.conf`，后赋值覆盖前赋值；不要用 `contains("prefix")` 子串匹配，按 tmux 词法（引号、转义、`;` 命令分隔、续行）解析 `set`/`set-option`/`set -g`/`set -gv` 的 `prefix`/`prefix2` 精确 token。
- **key token 规范化管线**（从 `list-keys -T prefix` 和 `.tmux.conf` 共用）：
  1. 先按 tmux `args_escape` 反转义：去掉外层 `"..."`/`'...'`，解 `\\`、`\"`、`\n` 等；单字符 `\;`/`\#`/`\"`/`\{` 等剥一个 `\`。
  2. 解析 `^X` 短 Ctrl、`0xNN` 十六进制、`None`/`Any`；解析修饰符集合而非固定顺序：任意排列的 `C-`/`M-`/`S-`（覆盖 3.4 的 `M-C-`/`S-C-`/`M-S-C-` 与 3.7 的 `C-M-`/`C-S-`/`C-M-S-`）。
  3. 名字表必须覆盖 tmux `key-string.c` 的 canonical 短名：`IC`/`Insert`、`DC`/`Delete`、`NPage`/`PageDown`/`PgDn`、`PPage`/`PageUp`/`PgUp`、`BTab`、`BSpace`、`KP0..KP9`、`KPEnter`、`KP/`、`KP*`、`KP-`、`KP+`、`KP.`、`F1..F12`（可扩展 F13–F24）；3.7 的 C0 名 `[NUL]`…`[US]` 与 mouse 家族（`MouseDownN`/`MouseDragN`/`WheelUp`/`WheelDown`/`DoubleClickN`/`TripleClickN`/`MouseMove*` 及带 `M-`/`C-` 前缀的鼠标键）应分类保留，不要当键盘组合注入。
  4. 规范化别名：`C-@`（3.7）与 `C-Space`（3.4 显示）统一；`C-[`（3.7）与 `Escape`（3.4 显示）统一（终端字节同为 0x1b）；`C-A` 与 `C-a` 统一（3.4 输出 `C-a`、3.7 输出 `C-A`）。
  5. 不要在任何 tmux 前缀解析前按 `+` 切分；tmux key token 可含 `+`（`C-+`、`M-+`、`KP+`）。plus 语法只用于 `ctrl+shift+b` 这类 mapper 配置，应与 tmux 语法分开入口。
- **绑定表建模**：不要用 `HashMap<command, keys>` + base 命令 first-wins 覆盖。应保留完整 tmux 命令（含参数与多字符 flag，如 `choose-tree -Zs`、`resize-pane -U 5`）作为主键，多绑定用 `Vec`/multimap；base 名查询单独做明确的优先级（精确命令 > 精确 flag 子集 > 默认表），避免 `select-pane`→`M`、`choose-tree`→`s`、`M-Up` 吃掉 `C-Up` 的碰撞。`extract_command` 需正确 tokenize 引号（`confirm-before -p "..."`、`display-menu` 嵌套 `{}`），并区分 `bind -n`/root 表与 prefix 表（`-n` 不是普通 flag）。
- **支持面取舍**：mouse token 可从 prefix 表解析但标记为非键盘 action（或显式跳过并计数），不要静默混在失败里；`send-prefix`/`send-keys`/`if-shell`/`run-shell`/`display-menu` 可按需忽略，但要记录原因；裸 `command-prompt`（`: `）与 `<`/`>` 菜单目前被丢，如 bettermux 要映射需单独处理。
- **版本差异**：3.4 与 3.7 的 `list-keys` canonical 形式不同（`M-C-*`/`S-C-*`/`M-S-C-*`/`C-Space`/`Escape`/`C-a` vs `C-M-*`/`C-S-*`/`C-M-S-*`/`C-@`/`C-[`/`C-A`）；同时 3.7 prefix 表新增 `*`→`new-pane`、`M-6`/`M-7` 镜像布局，root 表新增大量 mouse 绑定（`C-MouseDown1Pane` 等）。bettermux 的 golden tests 应同时跑 3.4 与 3.7 的 `keys-*.txt` 并断言解析率（目标：prefix 表 100%，含 mouse 分类）。
- **测试缺口（供集成者补测）**：现有 `keys.rs`/`tmux_detect.rs`/`detect.rs` 测试未覆盖 `NPage/PPage/BTab/DC/IC`、`C-M-*`/`C-S-*`、`C-@`/`C-[`、带引号 token、`C-+`/`M-+`/`KP+`、`prefix None`、`status-left client_prefix` 提前返回、`bind -n` 误判、多配置文件后加载覆盖、base 命令碰撞；`detect.rs:456` 的 `legacy_tmux_conf_wins_over_xdg` 断言与实测 tmux 行为（`~/.config` 后加载覆盖 `~/.tmux.conf`）相反。

## Open questions
- `C-@` 与 `C-Space` 在 Linux evdev 注入层是否统一为 `Ctrl+Space`（终端通常都发 NUL）；3.7 是否真的区分两者，需在 3.7 tty 行为上确认。
- `C-[` 与 `Escape` 注入是否统一为 `Key::Escape`（字节均为 0x1b），以及 tmux 3.7 区分 `C-[` 绑定与 `Escape` 绑定时 bettermux 应保留哪个语义。
- mouse 绑定是否需要 bettermux 完整解析（用于双触控板/手势映射）还是仅跳过并记录；3.7 root 表新增的 `C-MouseDown*`/`Scrollbar*` 是否纳入。
- host 默认 tmux server 未触碰（遵守隔离约束）；实际运行中 server 的 `prefix`/`prefix2` 值未直接测量，仅从 `~/.tmux.conf`/`~/.config/tmux/tmux.conf` 读取到均为 `C-Space`/`C-b`。
- 是否同步修正 omegag（超出本 lane 只读范围）；当前 recon 文档与 `detect.rs` 测试假设均需更新。
