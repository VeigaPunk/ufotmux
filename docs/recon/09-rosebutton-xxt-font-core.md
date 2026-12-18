# 09 — rosebuttonxxt font core（浏览器字体定义报告器）

## Verdict
- **核心定位（SOURCE）**：`src/font/index.js` 只导出 `formatFontAll(run, context)` 与 `fontRegistry`；输入是浏览器侧已采集好的 `FontRun`（`computed` 的 `getComputedStyle` 字符串、`rendered` 家族解析结果、`faces` 的 `@font-face` 描述符），输出 70 行固定 registry（17 个 familyId，`{id,label,family,familyId,text,note?}`），`text === ""` 表示该定义路径无值。纯 ESM、零依赖、无 DOM；Node 24.23.0 可直接 import（MEASURED）。
- **它不是字体解析器（SOURCE/MEASURED）**：不读取/解析任何字体文件（woff2/ttf/otf 均不碰），不做 fontconfig、glyph 覆盖率、等宽 cell width、Nerd Font PUA 覆盖或 tmux/终端字体配置读取；`src/font/*` 与 `test/font-*.test.js` 中检索 `tmux|terminal|fontconfig|fc-list|fc-match|glyph|wcwidth|cell width` 零命中。对 bettermux 的 **tmux/终端字体兼容性判定基本不相关**。
- **家族解析发生在浏览器 picker，不在 core（SOURCE）**：`src/content/picker.js` 的 `resolveRendered` 按栈顺序判定：generic 关键字直接返回；栈中声明了 `@font-face` 的家族用已加载 face 的 `unicode-range` 覆盖率（`facesCoverage`）+ `document.fonts.check`（`facesLoadedFor`，不触发下载）判定；未声明家族用 canvas `measureText` 与 `monospace`/`serif` 双基线比较（`measuresDiffer`）判定本地字体；否则 `unknown`。依赖 `getComputedStyle`、`document.fonts`、canvas、CSSOM `CSSFontFaceRule`、`window.innerWidth/Height`，Node/tmux 环境不可用。
- **计算的属性（SOURCE）**：采集 22 个 `getComputedStyle` 属性（`FONT_FIELDS`，picker.js:78-83；core `COMPUTED_KEYS`，index.js:88-91）；`font` 简写仅携带 style/variant-caps/weight/stretch/size/line-height/family，其余（font-variant-*、kerning、feature/variation-settings、word-spacing 等）进入 follow-up 行。分组时 `textTransform`/`color` 等不拆 run。
- **尺寸单位（SOURCE/MEASURED）**：`size.js` 的 `parseLength` 支持 `px, pt, pc, in, cm, mm, Q, rem, em, %, vw, vh`（96dpi；`pt = 96/72 px`），`parseFontSize` 另支持绝对关键字 `xx-small(9)…xxx-large(48)`（默认 medium 16px 表）；输出 13 个 `size-*` 行。缺 context（`rootFontSizePx`、`viewport`、`parentFontSizePx`）时依赖单位返回空串而非猜测；legacy `<font size>` 1–7 映射 `[10,13,16,18,24,32,48]` 取最近值并附 note。
- **@font-face / src（SOURCE/MEASURED）**：`sources.js` 从 `faces[]` 重建 `@font-face`（family/style/weight/stretch/unicode-range/font-display/feature-settings/variation-settings/src）；`local()` 形式取 `src` 中 `local()` 名否则用 family；`preloadText` 按扩展名映射 MIME（woff2/woff/ttf/otf/ttc/eot），跳过 `data:` 与重复 URL；另有 `new FontFace`/`document.fonts.add/load`、canvas、SVG、legacy `<font>` 行。`unicode-range` 在 core 只是透传字符串，区间解析只在 picker 的 `parseUnicodeRange`/`facesCoverage`。
- **健壮性/上限（SOURCE/MEASURED）**：任何 JSON 输入不抛异常，throwing getter 也被吞掉；上限：`TEXT_LIMIT=2048`、`SRC_LIMIT=4096`、`MAX_FAMILIES=32`、`MAX_FACES=32`、FontFace 构造器只取前 8 个 face、`descriptorArguments` 最多 64 个参数、`formatNumber` 4 位小数去尾零；selector 清洗去 `{};`；lone surrogate→U+FFFD；控制字符清洗。字体测试 59/59 通过（MEASURED）。
- **唯一可借鉴的通用件（INFERENCE）**：`values.js` 的 `splitFamilies`/`cssFamily`/`cssFamilyStack`（带引号与 CSS 转义的 font-family 栈解析/序列化）与 `size.js` 的 `parseLength`/`parseFontSize`/`parseWeight`/`parseLineHeight`/`parseLetterSpacing` 可独立用于 CSS 风格字体声明解析（如终端主题里的字体栈、pt↔px 换算）；但不含任何终端/等宽/glyph 概念。

