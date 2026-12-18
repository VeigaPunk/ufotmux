# 24 — tmux 光标查询协议（DECRQSS SP q / DECRQM ?12 / DECSCUSR / OSC 12·112）

## Verdict
- **MEASURED**：tmux 3.7 对 `DCS $ q SP q ST`（`1b50247120711b5c`）回复 **`1b5031247220713020711b5c`** = `ESC P 1 $ r SP q 0 SP q ESC \`；3.4 在 350ms 超时内 **无任何回复**（空字节）。
- **MEASURED**：tmux 3.7 对 `CSI ? 12 $ p`（`1b5b3f31322470`）回复 `ESC [ ? 12 ; 2 $ y`（默认 steady）；发送 `CSI 5 SP q` 后回复 `ESC [ ? 12 ; 1 $ y`（blinking）；3.4 对同序列 **永不回复**（源码中根本没有 `$p` CSI 表项）。
- **SOURCE**：3.7 新增 `INPUT_CSI_QUERY` / `INPUT_CSI_QUERY_PRIVATE`（`input.c:284-285,340-341`）与 `input_handle_decrqss()`（`input.c:2529-2593`，在 `input.c:2637-2642` 的 DCS `$` 分支调用）；3.4 的 CSI 表（`input.c:272-314`）和 DCS 分派（`input.c:2292-2334`）均无对应逻辑。
- **SOURCE**：3.4 与 3.7 都实现了 `DECSCUSR`（`CSI Ps SP q`，无回复）和 `OSC 12`/`OSC 112`；OSC 12 查询在两者中 **行为一致**（已测：设置 rgb 后可查回，未设置且无默认色时不回复）。
- **SOURCE**：3.7 的 `DECRQSS` 只认光标样式一项；其他查询（如 `DCS $ q m ST` SGR）统一回 `ESC P 0 $ r ESC \`（`input.c:2591`，**不带 Pt**）。**MEASURED**：`1b503024721b5c`。
- **SOURCE**：3.7 同时提供 `prompt-cursor-colour`/`prompt-cursor-style`/`prompt-command-cursor-style` 选项（`options-table.c:982-1005`）与 `#{cursor_shape}`/`#{cursor_blinking}`/`#{cursor_colour}` 格式（`format.c:1741-1756,1790-1801,1213-1227`），3.4 都没有；可用于不经过 pane stdin 的状态审计。
- **MEASURED**：无 client attach 的纯服务端会话（`new-session -d`）中 pane 内程序即可收到回复——运行时探针无需真实终端或 attach。
- 引入版本：`CHANGES` 中 DECRQSS SP q / DECRQM ?12 条目位于 `CHANGES FROM 3.5a TO 3.6` 段（`tmux-3.7/CHANGES:362,410-411`），即 3.6 起支持；3.4 不支持，3.7 支持。

## Evidence

### 1. 规范原文（`/fast/scratch/rosebutton/src-tmux/ctlseqs.txt`）
- DECRQSS `DCS $ q Pt ST`：`ctlseqs.txt:478-512`；`Pt = SP q -> DECSCUSR`（`:483`）；回复规则：有效 `DCS 1 $ r Pt ST`（Pt 换成对应 CSI 串），无效 `DCS 0 $ r Pt ST`（`:501-505`）。
- DECRQM：`CSI Ps $ p` / `CSI ? Ps $ p`（`:1523-1546`）；`DECRPM = CSI ? Ps ; Pm $ y`，Pm：0 未识别、1 set、2 reset、3 永久 set、4 永久 reset；`13/14` 对应 cursorBlink/cursorBlinkXOR（`:1542-1543`）。
- DECSCUSR `CSI Ps SP q`（`:1566-1580`）：0/1 blinking block（默认），2 steady block，3 blinking underline，4 steady underline，5 blinking bar，6 steady bar，7 初始资源（xterm）。
- OSC 12（`:2110-2145`，`Ps = 12 -> Change text cursor color to Pt` 在 `:2138`；`?` 查询同形式回复）；OSC 112 重置光标色（`:2279`）。

### 2. 源码：tmux 3.7（`/fast/scratch/ufotmux/tmux/tmux-3.7`）
- CSI 表：`input.c:340` `{ 'p', "$", INPUT_CSI_QUERY }`，`:341` `{ 'p', "?$", INPUT_CSI_QUERY_PRIVATE }`，`:342` `{ 'q', " ", INPUT_CSI_DECSCUSR }`。
- DECRQSS 分派：`input.c:2637-2642`，仅当 DCS intermediate 为 `$` 且 `buf[0]=='q'` 时调用 `input_handle_decrqss()`。DCS 状态机把 final byte `q` 也写入 `input_buf`（`input_state_dcs_*_table`，`input.c:632-700`；`input_input` 写缓冲 `input.c:1260-1278`），所以 `ESC P $ q SP q ESC \` 的 `buf = "q q"`。
- `input_handle_decrqss()`（`input.c:2529-2593`）：
  - 校验 `len >= 3 && buf[1]==' ' && buf[2]=='q'`，否则 `goto not_recognized`。
  - 若 `s->cstyle` 为 BLOCK/UNDERLINE/BAR：按 `s->mode & MODE_CURSOR_BLINKING` 映射 `1/2, 3/4, 5/6`（`:2549-2566`）。
  - 否则（还没收到 DECSCUSR，`SCREEN_CURSOR_DEFAULT`）读取 pane/global 选项 `cursor-style` 的整数索引（0..6）直接作为 `Ps`，越界钳到 0（`:2567-2580`）。
  - 回复格式字面量：`input_reply(ictx, 1, "\033P1$r q%d q\033\\", ps);`（`:2586`）→ `ESC P 1 $ r SP q <Ps> SP q ESC \`。
  - 未识别：`input_reply(ictx, 1, "\033P0$r\033\\");`（`:2591`）→ `ESC P 0 $ r ESC \`。
- DECRQM：`input.c:1613-1624`（ANSI，仅 mode 4 IRM），`1626-1696`（private）：
  - `?12`（`:1641-1660`）：若显式 `s->cstyle != DEFAULT` 或 `mode & MODE_CURSOR_BLINKING_SET`，按 `MODE_CURSOR_BLINKING` 报 1/2；否则读选项 `cursor-style`，仅索引 1/3/5 报 1，其余（含 0 default）报 2。
  - 其他已实现 private mode：1,3,6,7,25,47/1047/1049,1000,1002,1003,1004,1005,1006,2004,2026,2031；未知但 `m>0` 报 `n=0`（`:1692-1696`）。回复 `\033[?%d;%d$y`。
- DECSCUSR：`input.c:1850-1858`；`n == 0` 时额外清 `MODE_CURSOR_BLINKING_SET`（3.4 无此步）。无回复。
- OSC 12/112：`input.c:3141-3161` / `3165-3169`；查询 `p == "?"` 时取 `s->ccolour`，`-1` 回退 `s->default_ccolour`，仍为 `-1` 直接返回不回复；回复由 `input_osc_colour_reply`（`:2875-2902`）生成 `\033]12;rgb:rrrr/gggg/bbbb<BEL|ST>`，终结符跟随请求（`ictx->input_end`）。
- 光标样式/颜色机制：`screen.c:205-237`（Ps 0..6 映射到 cstyle + blink 位），`tty.c:744-763`（颜色经 terminfo `Cs`/`Cr` 写外层终端），`tty.c:807-860`（样式经 `Ss`/`Se` 写外层终端）。宿主 `tmux-256color` / `xterm-256color` 的 terminfo：`Ss=\E[%p1%d q`、`Se=\E[2 q`、`Cs=\E]12;%p1%s\007`、`Cr=\E]112\007`（`infocmp -x` 实测）。
- 选项：`options-table.c:336-342` `cursor-style`（choice：default, blinking-block, block, blinking-underline, underline, blinking-bar, bar）；`982-1005` `prompt-cursor-colour`/`prompt-cursor-style`/`prompt-command-cursor-style`（session scope，默认 -1/0/0）；别名 `prompt-cursor-color`（`:272`）。
- 格式变量：`format.c:1741-1756` `cursor_shape`（block/underline/bar/default，只看 `s->cstyle`），`1790-1801` `cursor_blinking`（"1"/"0"，只看 `MODE_CURSOR_BLINKING`），`1213-1227` `cursor_colour`。
- 3.7 的 `input_reply` 带 `add` 参数（`input.c:1153-1175`）：`add=1` 且存在未完成 client 请求时进入队列，由 `input_request_timer_callback`（`input.c:3375-3390`）冲刷；3.4 的 `input_reply(ictx, fmt, ...)` 直接 `bufferevent_write`（3.4 `input.c:1085-1098`）。

### 3. 源码：tmux 3.4（`/fast/scratch/ufotmux/tmux/tmux-3.4`）
- CSI 表无 `{ 'p', "$" }` / `{ 'p', "?$" }`（`input.c:272-314`），枚举中无 `INPUT_CSI_QUERY*`（`input.c:231-268`）；未知 CSI 只 `log_debug`，不回复。
- DCS 分派 `input_dcs_dispatch`（`input.c:2292-2334`）：只处理 sixel 与 `allow-passthrough` 的 `tmux;` 前缀，`DCS $ q ...` 被静默吞掉，无任何回复。
- DECSCUSR：`input.c:1639-1643`（同 `screen_set_cursor_style`，`screen.c:186-218`），无 0 重置额外逻辑，无查询接口。
- OSC 12/112：`input.c:2782-2804` / `2806-2812`；`input_osc_colour_reply` `input.c:2541-2559`，格式同 3.7（差异：3.7 多 `add`/`input_end` 参数）。
- 选项只有 `cursor-style`/`cursor-colour`（`options-table.c:254-267`），`window_pane_default_cursor` 在 `window.c:1662-1671`；无 `prompt-cursor-*`（grep 仅命中无关变量 `c->prompt_cursor`）。
- `format.c` 无 `cursor_shape/cursor_blinking/cursor_colour`（只有 `cursor_flag`、`keypad_cursor_flag`）。

### 4. MEASURED：隔离探针输出（3.4/3.7，`-f /dev/null`，lane scratch socket，detached）
序列与回复（`send` → `recv`，十六进制；3.4 除 OSC 12 外全部为空）：

| case | send | 3.4 recv | 3.7 recv |
|---|---|---|---|
| DECRQSS cursor 默认 | `1b50247120711b5c` | ``（空） | `1b5031247220713020711b5c` |
| DECRQSS SGR (`ESC P $ q m ESC \`) | `1b5024716d1b5c` | `` | `1b503024721b5c` |
| DECRQM ?12 默认 | `1b5b3f31322470` | `` | `1b5b3f31323b322479` |
| DECSCUSR 5 → DECRQSS | `1b5b352071` → `1b50247120711b5c` | `` | `1b5031247220713520711b5c` |
| DECSCUSR 5 → DECRQM ?12 | `1b5b352071` → `1b5b3f31322470` | `` | `1b5b3f31323b312479` |
| DECSCUSR 2 → DECRQSS/DECRQM | `1b5b322071` | `` | `...q2 q` / `?12;2$y` |
| DECSCUSR 0 → DECRQSS/DECRQM | `1b5b302071` | `` | `...q0 q` / `?12;2$y` |
| DECSET ?12h → DECRQM | `1b5b3f313268` | `` | `1b5b3f31323b312479` |
| DECRST ?12l → DECRQM | `1b5b3f31326c` | `` | `1b5b3f31323b322479` |
| `cursor-style=blinking-bar` → DECRQSS/DECRQM | 选项 | `` | `1b5031247220713520711b5c` / `...;1$y` |
| `cursor-style=bar` → DECRQSS/DECRQM | 选项 | `` | `1b5031247220713620711b5c` / `...;2$y` |
| XTVERSION `1b5b3e71` | | `1b503e7c746d757820332e341b5c` (`ESC P > | tmux 3.4 ST`) | `...tmux 3.7...` |
| DSR 6 `1b5b366e` | | `1b5b313b3152` (`ESC [1;1R`) | `1b5b313b3152` |
| OSC 12 ? 默认（无默认色） | `1b5d31323b3f1b5c` | `` | `` |
| OSC 12 set rgb:ff/00/00 → query | `1b5d31323b7267623a66662f30302f30301b5c` | 回复 `1b5d31323b7267623a666666662f303030302f303030301b5c` | 同左 |
| OSC 112 → query | `1b5d3131321b5c` | `` | `` |
| OSC 12 set rgb:00/ff/00; query ST/BEL | — | ST→`...0000/ffff/0000 1b5c`；BEL→`...07` | 同左 |
| OSC 12 set `#123456`；query | — | `1b5d31323b7267623a313231322f333433342f353635361b5c` | 同左 |
| `cursor-colour=red` → OSC 12 ? | option | `1b5d31323b7267623a383038302f303030302f303030301b5c` | 同左 |

关键点：
- DECRQSS 默认真实回复 = `ESC P 1 $ r SP q 0 SP q ESC \`（注意 `SP q` 出现在数字前后，字面匹配 `\033P1$r q%d q\033\\`）；**不是** `ESC P 1 $ r 0 SP q ESC \`。
- `cursor-style=default` 时 DECRQSS 报 `0`，而 DECRQM ?12 报 `2`（源码回退逻辑不同，均为 3.7 实测）。
- OSC 12 查询回复的终结符镜像请求（ST 进 ST 出、BEL 进 BEL 出）；颜色查询输出 4 位十六进制（`rgb:ffff/0000/0000`）。
- `cursor-colour=red` 在 tmux 内部映射为颜色索引再 `colour_force_rgb` 得出 `8080/0000/0000`（预设调色板映射，非标准 X11 `ff0000`）。
- 3.4 与 3.7 的 OSC 12/112 回复逐字节一致；DECRQSS/DECRQM 有/无是唯一协议级差异（另有 DECSCUSR 0 的 blink flag 重置差异）。

## 稳健运行时探针设计（bettermux 可直接实现）
1. **pane 内脚本（推荐，detached 即可）**：
   - 隔离：`export TMPDIR=<lane>/tmp TMUX_TMPDIR=<lane>/tmux`；`tmux -L <unique> -f /dev/null new-session -d -x 80 -y 24 "python3 probe.py out.json"`；结束 `tmux -L <unique> kill-server`（用 trap 保证清理）。
   - pane 程序必须把 stdin 设为 raw（`tty.setraw(fd)`），否则回显/ICANON 会把回复搞乱；tmux 把回复写入 pane PTY master → 只有 pane 进程的 stdin 读到，`capture-pane` 读不到（除非程序自己输出）。
   - 每项查询：先非阻塞排空旧字节，`write(query)`，`select.select([fd],[],[],timeout)` 直到截止或出现终止符（DCS/CSI 用 `ESC \` / `$y` 终结；OSC 用 `ESC \` 或 `0x07`）。超时 250–350ms 足够（实测回复即时）。
   - 负例在 3.4 会吃满超时；用 **哨兵查询** 压缩延迟：把目标查询与 `DSR 6`（`\x1b[6n` → `\x1b[row;colR`）或 XTVERSION（`\x1b[>q`）同一次写入，以哨兵回复为同步点；收到哨兵且无目标回复即判“不支持”。
   - 判定矩阵：`DECRQSS SP q` 有回复且前缀 `ESC P 1 $ r` → 支持（3.6+）；`DECRQSS` 回 `ESC P 0 $ r ESC \` → 有协议但该 query 未实现；两者皆空 → 3.4 类无支持。`DECRQM ?12` 同理（`ESC [ ? 12 ; {1|2} $ y`）。
   - 状态机覆盖测试：`DECSCUSR 5`/`2`/`0`、`DECSET ?12h`/`DECRST ?12l` 后再查 DECRQSS+DECRQM；选项回退用 `tmux set -g cursor-style blinking-bar|bar`（在 pane 内调用同一 socket 的 tmux 即可）；OSC 12 用 set→query→`OSC 112`→query，并分别测 ST/BEL 终结符。
2. **直接 PTY 测试（外层/终端方向）**：用 Python `pty.openpty()` 启动 `tmux -L <sock> attach`，pane 内程序发送 DECSCUSR/OSC 12，读 master 端验证 tmux 向外层终端输出 `Ss`（`\x1b[<Ps> q`）、`Se`（`\x1b[2 q`）、`Cs`（`\x1b]12;rgb:...\x07`）、`Cr`（`\x1b]112\x07`）。适合验证 bettermux 自身作为外层终端时应答 DECRQSS/DECRQM 与呈现光标；不适合替代 pane 内脚本（attach 需要 pty 和 client）。
3. **避免的方案**：`tmux send-keys` 注入查询 + `capture-pane`：回复进入 pane stdin，不会出现在 pane 屏幕；会被 shell/readline 消费。3.7 可用 `tmux display-message -p '#{cursor_shape} #{cursor_blinking} #{cursor_colour}'` 做旁路审计（3.4 无这些格式，不可用）。

## Implications for bettermux
- 能力检测不能只看 `tmux -V`：用协议探测（DECRQSS/DECRQM 回复）判定是否 3.6+，因为 3.4 静默丢弃查询，必须设超时+哨兵；把结果缓存为能力位（`cursor_query: bool`、`decrqm_cursor_blink: bool`、`osc12_query: bool`）。
- 解析器需同时接受：DCS 回复 `ESC P 1 $ r SP q <Ps> SP q ESC \`（按字面匹配 ` q%d q`，不要假设 xterm 的 `<Ps> SP q`）；错误回复 `ESC P 0 $ r ESC \`（无 Pt）；DECRQM 回复 `ESC [ ? <mode> ; <Pm> $ y`，Pm 0=未知/未识别、1=set、2=reset、3/4=永久。
- 3.7 的 DECRQSS 默认将 `cursor-style=default(0)` 报为 `0`，而 DECRQM ?12 报 `2`；若 bettermux 将其归一化为终端光标样式，应把两个查询结果与 `#{cursor_shape}/#{cursor_blinking}` 交叉校验，或直接以 DECRQSS 的 Ps 作为“用户可见样式”来源。
- OSC 12 查询在 3.4/3.7 均可用：回复 `ESC ]12;rgb:rrrr/gggg/bbbb{ST|BEL}`，终结符镜像请求；未设置且无默认色时 **无回复**（不是错误），探针需按“无回复”处理。OSC 112 重置后同样无回复。
- 发送 DECSCUSR 时 3.4 无查询回读路径；bettermux 若管理 pane 光标状态，需要在 3.4 上自行维护影子状态或读取 `cursor-style`/`cursor-colour` 选项。
- `prompt-cursor-*` 是 session 选项且只影响 status prompt 渲染（`status.c:880-888`），不影响 pane 的 DECRQSS/DECRQM 回复；不要在能力检测里依赖它。
- 运行时探针务必隔离 `TMUX_TMPDIR` + 唯一 `-L` socket + `-f /dev/null`，并在 `finally` 里 `kill-server`；lane 实测脚本与 JSON 见 `/fast/scratch/ufotmux/recon-tmp/24-CursorProtocol/`（完成后清理）。

## Open questions
- 3.7 的 DECRQSS 回复 `ESC P 1 $ r SP q <Ps> SP q ESC \` 与 xterm 标准（`<Ps> SP q`）多出一个前置 `SP q`；主流终端模拟器（xterm/kitty/ghostty）是否能解析 tmux 3.7 的这一字面格式，未在本机验证。
- tmux 3.7 对未知 private mode（如 `CSI ? 999 $ p`）按源码回 `CSI ? 999 ; 0 $ y`，但本探针未实测；对 ANSI 非 4 mode 回 `CSI <m> ; 0 $ y`，同样仅 SOURCE。
- 宿主 `tmux 3.8` 的协议行为未单独实测（源码 tarball 在 `/fast/scratch/rosebutton/src-tmux/tmux-3.8.tar.gz`）；按 CHANGES 推断与 3.7 同构，待验证。
- 无 client 附着时 tmux 对 DECRQSS 的回复路径已实测可用；但多 pane 并发查询/队列顺序（3.7 `input_reply` 队列）在高负载下的延迟未测。
