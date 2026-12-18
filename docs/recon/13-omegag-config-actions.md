# 13 — omegaG 配置 schema + action 语法（bettermux TOML 发射规范）

## Verdict
- 配置是单文件 TOML：Linux 路径 `$XDG_CONFIG_HOME/ds4cc/config.toml`（空值忽略）→ `$HOME/.config/ds4cc/config.toml` → 相对 `.config/ds4cc/config.toml`；无 `--config` 覆盖。Windows 用 `%APPDATA%\ds4cc\config.toml`，APPDATA 为空时退化到相对 `ds4cc.toml`。`[SOURCE]` `src/config.rs:594-601`、`src/platform/linux/paths.rs:7-24`。
- 所有表/键都可省略（`#[serde(default)]`）；未知键/未知按钮被静默忽略（有单测）；但 TOML 语法/类型错误或数组长度错误会让**整份配置回退默认**并记 warning。`[SOURCE]` `src/config.rs:9-38,553-586,724-729`。
- 配置在启动时（以及 tray → Reload config）一次性解析成 5 个 profile 的 `ResolvedAction`；运行期不重解析单个按钮。映射解析失败只影响该按钮（`unknown button mapping "..."`）；**无效的 `_long` 会连同 base 一起丢弃该控件**。`[SOURCE]` `src/mapper.rs:587-716,660,712-714`。
- 动作解析顺序固定：空 → tmux action-name（检测表 → 内置表）→ Claude Code action-name → `launcher:<name>` → `resolve_grammar` 前缀链（`macro:` 起按固定顺序）→ 裸 combo / 多 token 序列。tmux action-name 在最前面，可能抢在显式前缀之前（例如 `new-window -c ~`）。`[SOURCE]` `src/mapper.rs:495-583,610-662`；`[DOC]` `docs/MAPPING.md:228-274`。
- `tmux:<args>` 不是发前缀键，而是 `parse_argv` 后用 `spawn_detached("tmux", args)` 直接启动 PATH 上的 `tmux`：无 shell、stdio 全 null、Unix `process_group(0)`、立即返回并在线程中 reap、继承 daemon 环境（systemd user unit 未设置 `TMUX`/`TMUX_TMPDIR`，所以默认打默认 socket）。Linux only；Windows 只记 warning。`[SOURCE]` `src/mapper.rs:548-551,1968-1970`、`src/commands.rs:118-147,246-254`、`packaging/linux/ds4cc.service`。
- Linux 默认：`profiles=2`、P1=`omp()`（Omarchy 映射）、P2=`classic()`；Windows 默认 `profiles=4`、P1=`classic()`、P2-P5 缺省均 `classic()`。`[profile_N]` 存在的表是 **classic 全量 overlay**，不从 P1 继承；P1 缺省值在 Linux 是 omp（不是 classic）。`[SOURCE]` `src/config.rs:267-369,507-538`；`[DOC]` `docs/MAPPING.md:614-660`。
- 关键校验：`profiles` u8 夹到 1..=5（越界 warning）；`rumble:` 必须严格 `u8,u8,u32` 三段无空白；`profile:N` 是 1-based `u8`（0 报 unavailable，>255 解析失败→unknown）；`macro:` 中 `+K/-K` 必须恰好解析为 1 个 Key，`~N` 0..=5000；`text:`/`line:`/`sh:` 非空；`seq:` 至少 2 chord；`exec:` argv 非空；`hypr:`/`tmux:` 允许空 argv（quirk：会实际 spawn `hyprctl dispatch`/裸 `tmux`）。`[SOURCE]` `src/mapper.rs:406-583,804-878`、`src/config.rs:123-147`。
- 物理 touchpad 点击 fallback：`touchpad` 映射为空且 `[touchpad].enabled = true` 时仍产生左键 `Action::MouseClick`；要彻底禁用需 `touchpad=""`、`touchpad_long=""`、`[touchpad] enabled=false`。`[SOURCE]` `src/mapper.rs:993-1014`；`[DOC]` `docs/MAPPING.md:234-253`。
- 全文件无任何实测执行（本 lane 只读源码+文档；未运行 omegag、未起 tmux）；下面均为 `SOURCE`/`DOC`，少数推断已标 `INFERENCE`。

