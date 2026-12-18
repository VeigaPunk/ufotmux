# 20 — rosebutton-agent extension/profile wiring, sibling resolution and parser loading

## Verdict
- **omp 扩展注册（MEASURED + SOURCE）**：`package.json` 声明 `"omp": { "extensions": ["./extension/index.ts"] }`；`extension/index.ts` 默认导出 `rosebuttonExtension(pi: ExtensionAPI)`，用 `pi.zod` 建 schema、用 5 次 `pi.registerTool` 注册 `rb_color/rb_keys/rb_pad/rb_spatial/rb_surface`。`profile/omp-fre` 用 `-e "$root"` 传目录：omp 对目录调用 `resolveExtensionDirectory`，读 `package.json` 的 `omp.extensions`（manifest 声明优先于目录约定扫描）。`bun test extension/index.test.ts` 实测 3 pass / 0 fail / 22 expect（15ms）。
- **工具元数据（MEASURED）**：5 个工具全部 `loadMode: "essential"`、`strict: false`；approval 为 `read,read,read,read,write`（`rb_surface` 为 `write`）；description 长度 191/152/153/150/180（均 ≤200）。`essential` 是必需的：源码注明扩展工具默认 `discoverable`（会从顶层 schema 移除，走 `xd://` 或 BM25 search）；`strict:false` 保留 optional 参数可省略（宿主注释明确 `false` 在 OpenAI 线协议上保留）。
- **content/details（SOURCE）**：`toContent()`（`extension/index.ts:10-16`）只把 `result.text` 放入 `content:[{type:"text", text}]`，另带 `details` 与 `isError`；`ToolResult.text` 经 `capText` 截到 ≤600 UTF-16 code units（按 code point 切，不拆代理对）；`details` 仅留 transcript/测试日志，模型不可见。
- **Schema token 预算（SOURCE 测量 + MEASURED 字符）**：CONTRACT 实测本地 tokenizer 每工具完整 Responses function entry ≤220 tokens（`rb_color` 217、`rb_keys` 132、`rb_pad` 95、`rb_spatial` 85、`rb_surface` 134），5 条 wire `tools` 数组 660 tokens（strict:false；宿主省略 strict 时 640）。参数描述字符数实测：`rb_color` text 26/image 8/x 17/y 16/notations 104；`rb_keys` keys 42/table 31；`rb_pad`、`rb_spatial` 各 window_ms 32；`rb_surface` press 44。`nb_color` 的 `text` 故意不在 schema 设 `.max`，test 验证 32 空格 padding 和 33/64 个 emoji 通过 schema，长度限制由 tool 内 `MAX_TEXT_CHARS=64`（按 code point）执行。
- **兄弟 checkout 解析（MEASURED + SOURCE）**：launcher 用 `readlink -f BASH_SOURCE` 定位自身 → `root`；再执行 `git -C "$root" rev-parse --path-format=absolute --git-common-dir`，`dirname` 得到主 checkout（非 git 回退 `$root`）；据此默认 `RB_ROSEBUTTON_DIR=$main_root/../rosebutton`、`RB_XXT_DIR=$main_root/../rosebuttonxxt`，并可被外部 env 覆盖。在 linked worktree `.tower/worktrees/color-join` 实测 `--git-common-dir` 输出 `/home/vgpnk/Projects/rosebutton/.git`、`--show-toplevel` 输出 worktree 路径，验证该逻辑（git 2.56.0 支持 `--path-format=absolute`，需 ≥2.31）。
- **`src/paths.ts` 的陷阱（SOURCE）**：运行时默认 `join(import.meta.dir, "..", "..", "rosebutton")`（`paths.ts:4,7`）只在 repo 位于 `<sibling>/rosebutton-agent/src` 时正确；linked worktree 中会解析到 `.tower/worktrees/rosebutton`（不存在），因此必须像 launcher 那样设 `RB_ROSEBUTTON_DIR/RB_XXT_DIR`。这两个常量在模块求值时冻结，之后改 env 无效（`webbridge.test.ts:127` 有明确注释）。
- **运行期加载的 parser 表面（SOURCE）**：`rb_color` → rosebuttonxxt `src/color/index.js`（registry/parseColor/fromRgba8）+ `tools/png.mjs`（pngSize/readPng/readPngPixel/encodePng）；`rb_keys` → rosebutton `src/dict/tmux.ts`（parseTmuxKey/formatTmuxKey/tmuxBytes）、`src/dict/tmux-dictionary.ts`（parseListKeys/parseShowOption/buildDictionary/resolveSequence/switchedTable）、`bridge/tmux.mjs`（getTmuxDictionary/runTmux）；`rb_pad`/`rb_spatial` → rosebutton `src/capture/hid/index.ts` 经 `RB_PAD_FIXTURE` 或 hidraw；`rb_surface` → rosebutton `src/dict/keys.ts` + `src/dict/tmux.ts` + Kimi WebBridge（默认 `http://127.0.0.1:10086`，surface `5178/?debug`，bridge `5180`）。
- **rb_keys 兼容层（SOURCE）**：`src/keys/compat.ts`（396 行）是独立于 sibling 的 tmux 3.8 打印格式兼容层：`decodeKeyToken` 解 shell/octal/C 转义/`\u`/`\U`，`canonicalizeKey` 区分 `0x20`/空格、`0x7f`/`C-?`/`\177`、`User1000` 截断，`parseListKeysCompat` 消耗 `-n/-T/-r/-N` 与转义 token；仅依赖注入的 `parseTmuxKey`（来自 rosebutton）。这是 bettermux 可直接复用的最高价值纯模块。
- **`bridge/tmux.mjs` 的陷阱（SOURCE）**：`runTmux` 硬编码 `execFileImpl('tmux', ...)`（PATH 查找，不能直接指定 3.4/3.7 binary）；`getTmuxDictionary()` 默认 `socketName=null`，先对当前默认 server 执行 `tmux -V` 与 `show -g prefix/list-keys`（只读，但会触及用户 server），失败后才启动 `-L rosebutton-<pid>-<hex>` 探测 server，**不带 `-f /dev/null`**（用用户配置），`TMUX_TMPDIR` 依次回退 `TMUX_TMPDIR→TMPDIR→/tmp`；结束时 `kill-server` 并 unlink socket。bettermux 做 3.4/3.7 探测不应无参调用它。
- **launcher flags（MEASURED `omp --version = 19.8.2` + SOURCE）**：`profile/omp-fre` 校验 prompt/overlay 可读后设 env、`PI_AUTO_QA=0`（关闭宿主 `report_issue`），`exec omp` 带 `--model ${RB_MODEL:-@m_fre}`、`--no-skills --no-rules --no-context-files --no-extensions --no-lsp --no-title`、`--only-mcp __rosebutton_no_mcp__`、`--config "$config_overlay"`、`--thinking ${RB_THINKING:-low}`、`--system-prompt`、`--append-system-prompt ""`、`--tools rb_color,...`、`-e "$root"`、`"$@"`。`--no-extensions` 只禁自动发现，显式 `-e` 仍加载（help 原文）；`--config` 是叠加 overlay（可重复）；`--append-system-prompt ""` 因空串非 undefined，阻止自动发现 append prompt 文件；overlay `omp-fre.yml` 设 `mcp.enableProjectConfig:false` 与 `mcp.shared:false`（19.8.2 binary strings 确认 `mcp.shared` 设置 id 存在；18.17 源码只含 enableProjectConfig）。
- **`--tools` 不能当扩展白名单（SOURCE，文档实测于 omp 19.7）**：`eval/README.md:13-20` 记录 `--tools` 只约束内置工具，已加载扩展的工具全部暴露给模型；隔离必须靠 `--no-extensions`（禁全局/opdomp 扩展）+ `-e` 只加载目标扩展 + `--only-mcp` 哨兵 + `--no-lsp`。`eval/run.ts:462` 另有 `--auto-approve`；launcher 没有传，依赖默认 approval mode。

