# 05 — rosebutton bridge/tmux.mjs probe behavior

## Verdict

- [MEASURED] `bridge/tmux.mjs` 工作树文件完整（与 git index `cmp` 一致，`A  bridge/tmux.mjs`）；Node v24.23.0 与 Bun 1.4.4 均可直接加载。正常路径（`TMUX_TMPDIR` 存在且短）下，`getTmuxDictionary()` 在 tmux 3.4 / 3.7 / 3.8 都能工作：选中 server 存在时 `usedProbe:false` 且不干扰该 server；无 server 时启动隔离 `-L` probe server（`usedProbe:true`），返回 `errors:[]`，结束后 probe socket 文件已删除、probe server 已死（三版本实测一致）。
- [MEASURED] 必须用 `new-session -d` 而非 `start-server`：三版本（3.4/3.7/3.8）`start-server` 都返回 0 但无 session 的 server 立即退出，留下 stale socket；随后 `show -g prefix` / `kill-server` 均报 `no server running on <path>`。`new-session -d -s rosebutton-probe` 则保持 server 存活并正常返回全部 section。
- [MEASURED] `kill-server` 在 **3.4/3.7/3.8 全部**都会留下 socket 文件（1s 后仍在，连接报 `no server running on <path>`），并非注释所说的仅 3.8；因此 `bridge/tmux.mjs:101-104` 的显式 `unlink` 对所有版本都必要，且实测有效。
- [MEASURED] `TMUX_TMPDIR` 路径陷阱：tmux 只读取 `$TMUX_TMPDIR`（否则 `/tmp`），**完全忽略 `TMPDIR`**；三版本在 `TMUX_TMPDIR` 不存在时都会静默回退到 `/tmp/tmux-<uid>/`。此时 `bridge/tmux.mjs` 的 `unlink` 仍按配置的（不存在的）路径删除，导致 `/tmp/tmux-<uid>/rosebutton-*` stale socket 泄漏，而函数返回 `usedProbe:true, errors:[]`（三版本均在 mount namespace 内实测）。
- [MEASURED] `TMUX_TMPDIR` 未设置而 `TMPDIR` 已设置时：首次 probe（`tmux -L <name> show -g prefix`，未注入 env）仍访问 `/tmp`，会创建 `/tmp/tmux-<uid>` 目录；若 `/tmp` 有默认 server（socketName=null），bridge 会读取该 `/tmp` server（`usedProbe:false`），完全忽略 `TMPDIR`。隔离 probe 则通过 env 注入 `TMUX_TMPDIR=$TMPDIR` 放在 `TMPDIR` 下并正常清理。
- [MEASURED] Unix socket 路径上限（`sun_path` 108 含 NUL，即路径 ≤107 字节）：超限时 tmux 报 `error connecting to <path> (File name too long)`、exit 1。bridge 的 probe socket 名固定 30 字节（6 位 pid：`rosebutton-<pid>-<12hex>`），因此 `${TMUX_TMPDIR}/tmux-<uid>/` 必须 ≤77 字节；79 字节目录实测 5 个错误且 `usedProbe:false`，73 字节目录正常（总长 103）。
- [MEASURED] 错误形态：`tmux` 缺失时 Node 返回 `message:"spawn tmux ENOENT", code:"ENOENT"`，Bun 返回 `message:"Executable not found in $PATH: \"tmux\"", code:"ENOENT"`；普通失败 `code:1, signal:null, timedOut:false`，`message` 为 `Command failed: tmux ...\n<stderr>`；超时 `code:null, signal:"SIGTERM", timedOut:true`。若 fallback probe 成功，最初 probe 的超时/错误会被**静默丢弃**（选中 server 超时实测 `errors:[]`）。
- [MEASURED] 跨版本解析：用 rosebutton `parseListKeys`/`parseShowOption`/`buildDictionary`（Bun 直接 import TS；Node 24 因 `./tmux` 无扩展名报 `ERR_MODULE_NOT_FOUND`）解析 bridge 取回的 section，三版本均 `0 bindingErrors / 0 canonicalNull / 0 parsedKeyNull / 0 issues`。默认配置：3.4 `260` bindings / `90` commands / 4 tables；3.7 `275` / `91` / 4；3.8 `308` / `92` / 5（新增 `move` 19 条）。用户配置（`~/.config/tmux/tmux.conf` + `~/.tmux.conf`）下分别 `301` / `316` / `349` bindings（每版 +41）。
- [MEASURED/SOURCE] systemd unit 用 fnm Node 运行，`Environment=PATH=/usr/bin:/bin`（即 host tmux 3.8），未设置 `TMUX_TMPDIR`/`TMPDIR`，因此 `probeTmpDir` 落到 `/tmp`，与 tmux 默认一致；但任何外部注入 `TMPDIR` 或不存在 `TMUX_TMPDIR` 的环境都会触发上述不一致。