## Evidence
- 读取清单：`/home/vgpnk/Projects/omegag/src/config.rs`(916 行，commit `5618615f3a1b0bf548d9c51d37b5b07bedd3e4c0`, Wed Dec 9 2026)、`src/mapper.rs`(3391 行)、`src/commands.rs`(327 行)、`src/keys.rs`(1437 行)、`src/tmux_detect.rs`(511 行)、`src/detect.rs`、`src/launcher.rs`、`src/main.rs`、`src/platform/linux/{paths.rs,device.rs}`、`src/tray_linux.rs`、`docs/MAPPING.md`(978 行)、`packaging/linux/{config.toml,ds4cc.service}`。
- 关键源码片段：
  - 顶层 schema `src/config.rs:9-38`：`profiles: u8`, `long_press_ms: u64`, `profile_lightbar: Vec<[u8;3]>`, `lightbar`, `scroll`, `stick_mouse`, `touchpad`, `buttons`, `profile_1..profile_4: Option<ButtonsConfig>`, `rumble`, `gyro`, `tmux`, `launchers: HashMap<String, LauncherAction>`, `codex_micro`, `voice`。
  - 解析顺序 `src/mapper.rs:610-662`（空 → tmux detected exact / base → builtin exact / base → claude 精确 → `launcher:` → `resolve_grammar` → warning）。
  - 前缀链 `src/mapper.rs:495-583`：`macro:`(495) `workspace:`(503) `text:`(506) `line:`(512) `hold:`(518) `repeat:`(525) `seq:`(528) `exec:`(532) `sh:`(539) `hypr:`(542) `tmux:`(548) `mouse:`(552) `rumble:`(555) `profile:`(565) `mic:toggle`(572) 裸 `parse_sequence`(574-582)。
  - 长按合成 `src/mapper.rs:667-715`；执行器 `src/mapper.rs:1918-1998`；`Action::Tmux => commands::tmux`(1968-1970)。
  - `tmux:` 测试 `src/mapper.rs:2766-2769`：`tmux:new-window -c '~/code dir'` → `Action::Tmux(["new-window","-c","~/code dir"])`。
  - `commands::tmux` `src/commands.rs:246-254`；`spawn_detached` `118-147`；`commands::hypr` `165-180`。
  - tmux 检测 `src/detect.rs:116-197`：Linux 依次 `tmux show-options -g prefix`、`tmux list-keys -T prefix`（各 2_000 ms 超时，`PROBE_TIMEOUT_MS`），再读 `~/.tmux.conf` 否则 `~/.config/tmux/tmux.conf`，再 `~/.claude/keybindings.json`；`tmux_detect::parse` `src/tmux_detect.rs:26-50`；binding 解析 `92-270`。
  - 默认表 `src/config.rs:267-314`(classic) / `316-337`(omp)；`Default` `507-538`；profile overlay `348-369`；reload `src/main.rs:1230-1263`；dry-run dispatch `1096-1112`；action FIFO worker `src/main.rs:551-554`。
  - tray "Open config" 仅在缺失时写 `packaging/linux/config.toml` 模板（`src/tray_linux.rs:173-209`），omegaG 不会回写已有配置；因此 bettermux 若写该文件需自行保留未知键/注释（serde 忽略未知键，重写会丢注释）`[INFERENCE]`。

## 完整配置表/键、类型、默认值、校验

### 顶层键（必须在第一个 `[table]` 之前）
| Key | Type | Default (Linux / Win) | Validation / 语义 |
|---|---|---|---|
| `profiles` | u8 | 2 / 4 | 1..=5，越界 `clamp(1,5)` + warning `profiles must be 1..=5; clamping N`；0→1。只激活前 N 个 profile 的 mute 扫描等。`src/mapper.rs:869,822-824` |
| `long_press_ms` | u64 | 750 | 无 clamp；`_long` 触发阈值（按 frame tick 比较 `>=`） |
| `profile_lightbar` | Vec<[u8;3]> | `[]` | index 0=P1；每项必须恰好 3 个 0..255 整数，长度/范围错→整份 TOML 失败；缺失项回落 `[lightbar]` |

### `[buttons]`（P1）与 `[profile_1]`..`[profile_4]`（P2..P5）
- 每个 profile 表有 **42 个 string 键**：21 个 base + 对应 `<base>_long`：
  `l1 r1 l2 r2 square share options cross circle triangle l3 r3 ps touchpad mute l2_full r2_full dpad_up dpad_down dpad_left dpad_right` + 同名 `_long`（如 `l2_full_long`）。`src/config.rs:219-262`。
