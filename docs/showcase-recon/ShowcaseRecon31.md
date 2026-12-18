# ShowcaseRecon31 — host capacity & omp config for 18 interactive omp panes

Scope: read-only host/config/process inspection + isolated zero-turn omp probes (no paid model requests, no repo edits).
Scratch: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon31/` (44 KiB; tmux probe `-L showcase31-probe`, `TMUX_TMPDIR` in scratch, `-f /dev/null`, killed + socket unlinked).

## Verdict

- **MEASURED (capacity)** — host is 32 logical CPUs (Ryzen 9 9950X, 16 cores × 2 SMT, affinity 0–31), 30,978 MiB RAM + 30,979 MiB swap, no cgroup/process-limit ceiling (`ulimit -u 122865`, `-n 524288`, `memory.max=max`, `pids.max=max`). At 18:42: load 11.77 (other wave active), MemAvailable **18,030 MiB**, swap used 4,239 MiB, `swappiness=100`.
- **MEASURED (per-pane)** — fresh idle interactive omp pane: **360 MiB RSS / 119 threads** with lean flags, **384 MiB / 131 threads** with host-default discovery flags (stable at t+4s and t+7s). Fresh RPC ready in 272–541 ms. Long-running live sessions (5 existing interactive omp, 1h11–1h57) are **0.90–3.03 GiB RSS, 127–236 threads**, one at 92% CPU.
- **MEASURED (existing load)** — 5 main `omp` + 1 `__omp_worker_daemon` (133 MiB) + 7 `__omp_worker_js_eval_process` (559 MiB total) + 7 `omp-python-runner` (169 MiB) = **20 procs, 8,395 MiB RSS**, main CPU sum 164%.
- **INFERENCE (18-pane fit)** — 18 *idle* panes fit (~6.5–6.9 GiB, leaves ~11 GiB available); 18 *active* panes at ~1 GiB each exhaust all 18 GiB available and spill into swap (swappiness 100); 18 long-lived panes at observed median 1.23 GiB = 22.1 GiB (range 16.2–54.5 GiB) → swap/OOM risk. Launch in bounded waves of 4–6, not all 18 active at once.
- **SOURCE (config)** — host `~/.omp/agent/config.yml` (297 lines, 9,927 B, mode 600, omp/19.8.2): `modelRoles.m_flash: amr-max/deepseek-v4.1-flash-1214:max` (:107); `task.maxConcurrency: 0` (:130) = **unlimited** (oh-my-pi `docs/tools/task.md:199`; default 32, `task/settings.ts:405-420` label "Unlimited"); `maxRecursionDepth: 3` (:131); `eager: always` (:149); `retry.maxRetries: 10` (:238); `retry.fallbackOn: any` (:239); DeepSeek chain 5 hops (:161–166), `m_flash` chain 4 hops (:211–215); `tools.approvalMode: yolo` (:243); `async.maxJobs: 450` (:247); 95 `enabledModels` (:4–98); 23 fallback-chain selectors.
- **MEASURED (overlay)** — `--model @m_flash` resolves (RPC `get_state`, zero-turn) to provider `amr-max`, model `deepseek-v4.1-flash-1214`, contextWindow 1,048,000, maxTokens 32,000, thinking default `max`, cost input/output **0** (so `--max-cost` may not bound AMR spend; use `--max-time`).
- **MEASURED (overlay path pitfall)** — `/home/vgpnk/Projects/ufotmux/config/mission-nightcall.yml` does **not exist** (`config/` holds only `ufo.json`); `omp config get task.maxConcurrency --config config/mission-nightcall.yml` exits 1 `Config overlay not found: /home/vgpnk/Projects/ufotmux/config/mission-nightcall.yml`. The 794 B overlay exists at `/fast/scratch/ufo-rsi-20261218/substrate/config/mission-nightcall.yml`; `--config` is repeatable and resolves relative paths against launch cwd.
- **MEASURED (overlay effect)** — substrate overlay sets `advisor.enabled: true` (global default false), keeps `task.maxConcurrency: 0`, `maxRecursionDepth: 3`, `maxRetries: 10`, `fallbackOn: any`, `approvalMode: yolo`. A scratch overlay with `maxConcurrency: 2, maxRecursionDepth: 1, eager: default, maxRetries: 2, fallbackOn: usage-limit, advisor.enabled: false, tools.approvalMode: write` was verified to override all seven via `omp config get`.
- **Recommendation** — per-pane `omp --model @m_flash --config <overlay> --cwd ... --session-dir ... --no-title --max-time 10m --approval-mode write --no-extensions --no-lsp --no-skills --no-rules --no-context-files --motion reduced --max-fps 15 @prompt.md`, with a bounds overlay (`advisor off`, `task.maxConcurrency 1–2`, `maxRecursionDepth 1`, `retry.maxRetries 2`, `fallbackOn usage-limit`) and staged waves of 4–6.

## Evidence

### Host capacity (`18:42:18 -03`, MEASURED)
```text
nproc=32; lscpu: AMD Ryzen 9 9950X, 16 cores/socket, 2 threads/core; taskset affinity 0-31
free -m: Mem total 30978 used 12947 avail 18030; Swap total 30979 used 4239 free 26739
uptime: load average 11.77, 8.46, 8.49 (other recon waves active)
ulimit -u 122865; -n 524288; -s 8192; /proc/sys/kernel/pid_max 4194304
systemctl --user show user.slice: MemoryMax=infinity MemoryHigh=infinity TasksMax=infinity CPUQuotaPerSecUSec=infinity
cgroup: memory.max=max, pids.max=max; /proc/pressure/memory some avg10=0.75 full avg10=0.75
sysctl: vm.overcommit_memory=0, vm.overcommit_ratio=50, vm.swappiness=100
df -h: /fast 648G avail, /home 532G avail
earlyoom 1.9.0: args `-r 3600 --avoid '(Hyprland|Xwayland|sddm|init|systemd|sshd|pipewire|wireplumber|waybar)' --prefer '(java|node|chromium|python3?)'`
  → no -m/-s flags, so defaults -m 10% available mem AND -s 10% free swap (both must trip; omp is neither avoided nor preferred)