## Evidence

### 1. Extension 文件与测试
- `extension/index.ts:1-8`：imports（`colorTool`/`keysTool`/`padTool`/`spatialTool`/`surfaceTool`，类型仅从 `@oh-my-pi/pi-coding-agent` type-import，实际运行时无宿主依赖）。
- `extension/index.ts:10-16`：
  ```ts
  function toContent(result: ToolResult) {
    return { content: [{ type: "text" as const, text: result.text }], details: result.details, isError: result.isError };
  }
  ```
- `extension/index.ts:18-116`：`const z = pi.zod`；5 个 `z.object`；每个 `registerTool` 都有 `loadMode:"essential"`、`strict:false`、`approval`（4×`read`，`rb_surface` 为 `write`，行 56-58/70-72/84-86/98-100/112-114），`execute` 调 `toContent(await <tool>(params))`。
- `extension/index.test.ts:125-157`：断言工具名序列、`loadMode` 全 `essential`、`strict` 全 `false`、approval 序列、description ≤200；`rb_color` text schema 无 max 且接受 padded/emoji；notations 描述包含 6 个 id 与 "header already has hex,alpha,rgb,oklch,xterm,nearest name"。
- MEASURED（bun 1.4.4 脚本注册 stub）：
  ```
  rb_color | descChars 191 | ... | loadMode essential | strict false | approval read
  rb_keys  | descChars 152 | ... | loadMode essential | strict false | approval read
  rb_pad   | descChars 153 | ... | loadMode essential | strict false | approval read
  rb_spatial | descChars 150 | ... | loadMode essential | strict false | approval read
  rb_surface | descChars 180 | ... | loadMode essential | strict false | approval write
  ```