## Evidence

### 1. 源码事实（SOURCE）

- `/home/vgpnk/Projects/rosebutton/bridge/tmux.mjs`（119 行，与 index 一致）：
  - `6-11` `SECTION_ARGS`：`show -g prefix`、`show -g prefix2`、`list-keys`、`list-commands`。
  - `13-23` `errorDetails`：`{section, message, code, signal, timedOut: Boolean(error.killed || error.signal === 'SIGTERM'), stdout, stderr}`。
  - `26-34` `runTmux`：`execFile('tmux', args, {timeout: timeoutMs, maxBuffer: 8*1024*1024, ...})`，无 shell；有 `env` 时 `{...process.env, ...env}`。
  - `36-38` `withSocket`：`socketName ? ['-L', socketName, ...args] : args`（空串等同 null）。
  - `40-50` `collectSections`：`Promise.all` 并行取各 section，错误附加 `section` 字段。
  - `56-63` 先 `tmux -V`；`error.code === 'ENOENT'` 时直接返回空 sections。
  - `65-72` 初始 probe `show -g prefix`；成功则并行取 `prefix2/listKeys/listCommands`（`usedProbe:false`）。
  - `74-79` `probeSocket = rosebutton-${process.pid}-${randomBytes(6).toString('hex')}`；`probeTmpDir = process.env.TMUX_TMPDIR || process.env.TMPDIR || '/tmp'`；`probeOptions = {...options, env:{TMUX_TMPDIR: probeTmpDir}}`；`probeSocketDir = join(probeTmpDir, 'tmux-'+uid)`。
  - `85-97` `tmux -L <probeSocket> new-session -d -s rosebutton-probe`；失败时回采原 `socketName` 并追加 `probe.error`(section `prefix`)、collected errors、`probeStart`；成功则对 probeSocket 采全 4 个 section，返回 `usedProbe:true`。
  - `98-118` `finally`：`kill-server`（仅 `probeStarted` 时把错误记作 `probeCleanup`）+ `unlink(join(probeSocketDir, probeSocket))`（非 `ENOENT` 记作 `probeCleanup`）。
- `/home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join/bridge/server.mjs`（工作树 `server.mjs` 已清零，`AM`）：
  - `22` 默认 `tmuxSocket: null`；`31` `--tmux-socket` 赋值。
  - `158-162` `GET /tmux/dictionary` → `getTmuxDictionary({ socketName: options.tmuxSocket ?? null })`，直接 `json(res, 200, result)`。
- `/home/vgpnk/Projects/rosebutton/bridge/rosebutton-bridge.service`：
  - `15` `ExecStart=.../node .../bridge/server.mjs --evdev auto --no-public-origins --token-file ...`；`20` `Environment=PATH=/usr/bin:/bin`。
- tmux 源码：
  - 3.4 `tmux.h:85`、3.7 `tmux.h:87`、3.8 `tmux.h:95`：`#define TMUX_SOCK "$TMUX_TMPDIR:" _PATH_TMP`（无 `$TMPDIR`）。
  - `expand_paths`：3.4 `tmux.c:199` 传 `ignore_errors=1`；3.7 `tmux.c:199` 与 3.8 `tmux.c:217` 传 `no_realpath=0`（要求 `realpath` 成功，失败跳过该候选）；三者对不存在的 `TMUX_TMPDIR` 都跳过并落到 `/tmp`。
  - `make_label`：3.4/3.7 `tmux.c:211`、3.8 `tmux.c:229` 执行 `mkdir(base)`；拼接 `xasprintf("%s/%s", base, label)`：3.4/3.7 `tmux.c:229`、3.8 `tmux.c:247`（`-L` label 未过滤 `/`，可含 `../`）。
  - `expand_path`：3.7 `tmux.c:108-115` 展开 `~/`（bridge 的 `join()` 不展开 → 同类泄漏风险，[INFERENCE] 未单独实测）。
  - socket 目录权限：3.4 `tmux.c:225` 用 `S_IRWXO`，3.7 `tmux.c:225` 用 `TMUX_SOCK_PERM (7)`（对 others 位检查等价）。
