# UFO Sighting Wall — Evidence

Grades: **[MEASURED]** executed and observed on this host; **[SOURCE]** cited file/line or config/recon text; **[INFERENCE]** derived, not directly exercised. Date: 2026-12-18.
Host tools: bun 1.4.4 (`/home/vgpnk/.local/bin/bun`), tmux 3.8. Implementation under test: `/fast/scratch/ufotmux/showcase/ufo` (`scripts/ufo-sighting.mjs`, `scripts/ufo-sighting-lib/*.mjs`, `config/ufo.json`). Verifier: `scripts/verify-wall.ts` (unchanged). Recon inputs: `/fast/scratch/ufotmux/instances/inst-15/recon/{wall-mechanics,geometry-capacity,socket-preflight}.md`. File:line references without a repo prefix denote the implementation under test.

## 1. Axis scope

- **Wall mechanics** on session `ufo_sighting:1`: `open`, `launch`, `register`, `steer`, `peek`, `status`, `complete` (including `--dry-run`), `remove`. [SOURCE] `ufo-sighting.mjs:4481-4775`; verbs at `:2837` (open), `:3010` (status), `:3410` (complete), `:3592` (steer), `:3625` (peek), `:4117` (register).
- **Layout**: 21:9 = 3 rows x 6 columns = cap 18; 16:9 = 3 rows x 5 columns = cap 15; aspect boundary `37/18`. [SOURCE] `base.mjs:43`, `config/ufo.json:56-65`; `classifyGeometry` `:1201-1217`, `buildGridLayout` `:1244-1316`.
- **Capacity**: `windowPaneCeiling=18`, `dispatch.maxConcurrentL1=18`, `dispatch.globalRunnerCeiling=1056`; geometry cap 18 (21:9) or 15 (16:9); fleet window cap 18. [SOURCE] `config/ufo.json:56-76`, `ufo-sighting.mjs:2154-2201`.
- **tmux socket isolation**: `UFO_SIGHTING_TMUX_SOCKET` override with inherited `TMUX_TMPDIR`; private state under `UFO_SIGHTING_STATE_DIR`.
- **Interactive omp argv preflight**: production showcase argv accepted; headless, indirect, substrate-mismatch and cwd-mismatch dispatch refused.
- **Read-only live verification**: 18-instance showcase wall observed via `status --lite` (advisory cache off) and tmux/proc inspection; no mutating verb run against the live wall.
- **Repo config contract**: `config/ufo.json` sighting caps/layouts/session pinned by offline `tests/wall.test.ts`.

## 2. Reproducible commands and observed output

### 2.1 Verifier (isolated lifecycle + capacity + read-only live)

