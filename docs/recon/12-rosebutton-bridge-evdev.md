# 12 — rosebutton bridge/evdev.mjs

## Verdict

- **evdev 链路本身完好且独立**：`/home/vgpnk/Projects/rosebutton/bridge/evdev.mjs`（496 行，18,505 B，sha256 `d053dfe8…80dc`）与 `evdev-codes.mjs`（1,658 行，39,160 B）均未被清零，blob 与 git index 一致；只 import Node 内建模块与 `./evdev-codes.mjs`，不依赖 `server.mjs`/`ingest.mjs`/`ir.mjs`。[MEASURED]
- **单测全绿**：`node --test bridge/test/evdev.test.mjs` = 12/12 pass，0 fail，457 ms（Node v24.23.0）。[MEASURED]
- **fixture 解析与 auto 选择符合预期**：`proc-bus-input-devices.txt`（280 行）解析出 26 个设备（全部有 `eventPath`）；`resolveDeviceSelection(devices,'auto')` 恰好选中 4 个 DualSense 节点：`event21` gamepad、`event22` motion、`event23` touchpad、`event24` headset；`all`=26；`ds4cc-virtual-input`（event25）被 auto 排除。[MEASURED]
- **当前主机无 DualSense 硬件**：实时 `/proc/bus/input/devices` 中 `054c` 计数 0，`auto` 返回 `[]`；实时 `event21` 现在是 HDA NVidia HDMI/DP 音频节点（不是 fixture 里的手柄）。[MEASURED]
- **权限可用**：`vgpnk` 属于 `input` 组（gid 992），`/dev/input/event*` 为 `crw-rw---- root:input`；以 `O_RDONLY|O_NONBLOCK` 实测打开实时 `/dev/input/event21` 成功，read 返回 `EAGAIN`（非阻塞无事件）。[MEASURED]
- **worktree 的 server 链路是坏的**：`bridge/server.mjs`、`ingest.mjs`、`ir.mjs`、`README.md` 均为 0 字节；`rosebutton-bridge` user service inactive，127.0.0.1:5180 未监听。git index 中 `server.mjs` 679 行，import `./evdev.mjs` 以及零字节的 `./ingest.mjs`、`./ir.mjs`，故 **bettermux 不能依赖 worktree 的 server.mjs**。[MEASURED + SOURCE `git show :bridge/server.mjs:1-23`]
- **发现两处契约不一致**：① `src/core/schema.ts:509` 注释写 `timeUs` 为 `CLOCK_MONOTONIC µs`，但 `bridge/evdev.mjs:254` 与 server `/clock` 明确“未发 EVIOCSCLOCKID，evdev 默认 CLOCK_REALTIME”，data 带 `clockDomain:'realtime'`；② `NativeTapData` 接口缺 `clockDomain/sec/usec/synDropped`；③ `ingest.mjs:17,250` 只允许 channel `ir|environment|device-command`，`native-tap` 不能 POST `/ingest/v1/observations`。[SOURCE + MEASURED]
- **EvdevTap 行为已实测**：注入假 handle 分片喂 24 字节事件流，成功解码、跨 read 拼接残片、4 ms ABS 节流、SYN_DROPPED 丢弃至下一 SYN_REPORT、packet 递增均符合源码；tap 状态 `open:true`，无错误。[MEASURED]

## Evidence

### 1. 文件完整性与依赖边界

```text
$ wc -l bridge/evdev.mjs bridge/evdev-codes.mjs   # 496 / 1658
$ sha256sum bridge/evdev.mjs   # d053dfe806dcfb1443a0fd2f2da8bb3bf12470b8ba0095d47b0c602d0bf380dc
$ git show :bridge/evdev.mjs | sha256sum          # 同上（工作树 == index）
$ git ls-files -s bridge/evdev.mjs                # 3f082d7e…  bridge/evdev.mjs
$ wc -l bridge/test/fixtures/proc-bus-input-devices.txt  # 280
```

`bridge/evdev.mjs:1-5` 仅 import：`node:fs`、`node:fs/promises`、`node:path`、`node:timers/promises`、`./evdev-codes.mjs`。`package.json:7-9` 要求 `node >=24`，零 npm 运行时依赖。

### 2. 单测（MEASURED）