- `_long` 缺省 `""`。`[buttons]` 缺省值 Linux=`omp()`、Windows=`classic()`；`[profile_N]` 缺省/缺键=`classic()`（overlay：classic 先填，文件只覆盖给出的键，不继承 P1）。`src/config.rs:339-369,507-538`。
- `[buttons]`（Linux omp）显式值（`src/config.rs:316-337`，`docs/MAPPING.md:85-142`）：
  `cross="macro:+enter ~15 -enter"`, `circle="macro:+escape ~15 -escape"`, `triangle='macro:"/switch" +enter ~15 -enter'`, `square='macro:"/restart" +enter ~15 -enter'`, `share='macro:"/export" +enter ~15 -enter'`, `options='macro:+super ~5 +alt ~5 +enter ~11 -super ~5 -alt ~5 -enter ~5 "cd projects" +enter ~5 -enter ~5 "omp" +enter ~5 -enter'`, `l1="workspace:prev:1-5"`, `r1="workspace:next:1-5"`, `l2="super+alt+space"`, `r2="super+space"`, `l3="macro:+alt ~5 +a ~17 -alt ~5 -a"`, `l3_long="macro:+super ~5 +a ~5 -super ~5 -a ~17 +super ~5 +c ~5 -super ~5 -c"`, `r3="macro:+shift ~5 +alt ~17 -shift ~5 -alt"`, `r3_long="macro:+super ~5 +v ~5 -super ~5 -v ~17 +enter ~5 -enter"`, `touchpad="mouse:left"`, `touchpad_long="macro:+contextmenu ~5 -contextmenu"`, `ps="profile:next"`, `mute=""`, `dpad_{up,down,left,right}="repeat:{up,down,left,right}"`, `l2_full=""`, `r2_full=""`（其余 `_long` 继承 `classic()` 为空）。
- `classic()`（`src/config.rs:267-314`，`docs/MAPPING.md:144-191`）：`cross="enter"`, `circle="escape"`, `triangle="tab"`, `square="new-window"`, `l1="previous-window"`, `r1="next-window"`, `l2="hold:ctrl+super"`, `r2="kill-window"`, `l3="launcher:godspeed"`, `r3="ctrl+u"`, `touchpad="new-window -c ~"`, `ps="profile:next"`, `dpad_*="repeat:*"`, `l2_full/r2_full/share/options/mute=""`，所有 `_long=""`。

### 其余表
| Table | Keys (type=default) | 校验/行为 |
|---|---|---|
| `[lightbar]` | `r=255, g=140, b=0` (u8) | 默认橙色；u8 越界→TOML 失败 |
| `[scroll]` | `dead_zone=20 (u8), sensitivity=1.0 (f32), horizontal=true` | 无 clamp；`dead_zone` 作为 `i16` 使用；右摇杆滚动 |
| `[stick_mouse]` | `enabled=true, sensitivity=7.0 (f32), dead_zone=6 (u8)` | 左摇杆精确光标；幂 1.7 曲线，子像素累计 |
| `[touchpad]` | `enabled=true, sensitivity=1.0 (Linux)/10.0 (Win), acceleration=true (Linux)/false (Win)` | 物理按下仍走 `[buttons].touchpad`；空映射且 enabled 时 fallback 左键 |
| `[gyro]` | `enabled=false, sensitivity=12.0, dead_zone=1.5, activate="", invert_x=false, invert_y=false` | `activate` 空=常开；否则按 21 control 名（`to_ascii_lowercase`）解析，未知 warning `unknown gyro activation button` 并回落常开；Linux only（Windows 输入路径无 gyro） |
| `[rumble]` | `on_profile_switch=false` | true 时每次实际 profile 切换追加 `Rumble{left:0,right:96,ms:60}` |
| `[tmux]` | `auto_detect=true, prefix="Ctrl+B"` | `auto_detect=true` 且检测到 prefix 时检测值优先；否则 `parse_combo(prefix)`，无效回落 `[Ctrl,'b']` |
| `[launchers.<name>]` | `text="" (String), enter=false` | `text` 必须非空才可被 `launcher:<name>` 解析；内建 `godspeed={text:"| godspeed", enter:true}`，用户同名覆盖（`entry.or_insert`，`src/config.rs:543-551`、`src/launcher.rs:42-51`） |
| `[voice]` | `app_command=""` | 启动时按 argv 拆分、无 shell；空则 tray 隐藏"Open voice app" |
| `[codex_micro]` | `enabled=false, demo_mode=false, codex_executable="codex", cwd="", request_timeout_ms=15000, reconnect_min_ms=250, reconnect_max_ms=8000, composer_limit=16384, voice_argv=[], voice_timeout_ms=30000, voice_output_limit=16384, brightness=70, inactivity_seconds=180, analog_dead_zone=48, analog_hysteresis=12, source_policy="recent", custom_order=[], commands={}, skills={}, cardinal_actions={}` | `normalize()`：brightness≤100；dead_zone 1..127；hysteresis≤dead_zone-1；timeouts 夹紧（100..120000 / 50..30000 / 100..300000）；reconnect_max≥min 且≤120000；limits 1..1048576；prompt 按 `composer_limit` 截断；Linux 仅解析，enabled 只警告忽略。`src/config.rs:65-150` |

