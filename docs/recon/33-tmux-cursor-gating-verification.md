# 33 — tmux 光标能力门控验证（3.4 / 3.7 / 3.8）

验证对象：父级对 tmux 光标协议/选项能力门控的修复与测量产物（worktree
`/home/vgpnk/Projects/ufotmux/.tower/showcase-wt/inst-01`，branch `ufo/showcase-inst-01`）。
本文件只记录在本机实测的结果；除本文件与 lane scratch
`/fast/scratch/ufotmux/instances/inst-01/` 外未写其它路径，未执行 git commit。

测试矩阵（3 个二进制）：

| 版本 | 路径 | `-V` 原始输出 |
|---|---|---|
| 3.4 | `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux` | `tmux 3.4` |
| 3.7 | `/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux` | `tmux 3.7` |
| 3.8 | `/usr/bin/tmux` | `tmux 3.8` |

## Verdict

- **MEASURED**：完整测试集通过：`bun test tests/tmux.test.ts tests/bootstrap.test.ts tests/integration.test.ts`
  退出码 `0`，**58 pass / 0 fail**，634 个 `expect()`，耗时 2.13s。
- **MEASURED**：`verify-all` 通过：`bun scripts/verify-all.ts` 退出码 `0`，**52/52 checks passed**。
  3 个版本各自 6 项 live 检查（`fixtures-match`、`cleaned`、`cursor`、`dictionary`、`config-options-valid`、
  `apply`）全部 PASS，fixture 侧 `cursor-absent` / `cursor-present` / `full` 与 `config-gated` /
  `config-options-valid` 全部 PASS。
- **MEASURED**：live 原始探针与已提交 fixture 逐字段一致（`verify-all` 的
  `live-3.4/3.7/3.8-fixtures-match` 均 PASS；只对宿主环境敏感的 `default-shell`、`editor` 作了归一化）。