Command (exit 0, 17.15 s wall time) [MEASURED]:
```bash
/home/vgpnk/.local/bin/bun scripts/verify-wall.ts --scratch /fast/scratch/ufotmux/instances/inst-15/wall-tmp/verify --live --json
```
Summary [MEASURED]:
```json
{"schema":"bettermux-verify-wall-v1","impl":"/fast/scratch/ufotmux/showcase/ufo","live":true,"ok":true,"total":40,"failed":0}
```
Key `checks[].detail` values from the same run [MEASURED], long JSON tails trimmed (full report also written to `out/wall-verify.json`):
```text
wall-surface-contract        kind=sighting-surface-v1 digest=sha256:67858175f30 caps=18/18/1056 verbs=12 extras=3 errors=73
geometry-profiles            2560x1080={"profile":"21:9","rows":3,"maxColumns":6,"cap":18} 3440x1440 cap=18 1920x1080={"profile":"16:9","cap":15}
geometry-boundary            3700x1800=21:9 3699x1800=16:9 boundary=37/18
grid-21:9-18-panes           160x45 rows=6/6/6 widths=25-26 heights=14-15; 341x63+strip23 rows=6/6/6 tops=24,37,50
grid-rejections              19 panes -> CAP_EXCEEDED; narrow grid -> LAYOUT_TOO_SMALL
hatch-trigger                canonical triggers resolve to open; trailing text rejected
preflight-interactive-accepted substrate=omp argv=17 interactive
preflight-headless-rejected  -p/--print/--mode json/rpc-ui -> OK, OK, OK, OK
preflight-non-durable-rejected --no-session/--continue/bad resume -> OK, OK, OK, OK
preflight-indirect-rejected  bash -c/env/sh -c omp -> OK, OK, OK
preflight-guards             cwd mismatch/missing cwd/substrate mismatch/duplicate --cwd -> OK, OK, OK, OK
wall-open-hatch              status=attached hatch=open clients=1 profile=21:9 cap=18
wall-status-lite             status=attached hatch=open displayRefreshed=false l1ceiling=18 windowCap=18
socket-isolation             exists=true stateMode=700 manifestMode=600 invalidSocket=INVALID_TMUX_SOCKET: tmux socket override is invalid
wall-launch-interactive-omp  missionCount=1 pane=%0 number=1-of-1 status=attached
preflight-launch-refusal-no-row exit=2 code=HEADLESS_MISSION_REJECTED missionCount=1
wall-peek-launch-ready       peek observed OMP_READY from launched interactive omp pane
wall-steer-peek              steerCount=1 peekGOT=true logBytes=10 sha=9080421978a2 hashOnly=true manifestSteerCount=1
wall-register-idempotent     pane=%1 missionCount=2 repeatCount=2 readyB=true positions=OmpA:1-of-2,OmpB:2-of-2
overview-force-gate          beforeDashboard=false afterPanes=3 overview=80x8@0,0 missions=2
wall-complete-dry-run        dryRun=true rowStatus=running revision=12->12
wall-complete                completed=1 live=1 rowPhase=completed repeat=true
wall-remove                  removed=true live=0 completed=1
mechanics-cleanup            socketRemoved=true dirRemoved=true leftoverPids=none
capacity-production-l1-18    status=attached hatch=open missionCount=18 l1=18/18/0 19th=2/L1_CEILING_EXCEEDED/{"ceiling":18,"active":18,"headroom":0,"fleet":null} rows=6x6x6 gridOk=true
layout-21:9-3x6              panes=18 rows=6x6x6 rowWidths=12-13,12-13,12-13 rowHeights=7-7,7-7,6-6
capacity-21:9-cap-18         active=18/64 cap=18 19th=2/CAP_EXCEEDED/{"profile":"21:9","fleet":null,"cap":18}
capacity-16:9-cap-15         active=15 cap=15 16th=2/CAP_EXCEEDED/{"profile":"16:9","fleet":null,"cap":15}
capacity-fleet-windowPaneCeiling-18 alpha=18/18 default=0/15 19th=2/CAP_EXCEEDED/{"profile":"fleet","fleet":"alpha","cap":18}
```
All 40 checks passed, including the fixture cleanups and the four live checks in section 6.

### 2.2 Offline contract tests

```bash
bun test tests/wall.test.ts
```
Observed (exit 0) [MEASURED]:
```text
11 pass
0 fail
53 expect() calls
Ran 11 tests across 1 file. [11.00ms]
```
`tests/wall.test.ts` always asserts the repo `config/ufo.json` sighting contract (18-pane ceiling, L1 18, runner ceiling 1056, 21:9 3x6, 16:9 3x5, session `ufo_sighting`, window 1, `autoOpenWall` true). Impl-dependent tests dynamically import `/fast/scratch/ufotmux/showcase/ufo/scripts/ufo-sighting.mjs` and skip cleanly when that file is absent. They cover geometry classification/boundary, 3x6 grid layout (160x45 and the 83x62 + 23-row strip plan), CAP_EXCEEDED/LAYOUT_TOO_SMALL rejections, production 17-token omp preflight acceptance and typed refusals, and canonical trigger routing.

### 2.3 Read-only live snapshot