## Action 解析/语法精确规则
优先级（`src/mapper.rs:610-662`）：
1. `""` → `None`（无 warning）。
2. **tmux action-name**：先查检测表（`auto_detect=true` 时）exact，再取首 token（`split_whitespace().next()`）查 base；再查内置表 same；命中→`KeySequence([prefix, keys])`（发前缀 combo + 目标键 combo）。内置表（`default_key_for_action`，`src/mapper.rs:366-393`）：`previous-window→p`, `next-window→n`, `new-window`/`new-window -c ~`/`-c ~/`/`-c $HOME`/`-c "$HOME"→c`, `kill-window→Shift+7`, `copy-mode→[`, `resize-pane -Z→z`, `last-pane→;`, `select-pane→o`, `last-window→l`, `detach-client→d`, `split-window -h`/`-h -c→Shift+5`, `split-window -v`/`-v -c→Shift+'`。检测 `extract_command` 保留单字符 flag（`-h`,`-Z`）并拆 `confirm-before`/`command-prompt` 包装（`src/tmux_detect.rs:207-270`）。
3. **Claude Code action-name**：`detected.claude_binding(value)` 精确匹配 `~/.claude/keybindings.json` → `KeyCombo`/`KeySequence`。
4. **`launcher:<name>`**：查用户 launcher 再查内建；`text` 空或不存在则 warning `launcher:{name} — no such non-empty action` 并 unmapped；命中→`LauncherText{text, enter}`（文本后可选 16 ms 再 Enter down 10 ms up）。
5. **`resolve_grammar`**（`src/mapper.rs:495-583`，顺序即匹配顺序）：
   - `macro:<steps>`：空白分隔；`+KEY`/`-KEY` 要求 `parse_combo` 恰好 1 key；`~N` 十进制 u64 且 ≤5000；`"text"` 仅 `\"`/`\\` 转义，引号后必须空白/结尾；空 body 非法；非法 → warning `mapping {value:?} unmapped: invalid macro token {token:?}` 并 `None`；结束时仍按下的键按逆序自动抬起。
   - `workspace:prev|next[:MIN-MAX]`：缺省 1-5；`min>0 && max>=min`（i32）；越界语义见 `next_workspace`。
   - `text:<literal>`：非空；`LauncherText{enter:false}`。
   - `line:<literal>`：非空；`LauncherText{enter:true}`。
   - `hold:<combo>` / `hold:mouse:left|right|middle`：按下 hold，释放逆序抬起；不重复；`_long` 被拒绝。
   - `repeat:<combo>`：两帧确认后触发，首帧起 300 ms 后重复、间隔 100 ms；`_long` 被拒绝。
   - `seq:<c1> <c2> ...`：`parse_sequence` 且 `len>1`；单个 chord 直接失败（不回退到裸语法）；每 chord 19 ms hold，chord 间 10 ms。
   - `exec:<argv...>`：`parse_argv`（POSIX 风格单/双引号+反斜杠；无任何 shell 展开/重定向/管道），必须非空 argv；detached 执行。
   - `sh:<command>`：非空；`sh -c <command>` detached。
   - `hypr:<argv...>`：`parse_argv`，拼成 `hyprctl dispatch <argv>` detached；空值也合法（→`hyprctl dispatch`）。
   - `tmux:<argv...>`：`parse_argv`，直接 `spawn_detached("tmux", argv)`；空值也合法（→裸 `tmux`）。Linux only。
   - `mouse:left|right|middle`：精确小写，命中→`Click(button)`（down+up 无等待）；`hold:mouse:` 用于 drag。
   - `rumble:<left>,<right>,<ms>`：`split(',')` 必须恰好 3 段；left/right `parse::<u8>()`（0..255），ms `parse::<u32>()`；有多余段/负数/越界/空白均失败；Linux 强电机=left、弱电机=right，`ms.min(65535)`（`src/platform/linux/device.rs:868-900`）；Windows 解析但无反馈。
   - `profile:next|prev|<u8>`：1-based；`next/prev` 按 `profile_count` 环绕；`Select(n)` 若 `n==0` 或 `n>profile_count` 运行时 warning `ignoring unavailable profile:N` 并忽略；`profile:256` 解析失败→unknown mapping；`Profile` 作为 `_long` 被拒绝。
   - `mic:toggle`：精确字符串；Linux `pactl`→`wpctl`，Windows Core Audio。
   - 裸语法：`parse_sequence` 按空白切 token，每个 token `parse_combo`；单 chord→`KeyCombo`，多 chord→`KeySequence`。`parse_combo` 支持 `+` 组合（逐段 trim、大小写不敏感）、tmux 记法 `C-`/`M-C-`/`M-S-`/`M-`/`S-`（前缀区分大小写、后接单字符或 named key）、`\;` 转义、单字符 Shift 展开（`&`→Shift+7、`A`→Shift+a）、`VK_*` 名、`vk:0x5B`/`vk:91`、named keys（`enter/escape/tab/space/.../f1..f24/kp*/media/browser/contextmenu/102nd/ro`）。`src/keys.rs:736-886`。