```text
$ TMPDIR=/fast/scratch/ufotmux/recon-tmp/12-rosebutton-bridge-evdev \
  ~/.local/share/fnm/aliases/default/bin/node --test bridge/test/evdev.test.mjs
✔ captured host registry parses DualSense topology and capability bitsets
✔ auto excludes host keyboards and mice; all and explicit paths opt in
✔ x86_64 input_event decoding is signed, little-endian, and microsecond exact
✔ SYN_REPORT groups packet ids and obsIds retain every raw field
✔ SYN_DROPPED is explicit and discards events until the next SYN_REPORT
✔ a failed node is reopened through fresh discovery, including a renamed event path
✔ an empty auto selection opens a controller that appears later
✔ permission errors are reported once while status is unchanged, and recovery notifies
✔ changed open errors report again while identical errors stay deduped
✔ repeated discovery failures report once and recovery notifies
✔ recovery retries an absent controller with backoff instead of busy-looping
✔ ABS rate limiting uses kernel timestamps and keyboard controls include location
ℹ tests 12  ℹ pass 12  ℹ fail 0  ℹ duration_ms 457.357817
```

### 3. Fixture 与 live 探测（MEASURED）

```text
fixture devices: 26 with eventPath: 26
auto: /dev/input/event21:gamepad:Sony … DualSense Wireless Controller |
      /dev/input/event22:motion:Sony … Motion Sensors |
      /dev/input/event23:touchpad:Sony … Touchpad |
      /dev/input/event24:headset:Sony … Headset Jack
event21 { vendorId:'054c', productId:'0ce6', uniq:'bc:c7:46:34:c5:66', handlers:['event21','js0'], role:'gamepad' }
event21 KEY=[304,305,307,308,310,311,312,313,314,315,316,317,318] ABS=[0,1,2,3,4,5,16,17]
event22 ABS=[0,1,2,3,4,5]  role=motion
event23 KEY=[272,325,330,333] ABS=[0,1,47,53,54,57]  role=touchpad
event24 SW=[2,4]  role=headset
event25 ds4cc-virtual-input role=null KEY bit304=false ABS bit16=false
live open event21 OK, read: EAGAIN
live devices: 22 auto: []
live DualSense count: 0
```

Chunked EvdevTap 探测（默认 `absMinIntervalMs=4`，37 字节首片跨 read 边界）：

```text
status: [{"devicePath":"/dev/input/event21","deviceName":"Sony … DualSense …","open":true,"error":null}] errors: []
0 0 BTN_SOUTH 1 control=face.bottom kind=event dropped=false
0 0 ABS_X 128 control=axis.lx kind=sample dropped=false
0 0 SYN_REPORT 0 kind=event
1 1 SYN_REPORT 0 kind=event
2 2 SYN_DROPPED 0 kind=event dropped=true
2 2 SYN_REPORT 0 kind=event
total observations: 6
# 100:20us 的 ABS_X=129 与上次 11us 差 9us < 4ms 被节流丢弃；SYN_DROPPED 后的 BTN_SOUTH=0 被丢弃
```

### 4. 源码事实（SOURCE）

- **设备发现** `bridge/evdev.mjs:20-81` `parseInputDevices(text)`：按空行分块，解析 `I:`（bus/vendor/product/version 小写补齐 4 位）、`N:` name、`P:` phys、`S:` sysfs、`U:` uniq、`H:` handlers（取首个 `event\d+` 生成 `/dev/input/eventN`，无则 null）、`B:` capabilities（保留原始十六进制位图字符串）。
- **位图测试** `evdev.mjs:83-95` `hasCapability(bitmap, bit)`：假定 64-bit 本机字宽、内核按 MSB 在前打印，`words[words.length-1-index]` + `BigInt` 右移；x86_64 已验证（KEY bit304=true, bit306=false, ABS bit17=true）。
- **选择策略** `evdev.mjs:97-121` `resolveDeviceSelection(devices, selection='auto')`：
  - `all`：所有有 `eventPath` 的设备；
  - `auto`：`vendorId==054c && productId ∈ {05c4,09cc,0ba0,0ce6,0df2}`（DS4/DualSense/Edge），**或** `KEY` 位 0x130（BTN_GAMEPAD/BTN_SOUTH）或 `ABS` 位 0x10（ABS_HAT0X）的任意手柄；
  - 显式列表：逗号分隔，`eventN` 自动补 `/dev/input/`；未匹配路径生成空 capability 的合成 device 对象（name=basename）。
