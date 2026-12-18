# 32 — Prior recon cross-check & open gaps

核查对象：`/fast/scratch/rb-substrate/recon/{01,02,05,07,17,22,27,32,33}-*.md` 与
`/fast/scratch/rosebutton-substrate/axes.md`（均写于 2026-12-15/16），对照 2026-12-18 当前磁盘状态。
未改任何仓库/配置；临时脚本仅在 `recon-tmp/32-recon-crosscheck-gaps/`。

## Verdict

- **MEASURED（rosebutton 状态已变，且比 brief 描述更严重）**：HEAD 失效（`.git/refs/heads/main` 是 0 字节文件，
  遮蔽 packed-refs 中 `main=71246b15`；`git rev-parse --short HEAD` 报错）。工作区 199 条 staged（145 `A` + 54 `AM`），
  索引 199 文件 vs `71246b15` 树 163 文件（+84,977 行 staged 未提交）。排除 `.git/.tower` 有 58 个 0 字节文件：
  4 个在 `node_modules/pure-rand`，**项目文件 54 个**（与 brief 数字吻合，但清单远不止 brief 列的 5 类）。
  除 `bridge/server.mjs|ingest.mjs|ir.mjs`、`src/core/schema.ts`、`src/capture/hid/spatial.ts` 外，还零空了
  `src/main.ts`、`src/ui/{trace,store,payload}.ts`、`src/ui/panels/{fields,side,environment,ir,device-command}.ts`、
  `src/core/correlator.ts`、`tests/replay/*`、`docs/recon/18..20` 等。**未零空的 dict 模块**：
  `src/dict/{keys,tmux,tmux-dictionary,interpret}.ts`、`src/app/commands.ts`、`bridge/tmux.mjs`、`src/ui/panels/probe.ts`。
- **MEASURED（color-join 不是可靠全量副本）**：`git show :<path>` 始终可取当前 index 内容；但
  `.tower/worktrees/color-join` 缺 `bridge/ingest.mjs`、`bridge/ir.mjs`、`src/capture/hid/spatial.ts`，
  且其 `bridge/server.mjs`（11,478 B）、`src/core/schema.ts`（13,704 B）、`src/dict/tmux-dictionary.ts`（11,152 B）
  均旧于 index（26,089 / 16,712 / 23,206 B）。brief 中“用 color-join 代替”只对部分文件成立。
- **MEASURED（字典解析器已升级；两条旧结论部分失效）**：repo 已从 `f3fafc4` 前进到 `71246b15`，包含
  `84e56b7 fix(dict): align tmux key semantics with agent compat`（tmux-dictionary.ts +112 行）等 13 个提交。
  `resolveSequence` 现位于 `tmux-dictionary.ts:531`（总 617 行），支持表切换与 `table` 参数：对 3.8 live dict，
  `["C-Space","g"]` → `switch-client -T move`，`["C-Space","g","1"]` → **move 表** `move-pane -P top-left`。
  故 02 的“move/copy-mode 186 条永远不可达”与 01 的“第三段起被实现忽略”已不准确；但
  `["C-Space","c","x"]` 仍返回 complete/new-window（非切表命令后的多余 chord 仍被静默忽略），该半条仍成立。
  01 的 keys.ts/tmux.ts 缺陷（legacy `C-A` 丢 Shift、`Shift+Space` 丢 Shift、Clear→KP5、`0x7f`→`C-?`）
  因 `keys.ts`/`tmux.ts` 自 `f3fafc4` 未改，**仍有效**；但 01/02 引用的 `tmux-dictionary.ts:286-298` 行号已失效。
- **MEASURED（旧 bridge SSE 崩溃与 probe socket 泄漏已修）**：当前 index `bridge/server.mjs`（679 行）有完整
  subscriber 生命周期（`removeSubscriber`/`writeSubscriber`/close+error 监听/keepalive，:283-321,472-491,564-572），
  提交 `8cb7bd2 fix(bridge): harden SSE, token, evdev, and CDP lifecycles`、`ad0d400`、`f99b86c`、`a0b550f`。
  `bridge/tmux.mjs` 现用 `TMUX_TMPDIR || TMPDIR || '/tmp'`，显式 `kill-server` + `unlink` socket（:74-116）。
  02/32/07 的“SSE 断连即崩”“11 个残留 socket”作为 blocker 已过期。**但 bridge 服务当前 inactive**（5180 拒连），
  **surface 服务 active 且 5178 返回 200，Vite 却对零空模块返回 163 B 空 sourcemap**（`/src/main.ts`、`/src/ui/trace.ts`、
  `/src/ui/store.ts`、`/src/ui/panels/fields.ts` 实测 `bytes=163`、`sourcesContent:[""]`），故 32/33 的 live surface
  观测今天无法复现；`trace.ts` 另在 index 中变为 379 行（+75 行），`commands.ts:99-102` 仍是 500 ms 超时，
  `interpret.ts` 新增 `switchedTable` 续接 pending（约 :125-128）。33 的 `probe.ts:246-304` 行号本就不准
  （该文件自 `f3fafc4` 未改；pad 监听在 :311-317，LOG_CAP 在 :17）。
