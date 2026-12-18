# 27 — tmux 3.4 vs 3.7 键/绑定差异与键 token 解析

## Verdict
- **MEASURED**：默认绑定总数 3.4=**260**、3.7=**275**、3.8=**308**；表计数：
  `copy-mode 72→75→78`、`copy-mode-vi 87→88→88`、`prefix 85→88→93`、`root 16→24→30`，
  3.8 新增 `move` 表 19 条（3.4/3.7 无 `move` 表）。
- **MEASURED**：3.4→3.7 精确差异 = **+15 / -0 / 23 changed**（其中 **16** 条仅命令插入 `--` 分隔符，
  **7** 条实质变更；另有 **2** 条仅键名拼写变化 `M-C-b/f→C-M-b/f`，canonical 相同）。
  3.7→3.8 = **+34 / -1 / 48 changed**；3.4→3.8 = **+48 / -0 / 51 changed**。
- **MEASURED**：全部 843 行默认绑定、跨三版本 193 个唯一 raw key token、191 个 canonical key，
  经 Bun 1.4.4 调用 `decodeKeyToken`、`parseTmuxKey`（raw 与 decoded）、`canonicalizeKey(list)`、
  `parseListKeysCompat` 全部 **0 失败 / 0 error**；compat 的 key/canonical 与独立扫描完全一致。
- **MEASURED**：有效键名表规模 3.4=**440**（50 显式 + 65 鼠标基名×6 后缀）、3.7=**1314**
  （79 显式 + 65×19）、3.8=**1379**（79 显式 + 65×20）。3.7 相对 3.4 新增 29 个 C0 方括号名
  `[NUL]`…`[US]`，鼠标位置后缀 6→19（新增 Scrollbar*/Control0..9），3.8 再加 `Empty`（+65 名）。
  3.7 与 3.8 的 `key-string.c` 除文件头外完全相同。
- **MEASURED + SOURCE**：3.4 保留旧的 Ctrl 规范化：`C-[`/`^[`→`Escape`、`C-@`/`^@`→`C-Space`、
  `0x00`→`C-Space`、修饰键打印序 `M-C-b`/`M-S-C-b`；3.7/3.8 改为 `C-[`、`C-@`、`[NUL]`、
  `C-M-b`/`C-M-S-b`。`User` 范围 3.4 为 0..999，3.7/3.8 为 0..1000，但 `User1000` 打印被
  `char tmp[8]` 截断成 `User100`（有损往返）；`User1001` 三版本均拒绝。
- **MEASURED**：3.7 `list-keys` 新格式实现有单条输出缺陷：`n == 1` 时走
  `status_message_set(tc, …)`，无 client 的 CLI 下 stdout 为空（rc=0）；3.8 已修复。
- **MEASURED**：rosebutton 解析器实现的是 3.8 键名全集，能解析三版本全部键名（0 失败），
  因而在 3.4 上会接受 3.4 实际拒绝的名字（`[NUL]`、`MouseDown1ScrollbarUp`/`Control*`、
  `User1000` 等），bettermux 必须按 tmux 版本做能力门控。
- 本轮未安装或更新任何工具；所有 tmux 探测使用 lane 内 `TMUX_TMPDIR` + 唯一 `-L` socket +
  `-f /dev/null`，已 kill，无残留 server/socket（仅清理了 lane socket 文件）。

## Evidence
### 1. 输入与复现命令
- 版本与哈希：
  - 3.4：`/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux` → `tmux 3.4`；探测文件
    `/fast/scratch/ufotmux/probe/keys-3.4.txt`（260 行，sha256 `3c485991…1a41`）。
  - 3.7：`/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux` → `tmux 3.7`；探测文件
    `/fast/scratch/ufotmux/probe/keys-3.7.txt`（275 行，sha256 `31775d48…f4c`）。
  - 3.8（host）：`/usr/bin/tmux` → `tmux 3.8`；本轮新测 `keys-3.8.txt`（308 行，sha256 `f6df4027…e9784c`）。
- 复现：`TMUX_TMPDIR=$LANE/tmux /usr/bin/tmux -L lane27 -f /dev/null list-keys > keys-3.8.txt`；
  用 3.4/3.7 二进制在隔离 socket 重跑 `list-keys`，`cmp` 结果与 probe 文件逐字节一致
  （`keys-3.4 fresh == probe`、`keys-3.7 fresh == probe`）。
