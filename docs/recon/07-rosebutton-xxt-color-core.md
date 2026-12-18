# 07 — rosebuttonxxt color core

## Verdict
- **纯 ESM / DOM-free，可 headless 运行（MEASURED）**：`src/color/index.js` 在 Node `v24.23.0` 与 Bun `1.4.4` 均导入并执行成功；无 npm 依赖，只有 vendored Culori 4.0.2 子集（`src/color/vendor/culori.mjs`，73,012 B）；`src/color/*.js` 仅相对导入，无 `window`/`document`/`navigator`/`fetch`。
- **`index.js` 公开 API 恰好 4 个导出（MEASURED + SOURCE）**：`parseColor`、`fromRgba8`、`formatAll`、`registry`（`src/color/index.js:17-78`；`docs/CONTRACT.md:176-186`）。无 default export；`package.json` 是 `private: true`、无 `exports`/`main`，只能按文件路径 import。
- **43 行 registry：37 个可解析 + 6 个仅格式化（MEASURED）**：format-only 为 `xterm-256`、`android-argb`、`luminance`、`contrast-black`、`contrast-white`、`nearest-name`。`xterm-256` 只输出十进制字符串 `"60"` 这类值，不能解析；`tmux-colour`/`tmux-rgb` 可解析也可格式化。
- **tmux 记号行为（MEASURED）**：`tmux-colour` 格式化为裸 `colour<n>`（调用方需自己加 `fg=`/`bg=`）；`tmux-rgb` 格式化为 `fg=#rrggbb`（只输出 fg；解析接受 `fg=`/`bg=`，大小写不敏感）。`xterm-256` 输出裸整数 `60`，不是 tmux 色值。
- **nearest xterm 与 tmux 算法一致，但 0–15 表不同（MEASURED + SOURCE）**：`nearestXterm256` 逐行对应 tmux `colour_find_rgb`（只搜 16–255）；240/240 个 cube+grey 索引可固定点往返。`colour0..15` 的 `SYSTEM` 表与 tmux 内部 `colour_256toRGB` 表有 **9/16 项不同**（3.4 与 3.7 相同）；16–255 完全一致。
- **contrast / luminance 仅作为格式化文本行（MEASURED + SOURCE）**：`index.js` 没有数值型 luminance/contrast 函数；`luminance` 仅当 `alpha === 1` 时输出 4 位小数文本（否则 `""`）；`contrast-black`/`contrast-white` 仅对黑/白，截断到 2 位小数并带 `:1`；半透明按 sRGB-encoded 通道先与背景混合（`src/color/derived.js:56-80`）。
- **没有 palette / theme generation（MEASURED + INFERENCE）**：`src/color/*` 所有模块导出与全仓库 tracked 文件 grep 均无 palette/theme/shade/tint/mix 生成器；只有 notation 转换与上述 derived 行。bettermux 需自行实现（或依赖深层 `convert.js` 内部函数）。
- **关键限制与陷阱（MEASURED）**：`parseColor` 只对 string 安全；`null`/`undefined`/number/object/array 在 Node 与 Bun 都抛 `TypeError`（与 schema “never throws” 说法仅对 string 成立）。原始输入长度上限 1024（trim **之前** 判断，超限返回 `unrecognized`）；`formatAll` 只保证对 `parseColor`/`fromRgba8` 产生的 Color 不抛，非有限转换行 `text === ""`。

## Evidence

