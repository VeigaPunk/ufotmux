# 18 — rosebutton-agent autoresearch harness

## Verdict

- **MEASURED**：`bun test autoresearch` = **57 pass / 0 fail / 331 expect() / 2.27 s**（3 个文件：`canonical.test.ts`、`drive.test.ts`、`summary.test.ts`）；未改动任何仓库。
- **MEASURED**：当前模板可直接生成实验仓库并跑通 guard：`make-repo.sh <dir> colour` **2.07 s**（基线 23.98 µs/colour）；`make-repo.sh <dir> decode` **19.0 s**（基线 3.8523 µs/report）。单次 substrate：colour **456–492 ms**（23.93–32.06 µs/colour），decode **3997–4872 ms**（3.4936–4.5515 µs/report）。decode README 写 “well under 5 s”，在 32-lane 并发负载下实测已贴近/偶尔超过 5 s。
- **MEASURED**：`bwrap`（bubblewrap 0.13.1）是硬依赖；`PATH=/nonexistent` 去掉 bwrap 后两种 substrate 均立即 fail-closed：`rc=1`、`GUARD FAIL <kind>: bwrap is required to isolate work execution`、唯一 `METRIC <name>=999999`。
- **SOURCE**：有界循环命令（在 `/home/vgpnk/Projects/rosebutton-agent` 下）：
  `bun autoresearch/drive.ts <dir> --model @m_flash --iterations 2 --max-seconds 600`；`--iterations` 把 baseline 算作 1 次（1 只记录 baseline，2 = baseline + 1 次实验）；`--max-seconds` 默认 600；`--out` 默认 `<dir>/autoresearch-out`（repo 内必须被 `.gitignore` 忽略）。驱动通过 OMP **RPC**（不是 `omp -p`）发送 `/autoresearch <goal>`，见 `drive.ts:128-140,235-255`。
- **MEASURED**：磁盘上的历史 live 产物证明循环能产出提交和改善：colour `112.96 -> 25.16 µs/colour`（70.3 s，commit `c7490828 -> 5a4f91c8`）；decode `2.6109 -> 1.8354 µs/report`（32.8 s，`8eefb235 -> 1d18fabe`）；另见 `2.5254 -> 2.189`（56.8 s）与 `2.7599 -> 2.6606`（54.2 s，`guardFailedEver: true` 但 `outcome: "capped"`、exit 0）。docs 宣称的更新数字 `110.37 -> 27.66`（94.5 s）与 `3.2141 -> 1.1102`（182.7 s，commit `794eaaa9`）**未在本次检索到的 summary 文件中出现**（仅文档 SOURCE）。
- **SOURCE**：guard/fail-closed 由三层组成：① substrate 在 `bwrap --unshare-all` 子进程中只挂载 `work/` + 冻结 harness，父进程持有 golden、时钟和唯一 `METRIC` 输出；② worker 导入 work 前捕获并快照 built-ins/prototypes，导入后及每阶段校验，canonical JSON 拒绝 NaN/Proxy/accessor 并区分 `-0`/`0`，每个 timed round 单独对 golden 校验；③ driver 审计 DB 行（exit_code、timed_out、metric/parsed_primary/parsed_metrics_json 一致性）、log 路径必须 realpath 在 `dbDir` 内、git 历史 `initialCommit..HEAD` + 工作树 + `scopeDeviations` 的 scope/off-limits，以及 starting commit 祖先关系。
- **PITFALL**：rosebutton 当前工作树有 **54 个 0 字节文件**（`git status --porcelain` 199 行），其中 `src/core/schema.ts` 为 0 字节（git index 16712 B，`.tower/worktrees/color-join` 副本 13704 B）；`make-repo.sh decode` 只检查 `-f` 存在，会把 0 字节 `schema.ts` 复制并提交进实验仓库。因 `dualsense.ts:11` 只有 `import type { Json } from "../../core/schema"`（运行时擦除），当前 golden/guard 仍通过，但 vendored 源码已不完整（历史 baseline commit 中 `schema.ts` 为 439 行）。
- **PITFALL**：`templates/{decode,colour}` 本身**不含 `work/`**；`make-repo.sh` 从 live 仓库复制：decode 复制 `dualsense.ts`/`crc32.ts`/`schema.ts`，colour 复制整个 `rosebuttonxxt/src/color`（含 `vendor/culori.mjs` 73,012 B 与 LICENSE）到可编辑 `work/color/`。即 vendor 代码在 editable scope 内（与旧 recon 笔记“vendor 冻结”不一致）。
- **PITFALL**：**exit 0 ≠ 干净**。当前 driver 中 scope/off-limits 违规只置 `guardFailedEver: true` 而不置 `auditFailedEver`，`outcome` 仍可为 `capped`/`settled`（`drive.ts:570-597`，`drive.test.ts:618-666` 明确断言 `rc=0`、`outcome=capped`、`guardFailedEver=true`、`outsideScope=["work/frozen.txt"]`）；`outsideScope` 字段实际承载 `scopeViolations`，包含 `work/` 内命中的 off-limits。历史 `repo-decode-final` 也出现 abandoned 的 guard-fail run（`999999`）而 `outcome: "capped"`、exit 0。
- **SOURCE**：顶层不存在 `autoresearch/canonical.ts`；canonical 实现在 `templates/{decode,colour}/bench/canonical.ts`（两者 sha256 同为 `96ea464c…`）。`primitives.ts` 两份略有差异（decode 8016 B / colour 8015 B）。