```bash
cd /fast/scratch/ufotmux/showcase/ufo && env -u TMUX -u TMUX_TMPDIR -u UFO_SIGHTING_TMUX_SOCKET \
  UFO_SIGHTING_STATE_DIR=/fast/scratch/ufotmux/showcase/ufo-state UFO_SIGHTING_STATUS_CACHE=off \
  /home/vgpnk/.local/share/fnm/aliases/default/bin/node scripts/ufo-sighting.mjs status --lite \
  | jq -c '{status,hatch,attachedClientCount,displayRefreshed,profile,capacity,missionCount,staleMissionCount,wallId,geometry:(.geometry|{profile,rows,maxColumns,cap,physicalWidth,physicalHeight,source}),l1:(.l1Missions|{ceiling,active,headroom}),runners:(.runners|{ceiling,reserved,observed,used,headroom}),windows}'
```
Observed (pipeline exit 0) [MEASURED]:
```json
{"status":"attached","hatch":"open","attachedClientCount":1,"displayRefreshed":false,"profile":"21:9","capacity":18,"missionCount":18,"staleMissionCount":0,"wallId":"e7d471d2-ee07-435a-a8ad-c2b4f6441828","geometry":{"profile":"21:9","rows":3,"maxColumns":6,"cap":18,"physicalWidth":3440,"physicalHeight":1440,"source":"override"},"l1":{"ceiling":18,"active":18,"headroom":0},"runners":{"ceiling":1056,"reserved":18,"observed":18,"used":18,"headroom":1038},"windows":[{"name":"fleet","fleet":null,"activeMissions":18,"capacity":18}]}
```
Read-only tmux summary commands and observed output summary [MEASURED] (pane rows summarized by top):
```bash
tmux list-windows -t ufo_sighting -F 'win=#{window_width}x#{window_height} name=#{window_name} panes=#{window_panes}'
tmux list-clients -t ufo_sighting -F 'client=#{client_name} #{client_width}x#{client_height} cell=#{client_cell_width}x#{client_cell_height} pid=#{client_pid} tty=#{client_tty}'
tmux list-panes -t ufo_sighting:1 -F '#{pane_id} idx=#{pane_index} #{pane_width}x#{pane_height} #{pane_left},#{pane_top} dead=#{pane_dead} ov=#{@ufo_overview}'
```
```text
win=83x62 name=fleet panes=19
client=/dev/pts/2 83x63 cell=10x22 pid=1271934 tty=/dev/pts/2
%1 idx=1 83x23 0,0 dead=0 ov=dashboard
row 24: %0,%2,%3,%4,%5,%6  13x17 at x=0,14,28,42,56,70 dead=0
row 42: %7,%8,%9,%10,%11,%12 13x6 at x=0,14,28,42,56,70 dead=0
row 49: %13,%14,%15,%16,%17,%18 13x12 at x=0,14,28,42,56,70 dead=0
```
These commands only read tmux/status state. Never use live-wall mutating verbs (`open`, `launch`, `register`, `steer`, `complete`, `remove`, full `status`, `reconcile`) for evidence gathering.

## 3. Measured mechanics (isolated fixture from the verifier)

- **Open / status**: `open --geometry 2560x1080` -> `status=attached`, `hatch=open`, `attachedClientCount=1`, `profile=21:9`, `capacity=18`, geometry cap 18/rows 3/maxColumns 6; `status --lite` -> `displayRefreshed=false`, L1 ceiling 18, window capacity 18. [MEASURED] checks `wall-open-hatch`, `wall-status-lite` (`scripts/verify-wall.ts:902`).
- **Socket isolation**: fixture socket exists at `$TMUX_TMPDIR/tmux-<uid>/<socket>` (`.../wall-tmp/verify/tmux-rt/tmux-1000/bv-...`), state dir mode `0700`, manifest mode `0600`; invalid socket `bad/sock` -> exit 2 `INVALID_TMUX_SOCKET` (`tmux socket override is invalid`). [MEASURED] `socket-isolation`.
- **Launch**: interactive `omp` launch accepted -> `missionCount=1`, `pane=%0`, `paneNumber=1-of-1`, status attached; headless launch (`--print`) -> exit 2 `HEADLESS_MISSION_REJECTED`, `missionCount` stays 1 (no mission row created). [MEASURED] `wall-launch-interactive-omp`, `preflight-launch-refusal-no-row`.
- **Peek**: launched pane observed `OMP_READY` via `peek --mission`. [MEASURED] `wall-peek-launch-ready`.
- **Steer**: `steer --text "hello wall"` -> `steerCount=1`, pane observed `OMP_GOT:hello wall`; `<stateDir>/steers/OmpA.jsonl` last entry has `source:"l0"`, `bytes:10`, `sha256:9080421978a2...` (= sha256 of the plaintext line), `via:"text"`, no plaintext stored (`hashOnly=true`); manifest row has `steerCount=1`, `lastSteerBytes=10`. [MEASURED] `wall-steer-peek` (`ufo-sighting.mjs:3592-3616`).
- **Register**: a foreign split pane `%1` registered as `OmpB` -> `missionCount=2`, positions `OmpA:1-of-2,OmpB:2-of-2`; repeating the identical register is idempotent -> `repeatCount=2`, pane ready. [MEASURED] `wall-register-idempotent`.
- **Overview gating**: with `UFO_SIGHTING_TMUX_SOCKET` set and no force, no dashboard pane; `UFO_SIGHTING_OVERVIEW_FORCE=1` full status creates dashboard at `80x8@0,0` with 2 mission panes below it (3 panes total). [MEASURED] `overview-force-gate`.
- **Typed errors**: multiline steer -> `INVALID_STEER_TEXT`; missing mission peek -> `MISSION_NOT_FOUND`. [MEASURED] `wall-typed-errors`.
- **Complete / remove**: `complete --dry-run` -> `dryRun=true`, row status remains `running`, `registryRevision` unchanged `12->12`; real `complete --note done` -> `completedMissionCount=1`, `missionCount=1`, row `phase=completed`; repeat complete -> `alreadyCompleted=true`; `remove OmpB` -> `removed=true`, `missionCount=0`, `completedMissionCount=1`. [MEASURED] `wall-complete-dry-run`, `wall-complete`, `wall-remove`.
- **Cleanup**: every fixture closes with `socketRemoved=true`, `dirRemoved=true`, `leftoverPids=none`. [MEASURED] `mechanics-cleanup`, `ceiling18-cleanup`, `cap219-cleanup`, `cap169-cleanup`, `fleet-cleanup`.