### 1. 运行环境与测试覆盖
命令与环境（`TMPDIR=TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/07-rosebutton-xxt-color-core`）：
```sh
/home/vgpnk/.local/share/fnm/aliases/default/bin/node --version  # v24.23.0
/home/vgpnk/.local/bin/bun --version                            # 1.4.4
node probe.mjs; bun probe.mjs                                   # both exit 0
cd /home/vgpnk/Projects/rosebuttonxxt
node --test test/color-*.test.js
bun test test/color-*.test.js
```
- Node probe 与 Bun probe 150 行输出在**所有测量值上一致**；diff 仅 console.log 对象键引号风格和 TypeError 文案（Node: `Cannot read properties of null (reading 'length')`；Bun: `null is not an object (evaluating 'text.length')`）。
- Node color 套件：`tests 310 / suites 29 / pass 310 / fail 0 / duration_ms 1460.133351`。其中 `test/color-helpers.test.js` 无实际测试，被 Node 作为 1 个文件级 pass（单独跑 `tests 1`）；实际测试 **309** 个。
- Bun color 套件：`309 pass / 0 fail / Ran 309 tests across 12 files. [1.67s]`。12 个文件：`color-{css,derived,differential,helpers,index,numeric,oracle,platform,properties,regressions,srgb,terminal}.test.js`。
- 微基准（Node，warm）：`formatAll(fromRgba8(102,51,153))` 平均 **0.057 ms**/次（100 次）。
- Fixture 覆盖：
  - `test/fixtures/color/differential.json`：637 colors × 43 rows = **27,391** 行；`test/color-differential.test.js:9-44` 逐行 deepEqual 对比原始 TS core（source 字段：`rosebutton tower/color/join src/color/index.ts (Culori 4.0.2)`），并校验 12 个 parse failures / 1024 上限。
  - `test/color-properties.test.js:23-35,67-99`：33 个 EXACT + 3 个 QUANTISED（`hex3`,`hex4`,`tmux-colour`）+ named（148 个 CSS 名），固定种子 1000 runs/项；另有随机输入 never-throws fuzz、`none`/alpha/gamut 属性。
  - `test/color-css.test.js` 对 Chromium fixture、`test/color-oracle.test.js` 对 CSS Color 4 sample code、`test/color-regressions.test.js` 覆盖 F1–F7/B1–B4/C4 缺陷回归、`test/color-derived.test.js` 覆盖 luminance/contrast/nearest-name。
- **覆盖缺口**：`test/color-terminal.test.js:72-77` 的往返测试从 16 开始；0–15 只测了 `colour9`（恰好两边都是 `#ff0000`）。未覆盖：`colour0..15` 与 tmux 内部表差异、`bg=#rrggbb` 解析后格式化为 `fg=`、`colour` 大小写/前导零、非 string 入参、palette/theme（不存在）。

### 2. `index.js` 精确 API 与 43 记号
```
EXPORTS index: formatAll, fromRgba8, parseColor, registry
REGISTRY count=43 frozen=true entriesFrozen=true parseable=37 formatOnly=6
FAMILIES: {"css-srgb":9,"css-wide":12,"numeric":7,"terminal":6,"platform":5,"derived":4}
FORMAT_ONLY: xterm-256,android-argb,luminance,contrast-black,contrast-white,nearest-name
ENTRY_KEYS: id,label,family,familyId,parse,format
```
43 个 id（registry 顺序）：
- `css-srgb`（9）：`hex3`,`hex4`,`hex6`,`hex8`,`rgb`,`rgb-legacy`,`named`,`hsl`,`hwb`
- `css-wide`（12）：`lab`,`lch`,`oklab`,`oklch`,`color-srgb`,`color-srgb-linear`,`color-display-p3`,`color-a98-rgb`,`color-prophoto-rgb`,`color-rec2020`,`color-xyz-d50`,`color-xyz-d65`
- `numeric`（7）：`hex-0x`,`tuple-8bit`,`tuple-float`,`hsv`,`okhsl`,`okhsv`,`cmyk`
- `terminal`（6）：`ansi-truecolor`,`xterm-256`,`tmux-colour`,`tmux-rgb`,`nvim-guifg`,`nvim-set-hl`
- `platform`（5）：`android-argb`,`compose`,`swiftui`,`glsl-vec3`,`glsl-vec4`
- `derived`（4）：`luminance`,`contrast-black`,`contrast-white`,`nearest-name`

语义（SOURCE：`src/color/index.js`，`src/color/schema.js:7-15`）：
- `parseColor(text)`：先判断 `text.length > 1024`，再 `trim()`；按 `registry` 中 37 个有 `parse` 的条目顺序首个命中返回 `{ok:true,color,notation}`；失败返回 `{ok:false,error:{kind,message}}`，`kind` 为 `empty` / `invalid` / `unrecognized`。消息最多引用 40 字符加 `…`。`#` 开头或 `[a-z][\w-]*\(` 形状但格式错误 = `invalid`；其余不匹配 = `unrecognized`。
- `fromRgba8(r,g,b,a=255)`：`byte()` 四舍五入并 clamp 到 0–255，非有限值为 0；返回 `{space:"rgb",coordinates:[r/255,g/255,b/255],alpha:a/255}`。实测：
  - `fromRgba8(300,-5,12.6,Infinity)` = `{"space":"rgb","coordinates":[1,0,0.050980392156862744],"alpha":0}`
  - `fromRgba8(NaN,0,0)` = `{"space":"rgb","coordinates":[0,0,0],"alpha":1}`