## Evidence

### 1. 目录与入口

- `autoresearch/README.md`（17,016 B）：完整说明 make-repo、RPC 驱动、guard、summary、limits。
- `autoresearch/drive.ts`（658 行）、`drive-lib.ts`（326 行）、`summary.ts`（251 行）、`make-repo.sh`（155 行）、`gen-golden.ts`（180 行）、`adversarial-selftest.ts`（405 行）。
- 模板：`templates/decode/`、`templates/colour/`，各含 `README.md`、`autoresearch.meta.json`、`autoresearch.sh`（`exec bun bench/substrate.ts`）、`.gitignore`（`autoresearch-out/`）、`bench/{canonical,corpus,guard,primitives,substrate,worker}.ts`；decode 另有 `fixture/reports-usb-160.hex`（160 行，每行 128 hex 字符 = 64 B，sha256 `2e6c2a1a…`）。
- 模板 meta（SOURCE）：
  - decode：`{"kind":"decode","metric":"decode_us_per_report","direction":"lower","scope":"work","offLimits":["autoresearch.sh","autoresearch.meta.json","bench/","golden/","fixture/","README.md",".gitignore"]}`（`templates/decode/autoresearch.meta.json:1-7`）
  - colour：同上，`kind=colour`、`metric=colour_us_per_colour`、无 `fixture/` off-limit（`templates/colour/autoresearch.meta.json:1-7`）。
- 模板 README 均写“只可编辑 `work/`；frozen paths 不可改；每次运行 <5 s”；decode 说明测 4 轮 × 32,000 fresh reports（1 warmup），colour 测 4 轮 × 400 fresh colours（parse + `formatAll` 43 行，1 warmup）。

### 2. 精确有界循环命令与 RPC

```sh
# 在 /home/vgpnk/Projects/rosebutton-agent 下；TMPDIR 建议指向 lane scratch
autoresearch/make-repo.sh /fast/scratch/me/repo-decode decode   # 或 repo-colour colour
bun autoresearch/drive.ts /fast/scratch/me/repo-decode \
  --model @m_flash --iterations 2 --max-seconds 600
# 可选 --out <dir>；默认 <dir>/autoresearch-out
```

- `drive.ts:81-112`：`--model` 必填非空；`--iterations` 必须正整数；`--max-seconds` 默认 600（正整数）；`--out` 默认 `<dir>/autoresearch-out`。`--out` 若在 repo 内必须是 git-ignored（`git check-ignore` 探测，`drive.ts:197-207`）；起始 worktree 必须干净（`git status --porcelain=v1 -z`，`drive.ts:180-188`）。
- 驱动实际 spawn 的 OMP 命令（`drive.ts:235-255`）：