- MEASURED：
  ```
  $ cd /home/vgpnk/Projects/rosebutton-agent && bun test extension/index.test.ts
  bun test v1.4.4 (38afee6c8)
   3 pass
   0 fail
   22 expect() calls
  Ran 3 tests across 1 file. [15.00ms]
  ```
- `extension/host-api.d.ts:1-7`：声明匹配 `@oh-my-pi/pi-coding-agent@19.7.0` 的 `src/extensibility/extensions/types.ts`；`ToolDefinition`（`loadMode?`、`strict?`、`approval?: "read"|"write"|"exec"`、`execute`）与 `ExtensionAPI`（`zod`、`registerTool`）最小面。

### 2. omp 加载与工具呈现语义（oh-my-pi checkout 18.17.0 为参考；安装 binary 19.8.2）
- `oh-my-pi/packages/coding-agent/src/extensibility/extensions/directory-resolution.ts:69-91`：`pkg.omp ?? pkg.pi` 的 `extensions` 数组逐项 `path.resolve(dir, entry)`，文件直接收，目录找 index；声明非空后 `declared:true`，不回退约定扫描。
- `loader.ts:736-750`：显式 configured path 的 `stat?.isDirectory()` → `resolveExtensionDirectory(...).files`；`addPath` 以 realpath 去重。
- MEASURED：
  ```
  $ /home/vgpnk/.local/bin/omp --version
  omp/19.8.2
  $ /home/vgpnk/.local/bin/omp --help | grep -E -- '-e|--no-extensions|--tools|--only-mcp|--config|--append-system-prompt'
  --append-system-prompt=<value>    Append text or file contents to the system prompt
  --config=<value>                  Load an extra config.yml-style overlay for this run (repeatable)
  --tools=<value>                   Comma-separated built-in or extension tool names to enable ...
  --no-extensions                   Disable extension discovery (explicit -e paths still work)
  --only-mcp=<value>                Comma-separated MCP server names; load only these, skipping every other discovered server
  -e, --extension=<value>           Load an extension file (can be used multiple times)
  ```
- `oh-my-pi/packages/agent/src/types.ts:1078-1086`：`ToolLoadMode = "essential" | "discoverable"`；`essential` 作为普通顶层工具暴露；`discoverable` 从顶层 schema 移除，走 `xd://` 或 BM25 tool search，避免每次请求带其 schema；启用与否由 settings/hidden/defaultInactive/`--tools`/provider availability 决定，loadMode 只决定呈现。
- `oh-my-pi/packages/coding-agent/src/extensibility/extensions/types.ts:999-1013`：extension 工具默认 `discoverable`；`approval` 缺省为 `exec`，`"read"/"write"/"exec"` 是能力等级；`strict?: boolean` 的 `false` 有语义。
- `oh-my-pi/packages/coding-agent/src/tools/approval.ts:153-160,320-322`：`APPROVAL_MODE_MAX_TIER = { always-ask: read, always-ask-cached: read, write: write, yolo: exec }`，`modeApprovesTier(mode,tier) = rank(tier) <= rank(maxTier)`；`cfgToolsApprovalMode` 未配置时缺省 `"yolo"`（同文件 108-110）。即 `read` 工具在 always-ask 模式也自动通过，`write`（rb_surface）在 write 模式及以下需批准。
- `oh-my-pi/packages/coding-agent/src/main.ts:1457`：`const appendPromptSource = parsed.appendSystemPrompt ?? discoverAppendSystemPromptFile();`；`system-prompt.ts:298-301` 的 `resolvePromptInput("")` 因 `if (!input) return input` 返回 `""`，所以空串既不触发文件发现也不添加文本。
- `oh-my-pi/packages/coding-agent/src/extensibility/extensions/wrapper.ts:514-569`：extension 抛错时转成 `{content:[{type:"text", text: error.message}], details: undefined}`；`tool_result` 处理器可改 content/details/isError；正常 `result.details` 原样随 `AgentToolResult` 传递。
- 版本差提示：checkout 的 `packages/coding-agent/package.json` version 18.17.0，与安装 binary 19.8.2 不一致；`--only-mcp` 与 `mcp.shared` 在 18.17 源码中未找到，但 19.8.2 binary strings 中出现 `mcp.enableProjectConfig`、`id: "mcp.shared"`。

