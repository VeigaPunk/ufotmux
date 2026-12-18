# 11 — rosebutton-agent rb_pad / rb_spatial

## Verdict
- **MEASURED**: 默认 `RB_ROSEBUTTON_DIR=/home/vgpnk/Projects/rosebutton` 下 `rb_pad`/`rb_spatial` 对 39/39 个 fixture 全部失败：`Export named 'OBSERVATION_SCHEMA' not found in module '/home/vgpnk/Projects/rosebutton/src/core/schema.ts'`。原因：`src/pad/rosebutton.ts:82` 经 `loadRosebutton("src/capture/hid/index.ts")`（barrel）加载，barrel `export * from "./webhid"`，而 `webhid.ts:13` 值导入 `../../core/schema`；主 checkout 的 `src/core/schema.ts` 是 0 字节。
- **MEASURED**: 覆盖 `RB_ROSEBUTTON_DIR=/home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join` 后 39/39 fixture 均成功（`padTool` + `spatialTool`，exit 0）。另外直接 `import("/home/vgpnk/Projects/rosebutton/src/capture/hid/dualsense.ts")` 在主 checkout 也能成功（该文件只 `import type { Json }`，被擦除）。
- **SOURCE+MEASURED**: 快照/几何是两套纯函数（`src/spatial/geometry.ts` 151 行，`src/pad/measure.ts` ~159 行），除 `type` 导入外无外部/omp/Bun 依赖；`extension/index.ts` 只是 omp 的 `pi.registerTool` 薄包装（zod `{window_ms?}`）。bettermux 可直接复用纯几何/度量文件，或直接加载 `rosebutton/src/capture/hid/dualsense.ts`，均不需要 omp 扩展。
- **MEASURED**: `window_ms` 契约 default `200`、clamp `20..2000`、`Math.round`、非有限→200；实测 `1/12.4/19.6/-50→20`、`2001/5000→2000`、`NaN→200`。fixture 模式下无论 `window_ms` 多小，50 条报告全部进入统计（不按时间裁剪）；`reports=50`、`rate_hz=249.66499034458863`（文本取整 `250 Hz`）。
- **MEASURED**: 文本输出被 `MAX_RESULT_CHARS=600` 截断；fixture 最长 268 字符（`touch-two`），未触发截断；结构化值在 `details`（不发给模型）。
- **SOURCE**: fixture 共 40 个 `.hex`：39 个 50 行 × 64 字节（USB 0x01，含 report id）fixture + `calibration.hex`（1 行 41 字节）。无真实 DualSense 硬件，live USB/BT/Edge 路径未测。

## Evidence

### 1. 运行方式（含 env 语义）
```bash
export TMPDIR=/fast/scratch/ufotmux/recon-tmp/11-rosebutton-agent-pad-spatial
cd /home/vgpnk/Projects/rosebutton-agent
RB_ROSEBUTTON_DIR=/home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join \
RB_PAD_FIXTURE=src/pad/fixtures/rest.hex \
/home/vgpnk/.local/bin/bun -e 'import { spatialTool } from "./src/spatial/index.ts"; const r = await spatialTool({}); console.log(r.text); console.log(JSON.stringify(r.details));'
```
- `RB_ROSEBUTTON_DIR`（`src/paths.ts:4`）与 `RB_PAD_CALIBRATION` 在模块加载/首次读日历时求值：必须启动前 export（`paths.ts:4-12`）。
- `RB_PAD_FIXTURE` 是**文件路径**；`RB_PAD_CALIBRATION` 是 41 字节 hex **值**（不是路径）；fixture 模式下不设则默认读 `src/pad/fixtures/calibration.hex`（`src/pad/session.ts:33-43`）。
- 无 fixture、无设备：`DualSense controller is not connected: cannot open /dev/input/by-id/usb-Sony_Interactive_Entertainment_DualSense_Wireless_Controller-if03-hidraw (ENOENT)`（MEASURED，`isError:true`）。
- 缺失 fixture：`DualSense fixture /nonexistent/foo.hex is not readable: ENOENT`（MEASURED）。
- 默认目录失败（MEASURED，未设 `RB_ROSEBUTTON_DIR`，39 个 fixture 输出均为）：`Export named 'OBSERVATION_SCHEMA' not found in module '/home/vgpnk/Projects/rosebutton/src/core/schema.ts'.`