```text
omp --mode rpc --no-extensions --no-context-files --append-system-prompt "" \
    --cwd <dir> --model @m_flash --thinking low --no-skills --no-rules --no-lsp \
    --only-mcp __autoresearch_no_mcp__ --tools read,edit,bash \
    --system-prompt "<2 句优化指令>" --no-title --max-time 600
```

- 环境：`OMP_AUTORESEARCH_DB_DIR=<out>/db/run-<ISO时间戳>`（每次调用新目录，防止复用 `--out` 时混入旧 session）、`PI_NO_TITLE=1`。`rpc-events.jsonl` 与 `rpc-stderr.log` 每次启动截断。
- RPC 流程（`drive.ts:360-432,485-540`）：收到 `ready` 后发送 `{id:"p1",type:"prompt",message:"/autoresearch <goal>"}`；`goal` 明确要求忽略 OMP Phase 1 的“build the benchmark harness”，只调一次 `init_experiment`（`name/goal/primary_metric/direction/max_iterations/scope_paths/off_limits`），先 `run_experiment(timeout_seconds=30)` 跑 baseline 再 `log_experiment`；等待 `session_settled`（或 `prompt_result.sessionSettled`），3 s grace 后收尾；拒绝/失败 grace 800 ms；退出等待 15 s 后 SIGKILL 再等 5 s；硬 deadline = `max-seconds + 10 s`。
- `extension_ui_request` 自动应答：`confirm -> confirmed:false`，`select/input/editor/ask/form -> cancelled:true`；`setWidget` 等只记 notice（历史 summary 出现 `notices: ["extension UI request: setWidget"]`）。不传 `--no-ui` 正是为了保留 notice 帧。
- `--no-extensions` 禁用全局扩展（含付费 `opdomp_*` 工具）但保留内置 `/autoresearch`（`available_commands_update` 中 `source:"extension"` 是内部注册）；`--only-mcp __autoresearch_no_mcp__` + `--no-lsp` + `--no-context-files` + `--append-system-prompt ""` 清隔离环境。README 标注验证于 `omp/19.7.0`；本机实测 `omp/19.8.2`，历史 RPC 日志显示 `protocolVersion:1`、`maxFrameBytes:1048576`、`/autoresearch` 命令存在。
- 模型选择器：`@m_flash` 在本机 OMP 配置/agent 中可用（多个 agent `model: "@m_flash"`）；`rosebutton-agent/README.md:166` 说明 `@m_flash` 是远程 AMR `amr/deepseek-v4.1-flash-1214:max`，无需本地 llama 服务；`@m_fre` 是本地 `llama.cpp/atomicchat-dsv41-iq2xxs-q3k`。历史 `rpc-events.jsonl` 中确有 `--model @m_flash` 完成的 live 运行。
- 退出码/outcome（`drive.ts:574-597`）：`capped`/`settled` = exit 0；`timeout`/`refused`/`aborted`/`audit_failed`/`exited`/usage = exit 2。`wallSeconds >= max-seconds` 即使已 settled/capped 也强制判 `timeout`（`drive.test.ts:466-477`）——要留时间余量。

### 3. 产物与改善证据

- 每次运行写入 `<out>/`：
  - `summary.txt`：`autoresearch <kind>: <outcome> after <s>s`、`model @m_flash branch ...`、`iterations logged N/M (requested ...)`、`baseline <metric>=...`、每 run 一行 `#<id> <status> <metric>=<value> commit <hash8>[ (guard fail)]`、`best ...`、`guard failed: yes/no`、`audit failed: yes/no`、`outside scope: ...`、`prompt status: ...`、`notices: ...`、`db <path>`。
  - `summary.json`：当前 `DriveSummary` 含 `outcome`、`ompExitCode`、`guardFailedEver`、`auditFailedEver`、`outsideScope`、`iterations`、`loggedInSegment`、`maxIterations`、`segment`、`baselineCommit/Metric/RunId`、`bestMetric/RunId`、`runs[]`（`id,status,metric,commit,guardFailed,auditFailed,auditFailures`）、`capped`、`wallSeconds`、`dbPath`、`outDir`、`notices`、`promptStatus`、`promptCompleted`、`stderrTail`。
  - `rpc-events.jsonl`（每帧带 `t` ms；历史运行约 3–14 MB）、`rpc-stderr.log`。
  - `db/run-<timestamp>/<encoded-repo>.db`（SQLite：`sessions`、`runs` 表，字段含 `status,metric,parsed_primary,exit_code,timed_out,parsed_metrics_json,commit_hash,scope_deviations_json,flagged,log_path`）及 `<encoded-repo>/runs/NNNN/benchmark.log`（实测内容就是一行 `METRIC ...=value`）。
