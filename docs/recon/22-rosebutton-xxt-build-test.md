# 22 — rosebuttonxxt build / test / tooling

## Verdict

- **基线确认（MEASURED）**：`node --test "test/*.test.js"` → `tests 834, suites 29, pass 834, fail 0`，约 2.3 s；`node tools/check.mjs` → `listing: store/listing.md is in sync`、`checked 84 files, 0 failed, listing checked`，约 1.5 s。Node v24.23.0（fnm）。
- **仓库状态（MEASURED）**：rosebuttonxxt 工作树**完全干净**（`git status` = `nothing to commit, working tree clean`，HEAD `9b7af43`，2026-12-17）；`find` 未发现任何 0 字节文件；不存在已知的 54 个清零文件问题（那属于 `/home/vgpnk/Projects/rosebutton`）。唯一非跟踪内容是 `.gitignore` 掉的 `dist/`（0.1.1 发布产物，Dec 17 22:26）和空的 `.tower/worktrees/`——不要碰。
- **零依赖、零打包（MEASURED + SOURCE）**：`package.json` 只有 `"type": "module"`、`"private": true`、`"engines": {"node": ">=24"}`，没有 `dependencies`/`devDependencies`/`exports`/`main`；仓库无 `node_modules/`；`src/color/` 全部纯 ESM + 相对导入 + 内置 vendored `culori.mjs`，无 `node:` 导入、无 DOM/浏览器全局。`tools/png.mjs` 仅依赖 `node:zlib`。
- **跨仓库导入（MEASURED）**：不用 bundler、不用安装，Node 24 与 Bun 1.4.4 都能直接按相对/绝对路径（或 `pathToFileURL` 动态 import）加载 `src/color/index.js`、`tools/png.mjs`、`src/lib/pixel.js`。裸包名 `import "rosebuttonxxt"` 失败（无 `exports/main`）；目录导入 `.../src/color` 失败；如经 `node_modules` 符号链接引用，必须写子路径 `rosebuttonxxt/src/color/index.js`（已验证 Node/Bun 均 OK）。
- **测试面（MEASURED）**：`color-*.test.js` 12 个文件（含刻意的空文件 `color-helpers.test.js`，0 用例），加 `lib-pixel.test.js`、`tools-png.test.js`；单独跑这三组共 **351 pass / 0 fail**（29 suites，1.5 s）。
- **工具链坑（MEASURED）**：`encodePng({ width, height, rgba })` 内部调用 `rgba.copy(...)`，**必须传 `Buffer`**，传纯 `Uint8Array` 在 Node 和 Bun 都抛 `TypeError`；`readPng`/`readPngPixel` 接受 `Buffer | Uint8Array`。PNG 解码器拒绝 Adam7 隔行、上限 65535 边长 / 33,554,432 像素（128 MiB 解码后 RGBA）。
- **`lib/pixel.js` 是混合体（SOURCE + MEASURED）**：`mapScreenshotPoint` 纯函数、Node/Bun 可用；`decodeCapturedPng`/`sampleCapturedPixel` 依赖浏览器全局（`createImageBitmap`、`OffscreenCanvas`、`document`），无头环境测试靠 stub。bettermux 的 PNG 像素解析应直接用 `tools/png.mjs`，不要走 `lib/pixel.js`。
- **`tools/check.mjs` 只是语法门（SOURCE + MEASURED）**：对 `src/test/tools` 下 `.js/.mjs` 逐文件 `node --check`，并在 `store/listing.{json,md}` 同时存在时校验二者同步；不做 lint/语义/类型检查；通过 `ROSERBUTTONXXT_ROOT` 环境变量可意外改变默认根（见 `tools/repo-root.mjs`）。

## Evidence

### 基线（MEASURED）

```text
$ cd /home/vgpnk/Projects/rosebuttonxxt && node -v
v24.23.0
$ node --test "test/*.test.js"   # tail
ℹ tests 834
ℹ suites 29
ℹ pass 834
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2302.032541
real 0m2.379s

$ node tools/check.mjs
listing: store/listing.md is in sync
checked 84 files, 0 failed, listing checked
real 0m1.493s

$ node --test test/color-*.test.js test/lib-pixel.test.js test/tools-png.test.js   # tail
ℹ tests 351
ℹ suites 29
ℹ pass 351
ℹ fail 0
ℹ duration_ms 1503.511865
```

