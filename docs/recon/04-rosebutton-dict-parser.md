# 04 — rosebutton tmux 字典解析器（`src/dict/tmux*.ts` + `src/data/tmux/*`）

## Verdict
- **[MEASURED] 文件完整、无 zeroed 影响**：`src/dict/tmux-dictionary.ts`（23206 B / 617 行）、`src/dict/tmux.ts`（14506 B / 311 行）、`src/data/tmux/key-names.ts`（6101 B / 142 行）、`default-bindings.txt`（41053 B）、`list-commands.txt`（7165 B）磁盘大小均与 git index blob 大小一致；本 lane 不涉及那 54 个 zeroed 文件。
- **[MEASURED] 3.4/3.7/3.8 默认绑定全部可解析且 0 error / 0 shadowed / 0 unparseable**：
  - 3.4：260 bindings，4 表（copy-mode 72、copy-mode-vi 87、prefix 85、root 16），168 distinct keys，17 repeat，90 commands，version `fnv1a-73692b87`。
  - 3.7：275 bindings，4 表（75、88、88、24），179 distinct keys，17 repeat，91 commands，version `fnv1a-5eeca23b`。
  - 3.8 默认：308 bindings，5 表（78、88、**move 19**、93、30），190 distinct keys，17 repeat，92 commands，version `fnv1a-720a1d39`。
  - 3.8 主机真实用户配置（bridge 探针）：**349 bindings**，5 表（copy-mode 78、copy-mode-vi 89、move 19、prefix 107、root 56），204 distinct keys，21 repeat，92 commands，0 error，prefix=`C-Space` / prefix2=`C-b`，version `fnv1a-f7e17d09`。
- **[MEASURED] 3.4 vs 3.7/3.8 的键语法差异真实存在**：3.4 拒绝 `[BEL]`/`[NUL]` 与 `User1000`；3.7/3.8 接受。3.4 把 `C-@` 规范化为 `C-Space`、`C-[` 规范化为 `Escape`；3.7/3.8 保持 `C-@`、`C-[`（`tmux-3.4/key-string.c:169,209,284-302,327-329`；`tmux-3.7/key-string.c:69-100,205,282-288,322`）。
- **[SOURCE] rosebutton 实现是 3.7/3.8 语法 + upstream-master 严格化**：`tmux-3.7/key-string.c` 与 3.8 `key-string.c` 除第 1 行 RCS 注释外完全一致（diff 仅 8 行输出）；`parseTmuxKey` 额外拒绝真实 tmux 3.4/3.7/3.8 会接受的 `User1x`（3.8 解析为 `User1`）与 `0x110000`（3.8 回显 4 个非法 UTF-8 字节），且支持 3.7/3.8 才有的 `[NUL]`..`[US]`/`User1000`（`tmux.ts:61-133`；测试 `tmux.test.ts:30-34`）。
- **[MEASURED] 解析器细节完全对齐 3.7/3.8 打印形式**：`User1000` 在 `formatCanonical` 截断为 `User100`（`tmux-dictionary.ts:199-200`）；`list-keys` 的 `\177` 与 `C-?` 分属 `0x7f` / `C-?`；`" "` 与 `Space` 分属 `0x20` / `Space`；带引号/转义键（`\;`、`"M-;"`、`M-{`、`C-\\`）均正确 canonical 化。
- **[MEASURED] `parseShowOption` 有明确边界**：只接受 `/^[A-Za-z@][A-Za-z0-9_-]*$/` 的选项名；3.4/3.7/3.8 `show -g` 分别 56/68/66 行，解析出 46/52/50 个键，**带下标的数组行被静默丢弃**（3.4 10 行、3.7 16 行、3.8 16 行：`status-format[0]`、`update-environment[0]`）；诊断行 `no server running on /tmp/x` 被误收为 `{no: "server running on /tmp/x"}`；空值 `''` 正确解析为空串。
- **[MEASURED] `parseListKeys` 不支持 `list-keys -N` notes-only 输出**：3.4/3.7/3.8 的 `list-keys -N` 8 行样例全部返回 `[]`（只识别 `bind-key`/`bind` 开头行）；默认 `list-keys` 不显示 notes（4 个数据集均 0 note）。`-r`/`-T`/`-N`/`--`/CRLF/3.4 与 3.7 的不同空白对齐均正常。
- **[MEASURED] `resolveSequence` 链式解析**：3.8 默认有唯一 `switch-client -T` 绑定 `prefix g -> move`；实测 `C-b g` → prefix `switch-client -T move`、`C-b g 1` → move 表 `move-pane -P top-left`、`C-b g z` → `none:move`（无 root 回退命中）、`C-b g C-b` → `partial:prefix`、`C-b g C-b c` → prefix `new-window`；3.4/3.7 默认无 `switch-client -T` 绑定。主机用户配置 `C-Space c` → `new-window -c "#{pane_current_path}"`（用户自定义命令覆盖默认）。
- **[MEASURED] 测试与性能**：Bun 1.4.4 直接跑 3 个 vitest 兼容测试文件 **93 pass / 0 fail / 309 expect / 95ms**；3.8 默认 308 行 `parseListKeys` 0.7604 ms/op、`parse+build` 1.0129 ms/op（冷跑 1.5155 ms/op），`parseTmuxKey` 0.2749 µs/op，`resolveSequence` 0.0010 ms/op，10k 合成行 17.8946 ms/op，RSS 65.2 MB。
- **[MEASURED] bridge 探针在 3.8 主机工作正常**：`getTmuxDictionary` 返回 `tmux 3.8`、`prefix C-Space`、`prefix2 C-b`、`listKeys` 44662 B / 349 行、`listCommands` 7165 B / 92 行，`usedProbe:true`、`errors:[]`，探针 socket 已清理；但 fallback 使用用户配置且 `sun_path` 超过 107 字节时 tmux 报 `File name too long`（Node bridge 测试 4/5 通过，test 4 因此失败，见 Evidence §6）。
- **[INFERENCE] 对 bettermux 的直接结论**：`parseListKeys`/`buildDictionary`/`resolveSequence` 可直接复用解析 3.4/3.7/3.8 默认输出；版本感知主要要加在 **key 语法/规范化开关**、**默认绑定与 options fixture**、以及 `parseShowOption` 的数组/诊断/scope 处理上。