- Git 证据：生成仓库初始在 `main` 上提交 baseline；OMP 在 `autoresearch/...` 分支上把 kept 修改提交（`log_experiment` keep 提交；非 keep 重置 worktree 到上一 commit）。DB `runs.commit_hash` 对应 git commit。
- **MEASURED 历史 live 产物**（均为 `@m_flash`，除注明）：
  - `/fast/scratch/rosebutton-impl/tmp/verify/live-autoresearch/repo-colour/autoresearch-out/`：`capped after 70.3s`，2/2，baseline `112.96` → best `25.16`，commit `c7490828` → `5a4f91c8`（`work/color/{convert,derived,index,srgb}.js` 4 文件 +94/-19），`guard failed: no`、`outside scope: none`、`prompt status: completed`、exit 0。
  - 同目录 `repo-decode`：`capped after 32.8s`，2/2，`2.6109` → `1.8354`，commit `8eefb235` → `1d18fabe`（`crc32.ts` + `dualsense.ts` +38/-17），无 guard/scope 失败，exit 0。
  - `/fast/scratch/rb-substrate/leads/autoresearch/repo-decode-accept/autoresearch-out/`：`capped after 56.8s`，`2.5254` → `2.189`，`aec204bd` → `cd16fd6d`，exit 0。
  - 同目录 `repo-decode-final`：`capped after 54.2s`，run #1 `2.7599`（`77095de`）、#2 `abandoned 999999 guard fail`、#3 `2.6606`（`a934ebd`），`guard failed: yes`、`outside scope: none`，**outcome 仍为 `capped`、exit 0**。
  - `/fast/scratch/rb-substrate/parent/ar-decode/autoresearch-out/`：旧 `@m_fre` 运行，`capped after 1803.2s`，`2.4637 -> 2.4272`，`f4f6a47f -> 43661641`。
  - `/fast/scratch/rosebutton-recon/tmp/Recon14DriveRpc/out-{colour,decode}`：旧版 driver，仅 baseline；`outsideScope` 出现截断路径 `"ork/color/convert.js"`（旧 bug；当前 `parsePorcelainZ` 用 `entry.slice(3)`，实测 `" M work/color/convert.js\0"` 返回 `work/color/convert.js`）。
  - `/fast/scratch/rosebutton-substrate/recon-driver-timeout-probe/out/`（2026-12-16 17:14，早于 `fcf29c0`）：旧版 driver 对 `prompt_result status:"aborted"` 仍报 `outcome:"settled"`；当前 `drive.ts:581-582` 与 `drive.test.ts:396-477` 已改为 `aborted`/exit 2。
- 文档 SOURCE（`rosebutton-agent/README.md:236-241`、`CONTRACT.md:276-279`、`docs/SHOWCASE.md:366-373`）：最新 live `@m_flash` 验证为 colour `110.37 -> 27.66`（94.5 s）、decode `3.2141 -> 1.1102`（182.7 s，commit `794eaaa9`），以及 240 s decode 超时正确报 `outcome:"timeout"`/`promptStatus:"aborted"` exit 2；这些数字对应的 summary 文件本次未找到。

### 4. 实测命令输出（lane scratch）