### 2. 依赖图（SOURCE）
- `extension/index.ts:38-102`: 仅注册 `rb_pad`/`rb_spatial`（`pi.registerTool`，`loadMode:"essential"`，`approval:"read"`），参数都是 `z.object({ window_ms: z.number().int().optional() })`；`toContent` 只传 `text`/`details`/`isError`。
- `src/spatial/index.ts:1-72`: `spatialTool` → `readPadWindow` + `windowStats`/`pitchRollDeg`/`tiltWords` + `geometry.ts`；`stickFromFields`（`normalizeStick`，y 取负）；`readTouches`（仅 active slot）。
- `src/pad/index.ts:12-34,35-125`: `BUTTON_FIELDS`（dpad 在 face 4 键后 `splice(4,0,...)`）；`padTool`；`stickPart`（y 取负）；`triggerPart`；`buttonNames`；`touchPart`（按 1920×1080 归一化）；`batteryText`。
- 纯文件：`geometry.ts` 只依赖 `../pad/constants.ts`(TOUCH_PANEL_WIDTH/HEIGHT=1920/1080)、`../pad/format.ts`(fixed)、`import type { DpadState } from "../pad/rosebutton.ts"`。`measure.ts` 只 `import type { Sample } from "./decode.ts"`。
- 需运行时外部依赖：`session.ts` → `device.ts`（`bun:ffi` 的 `dlopen`/`ioctl`、`Bun.sleep`、`fs`）与 `rosebuttonHid()`（`loadRosebutton("src/capture/hid/index.ts")`）。`decode.ts` 调 `decodeSonyReport`/`calibrateImu`/`parseDualSenseCalibration`。
- `spatial/index.ts` 额外依赖 `../types.ts` 的 `ok/fail`（600 码点 cap）。

### 3. Snapshot / details schema（SOURCE `geometry.ts:65-80` + MEASURED `touch-two.hex`）
`SpatialSnapshot`（`spatialTool` 的 `details`，原样浮点）：
```json
{"window_ms":200,"transport":"usb","rate_hz":249.66499034458863,"reports":50,
 "pose":{"pitch_deg":-9.85400256278401,"roll_deg":-0.2726688296851035,"tilt":"flat face up"},
 "nav":"none",
 "sticks":{"left":{"dir":"none","magnitude":0.0078125,"x":-0.0078125,"y":0},
           "right":{"dir":"none","magnitude":0.028168339562415,"x":-0.015625,"y":0.0234375}},
 "dpad":"none",
 "touches":[{"slot":0,"id":3,"raw_x":100,"raw_y":200,"norm_x":0.052083333333333336,"norm_y":0.18518518518518517,"cell_x":0,"cell_y":0,"zone":"top-left"},
            {"slot":1,"id":7,"raw_x":1800,"raw_y":1000,"norm_x":0.9375,"norm_y":0.9259259259259259,"cell_x":2,"cell_y":2,"zone":"bottom-right"}]}
```
`rb_pad` 的 `details`（`src/pad/index.ts:56-68`，MEASURED rest）：`{window_ms:200, transport:"usb", rate_hz:249.66499034458863, reports:50, still:true, pitch_deg:-9.854…, roll_deg:-0.272…, tilt:"flat face up", accel_g:[-0.00467…,0.98278…,0.17071…], accel_magnitude_g:0.99750…, accel_variance_g2:0.000002639…, gyro_dps:[0.15629…,-0.32216…,0.19291…]}`（注意 `padTool.details` **不含** sticks/touch/buttons，它们在 text 行里）。
`Direction` 9 值：`none, up, up-right, right, down-right, down, down-left, left, up-left`；`TouchZone` 9 值：`top-left/top/top-right/left/center/right/bottom-left/bottom/bottom-right`（`geometry.ts:5-19`）。
`spatialTool` 文本顺序（`geometry.ts:137-150`，MEASURED touch-two，268 字符）：
`space 250 Hz, 50 reports | pose pitch -9.85 roll -0.27 deg | tilt flat face up | nav none | sticks L none 0.01 (-0.01,0.00) R none 0.03 (-0.02,0.02) | dpad none | touch 0:3@100,200 norm 0.052,0.185 cell 0,0 top-left;1:7@1800,1000 norm 0.938,0.926 cell 2,2 bottom-right`
`rb_pad` 文本 rest（MEASURED，235 字符）：
`pad usb 250 Hz, 50 reports | still yes | sticks L(-0.01,0.00) R(-0.02,0.02) | triggers L2 0.00 R2 0.00 | buttons none | accel g (0.00,0.98,0.17) |a| 0.998 | gyro deg/s (0.16,-0.32,0.19) | pitch -9.9 roll -0.3 deg | tilt flat face up | touch none | battery 100% full`
`padTool` 格式：2 位小数坐标/值，`fixed()` 把 `-0.00` 规整为 `0.00`（`src/pad/format.ts:2-5`）；`capText` 上限 600 UTF-16 code units，超出截到 599 + `…`（`src/types.ts:11-34`）。