### 3. 预算（CONTRACT/README 实测记录）
- `CONTRACT.md:8-11`：单工具 schema ≤220 tokens（description ≤200 字符）；结果文本 ≤`MAX_RESULT_CHARS` 600 字符（token 数取决于内容，不是固定 token 界）；不返回原始报告/hex/完整 notation 表/字典/事件流。
- `CONTRACT.md:192-199`：逐工具 token：rb_color 191 chars / 217 tokens；rb_keys 152/132；rb_pad 153/95；rb_spatial 150/85；rb_surface 180/134；5 条 `tools` 数组 660 tokens（wire 640）；prompt 实测（2026-12-15）@m_fre 1,436、@m_flash 1,310；2026-12-16 @m_flash 64 例 median 1,278 prompt tokens（image 内联 ~7,100）。
- `CONTRACT.md:211`：`profile/system-prompt.md` 文件 token 数 190；`README.md:288-294`：省略 `--no-skills...` 时宿主默认 block 约 7.2K 字符 / 1.9K tokens，加上后 687 字符 / 172 tokens。
- `src/types.ts:11-25,27-33`：`MAX_RESULT_CHARS = 600`；`capText` 按 code point 构造输出并在第 600-1 单位内加 `…`；`ok`/`fail` 都走 `capText`，`fail` 置 `isError: true`。

### 4. 兄弟解析与加载接口
- MEASURED：
  ```
  $ git -C /home/vgpnk/Projects/rosebutton-agent rev-parse --path-format=absolute --git-common-dir
  /home/vgpnk/Projects/rosebutton-agent/.git
  $ git -C /home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join rev-parse --path-format=absolute --git-common-dir
  /home/vgpnk/Projects/rosebutton/.git
  $ git -C /home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join rev-parse --show-toplevel
  /home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join
  $ git --version
  git version 2.56.0
  ```
- `profile/omp-fre:6-13,26-30`：上述 common-dir 逻辑、env 默认值、`PI_AUTO_QA=0`；`:32-47`：exec omp 的完整 flags（含 `-e "$root"` 与透传 `"$@"`）；`bash -n profile/omp-fre` 实测 syntax ok。
- `src/paths.ts:4,7,9-19`：`ROSEBUTTON_DIR = process.env.RB_ROSEBUTTON_DIR ?? join(import.meta.dir, "..", "..", "rosebutton")`，`XXT_DIR` 同理；`loadRosebutton/loadXxt` 用 `await import(join(ROOT, relativePath))` 动态加载，调用方用局部 interface 描述形状（无静态依赖）。
- 调用点（SOURCE）：
  - `src/keys/index.ts:68-70`：`loadRosebutton("src/dict/tmux.ts")`、`"src/dict/tmux-dictionary.ts"`、`"bridge/tmux.mjs"`；`:101-105` `removeProbeSocket` 只清理匹配 `/^rosebutton-[0-9]+-[0-9a-f]+$/` 的 socket（从 `TMUX_TMPDIR||TMPDIR||/tmp` 的 `tmux-<uid>/` 下）；`:128-176` fixture（`RB_TMUX_LIST_KEYS`、`RB_TMUX_PREFIX`、`RB_TMUX_PREFIX2`）与 live 分支。
  - `src/color/index.ts:96,121-142`：`loadXxt("src/color/index.js")` 与 `loadXxt("tools/png.mjs")`，失败转 `rb_color` 的 ToolError。
  - `src/pad/rosebutton.ts:83`：`loadRosebutton("src/capture/hid/index.ts")`（每进程一次）；`src/pad/session.ts:69-82`：`RB_PAD_FIXTURE` 或 live 设备，`calibration.hex` fallback。
  - `src/surface/index.ts:39-53`：`RB_SURFACE_URL`、`RB_BRIDGE_URL`、`RB_BRIDGE_TOKEN_FILE`、`RB_WEBBRIDGE_URL` 默认值，token 仅从文件读取且不打印；`:116-119` 再加载 `src/dict/keys.ts` 与 `src/dict/tmux.ts`。