## Evidence

### 1. 文件、LSP 与测试基线
```text
$ wc -c ...  # 且 git -C /home/vgpnk/Projects/rosebutton show :<path> | wc -c 完全一致
23206 tmux-dictionary.ts | 14506 tmux.ts | 6101 key-names.ts | 41053 default-bindings.txt | 7165 list-commands.txt | 119 lines bridge/tmux.mjs
$ lsp --action status --file /home/vgpnk/Projects/rosebutton/src/dict/tmux-dictionary.ts
No language servers configured for this project   # 无 LSP server，调用方检索仅用文本 grep 回退
$ TMPDIR=/fast/scratch/ufotmux/recon-tmp/04-rosebutton-dict-parser TMUX_TMPDIR=.../tmux \
  /home/vgpnk/.local/bin/bun test /home/vgpnk/Projects/rosebutton/src/dict/tmux.test.ts \
  /home/vgpnk/Projects/rosebutton/src/dict/tmux-dictionary.test.ts /home/vgpnk/Projects/rosebutton/tests/tmux-compat.test.ts
93 pass, 0 fail, 309 expect() calls, Ran 93 tests across 3 files. [95.00ms]
```
- 3.8 探测文件与仓库内 fixture 零差异：`diff -u src/data/tmux/default-bindings.txt keys-3.8.txt`、`diff -u src/dict/fixtures/tmux-list-keys.txt keys-3.8.txt`、`diff -u src/data/tmux/list-commands.txt cmds-3.8.txt` 均空。
- `key-names.ts:15-142`：`TMUX_KEY_NAMES` 64 项直接定义、`TMUX_KEY_STRING_TABLE` 79 行、`TMUX_MOUSE_BASES` 65、`TMUX_MOUSE_POSITIONS` 20、`TMUX_MOUSE_NAMES` 1300（测试 `tmux.test.ts:7-12` 断言并通过）。