## Evidence
- 仓库状态（MEASURED）：`git rev-parse --short HEAD` → `9b7af43`，分支 `main`，`git status --porcelain=v1 | wc -l` → `0`；rosebuttonxxt 无 rosebutton 的 54 个 zeroed 文件问题，font core 全部完整。
- 文件规模：`src/font/{declarations,derived,index,registry,size,sources,values}.js` = 342/48/238/321/235/275/295 行；`test/font-{faces,hostile,registry,runs,units}.test.js` = 217/267/198/227/296 行；`test/fixtures/font/runs.js` = 168 行。`package.json`：`"type": "module"`，无 dependencies/devDependencies，`engines.node >= 24`。
- 导出面（MEASURED，`node --input-type=module` 列出）：
  - `src/font/index.js:13,226`：`fontRegistry`、`formatFontAll(run, context)`（唯一公共入口；`context = { rootFontSizePx, viewport:{width,height} }`）。
  - `values.js:7-293`：`TEXT_LIMIT`, `SRC_LIMIT`, `MAX_FAMILIES`, `MAX_FACES`, `GENERIC_FAMILIES`, `isObject`, `text`, `finiteNumber`, `positiveNumber`, `formatNumber`, `formatPx`, `cleanValue`, `oneLine`, `cssString`, `cssFamily`, `cssFamilyStack`, `splitFamilies`, `htmlAttr`, `jsString`, `declaration`, `urlsFromSrc`, `localsFromSrc`。
  - `size.js:8-232`：`ABSOLUTE_SIZES`, `LEGACY_SIZES`, `parseLength`, `parseFontSize`, `keywordForSize`, `legacySizeFor`, `stretchKeyword`, `isDefaultStretch`, `parseWeight`, `parseLineHeight`, `parseLetterSpacing`, `percent`。
  - `declarations.js:7-334`：`LONGHANDS`(20), `SIZE_UNITS`(13), `longhandValue`, `longhandText`, `declarationList`, `shorthandValue`, `followupDeclarations`, `sizeText`, `weightText`, `lineHeightText`, `letterSpacingText`, `blockText`, `inlineStyleText`, `customText`, `cssomText`。
  - `sources.js:44-265`：`fontFaceText`, `localFaceText`, `preloadText`, `fontFaceConstructorText`, `fontFaceAddText`, `fontFaceLoadText`, `canvasFontText`, `canvasLetterSpacingText`, `canvasFontKerningText`, `canvasFontStretchText`, `canvasFontVariantCapsText`, `svgText`, `legacyFontText`。
  - `registry.js:299,302`：`fontRegistry`, `formatModel`；`derived.js:14-46`：`renderedFamilyText`, `methodText`, `genericText`, `stackPositionText`, `stackText`, `noteText`。
  - 依赖仅内部相对导入（`./values.js`, `./size.js`, `./registry.js`, `./declarations.js`, `./sources.js`, `./derived.js`），零外部包、零 DOM。