- 解析脚本与产物（lane scratch `/fast/scratch/ufotmux/recon-tmp/27-key-token-diff-34-37/`）：
  - `analyze.ts` → `analysis.json`（全部绑定、tokens、逐条差异）、`summary.json`；
  - `keys-{3.4,3.7,3.8}.sorted.tsv`（按 table+canonical key 排序的规范化列表，260/275/308 行）；
  - `check_misc.ts`、`keynames_check.ts`、`probe_keys.sh` → `probe_keys.tsv`（156 行二进制实测）；
  - 解析器路径：`/home/vgpnk/Projects/rosebutton/src/dict/tmux.ts:61`（`parseTmuxKey`）、
    `:135`（`formatTmuxKey`）、`/home/vgpnk/Projects/rosebutton/src/data/tmux/key-names.ts:15,109,140`
    （`TMUX_KEY_NAMES`/`TMUX_MOUSE_BASES`/`TMUX_MOUSE_NAMES`）；`/home/vgpnk/Projects/rosebutton-agent/src/keys/compat.ts:67,220,308`
    （`decodeKeyToken`/`canonicalizeKey`/`parseListKeysCompat`）。两文件未被 zeroed，可正常加载。

### 2. 每表计数与 3.4→3.7 精确差异（MEASURED）
| table | 3.4 | 3.7 | 3.8 | 3.4→3.7 (+/−/Δcmd) | 3.7→3.8 (+/−/Δcmd) |
|---|---:|---:|---:|---:|---:|
| copy-mode | 72 | 75 | 78 | +3 / 0 / 7 | +3 / 0 / 17 |
| copy-mode-vi | 87 | 88 | 88 | +1 / 0 / 9 | 0 / 0 / 17 |
| move | 0 | 0 | 19 | 0 / 0 / 0 | +19 / 0 / 0 |
| prefix | 85 | 88 | 93 | +3 / 0 / 1 | +5 / 0 / 9 |
| root | 16 | 24 | 30 | +8 / 0 / 6 | +7 / −1 / 5 |
| **total** | **260** | **275** | **308** | **+15 / 0 / 23** | **+34 / −1 / 48** |

3.4→3.7 **新增 15 条**（`table | key | command`）：
- `copy-mode | M-l | send-keys -X cursor-centre-horizontal`
- `copy-mode | C-[ | send-keys -X cancel`
- `copy-mode | C-l | send-keys -X recentre-top-bottom`
- `copy-mode-vi | C-[ | send-keys -X clear-selection`
- `prefix | * | new-pane`
- `prefix | M-6 | select-layout main-horizontal-mirrored`
- `prefix | M-7 | select-layout main-vertical-mirrored`
- `root | MouseDown1Border | select-pane -M`
- `root | MouseDown1ScrollbarUp | if-shell -F -t = "#{pane_in_mode}" { send-keys -X page-up } { copy-mode -u }`
- `root | MouseDown1ScrollbarDown | if-shell -F -t = "#{pane_in_mode}" { send-keys -X page-down } { copy-mode -d }`
- `root | MouseDown1Control8 | resize-pane -Z`
- `root | MouseDown1Control9 | display-menu -O -T "Kill pane #{pane_index}?" -t = -x M -y M Yes y { kill-pane -t = } No n {  }`
- `root | MouseDrag1ScrollbarSlider | if-shell -F -t = "#{pane_in_mode}" { send-keys -X scroll-to-mouse } { copy-mode -S }`
- `root | C-MouseDown1Pane | swap-pane -s @`
- `root | C-MouseDown1Status | swap-window -t @`

3.4→3.7 **移除 0 条**；**changed 23 条**：
- **仅 `--` 分隔符（16 条）**：
  - copy-mode 7：`C-r, C-s, F, T, f, g, t`（`send-keys -X <action> "%%"` → `<action> -- "%%"`）；
  - copy-mode-vi 7：`/, :, ?, F, T, f, t`（同上）+ `#`, `*` 2 条（`send-keys -FX search-{backward,forward} "#{copy_cursor_word}"`
    → `... -- "#{copy_cursor_word}"`）。