- **MEASURED（tmux 3.4/3.7 与旧笔记的 3.8 假设不同）**：旧笔记只测了 host 3.8（live 用户配置 349 binding，prefix
  `C-Space`；stock fixture 308）。今日私有 socket 实测 stock（`-f /dev/null`）：3.4 = **260**（copy-mode 72 /
  copy-mode-vi 87 / prefix 85 / root 16，无 move 表），3.7 = **275**（copy-mode 75 / copy-mode-vi 88 / prefix 88 /
  root 24，无 move 表），3.8 = **308**（copy-mode 78 / copy-mode-vi 88 / move 19 / prefix 93 / root 30）。
  旧笔记的 `prefix g → move` 例子是 3.8 stock/用户配置专有，不能假设 3.4/3.7 有 move 表。当前 rosebutton 解析器
  实测可无损吃下 3.4/3.7 输出：260/260、275/275，0 error、0 issue（见 Evidence）。3.4→3.7 options 56→68 行，
  新增 `focus-follows-mouse`、`initial-repeat-time`、`prompt-cursor-colour`、`prompt-cursor-style`、
  `prompt-command-cursor-style`（3.7 opts :14,:16,:49-51）；命令表新增 `new-pane`（alias newp，默认 prefix `*`）、
  `command-prompt -1CbeFiklN`、`copy-mode -deHMqSu`、`list-* -O order`、`refresh-client -r pane:report` 等；
  3.7 默认命令串在搜索参数前加 `--`（如 `send-keys -X jump-backward -- "%%"`），解析器 0 error。
  SOURCE：3.7 `input.c:2529-2592` 实现 DECRQSS `$q` 光标查询回复 `\033P1$r q%d q\033\\`，
  `input.c:1624-1696` 实现 DECRQM `$y`（`case 12` cursor blink：1 blink/2 steady，回复 `\033[?%d;%d$y`）；
  3.4 `input.c` 无 DECRQSS/DECRQM/`$y` 匹配。父级探针：`reply-3.4.txt` 0 B，`reply-3.7.txt` 24 B
  `1b5031247220713020711b5c`（`ESC P 1 $ r SP q 0 SP q ESC \`）。
- **MEASURED（m_flash / 本地模型口径过期）**：`~/.omp/agent/config.yml:102-112` 现为
  `m_flash/default/smol = amr-max/deepseek-v4.1-flash-1214:max`、`m_fre = llama.cpp/atomicchat-dsv41-iq2xxs-q3k`、
  `m_ast = openai-codex/gpt-6.3-astra`。旧 axes/SHOWCASE 的 `amr/deepseek-v4.1-flash-1214:max` 标签过期。
  `atomicchat-dsv41.service` 是 **user unit** active（system unit 查不到，不代表缺失）；PID 2352 `llama-server`
  监听 8080，`/health` ok；`/props` 的 **n_ctx = 65536**，不是旧笔记“对接线的含义”里反复写的 262144。
  22 tok/s prefill / 8 tok/s decode 本次未复测，仍属未验证常数。
- **MEASURED（硬件缺席；旧 live 证据不可重放）**：`lsusb` 无 Sony，`/dev/hidraw12` 不存在（现有 hidraw0..11），
  `/dev/input/event22..25` 均不存在；`ds4cc.service` 无。05/07/27 的 live 采样仅能靠 fixture 复用。
- **MEASURED（可复用产物多数仍在，部分内容已变）**：
  - `rb-substrate/parent/dict.json`（53,247 B，sha256 `995b44d1…`，errors=[]，usedProbe=true，tmux 3.8、
    prefix `C-Space`，原样 3.8+用户配置）仍在；当前 parser 复测 349 binding、0 error、0 issue、hash `fnv1a-f7e17d09`。
  - `rb-substrate/work/{01..36}` 全部在；`work/05-dualsense-decoder/reports-usb-rest-1000.hex`（1000 行，sha256
    `19f003a2…`）、`cal-feature-0x05.bin`、`fields.tsv`、`result.json` 在；`rosebutton-agent/src/pad/fixtures/*.hex` 40 个在。
  - `work/22-autoresearch-harness/{cand-a-decode,cand-b-color}` 脚本可执行、MODULE_ROOT 路径有效；今天复跑：
    A rc=0 `METRIC decode_us_per_report=3.1818`（golden digest `3d3f44…` 匹配；旧均值 2.69 受负载/噪声影响），
    B rc=0 `METRIC color_us_per_colour=102.5`（golden digest `f2b833…` 匹配；旧均值 203.26 **已过期**，
    因 rosebuttonxxt `4536d54`/`ff37d24` 性能提交，约快一倍）。
  - `rosebuttonxxt` 现已干净 @ `9b7af43`（旧 axes 的 `806aafa ahead 1` 过期）。`tools/png.mjs` 已在 `806aafa`/`eb7f299`
    大幅升级：支持 grey/palette/16-bit/tRNS、校验 critical CRC、导出 `readPngPixel`；实测 `corruptcrc.png` 抛
    `ERR_PNG_CRC`、`interlaced.png` 抛 `ERR_PNG_INTERLACE`、`trunc.png` 抛 `ERR_PNG_TRUNCATED`；`apple.png`
    三点仍解为 `[199,9,4,255]`、`[247,247,249,255]`、`[244,235,236,255]`，`readPng` 返回 `{width,height,rgba}`
    （不是旧笔记暗示的 `.data`）。17 的“仅 8-bit RGB/RGBA、忽略 tRNS、不验 CRC、无任意像素导出”结论已过期。
  - `/fast/scratch/substrate-capability/parent/img/apple.png`（1,400,083 B）、
    `rosebutton-substrate/{live-list-keys.txt,png-compat/imgs/*.png}`、`rb-substrate/recon/` 其余笔记、
    `/fast/scratch/3luera1n/wiring/cas/linux-6.12/drivers/input/input-mt.c`、`/fast/scratch/rosebutton/recon/hid-playstation.c`、
    `.../src/SDL_hidapi_ps5.c`、`.../src-tmux/tmux-3.8.tar.gz` 均在。
  - 图片/自改进证据：`rosebutton-agent/out/opdomp/{red-1024.png,image-1797333472793-40e0c410.png}` 及 `.generation.json`
    （model `gpt-image-2.6-flare`，`synthetic:true`，`provider:amr`）；`out/m_flash/summary.md`（2026-12-17，filter
    image 5/5 pass）；`out/m_flash/results.jsonl` 64 条全部 `status:pass`（colour 12 / image 5 / keys 13 / pixel 11 /
    spatial 20 / surface 3，旧 axes 的“29/29”过期）；`out/m_fre/results.jsonl` 5 pass / 1 fail（colour）。opdomp
    checkout 干净 @ `51ee8ba`（旧 axes “ahead 33”过期），`~/.omp/plugins/node_modules/opdomp -> /home/vgpnk/Projects/opdomp`。
  - `rosebutton-agent` HEAD 现为 `153a169`（旧 axes `d632fd8` 过期）；brief 称 `bun test` 282 pass / 37 fail
    （本 lane 未复跑，未验证）。

## Evidence

```text
# rosebutton 状态
$ git -C /home/vgpnk/Projects/rosebutton rev-parse --short HEAD
fatal: Needed a single revision
$ cat .git/HEAD -> ref: refs/heads/main
$ ls -la .git/refs/heads -> main 0 bytes (2026-12-18 01:54)
$ grep main .git/packed-refs -> 71246b15... refs/heads/main
$ git status --porcelain | cut -c1-2 | sort | uniq -c
    145 A 
     54 AM
$ git ls-files | wc -l -> 199 ; git ls-tree -r --name-only 71246b15 | wc -l -> 163
$ find ... -type f -size 0 | wc -l -> 58（其中 node_modules 4；零空样本 mtime 01:54:14）
零空项目文件关键新增（较 brief）：src/main.ts, src/ui/{trace,store,payload}.ts, src/ui/panels/{fields,side}.ts,
src/core/correlator.ts, tests/replay/*, docs/recon/18..20
$ 字典文件：keys.ts 30228B/532L, tmux.ts 14506B/311L, tmux-dictionary.ts 23206B/617L,
interpret.ts 5000B/140L, commands.ts 5724B/151L, bridge/tmux.mjs 5089B/119L（worktree==index）
color-join 对比：server.mjs index=26089 main=17916 cj=11478；tmux-dictionary index=23206 cj=11152；
ingest.mjs/ir.mjs/spatial.ts 在 color-join 缺失
```

```text
# 解析器复测（Bun 1.4.4，读 /fast/scratch/ufotmux/probe/*）
3.4: 260 lines → 260 bindings, tables {copy-mode:72, copy-mode-vi:87, prefix:85, root:16}, errors=0 issues=0
3.7: 275 lines → 275 bindings, tables {copy-mode:75, copy-mode-vi:88, prefix:88, root:24}, errors=0 issues=0
3.8 父级 dict.json: 349 bindings, errors=0 issues=0, tables {copy-mode:78, copy-mode-vi:89, move:19, prefix:107, root:56}
  ["C-Space","g"]     → complete table=prefix command="switch-client -T move"
  ["C-Space","g","1"] → complete table=move   command="move-pane -P top-left"
  ["C-Space","c","x"] → complete table=prefix command="new-window -c \"#{pane_current_path}\""
私有 tmux（f /dev/null，已 kill-server）：3.8=308（78/88/19/93/30），3.7=275，3.4=260；3.7 默认无 -T move 行
```

```text
# tmux 3.4→3.7 opts diff（56→68 行，节选）
+ focus-follows-mouse off
+ initial-repeat-time 0
+ prompt-cursor-colour none
+ prompt-cursor-style default
+ prompt-command-cursor-style default
+ message-format ... ; message/command-style 加 fill；status-format[1]/[2]；update-environment 增加
3.7 input.c:2529-2592 DECRQSS $q → "\033P1$r q%d q\033\\"
3.7 input.c:1624-1696 INPUT_CSI_QUERY_PRIVATE case 12 → "\033[?%d;%d$y"；3.4 input.c 无匹配
```

```text
# bridge/surface/服务
systemctl --user is-active atomicchat-dsv41.service rosebutton-surface.service rosebutton-bridge.service
→ active / active / inactive
ps: 2352 llama-server 127.0.0.1:8080；1469 node vite 127.0.0.1:5178
curl 8080/props → n_ctx 65536, model_path ...DeepSeek-V4.1-Flash-1214...gguf
curl 5180/health → Could not connect
curl 5178/src/main.ts 等 → http=200 bytes=163（空 sourcemap sourcesContent:[""]）
git show :bridge/server.mjs | wc -lc → 679 26089；含 removeSubscriber/writeSubscriber/close+error/keepalive
bridge/tmux.mjs:74-116 → TMUX_TMPDIR||TMPDIR||/tmp；kill-server；unlink(socket)
```

```text
# PNG / harness / fixture
rosebuttonxxt @ 9b7af43 clean; png.mjs header 声明 grey/palette/16-bit/tRNS + CRC；导出 pngSize/readPng/readPngPixel/encodePng
readPngPixel(apple.png, 512,512) → {"width":1024,"height":1024,"rgba":[199,9,4,255]}
corruptcrc.png → THROW ERR_PNG_CRC；interlaced.png → ERR_PNG_INTERLACE；trunc.png → ERR_PNG_TRUNCATED
cand-a rc=0 METRIC decode_us_per_report=3.1818 golden=3d3f44…；cand-b rc=0 METRIC color_us_per_colour=102.5 golden=f2b833…
rosebutton-agent/src/pad/fixtures/*.hex = 40；out/m_flash/results.jsonl = 64 条全 pass；m_fre = 5 pass/1 fail
lsusb 无 Sony；/dev/hidraw12、/dev/input/event22..25 均不存在
```

## Implications for bettermux

- **不要把 rosebutton 当可运行整体依赖**：HEAD/main ref 坏、54 个项目文件零空、index 有 199 个未提交文件。
  若借用解析器，只复制/导入未零空的 dict 模块（`src/dict/*`、`src/app/commands.ts`、`bridge/tmux.mjs`），
  或从 `git show :<path>` 取零空文件快照；**不要**把 color-join 当当前版本（缺文件且旧于 index）。
  在 bettermux 内固化一份带出处 commit/index 的拷贝，避免被 rosebutton 后续写操作影响。
- **解析器契约已变**：期望输入是 `parseListKeys(listKeysText)` 的 `bindings` + `parseShowOption` 的
  `prefix/prefix2` + `version`（`buildDictionary({prefix,prefix2,bindings,version})`）；旧笔记里
  `buildDictionary({listKeys,listCommands})` 的调用形状已不适用。`resolveSequence(dict, chords, table?)` 支持
  表切换，返回 `complete|partial|none` + `table` + `binding`；但非切表命令后的多余 chord 仍会被忽略，
  UI 层应自行限制输入长度；`command` 仍是含 `#{...}`/`\;`/`{ ... }` 的原始串，不可直接执行。
- **版本能力探测**：以 `tmux -V` + options 查询（`prompt-cursor-*` 是否存在）+ 光标查询回复共同做 gate：
  3.4 无 prompt-cursor-*、无 DECRQSS/DECRQM 回复（请求需超时兜底，不能卡死）；3.7/3.8 有 DECRQSS `$q`
  与 DECRQM `?12` 回复。默认 key 表（260/275/308）与 `move` 表是否存在的差异应作为解析器测试矩阵。
- **桥/面现状**：bridge 已 inactive 且旧 SSE 崩溃已修，但 surface active 却因零空 `main.ts`/`trace.ts`/`store.ts`
  无法正常加载；不要把 32/33 的 live UI 行为当当前基线，也不要在 5178/5180 上做验收；tmux 探针用
  `TMUX_TMPDIR=lane scratch + -L 唯一 socket + -f /dev/null`，参考 `bridge/tmux.mjs` 的清理逻辑。
- **空间/图像验证**：无硬件时用 `rosebutton-agent/src/pad/fixtures/*.hex`（40）与 `rb-substrate/work/05...` 的
  1000 帧 hex（sha256 已核对）；`spatial.ts` 只能从 `git show :src/capture/hid/spatial.ts` 取（17,134 B）或复制到
  bettermux 后再测。图片验证可用 `opdomp_models`/dry-run（免费）与既有 `out/opdomp/*.png+.generation.json`
  作 provenance 样例；付费生成仍需用户授权。
- **自改进 harness**：cand-a/cand-b 仍可直接运行，但 B 基线已从 203→102.5 µs，不能沿用旧阈值；真实循环必须
  把 editable 文件 vendoring 到实验仓库并改 `MODULE_ROOT`；golden digest 在 harness 内可被编辑，trust 门禁需
  独立审计。收尾时记得清理 lane scratch（当前 468 KB）。
- **预算假设更新**：所有基于“262144 ctx / 22 prefill / 8 decode”的 token/延迟推演应按实际 `/props` n_ctx=65536
  重算；`m_flash` 别名为 `amr-max/...:max`，不是旧 `amr/...`。

## Open questions

1. bettermux 采用哪份 rosebutton 字典基线：index（199 文件、含新 IR/LG 与 bridge 硬化）还是 `71246b15` 已提交树
   （163 文件）？是否需要在 bootstrap 时检测并拒绝 zeroed/HEAD-broken 的源码树？
2. `resolveSequence` 对“非切表命令后多余 chord”的静默忽略、`table` 参数语义（`["C-Space"], "move"` 返回
   `none/table=prefix`）是否需要 bettermux 包装层显式拒绝？`\;`/`#{...}` 命令串何时展开/执行？
3. 版本矩阵验收是否必须覆盖 host 3.8（用户配置 prefix `C-Space`）还是仅 3.4/3.7 stock？3.7 新增
   `prompt-cursor-colour/style` 与 `prompt-command-cursor-style` 在主题/bootstrap 中如何映射？
4. bridge 是否仍为 bettermux 依赖（当前 inactive；token-file / query-token 规则见 staged `bridge/README.md`），
   还是 bettermux 直接通过 `tmux` 子进程探测？若需要 surface，如何在只读约束下处理当前零空模块？
5. DualSense 无硬件期间以哪些 fixture 作为空间解析验收基准？`spatial.ts` 从 index 取快照是否构成对
   rosebutton 的写入（应改为 bettermux 内 vendoring）；omegag 的 tmux_detect/keys 兼容点由哪个 lane 最终判定？
6. 图像生成验收用免费 dry-run/既有 sidecar 还是重新付费生成？autoresearch 正式循环的阈值/guard 审计由谁负责？
7. 本地 llama.cpp 目前 `n_ctx=65536`，旧笔记的 262144 推演需统一更正；是否要在本轮重新测 prefill/decode 速率？