- **角色** `evdev.mjs:144-150` `dualSenseRole(device)`：先要求是 PlayStation 产品，再按 name 正则 `/Motion Sensors/i → motion`、`/Touchpad/i → touchpad`、`/Headset Jack/i → headset`，否则 `gamepad`。注意 DS4 的 3 个 PID 也被标成这些角色名。
- **事件解码** `evdev.mjs:123-133` `parseInputEvent`：x86_64 24 字节 `struct input_event` = 两个 `int64 LE`（sec, usec）+ `u16 LE` type + `u16 LE` code + `s32 LE` value，`timeUs = sec*1e6+usec`；不足 24 字节抛 RangeError。`eventTypeName`/`eventCodeName` 用 `evdev-codes.mjs` 的 `EVDEV_CODE_NAMES`（EV/SYN/KEY/ABS/MSC/SW/REL）。
- **控制映射** `evdev.mjs:152-208` `canonicalControl(device,type,code)`（未知事件返回 `undefined`，原始事件仍照常发出）：
  - gamepad EV_KEY：`BTN_SOUTH/EAST/NORTH/WEST → face.bottom/right/top/left`，`BTN_TL/TR → shoulder.left/right`，`BTN_TL2/TR2 → trigger.left/right`，`BTN_SELECT/START/MODE → select/start/meta`，`BTN_THUMBL/THUMBR → stick.left/right`，`BTN_TRIGGER_HAPPY1..4 → paddle.left.bottom/right.bottom/left.top/right.top`；
  - gamepad EV_ABS：`ABS_X/Y/RX/RY → axis.lx/ly/rx/ry`，`ABS_Z/RZ → trigger.left/right`，`ABS_HAT0X/Y → dpad.x/y`；
  - motion EV_ABS：`ABS_X/Y/Z → motion.accel.x/y/z`，`ABS_RX/RY/RZ → motion.gyro.x/y/z`；`MSC_TIMESTAMP → status.sensorTimestamp`；
  - touchpad EV_KEY：`BTN_LEFT → touchpad.click`，`BTN_TOOL_FINGER → touch.finger`，`BTN_TOUCH → touch.contact`，`BTN_TOOL_DOUBLETAP → touch.doubletap`；EV_ABS：`ABS_X/Y → touch.x/y`，`ABS_MT_SLOT/POSITION_X/POSITION_Y/TRACKING_ID → touch.slot/mt.x/mt.y/trackingId`；
  - headset：`SW_HEADPHONE_INSERT → status.headphone`，`SW_MICROPHONE_INSERT → status.microphone`；
  - 其余 EV_KEY 回退：`DOM_CODE_BY_KEY_CODE[code]`（173 项，如 30→KeyA、42→ShiftLeft、96→NumpadEnter）→ `key:<DomCode>:<location>`（location 0 普通/1 左修饰/2 右修饰/3 Numpad）；鼠标 `BTN_LEFT/RIGHT/MIDDLE/SIDE/EXTRA → mouse.left/right/middle/back/forward`。
- **NativeTapEncoder** `evdev.mjs:210-281`：
  - 观察对象：`schema:'rosebutton.observation/1'`，`kind` = EV_ABS/EV_MSC → `'sample'`，其余 `'event'`；`channel:'native-tap'`；`obsId = tap:<eventPath>:<epoch>:<packet>:<sec>:<usec>:<type>:<code>:<value>`；`deviceKey = uniq || vendorId:productId:eventPath`；`seq = packet`；`arrivalIndex` 每 encoder 自增；`t = {domain:'realtime', value:timeUs, unit:'us'}`；`stage:'kernel'`；
  - `data`：`devicePath, deviceName, vendorId, productId, type, typeName, code, codeName, value, packet, timeUs, clockDomain:'realtime', sec, usec`，可选 `control`、`synDropped:true`；
  - `SYN_REPORT(0,0)` 把 `packet` 加 1；`SYN_DROPPED(0,3)` 置 `desynced=true` 并发出带 `synDropped` 的观察，之后丢弃非 SYN 事件直到下一个 `SYN_REPORT`（该 SYN_REPORT 清除 desynced 并正常发出）；`desynced` 时再来 `SYN_DROPPED` 返回 null；
  - ABS 节流：按 `event.code` 记 `lastAbsUs`，若 `timeUs >= previous && timeUs - previous < absMinIntervalUs` 直接返回 null（默认 4 ms；SYN/按键不受限）。