- 解析器：`/home/vgpnk/Projects/rosebutton/src/dict/tmux-dictionary.ts` `:266 parseListKeys`、`:357 parseShowOption`、`:410 buildDictionary`（工作树 23KB 版本完整；`src/core/schema.ts` 清零不影响 Bun 运行，因为相关 import 为 `import type`）。

### 2. getTmuxDictionary 矩阵（MEASURED）

驱动命令（lane scratch；使用短目录 `$LANE/t/<ver>`，socket 目录长 73 字节）：

```bash
LANE=/fast/scratch/ufotmux/recon-tmp/05-rosebutton-bridge-tmux
env -u TMUX -u TMUX_TMPDIR PATH="$LANE/bin<ver>:$PATH" \
  TMUX_TMPDIR="$LANE/t/<ver>" TMPDIR="$LANE/t/<ver>" \
  HOME="$HOME" XDG_CONFIG_HOME="$HOME/.config" SOCKET_MODE=absent \
  /home/vgpnk/.local/bin/bun "$LANE/driver.mjs" "$LANE/out/dict-<ver>-user-absent.json"
```

`bin34/bin37/bin38` 分别为指向 `inst-3.4/bin/tmux`、`inst-3.7/bin/tmux`、`/usr/bin/tmux` 的 symlink。

| tmux | `sections.version` | absent（fallback） | selected `-L sel<ver>` | null（无 server） | null（默认 server） | listKeys 默认/用户配置 | listCommands | tables（默认配置） |
|---|---|---|---|---|---|---|---|---|
| 3.4 | `tmux 3.4\n` | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | 260 / 301 | 90 | 4：copy-mode 72, copy-mode-vi 87, prefix 85, root 16 |
| 3.7 | `tmux 3.7\n` | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | 275 / 316 | 91 | 4：copy-mode 75, copy-mode-vi 88, prefix 88, root 24 |
| 3.8 | `tmux 3.8\n` | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | `usedProbe:true`, err 0 | `usedProbe:false`, err 0 | 308 / 349 | 92 | 5：copy-mode 78, copy-mode-vi 88, move 19, prefix 93, root 30 |

- 空 `HOME`/`XDG_CONFIG_HOME`：三版本均 `prefix C-b`、`prefix2 None`（解析后 `prefix2Name:null`）；真实配置：`prefix C-Space`、`prefix2 C-b`。
- 每次 absent fallback 后：`after: []`、`probeSocketExists: false`、`probeServerAlive: false`（`has-session` 报错），三版本一致。
- selected / default 模式：调用后 server 仍存活（`show -g prefix` 正常），未被 bridge 杀掉。
- Node v24.23.0 对 3.7 absent 实测：`usedProbe:true, errors:[], listKeysLines:316, listCommandsLines:91, after:[], probeSocketExists:false, probeServerAlive:false, elapsedMs:30`。

### 3. `start-server` vs `new-session -d` 与 socket 残留（MEASURED）

在三版本上分别执行（`TMUX_TMPDIR=$LANE/t/<ver>`、唯一 `-L` 名称）：