- `formatAll(color)`：返回 43 行 `{id,label,family,familyId,text,inGamut,mapped}`，与 registry 同序；`text` 在 `NonFiniteColor` 时为 `""`（例：`lab(50 1e200 0)` 的 `hex6` 与 `color-xyz-d65` 都是 `""`）；`mapped = exact !== true && !srgb && written !== ""`。**不要直接调用 `registry[i].format(color)`**，只有 `formatAll` 捕获 `NonFiniteColor`。
- `registry` 数组与每个条目都 `Object.freeze`；条目暴露 `parse`/`format` 函数引用，不暴露内部的 `gamut`/`exact`。
- 实测 limit：1024 字节填充的 `rgb(...)` 可解析；1025 字符（包括 1025 个空格，或 1024 空格 + `#663399` 共 1031）在 trim 前即返回 `unrecognized`；输入 `"#"+ "f".repeat(1024)`（1025）也是 `unrecognized`；1024 个空格返回 `empty`。

### 3. tmux 记号实测（format / parse）
format 样例（`formatAll`）：
| 输入 | `tmux-colour` | `tmux-rgb` | `xterm-256` | `ansi-truecolor` | `nearest-name` |
|---|---|---|---|---|---|
| `#663399` | `colour60` | `fg=#663399` | `60` | `\x1b[38;2;102;51;153m` | `rebeccapurple` |
| `#ff0000` | `colour196` | `fg=#ff0000` | `196` | `\x1b[38;2;255;0;0m` | `red` |
| `#000000` | `colour16` | `fg=#000000` | `16` | `\x1b[38;2;0;0;0m` | `black` |
| `#ffffff` | `colour231` | `fg=#ffffff` | `231` | `\x1b[38;2;255;255;255m` | `white` |
| `#808080` | `colour244` | `fg=#808080` | `244` | `\x1b[38;2;128;128;128m` | `gray` |
| `#123456` | `colour23` | `fg=#123456` | `23` | `\x1b[38;2;18;52;86m` | `midnightblue` |
| `#fefefe` | `colour231` | `fg=#fefefe` | `231` | `\x1b[38;2;254;254;254m` | `white` |

parse 矩阵（实测）：
```text
"#663399"          => ok hex6
"  #663399  "      => ok hex6 (trim)
"fg=#663399"       => ok tmux-rgb
"bg=#663399"       => ok tmux-rgb (再格式化仍为 fg=#663399)
"FG=#AABBCC"       => ok tmux-rgb, hex6=#aabbcc
"colour60"/"color60"/"Colour060" => ok tmux-colour, #5f5f87
"colour000"        => ok tmux-colour, #000000
"colour1"          => ok tmux-colour, #cd0000 ; "colour7" => #e5e5e5 ; "colour8" => #7f7f7f
"colour9"          => ok tmux-colour, #ff0000 ; "colour12" => #5c5cff ; "colour15" => #ffffff ; "colour255" => #eeeeee
"fg=#663399ff" / "fg=#639" / "fg=colour60" / "fg=default" / "fg=red"
"fg=#663399,bg=#000000" / "fg=#663399,bold" / "60" / "xterm-256:60" / "colour256" / "colour-1" / "colour1000"
                   => ok=false, kind=unrecognized
```
- `tmux-colour` 解析正则 `/^colou?r(\d{1,3})$/i`，index ≤ 255；用 xterm `SYSTEM`（0–15）+ cube（16–231）+ 24 greys（232–255）。
- `tmux-rgb` 解析正则 `/^(?:fg|bg)=#([0-9a-f]{6})$/i`；只支持 6 位 hex 的**单个** `fg=`/`bg=` 组件，不支持 `#RGB`/8 位 alpha/复合 style/`fg=colourN`。
- `xterm-256` 只有 `format`，没有 `parse`（registry 中 `parse === undefined`）；不能从 `"60"` 解析。
- 两行 tmux 格式器都会丢弃 alpha（`#66339980` → `fg=#663399` / `colour60`）；测试 `color-properties.test.js:35` 的 `OPAQUE` 明确包含 `tmux-rgb`、`tmux-colour`。
- 宽色域：`oklch(70% 0.3 150)` 的行中 `hex6="#00c248"`、`tmux-colour="colour35"`、`tmux-rgb="fg=#00c248"`，这三行 `inGamut=false, mapped=true`；`color-srgb`/`color-display-p3` 保留精确值且 `mapped=false`。
- tmux 源码：`colour_fromstring` 接受 `#rrggbb`（`strlen == 7`）与 `colourN`/`colorN`（0–255，`COLOUR_FLAG_256`）（3.7 `colour.c:227-256`；3.4 `colour.c:187-216`）；`style_parse` 解析 `fg=`/`bg=` 调 `colour_fromstring`，`style_tostring` 用 `colour_tostring` 输出 `fg=#rrggbb` 或 `fg=colour<N>`（3.7 `style.c:349-357`、`colour.c:123-142`）。
- 隔离 tmux 实测（`env -u TMUX TMUX_TMPDIR=$TMPDIR/tmux <bin> -L lane07-34/lane07-37 -f /dev/null`，结束时 `kill-server`，无残留 socket 文件）：