### 4. 公式（SOURCE，均已实测对照 fixture）

**window_ms / 统计（`measure.ts:4-6,52-98`）**
- `clampWindow`: `undefined`/非有限→200；否则 `min(2000, max(20, round(v)))`。
- `windowStats(samples)`（空数组抛错）：`n=samples.length`；`gyroMeanDps`、`accelMeanG` = 算术平均；`accelMagnitudeG=hypot(mean)`；`accelVarianceG2=max(0, mean(sum of x²+y²+z²) - |mean|²)`（总体方差，三轴求和）。
- `rateHz = (n-1)*3_000_000 / ((last.sensorTicks - first.sensorTicks) >>> 0)`（n≤1 或 span=0 → 0；uint32 处理回绕；不是相邻差分）。sensorTicks 单位 1/3 µs（`decode.ts:17`）。
- `still = gyroMagnitudeDps < 1.0 && accelVarianceG2 < 0.001`。
- 窗口均值驱动 pose/tilt/rate/still；**latest sample** 驱动 sticks/touches/dpad（`spatial/index.ts:19-45`）；`upY = |mean|===0 ? 0 : meanY/|mean|`。
- live 采集：`readDeviceReportWindow` 非阻塞 drain，`Bun.sleep(1)` 轮询至 `windowMs`（`device.ts:357-365`）。fixture 模式不按时间过滤，全部行进入解码（MEASURED：window_ms 1..5000 均 reports=50）。

**pose（`measure.ts:110-141`）**：输入为 `accelMeanG`（g），轴 +X 右、+Y 出面板、+Z 朝玩家。
- `y >= 0`（front hemisphere）：`pitchDeg = atan2(-z, y)*180/π`，`rollDeg = atan2(x, y)*180/π`。
- `y < 0`（back hemisphere）：`horizontal = hypot(x,z)`；`horizontal <= 1e-9*max(1,|y|)`（south pole）→ `{pitchDeg:-180, rollDeg:180}`；否则 `foldedPitch=atan2(-z,-y)*180/π`、`foldedRoll=atan2(x,-y)*180/π`；`rollDominant = |foldedRoll| + 1e-6 >= |foldedPitch|`；`pastVertical(f) = f>=0 ? 180-f : -180-f`；rollDominant → `{pitch: foldedPitch, roll: pastVertical(foldedRoll)}`，否则 `{pitch: pastVertical(foldedPitch), roll: foldedRoll}`（-0 规整为 0）。
- 非有限分量 throw `gravity vector components must be finite`。

**tiltWords（`measure.ts:144-159`）**（角度用 `Math.round(Math.abs(v))`）：
1. 非有限 throw；`upY <= -0.7`（含等号）→ `upside down`；
2. `|pitch| <= 15 && |roll| <= 15` → `flat face up`（含等号；rest 实测 -9.85° 落此区）；
3. `|roll| + 1e-6 >= |pitch|`（平局归 roll 族）：若 `|roll| + 1e-6 >= 60` → `on its side <angle(roll)> deg`；否则 `tilted right <angle(roll)> deg`（roll>=0）或 `tilted left <angle(roll)> deg`；
4. 其余：`nose up <angle(pitch)> deg`（pitch>0）或 `nose down <angle(pitch)> deg`。
- 注意：`upY <= -0.7` 优先于半球角度（`nose-up-135` pitch=135 但 upY≈-0.707 → `upside down`；`nose-up-134` → `nose up 134 deg`）。