- **MEASURED**：光标协议只存在于 3.7/3.8。3.4 的 DECRQSS (`ESC P $ q SP q ESC \`) 与 DECRQM ?12
  (`CSI ? 12 $ p`) 回复均为空串；3.7 与 3.8 均回复
  DECRQSS `1b5031247220713020711b5c`（`ESC P 1 $ r SP q 0 SP q ESC \`）与
  DECRQM `1b5b3f31323b322479`（`ESC [ ? 12 ; 2 $ y`，steady）。
- **MEASURED**：`prompt-cursor-*` 选项 3.4 没有、3.7 有、3.8 有；`prompt-command-cursor-colour`
  只有 3.8 有（3.7 缺）。`floating_panes`（`new-pane` 命令）与 `copy-mode-line-numbers` 3.4 无、3.7/3.8 有；
  `move` 表仅 3.8 有（19 条绑定）；`mouse` 默认仅 3.8 为 `on`。
- **MEASURED**：showcase 配置门控符合预期：3.4 有 **0** 条 `prompt-*`；3.7 有 3 条 `prompt-*`
  （其中 2 条 `prompt-cursor-*`、1 条 `prompt-command-cursor-style`），`prompt-command-cursor-colour` 为 **0**；
  3.8 有 4 条 `prompt-*`，含 1 条 `prompt-command-cursor-colour`。用当前 CLI 重新生成的配置与
  `out/showcase/cli/bettermux-{3.4,3.7,3.8}.conf` 逐字节相同。
- **SOURCE**：探针通过 detached pane 内 `python3` 脚本发 DECRQSS/DECRQM，3.4 无回复时依赖 0.35s/查询的
  超时退出（`src/tmux/probe.ts:33-82`）；python3 缺失时探针显式失败而不是静默把 cursor facets 判为 false
  （`src/tmux/probe.ts:317-319`）。能力 facets 由原始数据推导而非版本字符串
  （`src/tmux/capabilities.ts:272-278,310-340,342-376`），选项门控由 facet 决定
  （`src/tmux/options.ts:69-114`）。

## Evidence

### 1. 测试套件（MEASURED）

```text
$ BETTERMUX_TEST_TMPDIR=/fast/scratch/ufotmux/instances/inst-01/tmp \
    bun test tests/tmux.test.ts tests/bootstrap.test.ts tests/integration.test.ts
bun test v1.4.4 (38afee6c8)

 58 pass
 0 fail
 634 expect() calls
Ran 58 tests across 3 files. [2.13s]
EXIT=0
```

覆盖点（来自 `tests/tmux.test.ts`、`tests/integration.test.ts`）：
- fixture 3.4/3.7/3.8 的全部 11 个 facet 期望、选项数量（session 56/68/66，window 55/74/84，server 25/32/54）、
  commands 数量（90/91/92）、bindings 数量（260/275/308）与 tables 分布。
- 光标回复解析：空 hex、有效 DECRQSS（`cursorStyle` 0/2/5）、`ESC P 0 $ r` 错误回复、截断/非 hex、
  DECRQM 1/2/3/4 状态映射（3/4 分别归为 blink/steady，未知状态 `0` 使 `replied=true` 但 `blink=null`，
  facet 为 false）。
- `gateOptionLines`：3.4 只发 2 行 cursor 选项并 skip 4 个 prompt 选项；3.7 发 5 行选项并仅 skip
  `prompt-command-cursor-colour`；3.8 发 6 行选项且无 skip；非法样式/颜色被拒绝而非发出非法选项。
- live probe：3.4/3.7/3.8 均检查 `cleaned === true`、raw 与 fixture 一致、临时目录无残留；集成测试还执行
  `applyConfigToServer` 并确认 server/socket 清理。
- CLI smoke：`probe --fixture 3.7 --json`、`bootstrap --fixture 3.4 --out ... --json`、文本输出只出现一次
  `tmux` 等。

### 2. 端到端校验 `verify-all`（MEASURED）

```text
$ BETTERMUX_VERIFY_TMPDIR=/fast/scratch/ufotmux/instances/inst-01/tmp \
    bun scripts/verify-all.ts
EXIT=0
...
52/52 checks passed
```

关键检查原文（节选）：

```text
PASS fixture-3.4-cursor-absent: no cursor replies and no prompt-cursor options
PASS fixture-3.4-config-options-valid: 6 set -g option names valid and unique
PASS fixture-3.4-config-gated: cursor lines present; prompt-cursor and prompt-command-cursor absent
PASS fixture-3.7-cursor-present: decrqss=1b5031247220713020711b5c decrqm=1b5b3f31323b322479
PASS fixture-3.7-config-options-valid: 9 set -g option names valid and unique
PASS fixture-3.7-config-gated: prompt-cursor-* on, prompt-command-cursor-colour off
PASS fixture-3.8-full: all 3.8-only facets present
PASS fixture-3.8-config-options-valid: 10 set -g option names valid and unique
PASS fixture-3.8-config-gated: prompt-command-cursor-* on
PASS live-3.4-fixtures-match: live raw probe matches committed fixture (env-sensitive defaults normalized)
PASS live-3.4-cleaned: probe cleaned its isolated server, socket and temp dir
PASS live-3.4-cursor: decrqss="" decrqm=""
PASS live-3.4-dictionary: 260 bindings, errors=0, issues=0
PASS live-3.4-config-options-valid: 6 set -g option names valid and unique
PASS live-3.4-apply: ok=true applied=11 errors=none
PASS live-3.7-fixtures-match: live raw probe matches committed fixture (env-sensitive defaults normalized)
PASS live-3.7-cleaned: probe cleaned its isolated server, socket and temp dir
PASS live-3.7-cursor: decrqss="1b5031247220713020711b5c" decrqm="1b5b3f31323b322479"
PASS live-3.7-dictionary: 275 bindings, errors=0, issues=0
PASS live-3.7-config-options-valid: 9 set -g option names valid and unique
PASS live-3.7-apply: ok=true applied=11 errors=none
PASS live-3.8-fixtures-match: live raw probe matches committed fixture (env-sensitive defaults normalized)
PASS live-3.8-cleaned: probe cleaned its isolated server, socket and temp dir
PASS live-3.8-cursor: decrqss="1b5031247220713020711b5c" decrqm="1b5b3f31323b322479"
PASS live-3.8-dictionary: 308 bindings, errors=0, issues=0
PASS live-3.8-config-options-valid: 10 set -g option names valid and unique
PASS live-3.8-apply: ok=true applied=11 errors=none
```

（完整 52 项同时写入 `out/verify-all.json`；其余 spatial / omegag / image / autoresearch 检查也全部 PASS，
不在本主题内展开。）

### 3. `probe --fixture` 原始测量（MEASURED）

对每个版本执行（退出码均为 0）：

```text
$ bun bin/bettermux.ts probe --fixture 3.4 --json
$ bun bin/bettermux.ts probe --fixture 3.7 --json
$ bun bin/bettermux.ts probe --fixture 3.8 --json
```

汇总（JSON 字段直接提取；hex 均为小写，3.4 为空串）：

| 项目 | 3.4 | 3.7 | 3.8 |
|---|---|---|---|
| `tmux.version.raw` | `tmux 3.4` | `tmux 3.7` | `tmux 3.8` |
| `probes.decrqss.replyHex` | `""` | `1b5031247220713020711b5c` | `1b5031247220713020711b5c` |
| DECRQSS 解码 | 无回复 | `ESC P 1 $ r SP q 0 SP q ESC \` | 同左 |
| `probes.decrqss` (replied / cursorStyle) | `false` / `null` | `true` / `0` | `true` / `0` |
| `probes.decrqm12.replyHex` | `""` | `1b5b3f31323b322479` | `1b5b3f31323b322479` |
| DECRQM 解码 | 无回复 | `ESC [ ? 12 ; 2 $ y` (steady) | 同左 |
| `probes.decrqm12` (replied / blink) | `false` / `null` | `true` / `steady` | `true` / `steady` |
| `prompt-*` session 选项 | 无 | `prompt-cursor-colour`, `prompt-cursor-style`, `prompt-command-cursor-style` | 上述 3 项 + `prompt-command-cursor-colour` |
| `prompt_cursor_options` facet | false | true | true |
| `prompt_command_cursor_colour` facet | false | false | true |
| `floating_panes`（`new-pane`） | false | true | true |
| `copy_mode_line_numbers` | false | true | true |
| `move_table` | false | false | true |
| `dictionary.bindings` | 260 | 275 | 308 |
| `dictionary.tables`（绑定数） | `copy-mode:72, copy-mode-vi:87, prefix:85, root:16` | `copy-mode:75, copy-mode-vi:88, prefix:88, root:24` | `copy-mode:78, copy-mode-vi:88, move:19, prefix:93, root:30` |
| `commands` 数 | 90 | 91 | 92 |
| `mouse_default_on`（默认值） | false (`mouse off`) | false (`mouse off`) | true (`mouse on`) |
| session / window / server 选项数 | 56 / 55 / 25 | 68 / 74 / 32 | 66 / 84 / 54 |
| `bindingErrors` / `issueCount` | 0 / 0 | 0 / 0 | 0 / 0 |

对应的 fixture 侧直接观测：

```text
# src/fixtures/tmux/{3.4,3.7,3.8}/cursor.json
3.4: {"decrqssReplyHex": "", "decrqm12ReplyHex": ""}
3.7: {"decrqssReplyHex": "1b5031247220713020711b5c", "decrqm12ReplyHex": "1b5b3f31323b322479"}
3.8: {"decrqssReplyHex": "1b5031247220713020711b5c", "decrqm12ReplyHex": "1b5b3f31323b322479"}

# src/fixtures/tmux/*/options-global.txt 与 *-window.txt / commands.txt
3.4: 无 prompt 行；mouse off (options-global.txt:21)；无 copy-mode-line-numbers；commands.txt 无 new-pane；keys.txt 无 -T move
3.7: prompt-cursor-colour none (:49)；prompt-cursor-style default (:50)；prompt-command-cursor-style default (:51)；
     mouse off (options-global.txt:24)；copy-mode-line-numbers off (options-window.txt:28)；
     new-pane (newp) [..] (commands.txt:45)；keys.txt 无 -T move
3.8: prompt-cursor-colour '' (:46)；prompt-command-cursor-colour '' (:47)；prompt-cursor-style default (:48)；
     prompt-command-cursor-style default (:49)；mouse on (options-global.txt:21)；
     copy-mode-line-numbers off (options-window.txt:34)；new-pane (newp) [..] (commands.txt:45)；
     keys.txt 含 19 条 -T move 绑定
```

`new-pane` 在 3.7/3.8 的 `commands.txt` 中位于第 45 行，在 3.4 的 `commands.txt` 中 grep 无匹配；3.4 出现
`-T search` / `-T target` / `-T window-target` 字样只来自命令参数文本（如 `command-prompt ... -T search`），
不是键表；`dictionary.tables` 中 3.4 仅 4 个表、3.7 仅 4 个表、3.8 为 5 个表（含 `move:19`）。

### 4. Showcase 配置门控（MEASURED）

真实配置输出 `out/showcase/cli/bettermux-{3.4,3.7,3.8}.conf` 的计数命令与结果：

```text
$ for v in 3.4 3.7 3.8; do
    echo "$v prompt-*=$(grep -cE '^set -g prompt-' out/showcase/cli/bettermux-$v.conf) \
prompt-cursor-*=$(grep -cE '^set -g prompt-cursor-' out/showcase/cli/bettermux-$v.conf) \
prompt-command-cursor-colour=$(grep -cE '^set -g prompt-command-cursor-colour ' out/showcase/cli/bettermux-$v.conf) \
cursor-*=$(grep -cE '^set -g cursor-' out/showcase/cli/bettermux-$v.conf)"
  done
3.4 prompt-*=0 prompt-cursor-*=0 prompt-command-cursor-colour=0 cursor-*=2
3.7 prompt-*=3 prompt-cursor-*=2 prompt-command-cursor-colour=0 cursor-*=2
3.8 prompt-*=4 prompt-cursor-*=2 prompt-command-cursor-colour=1 cursor-*=2
```

各版本相关的原文行：

```text
# bettermux-3.4.conf
2:# cursor: query=no cursorStyle=none blinkQuery=no blink=none
8:set -g cursor-colour "#78bcff"
9:set -g cursor-style block
（没有任何 prompt-* 行）

# bettermux-3.7.conf
2:# cursor: query=yes cursorStyle=0 blinkQuery=yes blink=steady
4:set -g prompt-command-cursor-style block
10:set -g cursor-colour "#78bcff"
11:set -g cursor-style block
12:set -g prompt-cursor-style block
13:set -g prompt-cursor-colour "#78bcff"
（无 prompt-command-cursor-colour）

# bettermux-3.8.conf
2:# cursor: query=yes cursorStyle=0 blinkQuery=yes blink=steady
4:set -g prompt-command-cursor-style block
10:set -g cursor-colour "#78bcff"
11:set -g cursor-style block
12:set -g prompt-cursor-style block
13:set -g prompt-cursor-colour "#78bcff"
14:set -g prompt-command-cursor-colour "#78bcff"
```

用 CLI 现场重新生成并与 showcase 文件比对（输出写到 lane scratch）：

```text
$ for v in 3.4 3.7 3.8; do
    bun bin/bettermux.ts bootstrap --fixture $v --color "#1e90ff" \
      --out /fast/scratch/ufotmux/instances/inst-01/regen/bettermux-$v.conf --json \
      > /fast/scratch/ufotmux/instances/inst-01/regen/boot-$v.json
    diff -u out/showcase/cli/bettermux-$v.conf \
      /fast/scratch/ufotmux/instances/inst-01/regen/bettermux-$v.conf
  done
3.4: identical; ok=true lines=23 conflicts=0
     skipped=prompt-cursor-style,prompt-command-cursor-style,prompt-cursor-colour,prompt-command-cursor-colour
3.7: identical; ok=true lines=27 conflicts=0
     skipped=prompt-command-cursor-colour
3.8: identical; ok=true lines=28 conflicts=0
     skipped=（空）
```

### 5. 源码核对（SOURCE，均为当前 worktree 行号）

- `src/tmux/probe.ts:33-82`：`CURSOR_SCRIPT` 在 pane 内 `tty.setraw(stdin)` 后依次发送
  `\x1bP$q q\x1b\\`（DECRQSS cursor）与 `\x1b[?12$p`（DECRQM private ?12），每条 `read_reply` 最多等 0.35s，
  将两条回复的 hex 逐行写入文件。
- `src/tmux/probe.ts:229-290`：`TMUX_TMPDIR` 路径长度上限 90 字节、socket 路径上限 107 字节；临时目录名
  `t-<suffix>`、socket 名 `b-<suffix>`，隔离环境删除 `TMUX`/`TMUX_PANE`，启动参数包含
  `-L <socket> -f /dev/null`（`probe.ts:290-296`）。
- `src/tmux/probe.ts:317-319`：`pythonAvailable()` 为 false 时抛出
  `python3 is required to probe tmux cursor protocol replies`。
- `src/tmux/probe.ts:349-370`：轮询 `cursor-probe.txt`，等待 ≥2 行（最长 `CURSOR_POLL_MS = 3000`），
  超时则抛错；`probe.ts:382-395` 的 `finally` 通过 `cleanupIsolatedServer`（`probe.ts:172-223`）执行
  `kill-server`、确认进程/服务消失、
  unlink socket 并清理临时目录。
- `src/tmux/capabilities.ts:66-114`：`parseDecrqssReply` 接受
  `/^\x1bP1\$r q([0-6]) q\x1b\\$/` 与未知查询错误回复 `/^\x1bP0\$r[\s\S]*\x1b\\$/`；空 hex 视为未回复。
  `parseDecrqm12Reply` 匹配 `/^\x1b\[\?12;(\d+)\$y$/`，状态 1/3 → `blink`，2/4 → `steady`，其它 → `null`。
- `src/tmux/capabilities.ts:272-278,310-316,338-376`：`prompt_cursor_options` 要求 3 个 session 选项
  （`prompt-cursor-colour`、`prompt-cursor-style`、`prompt-command-cursor-style`）同时存在；
  `prompt_command_cursor_colour` 单独检查；`floating_panes` 检查 commands 含 `new-pane`；
  `copy_mode_line_numbers` 检查 window 选项；`move_table` 取 `dictionary.hasMoveTable || list-keys 含 -T move`；
  `mouse_default_on` 检查 session `mouse === "on"`；`decrqm_cursor_blink` 要求 `replied && blink !== null`。
- `src/tmux/capabilities.ts:31-49`：`readFixtureRaw` 从 `src/fixtures/tmux/<version>/cursor.json` 读取两个
  回复 hex；`cursor.json` 为空/缺字段时默认为空串。
- `src/tmux/options.ts:63-119`：`gateOptionLines` 依据
  `caps.facets.prompt_cursor_options.supported` 决定是否发 `prompt-cursor-style`、
  `prompt-command-cursor-style`、`prompt-cursor-colour`；依据
  `caps.facets.prompt_command_cursor_colour.supported` 决定是否发 `prompt-command-cursor-colour`；
  被跳过的选项进入 `skipped` 且不进入 `lines`。`#rrggbb` 颜色会被加双引号以防被 tmux 当作注释。
- `src/cli.ts:121-136`：`probe --json` 直接输出 `TmuxCapabilities`（fixture 路径时无 `cleaned` 字段）。
  `src/cli.ts:156-205`：`bootstrap` 把 `optionResult.skipped`、`themeResult.skipped`、`config.skipped`
  按名字去重后输出到 payload。
- `scripts/verify-all.ts:84-172`（fixture checks）、`174-248`（live checks）与 `tests/tmux.test.ts` /
  `tests/integration.test.ts` 的期望值（bindings 260/275/308、tables 分布、commands 90/91/92、
  facet 矩阵）与本次实测输出一致。

## Implications for bettermux

- 光标能力门控应以**探测结果与选项/命令清单**为依据，不能只按 `tmux -V` 分支：3.4 与 3.7/3.8 的差别在
  DECRQSS/DECRQM 回复、session 选项表、window 选项表、commands 表和键表上都能独立观测；本次 3.4/3.7/3.8
  实测与 `deriveCapabilities` 推导完全一致。
- 3.4 不能安全地发出任何 `prompt-*` 选项：既没有 `prompt-cursor-*`，`prompt-command-cursor-style` 也不存在。
  3.7 只能发 `prompt-cursor-colour`、`prompt-cursor-style`、`prompt-command-cursor-style`，不能发
  `prompt-command-cursor-colour`；3.8 才能发完整 4 项。当前 `gateOptionLines` 以 `prompt_cursor_options`
  （3 项交集）与 `prompt_command_cursor_colour` 两个 facet 精确覆盖这一点，3.4 的 `skipped` 也完整列出了 4 个
  未发出选项。
- `verify-all` 的 `fixtures-match` 会对 `default-shell` 与 `editor` 做环境归一化，否则 fixture 会随宿主 shell/editor
  变化；后续新增探针字段时若依赖宿主环境，应同步扩充归一化列表，否则 live/fixture 对比会产生假失败。
- `probeTmux` 将 `python3` 作为硬依赖并保证清理（server PID、socket、临时目录）；在缺 `python3` 或屏蔽探针
  的环境里，应把“探测失败”与“能力为 false”区分上报，避免把 3.7/3.8 误判成 3.4。
- 3.7 与 3.8 的光标协议回复在默认设置下**逐字节相同**（`cursorStyle=0`、`blink=steady`），因此不能用光标
  回复单独区分 3.7 与 3.8；区分 3.7/3.8 需要 `prompt-command-cursor-colour`、`move` 表、`mouse` 默认值、
  `new-pane` 命令参数等其它 facet。反过来，区分 3.4 与 3.7/3.8 时，DECRQSS/DECRQM 回复与
  `prompt-cursor-*` 选项是最直接的两条证据。
- 3.4 对光标协议查询不回复，探针在两条查询上各等 0.35s（最坏 ~0.7s）才结束 cursor session；当前
  `CURSOR_POLL_MS=3000` 留有余量。若未来缩短超时，需要保留 3.4 负例不误判为正例的验证。

## Open questions / limits

- **范围仅限当前宿主与这 3 个二进制**：只验证了 `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux`（3.4）、
  `/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux`（3.7）与 `/usr/bin/tmux`（3.8）。未测试其它 tmux 构建版本
  （如发行版补丁构建、3.5/3.6、3.9+、自编译定制版），“3.4 无 / 3.7 有 / 3.8 扩展”的结论不能直接外推到
  未测构建；版本边界仍来自探针输出本身，而非版本号推断。
- **cursor 协议探针依赖 `python3`**：`src/tmux/probe.ts:33-82` 的 pane 内脚本由 `python3` 执行，
  `probe.ts:317-319` 在缺少 `python3` 时抛错使整个 live 探针失败（fixture 路径不依赖 python3）。因此 live
  光标测量只在宿主具备 `python3` 时成立；本次宿主具备，故 3 个 live 探针均成功。
- **仅 detached pane 探测，无 attached TTY 验证**：探针用 `new-session -d` 启动 pane，并在 pane 内直接读写
  PTY 的 stdin/stdout 获取 DECRQSS/DECRQM 回复。未验证有真实 client attach（不同 terminfo/TTY、外层终端
  对 DECSCUSR/OSC 12 的呈现、多 client 并发）时的行为；“无 attached TTY 也能收到回复”仅限本探针场景。
- **超时与采样单一**：cursor 脚本每查询固定 0.35s 超时；未在多 pane/高负载/慢速环境下测量回复延迟上界，
  也未测试分片到达或回复被提前截断的罕见情形（解析器对截断/非法 hex 有单元测试，但不是 live 压力实测）。
- **`fixtures-match` 的环境归一化**：live 与 fixture 对比只归一化了 `default-shell` 与 `editor` 两个环境敏感
  选项；其它依赖宿主环境或 locale 的选项/命令输出尚未在别的宿主环境验证。
- **showcase 配置由 fixture 路径生成**：本次 `out/showcase/cli/bettermux-*.conf` 与 CLI 重生成结果一致，
  但配置门控结论针对的是 `cursorStyle=block`、`cursorColour=theme.roles.accent.hex6` 这一组输入；其它
  颜色/样式输入仅由单元测试覆盖，未逐一重生成 showcase 文件。
- **`out/verify-all.json` 副作用**：按验收要求运行 `scripts/verify-all.ts` 时会重写仓库内被 `.gitignore`
  忽略的 `out/verify-all.json`（best-effort 报告文件）；除此之外本次未改动该文件之外的仓库文件。