| 写入 `status-style` | tmux 3.4 | tmux 3.7 |
|---|---|---|
| `fg=colour60`, `fg=#663399`, `bg=#663399`, `fg=colour1`, `fg=red`, `fg=default`, `fg=colour007` | rc=0 | rc=0 |
| `fg=#639`, `fg=#663399ff`, `fg=colour256` | rc=1 `invalid style: ...` | rc=1 `invalid style: ...` |

  `show-options -gv status-style` 回显原始字符串（如 `fg=colour007`）。

### 4. nearest xterm 与 tmux 表差异
- 源码对照：`src/color/terminal.js:27-40` 与 `/fast/scratch/ufotmux/tmux/tmux-3.7/colour.c:57-88`（3.4 `colour.c:58-89`）逻辑一致：6 级阈值 `<48→0`,`<114→1`,否则 `(v-35)/40`；先查 cube 精确命中；灰 `avg = floor((r+g+b)/3)`, `>238→23` 否则 `floor((avg-3)/10)`，`grey = 8+10*idx`；灰距离严格 `<` cube 距离才选灰，否则 cube。
- 实测：`nearestXterm256` 样本 `#000000→16`, `#ffffff→231`, `#663399→60`, `#ff0000→196`, `#808080→244`, `#123456→23`, `#fefefe→231`, `rgb(128,0,0)→88`；240/240（16–255）索引 map 回自身。
- 表对比（用脚本直接解析 tmux `colour_256toRGB` 的 `table[256]` 与 `terminal.js` 的 `xterm256`）：tmux 3.4 与 3.7 结果相同，`tableLen=256`，**9 个差异全部在 0–15**：
```text
1: rbxx=205/0/0 tmux=128/0/0   | 2: rbxx=0/205/0 tmux=0/128/0   | 3: rbxx=205/205/0 tmux=128/128/0
4: rbxx=0/0/238 tmux=0/0/128    | 5: rbxx=205/0/205 tmux=128/0/128 | 6: rbxx=0/205/205 tmux=0/128/128
7: rbxx=229/229/229 tmux=192/192/192 | 8: rbxx=127/127/127 tmux=128/128/128 | 12: rbxx=92/92/255 tmux=0/0/255
```
- 0–15 的 parse→format 固定点全部不成立（16/16）：`colour0 -> #000000 -> colour16`，`colour1 -> #cd0000 -> colour160`，`colour9 -> #ff0000 -> colour196`，`colour15 -> #ffffff -> colour231`（因为格式器只搜 16–255）。
- [INFERENCE] 实际终端中 0–15 的显示颜色可能被客户端终端 palette 覆盖；但 tmux 内部 `colour_256toRGB`（3.4 `colour.c:260-263`，3.7 `colour.c:300-303`）用上述 `#800000` 系列值做转换/主题判断，而 rosebuttonxxt 用的是 xterm 风格默认值，两者不可互换。

### 5. contrast / luminance 实测
| 输入 | `luminance` | `contrast-black` | `contrast-white` | 备注 |
|---|---|---|---|---|
| `#663399` | `0.0749` | `2.49:1` | `8.4:1` | opaque；手算 WCAG 截断结果 |
| `#000000` | `0` | `1:1` | `21:1` | 极值 |
| `#ffffff` | `1` | `21:1` | `1:1` | 极值 |
| `#66339980` | `""` | `1.39:1` | `2.53:1` | alpha=128/255；对比度先合成再测 |
| `rgb(102 51 153 / none)` | `""` | `1:1` | `1:1` | alpha `none` 按 0 |
| `fromRgba8(102,51,153,254)` | `""` | — | — | 只要 `alpha !== 1` luminance 即空 |