- **EvdevTap** `evdev.mjs:289-496`：
  - 只读非 grab：`openImpl(path, O_RDONLY|O_NONBLOCK)`，**不发任何 ioctl、不写设备**（因此不会切时钟、不设 FF、不读 absinfo）；
  - `start()` 并行 `#open` 所有设备；`#readLoop` 分配 `24*512` buffer，循环 `handle.read(buffer, carried, len, null)`，`EAGAIN`/EOF 时 `delay(5)`；按 24 字节切分并保留跨 read 残片；
  - 出错（ENODEV 等）或打开失败（EACCES/EPERM 转 `permissionError` 文案）时经 `onError` 去重上报，并在提供 `discover` 时进入 `#recover`：`reopenMinDelayMs`（默认 1000）起指数退避到 `reopenMaxDelayMs`（默认 10000），重新调用 `discover()` 发现新路径（支持 event 号变化）、打开缺失节点、清理已消失且未打开的 status；全部健康时 `onRecover()`；
  - `getStatus()` 返回 `[{devicePath, deviceName, open, error}]`；`stop()` 中止退避、关闭 handle、等待 read/recovery 结束。
- **权限错误文案** `evdev.mjs:283-287`：EACCES/EPERM 时提示加入 `input` 组并重新登录（`sudo usermod -aG input "$USER"`）或单节点 ACL（`sudo setfacl -m u:"$USER":r <path>`），并声明 bridge 从不改系统配置。

### 5. server.mjs 契约（仅来自 `git show :bridge/server.mjs`，工作树为 0 字节）

- 启动参数 `--evdev auto|all|off|/dev/input/eventN,...`（`:28,122-128`）；service 单元用 `--evdev auto --no-public-origins --token-file %t/rosebutton-bridge.token`（`bridge/rosebutton-bridge.service:15`）。
- `start()` 里 `discover = readFile('/proc/bus/input/devices') → parseInputDevices → resolveDeviceSelection`，构造 `EvdevTap({devices, discover, absMinIntervalMs, onObservation: publish, onError, onRecover})`（`:582-617`）。
- `publish()`（`:564-573`）把 `channel==='native-tap'` 的观察广播给**所有** SSE 订阅者（重写 `sessionId` 为订阅者 session、重写 `arrivalIndex` 为其自增计数），以 `id: <obsId>\nevent: observation\ndata: <JSON>\n\n` 发送；其他 channel 只发给同 session。
- 路由（均需 token：`Authorization: Bearer` 或 `?token=`，`/ingest` 与 IR 端点拒绝 query token；`:390-439`）：
  - `GET /health`（`:442-451`）→ `{ok, service:'rosebutton-bridge', version:1, cdpUrl, evdev:{enabled, discoveryError, devices: tap.getStatus()}, sessions}`；
  - `GET /clock`（`:453-465`）→ `{monoUs, realtimeUs, evdevClock:'realtime', …}`；
  - `GET /tmux/dictionary`（`:467-470`）、`GET /events?session=...` SSE（`:472-492`）、`POST /cdp/inject`（`:494-505`）、`/ir/transmit`、`/ir/status`；
  - `POST /ingest/v1/observations`（`:390-397` 转 `ingest.mjs`）校验后 publish，但 `ingest.mjs:17,250` 的 `ALLOWED_CHANNELS` 只有 `ir|environment|device-command`，**native-tap 观察会被 400 拒绝**；
  - 绑定 `127.0.0.1`（`:621`），默认端口 5180。
- 文档 `bridge/README.md`（index 内容）确认：auto 仅开 PlayStation 控制器节点 + 广告 `BTN_GAMEPAD`/`BTN_SOUTH`/`ABS_HAT0X` 的节点，不打开普通键鼠；`all` 才抓键盘并打印一次性警告；ABS 默认每轴每 4ms 一次，可用 `--abs-min-interval-ms 0` 关闭。

### 6. 硬件语义参考（`docs/recon/11-linux-chain.md`，SOURCE）