### 2. API 合约与调用方
- `src/dict/tmux-dictionary.ts`（617 行）导出：
  - `parseListKeys(text): TmuxBinding[]`（`:266-355`）：解析 `bind-key`/`bind`、`-T`/`-n`/`-r`/`-N`/`--`、引号/八进制/`\u`/`\U`、错误保留在 binding（`error`/`flags`），字段含 `table,key,canonicalKey,parsedKey,command,repeat,note,line,error,shadowedBy,flags`。
  - `parseShowOption(text): Record<string,string>`（`:357-374`）：单行 `name value`，单 token 值会 decode，多 token 保留原始 remainder。
  - `buildDictionary(input): TmuxDictionary`（`:410-472`）：null-prototype `tables`/`byCommand`，last bind wins，`shadowedBy`/`issues`，`version` 为 FNV-1a（仅覆盖 prefix/prefix2/bindings 的 table+canonicalKey+command+repeat+note，不含 `commands`/tmux 版本）。
  - `switchedTable(command)`（`:506-529`）：识别 `switch-client -T <table>` / `-T<table>`，支持引号 token。
  - `resolveSequence(dictionary, chords, table?)`（`:531-617`）：prefix/prefix2 优先、非 root 表 miss 回退 root exact/Any、prefix 重复消费、`switch-client -T` 续链、`partial` 表示已消费前缀、非法 chord 使整串 `none`。
- `src/dict/tmux.ts`（311 行）导出：`parseTmuxKey`（`:61-133`）、`formatTmuxKey`（`:135-151`）、`TMUX_UNREPRESENTABLE_DOM_KEYS`（`:170-176`）、`tmuxKeyFromDom`（`:179-233`）、`tmuxBytes(input, mode)`（`:268-311`，`legacy`/`csi-u`）。类型 `TmuxSentinel`/`TmuxBase`/`TmuxKey` 在 `:6-21`。
- `src/data/tmux/default-bindings.ts:1-9`：`TMUX_DEFAULT_BINDINGS_TEXT`（3.8 的 308 条）与 `TMUX_LIST_COMMANDS_TEXT`（92 条）。
- 调用方（无 LSP，grep 回退）：
  - `src/app/commands.ts:37-46` `fixtureDictionary()` 固定用 3.8 数据、prefix `C-b`/prefix2 null；`:109-124` `adopt` 用 `parseShowOption(prefix/prefix2)` + `buildDictionary(parseListKeys(listKeys))`，**仅当 `next.bindings.length === 0` 时拒绝替换**。
  - `src/dict/interpret.ts:122-130`：`resolveSequence(dictionary, sequence)`，`partial` 保持 pending（`sequenceTimeoutMs` 默认 500ms），`switchedTable(command) !== null` 时等待下一 chord。
  - `rosebutton-agent/src/keys/index.ts:68-70,133,153-154` 动态加载 rosebutton 的 `tmux.ts`/`tmux-dictionary.ts`/`bridge/tmux.mjs`，但实际列表解析走自己的 `parseListKeysCompat`（`rosebutton-agent/src/keys/compat.ts:220,308`），存在两套实现漂移风险。
  - `bridge/server.mjs` 通过 `--tmux-socket` 调 `getTmuxDictionary({ socketName })`（`git -C ... show :bridge/server.mjs`，调用点约 159 行）。

### 3. 默认绑定/表计数矩阵（Bun 实测，`analysis-output.json`）
| 版本/数据源 | bindings | 表计数 | distinct keys | repeat | commands | version |
|---|---:|---|---:|---:|---:|---|
| 3.4 `probe/keys-3.4.txt` | 260 | copy-mode 72, copy-mode-vi 87, prefix 85, root 16 | 168 | 17 | 90 | `fnv1a-73692b87` |
| 3.7 `probe/keys-3.7.txt` | 275 | copy-mode 75, copy-mode-vi 88, prefix 88, root 24 | 179 | 17 | 91 | `fnv1a-5eeca23b` |
| 3.8 默认（`-f /dev/null`） | 308 | copy-mode 78, copy-mode-vi 88, move 19, prefix 93, root 30 | 190 | 17 | 92 | `fnv1a-720a1d39` |
| 3.8 主机用户配置（bridge） | 349 | copy-mode 78, copy-mode-vi 89, move 19, prefix 107, root 56 | 204 | 21 | 92 | `fnv1a-f7e17d09` |