- 实现（`src/color/derived.js:56-80`）：`ratio = floor(((lighter+0.05)/(darker+0.05))*100 + 1e-9)/100` 再 `num(...,2)` + `:1`（向零截断，避免 4.495 被四舍五入成 4.5；F6 测 `4.49574/4.49720/4.49746` 均得 `4.49:1`）；`luminanceOver` 在 sRGB-encoded 坐标先按 `a*rgb + (1-a)*background` 合成，再经 Culori 转 linear，权重 `0.2126/0.7152/0.0722`；`luminance` 仅 `color.alpha === 1` 时输出 `num(...,4)`。
- 宽色域 `oklch(70% 0.3 150)`：`luminance="0.3904"`、`contrast-white="2.38:1"`（都基于 gamut-mapped sRGB；`inGamut=false, mapped=true`）。
- 这些行均 **format-only**（无 `parse`），且 `index.js` 不导出任何 luminance/contrast 数值函数；只支持对黑/白，无任意两色对比 API。
- tmux 3.7 新增 `colour_totheme`（`tmux-3.7/colour.c:185-223`）用 `r+g+b > 382` 判 light，不是 WCAG luminance；例如 tmux 表 `colour8`=`0x808080` 和为 384→light，而 rosebuttonxxt `colour8`=`#7f7f7f` 和为 381→[INFERENCE] 会判 dark，若 bettermux 要复刻 tmux 3.7 自动主题需另写此规则。

### 6. palette / theme generation 检查
```
NAMES: palette=undefined theme=undefined paletteFrom=undefined themeFrom=undefined
       generateTheme=undefined generatePalette=undefined lighten=undefined darken=undefined
       mix=undefined shades=undefined tints=undefined contrast=undefined luminance=undefined
MODULE index.js: formatAll,fromRgba8,parseColor,registry
MODULE convert.js: GAMUT_TOLERANCE,NonFiniteColor,colorIn,coords,displayRgb,isInGamut,parseCss,rgb8,withColorMemo
MODULE format.js: alpha8,byte,channel,cssAlpha,hex6,num,pct
MODULE parse.js: alpha,bounded,build,call,coordinate,fromBytes,hexBytes,number,tuple
MODULE terminal.js: nearestXterm256,terminalEntries,xterm256
MODULE srgb.js/css.js/numeric.js/platform.js/derived.js: *Entries only
```
- 全仓库（排除 fixtures/vendor）grep `palette|theme|themeFrom|makeTheme|generateTheme|colorScheme|baseColour|shade|tint` 只命中 `terminal.js` 的 xterm 注释、PNG palette 测试与 offline 测试文件名；没有任何从 base colour 派生 palette/theme 的实现或测试。
- `convert.js` 的 `colorIn(color, space)`、`coords`、`displayRgb`、`rgb8`、`isInGamut` 等是内部导出（可用深路径 import），但不在 `docs/CONTRACT.md:176-186` 公开契约内。

## Implications for bettermux（具体调用与陷阱）
1. **tmux 颜色串的唯一推荐调用**（每次只调一次 `formatAll`，按 id 取行）：
```js
import { parseColor, fromRgba8, formatAll } from "/home/vgpnk/Projects/rosebuttonxxt/src/color/index.js";
const parsed = parseColor(input);              // input 必须是 string
if (!parsed.ok) throw new Error(parsed.error.message);
const rows = new Map(formatAll(parsed.color).map((r) => [r.id, r]));
const fgTrue  = rows.get("tmux-rgb").text;     // "fg=#663399"（精确 sRGB，tmux 3.4/3.7 均接受）
const fg256   = `fg=${rows.get("tmux-colour").text}`; // "fg=colour60"（nearest 16–255）
const bgTrue  = fgTrue.replace(/^fg=/, "bg="); // "bg=#663399"；或 bg=#${rows.get("hex6").text}
const bg256   = `bg=${rows.get("tmux-colour").text}`; // "bg=colour60"
// 像素入口：const parsed = { ok: true, color: fromRgba8(r, g, b, a) }; // 注意 a 为 8-bit
```
   - 需要靠 `mapped`/`inGamut` 判断近似：wide-gamut 输入的 `tmux-rgb`/`tmux-colour` 行会 `inGamut=false, mapped=true`；tmux 行丢弃 alpha。
   - 不要直接把 `xterm-256` 行的 `"60"` 塞进 tmux style（tmux 的 `colour_fromstring` 不接受纯 `"60"`）；需要 `colourN` 时用 `tmux-colour` 行并加 `fg=`/`bg=`。
