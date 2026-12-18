# 31 — spatial→tmux action mapping (DualSense snapshot → tmux 3.4/3.7 + omegag grammar)

## Verdict
- **路径纠偏（MEASURED）**：指派里写的 `/home/vgpnk/Projects/rosebutton/src/spatial/geometry.ts` 不存在（`git cat-file -e` 退出 128）。真正的空间快照几何在 **`/home/vgpnk/Projects/rosebutton-agent/src/spatial/geometry.ts`**；rosebutton 的 `/home/vgpnk/Projects/rosebutton/src/capture/hid/spatial.ts` 工作树为 0 字节（zeroed），`git show :src/capture/hid/spatial.ts`（430 行）是 IMU 姿态/四元数模块，不是 nav/touch 网格。
- **快照字段（SOURCE）**：`SpatialSnapshot = { window_ms, transport, rate_hz, reports, pose{pitch_deg,roll_deg,tilt}, nav, sticks{left,right}{dir,magnitude,x,y}, dpad, touches[]{slot,id,raw_x,raw_y,norm_x,norm_y,cell_x,cell_y,zone} }`（`geometry.ts:39-75`, `spatial/index.ts:30-45`）。
- **tmux 3.4 vs 3.7 命令集合（MEASURED）**：3.4 有 89 条命令、3.7 有 90 条，差集只有 **`new-pane`（3.7 新增）**；本设计用到的全部命令（select-pane/select-window/resize-pane/select-layout/copy-mode/send-keys/if-shell/next-window/previous-window/last-window/last-pane/new-window/split-window/kill-pane/kill-window/swap-pane/break-pane/join-pane/move-pane/rotate-window/send-prefix/display-message）在**两个版本都存在**，且用到的 flag 在两边 usage 都合法。
- **3.7-only flag 必须避开（MEASURED）**：`copy-mode -d/-S`（3.4 报 `unknown flag -d`，3.7 rc=0）；`copy-mode` 公共 flag 为 `-eHMuq -s -t`；`switch-client` 3.7 多了 `-O`；`split-window` 3.7 多了 `-k/-m/-p/-s/-S/-R`；`display-message` 3.7 多了 `-C`。layout 3.7 新增 `main-horizontal-mirrored`/`main-vertical-mirrored`，公共 5 个布局（`even-horizontal even-vertical main-horizontal main-vertical tiled`）与 `next-layout`/`previous-layout` 两边均可用。
- **omegag `tmux:` 语法（MEASURED+SOURCE）**：`mapper.rs:548-551` 对 `tmux:` 值调用 `commands::parse_argv`（shell 风格单/双引号+反斜杠，不经过 shell，不做变量展开），`commands.rs:246-250` 以 `spawn_detached("tmux", args)` 直接执行 `tmux <args>`。用真实的 `target/release/ds4cc --dry-run --no-tray -v` 加载含 22 条 `tmux:` 映射的隔离配置，日志无任何 `unknown button mapping`；故意写坏引号的值则出现 `WARN unknown button mapping "tmux:send-keys 'unterminated"`。
- **关键陷阱（MEASURED）**：① 脱离 client 时，无 `-t` 命令作用于服务器“当前会话”（多会话时是最近使用/最近创建的会话；实测创建 s2 后无 `-t` 作用在 s2），因此**必须显式 `-t <session>:<window>` 或 `%pane`**；② `select-pane -L/-R/-U/-D` 在边缘会**环绕（wrap）**，找不到时静默 rc=0；③ `{left-of}` 等相对 token 也基于 `w->active` 且环绕，找不到时报错 rc=1；④ `{top}/{bottom}/{left}/{right}` 只是取窗口中心/边中点所在 pane（边界格含在 `x <= xoff+sx` 的前一个 pane），不是“方向 pane”，`{center}` 不存在；⑤ `resize-pane -L/-U` 是**缩小**目标 pane，`-R/-D` 是**放大**（与直觉相反）；⑥ `copy-mode -u` 可重复执行，已处于 copy-mode 时仍会 page-up（实测 pos 18→36）；⑦ `send-keys -X` 在非 copy-mode 下报 `not in a mode` rc=1；⑧ `switch-client` 无 client 时报 `no current client` rc=1，带 `-c <client_name>` 在真实 pty client 上实测可切换会话；`display-panes -t` 的 `-t` 是 target-client，传 session 名报 `can't find client: s1`。
- **omegag 表达能力边界（SOURCE）**：`ButtonsConfig`（`config.rs:217-268`）只有 21 个按钮（含 `_long`），没有 stick/tilt/touch-zone 字段；左摇杆=鼠标、右摇杆=滚轮、陀螺=鼠标（`mapper.rs:1236-1285,1392-1425,1440-1475`）。因此**按钮→tmux 现在就能用 `tmux:` 字符串表达**；nav/sticks/tilt/touch 网格映射需要 bettermux 自己的事件循环（或扩展 omegag 配置 schema）。
- **版本差异对几何映射的影响（MEASURED）**：同样 pane 集合下 `select-layout even-horizontal/even-vertical/main-*` 在 3.4 与 3.7 的 1 格取整方向不同（如 3.4 宽 `39/39/40` vs 3.7 `40/39/39`）。不要缓存/硬编码 pane 像素矩形；要么用 tmux 自己的 `{top-left}` 等 token，要么每次执行前 `list-panes -F` 实时查询。