- 全部数据 0 error、0 shadowed、0 unparseable、0 note；`formatTmuxKey(parsedKey) === canonicalKey` 无不匹配（default keys）；`parseCombo(key,{mode:"strict"})` 0 失败（3.4/3.7/3.8 defaults）；legacy 失败数 21/32/41（mouse、`NPage`/`PPage`/`DC`，3.7+ 增 `C-[`/`C-M-b`/`C-M-f`，3.8 增 `BTab`/`C-M-Up`/`C-M-Down` 等）。
- 3.4→3.7：added 15 / removed 0 / changed 23（如 copy-mode 新增 `C-[`、`C-l`、`M-l`；prefix 新增 `*`、`M-6`、`M-7`；root 新增鼠标 scrollbar/control）。
- 3.7→3.8：added 34 / removed 1（`root|C-MouseDown1Pane`）/ changed 48（新增 `move` 表 19 条、`prefix g -> switch-client -T move`、prefix `Tab`/`BTab`/`@`/`T`、copy-mode `L`/`C-M-Up`/`C-M-Down`；floating pane `if-shell` 命令改动）。
- 3.4/3.7/3.8 命令数 90/91/92；3.8 的 `list-keys` 与 `default-bindings.txt` 逐字节相同。

### 4. tmux 二进制实测：3.4/3.7/3.8 键语法与规范化差异
用隔离 `-L` socket + `-f /dev/null`，通过 config `source-file` 绑定 `display-message id_*` 后 `list-keys -T root` 取回显（`binds.conf` 在 lane scratch；服务器已 kill）：
```text
3.4  errors: unknown key: [BEL], [NUL], User1000, User1001, 0xD800, None, C-a-b, NotAKey
3.7/3.8 errors: 仅 User1001, 0xD800, None, C-a-b, NotAKey
id_0x7f          => \177       (3.4 / 3.7 / 3.8 相同)
id_oct_177       => C-?        (3.4 / 3.7 / 3.8；3.7/3.8 另有 id_c_q => C-? 同行并存)
id_0x20          => " " (quoted)   (3.4 / 3.7 / 3.8 相同)
id_Space / " "   => Space (配置里两者都映射到 Space)
id_user1x        => User1      (3.4 / 3.7 / 3.8 均接受 sscanf 尾部垃圾)
id_user1000      => User100    (3.7 / 3.8；3.4 拒绝)
id_0x110000      => 4 个非法 UTF-8 字节 (3.4 / 3.7 / 3.8 均接受；rosebutton parseTmuxKey 拒绝)
id_C_Space       => C-Space    ; 3.4 的 id_C_at 被 C-Space 覆盖；3.7/3.8 id_C_at => C-@
id_C_lbracket    => Escape     (3.4，源 C-\[ )；3.7/3.8 => C-[
id_caret_caret   => C-^        (3.4 / 3.7 / 3.8)
```
源码依据：`/fast/scratch/ufotmux/tmux/tmux-3.4/key-string.c:169`（`user < KEYC_NUSER`）、`:209`（`other` 字符表）、`:284-302`（标准 control 转换）、`:327-329`（`C-@` 显示为 `C-Space`）、`:430-442`（打印标准/控制键）、`:451-464`（3.4 有 `KEYC_EXTENDED` 的 `E` flag）；`tmux-3.7/key-string.c:69-100`（C0 名表）、`:205`（`user <= KEYC_NUSER`）、`:282-288`（`^X` 短路）、`:322`（不做标准 control 转换）、`:421-425`（`KEYC_IS_USER`）、`:452-459`（127 打印 `C-?`，>=128 打印八进制）、`:468-482`（移除 `E` flag，新增 ReportTheme 处理在 diff 中）；`/fast/scratch/rosebutton/src-tmux/key-string-3.8.c` 与 3.7 diff 仅 RCS 头 1 行。