- `tmux -L <absent> show -g prefix`：exit 1，stderr `error connecting to <path> (No such file or directory)`。
- `tmux -L <sock> start-server`：exit 0，socket 文件出现；0.3s 后 `show -g prefix` exit 1，stderr `no server running on <path>`；`kill-server` exit 1 同错误；socket 文件仍在。
- `tmux -L <sock> new-session -d -s rosebutton-probe`：exit 0，socket 文件出现，`show -g prefix` 返回 `prefix C-Space`；`kill-server` exit 0；之后 0/0.2/1.0s 检查 socket 文件仍在；再次连接 exit 1 `no server running on <path>`（stale）。
- `tmux -L <absent> kill-server`：exit 1 `error connecting to <path> (No such file or directory)`。
- 破损配置 `HOME=$LANE/badhome2`（`source-file /nonexistent/file.conf` + `set -g prefix C-z`）：三版本 `new-session -d` 均 exit 0、stderr 空、`prefix C-z` 生效；`getTmuxDictionary` 返回 `errors:[]`。
- `default-shell /nonexistent/shell`：三版本 `new-session -d` exit 0，server 存活，`prefix C-b`。

### 4. 错误形态（MEASURED）

- **ENOENT**（`PATH=$LANE/emptybin`，无 tmux）：
  - Node：`{"section":"version","code":"ENOENT","signal":null,"timedOut":false,"message":"spawn tmux ENOENT","stdout":"","stderr":""}`；`usedProbe:false, probeSocket:null`，全部 section 空串。
  - Bun：`{"section":"version","code":"ENOENT","signal":null,"timedOut":false,"message":"Executable not found in $PATH: \"tmux\"","stdout":"","stderr":""}`。
- **`runTmux` exit 1**（3.7，`-L a-absent show -g prefix`）：
  `{"section":"command","message":"Command failed: tmux -L a-absent show -g prefix\nerror connecting to .../tmux-1000/a-absent (No such file or directory)\n","code":1,"signal":null,"timedOut":false,"stdout":"","stderr":"error connecting to ... (No such file or directory)\n"}`。
- **超时**（wrapper sleep，300ms）：`{"section":"command","message":"Command failed: tmux -L a-sleep show -g prefix","code":null,"signal":"SIGTERM","timedOut":true,"stdout":"","stderr":""}`。
- **collect 阶段超时**（3.7，`list-keys` sleep，500ms）：`usedProbe:true`，`errors:[{section:"listKeys", code:null, signal:"SIGTERM", timedOut:true, message:"Command failed: tmux -L rosebutton-... list-keys"}]`，其余 3 个 section 有值，`after:[]`、`probeSocketExists:false`、`probeServerAlive:false`，`elapsedMs:670`。
- **初始 probe 超时但 fallback 成功**（3.7，已存在的 selected server `sel37`，wrapper 让 `sel37 show` sleep，500ms）：`usedProbe:true`，`probeSocket:"rosebutton-..."`，`errors:[]`，`elapsedMs:745`；`sel37` server 仍存活。初始 probe 的超时被丢弃。
- **`TMUX_TMPDIR` 是普通文件**（`$LANE/notadir`）：`getTmuxDictionary` 返回 `usedProbe:false, probeSocket:null`，6 个 error：`prefix/prefix2/listKeys/listCommands/probeStart` 均 `code:1`、stderr `couldn't create directory .../notadir/tmux-1000 (Not a directory)\n`；`probeCleanup` 为 `code:"ENOTDIR", message:"ENOTDIR: not a directory, unlink '.../notadir/tmux-1000/rosebutton-...'"`。
- **路径超长（ENAMETOOLONG）**：socket 目录 79 字节 + probe 30 字节 = 109；`show`/`list-keys` 等 stderr `error connecting to <path> (File name too long)\n`，`probeStart` 同样报错；`getTmuxDictionary` 返回 5 个 error（`prefix, prefix2, listKeys, listCommands, probeStart`），`usedProbe:false`（`kill-server` 的 ENAMETOOLONG 因 `probeStarted:false` 未记录；`unlink` ENOENT 忽略）。

### 5. `TMUX_TMPDIR` / socket 路径行为（MEASURED，除注明外）

在 `sudo -n unshare -m` + tmpfs 覆盖 `/tmp` + `setpriv --reuid=1000 --regid=1000` 的隔离命名空间内实测（不触碰 host `/tmp`）：