```
OMP processes at 18:42 (MEASURED `ps -C omp -o pid,nlwp,rss,pcpu,etime`):
```text
106282 nlwp=236 rss=3108656KB (~3.03GiB) cpu=26.6% etime=01:11:18 cwd=ufotmux
181531 nlwp=151 rss=1395320KB (~1.36GiB) cpu=23.4% etime=59:13
  5554 nlwp=148 rss=1257636KB (~1.23GiB) cpu=8.0%  etime=01:56:56
 55419 nlwp=127 rss=1029812KB (~1.00GiB) cpu=92.2% etime=01:27:53
 80732 nlwp=145 rss= 917488KB (~0.90GiB) cpu=13.7% etime=01:22:40
total omp-related: 20 procs, 8395.1 MiB RSS (main 7534.1, daemon 133.0, js_eval 559.1, python 169.0)
```
Other consumers at snapshot: ovnfs 109.5 MiB, Hyprland 103.9 MiB, tsc LSP 103.2 MiB, Chromium renderers ~70–220 MiB.

### Per-pane probes (MEASURED; isolated tmux `-L showcase31-probe -f /dev/null`, 360×72 window)
```text
interactive TUI lean (--model @m_flash --config <substrate overlay> --no-session --no-title --no-skills --no-rules --no-context-files --no-extensions --no-lsp --cwd ufotmux):
  t+4s rss=360MiB nlwp=119; t+7s rss=360MiB; no children
interactive TUI host-default discovery (only --model/--config/--no-session/--no-title/--cwd):
  t+4s rss=384MiB nlwp=131; t+7s rss=384MiB
RPC probe: lean ready_ms=393 tree_rss=316.6MiB (main 257.7 + bun helper 30.0 + python omp-mistral-key 28.8)
           default ready_ms=541 rss=333.0MiB; --no-tools --offline ready_ms=272 rss=269.5MiB