rosebutton `parseTmuxKey` 实测（`parser-table.ts`）：`C-@`→`C-@`（legacy bytes `[0]`，csi-u `ESC[64;5u`）；`C-[`→`C-[`（legacy `[27]`，csi-u `ESC[91;5u`）；`User1000`→`User1000`（字典 canonicalKey 截断 `User100`）；`User1x`→null；`0x110000`→null；`^A`/`^C-a`→`C-a`；`" "`/`0x20`/`Space`→`Space`（字典 list 模式下 `" "` 为 `0x20`、`Space` 为 `Space`）；`C-?`→`C-?`；`0x7f` list 模式 canonicalKey `0x7f` 但 `formatTmuxKey` 为 `C-?`。`parseListKeys` 对 `\177`/`0x7f`/`C-?` 实测 canonicalKey 依次 `0x7f`/`0x7f`/`C-?`，user chord `\177`、`0x7f`、`C-?` 分别解析到 `C-?`/`0x7f`/`C-?` 绑定（与 `tests/tmux-compat.test.ts` 一致）。

### 5. `parseShowOption` / `parseListKeys` / `buildDictionary` / `resolveSequence` 边界
- `parseShowOption`：`opts-3.4/3.7/3.8.txt` 解析结果 46/52/50 个 option（原文件 56/68/66 行）；被丢行均为 `status-format[n]`、`update-environment[n]`。`prompt-cursor-*`：3.4 无；3.7 有 `prompt-cursor-colour none`、`prompt-cursor-style`、`prompt-command-cursor-style`；3.8 增 `prompt-command-cursor-colour ''` 且 `prompt-cursor-colour ''`。3.8 `show -g` 不含 `display-panes-*`/`extended-keys`，它们在 `show -gw` 输出中（`opts-3.8-window.txt:20-24`、`opts-3.8-server.txt:18-19`）；3.7 `show -g` 有 `display-panes-active-colour`/`colours`/`time`。`parseShowOption("no server running on /tmp/x\nprefix C-Space\nprefix2 C-b\n")` 返回 `{no:"server running on /tmp/x", prefix:"C-Space", prefix2:"C-b"}`；多 token 余部原样保留，空串 `''` 返回 `""`。
- `parseListKeys` 错误码实测：`missing-table`/`missing-key`/`missing-command`/`invalid-token`（`\7`、`\400`、`\uD800`、孤立代理）、`unparseable-key`（`NotAKey`、原始控制字符 `\a`、`None`、`Unknown`）、`unsupported-option:-x`；`bind-key -- -T ...` 把 `-T` 当 key 并报 `unparseable-key`。`-Tcustom`、`-nr`、`-N note`、引号/转义均正常。
- `buildDictionary`：`byCommand` **包含 invalid/error binding**（edge 样本中 `"bind-key"`、`"bind-key -T"`、`""` 等均进入 `byCommand`）；`tables` 用 null prototype，`__proto__`/`constructor` 安全；`shadowed` 记录 `shadowedBy`；`prefix2:"None"` → null；非法 prefix 报 `unparseable-prefix`；`commands` 字符串按行首 token 切分（3.4/3.7/3.8 = 90/91/92）。
- `resolveSequence`：空 chords → `{status:"none",table:"root"}`；未知 table 仍会 root fallback（edge 实测 `resolveSequence(edgeDictionary,["x"],"no-such-table")` 命中 `root|root-alias`）；带 `table:"move"` 的 prefix chord 返回 `{status:"none",table:"prefix"}`（`tmux-dictionary.test.ts:181`、`tests/tmux-compat.test.ts:122-124` 已 pin）；3.8 默认扩展链实测见 Verdict；host 用户配置见 §3/§6。
- `parseListKeys` 不支持 notes-only：`keygrammar-{3.4,3.7,3.8}.txt` 的 `list-keys -N` 段各 8 行解析结果 `0` bindings。