6. 任何 `None` → warning `unknown button mapping "..."`，该控件 unmapped（除非 `_long` 覆盖逻辑命中）。

### Long press 合成
- `_long == ""` → 仅 base。
- base 为 `Hold`/`Repeat` → warning `_long ignored for hold:/repeat: base mapping "..."`，保留 base。
- 否则 `resolve(long)`：
  - `Fire`/`Click` → `Long{base, action}`：按住 < `long_press_ms` 时在**释放**触发 base；达到阈值时立即触发一次 long，释放不再触发 base。
  - `Profile`/`Hold`/`Repeat` → warning `_long requires a fire-once or mouse mapping; ignored "..."`，保留 base。
  - `None` → **整个控件变成 None**（`src/mapper.rs:708-714`）：base 也不再生效，且会先打 `unknown button mapping`。
- Long 触发后释放时 `fire_resolved(..., Some(&long.action), false, ...)`；base=None（即 base `""` + 合法 long）时短按无动作。

## `tmux:` 完整执行链
1. `resolve_grammar`：`strip_prefix("tmux:")` → `commands::parse_argv`（单引号内原样、双引号内支持 `\" \\ \$ \` \换行` 转义；未闭合/末尾孤立 `\` → `None` → unmapped）→ `Action::Tmux(argv)`。`src/mapper.rs:548-551`。
2. 同上文的 tmux action-name（无前缀）是**发键**：`Action::KeySequence([prefix_keys, target_keys])`，经 uinput 注入 19 ms/10 ms 时序，不启动 tmux 进程；`tmux:` 是**直接 CLI 命令**，不发送前缀键。`[SOURCE]` `src/mapper.rs:616-628`、`docs/MAPPING.md:456-467`。
3. `MapperState` 把 `Action` 推入 FIFO `ActionQueue`（motion/scroll 合并且不阻塞按键；`src/main.rs:55-104,551-554,629,666`）；worker 调 `execute_action`。dry-run 时 `dispatch` 只打 `Action (dry-run, not executed): ...` 不执行（`src/main.rs:1096-1112`）。`Action::Rumble` 在 dispatch 里特判直调 `session.rumble(left,right,ms)`，不进队列。
4. `Action::Tmux(args)` → `commands::tmux`（Linux）→ `spawn_detached("tmux", args)`：`Command::new("tmux").args(args).stdin(null).stdout(null).stderr(null)` + Unix `process_group(0)`；spawn 成功后起线程 `wait()`（非零仅 debug 日志）；失败 warning `could not spawn ...`；Windows 打 `tmux: commands are only supported on Linux; action ignored`。`src/commands.rs:118-147,246-254`。
5. 环境继承：systemd 用户 unit 无 `Environment=`/`EnvironmentFile=`，所以 daemon 的 `PATH`/`TMUX`/`TMUX_TMPDIR` 来自 `graphical-session.target` 继承环境；`Command` 未显式传 env，因此子进程继承之。要操作非默认 socket，调用方必须在 `tmux:` 参数里写 `-L <name>`/`-S <path>`，或在 daemon 环境设 `TMUX_TMPDIR`。`[SOURCE]` packaging/linux/ds4cc.service + `src/commands.rs:118-136`；具体 systemd 环境传递为 `[INFERENCE]`（未在本机运行验证）。
6. 检测侧同样用默认环境：`tmux show-options -g prefix`、`tmux list-keys -T prefix`，各 2s 超时；失败回退读 `~/.tmux.conf`，再 `~/.config/tmux/tmux.conf`；每次 reload 重新 `detect::detect()`。`src/detect.rs:116-197`、`src/main.rs:1230-1240`。

## 给 bettermux 的精确 TOML 发射规范
1. 路径：写 `$XDG_CONFIG_HOME/ds4cc/config.toml`（若 XDG 非空）否则 `$HOME/.config/ds4cc/config.toml`；尽量原子写（写临时文件再 rename）并保留无法识别的用户键/注释（serde 会忽略未知键，但 omegaG 不保留 raw text）`[INFERENCE]`。
2. 顶层三键必须在第一个 `[table]` 前：`profiles = <1..5>`、`long_press_ms = <u64>`（可选）、`profile_lightbar = [[r,g,b], ...]`（每项恰好 3 个 u8）。
3. 映射表完整显式输出：对 `[buttons]` 与每个实际用到的 `[profile_N]` 输出全部 21 个 base 键（以及需要的 `_long`），避免依赖 OS 差异的隐式默认（P1 Linux=omp / Windows=classic；P2+=classic）。`profiles` 设为 profile 总数；P2 对应 `[profile_1]`、P5 对应 `[profile_4]`（不要写 `[profile_5]`）。
4. 字符串编码：
   - 含 `"` 或 `\` 的 action（尤其 `macro:` 的文本步）用 TOML 单引号字面串：`'macro:"/switch" +enter ~15 -enter'`；若值同时含 `'`，改用基本串并转义 `\"`、`\\`。
   - `macro:` 内文本步的引号是动作语法自身的一部分，TOML 层不要把它转成别的字符；`sh:`/`exec:`/`tmux:` 参数用单引号字面串可避免双引号转义。
   - 键名大小写敏感、保持小写 snake_case。