**sticks / deadzone / sectors（`geometry.ts:19-112` + `rosebutton.ts` + `dualsense.ts:204-228`）**
- 原始字节→轴向：`normalizeStick(v) = v>=128 ? (v-128)/127 : (v-128)/128`（端点恰为 ±1）；DualSense x 取原值、y 取负（`-normalizeStick(rawY)`，使 +y 向上）。
- `magnitude = hypot(x,y)`（details 原值，文本 2 位）；显示的 `magnitude = min(1, hypot)`；`x,y` 不裁剪（`stick-up-right` 输出 `(1.00,1.00)`，mag 1.00）。
- `directionOf(x,y,mag)`：任一非有限 → `none`；`mag <= 0.2` → `none`（deadzone 含边界）；`sector = floor((atan2(y,x)+π/8)/(π/4) + 1e-12)`；`SECTOR_DIRECTIONS[(sector%8+8)%8]`，数组从 +X 起逆时针：`right, up-right, up, up-left, left, down-left, down, down-right`。22.5° 边界属逆时针一侧（+22.5°→`up-right`，-22.5°→`right`）。
- `stickState`：非有限 → `{dir:"none",magnitude:0,x:0,y:0}`。
- `hatToDpad(hat)`（4-bit，`dualsense.ts:216-228`）：`h=hat&0xf`，`h>7`→全 false；`up: h∈{7,0,1}`，`right: 1..3`，`down: 3..5`，`left: 5..7`。
- `dpadDirection`：`up+right→up-right`，`up+left→up-left`，`down+right→down-right`，`down+left→down-left`，否则 `up/down/left/right/none`（注意 down 优先于 left）。
- `navDirection`：`dpad !== "none"` → dpad；否则左 stick `dir !== "none"` → 左；否则右；否则 `none`。

**touch（`geometry.ts:117-135` + `dualsense.ts:245-265` + `constants.ts:5-7`）**
- 线格式：4 字节 packed：`active = (contact & 0x80) === 0`，`id = contact & 0x7f`，`x = b1 | ((b2 & 0x0f) << 8)`，`y = (b2 >> 4) | (b3 << 4)`（12-bit）。
- 只输出 active 的 slot（对 `touch0`/`touch1` 按 slot 0,1 顺序）；stale inactive slot 仍被解码但不报（`touch-stale-slot` 实测只 `touch 0:5@200,900…`）。
- `normX = rawX / 1920`，`normY = rawY / 1080`（面板 0..1919 × 0..1079，原点左上）。
- `cellX = clamp(0, 2, floor(rawX*3 / 1920))`，`cellY = clamp(0, 2, floor(rawY*3 / 1080))`（用 raw 整数形式避免浮点边界噪声；实测 640→1、1280→2、360→1、720→2）。
- `zone = TOUCH_ZONES[cellY][cellX]`（`geometry.ts:33-37`）。越界 raw（如 4095/-100）clamp 到 0..2（单测 `spatial/index.test.ts:367-379`）；非有限 raw throw `touch coordinates must be finite`。
- `rb_pad` 的 touch 文本是 `fixed(raw/1920,2),fixed(raw/1080,2)`，多触点 `;` 分隔，无坐标则 `touch none`（`pad/index.ts:107-119`）。

### 5. Fixture 清单（40 个 `.hex`：39 fixtures + calibration；SOURCE `fixtures/generate.ts` + MEASURED）
- 基础：`rest.hex`（50 行 64B 捕获基线）。
- pose（18）：`roll-right-45`, `roll-left-45`, `nose-up-60`, `nose-down-60`, `upside-down`, `pitch-roll-30-45`, `flat-14-5`, `nose-up-16`, `nose-up-95/120/134/135`, `roll-right-95/100/120/135`, `roll-left-120`, `tilt-60-60`。
- sticks（2）：`left-stick-up`（raw x=128,y=0 → (0,1)）, `stick-up-right`（raw 255,0 → (1,1)）。
- dpad（1）：`dpad-up-right`（`buttons0` 低 4 位=1）。
- 其他 pad（2）：`r2-half`（right_trigger=128 → 0.50）, `cross-pressed`（`buttons0 |= 0x20`）。
- touch（15）：`touch-centre`, `touch-top-left`, `touch-bottom-right`, `touch-two`, `touch-top`, `touch-top-right`, `touch-left`, `touch-right`, `touch-bottom`, `touch-boundary-640-360`, `touch-boundary-1280-720`, `touch-id-127`, `touch-stale-slot`, `touch-counter`（counter 0x20+i 递增）, `touch-window-change`（前 25 条 slot0=(3,100,200)，后 25 条 slot0=inactive(9,1200,800)、slot1=(7,1800,1000)）。
- 生成器：`fixtures/generate.ts` 读取 `rest.hex` + `calibration.hex`，按 `REPORT_LAYOUTS["dualsense-usb-0x01"]` 偏移改写 50 条报告；pose 用 `accelRaw(gravityAt(pitch,roll))` 逆校准；touch 用 `hid.encodeTouchPoint`；不修改 sensorTicks（故 rate 恒定 249.665 Hz）。**不要运行它**（会覆写 fixture；本 lane 只读）。