```text
$ bun test autoresearch
57 pass
0 fail
331 expect() calls
Ran 57 tests across 3 files. [2.27s]

$ make-repo.sh repo-colour colour      -> rc=0, 2070 ms, golden colour.sha256 c4fe7615..., METRIC colour_us_per_colour=23.98
$ make-repo.sh repo-decode decode      -> rc=0, 19009 ms, golden decode.sha256 154751ce..., METRIC decode_us_per_report=3.8523
$ colour substrate x3: 466ms 32.06 | 456ms 23.93 | 492ms 28.64 (all rc=0)
$ decode substrate x3: 4767ms 4.5515 | 4872ms 4.0826 | 3997ms 3.4936 (all rc=0)
$ env PATH=/nonexistent bun bench/substrate.ts   # colour 与 decode
rc=1
METRIC colour_us_per_colour=999999
GUARD FAIL colour: bwrap is required to isolate work execution
rc=1
METRIC decode_us_per_report=999999
GUARD FAIL decode: bwrap is required to isolate work execution
```

- golden 确定性：两次 make-repo decode 均得 `decode.sha256=154751cedcbf0793bc906b6e8847cbd70b4a09f0d649d1840e2806b54e317013`；两次 colour 均得 `colour.sha256=c4fe7615676ff9b811705b01f865105b23bbd44631100304b720a35f7c123ea4`。
- decode 0 字节 schema 实测：`repo-decode/work/src/core/schema.ts` = 0 B，但 substrate rc=0 且 guard 通过；`dualsense.ts:11` 仅 `import type`。
- 当前主机高负载下指标方差大：colour 23.93–32.06（~34% 跨度），decode 3.49–4.55（~30% 跨度）；单次循环的小改进不可靠。

### 5. Guard / fail-closed 机制细节