```
- MEASURED stderr on default discovery: `Failed to load extension ~/.omp/agent/extensions/vibe-acp-fallback.ts: ENOENT ...` (one noise line per pane; `--no-extensions` avoids it and avoids loading global plugin tools such as opdomp's 10 essential tools ≈6.6K tokens/request per docs/recon/26).
- INFERENCE: interactive TUI at idle is ~360–384 MiB; add ~30–100 MiB when helper processes start, and budget ~0.5–1.5 GiB per pane during bounded active turns; observed long-lived sessions reach 0.90–3.03 GiB.

### Config blocks (SOURCE `~/.omp/agent/config.yml`; values confirmed via `omp config get`, MEASURED)
- `modelRoles` (:99–127): `default`/`smol`/`m_flash` = `amr-max/deepseek-v4.1-flash-1214:max` (:102,:103,:107); `m_strong` = `anthropic/claude-opus-5-5:medium` (:110); `m_fre` = local llama.cpp (:106); 18 named roles total.
- `task` (:129–150): `maxConcurrency: 0` (:130, unlimited); `maxRecursionDepth: 3` (:131); `agentSoftRequestBudget.task: 2000` (:132–133); `agentModelOverrides` (:134–148: `task`→opus-5.5:medium, `planner`/`critic`→`@m_strong`, 11 other roles→`@m_flash`); `eager: always` (:149, enum `default|preferred|always`, `task/settings.ts:249-253`); `perCallModel: off` (:150).
- `retry` (:151–239): `modelFallback: true` (:152); 23 selector chains (:153–237), e.g. `amr-max/deepseek-v4.1-flash-1214` → 5 hops `amr-pro, mistral, commandcode, opencode-go, mistral-vibe` (:161–166); `m_flash` → 4 hops `amr-pro, commandcode, mistral-vibe, opencode-go` (:211–215); `maxRetries: 10` (:238); `fallbackOn: any` (:239; enum `any|usage-limit|except-usage-limit`, `settings.ts:785-815`).
- Other: `extendedContext: true` (:2); `enabledModels` 95 entries (:4–98); `dev.autoqaConsent: granted` (:241); `tools.approvalMode: yolo` (:243; docs/settings.md:632); `async.maxJobs: 450` (:247; docs default 100); `update.auto: false` (:258).
- Substrate overlay `/fast/scratch/ufo-rsi-20261218/substrate/config/mission-nightcall.yml` (15 lines, 794 B): `extendedContext: true`, `advisor.enabled: true`, `task.maxConcurrency: 0`, `retry: {modelFallback: true, waitForUsageReset: false, usageAwareFallback: false, fallbackRevertPolicy: never}`. Its comment (:7–9) says the dispatcher projects `maxConcurrentL2` from `config/ufo.json` into each L1's served snapshot as `task.maxConcurrency`; raw `--config` launch gets `0`.
- `config/ufo.json` (SOURCE): `layouts` 16:9 3×5 (:58–59), 21:9 3×6 (:62–63); `windowPaneCeiling: 18` (:67); `heartbeatIntervalMs: 30000` (:68); `globalRunnerCeiling: 1056` (:74); `maxConcurrentL1: 18` (:75); `maxConcurrentL2: 8` (:76); `missionFormat.configPath: config/mission-nightcall.yml` (:80); `l1Alias: m_strong` (:82); `swarm.rampBatchSize: 5`, `rampIntervalMs: 700` (:87–88).
- `advisor.enabled` default false, description "Pair a second model (assigned to the 'advisor' role) that passively reviews each turn and injects notes" (`oh-my-pi/packages/coding-agent/src/advisor/settings.ts:13-23`); global `modelRoles` has no `advisor`/`slow` key, so docs/settings.md:482 says it falls back to slow-role/built-in priorities → extra model calls per turn.

### 18-pane projection (INFERENCE from measured numbers; current MemAvailable 18.0 GiB)
| per-pane shape | per-pane RSS | 18× | vs 18.0 GiB avail |
|---|---|---|---|
| fresh idle (measured) | 0.36–0.38 GiB | 6.5–6.9 GiB | fits, ~11 GiB left |
| bounded active budget | ~1.0 GiB | 18.0 GiB | exhausts avail; 12.9+18 > 30.2 GiB RAM → swap |
| long-lived observed (median 1.23, range 0.90–3.03) | 0.90–3.03 GiB | 16.2–54.5 GiB | swap/OOM risk |
CPU: 18 active × ~0.5–1.0 core = 9–18 of 32 logical CPUs on top of load 11.77; threads 18 × 119–236 = 2,142–4,248 (vs ulimit 122,865, fine). earlyoom only acts when available mem <~3 GiB AND free swap <~3 GiB; it prefers killing node/chromium/python, omp is not protected.

## Recommended safe launch settings

1. **Stage launch**: 4–6 panes per wave (3 waves for 18), 2–5 s stagger between panes; after each wave sample `free -m` and `ps -C omp -o rss=`; pause if MemAvailable < 6–8 GiB. Run all 18 simultaneously only if panes are idle/fresh and prompts are bounded.
2. **Bounds overlay** (layer after substrate overlay; `--config` is repeatable, last wins; keys verified via `omp config get`):
```yaml
advisor:
  enabled: false        # substrate overlay turns it on -> extra reviewer model call/turn