- **实质变更（7 条，完整原文见 `analysis.json` `diffs["3.4->3.7"].changedSubstantive`）**：
  - `prefix >`：display-menu 增加 `Paste` 项（条件 `#{&&:#{buffer_size},#{!:#{pane_in_mode}}}`，调用 `paste-buffer`），
    `search-backward` 增加 `--`，部分菜单项增加 `pane_floating_flag` 守卫；
  - `root MouseDown1Status`：`select-window -t =` → `switch-client -t =`；
  - `root MouseDown3Pane`：菜单同 `prefix >`（Paste、`--`、`pane_floating_flag` 守卫）；
  - `root MouseDown3StatusLeft`：`Rename` 菜单键 `n`→`r`，新增 `Detach d { detach-client }`；
  - `root WheelUpPane`：条件 `#{||:#{pane_in_mode},#{mouse_any_flag}}` 增加 `#{alternate_on}`；
  - `root M-MouseDown3Pane`：菜单同 `root MouseDown3Pane`；
  - `root M-MouseDown3StatusLeft`：同 `MouseDown3StatusLeft`（`Rename n`→`r`，新增 `Detach d`）。
- **仅 raw key 拼写变化（canonical 相同，2 条）**：copy-mode `M-C-b→C-M-b`、`M-C-f→C-M-f`
  （3.4 `decoded!=canonical` 仅此 2 条；3.7/3.8 为 0）。
- repeat(-r) 数量三版本均 17，3.4→3.7 无 repeat/note 标志变化。

3.7→3.8 **概况**（MEASURED）：
- 新增 34：copy-mode 3（`L` line-numbers-toggle、`C-M-Up` previous-prompt、`C-M-Down` next-prompt）；
  copy-mode-vi 0；`move` 新表 19（`, . 0 1 2 3 4 Up Down Left Right M-1..M-4 M-Up M-Down M-Left M-Right`，
  命令围绕 `move-pane -P …` 与 `resize-pane`）；prefix 5（`Tab`, `@`, `T`, `g`, `BTab`，含
  `new-pane`/`switch-client -T move`/join-break pane）；root 7（`MouseDown1Control7`,
  `MouseDown3Empty`, `M-MouseDown3Empty`, `M-MouseDrag1Pane`, `M-MouseDrag1Border`,
  `C-MouseDrag1Pane`, `C-MouseDrag1Empty`）。
- 移除 1：`root C-MouseDown1Pane`（`swap-pane -s @`）。
- changed 48（copy-mode 17、copy-mode-vi 17、prefix 9、root 5）：主要是 `command-prompt` 参数合并/变化
  （`-1→-1P`、`-N→-NP`、`-i→-Pi`，prefix `\'` 去掉 `-T window-target`，`.` 去掉 `-T target`）、
  `refresh-from-pane→refresh-now`、浮动窗格 resize 分支、菜单新增行号/刷新项、
  `MouseDown1Border` 从 `select-pane -M`→`select-pane -t =`、`MouseDown3StatusLeft` 改为 `run-shell -C` 循环菜单。

### 3. 键 token 解析结果（Bun 1.4.4，MEASURED）
- 绑定/唯一 token：3.4 260 条 / 168 token；3.7 275 条 / 179 token；3.8 308 条 / 190 token；
  三版本并集 193 raw token / 191 canonical key。
- 解析失败统计（三版本均为 0）：`decodeKeyToken=null` 0；`parseTmuxKey(raw)=null` 0；
  `parseTmuxKey(decoded)=null` 0；`canonicalizeKey(list)=null` 0；`parseListKeysCompat` error 0；
  compat key 与 decoded 不一致 0；compat canonical 与独立计算不一致 0。
- 三版本共有的转义/引号 key token：`"M-{"`, `"M-}"`, `\"`, `\#`, `\$`, `\%`, `\'`, `\;`, `\{`, `\}`, `\~`
  → `decodeKeyToken` 均得字面字符（`M-{`/`M-}`/`"`/`#`/…），canonical 与 decoded 相同。
- 重要边界：
  - `parseTmuxKey(raw)` 不解析八进制/Unicode 转义：`\177` / `\u0041` / `\U0001F600` 直接传
    `parseTmuxKey` 均返回 null（`unescapeKeyString` 只去反斜杠），必须先 `decodeKeyToken`
    → `0x7f`(DEL) / `A` / `😀`，之后 `parseTmuxKey` 成功；
  - `canonicalizeKey` 的 `list` 模式接收 **decoded** 字符串；对 raw `\#` 直接调用返回 null，
    对 decoded `#` 返回 `#`（`compat.ts:220-266` 会为字面反斜杠再转义）；
  - `parseTmuxKey("0x20")` base 为 named Space、format `Space`，但 `canonicalizeKey(list)` 返回 `0x20`；
    `parseTmuxKey("0x7f")` format `C-?`，canonical 返回 `0x7f`；`Space`/`C-?` 保持各自独立身份；
  - sentinel：`parseTmuxKey` 接受 `None`/`Any`/`Unknown`；`canonicalizeKey` 仅 list 模式放行 `Any`，
    `user`/`list` 拒绝 `None`/`Unknown`；三版本 `bind-key` 均拒绝 `None`/`Unknown`/`F13`/`[ESC]`/`User1001`。