- **make-repo 自检**（`make-repo.sh:68-151`）：先用未修改副本 + `gen-golden.ts`（共享同一套 `bench/guard.ts`/`bench/corpus.ts`）生成 `golden/<kind>.sha256` 与 4 轮 `golden/<kind>-timed.sha256`；运行 substrate 要求 exit 0 且恰好一行 `^METRIC <name>=<number>`；随后 4 个负向检查：错误 guard golden、全部 timed golden 置零、仅篡改 timed round 2、仅篡改 round 3——每个都必须 exit 1、恰好一行 `METRIC <name>=999999` 且含 `GUARD FAIL`。全部通过后才 `git init -b main` 并提交；任一失败目标仓库无 `.git`。目标目录必须不存在或为空；缺 bun/git/bwrap 直接 exit 1。
- **substrate 隔离**（`templates/{decode,colour}/bench/substrate.ts`）：`spawnWorker` 检查 `Bun.which("bwrap")`；`bwrap --unshare-all --die-with-parent --new-session --cap-drop ALL --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp --ro-bind sandboxRoot /work --ro-bind bunPath /bin/bun --chdir /work --clearenv --setenv PATH /usr/bin:/bin --setenv HOME /tmp --setenv TMPDIR /tmp /bin/bun /work/harness/worker.ts`。sandboxRoot 在 `TMPDIR`（或 `tmpdir()`）下创建 `rb-decode-*`/`rb-colour-*`，只复制 `work/` 与 `worker.ts/guard.ts/primitives.ts/canonical.ts`；原仓库 `bench/corpus.ts`、`golden/`、fixture 不可见。父进程持有 goldens 与唯一 stdout 输出权；worker 协议帧带 16 字节随机 nonce 前缀；work stdout/stderr 与 console 被静音，任何 stray stdout 行（`fs.writeSync(1,...)`、exit listener、原生 print）或提前退出/挂起（30 s frame timeout、5 s shutdown timeout）都 fail-closed。子进程 stderr 不转发。
- **worker 防篡改**（`templates/*/bench/worker.ts`、`primitives.ts`、`canonical.ts`）：导入 work 前捕获 `performance.now`/performance 对象、`node:crypto createHash` 及 `Hash.prototype.update/digest`、`Number.prototype.toFixed`、`Array.prototype.sort`、`Function.prototype.call/apply/bind`、`Object.prototype`、`JSON.stringify/parse`、`Math`、`String`、typed-array/Buffer prototypes 和全局绑定并做 descriptor 快照；导入后与每阶段 `verifyPrimitives()`，任何替换/修改报 `host primitive tampered: <name>`。`canonicalJson` 拒绝非有限数、undefined/function/symbol/bigint、Proxy、accessor/hole、非 plain 对象；`-0` 序列化为独立 token `-0`。`process.exit` 在导入/调用期间被拦截。
- **decode guard**（`templates/decode/bench/corpus.ts:17-24`、`guard.ts:167-239`）：160 captured USB + 200 seeded synthetic（12 种布局循环：DualSense USB/Edge/BT state/BT audio/BT simple 9、DS4 USB/dongle/simple/BT 0x11 valid+invalid CRC/0x12 bt_extra 81B/0x19 V2）+ edge cases（边界长度、product id、CRC、calibration、cross-family、null 长度 8/62/76 等）+ helper（`parseDualSenseCalibration`、`parseDs4Calibration`、`encodeTouchPoint`/`decodeTouchPoint`）；guard 哈希 canonical JSON 全字段/控制量/sequence/timestamp/CRC 状态及 helpers；timed 4 轮 × 32,000 reports，每轮输出另做 per-round digest 对 `golden/decode-timed.sha256`；中位数取偶数轮中间两值平均；输出 `toFixed(4)`。
- **colour guard**（`templates/colour/bench/guard.ts`、`corpus.ts`）：64 fixed colours 覆盖全部 37 个可解析 notation + 边界/alpha/gamut；哈希完整 `parseColor` 结果（`ok/color/notation` 或 `ok:false` 的 `error.kind/message`）、`formatAll` 全部 7 字段（`id,label,family,familyId,text,inGamut,mapped`）且要求 43 行、`fromRgba8` 用例、43 项 `registry` metadata；拒绝 accessor/Proxy/非 plain；timed 4 轮 × 400 新颜色，每轮 per-round digest；输出 `toFixed(2)`。
- **driver 审计**（`drive.ts:485-597`、`drive-lib.ts:136-300`、`summary.ts:73-251`）：
  - 从 SQLite 读取 open session（当前 branch），并读取 runs 的 `exit_code/timed_out/parsed_metrics_json/metric/parsed_primary/commit_hash/scope_deviations_json/abandoned_at/flagged/log_path`；`parsed_metrics_json` 必须是有限数字 map 且 primary 与 `parsed_primary` 一致；`metric` 与 `parsed_primary` 必须一致；timed_out 非零拒绝；exit code 非 0 拒绝（仅已判 guard fail 时允许 exit 1）。
  - 每个 `log_path` 必须绝对路径且 realpath 在 `dbDir` 内；log 内容检查 `GUARD FAIL` 或 `METRIC <x>=999999` 置 `guardFailed`。
  - 路径变更取自 `git log --format= --name-only --no-renames -z initialCommit..HEAD` + `git status --porcelain=v1 -z` + run `scopeDeviations`，规范化后同时检查 scope 与每条 offLimits（`work/` 内 off-limit 也算违规）；校验 `initialCommit` 仍是 `HEAD` 祖先；任何 git/DB/日志读取失败、branch mismatch 都置 `auditFailedEver`。
  - `summarizeRuns`：baseline = 当前 segment 第一个未 flagged 的 `keep`；best = 当前 segment 所有未 flagged、未 guard-fail、有限 metric 的 keep 中最优（并列取最小 run id）；`capped` = 当前 segment 被接受 logged 数 >= `maxIterations`；未知 status 记为 `invalid:<status>` 且不计入。
  - 当前 summary 的 `outsideScope` = `scopeViolations`；`guardFailedEver` 还包含 `scopeDeviations`、`outsideScope`、integrity failure；`auditFailedEver` 包含 DB/log/git 审计失败。outcome 判定只用 `auditFailedEver`，所以 scope/off-limits 违规可 exit 0。
- **limits**（README `:236-247`）：scope/off-limits 是“记录”不是“门禁”——OMP 仍会提交 kept run，driver 只能事后暴露；substrate 无法阻止 work 之外的编辑。无 `bwrap` 或用户命名空间时 substrate fail-closed。迭代 cap 在 run 被 log 后检查、按 segment 计；`--max-seconds` 超时后 driver 最多再等 10 s + 20 s 关闭，wall time 可能略超限并被记为 `timeout`。

### 6. 历史 live 运行耗时（用于容量估计）