task:
  maxConcurrency: 1     # 0 = unlimited; global default 32
  maxRecursionDepth: 1  # global 3
  eager: default        # global always; avoids subagent fan-out pressure
retry:
  maxRetries: 2         # global 10; 18 panes x 10 retries x 4-5 hops can amplify AMR errors
  fallbackOn: usage-limit  # global any (values: any|usage-limit|except-usage-limit)
  modelFallback: true
  waitForUsageReset: false
  usageAwareFallback: false
  fallbackRevertPolicy: never
tools:
  approvalMode: write   # global yolo; or pass --approval-mode always-ask-cached
```
3. **Per-pane command** (interactive TUI; flags all present in `omp --help`, v19.8.2):
```bash
omp --model @m_flash \
  --config /fast/scratch/ufo-rsi-20261218/substrate/config/mission-nightcall.yml \
  --config /path/to/showcase-bounds.yml \
  --cwd /home/vgpnk/Projects/ufotmux \
  --session-dir /fast/scratch/ufotmux/showcase-sessions/pane-<N> \
  --no-title --max-time 10m --max-cost 0.50 --warn-cost 0.25 \
  --approval-mode write \
  --no-extensions --no-lsp --no-skills --no-rules --no-context-files \
  --motion reduced --max-fps 15 \
  @prompt.md
```
   - Use `--no-session` instead of `--session-dir` if panes should be ephemeral; keep `--max-time` as the real wall bound (`--max-cost` may not trip because AMR model row reports cost 0).
   - If the showcase needs opdomp/rosebutton tools, drop `--no-extensions` and pass an explicit `--tools <allowlist>` (or keep extensions but accept ~6.6K extra tokens/request from opdomp per docs/recon/26).
   - `@m_strong` (`anthropic/claude-opus-5-5:medium`) is the other role alias; `@m_flash` verified = `amr-max/deepseek-v4.1-flash-1214`.
4. **Overlay path**: either copy/create `config/mission-nightcall.yml` in the repo (not present now; outside this lane) or reference the substrate absolute path; relative `--config` resolves against launch cwd and exits 1 when missing.
5. **Do not** launch `omp -p` unbounded or let 18 panes inherit `task.maxConcurrency: 0` + `eager: always` + `approvalMode: yolo` + `maxRetries: 10` — that combination allows unbounded subagent/retry/tool fan-out per pane.

## Remaining unknowns

- Interactive TUI RSS after a real model turn (paid AMR call) was not measured; active estimate rests on the 5 existing live sessions (0.90–3.03 GiB).
- Whether `--max-cost` actually enforces AMR spend is unverified because `get_state` reports input/output cost 0 for the `amr-max` model row.
- Whether another lane/Main will add `config/mission-nightcall.yml` to the ufotmux repo (or if panes should point at the substrate path) is outside this read-only lane.
- earlyoom behavior under 18 active panes was not stress-tested (deliberately no bulk spawning).