- 四节点共享 `uniq=bc:c7:46:34:c5:66`、`id=0003:054c:0ce6:8111`（`:81-86`）。
- gamepad absinfo（`:128-150`）：`ABS_X/Y` 0..255（128 静止）、`ABS_RX/RY` 0..255、`ABS_Z/ABS_RZ` 是 L2/R2 扳机 0..255、`ABS_HAT0X/Y` -1..1。命名陷阱：evdev `ABS_Z/ABS_RZ` 是扳机、`ABS_RX/RY` 是右摇杆（与 HID usage 相反）。
- motion（`:258-270, 287-302`）：`ABS_X/Y/Z` = 加速度计（±32768，1g=8192，内核已按 feature 0x05 校准）、`ABS_RX/RY/RZ` = 陀螺仪（±2097152，1°/s=1024）；`MSC_TIMESTAMP` 是驱动换算的 µs 时间戳（与报文内 0.33µs 设备计数器不同）。
- touchpad（`:83, :301`）：`ABS_MT_POSITION_X/Y` 范围 1920×1080（0..1919 / 0..1079），2 个 slot，`BTN_LEFT` 为触摸板点击；无压力/面积；mute 键不产生 evdev 事件（`:300`）；电量/LED/麦克风静音只在 hidraw/`power_supply`/`leds`。

## Implications for bettermux

1. **直接复用 `evdev.mjs`，绕开坏掉的 server**：用绝对路径动态 import `/home/vgpnk/Projects/rosebutton/bridge/evdev.mjs`（ESM，Node >=24；只依赖同目录 `evdev-codes.mjs`）。不要 import 工作树的 `bridge/server.mjs`（0 字节）或其传递依赖 `ingest.mjs`/`ir.mjs`（同为 0 字节）。若需要参考 server 逻辑，从 `git show :bridge/server.mjs` 或 `.tower/worktrees/color-join/` 读取（只读）。
2. **最小 live DualSense 接入模板**（纯 ESM，无需 token/HTTP）：
   ```js
   import { readFile } from 'node:fs/promises';
   import { parseInputDevices, resolveDeviceSelection, EvdevTap } from '/home/vgpnk/Projects/rosebutton/bridge/evdev.mjs';
   const discover = async () => resolveDeviceSelection(
     parseInputDevices(await readFile('/proc/bus/input/devices', 'utf8')), 'auto');
   const tap = new EvdevTap({
     devices: await discover(),
     discover,                       // 必须提供，才能热插拔/event 号变化恢复
     absMinIntervalMs: 4,            // 或 0 关闭节流
     onObservation: (o) => { /* o.data.control / o.data.codeName / o.data.value / o.schema */ },
     onError: (msg) => { /* 权限/拔插错误，已去重 */ },
     onRecover: () => { /* 全部节点恢复 */ },
   });
   await tap.start();                // 记得在退出时 await tap.stop()
   ```
   若希望按事件循环被动接收，也可直接读 `/dev/input/eventN` 的 24 字节记录并调用 `parseInputEvent` + `NativeTapEncoder`（自行管理 buffer 残片与 SYN_REPORT/DROPPED）。