| 产物 | 模型 | outcome | wall | iterations | baseline -> best | commits |
|---|---|---|---|---|---|---|
| `rosebutton-impl/tmp/verify/live-autoresearch/repo-colour` | `@m_flash` | capped, exit 0 | 70.3 s | 2/2 | 112.96 -> 25.16 | `c7490828 -> 5a4f91c8` |
| 同目录 `repo-decode` | `@m_flash` | capped, exit 0 | 32.8 s | 2/2 | 2.6109 -> 1.8354 | `8eefb235 -> 1d18fabe` |
| `rb-substrate/leads/autoresearch/repo-decode-accept` | `@m_flash` | capped, exit 0 | 56.8 s | 2/2 | 2.5254 -> 2.189 | `aec204bd -> cd16fd6d` |
| 同目录 `repo-decode-final` | `@m_flash` | capped, exit 0 | 54.2 s | 2/2 | 2.7599 -> 2.6606 | `77095de -> a934ebd`（#2 abandoned guard fail） |
| `rb-substrate/parent/ar-decode` | `@m_fre` | capped, exit 0 | 1803.2 s | 2/2 | 2.4637 -> 2.4272 | `f4f6a47f -> 43661641` |
| docs SOURCE 宣称 | `@m_flash` | capped, exit 0 | 94.5 s / 182.7 s | 2/2 | 110.37 -> 27.66 / 3.2141 -> 1.1102 | `794eaaa9`（decode，未找到产物） |

## Implications for bettermux

1. **把 autoresearch 当作“有界验证循环”而非安全沙箱**：可用命令就是 `make-repo.sh <dir> <decode|colour>` + `bun autoresearch/drive.ts <dir> --model @m_flash --iterations 2 --max-seconds 600`。若 bettermux 要做递归自改进，需要为 bettermux 自己的解析/能力模块新增 template kind 与 frozen guard/corpus（当前只有 decode 与 colour 两种 kind，且源文件从 live 仓库复制）；不能直接拿现有模板测 tmux 3.4/3.7 能力差（那属于新 guard 语料）。
2. **必须捕获的完整证据集**（缺一不可，因为 exit 0 不足以证明干净）：
   - 命令、时间、bun/omp/bwrap/git 版本、`TMPDIR`、`RB_ROSEBUTTON_DIR`/`RB_XXT_DIR`（或源 commit/文件 sha256）、模板与 golden 文件 sha256。
   - `<out>/summary.json` 全部关键字段：`outcome in {capped,settled}`、`ompExitCode=0`、`promptStatus="completed"`、`promptCompleted=true`、`guardFailedEver=false`、`auditFailedEver=false`、`outsideScope=[]`、`loggedInSegment == maxIterations`（或明确 capped/settled 条件）、`baselineMetric` 与 `bestMetric` 方向正确且 `bestMetric` 严格优于 baseline、`baselineRunId`/`bestRunId` 指向有效 keep run、`wallSeconds < max-seconds`。
   - `summary.txt`、`rpc-events.jsonl`、`rpc-stderr.log`、`db/run-<ts>/<repo>.db` 的 `sessions`/`runs` 行、每个 run 的 `benchmark.log`（`METRIC <name>=<value>` 且无 `GUARD FAIL`/`999999`）、`parsed_primary`/`parsed_metrics_json` 一致、`exit_code=0`、`timed_out=0`。
   - Git：branch `autoresearch/...`；`git log --oneline initial..HEAD` 与 DB `commit_hash` 一一对应；`git show --stat` 只含 `work/` 路径；`git log --format= --name-only --no-renames -z initial..HEAD` + `git status --porcelain=v1 -z` 无 frozen/off-limits 路径；最终 worktree 干净。
   - 负向自检证据：`make-repo` 自检日志（错误 golden/timed golden/tampered rounds 2/3 → `GUARD FAIL` + 唯一 `METRIC ...=999999` + exit 1）；缺 bwrap fail-closed；可选 `bun autoresearch/adversarial-selftest.ts <lane-scratch>`（文档称 51 项，本次未运行）与 `bun test autoresearch`（57 pass）。