## 4. Capacity boundaries

- **Production config, isolated 18x 21:9**: 18 launches succeed, `status` is `attached`/`hatch=open`/`missionCount=18`/`capacity=18`/`profile=21:9`, `l1=18/18/0`, window capacity 18; 19th launch exits 2 with `L1_CEILING_EXCEEDED` and details `{"ceiling":18,"active":18,"headroom":0,"fleet":null}`; pane grid rows `6x6x6`, `gridOk=true`; manifest has 18 running missions. [MEASURED] verifier check `capacity-production-l1-18`:
  ```text
  capacity-production-l1-18 | true | status=attached hatch=open missionCount=18 l1=18/18/0 19th=2/L1_CEILING_EXCEEDED/{"ceiling":18,"active":18,"headroom":0,"fleet":null} rows=6x6x6 gridOk=true
  ```
  In the attached fixture, 18 panes laid out as a 3x6 grid: row widths 12-13, row heights 7/7/6 (matching the 80x24 layout plan in recon `geometry-capacity.md` §2). [MEASURED] `layout-21:9-3x6`.
- **Raised-L1 scratch copy (`maxConcurrentL1=64`, all else unchanged)** exposes the gates behind L1:
  - 21:9: 18 launches succeed, 19th exits 2 `CAP_EXCEEDED` `{"profile":"21:9","fleet":null,"cap":18}` (`active=18/64`, `cap=18`). [MEASURED] `capacity-21:9-cap-18`.
  - 16:9: 15 launches succeed, 16th exits 2 `CAP_EXCEEDED` `{"profile":"16:9","fleet":null,"cap":15}` (`active=15`, `cap=15`). [MEASURED] `capacity-16:9-cap-15`.
  - Fleet window `alpha`: 18 launches succeed (alpha 18/18, default window 0/15), 19th exits 2 `CAP_EXCEEDED` `{"profile":"fleet","fleet":"alpha","cap":18}` (`windowPaneCeiling`). [MEASURED] `capacity-fleet-windowPaneCeiling-18`.
- **Gate order**: L1 ceiling -> window/layout capacity -> runner ceiling. [SOURCE] `ufo-sighting.mjs:2361-2369` (`assertL1Capacity`, `assertCapacity`, `parseRunnerReservation`, `assertRunnerCapacity`), also register/twin/resume `:4073-4076`; `windowPaneCapacity` (fleet 18) / `l1MissionCapacity` `:2154-2173`; recon `geometry-capacity.md` §3, §5 (production 19th hits L1 first; raising only L1 exposes CAP_EXCEEDED cap 18).

## 5. Socket and preflight specifics (recon-backed)