### git 状态与文件（MEASURED）

```text
$ git status
On branch main
Your branch is up to date with 'origin/main'.
nothing to commit, working tree clean
$ git log -3 --oneline
9b7af43 docs(store): record 0.1.1 store states and blockers
c7cc377 release: rosebuttonxxt 0.1.1
4536d54 perf(color): tree-shake vendored culori and speed up the color core
$ find . -path ./.git -prune -o -type f -size 0 -print | head   # 无输出
$ git status --ignored --short
!! dist/
$ ls -d node_modules
ls: cannot access 'node_modules': No such file or directory
$ find .tower -maxdepth 3
.tower
.tower/worktrees      # 空
```

- 最近提交改动面（`git show --stat c7cc377`）：`CHANGELOG.md README.md manifest.json package.json store/REQUIREMENTS.md store/listing.json store/listing.md test/tools-validate-packages.test.js tools/e2e/android-fenix.mjs tools/e2e/picker-chromium.mjs`——均已提交，工作树无未提交改动。
- `dist/` 时间 Dec 17 22:26，含 `chrome/ chrome.zip edge/ edge.zip firefox/ firefox.zip submission/ release.json SHA256SUMS`（0.1.1 发布构建）。**只读，不要清理或重建。**

### package.json（SOURCE: `package.json:1-21`）

```json
{ "name": "rosebuttonxxt", "private": true, "version": "0.1.1", "type": "module",
  "scripts": { "test": "node --test \"test/*.test.js\"", "check": "node tools/check.mjs",
    "build": "node tools/build.mjs", "release": "node tools/package.mjs", ... },
  "engines": { "node": ">=24" } }
```
没有 `dependencies`、`devDependencies`、`main`、`exports`、`files`。

### 颜色核心（SOURCE）

- `src/color/index.js:17` `export const registry`（冻结，43 条 notation）；`:27` `fromRgba8(r,g,b,a=255)`；`:42` `formatAll(color)` → 每行 `{id,label,family,familyId,text,inGamut,mapped}`，按 registry 顺序；`:63` `parseColor(text)` → `{ok:true,color,notation}` 或 `{ok:false,error:{kind,message}}`，不抛异常（字符串输入），`:60` `MAX_INPUT = 1024`。
- 其它模块导出（低层，可单独用）：`src/color/convert.js`（`colorIn`, `coords`, `displayRgb`, `rgb8`, `isInGamut`, `parseCss`, `GAMUT_TOLERANCE`, `NonFiniteColor`）、`format.js`、`parse.js`、`terminal.js`（`xterm256`, `nearestXterm256`）。
- 依赖图只有 `./` 相对导入 + `src/color/vendor/culori.mjs`（`convert.js:4`, `derived.js:3`, `srgb.js:3`）；grep 浏览器全局在 `src/color/` 无命中。
- 实测 `#663399`：`formatAll` 返回 43 行，其中 `hex6 = "#663399"`、`tmux-rgb = "fg=#663399"`、`tmux-colour = "colour60"`、`xterm-256 = "60"`（MEASURED，Node 与 Bun 输出一致）。

### PNG 模块（SOURCE + MEASURED）

- `tools/png.mjs:16` `import * as zlib from "node:zlib"`；`:41` `PngError`（带 `code`）；`:116` `pngSize(buffer)`；`:316` `readPng(input)` → `{width,height,rgba:Buffer}`；`:330` `readPngPixel(input,x,y)` → `{width,height,rgba:[r,g,b,a]}`（仍完整校验所有 chunk/CRC/filter/limits）；`:762` `encodePng({width,height,rgba})` → `Buffer`。
- 限制与能力：支持非隔行 colour type 0/2/3/4/6，位深 1/2/4/8/16（16-bit 取高字节），全部 5 种 scanline filter，多 IDAT，tRNS；拒绝 Adam7 隔行（`ERR_PNG_INTERLACE`）；`:37-38` `MAX_DIMENSION=65535`、`MAX_PIXELS=33_554_432`（128 MiB）。`zlib.crc32` 在 Node v24.23.0 与 Bun 1.4.4 都是 `function`（有原生路径）。
- 跨运行时 probe（MEASURED）：