### 6. `bridge/tmux.mjs` 实测（3.8 主机）
- `runTmux`：`execFile('tmux', args, { timeout, maxBuffer: 8*1024*1024, windowsHide: true, env? })`，默认 `timeoutMs=2500`（`:26-32`）；`withSocket` 用 `-L`。
- `getTmuxDictionary`：`tmux -V` → 先在 `socketName` 上 `show -g prefix`；失败则生成 `rosebutton-${pid}-${12hex}`，`new-session -d -s rosebutton-probe`（**不传 `-f`，读用户配置**），再并行 `show -g prefix`/`prefix2`/`list-keys`/`list-commands`，`finally` 里 `kill-server` 并 `unlink` socket（`:74-104`；3.8 `kill-server` 会留 socket 文件）。`probeTmpDir = TMUX_TMPDIR || TMPDIR || '/tmp'`（`:77`）。
- 实测（Bun 调 `getTmuxDictionary({socketName: unique})`，lane scratch，服务器已清理）：
  `usedProbe:true, probeSocket:"rosebutton-252003-ebcb1451adbc", errors:[]`, `version:"tmux 3.8\n"`, `prefix:"prefix C-Space\n"`, `prefix2:"prefix2 C-b\n"`, `keysBytes:44662`, `keysLines:349`, `cmdsBytes:7165`, `cmdsLines:92`；`parseListKeys` 349 条 0 error。
- Node `--test bridge/test/tmux.test.mjs`：4/5 通过；唯一失败（test 4）原因为 lane `TMPDIR` 过深导致 socket 路径 111 字节，tmux 报 `error connecting to ... (File name too long)`（直接 `tmux -L rosebutton-252003-ebcb1451adbc -f /dev/null new-session -d` 同路径实测 exit 1）；不是 `getTmuxDictionary` 逻辑失败。bridge fallback 的 socket 名约 30 字符，`sun_path` 上限约 107 字节。

### 7. 性能与 limits（Bun 1.4.4，lane scratch，warmed）
```text
parseListKeys(3.8 default 308):        0.7604 ms/op (n=500)
parse+build(3.8 default 308):          1.0129 ms/op (n=500；冷跑 1.5155 ms/op)
parseListKeys(host user config 349):   0.8514 ms/op (n=500)
parseTmuxKey(distinct 190 keys):       0.2749 µs/op (380000 ops)
resolveSequence(C-b c):                0.0010 ms/op (n=1000)
parseListKeys(10k synthetic lines):   17.8946 ms/op (n=5)
RSS: 65.2 MB
```
- parser 无输入长度/行数上限，线性扫描整串；风险在 bridge 的 `maxBuffer` 8 MB。`parseListKeys` 时间复杂度 O(字符数)；`buildDictionary` 对 bindings O(n) 但 `JSON.stringify` 整个 versionSource 生成 hash。

## Implications for bettermux
- **版本感知入口**：保留 `parseListKeys`/`buildDictionary`/`resolveSequence` 现有签名（默认 3.8 行为，与现有测试一致），增加可选 `version`（从 `tmux -V` 解析 `3.4`/`3.7`/`3.8`，或 `mode: "compat"|"strict"`）：
  1. 3.4 语法开关：拒绝 `[NUL]`..`[US]` 与 `User1000`；`C-@` 规范化为 `C-Space`、`C-[` 规范化为 `Escape`；若做 3.4/3.7 config 兼容，不要只靠当前 `parseTmuxKey`。
  2. 真实 3.4/3.7/3.8 都接受 `User1x`→`User1` 与 `0x110000`；当前严格化会拒绝。若要复刻 live tmux，需 `strict` 选项；若要校验“合法可移植键”，保留严格模式并标注为 upstream-master 语义。
  3. 保留 `User1000`→`User100` 的 list 显示兼容；注意 3.7/3.8 list-keys 可能输出两行都显示 `C-?`（`C-?` 与 `\177` key_code 不同、打印不可逆），当前 `tables` 会按 `C-?` 互相覆盖；默认绑定无此组合，但用户 config 可能出现（建议按 raw token / key_code 区分或检测冲突并报 issue）。