- 当前文件大小（MEASURED `ls -l`）：`rosebutton/bridge/tmux.mjs` 5089、`rosebutton/src/dict/tmux.ts` 14506、`rosebuttonxxt/src/color/index.js` 3376、`rosebuttonxxt/tools/png.mjs` 29305（均非零）。
- `rosebutton/bridge/tmux.mjs:30`：`execFileImpl('tmux', args, execOptions, ...)`；`:56-115` 的 `getTmuxDictionary` 流程（先 `-V`，再探测现有/指定 socket，失败后 `new-session -d -s rosebutton-probe` + `-L rosebutton-...`，`TMUX_TMPDIR || TMPDIR || '/tmp'`，finally `kill-server` + unlink）。
- `rosebuttonxxt` 导出（SOURCE `grep ^export`）：`src/color/index.js` 导出 `registry`、`fromRgba8`、`formatAll`、`parseColor`；`tools/png.mjs` 导出 `PngError`、`pngSize`、`readPng`、`readPngPixel`、`encodePng`。
- `README.md:283-286`、`docs/SHOWCASE.md:13-36`：env 覆盖语义与 worktree 注意事项；`eval/README.md:7-20`：substrate 不用 launcher，直接 `-e extension/index.ts` 并传 `--no-extensions --no-lsp --no-pty --thinking off --no-session`，`--auto-approve`（run.ts:462），并记录 `--tools` 扩展工具限制。

## Implications for bettermux
1. **库加载器不要照抄 `paths.ts` 的模块级冻结 env**：把 rosebutton/rosebuttonxxt 根目录作为显式参数（默认解析 siblings `../rosebutton`、`../rosebuttonxxt`，可用 `RB_*` 覆盖），在加载器对象内按绝对路径 `import(pathToFileURL(join(root, rel)).href)`（Bun 可直接加载 `.ts`；Node 只能直接加载 xxt 的 `.js/.mjs`）。linked worktree 场景若需要自动定位，复用 launcher 的 `git -C <root> rev-parse --path-format=absolute --git-common-dir`，非 git 回退 root，并把 git 版本门下到 ≥2.31。
2. **直接可复用的模块**：
   - tmux 键：`rosebutton-agent/src/keys/compat.ts` 全部导出（`decodeKeyToken`/`splitChordTokens`/`canonicalizeKey`/`parseListKeysCompat`/`normalisePrefix`），无 env、无 I/O，注入 `rosebutton/src/dict/tmux.ts` 的 `parseTmuxKey` 即可；前缀/root 回退与 `switch-client -T` 切换逻辑可参考 `src/keys/index.ts:235-330` 的 `resolve()`（tmux 语义：非 root 表 miss 回落 root，`Any` 绑定，prefix 消耗）。
   - 选项解析：`rosebutton/src/dict/tmux-dictionary.ts` 的 `parseShowOption`（`show -g prefix` / `prefix2` 文本）。
   - 颜色/PNG：`rosebuttonxxt/src/color/index.js`（`parseColor` 返回 `{ok, color, notation}`/错误 kinds；`registry` 43 个 notation）与 `tools/png.mjs`（`readPngPixel` 优先，fallback `readPng`），Node/Bun 通用。
   - DualSense spatial：`rosebutton-agent/src/spatial/geometry.ts` 的纯几何函数（`dpadDirection`/`navDirection`/`stickState`/`touchInfo`/`formatSpatialText`）与 `src/pad/measure.ts` 可分离复用；设备解码经 `rosebutton/src/capture/hid/index.ts`，fixtures 走 `RB_PAD_FIXTURE` + `calibration.hex`，不要为 bettermux 硬绑 env，改为显式 fixture 参数。