3. **消费观察对象**：以 `data.control` 作为语义键（`face.bottom`、`axis.lx`、`trigger.left`、`dpad.x`、`motion.gyro.x`、`touch.mt.x`、`status.sensorTimestamp`、`touchpad.click`、`status.headphone` 等），以 `data.type/code/codeName/value/packet` 保留原始证据；用 `SYN_REPORT` 的 `packet` 把同一帧的多个事件分组；`data.synDropped` 出现时丢弃该 epoch 内直到下一帧的状态推断（重新基线化摇杆/按键）。`deviceKey` 对 DualSense 是 MAC `uniq`，`epoch` 每次打开递增，重连后不要跨 epoch 比较 `packet/timeUs`。
4. **数值归一化**：tap 不发 ioctl，拿不到 absinfo，bettermux 需内置/文档化范围（见 Evidence §6）：摇杆/扳机 `(v-128)/127` 或 `v/255`（按需死区）、dpad -1/0/1；加速度 `v/8192 g`、陀螺仪 `v/1024 °/s`（已是校准值）；触摸板 x/1919、y/1079，并自行维护 `ABS_MT_SLOT` + `ABS_MT_TRACKING_ID` 的双指状态机（`TRACKING_ID=-1` 表示抬起）；motion 的 `MSC_TIMESTAMP` 可作设备侧采样时间参考。DualSense 的 mic mute、电量、灯效不在 evdev 中，需 hidraw/output report（本 lane 不涉及，且非只读）。
5. **安全/隐私/共存**：`auto` 只选控制器节点，绝不含普通键盘/鼠标；不要把 `all` 作为默认（会流式传输键入内容）。EvdevTap 只读、不 grab、不写设备，能与 `ds4cc`、Chromium、Hyprland 同时读同一节点；但 `ds4cc` 若 grab 了节点也不影响 evdev 其他读者（evdev 分发非独占），只是 `ds4cc` 可能自己合成虚拟键盘 `event25`（auto 已排除）。权限错误直接把 `permissionError()` 文案展示给用户；不要打印/读取 bridge token。
6. **若以后要走 bridge SSE**：契约是 `GET http://127.0.0.1:5180/events?session=<id>&token=<token>`，`event: observation` 行携带 JSON（`schema:'rosebutton.observation/1'`，native-tap 观察的 `sessionId`/`arrivalIndex` 会被 bridge 改写）；`GET /health` 看 `evdev.devices[].open/error` 与 `discoveryError`；`GET /clock` 取 `evdevClock:'realtime'` 对齐（native-tap `t.domain='realtime'` 而 DOM/Gamepad 是 perf）。注意 `/ingest` 不接受 `native-tap`，且当前 server 在 worktree 中是 0 字节、服务未运行——在修复前 bettermux 应直接内嵌/导入 `evdev.mjs` 而不是依赖 SSE。
7. **已知坑**：
   - `schema.ts` 注释与 bridge 实际时钟域冲突（`CLOCK_MONOTONIC` vs `realtime`）；bettermux 应信任 `data.clockDomain` 与 `/clock.evdevClock`，不要按 schema 注释把 `timeUs` 当单调时钟。
   - `NativeTapData` TS 接口缺 `clockDomain/sec/usec/synDropped`（JSON 里实际存在）；若 bettermux 用 TS 类型需自行扩展。
   - `dualSenseRole` 的“PlayStation 产品集合”包含 DS4（05c4/09cc/0ba0）与 Edge（0df2），角色名统称 DualSense 角色；Edge 的 `BTN_TRIGGER_HAPPY1..4` 映射到 `paddle.*` 仅 Edge 会出现。
   - `auto` 的通用条件（BTN_GAMEPAD/ABS_HAT0X）会纳入非 PlayStation 手柄；它们没有 DualSense 角色，只会走键盘/鼠标回退映射（`DOM_CODE_BY_KEY_CODE` 对 BTN_* 无项，因此通常无 `control`，仅原始事件）。若 bettermux 只想要 DualSense，按 `vendorId==='054c'` 或 `dualSenseRole(device)` 再过滤。
   - 显式 `eventN` 列表未匹配到 `/proc` 时返回合成设备（无 capability，name 仅 basename），打开失败后靠 `discover` 恢复；无 `discover` 的 EvdevTap 不会自动发现新设备。
   - 硬件当前不在线，以上 live 行为仅由 fixture + 注入 handle 验证；真实 DualSense 的 event 号、`uniq`、轴值范围需插上后复测。

## Open questions

- 真机验证缺口：主机当前无 054c 设备，无法实测真实 DualSense 的 USB/BT event 节点、`eventN` 重命名恢复、以及蓝牙下 `uniq` 是否仍为 MAC（BT 下 uniq 可能为空，此时 `deviceKey` 退化为 `054c:0ce6:/dev/input/eventN`）。
- bettermux 是否需要运行时 `EVIOCGABS` 读取轴范围（会打破 evdev.mjs “绝不 ioctl” 的约束，需另行实现只读 ioctl 层），还是硬编码 DualSense 范围（当前文档已给出实测值）。
- 触摸板双指手势、运动姿态/倾斜计算应放在 bettermux 内还是复用 `rosebutton-agent/src/pad`（本 lane 未读，需对应 lane 确认）；`canonicalControl` 命名与 omegag action 语法（如 `face.bottom` ↔ `cross`）的映射需与 lane 13/omegag 对齐。
- rosebutton 54 个零字节文件是否会被恢复；若恢复，bettermux 是否改用 bridge SSE（需处理 token 文件与 127.0.0.1 权限）而不是直接 import。
- `schema.ts` 的 `CLOCK_MONOTONIC` 注释与 `NativeTapData` 缺字段是文档滞后还是未完成的协议变更，需 owner 确认后再决定是否向 rosebutton 报 bug（本 lane 只读未改）。