2. **解析已有 tmux style 不能直接 `parseColor`**：`tmux-rgb` 和 `tmux-colour` 都是整串锚定；`parseColor("fg=#663399,bg=#000000")`、`parseColor("fg=colour60")`、`parseColor("fg=red")`、`parseColor("fg=default")` 均失败（实测 `unrecognized`）。bettermux 应先按 tmux `style_parse` 分隔符 `[ ,\n]` 拆组件：
   - `fg=|bg=` + `#rrggbb` → `parseColor("fg=#rrggbb")` 或 `parseColor("#rrggbb")`（`#rrggbb` 本次测量为 `hex6`）；保留原槽位 fg/bg（因为 formatter 总是输出 `fg=`）。
   - `colourN`/`colorN`（裸 token，0–255，含前导零）→ `parseColor(token)` 得 `tmux-colour`。
   - `default`/`terminal`/`red`…/`brightred`…/纯数字 0–7, 90–97：rosebuttonxxt 不支持；若需解析，按 tmux `colour_fromstring` 与 `colour_256toRGB` 语义自行映射（注意 CSS `red` = `#ff0000` 与 tmux 名称索引 1 内部 `#800000` 不同）。
3. **0–15 不要当作 exact round-trip**：`colour1` 解析得 xterm `#cd0000`，而 tmux 内部表为 `#800000`；`nearestXterm256` 永不输出 0–15（黑→`colour16`、白→`colour231`）。优先输出 `fg=#rrggbb` 保证精确身份；若配置来源是 `colour0..15`，保留索引或按 tmux 表归一化，不要依赖 `parseColor(...)` 再 `formatAll` 还原。
4. **contrast/luminance 用法**：theme 生成/校验可读 `formatAll` 的 `luminance`/`contrast-black`/`contrast-white` 行文本；`ratio` 截断不会越过 4.5 阈值，但 `luminance` 对任何 `alpha !== 1` 都为 `""`，所以不要把 `fromRgba8(...,254)` 当不透明。没有两色对比、没有 palette/theme 生成 API；如果 bettermux 需要从 base colour 生成 shade/tint/palette，需要自行实现（若复用 `colorIn`/`displayRgb`/`rgb8` 深导入 `convert.js`，需锁定版本并标注非公开契约）。tmux 3.7 主题判定另按 `r+g+b>382` 实现。
5. **打包/运行**：`rosebuttonxxt` 是 `private: true` 且无 `exports`/`main`，不能 `import "rosebuttonxxt"`；bettermux 要么按路径导入 sibling 文件（如 `../../rosebuttonxxt/src/color/index.js`），要么 vendor `src/color/**`（MIT，含 `vendor/culori.mjs` + license）。Node `>=24` 为 package 声明，但 Bun 1.4.4 的 color 测试 309/309 全过，可兼容。入口先做 `typeof text === "string"` 与 1024 长度保护；避免直接用 `registry[i].format`（未捕获 `NonFiniteColor`）。
6. **3.4 vs 3.7**：颜色串解析、`colour_find_rgb`、`colour_256toRGB` 表、style 的 `fg=#rrggbb`/`fg=colourN` 行为在 3.4 与 3.7 一致（源码 diff 与隔离实测确认）；3.7 的颜色差异只在新增 `colour_totheme`（以及 grey 名称解析的容错）。bettermux 颜色核心无需按 3.4/3.7 分叉。

## Open questions
- bettermux 是否需要精确复现 tmux 客户端 palette 下 `colour0..15` 的显示值，还是统一归一化为 `fg=#rrggbb` / 保留索引？
- palette/theme 生成的具体需求（角色集合、深浅色、对比度阈值、基础色空间）未定义；rosebuttonxxt 无任何实现可复用，需在 bettermux 另立设计。
- bettermux 采用 sibling 路径引用还是 vendor `src/color`（73 KB Culori + 12 个源文件，MIT）？