- **Socket override**: `UFO_SIGHTING_TMUX_SOCKET` falsy -> no `-L`; otherwise must match `^[A-Za-z0-9_.-]{1,80}$` or `fail("INVALID_TMUX_SOCKET", ...)` before any tmux call. [SOURCE] `ufo-sighting.mjs:790-795`; shim `scripts/ufo-sighting:26-35` (same regex, plain stderr `invalid tmux socket override`, exit 2).
- **TMUX_TMPDIR**: inherited unchanged by tmux (`runTmux` passes env, adds no `-f /dev/null`); socket lands at `$TMUX_TMPDIR/tmux-$(id -u)/<socket>`. tmux 3.8 UNIX socket path limit is 107 bytes: 107 succeeded, 108 failed `TMUX_ERROR` `File name too long`. [MEASURED] recon `socket-preflight.md` §1 (`geo`/`spa` probes); [SOURCE] `ufo-sighting.mjs:798-815`.
- **Attach shim**: `UFO_SIGHTING_ATTACH=1` with zero args attaches via `tmux -L <sock> attach-session -d -t ufo_sighting:1`; with args it routes to the module; direct module invocation with the marker and no args -> `INVALID_ATTACH_ROUTE`. [MEASURED]/[SOURCE] recon `socket-preflight.md` §2.
- **Overview force**: dashboard pane is suppressed whenever `UFO_SIGHTING_TMUX_SOCKET` is set unless `UFO_SIGHTING_OVERVIEW_FORCE === "1"` (exact string; `true`/other values do not enable it). [SOURCE] `ufo-sighting.mjs:1673-1674`; [MEASURED] recon §2 and verifier `overview-force-gate`.
- **State / status cache**: `UFO_SIGHTING_STATE_DIR` override resolves to an absolute path (relative resolves against cwd; empty falls back to `<ROOT>/.ufo/sighting`), dir repaired to `0700`, manifest `0600`; explicit override may live outside `ROOT`. `status --lite` still calls `ensureStateDirectory` and writes the advisory status cache unless `UFO_SIGHTING_STATUS_CACHE=off` (used for the read-only live snapshot). [SOURCE] `base.mjs:316-319`, `:447-519`; [MEASURED] recon `socket-preflight.md` §2.
- **OMP preflight** (`preflightArgvDispatch`, `argv.mjs:455-510`; `parseOmpArgv`, `:280-373`):
  - rejects `-p`, `--print`, `--mode json|rpc|rpc-ui` -> `HEADLESS_MISSION_REJECTED`;
  - rejects `--no-session`, `-c`, `--continue` -> `INVALID_OMP_DISPATCH`;
  - rejects indirect OMP (`bash -c "omp ..."`, `env omp ...`, `-S`, other shells) -> `INDIRECT_OMP_DISPATCH`;
  - rejects substrate mismatch: `omp` executable with non-`omp` substrate -> `OMP_SUBSTRATE_MISMATCH`; `substrate:"opencode"` with `omp` argv -> `OPENCODE_SUBSTRATE_MISMATCH`;
  - rejects `--cwd` mismatch -> `OMP_RESUME_MISMATCH`; missing/non-directory mission cwd -> `INVALID_CWD`.
  [MEASURED] verifier `preflight-*` checks + `tests/wall.test.ts`; [SOURCE] `argv.mjs:280-373,455-510`.
- **Register**: preflights the supplied command argv but never executes it; pane must be live, in `ufo_sighting:1`, not the overview pane; exact repeat `(runId,sessionId,paneId)` is idempotent; capacity gates apply. [SOURCE] `ufo-sighting.mjs:4117-4229`, recon `wall-mechanics.md` §Verb mechanics; [MEASURED] `wall-register-idempotent`.
- **Production argv**: 17-token interactive showcase argv (`omp --cwd <canonical> --session-dir <path> --no-title --no-lsp --motion reduced --max-fps 15 --model @m_flash --config <a> --config <b>`) is accepted unchanged, returning `substrate:"omp"`, `nativeSessionId:null`. [MEASURED] verifier `preflight-interactive-accepted` (`argv=17`) and `tests/wall.test.ts`.

## 6. Live 18-instance showcase verification (read-only)

All observations here are read-only: manifest read, `status --lite` with `UFO_SIGHTING_STATUS_CACHE=off`, `tmux list-*`, `/proc` child inspection in `scripts/verify-wall.ts --live`, and the offline `tests/wall.test.ts`. No `open`/`launch`/`register`/`steer`/`complete`/`remove`/full `status`/`reconcile` was invoked on the shared showcase wall, and the manifest stayed at `registryRevision=149`, mtime `2026-12-18 18:54:31` across the verification.