3. **3.4/3.7 探测不要走 `bridge/tmux.mjs` 默认路径**：它硬编码 `tmux`（PATH）且会先碰默认 server、probe 时使用用户 config（无 `-f /dev/null`）。bettermux 应实现自己的 runner：显式 binary 路径（/fast/.../inst-3.4/bin/tmux 与 inst-3.7/bin/tmux）、`-L <lane-unique>`、`-f /dev/null`、`TMUX_TMPDIR=<lane>`，并在 finally kill-server + unlink socket；或把已有 probe 输出通过 `RB_TMUX_LIST_KEYS` 风格的 fixture 输入 `parseListKeysCompat`。若必须复用 `getTmuxDictionary`，至少传入显式 `socketName`（避免默认 server 读）并注意它仍不会传 `-f /dev/null` 和 binary 路径。
4. **可选 omp 扩展（bettermux 自己的）**：照 `extension/index.ts` 模板：`package.json` 加 `{"omp":{"extensions":["./extension/index.ts"]}}`；默认导出 `(pi: ExtensionAPI) => { ... pi.registerTool(...) }`；用 `pi.zod` 的最小子集（string/number/array/object + `.optional().describe().min().max().int()`）。所有工具 `loadMode:"essential"`（否则默认 discoverable，顶层 schema 不可见）、`strict:false`；只读工具 `approval:"read"`，发送按键/写操作 `approval:"write"`；description ≤200 字符且内嵌一个 Example；输入 schema 只做结构约束（必填/optional/数组长度），长度/内容限制在工具内按 code point 检查；结果 `{content:[{type:"text",text:轻量文本}], details:结构化对象, isError}`，文本 ≤600 UTF-16 单位；外部 checkout 惰性加载在 `execute` 内并把加载失败转为 `isError` 文本，这样 omp 启动不需要 siblings 存在。用 `-e <repo root>` 加载目录（或 `-e <repo>/extension/index.ts`），记住 `--tools` 不能把扩展工具裁掉（19.7 记录），不要把安全边界压在它上面。
5. **launcher 的同构做法**：给 bettermux 的 profile 脚本做同样的 `readlink -f`、git common-dir、可读性校验、`PI_AUTO_QA=0`、`--no-extensions` + 显式 `-e`、`--only-mcp <sentinel>`、`--append-system-prompt ""`、`--config` overlay（`mcp.enableProjectConfig:false`；`mcp.shared:false` 在 19.8.2 存在）；注意 `--config` 是叠加不是替换，`--no-extensions` 不禁显式 `-e`。
6. **预算控制**：本地 65,536 context 下 5 条常驻工具 schema 已达 660 tokens、首请求约 1.3K tokens prompt；bettermux 若加工具，按“每工具 ~220 tokens、每结果 ≤600 字符”计总预算，优先把多值输出压成一行并在 details 保留结构化数据；避免给 schema 加长 enum/长描述，把合法 id 列表放在紧凑的参数说明或 tool 错误信息里（rb_color 的 104 字符 notations 说明已是上限样例）。
7. **解析器兼容风险**：`rosebutton-agent/src/keys/compat.ts` 明写针对 tmux 3.8 打印形式（`0x20`/空格、`C-?`/`\177`、`User1000` 截断），3.4/3.7 的 `list-keys` 转义/键表示是否存在差异需用两份二进制实际输出验证；`rosebutton/src/dict/tmux.ts` 只是语法解析（无版本参数），版本分支应在 bettermux 的 probe/fixture 层显式处理（3.7 的 DECRQSS SP q / DECRQM ?12 能力探测不要假设 3.4 有）。

## Open questions
- 安装的 `omp 19.8.2` 是否仍保持 19.7 的 `--tools` 扩展工具限制行为（help 文案写“built-in or extension tool names”，与 `eval/README.md` 的 19.7 实测矛盾）；未启动 omp agent 会话实测，避免写会话/触模型。
- `mcp.shared: false` 在 19.8.2 的精确实现与默认值未读源码（本地 oh-my-pi checkout 是 18.17.0，无该设置；仅在 binary strings 见到 `id: "mcp.shared"`）。
- `rosebutton-agent` 的完整 `bun test` 当前 282 pass / 37 fail（RECON-BRIEF 归因于 rosebutton 零化 `src/core/schema.ts`）；本 lane 只验证了 `extension/index.test.ts` 3 pass。HID/keys live 路径是否受其他零化文件影响未验证。
- tmux 3.4/3.7 下 `parseTmuxKey`、`canonicalizeKey`、`parseListKeysCompat` 的实际差异（特别 `key_string` 打印与 `User` 键）需要在这两个 binary 的 `list-keys` 样本上跑一遍；本 lane 未触碰 tmux server。
- omp 19.8.2 的 `loadMode: "discoverable"` 在本地模型上究竟走 `xd://` 还是 BM25 search、以及 `essential` 在 `--tools` 过滤时的优先级未实测（源码注释明确，binary 未跑）。