### 6. 关键 fixture 实测（`spatialTool({})` 去公共前缀；MEASURED）
公共前缀：`space 250 Hz, 50 reports | pose pitch -9.85 roll -0.27 deg | tilt flat face up | nav none | sticks L none 0.01 (-0.01,0.00) R none 0.03 (-0.02,0.02) | dpad none`
| fixture | 关键输出（`spatial`） | `pad` 差异 |
|---|---|---|
| `rest` | `... | touch none` | 见上 rest 全文 |
| `nose-up-60` | `pose pitch 60.00 roll 0.00 deg \| tilt nose up 60 deg` | `pitch 60.0 ... tilt nose up 60 deg` |
| `nose-down-60` | `pose pitch -60.00 roll 0.00 deg \| tilt nose down 60 deg` | `pitch -60.0` |
| `nose-up-135` | `pose pitch 135.00 roll 0.00 deg \| tilt upside down` | `pitch 135.0 ... tilt upside down` |
| `upside-down` | `pose pitch -180.00 roll 180.00 deg \| tilt upside down` | 同 |
| `roll-right-120` | `pose pitch 0.00 roll 120.00 deg \| tilt on its side 120 deg` | 同 |
| `tilt-60-60` | `pose pitch 60.00 roll 60.00 deg \| tilt on its side 60 deg` | 同（平局归 roll） |
| `flat-14-5` | `pose pitch 14.50 roll 0.00 deg \| tilt flat face up` | 同 |
| `nose-up-16` | `pose pitch 16.00 roll 0.00 deg \| tilt nose up 16 deg` | 同 |
| `left-stick-up` | `nav up \| sticks L up 1.00 (0.00,1.00) R none 0.03 (-0.02,0.02)` | `sticks L(0.00,1.00)` |
| `stick-up-right` | `nav up-right \| sticks L up-right 1.00 (1.00,1.00)` | `sticks L(1.00,1.00)` |
| `dpad-up-right` | `nav up-right \| ... \| dpad up-right` | `buttons up right` |
| `touch-centre` | `touch 0:0@960,540 norm 0.500,0.500 cell 1,1 center` | `touch 0.50,0.50` |
| `touch-two` | `touch 0:3@100,200 norm 0.052,0.185 cell 0,0 top-left;1:7@1800,1000 norm 0.938,0.926 cell 2,2 bottom-right` | `touch 0.05,0.19;0.94,0.93` |
| `touch-boundary-640-360` | `touch 0:2@640,360 norm 0.333,0.333 cell 1,1 center` | `touch 0.33,0.33` |
| `touch-boundary-1280-720` | `touch 0:2@1280,720 norm 0.667,0.667 cell 2,2 bottom-right` | `touch 0.67,0.67` |
| `touch-window-change` | 只报 latest：`touch 1:7@1800,1000 norm 0.938,0.926 cell 2,2 bottom-right` | `touch 0.94,0.93` |
| `touch-stale-slot` | 只报 active slot0：`touch 0:5@200,900 norm 0.104,0.833 cell 0,2 bottom-left` | `touch 0.10,0.83` |
| `touch-id-127` | `touch 0:127@100,200 norm 0.052,0.185 cell 0,0 top-left` | `touch 0.05,0.19` |

解码来源：`decodeSamples` 以 payload 长度区分 77→BT 0x31、否则 0x01（`decode.ts:101-109`）；`decodeReports` 会拒绝 bad CRC 的 BT 0x31，跳过 BT simple 0x01（无 IMU）并在全 simple 时报错提示读 feature 0x05（`decode.ts:42-95`）。`parseReportLines` 接受 64/78/10 字节行并校验 report id（`device.ts:122-143`）。