- **`TMUX_TMPDIR` 不存在**（三版本均测）：bridge 返回 `usedProbe:true, errors:[]`；实际 tmux 把 probe server 建在 `/tmp/tmux-1000/rosebutton-<pid>-<hex>`；`kill-server` 后该 stale socket 仍留在 `/tmp/tmux-1000/`，bridge `unlink` 查的是 `$LANE/nope-<ver>/tmux-1000/...`（ENOENT 被忽略）→ **泄漏**。连接残留 socket：exit 1 `no server running on /tmp/tmux-1000/rosebutton-...`。
- **`TMUX_TMPDIR` 未设置、`TMPDIR=$LANE/t/<ver>`**（三版本）：bridge 的 `probeTmpDir=TMPDIR`，隔离 probe 在 `TMPDIR/tmux-1000` 下正常清理（目录空）；但初始 probe（无 env 注入）创建了 `/tmp/tmux-1000` 目录。
- **`TMUX_TMPDIR` 未设置、`TMPDIR=$LANE/t/<ver>`、`/tmp` 有默认 server**（三版本）：`SOCKET_MODE=null` 时返回 `usedProbe:false, errors:[]`，读取 `/tmp` 默认 server 的字典（空 HOME 下 `prefix C-b`、260/275/308 bindings），默认 server 调用后仍存活；`TMPDIR` 被忽略。
- **相对路径 `TMUX_TMPDIR=.`**（cwd=`$LANE/t/37`）：3.7 正常 `usedProbe:true, errors:[]`，275 bindings，清理干净（tmux `realpath` 与 bridge `join` 均相对同一 cwd）。
- **`-L` 越界**：3.7 `TMUX_TMPDIR=$LANE/t/37 tmux -L ../esc37y new-session -d -s s` 成功并在 `$LANE/t/37/esc37y`（`tmux-1000` 目录之外）创建 socket；`kill-server` 后该 stale socket 仍存在。bridge 对 `socketName` 无校验。
- **socket 权限/目录**：`tmux-<uid>` 目录 0700、socket `srw-rw----`；bridge 不创建该目录（由 tmux `make_label` 创建）。

### 6. 解析器跨版本结果（MEASURED）

Bun 1.4.4 运行 `parse.mjs`（import `/home/vgpnk/Projects/rosebutton/src/dict/tmux-dictionary.ts`）：

| 配置 | tmux | bindings | 各表计数 | bindingErrors / issues | commands | dictVersion |
|---|---|---|---|---|---|---|
| 默认 | 3.4 | 260 | copy-mode 72, copy-mode-vi 87, prefix 85, root 16 | 0 / 0 | 90 | `fnv1a-73692b87` |
| 默认 | 3.7 | 275 | copy-mode 75, copy-mode-vi 88, prefix 88, root 24 | 0 / 0 | 91 | `fnv1a-5eeca23b` |
| 默认 | 3.8 | 308 | copy-mode 78, copy-mode-vi 88, move 19, prefix 93, root 30 | 0 / 0 | 92 | `fnv1a-720a1d39` |
| 用户 | 3.4 | 301 | copy-mode 72, copy-mode-vi 88, prefix 99, root 42 | 0 / 0 | 90 | `fnv1a-be97da2b` |
| 用户 | 3.7 | 316 | copy-mode 75, copy-mode-vi 89, prefix 102, root 50 | 0 / 0 | 91 | `fnv1a-420852c5` |
| 用户 | 3.8 | 349 | copy-mode 78, copy-mode-vi 89, move 19, prefix 107, root 56 | 0 / 0 | 92 | `fnv1a-f7e17d09` |

- 交叉核对 parent 的 `/fast/scratch/ufotmux/probe/keys-3.4.txt`（260 行）与 `keys-3.7.txt`（275 行）：`parseListKeys` 均 0 errors / 0 issues（与空 HOME 默认配置完全一致）。
- 3.7 list-keys 相比 3.4 在部分命令参数前加 `--`（如 `send-keys -X search-backward-incremental -- "%%"`）；3.8 新增 `move` 表。解析器均 0 错误。
- Node v24.23.0 直接运行 `parse.mjs` 失败：`ERR_MODULE_NOT_FOUND: Cannot find module '/home/vgpnk/Projects/rosebutton/src/dict/tmux'`（TS 原生剥离可加载文件，但 `./tmux` 无扩展名）；Bun 可直接加载。