```json
node v24.23.0: {"colorOk":true,"rowCount":43,"hex6":"#663399","tmuxRgb":"fg=#663399","tmuxColour":"colour60","xterm256":"60","pngSize":{"width":1,"height":1},"px":[255,0,128,255],"decKeys":["width","height","rgba"],"map":{"ok":true,"device":{"x":1,"y":1},"scale":1},"pngErrorName":"PngError"}
bun 1.4.4:     同上（逐字段一致）
```

- `encodePng` 坑（MEASURED）：传 `Uint8Array` 时 Node 报 `TypeError: rgba.copy is not a function`，Bun 报同类错误；传 `Buffer.from([...])` 正常。注意读函数 `asBuffer()` 接受 `Uint8Array`，写函数不接受。

### 从 sibling 仓库导入（MEASURED）

从 `/home/vgpnk/Projects/ufotmux`（rosebuttonxxt 的兄弟目录）直接运行：

```bash
$ cd /home/vgpnk/Projects/ufotmux
$ node --input-type=module -e 'import { parseColor, formatAll } from "../rosebuttonxxt/src/color/index.js"; import { readPngPixel } from "../rosebuttonxxt/tools/png.mjs"; const r=parseColor("#663399"); console.log("color", r.ok, formatAll(r.color).find(x=>x.id==="tmux-colour").text, "png", typeof readPngPixel)'
color true colour60 png function
$ bun --input-type=module -e '<同一条命令>'
color true colour60 png function
```

失败/可用路径实测：

```text
import("rosebuttonxxt")                  -> ERR_MODULE_NOT_FOUND Cannot find package 'rosebuttonxxt'
import("file:///.../rosebuttonxxt/src/color") -> ERR_UNSUPPORTED_DIR_IMPORT
import("/.../rosebuttonxxt/src/color/convert.js") -> OK (GAMUT_TOLERANCE,NonFiniteColor,colorIn,coords,displayRgb,isInGamut,parseCss,rgb8,withColorMemo)
node_modules/rosebuttonxxt -> symlink 到仓库后：
  import("rosebuttonxxt/src/color/index.js") -> OK rows:43 (Node 24 & Bun 1.4.4)
```

### 工具行为（SOURCE）

- `tools/check.mjs:16-18` `SOURCE_ROOTS=["src","test","tools"]`，`SKIP_DIRS={dist,node_modules,web-ext-artifacts,.repro-check}`，`EXTENSIONS={.js,.mjs}`；跳过所有点开头的目录（`:23`）。`:32` `sourceFiles(root)`；`checkRepository` 用 `execFileSync(process.execPath, ["--check", file])` 逐文件语法检查。`:67` `checkListing(root)` 仅当 `store/listing.json` 与 `store/listing.md` 同时存在才加载 `tools/store-listing.mjs` 校验同步；缺任一则返回 `null`（仅语法检查仍通过）。`:100` `main` 支持 `--root DIR` / `--help`；`:134` 直接调用判定用 `pathToFileURL(resolve(process.argv[1])) === import.meta.url`。
- `tools/repo-root.mjs:25` `repositoryRoot({root})`：显式 `root` > 环境变量 `ROSEBUTTONXXT_ROOT` > 模块所在仓库根的上一级。**在 bettermux 进程里若设置了 `ROSEBUTTONXXT_ROOT`，check/build 默认根会被改掉。**
- `tools/build.mjs:42` `PACKAGE_ENTRIES=["manifest.json","src","icons","LICENSE","PRIVACY.md"]`；`build()` 仅**复制**（无转译/无打包）到 `<out>/<target>/` 并写确定性 zip（排序、固定 1980-01-01、mode 0644），`:251` `makeZip`；校验 manifest 引用的本地文件都在包内；`--root/--out/--target/--no-zip/--list`。`firefox-android` 仅输出目录不产 zip。`dist/` 被 `.gitignore`。
- 测试文件结构：`test/color-*.test.js` 通过 `new URL("./fixtures/color/...", import.meta.url)` 读 fixture（`test/fixtures` 共 4.8 MB，含 `chromium.json`、`css-sample-code.json`、`differential.json`）；`test/tools-png.test.js` 还读 `icons/icon96.png`。`test/color-helpers.test.js` 头注释说明它故意落在 `color-*.test.js` glob 内作为空测试文件（0 用例，`node --test` 计为通过）。`test/tools-build.test.js`、`tools-publish.test.js` 用 `os.tmpdir()` 创建临时目录——跑全套时须按 lane 约定设 `TMPDIR`（本次已跑，`git status` 仍 0 改动）。
- Bun 1.4.4 可直接跑 `bun test test/color-index.test.js` → 6 pass / 0 fail（MEASURED），但仓库官方脚本是 Node `node --test` + quoted glob（Node 24 自行展开 glob）。