### 4. 版本相关键名/别名（SOURCE + 二进制实测 `probe_keys.tsv`）
- 表规模与名字来源：
  - 3.4 `key-string.c:33`：50 个显式名 + 65 个鼠标基名 × 6 后缀 = 440。`tmux.h:185` 的
    `KEYC_MOUSE_STRING` 后缀：`Pane, Status, StatusLeft, StatusRight, StatusDefault, Border`。
  - 3.7 `key-string.c:34`：79 显式（+29 C0 名）+ 65 × 19 = 1314。`tmux.h:269` 宏在 3.4 六后缀外新增
    `ScrollbarUp, ScrollbarSlider, ScrollbarDown, Control0, Control1, Control2, Control3, Control4, Control5, Control6, Control7, Control8, Control9`。
  - 3.8：79 显式 + 65 × 20 = 1379；`tmux.h:277` 宏再增 `Empty`（65 个 `*Empty` 键名）；3.7→3.8
    `key-string.c` 仅首行注释不同（`diff -u` 无其他 hunk）。
  - 29 个 3.7 新增显式 C0 名：`[NUL] [SOH] [STX] [ETX] [EOT] [ENQ] [ASC] [BEL] [BS] [LF] [VT] [FF] [SO] [SI] [DLE] [DC1] [DC2] [DC3] [DC4] [NAK] [SYN] [ETB] [CAN] [EM] [SUB] [FS] [GS] [RS] [US]`
    （`Tab`/`Enter`/`Escape` 保留并移入 C0 枚举段；不存在 `[ESC]`，三版本均 ERR）。
  - 相对 3.4 的新增键名数：3.7 874（29 + 65×13），3.8 vs 3.7 65，3.8 vs 3.4 939。
  - rosebutton `key-names.ts` 使用 3.8 的 20 后缀（`TMUX_MOUSE_BASES` 65 基名，`TMUX_MOUSE_NAMES` 1300 个，
    见 `rosebutton/src/dict/tmux.test.ts:12`）；对三版本 440/1314/1379 个表名 `parseTmuxKey` 0 失败。
- 二进制实测差异（`bind-key -T probe <key>` 后 `list-keys` 的打印；ERR=unknown key）：
  | 输入 | 3.4 | 3.7 | 3.8 |
  |---|---|---|---|
  | `C-[` / `^[` | `Escape` | `C-[` | `C-[` |
  | `C-@` / `^@` | `C-Space` | `C-@` | `C-@` |
  | `0x00` | `C-Space` | `[NUL]` | `[NUL]` |
  | `[NUL]` / `[LF]` / `[US]` | ERR | 同名 | 同名 |
  | `User1000` | ERR | `User100` | `User100` |
  | `M-C-b` / `C-M-b` | `M-C-b` | `C-M-b` | `C-M-b` |
  | `C-M-S-b` / `S-M-C-b` | `M-S-C-b` | `C-M-S-b` | `C-M-S-b` |
  | `MouseDown1ScrollbarUp` / `MouseDown1Control0` | ERR | 同名 | 同名 |
  | `MouseDown1Empty` / `MouseDrag1Empty` | ERR | ERR | 同名 |
  | `MouseDown1Border` / `MouseDown1StatusDefault` | 同名 | 同名 | 同名 |
  | `ReportDarkTheme` / `ReportLightTheme` | ERR | ERR | ERR |
  | `0x20` / `0x7f` / `C-?` / `Space` / `0x09` / `0x1b` / `Insert` / `Delete` / `PageDown` / `PgDn` / `PageUp` / `PgUp` / `Any` | `" "` / `\177` / `C-?` / `Space` / `Tab` / `Escape` / `IC` / `DC` / `NPage` / `NPage` / `PPage` / `PPage` / `Any` | 同 3.4 | 同 3.4 |
- 源码依据：3.4 `key-string.c:169` `user < KEYC_NUSER`、`:209` `other` 字符串、`:284` 标准 Ctrl 转换、
  `:327` `Display C-@ as C-Space`、`:331` 修饰键输出顺序；3.7 `key-string.c:205` `user <= KEYC_NUSER`、
  `:282` 短 `^X` Ctrl 分支、`:331` `char tmp[8]`（导致 `User1000`→`User100` 截断）、
  `:386,390` `ReportDarkTheme`/`ReportLightTheme`（仅打印分支，`key_string_lookup_string` 无此名）、
  `:421` `KEYC_IS_USER`。`KEYC_NUSER=1000` 三版本一致。