## Evidence

### 1. 快照与倾斜/触摸面（SOURCE）
- `rosebutton-agent/src/spatial/geometry.ts:6-19`：`Direction` 9 值；`TouchZone` 9 值；`STICK_DEADZONE = 0.2`。
- `geometry.ts:22-37`：`SECTOR_DIRECTIONS`（+X 起逆时针 45° 扇区，边界半开向逆时针侧）；`TOUCH_ZONES` 3x3。
- `geometry.ts:82-114`：`directionOf`（非有限→none，`<=0.2`→none）；`stickState`（magnitude 截断到 0..1）；`dpadDirection`（同时按两键给对角）；`navDirection` 优先级 **dpad > left stick > right stick**。
- `geometry.ts:117-135`：`touchInfo`：`norm = raw/1920, raw/1080`；`cell = clamp(floor(raw*3/1920|1080),0,2)`；边界实测测试（`spatial/index.test.ts:96-98`）：`(640,360)→cell 1,1 center`，`(1280,720)→cell 2,2 bottom-right`。
- `rosebutton-agent/src/pad/measure.ts:24-33,110-158`：`TILT_DEAD_ZONE_DEG=15`，`TILT_ON_SIDE_DEG=60`，`TILT_UPSIDE_DOWN_UP_Y=-0.7`；`tiltWords` 输出 `flat face up | tilted left/right N deg | nose up/down N deg | on its side N deg | upside down`；roll 与 pitch 差在 1e-6 内时 roll 优先。`spatialTool` 直接对 `windowStats(samples).accelMeanG` 计算，快照里**没有 gravity gate (0.97..1.03 g) 有效位**（`spatial/index.ts:27-38`）。
- rosebutton 的 git index 版本 `src/capture/hid/spatial.ts`（`git show :src/capture/hid/spatial.ts`）：`tiltFromAccel`（0.97–1.03 g gate）、`quaternionFromAccel`、`integrateGyroQuaternion`、`deriveSpatialPose`——属姿态派生，不含 nav/触摸网格。