## Implications for bettermux

1. **推荐导入方式（零依赖）**：
   ```js
   // /home/vgpnk/Projects/ufotmux/src/... （兄弟目录相对路径）
   import { parseColor, fromRgba8, formatAll } from "../rosebuttonxxt/src/color/index.js";
   import { PngError, pngSize, readPng, readPngPixel, encodePng } from "../rosebuttonxxt/tools/png.mjs";
   ```
   若仓库根需要可配置，用动态 import：`await import(pathToFileURL(join(root, "src/color/index.js")).href)`。不要用裸包名/目录导入；不要为此加 bundler 或复制源码进 bettermux（除非要做独立发布，届时保留 `src/color/vendor/culori.mjs` 与相对结构）。
2. **颜色能力直接覆盖 bettermux 主题需求**：`parseColor` + `formatAll` 输出 43 种 notation，包含 tmux 专用的 `tmux-colour` / `tmux-rgb`、`xterm-256`、`ansi-truecolor`、`nvim-*`；`fromRgba8(r,g,b,a)` 用于把 PNG 像素直接转 Color。纯函数、无 DOM、Node/Bun 双通，无需浏览器环境。
3. **PNG 像素解析用 `tools/png.mjs`**：`readPngPixel(buf, x, y)` 返回 `{width,height,rgba:[r,g,b,a]}`；传入 opdomp 产出的 PNG 文件 `Buffer` 即可。注意：只接受非隔行 PNG；不要把 `Uint8Array` 传给 `encodePng`（必须 `Buffer`）；超 2^25 像素或 65535 边长会抛 `PngError`。
4. **不要用 `src/lib/pixel.js` 的 `decodeCapturedPng` 做无头解析**（依赖浏览器解码 API）；它的 `mapScreenshotPoint` 可单独复用（纯函数）。
5. **校验门**：bettermux CI 若要复用 `tools/check.mjs`，它是纯语法门（`node --check` 84 个文件）+ listing 同步，不会覆盖行为；行为保证靠 `node --test "test/*.test.js"`（全局约 2.3 s，很快）。如果只是想在 bettermux 侧验证 rosebuttonxxt，不要跑 `tools/build.mjs`（会写 `dist/`，且当前 `dist/` 是用户已有发布产物，只读）。
6. **注意环境变量污染**：`ROSEBUTTONXXT_ROOT` 会覆盖 `repositoryRoot()` 默认值；调用 `checkRepository`/`build` 时显式传 `{root}` 更稳。
7. **避免触碰的用户文件**：rosebuttonxxt 当前无未提交修改；`dist/`（ignored）与 `.tower/` 属于既有状态，不要删除/覆盖。整个仓库只读引用即可。

## Open questions

- `src/color/parseColor` 对非字符串输入（如 `null`）会在 `text.length` 抛 TypeError——bettermux 封装时需先确保传入 string（INFERENCE，基于 `src/color/index.js:64`，未单独实测）。
- opdomp 生成 PNG 的实际色彩类型/是否 Adam7 隔行尚未在本 lane 实测；`tools/png.mjs` 已拒绝隔行，若遇到需先转码或改用其他解码器（待 OpdompImage / PriorImageEvidence lane 数据交叉确认）。
- Bun 1.4.4 下运行整套 `node --test` 脚本（而非 `bun test`）兼容性未测；若 bettermux 走 Bun 运行测试，建议只把 rosebuttonxxt 当库导入，不把它的测试套件搬进 Bun 流程。