- 3.7 `list-keys` 单条输出缺陷（MEASURED + SOURCE）：3.7 `cmd-list-keys.c:240` 为
  `if ((single && tc != NULL) || n == 1) status_message_set(tc, …)`；无 client 的 CLI 下
  `list-keys -T p1` 在表内仅 1 条绑定时 rc=0 但 stdout 为空（实测），加第二条绑定或全量 `list-keys`
  才正常打印；3.8 `cmd-list-keys.c:245` 改为 `if (single && tc != NULL && (~tc->flags & CLIENT_CONTROL))`
  后单条也走 `cmdq_print`。

## Implications for bettermux
- **版本门控键名**：内置键名表不要只用 3.8 全集；按 detected tmux 版本限制：
  3.4 无 29 个 `[NUL]`…`[US]` 名、无 Scrollbar*/Control* 鼠标后缀（仅 6 后缀）；
  3.7 无 `Empty` 后缀；3.4 拒绝 `User1000`（接受 0..999）。生成或校验配置时对未知键先报
  version-specific 错误，而不是依赖 rosebutton 的 3.8 宽松解析。
- **版本化 canonical/打印**：canonical lookup 身份用 rosebutton 的 `C-`/`M-`/`S-` + base 形式即可跨版本匹配
  （3.4 `M-C-b` 与 3.7 `C-M-b` 都映射 `C-M-b`）；但若 bettermux 回写/显示默认绑定，必须按目标版本输出：
  3.4 输出 `M-C-b`/`M-S-C-b`/`Escape`/`C-Space`，3.7+ 输出 `C-M-b`/`C-M-S-b`/`C-[`/`C-@`/`[NUL]`。
  `User1000` 在 3.7/3.8 存在 `list-keys` 截断 `User100` 的有损往返，避免依赖它做稳定标识。
- **解析管线**：对 `list-keys` 或配置 token 一律先 `decodeKeyToken` 再 `parseTmuxKey` / `canonicalizeKey`；
  不要直接把含八进制/Unicode 转义的 raw 字符串交给 `parseTmuxKey`（`\177` 等会失败）。
  保留 `0x20`/`0x7f` 与 `Space`/`C-?` 的 distinct canonical（compat 已实现）。
- **默认绑定差异建模**：3.4 与 3.7 不是简单子集（3.7 改写了 16 条命令加 `--`、7 条语义变化、
  新增 15 条、2 条键名拼写变化）；bettermux 若要对比/迁移用户配置，应以 canonical key 对齐后比较
  command 文本，并容忍 `send-keys -X … --` 与无 `--` 的语义等价差异，避免把 3.7 默认绑定误判为冲突。
  3.8 另有 `move` 表、`Empty` 鼠标键、`pane_floating_flag` 相关浮动窗格命令差异。
- **探测陷阱**：在 3.7 上不要用 `list-keys -T <临时表>` 仅绑定 1 个键来探测键名（无输出）；
  方案 A：同时绑一个 dummy 键；方案 B：用全量 `list-keys` 再本地筛选；或直接检测版本后用
  `bind-key` 退出码/错误消息。3.8 已修复该问题但保留 version check 更稳。
- **版本识别**：`tmux -V` 可直接区分 3.4/3.7/3.8；若需运行时能力探测，优先检查键名/表格存在性
  （如 `list-keys` 含 `move` 表、键名含 `Empty`/`[NUL]`）而不是假设 3.7 与 3.8 一致。

## Open questions
- 未检查 tmux 3.5/3.6 源码/二进制：C0 方括号名、鼠标 Scrollbar/Control 别名、User1000 上限与
  `list-keys` 单条 bug 究竟在哪个 minor 引入，需 git 历史或额外构建确认。
- 3.4 与 3.7 内部 key_code 表示差异（3.4 将 Ctrl+字母折叠成 C0 控制码并清 `KEYC_CTRL`，
  3.7+ 保留修饰位）是否影响 `send-keys`/终端输入编码或 server 协议，本轮只验证到 `bind-key`/`list-keys` 字符串层。
- 3.7 `list-keys` `n==1` 走 `status_message_set` 在真实交互 client/control mode 下的可见行为未测
  （本轮为 detached 无 client CLI）。
- 3.8 `Empty` 鼠标位置与 `MouseDown3Empty` 等默认绑定在真实鼠标事件下的触发语义未实测（无鼠标输入环境）。