## Implications for bettermux
- **零 omp 依赖复用几何**：把 `src/pad/constants.ts`（1920×1080、VID/PID）、`src/pad/format.ts`、`src/spatial/geometry.ts`、`src/pad/measure.ts` 作为纯 TS 模块 vendor 进 bettermux（约 10 KB）。唯一改动：`geometry.ts` 的 `import type { DpadState }` 改为本地接口，`measure.ts` 的 `import type { Sample }` 改为本地 `{sensorTicks,gyroDps,accelG}` 形状；无需 `rosebutton.ts`、`device.ts`、`extension/`、`@oh-my-pi/pi-coding-agent`。这些文件不使用 Bun API，Node/Bun 均可。
- **如不想 vendor**：Bun 可直接绝对/相对 import `rosebutton-agent/src/spatial/geometry.ts` 等；但跨 repo 路径耦合 + `paths.ts` 的默认 `../../rosebutton` 相对 `import.meta.dir` 在 bettermux 布局下会指错，必须显式 `RB_ROSEBUTTON_DIR` 或改用 direct import。
- **避免 rosebutton barrel**：要从 raw 报告解码时，直接 import `rosebutton/src/capture/hid/dualsense.ts`（导出 `decodeSonyReport`, `parseDualSenseCalibration`, `calibrateImu`, `normalizeStick`, `normalizeTrigger`, `hatToDpad`, `decodeTouchPoint`, `REPORT_LAYOUTS`），**不要**走 `src/capture/hid/index.ts`（会被 `src/core/schema.ts` 零文件阻断）。MEASURED 直接 import 成功。
- **数据入口**：`RB_PAD_FIXTURE=<path>` + （可选）`RB_PAD_CALIBRATION=<41-byte hex 值>`；解析 `spatialTool().details`（或直接调 `windowStats`+`pitchRollDeg`+`tiltWords`+`directionOf`/`touchInfo`）拿结构化字段，不要解析面向模型的文本行（会被 600 字符 cap 截断，且坐标格式只是显示）。
- **常量必须原样保留**：deadzone `0.2`（含边界 `<=`）、角度网格 22.5° 半开 + 逆时针归属 + `1e-12` 浮点修正、tilt deadzone `15°`、on-side `60°`、upside-down `upY <= -0.7`、tie epsilon `1e-6`、roll 优先、south pole `(-180, 180)`、touch 面板 1920×1080 + `floor(raw*3/W)`、stick `y` 取负、`still` 阈值 `1.0 °/s` 与 `0.001 g²`。任何偏差都会与 omegag/rosebutton 的语义漂移。
- **与 omegag 对齐**：几何部分只有 8 向罗盘、3×3 触控格和离散 tilt 短语；stick 向量/幅度/magnitude 为连续值。bettermux 应保留连续 `x,y,magnitude` 与 `raw_x/raw_y`，并额外在 emitter 侧做方向/格子→tmux 动作映射（具体映射由 omegag lane 给出）。
- **fixture 是现成回归语料**：39 个 fixture 可整体复制到 bettermux 的测试 fixture 目录（每个 6.4 KB，共 ~250 KB）；断言可直接复用 `spatial/index.test.ts` 中的 `FIXTURE_EXPECTATIONS` 全表。
- **Bun 专有路径**：live hidraw 采集（`bun:ffi` `ioctl` 读 feature 0x05、`Bun.sleep`）只在 `device.ts`；若 bettermux 要纯 Node 运行，这部分需改写或只在 fixture/消费已解码报告的模式下工作。

## Open questions
- 主 checkout 的 54 个零文件何时修复未知；在修复前任何经 `rosebutton/src/capture/hid/index.ts` 的路径都不稳定（本 lane 用 worktree 绕过）。
- 无硬件：live USB 0x01 / BT 0x31 / Edge PID 0x0df2 路径与延迟（20..2000 ms 轮询）未实测。
- 与 omegag 的具体动作映射（哪个 direction/cell 触发哪条 tmux 动作、是否需要粘性/去抖）不在本 lane 范围，需与 omegag 兼容性 lane 合流。
- `spatialTool` 仅对 `latest` 触发 edge 判定，无去重/跨窗口状态；bettermux 若需要按下/抬起或连续导航需在自身层设计状态机（本 lane 未发现该层）。