3. **运行隔离与卫生**：在 disposable repo（`/fast/scratch/...`）里跑，不要对用户工作树直接跑；`TMPDIR` 指向 lane scratch（substrate 会在其中建 `rb-*` 临时目录并清理，bwrap 内部再挂 tmpfs `/tmp`）；`--out` 默认 `autoresearch-out/` 已被 `.gitignore` 忽略，若放 repo 内其他路径需先 ignore；`--no-extensions` 已禁用付费 `opdomp_*`，但 `@m_flash` 是远程 AMR，会消耗远程模型额度/网络。
4. **源版本漂移防护**：不要把 live `rosebutton`/`rosebuttonxxt` 工作树作为唯一源。当前 rosebutton 有 54 个 0 字节文件（含 `schema.ts`）；建议从固定 commit / git index / 完好 worktree 复制，并校验关键文件非空与 sha256；`make-repo.sh` 的 `-f` 检查不足，0 字节文件会静默进入 baseline commit。colour 的 `vendor/culori.mjs` 在 editable `work/color/` 内，若不想让优化器改 vendor，需在 offLimits 增加 `work/color/vendor` 或调整模板。
5. **时间预算与噪声**：当前 decode 单次 substrate ~4–4.9 s（make-repo decode 19 s 因要跑 5 次），colour ~0.46–0.49 s；在 32-lane 并发下 metric 波动 30%+。`--iterations 2 --max-seconds 600` 足够完成 baseline + 1 次实验；不要把 `--max-seconds` 设得贴近预期 wall（wall >= max 会判 timeout），并至少跑 2 次或要求 >15–20% 改进再采信。`--iterations 1` 只记录 baseline，不能证明改善。
6. **证据消费者要显式检查字段**：不要只看 exit code；`guardFailedEver`/`outsideScope` 可为 true 而 `outcome` 仍为 `capped`。建议把“干净”定义为 `outcome ∈ {capped, settled} && ompExitCode==0 && promptStatus=="completed" && promptCompleted && !guardFailedEver && !auditFailedEver && outsideScope.length==0`，并独立校验 git 历史与 off-limits。
7. **兼容性注意**：本机 `omp/19.8.2` 与 README 验证的 `19.7.0` 不同；旧版 live 产物（`Recon14DriveRpc` 截断路径 bug、`recon-driver-timeout-probe` 的 settled-on-aborted bug）早于 `fcf29c0`，不能作为当前行为样本。当前 `parsePorcelainZ`/outcome 逻辑已由 `drive.test.ts` 覆盖（本次 `bun test autoresearch` 57 pass）。

## Open questions

- docs 宣称的最新 live `@m_flash` 数字（colour `110.37 -> 27.66` 94.5 s；decode `3.2141 -> 1.1102` 182.7 s，commit `794eaaa9`）对应的 `summary.json`/DB/git 产物在本次检索到的 `/fast/scratch` 目录中未出现（仅文档 SOURCE），无法独立核验其完整证据链。
- 当前加固模板（`fcf29c0`：bwrap + primitives + per-round digest + driver audit）下未找到新的 live `@m_flash` 端到端产物；磁盘上的 live 运行均在 `fcf29c0` 之前（2026-12-15 22:33–22:36 本地 / 2026-12-16 01:33–01:35 UTC）。当前 decode substrate 变慢到 ~4–5 s/次后，模型回合内的迭代成本可能上升。
- `autoresearch/adversarial-selftest.ts` 文档称 51 checks 全过，本次未运行（完整 decode 自测需数十次 bwrap + ~4–5 s 运行，约 1–2 分钟）；如需对当前模板做独立负向验证，建议在 lane scratch 运行并记录耗时。
- rosebutton 54 个 0 字节文件（含 `schema.ts`）为何被置零、何时恢复未知；在恢复前，任何从 live 树复制的 decode 实验仓库都携带 0 字节 `schema.ts`（当前因 type-only import 不影响运行）。
- `@m_flash` 在 `omp/19.8.2` 下的实际可用性/凭据与远程额度未在本次探测中消耗验证（仅历史 RPC 日志与配置 SOURCE 佐证）。