5. 不要写 `[profile_N]` 不完整的依赖 P1：`[profile_N]` 缺失键回落 classic；不要把 P1 的 omp 值期望成 P2 默认。
6. `[tmux]`：若由 bettermux 决定 prefix，写 `auto_detect = false` + `prefix = "C-b"`（或 `"Ctrl+B"`）；若用 `auto_detect = true`，omegaG 的探测结果会覆盖配置 prefix。`tmux:` 命令若需指定 socket 写 `tmux:-L bettermux <cmd>`（`parse_argv` 会拆成 `["-L","bettermux","<cmd>"]`）；否则它会影响默认 server。
7. `[launchers.<name>]` 用子表形式（`text` 非空、`enter` bool）；不要期望空 `text` 的 launcher 可用。内建 `godspeed` 可覆盖。
8. `rumble:` 写 `rumble:<left>,<right>,<ms>`，无空格、left/right 0..255、ms ≥0（设备层截到 65535）；`profile:N` 用 1..=profiles。
9. `[gyro].activate` 用 21 个 control 名之一（空=常开）；`[touchpad]`/`[stick_mouse]` 除非需要覆盖默认否则可省略；不要下发未知 sketch 字段依赖其生效（会被忽略）。
10. 最小可工作示例（Linux 生效）：
```toml
profiles = 2
long_press_ms = 600

[buttons]
cross = "enter"
circle = "escape"
triangle = 'macro:"/switch" +enter ~15 -enter'
square = "new-window"
share = "text:hello world"
options = 'tmux:new-window -c ~'
l1 = "previous-window"
r1 = "next-window"
l2 = "hold:ctrl+super"
r2 = "sh:notify-send omegaG 'R2'"
l2_full = ""
r2_full = "rumble:0,96,60"
l3 = "macro:+alt ~5 +a ~17 -alt ~5 -a"
l3_long = "macro:+super ~5 +c ~5 -super ~5 -c"
r3 = "ctrl+u"
ps = "profile:next"
touchpad = "mouse:left"
touchpad_long = 'macro:+contextmenu ~5 -contextmenu'
mute = "mic:toggle"
dpad_up = "repeat:up"
dpad_down = "repeat:down"
dpad_left = "repeat:left"
dpad_right = "repeat:right"

[profile_1]
cross = "enter"
circle = "escape"
square = "new-window"
triangle = "tab"
l1 = "previous-window"
r1 = "next-window"
l2 = "hold:ctrl+super"
r2 = "kill-window"
l2_full = ""
r2_full = ""
l3 = "launcher:godspeed"
r3 = "ctrl+u"
share = ""
options = ""
ps = "profile:next"
touchpad = "new-window -c ~"
mute = ""
dpad_up = "repeat:up"
dpad_down = "repeat:down"
dpad_left = "repeat:left"
dpad_right = "repeat:right"

[tmux]
auto_detect = false
prefix = "C-b"

[gyro]
enabled = false
```
11. 发射前本地校验（对应 omegaG 规则）：每个 action 必须按上述文法可解析；`_long` 若 base 是 `hold:`/`repeat:` 或 long 是 `hold:`/`repeat:`/`profile:` 要拒绝发射；避免 `_long` 语法错误（会吞掉 base）；`seq:` 必须 ≥2 chord；`macro:` 每个 `+`/`-` 只能一个 key 且 `~N<=5000`；`text:`/`line:`/`sh:` 非空；`exec:` 非空 argv；`rumble:` 严格三段且范围正确。