### 2. tmux 命令存在性与 flag 校验（MEASURED）
对 `/fast/scratch/ufotmux/probe/cmds-3.4.txt` 与 `cmds-3.7.txt` 做脚本解析：
```
counts 89 90
only 3.4: []
only 3.7: ['new-pane']
select-pane    [-DdeLlMmRUZ] [-T title] [-t target-pane]           (3.4 == 3.7)
select-window  [-lnpT] [-t target-window]                          (3.4 == 3.7)
resize-pane    [-DLMRTUZ] [-x width] [-y height] [-t target-pane] [adjustment] (3.4 == 3.7)
select-layout  [-Enop] [-t target-pane] [layout-name]              (3.4 == 3.7)
next-layout/previous-layout [-t target-window]                     (3.4 == 3.7)
last-pane      [-deZ] [-t target-window]                           (3.4 == 3.7)
last-window/next-window/previous-window                            (3.4 == 3.7)
new-window     [-abdkPS] [-c ..] [-e ..] [-F ..] [-n ..] [-t target-window] (3.7 仅追加 [argument ...])
swap-pane      [-dDUZ] [-s src-pane] [-t dst-pane]                 (3.4 == 3.7)
if-shell       [-bF] [-t target-pane] shell-command command [command] (3.4 == 3.7)
send-keys      [-FHKlMRX] [-c target-client] [-N repeat-count] [-t target-pane] key ... (3.7 变 [key ...])
copy-mode 3.4: [-eHMuq] [-s src-pane] [-t target-pane]
copy-mode 3.7: [-deHMqSu] ...        # 公共: -eHMuq -s -t，禁用 -d/-S
switch-client 3.4: [-ElnprZ] [-c target-client] [-t target-session] [-T key-table] (3.7 +[-O order])
split-window 3.4: [-bdefhIPvZ] ... ; 3.7: [-bdefhIklPvZ] ... [-m -p -s -S -R]
display-message 3.4: [-aIlNpv] ... ; 3.7: [-aCIlNpv] ...
```
- 布局名：3.4 `layout-sets[]`（`layout-set.c:40`）= `even-horizontal, even-vertical, main-horizontal, main-vertical, tiled`；3.7（`:42`）追加两个 mirrored。实测两者对公共 5 布局 + `next-layout` + `previous-layout` 全部 rc=0，且 `#{window_layout}` 输出不同取整（见 Verdict）。
- pane token 表两版完全一致（`cmd-find.c`）：`{last} {next} {previous} {top} {bottom} {left} {right} {top-left} {top-right} {bottom-left} {bottom-right} {up-of} {down-of} {left-of} {right-of}`；无 `{center}`。带窗口限定目标实测（3.4/3.7 同）：`select-pane -t 's1:0.{top-left}'`、`s1:0.{bottom-right}`、`s1:0.{top}`、`s1:0.{left-of}`、`s1:0.top-left` 全部 rc=0；`s1:{top-left}` rc=1 `can't find window: {top-left}`。

### 3. 隔离 socket 实测（除专门标注的 3.7-only flag 与布局 1 格取整外，3.4 与 3.7 输出逐字节相同）
使用 `TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/31-spatial-tmux-actions/tmux`、`-L lane31* -f /dev/null`、`env -u TMUX -u TMUX_PANE`；结束后全部 `kill-server`，无残留进程/socket，未触碰用户默认 server。
- **方向选择与环绕**（2-pane hsplit `%0 0,0 60x40`，`%1 61,0 59x40`）：
  ```
  select-pane -L from left -> active=%1      (rc=0, 环绕)
  select-pane -R -> active=%0
  {left-of} from left: rc=0 -> active=%1     (同样环绕)
  {up-of} from left:   rc=1 out=[can't find pane: {up-of}]
  select-pane -L on single pane: rc=0 (no-op)
  ```
- **3x3 token 实际命中**（4-pane tiled：`%0 0,0 59x19`，`%3 60,0 60x19`，`%4 0,20 59x20`，`%1 60,20 60x20`）：
  ```
  {top-left}->%0  {top}->%3  {top-right}->%3  {left}->%4  {right}->%1
  {bottom-left}->%4 {bottom}->%1 {bottom-right}->%1  {center}->ERR can't find pane: {center}
  ```
  2-pane hsplit：`{top}/{bottom}/{left}`→%0，`{right}`→%1，四角正常。vsplit：`{top}`→%0，`{bottom}`→%1，`{left}/{right}`→%0（y=20 边界被上方 pane 的前闭区间吃掉）。
- **resize 语义**（tiled，目标 `%0` 初始 59x19）：`-L 3` → `%0 56x19`/`%2 63x19`；`-R 2` → `%0 58x19`/`%2 61x19`；`-U 4` → `%0` 高 19→15；`-D 3` → 15→18。`-Z` 切 zoom（`#{window_zoomed_flag}=1`，再执行取消）。`-x 20%`/`-y 50%` 可设精确/百分比尺寸；`-x 20` 生效；`-L 9999` 夹到宽 1。
- **窗口与 pane 操作**：`new-window -d -t s1 -c /tmp`、`new-window -d -t s1 -n named`、`select-window -t s1:0`、`select-window -t s1:+`/`s1:-`、`select-window -t s1:99`（rc=1 `can't find window: 99`）、`next-window -t s1`、`previous-window -t s1`、`last-window -t s1`、`kill-window -t s1:5`、`split-window -h/-v`、`swap-pane -U -t s1:0`、`swap-pane -s %a -t %b`、`kill-pane`、`last-pane`、`break-pane -d`、`send-keys -t %p hello/Enter`、`send-prefix` 全部 rc=0。
- **copy-mode + `send-keys -X`**（pane 内 `seq 1 300`，行数 40）：
  ```
  copy-mode -u            rc=0 mode=1 pos=18
  copy-mode -u (again)    rc=0 mode=1 pos=36      # 已在模式中仍 page-up
  copy-mode -q            rc=0 mode=0             # 不在模式中也 rc=0
  send-keys -X scroll-up   rc=0 pos 0→1 ; scroll-down →0
  page-up rc=0 pos→38 ; page-down →0 ; halfpage-up →20 ; halfpage-down →0
  history-top →261 ; history-bottom →0
  cancel rc=0 mode=0
  send-keys -X scroll-up 不在 copy-mode: rc=1 out=[not in a mode]
  ```