## Implications for bettermux

1. **修复 `TMUX_TMPDIR` 契约**：启动隔离 probe 前解析并确保目录存在（`realpath`/`mkdir -p` 且校验为目录），或直接用 `-S <绝对 socket 路径>` 代替 `-L`；`unlink` 必须使用 tmux 实际落盘的规范路径。对初始 probe 也显式设置同一 `TMUX_TMPDIR`（或 `-S`），不要只在 `probeOptions` 注入 env。`TMPDIR` 不能作为 tmux socket 目录依据（tmux 只认 `TMUX_TMPDIR`）。
2. **保留 `new-session -d` 探针**：3.4/3.7/3.8 都不能用 `start-server`；清理时所有版本都要 `kill-server` + 删除 socket 文件（`kill-server` 不删文件是普遍行为）。
3. **socket 路径预算**：完整路径必须 ≤107 字节；避免把长 workspace/tmp 路径当 `TMUX_TMPDIR`。更稳妥的是短路径（如 `/run/user/<uid>`）或 `-S` 短路径；bridge 的 30 字节 probe 名已占去余量。
4. **校验 `socketName`**：`-L` 会接受 `../` 并在 `tmux-<uid>` 之外建 socket（实测）；bettermux 应限制 `[A-Za-z0-9_-]+` 或统一走 `-S` 绝对路径。
5. **探针是否加载用户配置**：bridge 用普通 `new-session -d`，会加载 `~/.config/tmux/tmux.conf` / `~/.tmux.conf`（实测用户配置使 bindings +41），也会执行配置中的 `run-shell`/插件副作用。若只需能力探测，考虑 `-f /dev/null`；若需用户字典，保留独立 server 并在文档中标注副作用；破损配置不致命（实测 rc 0）。
6. **错误语义**：保留 `{section, code, signal, timedOut, stdout, stderr}` 结构；区分 `ENOENT`（tmux 缺失）、`probeStart`、`probeCleanup`。fallback 成功时当前实现会丢弃初始 probe 的超时/错误——bettermux 可增加 `probeError` 诊断字段，同时保留 `usedProbe` 让调用方知道读的是隔离默认 server 而非目标 server。
7. **解析层**：rosebutton 解析器对 3.4/3.7/3.8 的 `list-keys`/`show`/`list-commands` 全部零错误，可直接作为 bettermux 字典核心；注意 3.8 的 `move` 表、`prefix2 None` → `null`、3.7 的 `--` 参数格式。Node 24 不能直接 import 无扩展名的 TS 模块：用 Bun，或先转译/打包给 Node。
8. **版本发现**：不要只靠 systemd `PATH=/usr/bin:/bin` 隐式选中 3.8；bettermux 应显式解析 `tmux -V` 并允许指定二进制/版本矩阵（3.4/3.7/3.8 均已实测可驱动）。
9. **清理健壮性**：`finally` 中 `kill-server` + `unlink` 在有效 `TMUX_TMPDIR` 下能覆盖成功/失败/超时路径（实测 collect 超时后 socket 不残留）；但目录不存在或 `~/` 未展开时会漏删（[INFERENCE] 后者由源码 `expand_path` 与 `join` 差异推出，未单独实测）。

## Open questions

- `TMUX_TMPDIR` 为 `~/...` 时 bridge 的 `unlink` 漏删仅由源码推断，未在隔离环境实测。
- 107/108 字节 socket 路径边界未逐字节二分（实测 103 成功、109 失败）。
- 用户配置含 `run-shell`/插件时 probe server 的具体副作用未测（本机配置无 `run-shell`）。
- 会话名 `rosebutton-probe` 若被用户配置预先创建（极罕见）时的 `new-session` 冲突未测。
- 工作树 `bridge/server.mjs` 当前清零（`AM`）是否影响实际运行中的 bridge 服务未验证（本 lane 只测 `bridge/tmux.mjs`）。
- 未安装或更新任何工具（仅使用已有 tmux 3.4/3.7/3.8、Node v24.23.0、Bun 1.4.4、jq、sudo/unshare/setpriv）。
