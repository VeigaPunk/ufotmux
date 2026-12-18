# 08 — rosebuttonxxt PNG pixel parsing

## Verdict
- [MEASURED] 无头解码唯一入口是 `/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs`：只依赖 `node:zlib` 与全局 `Buffer`；Node 24.23.0 与 Bun 1.4.4 直接 `import` 均可用。导出 `PngError`, `pngSize`, `readPng`, `readPngPixel`, `encodePng`。
- [MEASURED] `src/lib/pixel.js` 的 `decodeCapturedPng` / `sampleCapturedPixel` 是浏览器专用（`createImageBitmap` + `OffscreenCanvas`/`document`）；Node 24 与 Bun 无头调用均报 `Cannot decode the screenshot: this browser cannot decode images.`。仅 `mapScreenshotPoint` 是纯函数可无头运行；`pixel.js` 不 import `tools/png.mjs`。
- [MEASURED] 真实 fixture 全部解码成功：`apple.png` 1024x1024 RGB8，(512,512)=`[199,9,4,255]` (#c70904)；`out/opdomp/red-1024.png` 中心 `[248,2,2,255]` (#f80202)；`out/opdomp/image-1797333472793-40e0c410.png` 中心 `[0,2,253,255]` (#0002fd)。Node 与 Bun 输出逐字节一致。
- [MEASURED] 支持 color type 0/2/3/4/6、合法位深 1/2/4/8/16、filter 0–4、多 IDAT、tRNS（grey/RGB/palette）；16-bit 取高字节降为 8-bit；1/2/4-bit 灰度按 LUT 缩放；interlaced（Adam7）一律拒绝 `ERR_PNG_INTERLACE`。
- [MEASURED] 上限：`MAX_DIMENSION=65535`，`MAX_PIXELS=33_554_432`（2^25，解码 RGBA 128 MiB）；`inflateSync` 设 `maxOutputLength=expectedRaw` 防 zip 炸弹。`pngSize` 只读 IHDR 但同样校验尺寸/CRC/上限（对 interlaced 返回尺寸而不报错）。
- [MEASURED] 定向测试：`test/tools-png.test.js` 22/22，`test/lib-pixel.test.js` 19/19，`test/tools-icons.test.js` 9/9（Node 24.23.0，`node --test`）。
- [MEASURED] 性能：warm `readPngPixel` 单点 6.1 / 8.4 / 10.5 ms（y=10/512/1023，Node）；整图 `readPng` 11.4 ms；解码后 1000 次索引采样 0.04 ms。多点采样应 `readPng` 一次。
- [SOURCE] 无 palette 提取 API：PLTE 不对外暴露，`readPng` 直接把调色板解析成 RGBA；取调色板需对 RGBA 去重。

## Evidence

### 1. Headless import path 与 API 形状
- [SOURCE] 导出与依赖：
  - `tools/png.mjs:18-20` `import * as zlib from "node:zlib"`；`:41` `export class PngError`；`:116` `pngSize`；`:316` `readPng`；`:330` `readPngPixel`；`:762` `encodePng`。
  - `src/lib/pixel.js:80` `mapScreenshotPoint`（纯函数）；`:223` `decodeCapturedPng`；`:265` `sampleCapturedPixel`；`:225` `createImageBitmap` 检查；`:182`/`:193` OffscreenCanvas/document 回退。
  - `src/color/index.js:27` `fromRgba8(r,g,b,a=255)`；`:42` `formatAll(color)` 返回 43 行（hex 行 id 是 `hex6`，不是 `hex`；含 `tmux-colour`, `tmux-rgb`, `xterm-256`, `ansi-truecolor`, `nvim-guifg` 等）。
- [MEASURED] 可用的无头导入（Node 24.23.0 / Bun 1.4.4 均验证）：
  ```js
  import { PngError, pngSize, readPng, readPngPixel, encodePng }
    from "/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs";
  ```
  rosebutton-agent 的既有动态加载模式：`await import(join(XXT_DIR, "tools/png.mjs"))`，`XXT_DIR` 可由 `RB_XXT_DIR` 覆盖（`rosebutton-agent/src/paths.ts:7,17`，`src/color/index.ts:141`）。
- [SOURCE] API 形状（`tools/png.mjs:309-346`）：
  - `readPng(buffer|Uint8Array) -> { width, height, rgba: Buffer }`，8-bit RGBA 行主序，长度 `w*h*4`。
  - `readPngPixel(buffer|Uint8Array, x, y) -> { width, height, rgba: [r,g,b,a] }`；非整数/越界 → `ERR_PNG_COORDS`。
  - `pngSize(buffer|Uint8Array) -> { width, height }`（不 inflate）。
  - `encodePng({ width, height, rgba }) -> Buffer`：仅 8-bit RGBA、filter 0、deflate level 9 确定性输出；校验正整数尺寸与 `rgba.length === w*h*4`。
  - `Uint8Array` 支持非零 `byteOffset`；string 等输入 → `ERR_PNG_SIGNATURE` (`not a PNG file`)。
- [MEASURED] 运行时探针输出（Node 与 Bun 相同）：
  ```
  globals: { atob: 'function', Buffer: 'function', createImageBitmap: 'undefined',
             OffscreenCanvas: 'undefined', zlibCrc32: 'function' }
  mapScreenshotPoint: {"ok":true,"device":{"x":20,"y":20},"scale":2}
  decodeCapturedPng ERROR: Error Cannot decode the screenshot: this browser cannot decode images.
  sampleCapturedPixel ERROR: Error Cannot decode the screenshot: this browser cannot decode images.
  ```
- [MEASURED] `node:zlib` 在 Bun 也提供 `inflateSync(..., { info: true })` 的 `{ buffer, engine }` 形状且 `engine.bytesWritten` 存在（`compLen: 13, bytesWritten: 13`）；因此 IDAT 尾部多余压缩字节检查在 Bun 同样生效：实测 `ERR_PNG_IDAT extra data in PNG IDAT stream`（Node 与 Bun 均触发）。
- [SOURCE] `test/lib-pixel.test.js:26` `installFakeBrowser` 用假 `createImageBitmap`/`OffscreenCanvas`/`document` 并把 `fetch` 设为抛错来测 `decodeCapturedPng`，印证其浏览器专属契约。

### 2. Fixtures 解码结果（Node 24.23.0 与 Bun 1.4.4 完全一致）
| fixture | 格式 / chunks | 采样像素（RGBA） |
|---|---|---|
| `eval/fixtures/apple.png` | 1024x1024 RGB8；`IHDR(13) caBX(23660) IDAT(1376354) IEND(0)`（`caBX` ancillary 被忽略） | (0,0)=[247,247,249,255]；(10,10)=[247,247,249,255]；(512,512)=[199,9,4,255]；(512,900)=[244,235,236,255]；(1023,1023)=[247,247,247,255] |
| `out/opdomp/red-1024.png` | 1024x1024 RGB8 | (0,0)=[246,3,2,255]；(512,512)=[248,2,2,255]；(1023,1023)=[242,11,3,255] |
| `out/opdomp/image-1797333472793-40e0c410.png` | 1024x1024 RGB8 | (0,0)=[1,6,243,255]；(512,512)=[0,2,253,255]；(1023,1023)=[3,19,245,255] |
| `eval/fixtures/small-rgba.png` | 2x2 RGBA8；`IHDR IDAT IEND` | (0,0)=[17,34,51,255]；(1,0)=[68,85,102,128]；(0,1)=[119,136,153,0]；(1,1)=[170,187,204,221] |
| `eval/fixtures/small-palette-trns.png` | 2x2 palette8+tRNS；`IHDR PLTE(12) tRNS(4) IDAT IEND` | (0,0)=[255,0,0,255]；(1,0)=[0,255,0,128]；(0,1)=[0,0,255,0]；(1,1)=[255,255,255,255]；去重得 4 色 |
| `eval/fixtures/small-rgb16.png` | 2x2 RGB16；`IHDR IDAT IEND` | (0,0)=[18,52,86,255]；(1,0)=[171,205,239,255]（0xab/0xcd/0xef 高字节，对应 `#abcdef`）；(0,1)=[0,128,255,255]；(1,1)=[255,255,255,255] |
| `eval/fixtures/interlaced.png` | 1x1 RGB8 interlaced | `pngSize`=`{"width":1,"height":1}`；`readPng`/`readPngPixel` → `PngError ERR_PNG_INTERLACE: interlaced PNGs are not supported` |

- [MEASURED] `apple.png` 三个点与 `rosebutton-agent/src/color/index.test.ts:513-523` 的预期 hex（`#c70904`, `#f7f7f9`, `#f4ebec`）一致；`fromRgba8`+`formatAll` 在 Node/Bun 无头运行正常（apple 中心 → 43 行）。

### 3. 支持格式与限制（SOURCE + MEASURED）
- [SOURCE] 合法组合（`tools/png.mjs:23-31` `COLOR_CHANNELS` / `VALID_BIT_DEPTHS`，`:121-137` `validateFormat`）：
  - colorType 0 grey：bit depth 1/2/4/8/16
  - colorType 2 RGB：8/16
  - colorType 3 palette：1/2/4/8
  - colorType 4 grey+alpha：8/16
  - colorType 6 RGBA：8/16
  - 其它位深 → `ERR_PNG_BIT_DEPTH`；其它 color type → `ERR_PNG_COLOR_TYPE`；`interlaceMethod !== 0` → `ERR_PNG_INTERLACE`（`tools/png.mjs:132-134`）。
- [SOURCE] 16-bit 降位：取高字节（`pixelFromLine:426-500` 中 `raw[source]`，不四舍五入）；tRNS 在 16-bit 上先比较原始 16-bit 样本再降位（测试 `compares 16-bit tRNS values before downconverting`）。16-bit 的 filter 1–4 也有专门测试覆盖。
- [SOURCE] 1/2/4-bit 灰度：`GREY_LUTS`（`:32-36`）缩放为 `0/255`、`0/85/170/255`、`i*17`（与 PNG 规范一致）。
- [SOURCE] palette：`PLTE` 长度 1..768 且为 3 的倍数，位深 <8 时条目数 ≤ `1<<bitDepth`，必须位于 IDAT 前；`tRNS` 长度 1..PLTE 条目数、palette 下必须后于 PLTE；未给 alpha 的索引默认 255；索引越界 → `ERR_PNG_PALETTE`（`readPngPixel` 也校验全部 palette 行，`validatePaletteRow`）。
- [SOURCE] tRNS：colorType 0 为 2 字节（≤ 该位深 max sample）、colorType 2 为 6 字节（≤ 255/65535）、colorType 3 为 palette alpha；colorType 4/6 上出现 → `ERR_PNG_TRNS`；IDAT 之后出现 → `ERR_PNG_ORDER`。注意 `parsePngChunks:176-186`：ancillary chunk CRC 不匹配按规范允许方式忽略（`tRNS` 的 CRC 会计算，但 CRC 错则整块跳过、视为无透明，不报错）。
- [SOURCE] filter 0–4（`unfilterRow:353-424`），未知 filter → `ERR_PNG_FILTER`；多个 IDAT 可拼接但必须连续；未知 critical chunk → `ERR_PNG_CRITICAL_CHUNK`；IEND 后尾随数据 → `ERR_PNG_TRAILING`；缺 IHDR/IEND/IDAT、重复 IHDR/PLTE/tRNS、PLTE/tRNS 顺序错误均有独立错误码。
- [SOURCE] 上限：`:37-38` `MAX_DIMENSION=65535`、`MAX_PIXELS=33_554_432`；`checkDimensions:66-80` 拒绝 0 维（`ERR_PNG_DIMENSIONS`）和超限（`ERR_PNG_TOO_LARGE`）。[MEASURED] `65536x1` → `ERR_PNG_TOO_LARGE`；`8192x4096`（=33,554,432）通过；`8192x4097` → `ERR_PNG_TOO_LARGE`。`inflateSync` 的 `maxOutputLength=expectedRaw` 使过量解压报 `ERR_PNG_PIXEL_DATA_TOO_LARGE`（实测 1x1 RGBA 塞入 100 字节解压数据触发）；截断报 `ERR_PNG_TRUNCATED`。
- [SOURCE] `encodePng` 不校验 `MAX_DIMENSION`/`MAX_PIXELS`：[MEASURED] 可编码 70000x1（351 字节），但用自身 `readPng` 回读会被拒 `ERR_PNG_TOO_LARGE`。
- [SOURCE] `readPngPixel`（`decodePixel:693-733`）仍完整校验整文件：inflate 全部 IDAT、CRC/块序/像素数据长度、坐标越界；非 palette 只 unfilter 到第 y 行并检查后续行 filter 字节，palette 则 unfilter 并校验全部行。
- [MEASURED] warm 单次耗时（apple.png）：`readPngPixel` y=10 / 512 / 1023 = 6.1 / 8.4 / 10.5 ms（Node）、6.5 / 8.7 / 9.6 ms（Bun）；`readPng` = 11.4 / 11.5 ms；解码后 1000 次索引采样 0.04 ms。

### 4. 定向测试与仓库状态（MEASURED）
```
cd /home/vgpnk/Projects/rosebuttonxxt
node --test test/tools-png.test.js   -> ℹ tests 22  pass 22  fail 0
node --test test/lib-pixel.test.js   -> ℹ tests 19  pass 19  fail 0
node --test test/tools-icons.test.js -> ℹ tests 9   pass 9   fail 0
git status --short | wc -l           -> 0（工作树干净）
```
- [SOURCE] 相关提交：`eb7f299`（2026-12-16 `perf(png): optimize decoding and add readPngPixel`）、`806aafa`（2026-12-15 `Harden PNG reader and add greyscale, palette, 16-bit and tRNS support`）。
- 未安装/升级任何工具（仅使用 fnm Node 24.23.0 与 Bun 1.4.4）。

## Implications for bettermux
- 无头 PNG 解码统一走 `/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs`（Node 24 / Bun 双运行时实测一致）；不要调用 `src/lib/pixel.js` 的 `decodeCapturedPng`/`sampleCapturedPixel`（浏览器全局依赖）。若要复用截图坐标映射，`mapScreenshotPoint` 可无头用，但解码改用 `readPng` 并以 `mapScreenshotPoint` 的 `device` 索引。
- 集成照抄 rosebutton-agent：`const png = await import(join(XXT_DIR, "tools/png.mjs"))`，`XXT_DIR` 支持 `RB_XXT_DIR` 覆盖（`src/paths.ts:7,17`）；`readPngPixel` 缺失时 fallback 到 `readPng`（`src/color/index.ts:483-505`）。
- 采样策略：单点用 `readPngPixel`（~6–10 ms/次，每次仍完整 inflate 并校验）；多点或调色板统计先 `readPng` 一次（~11 ms），之后按 `offset = (y*width + x)*4` 索引（1000 次 0.04 ms）。
- 调色板：库不暴露 PLTE；`readPng` 输出即解析后的 8-bit RGBA，去重 RGBA（含 alpha）即得实际调色板；颜色记法转换用 `src/color/index.js` 的 `fromRgba8` + `formatAll`（43 行，`hex6` 为 hex 行 id，另有 `tmux-colour`/`tmux-rgb`/`xterm-256` 行）。
- 对 opdomp 产物够用（1024x1024 RGB8 实测可解）；但外部 PNG 可能是 interlaced/APNG：`pngSize` 对 interlaced 不报错（返回尺寸），必须捕获 `readPng`/`readPngPixel` 的 `PngError` 并按 `.code` 分支（`ERR_PNG_INTERLACE` 等）。
- 资源上限硬约束：边长 ≤ 65535、像素数 ≤ 33,554,432（解码 RGBA 128 MiB）；betermux 若要处理任意用户 PNG，建议在调用前用 `pngSize` 做尺寸预检（它不 inflate，开销极小），并注意 `encodePng` 不校验上限、自身 decoder 会拒收超大编码结果。
- 两条 PNG 路径能力不一致：浏览器 `createImageBitmap` 可解 interlaced/16-bit 等（由浏览器决定），`tools/png.mjs` 拒绝 interlaced、16-bit 截断高字节；文档/测试需区分，别把 `pixel.js` 的行为当作无头能力。
- 错误码可直接映射用户文案：`ERR_PNG_SIGNATURE`, `ERR_PNG_TRUNCATED`, `ERR_PNG_CRC`, `ERR_PNG_NO_IHDR`, `ERR_PNG_IHDR`, `ERR_PNG_DIMENSIONS`, `ERR_PNG_TOO_LARGE`, `ERR_PNG_BIT_DEPTH`, `ERR_PNG_COLOR_TYPE`, `ERR_PNG_INTERLACE`, `ERR_PNG_CHUNK`, `ERR_PNG_ORDER`, `ERR_PNG_PLTE`, `ERR_PNG_TRNS`, `ERR_PNG_CRITICAL_CHUNK`, `ERR_PNG_NO_IEND`, `ERR_PNG_NO_IDAT`, `ERR_PNG_TRAILING`, `ERR_PNG_ZLIB`, `ERR_PNG_PIXEL_DATA_TOO_LARGE`, `ERR_PNG_FILTER`, `ERR_PNG_PALETTE`, `ERR_PNG_COORDS`。
- 注意：`readPngPixel` 非 palette 时不校验 y 之后行的像素内容（仅 filter 字节），但整文件 CRC/IDAT 长度校验仍执行；`tRNS` 坏 CRC 被静默忽略（规范允许），需严格校验时自行验证 chunk CRC。

## Open questions
- `out/opdomp/red-1024.png` 中心实测 `#f80202`（[248,2,2,255]），而 `rosebutton-agent/eval/grade.test.ts:1157` 的 synthetic red 是 `#f80201`（[248,2,1,255]，由 `solidPng` 生成）——两者不是同一文件；betermux 引用 opdomp 真实产物时需以实际解码为准。
- APNG 未实测：`acTL`/`fcTL` 属未知 ancillary 会被忽略，[INFERENCE] 应按默认图像（IDAT）解码首帧；与浏览器行为差异未验证。
- 1/2/4-bit 调色板与 16-bit filter 1–4 仅有合成单测覆盖（22/22 通过），未找到真实文件 fixture。
- 接近上限的大图（如 8192x4096）只测了 header 通过，未测完整解码的耗时与峰值内存。