- **单条命令状态的 if-shell（两边一致）**：
  ```
  if-shell -F -t %0 '#{pane_in_mode}' 'send-keys -X -t %0 scroll-up' 'copy-mode -t %0'
    mode=0 → call1 rc=0 mode=1 pos=0（走 else copy-mode）
    call2 rc=0 mode=1 pos=1 ; call3 rc=0 pos=2（走 then scroll-up）
  ```
  `-F` 直接把 format 展开结果当布尔（`cmd-if-shell.c:87-108`），不 spawn shell，无 shell 注入面。`-t s1:0` 版本同样工作（作用于窗口当前 active pane）。
- **target 语义**：`display-message -p -t s1:0 '#{pane_id}'` 返回该窗口 active pane（实测先选 `%1` 后返回 `%1`）；格式变量 `window_width/window_height/pane_left/pane_top/pane_width/pane_height/pane_active/pane_in_mode/window_zoomed_flag` 两版都可用。`select-pane/-resize-pane/copy-mode/send-keys -t s1:0` 都作用于 `s1:0` 的 active pane；要指定非 active pane 用 `%id`。
- **多会话/无 client（probe1/2）**：有 s1、s2 时无 `-t` 的 `display-message -p` 返回 `s2:0.%5`，无 `-t select-pane` 作用在 s2；`switch-client -t s1`（无 client）→ `no current client` rc=1；`display-panes -t s1` → `can't find client: s1` rc=1。pty 真实 client `/dev/pts/14` 附着 s1 后：`switch-client -c /dev/pts/14 -t s2` rc=0，`list-clients` 显示 `session=s2`；`-c nosuch` rc=1 `can't find client: nosuch`。
- **3.7-only copy-mode flag**：`copy-mode -d -t %p` 在 3.4 `rc=1 command copy-mode: unknown flag -d`，3.7 `rc=0`；`-S` 同理。

### 4. omegag 语法真实校验（MEASURED）
用隔离 `HOME/XDG_CONFIG_HOME/XDG_RUNTIME_DIR/TMUX_TMPDIR/TMPDIR` 运行 `/home/vgpnk/Projects/omegag/target/release/ds4cc --dry-run --no-tray -v`（二进制 2026-12-09 21:27，晚于 `src/mapper.rs` mtime，`git status` 干净；`--dry-run` 跳过 injector，`--no-tray` 跳过 tray；`instance::acquire` 使用隔离 `XDG_RUNTIME_DIR`）：
```
INFO Loaded config from .../ds4cc/config.toml
INFO --dry-run: input is decoded and logged; nothing is injected or grabbed
INFO --no-tray: running without tray icon
INFO Waiting for a controller (udev hotplug)
INFO Signal 15 received, shutting down
```
配置含 22 条 `tmux:` 值（含 `'#{pane_in_mode}'`、`{left-of}`、`-t main:0`、带空格单引号命令串），**无任何 `unknown button mapping`**。把 `cross` 改成 `tmux:send-keys 'unterminated` 后：
```
WARN unknown button mapping "tmux:send-keys 'unterminated"
```
证明校验路径真实生效且上述写法全部被接受。`resolve` 顺序（`mapper.rs:589-640`）：空 → tmux action 名（检测绑定/默认表）→ Claude 绑定 → `launcher:` → `resolve_grammar`（`tmux:` 等）→ 裸组合键；`tmux:` 前缀不会撞上 `default_key_for_action`（`mapper.rs:366-393` 只认 12 个默认 action 名）。

## Implications for bettermux

### 确定性映射表（全部命令/flag 已对 3.4 & 3.7 校验）
约定：`<sess>` 会话名；`<win>` = `<sess>:<window_index>`（作用于 active pane）；需要固定 pane 时用 `%<id>`；`<step>` 由幅度算出。