- **版本化默认数据**：`src/data/tmux/default-bindings.txt`/`list-commands.txt` 固定 3.8（308/92）；bettermux 在 3.4/3.7 上启动时不要用它伪装成用户 tmux 默认表——应 `tmux -L <sock> -f /dev/null list-keys` 实时探测（3.4/3.7/3.8 输出 `parseListKeys` 均可 0 error 解析），或按版本打包 fixtures。3.8 才有的 `move` 表/`switch-client -T` 链、prefix `Tab`/`BTab`/`@`/`T` 与 3.4/3.7 无 `move` 表，需要在能力矩阵里显式区分。
- **`parseShowOption` 升级**：支持 `name[index]`（`status-format[0]`、`update-environment[0]`）、`@user` 选项、以及 scope 标识；不要把 `no server running...` 误收为选项（或要求来自 exit-0 的 `show-options` 输出）。bettermux 读取完整选项矩阵时应分别调用 `show -g` / `show -gw` / `show -gs`（3.8 的 `display-panes-*` 与 `extended-keys` 已不在 `show -g`）；cursor 相关：3.4 无 `prompt-cursor-*`，3.7 有 3 项，3.8 增 `prompt-command-cursor-colour` 且默认值有变化。
- **notes 支持**：当前 `list-keys` 不返回 notes（4 个数据集 0 note），`parseListKeys` 也不解析 `list-keys -N`（`C-b Space ...` 格式，3.4 同样有 `-N`）。bettermux 若要保留键注释，需新增 notes-only 解析（按版本处理 `-N` 模板）或调用 `list-keys -F`（3.7+ 支持，3.4 不支持）。
- **健壮性**：`createCommandDeriver` 只在 `next.bindings.length === 0` 时拒绝替换；若 bridge 返回仅含 unparseable 行的非空响应，会覆盖正常字典。bettermux 应同时校验 `dictionary.tables` 非空/`issues` 中无 unparseable，并把 `tmux -V` 版本纳入 dictionary identity/provenance（当前 `dictionary.version` 不含版本与 commands）。`byCommand` 目前包含 invalid binding，按命令反查时需按 `error === null` 过滤。
- **bridge 层**：`execFile('tmux')` 依赖 PATH，可用参数指定 tmux 二进制以测试 3.4/3.7/3.8；fallback 读取用户配置（`~/.tmux.conf`/XDG），在 3.4 上加载含 3.7/3.8 选项的用户配置可能产生错误/降级；增加 `-f`/configFile 选项可避免。探针 socket 名约 30 字符，需保证 `TMUX_TMPDIR` 浅于 107 字节 `sun_path` 上限，并在 `kill-server` 后 `unlink`（3.8 会留 socket）。
- **依赖面**：`rosebutton-agent/src/keys/compat.ts` 复制了一份 `parseListKeysCompat`（`:220,308`）并动态加载 rosebutton `tmux.ts`；bettermux 若同时服务 bridge 与 agent keys，应统一到 rosebutton 字典解析器或至少做对拍，避免两份 canonicalization 漂移。

## Open questions
- 3.4 下 `list-keys -N` 的具体模板与 3.7/3.8 是否逐字符一致（只测了 3.8/3.4 前 8 行样例，未比对全部 notes 换行/引号细节）。
- `resolveSequence(dictionary, chords, table)` 对未知 table、以及非 prefix 表遇 prefix chord 的语义是否与 tmux `server-client.c` 实机一致（当前是测试 pin 的行为，未做真实按键注入验证）。
- 3.7/3.8 `list-keys` 同名 `C-?` 两行（key_code 不同）在 rosebutton 字典中会被后写覆盖；是否需要按 `KEYC` 位模型保留双身份，取决于 bettermux 是否解析用户自定义 `C-?`/`0x7f` 组合。
- 3.8 主机 `mouse on`（`opts-3.8.txt`）与 3.4/3.7 `mouse off` 是 3.8 编译期 `TMUX_MOUSE` 还是默认值变化，未深入查构建参数（`options-table.c:942-945` 显示 `.default_num = TMUX_MOUSE`）。