## Implications for bettermux
- bettermux 需要一个 typed `OmegaConfig` 序列化层：完整 42 键 `ButtonsConfig`、`Option` profile 语义（若需要确定性则总写全 21 base）、`parse_argv` 同构校验、以及 action 语法 validator。可直接复用 omegaG 源码的规则做单测（不需要运行 daemon）。
- 若 bettermux 要驱动自己的 tmux（非默认 socket/非 3.4-3.7 版本），要么通过 `tmux:-L <socket> ...` 直调，要么配置环境 `TMUX_TMPDIR`；`tmux:` 默认无 `-L`，会命中默认 server。另注意 omegaG 自身 tmux action-name 检测只读默认 server/config，不会看到 bettermux 私有 socket 的 bindings。
- 注意两类冲突：`tmux` action-name 查找在 `resolve_grammar` 之前，且会对含空格的字符串做“首 token 回退”；`hypr:`/`tmux:` 空值会真实 spawn 进程；`profile:` 的 1-based 与 `[profile_N]` 的 0-based 偏移（P2=`profile_1`）易错。
- Linux daemon 没有 `--config` 选项；写配置后必须通过 tray Reload 或重启生效（`Config::load` 只在启动/reload 调用）。Reload 时会重新跑 tmux/Claude 探测并释放所有 hold。
- `[voice]`、`[codex_micro]` 可按需保留；`codex_micro` 在 Linux 即使 enabled 也不会运行。`[tmux].prefix` 无效 combo 静默回落 `Ctrl+B`（不是报错）。

## Open questions
- 未在本机运行 omegaG 做 MEASURED 验证（本 lane 未执行二进制；所有行为来自源码/文档）。若需要，可用 `ds4cc --dry-run --verbose`（需停止用户 service；本 lane 未触碰）。
- `systemd --user` 继承 `TMUX_TMPDIR`/`TMUX` 的具体环境未实测（unit 文件无 Environment，实际服务可能由 graphical-session.target 继承）；`[INFERENCE]`，建议后续在目标机检查 `systemctl --user show-environment | grep TMUX`。
- 文档称 Linux 上 `ds4cc` 会从模板创建 config（tray Open config）；CLI/首次启动是否自动创建未在 `main.rs` 中看到（仅 tray 路径），`[INFERENCE]` 如需依赖应实际验证。