**A. nav / dpad / sticks → 焦点或 resize**
| 输入（快照字段） | 触发条件 | tmux 命令 |
|---|---|---|
| `dpad.dir` 或 `nav` 单轴 | `up/down/left/right` | `select-pane -t <win> -U/-D/-L/-R` |
| `nav` 对角 | `up-left/up-right→-U`；`down-left/down-right→-D`（垂直优先，单命令确定性） | `select-pane -t <win> -U/-D` |
| `sticks.left.dir` + L2 按下（或 `L2_full`） | `dir != none`，`magnitude ≥ 0.2` | `resize-pane -t <win> -U/-D/-L/-R <step>`（`-L/-U` 缩小，`-R/-D` 放大） |
| `sticks.right.dir` | `dir != none` 且不在 copy-mode（driver 查 `#{pane_in_mode}`） | `resize-pane -t <win> -L/-R/-U/-D <step>` |
| `sticks.right.dir` | 在 copy-mode | `if-shell -F -t <win> '#{pane_in_mode}' 'send-keys -X -t <win> scroll-up/scrolldown' ...` |
| 无输入 | `dir == none` | 不发命令 |
- `step = clamp(round(magnitude * 4), 1, 5)`（0.2→1，0.5→2，1.0→4；上限 5 防抖）；固定配置可用 2。
- 边缘处理：若不想环绕，先用 `list-panes -t <win> -F '#{pane_id} #{pane_left} #{pane_top} #{pane_width} #{pane_height}'` 判断目标方向是否存在；不要让 driver 依赖 `{up-of}` 做非环绕（它同样会 wrap）。
- 窗口焦点：`l1 → previous-window -t <sess>`，`r1 → next-window -t <sess>`，`l3 → last-window -t <sess>`，`select-window -t <sess>:<idx>`（相对 `+`/`-` 也可用）。避免 `switch-client`（detached 失败），除非能拿到 `list-clients` 的 client 名并显式 `-c`。

**B. 倾斜（pose）→ copy-mode/scroll 或 pane resize**
先做状态机（driver 侧）：进入阈值 15°（`TILT_DEAD_ZONE_DEG`），退出阈值 10°（20° 滞回可选），只在**类别变化**时触发；`upside down` 用 `upY <= -0.7`。用 `pitch_deg/roll_deg` 与 `pose.tilt` 双重一致才动作（`tiltWords` 与数值同源）；动态加速度会污染重力方向而快照未带 0.97–1.03 g gate，建议至少连续 2 个窗口样本或直接读 `windowStats` 校验 `accelMagnitudeG`。
| tilt 分类 | 动作（单条可执行命令） |
|---|---|
| `nose up N deg` | `copy-mode -u -t <win>`（已进 copy-mode 仍 page-up，实测 18→36）或 `if-shell -F -t <win> '#{pane_in_mode}' 'send-keys -X -t <win> page-up' 'copy-mode -u -t <win>'` |
| `nose down N deg` | `copy-mode -t <win>`（仅进入）或 `if-shell -F -t <win> '#{pane_in_mode}' 'send-keys -X -t <win> page-down' 'copy-mode -t <win>'` |
| `tilted right/left N deg`（`roll_deg` 主导） | `resize-pane -t <win> -R/-L <step>`；`step = clamp(round(|roll_deg|/15), 1, 4)` |
| `on its side`（`|roll| ≥ 60`） | `resize-pane -Z -t <win>`（zoom 切换；边沿触发一次） |
| `upside down` | `copy-mode -q -t <win>`（退出 copy-mode；无模式也 rc=0） |
| `flat face up`（≤15°） | 无 |
- 连续倾斜滚动：driver 以 ~8–10 Hz 限速重复发 `if-shell -F ... scroll-up/down`（每步 1 行）或进入模式后一次性 `page-up/down`；omegag 静态按钮只能单次执行，不能表达持续倾斜。
- 3.7-only 的 `copy-mode -d` 不要用；用 `if-shell -F` 或公共 `-u`/`-q`。