- Probe（MEASURED，`.terminal` 样式 JetBrainsMonoNL Nerd Font Mono 14px/16.8px run，ctx `{rootFontSizePx:16, viewport:{width:1920,height:1080}}`）：
  - `fontRegistry.length = 70`，families 17：`{"css-longhands":20,"css-shorthand":2,"css-size":13,"css-weight":3,"css-line-height":4,"css-letter-spacing":3,"css-block":1,"css-inline":1,"css-custom":2,"font-face":2,"font-preload":1,"cssom":2,"font-face-api":3,"canvas":5,"svg":1,"legacy":1,"derived":6}`。
  - `rows: 70 non-empty: 63`；`formatFontAll(undefined)` → 70 行且全空。
  - 输出样例：
    - `font-shorthand`: `font: 500 14px / 16.8px "JetBrainsMonoNL Nerd Font Mono", monospace;`
    - `font-shorthand-followups`: `font-variant-ligatures: none;` / `font-variant-numeric: tabular-nums;` / `font-kerning: normal;` / `font-feature-settings: "calt" 1, "liga" 0;`
    - `size-*`: `14px` → `10.5pt`, `0.875pc`, `0.875rem`, `1em`, `100%`, `0.7292vw`, `1.2963vh`
    - `font-face-rule`: `@font-face { font-family: "JetBrainsMonoNL Nerd Font Mono"; font-style: normal; font-weight: 500; font-stretch: 100%; src: local("JetBrainsMonoNL NFM Medium"); }`；`font-face-local` 同文本 + note `"Local font names differ by platform; local() must match the name the font is installed under."`
    - `font-face-constructor`: `const face = new FontFace("JetBrainsMonoNL Nerd Font Mono", "local(\"JetBrainsMonoNL NFM Medium\")", { style: "normal", weight: "500", stretch: "100%" });`
    - `legacy-font`: `<font face="JetBrainsMonoNL Nerd Font Mono, monospace" size="2">…</font>` + note `Legacy <font> has seven sizes; 2 (13px) is the nearest.`
    - `derived-method`: `Local font`；`derived-stack-position`: `1 of 2`；`derived-stack`: `1. "JetBrainsMonoNL Nerd Font Mono"\n2. monospace`
  - `parseLength("1.5rem",{rootFontSizePx:16})` → `{"unit":"rem","number":1.5,"px":24}`。
- 测试（MEASURED）：`~/.local/share/fnm/aliases/default/bin/node --test "test/font-*.test.js"` → `tests 59 / pass 59 / fail 0`（57ms）。覆盖 realistic runs、@font-face/local/preload/FontFace/canvas/SVG/legacy 边界（12）、单位/简写/块/CSSOM（16）、registry 稳定 id 与 70 行空 run（6）、hostile JSON/百万字符/NaN/throwing getter/32 faces & 8 constructor 上限（12）。fixture 注释称值来自 Chromium `getComputedStyle`。
- 无终端相关引用（MEASURED）：`grep -rn -i "tmux|terminal|fontconfig|fc-list|fc-match|glyph|wcwidth|cell width" src/font test/font-*.test.js` 零命中。
- Producer 侧（`src/content/picker.js`，SOURCE）：
  - `61-67` `CAPS = { textNodes:200, chars:20000, runs:8, text:120, sample:60 }`
  - `76-91` `FONT_FIELDS` 22 项；`FONT_GROUP_FIELDS` 排除 `lineHeight/letterSpacing/wordSpacing/textTransform/color`
  - `139-190` `parseFontStack`（引号/CSS 转义）；`202-230` `parseUnicodeRange`（`U+xxxx`/`?`，夹紧 0–0x10FFFF）
  - `389-419` `facesCoverage`；`422-505` `resolveRendered`
  - `1849-1862` `computedFont`（仅保留非空字符串）；`2398-2438` `probeContext`/`measuresDiffer`（canvas 48px `monospace`/`serif` 双基线，阈值 0.01）；`2440-2473` `fontAvailable`/`facesLoadedFor`（`document.fonts.check`）
  - `2144+` `collectFontFaces`（`document.fonts` + 可读 stylesheet 的 `CSSFontFaceRule`，跨域/导入 stylesheet 失败写入 `notes`）
- 消费方（SOURCE）：`src/panel.js:14` 注入 `formatFontAll`；`src/ui/render.js:275-278` 每个 run 调用一次并传 `{rootFontSizePx: report.root.fontSizePx, viewport: report.viewport}`；`test/ui-real-core.test.js:5,166,187` 直接对比 core 输出。
- 扩展自身字体的间接关联（SOURCE）：`src/panel.css:8-38,70` 定义 `"JetBrainsMonoNL Nerd Font Mono"`（3 个 woff2 + `local("JetBrainsMonoNL NFM Regular/SemiBold/Bold")`、`local("JetBrainsMonoNLNFM-*")`），`--mono` 回退栈 `ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace`；`src/assets/fonts/` 含 3 个 woff2（约 61–62 KB）与 `OFL.txt`。仅为扩展 UI 字体，不是终端字体检查器。