- **Manifest**: `/fast/scratch/ufotmux/showcase/ufo-state/manifest.json` has `wallId=e7d471d2-ee07-435a-a8ad-c2b4f6441828`, profile `21:9`, geometry `3440x1440` `source:"override"` cap 18, 18 missions all `status:"running"`, 18 unique pane ids `%0,%2..%18`. [MEASURED]
- **Status --lite**: `attached`, `hatch:"open"`, `attachedClientCount:1`, `capacity:18`, `missionCount:18`, `staleMissionCount:0`, `l1 18/18/0`, runners `18/1056` (headroom 1038), `displayRefreshed:false`. [MEASURED]
- **tmux layout**: window `83x62` (`fleet`), 19 panes = 1 overview strip (`%1`, `83x23@0,0`, `@ufo_overview=dashboard`) + 18 mission panes in a 3x6 grid (6 panes per row, 13 columns wide); one attached client `/dev/pts/2` (`83x63`, cell `10x22`); 18 mission pane ttys are `/dev/pts/*` (19 panes including overview). [MEASURED]
- **Processes**: each of 18 mission panes has a direct `omp` child whose argv exactly equals the manifest `dispatch.argv` (`exactOmpArgv=18/18`, `paneIdMatch=true`, `ttyPanes=18/18`, `interactiveArgv=18/18`, `failures=none`); all 18 manifest argv preflight cleanly (`accepted=18/18 errors=none`). [MEASURED] verifier checks `live-wall-status`, `live-walled-18-pane-grid`, `live-walled-18-omp-processes`, `live-walled-preflight-18`.

## 7. Honest gaps and limits

- **Live row drift unresolved**: the live window was resized to `83x62` and its observed mission rows are uneven: heights `17/6/12` at tops `24/42/49`. A fresh isolated 18-pane grid is balanced (`layout-21:9-3x6` 6x6x6; recon scratch reproduction 13x12@y24, 13x12@y37, 13x11@y50), and `buildGridLayout` for `83x62` with a 23-row strip plans rowCounts `[6,6,6]`, cell heights `12/12/12` (visible `12/12/11`), tops `24/37/50`. [MEASURED] section 2.3 and `tests/wall.test.ts`; exact live drift trigger was not reproduced and is **[INFERENCE]** (likely a later tmux reflow/resize not followed by `applyLayout`; live tmux does not retain layout history).
- **No-geometry default**: a fresh wall without `--geometry` defaults to 16:9, cap 15 (15 launches succeed, 16th fails `CAP_EXCEEDED {profile:"16:9",cap:15}` even with L1 headroom); the verifier reproduces cap 15 with explicit `--geometry 1920x1080`. Pass `--geometry 3440x1440` (or `2560x1080`) on the first launch/open to pin 21:9 cap 18. [MEASURED] recon `geometry-capacity.md` §5, verifier `capacity-16:9-cap-15`; [SOURCE] `geometry-capacity.md` §3, `ufo-sighting.mjs:2035-2063`.
- **`status --lite` side effects**: even `--lite` creates the state directory (`0700`) and writes the advisory cache unless `UFO_SIGHTING_STATUS_CACHE=off`. [MEASURED]/[SOURCE] recon `wall-mechanics.md`, `socket-preflight.md` §2 (`base.mjs:447-519`).
- **Surface declaration gap**: `surface --json` `complete.flags` omits `--dry-run` even though the CLI accepts it (`main` 4713-4722) and behavior is measured (`revision 12->12`). [SOURCE]/[MEASURED] recon `wall-mechanics.md` §CLI argv & output contract.
- **Alternate-screen peek**: `capture-pane -S` on an alternate-screen pane returns only visible rows regardless of `--lines` (synthetic probe: 43 lines for both `--lines 5` and `80`; no scrollback). [MEASURED] recon `wall-mechanics.md` §Pitfalls #4.
- **Completion retention**: `complete` prunes `<ROOT>/.ufo/sessions/<runId>`, not showcase session dirs under `ufo-state/sessions/inst-*`; retention returned `{pruned:[],kept:[],bytesFreed:0}` in recon. [MEASURED]/[SOURCE] recon `wall-mechanics.md` §Verb mechanics (`ufo-sighting.mjs:3307-3377`).
- **No live mutation tested**: steer/complete/remove success paths were measured only on isolated fixtures, never on the 18 shared showcase panes. Live 18-instance evidence is limited to status/manifest/tmux/proc read-only inspection.