**C. 触摸 3x3 网格 → 按几何选 pane**
- **静态 token 映射**（可直接放进 `tmux:` 值；3.4/3.7 均支持，无 shell）：
  `top-left→{top-left}`, `top→{top}`, `top-right→{top-right}`, `left→{left}`, `center→无动作`, `right→{right}`, `bottom-left→{bottom-left}`, `bottom→{bottom}`, `bottom-right→{bottom-right}`。
  **带窗口限定的 token 目标两版均有效（MEASURED）**：`select-pane -t '<sess>:<win>.{top-left}'`（实测 `s1:0.{top-left}→%0`、`s1:0.{bottom-right}→%2`、`s1:0.{top}→%3`、`s1:0.{left-of}→%3` rc=0）；`s1:0.top-left` 也有效；`s1:{top-left}` 报 `can't find window` 不可用。因此 omegag 静态配置可写 `tmux:select-pane -t main:0.{top-left}` 等，完全确定且不依赖当前 client。
  token 行为基于 target 窗口的 active pane（`{left-of}` 等）或窗口采样点（`{top-left}` 等），不是任意指定 pane。
- **几何解析**（推荐 bettermux driver；两版均 MEASURED 支持）：
  1. 取 active touch：`touches` 按 `slot` 升序（低 slot 优先；`readTouches` 只包含 active 槽，最多 2 个）。
  2. 查询：`tmux display-message -p -t <win> '#{window_width} #{window_height}'`；`tmux list-panes -t <win> -F '#{pane_id} #{pane_left} #{pane_top} #{pane_width} #{pane_height}'`。
  3. 取网格单元中心：`gx=(cell_x+0.5)/3`，`gy=(cell_y+0.5)/3`（比原始 `norm_x/norm_y` 更抗边缘抖动；中心 cell=keep active pane 可映射当前 active `%id` 做幂等），映射到窗口格坐标 `x=clamp(floor(gx*W),0,W-1)`、`y=clamp(floor(gy*H),0,H-1)`；选矩形包含 `(x,y)` 的 pane，若落在边框/无包含则取到矩形 L1 距离最小者，平局按 `(pane_top, pane_left, pane_id)` 排序取第一（确定性）。
  4. 执行 `tmux select-pane -t %<id>`。
- 单元格边界固定：`cell_x=floor(raw_x*3/1920)`、`cell_y=floor(raw_y*3/1080)`，clamp 0..2（raw=640→1, 1280→2；y=360→1, 720→2）。
- 注意 `{top}`/`{left}` 的中心采样会落到 border 上被前一个 pane 匹配（2-pane hsplit `{top}→左`），并且 3.4/3.7 布局取整有 1 格差；这是不要硬编码 pane 坐标的证据。

**D. 按钮 → tmux 命令（omegag `[buttons]` 直接可写）**
| 按钮字段 | 建议值（`<win>`/`<sess>` 替换成实际名，如 `main:0` / `main`） |
|---|---|
| `dpad_up/down/left/right` | `tmux:select-pane -t <win> -U/-D/-L/-R` |
| `l1` / `r1` | `tmux:previous-window -t <sess>` / `tmux:next-window -t <sess>` |
| `l2` / `l2_full` | `tmux:resize-pane -t <win> -L 2` |
| `r2` / `r2_full` | `tmux:resize-pane -t <win> -R 2` |
| `triangle` | `tmux:copy-mode -t <win>` |
| `circle` | `tmux:copy-mode -q -t <win>` |
| `cross` | `tmux:resize-pane -Z -t <win>` |
| `square` | `tmux:new-window -d -t <sess> -c ~`（去掉 `-d` 则选中新窗口） |
| `share` | `tmux:if-shell -F -t <win> '#{pane_in_mode}' 'send-keys -X -t <win> scroll-up' 'copy-mode -t <win>'` |
| `mute` | `tmux:if-shell -F -t <win> '#{pane_in_mode}' 'send-keys -X -t <win> scroll-down' 'copy-mode -t <win>'` |
| `options` | `tmux:select-layout -t <win> next-layout` |
| `touchpad` | `tmux:select-pane -t {last}` 或 `tmux:last-pane -t <win>` |
| `touchpad_long` | `tmux:select-layout -t <win> tiled` |
| `ps` | `tmux:last-pane -t <win>` |
| `l3` | `tmux:last-window -t <sess>` |
| `r3` | `tmux:swap-pane -U -t <win>` |
- TOML 写法要点：外层用 TOML 双引号，内部命令片段用单引号（`parse_argv` 会剥掉单引号，传给 tmux 一个含空格的 argv 元素，例如 `if-shell -F` 的两个命令串）。`{top-left}`、`#{pane_in_mode}`、`$HOME` 均不被 omegag 展开（`parse_argv` 只做引号/反斜杠）。不要用未加 `tmux:` 的裸命令名（会被 `default_key_for_action`/`parse_sequence` 误判或 `unknown button mapping`）。
- 单次执行/无连发：omegag 的 `tmux:` 每次按下只 spawn 一次 tmux，无 repeat（`repeat:` 只接受键盘 combo）；连续导航/缩放由 bettermux 侧限速循环或重复按钮事件实现。
- 目标策略：ds4cc/omegag 是独立服务，一般没有 `TMUX`/client 上下文；静态配置里务必写死 `-t <sess>:<win>`（或 `%id`），不要依赖 tmux 的“当前会话”（多会话时是最近使用会话，非确定）。若需要指定 socket/版本，可在 argv 前用 tmux 全局参数：`tmux:-L <socket> -f /dev/null select-pane ...`（`-L` 已在实测中作为前置参数与 3.4/3.7 一起运行；`-f` 仅在启动 server 时生效）。
- `break-pane -d`/`join-pane`/`move-pane`/`rotate-window -DUZ` 两边存在且参数一致，可作为可选高级按钮；`new-pane` 是 3.7-only，禁止用。
- 不要用 `copy-mode -d/-S`、`switch-client -O`、`split-window -p/-k/-m/-s/-S/-R`（3.4 报 unknown flag）；不要用 3.7 新增布局名。