## Implications for bettermux
- **不要把 `rosebuttonxxt/src/font` 当作 tmux/终端字体兼容引擎**：它不读字体文件、不查 fontconfig、不算 cell width/glyph coverage；tmux 本身也不管字体（由终端模拟器决定；tmux 只依赖字符宽度 wcwidth、`default-terminal`、`terminal-features`/`terminal-overrides`）。
- 若 bettermux 要真正判定终端 Nerd Font 兼容性，需要额外的能力（均不在本 core）：`fc-match`/`fc-list` 检查已安装家族名与样式（注意 `JetBrainsMonoNL NFM` vs `JetBrainsMonoNL Nerd Font Mono` 命名差异）、字体文件解析（测 `advanceWidth` 等宽、PUA/图标码位覆盖、连字特性）、以及目标终端配置语法（Alacritty/Kitty/Foot/WezTerm）。
- 可低成本复用的纯函数（建议 vendor/改写而非跨仓库路径 import，因包为 private 无包名与 exports map）：
  - `splitFamilies`（values.js:189）+ `cssFamily`/`cssFamilyStack`（128/140）：解析/序列化带引号与 CSS 转义的字体栈，上限 32 项；可用于终端主题里的 CSS 风格字体列表。
  - `parseLength`/`parseFontSize`/`parseWeight`/`parseLineHeight`/`parseLetterSpacing`（size.js:56/117/168/186/217）：纯 CSS token 解析，96dpi pt↔px（`14px ↔ 10.5pt`），未知名单位/缺 ref 返回 `null` 不猜值；注意 `em/%` 对 font-size 的 reference 是父字号、对 line-height/letter-spacing 是自身字号（size.js:112-114 注释）。
  - 行模型与防 hostile 输入模式：稳定 id 的 70 行 registry、空值 `text:""`、`note` 解释无法确定项、`TEXT_LIMIT/SRC_LIMIT/MAX_*` 截断、控制字符与 lone surrogate 清洗、`formatModel` 每行 try/catch；bettermux 的能力/字体报告可沿用这套 `{id,label,family,familyId,text,note?}` 形状与 caps。
- 若 bettermux 需要生成/展示浏览器 CSS 侧字体定义，core 的 17 类输出（longhands/shorthand/size units/@font-face/preload/CSSOM/FontFace API/canvas/SVG/legacy `<font>`/derived）可直接用；对 tmux CLI 场景大多是无关行（probe 中 63/70 行为非空浏览器 CSS/JS 输出）。
- Pitfalls：
  - core 不做 `unicode-range` 解析；只在浏览器 picker 做覆盖率判断。要判断字体覆盖某个码位需自实现（可参考 picker.js:202-230 语法）。
  - core 完全信任 `run.rendered`（不验证 family 是否存在）；`method` 只映射显示名（`font-face`→`@font-face`，`local`→`Local font`，`generic`→`Generic family`），未知 method 原样输出（derived.js:4-23）。
  - face 缺 `src` 时 `fontFaceText` 仍产出无 `src` 的 `@font-face` 并附 note `"One or more faces have no readable src."`；`localFaceText` 永远附平台差异 note。
  - 非对象/数组/原始值输入返回 70 行空 registry；throwing getter 被吞为 `undefined`/空串（index.js:153-213,226-238）。
- register 是否有终端映射：rosebuttonxxt 另有 `src/color/terminal.js`（tmux-colour/xterm-256），但本 font core 无任何终端/TUI 输出路径。

## Open questions
- bettermux 的“tmux/terminal font compatibility”具体目标未在本 lane 明确：(a) 检测当前终端配置的 Nerd Font 是否已安装/等宽/覆盖图标，(b) 为生成的 tmux/主题配置挑选字体名，还是 (c) 仅在报告中提示 tmux 无法控制字体？不同答案决定是否引入 fontconfig/字体文件解析（[INFERENCE]，需 Main 综合时定）。
- 目标终端（Alacritty/Kitty/Foot/WezTerm）配置字体语法与版本未查（本 lane 限定 rosebuttonxxt）。
- 复用 `values.js`/`size.js` 纯函数时是 vendor 拷贝还是重写（rosebuttonxxt 是 private 包，无包名/exports map）——留给架构 lane。