### E. bettermux 建议 API/结构
- 纯函数层 `spatialToAction(snapshot, config) -> Action[]`：
  - `Action = { tmux: string[] } | { noop: true }`，每个 action 输出即 argv（便于直接喂 `tmux` 或生成 omegag `tmux:` 字符串；序列化规则与 `parse_argv` 一致：含空格参数用单引号包裹，`'` 和 `\` 转义）。
  - 状态机（tilt 滞回 + 边沿触发、stick 方向/幅度量化、touch 当前槽）放 driver；纯函数只做单快照映射。
  - 每次动作前可 `if-shell -F` 处理模式分支，避免 read-modify-write 竞态（两次 tmux 调用之间状态可能变）。
- 测试：用真实 3.4/3.7 二进制 + 隔离 `TMUX_TMPDIR`/`-L` 验证生成命令 rc=0；用 `rosebutton-agent/src/pad/fixtures/*.hex` 的快照（`touch-*`, `dpad-up-right`, `left-stick-up`, `roll-right-45`, `nose-up-60`）做输入表；对生成给 omegag 的配置跑 `ds4cc --dry-run --no-tray -v` 断言无 `unknown button mapping`。
- 读取方向输入时直接用 `dpad`、`sticks.left`、`sticks.right` 三个原始字段而非合并后的 `nav`，才能实现“dpad/左摇杆=焦点、右摇杆=resize”；只有单动作配置才用 `nav`。

## Open questions
- **omegag 是否要扩展 spatial 配置 schema**：现有 `ButtonsConfig` 只能表达按钮与 touchpad 点击；nav/左摇杆/右摇杆/倾斜/3x3 触摸网格的连续映射在 omegag 中无处配置（除非改 omegag 源码，或 bettermux 单独作为驱动）。需 Main 决定方向。
- **3.7 floating panes**：3.7 `window_get_active_at` 按 `w->z_index` 遍历且包含 floating pane 边框（`tmux-3.7/window.c:623-716`）；4-pane 几何/`{top-*}` token 在含 floating pane 时的选择语义未做实测，需在 3.7 上补测（3.4 无 floating）。
- **倾斜 gravity gate**：rosebutton-agent `SpatialSnapshot` 未暴露 `accelMagnitudeG`/`tiltFromAccel().valid`，动态运动时 `tiltWords` 仍会给出倾角；若 bettermux 只消费 snapshot JSON，需要增加有效位或窗口稳定性门限（参考 `rosebutton/src/capture/hid/spatial.ts` 的 0.97–1.03 g gate）。
- **多会话目标解析**：无 client 时如何确定“用户正在看的会话”？可用 `list-clients`（无附着 client 时为空）+ 环境变量 `TMUX`/`TMUX_PANE`（ds4cc 服务通常没有）；需要产品级约定（配置写死 session 名，或由 bettermux 选最近 active 会话）。
- `switch-client` 在无 `-c` 但有 client 附着时实测返回 rc=0，但其是否/切换了哪个 client 未在本 lane 复测（pty 测试只验证了 `-c /dev/pts/N` 的确定行为）。
