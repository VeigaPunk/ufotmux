# ShowcaseRecon23 — bettermux autoresearch evidence (summary.json, checks, live-run CLI)

Read-only recon of `/home/vgpnk/Projects/rosebutton-agent/autoresearch/{README.md,drive.ts,make-repo.sh}`
and existing run `/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/`. No sibling/substrate edits,
no tmux, no network. Scratch: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon23` (empty). LSP status:
`typescript-native` configured, not started; source locations below are direct reads.

## Observed run (`colour-20261218-2`) — MEASURED

- `summary.json` 1450 B, `summary.txt` 658 B, `rpc-events.jsonl` 21,745,967 B (2,654 lines),
  `rpc-stderr.log` 0 B, DB at `<out>/db/run-2026-12-18T21-24-09-687Z/--...-colour-20261218-2--.db`.
- outcome=`capped`, exit code of driver would be 0; `ompExitCode=0`; `promptStatus=completed`;
  `promptCompleted=true`; `wallSeconds=171.3`; `iterations=2`, `maxIterations=2`, `segment=0`,
  `loggedInSegment=2`, `capped=true`; `notices=["extension UI request: setWidget"]`; `stderrTail=""`.
- metric=`colour_us_per_colour`, direction=`lower`, kind=`colour`, model=`@m_flash`,
  branch=`autoresearch/optimize-the-colour-benchmark-colour-us-per-colo-20261218`.
- `baselineCommit=124797e981e369c55d7b1f1e21a9c853c81c3f69`, `baselineRunId=1`, `baselineMetric=49.5`;
  `bestRunId=2`, `bestMetric=35.36` (improvement 14.14 µs/colour, 28.57%).
- runs[]: `#1 keep 49.5 commit 124797e9…`, `#2 keep 35.36 commit 3f8f117e…`; both
  `guardFailed=false, auditFailed=false, auditFailures=[]`.
- `guardFailedEver=false`, `auditFailedEver=false`, `outsideScope=[]`.

Observed `summary.json` top-level keys (28, order preserved from `drive.ts:601-630`):
`kind`(string), `metric`(string), `direction`("lower"|"higher"), `model`(string), `branch`(string),
`iterations`(number, requested), `maxIterations`(number|null, DB session), `segment`(number),
`loggedInSegment`(number), `baselineCommit`(string|null), `baselineMetric`(number|null),
`baselineRunId`(number|null), `runs`(array), `bestMetric`(number|null), `bestRunId`(number|null),
`capped`(boolean), `guardFailedEver`(boolean), `auditFailedEver`(boolean), `outsideScope`(string[]),
`wallSeconds`(number, 1 decimal), `outcome`(string), `ompExitCode`(number), `dbPath`(string|null),
`outDir`(string), `notices`(string[]), `promptStatus`(string|null), `promptCompleted`(boolean),
`stderrTail`(string, last 2000 chars collapsed).
Each `runs[]` entry (7 fields, `summary.ts:41-49`): `id`, `status`, `metric`(number|null), `commit`(string|null),
`guardFailed`, `auditFailed`, `auditFailures`(string[]).

## Evidence checks (derived from `drive.ts`/`summary.ts`, applied to this run) — SOURCE + MEASURED

| Check | Rule / source | Observed |
|---|---|---|
| outcome | `outcome` in `capped\|settled`; only these exit 0 (`drive.ts:576-597`) | `capped` PASS |
| ompExitCode | `=== 0` (`drive.ts:488,623`); NOT sufficient alone (`colour-20261218-1` has `ompExitCode:0`, `outcome:"timeout"`, `promptStatus:"aborted"`, `wallSeconds:303.3`) | `0` PASS |
| prompt | `promptStatus === "completed" && promptCompleted === true` (`drive.ts:573`) | `completed/true` PASS |
| guard/audit | `guardFailedEver === false && auditFailedEver === false` (`drive.ts:570-571`; `summary.ts:95-160`) | `false/false` PASS |
| outsideScope | array, length 0 (`drive.ts:559-569`); actually `scopeViolations`: paths outside `work` OR hitting `offLimits`, not just scope deviations | `[]` PASS |
| metrics | finite `baselineMetric`/`bestMetric`; improved = `best < baseline` for lower (lead brief; `summary.ts:134-166`) | 49.5→35.36 PASS |
| commits | per-run `runs[].commit`; changed paths in baseline..HEAD all under `work/` | 1 commit, 4 paths, all `work/` PASS |

Commit evidence (MEASURED): `git -C <run-repo> log --format= --name-only --no-renames <baselineCommit>..HEAD`
→ exactly 1 commit `3f8f117e` on top of `main` `124797e9`; modifies
`work/color/{convert,css,index,numeric}.js` (4 files, +122/-17); non-`work` diff empty; status clean.
Pitfall: `summary.json` stores commit hashes but no changed-path list, and no `maxSeconds`; a consumer must
run `git log` itself (or accept injected `commits[]`) to prove `work/` containment.

DB audit evidence (MEASURED via `sqlite3` on the run DB): 2 `runs` rows, both `status=keep`, `exit_code=0`,
`timed_out=0`, `metric=parsed_primary` (`49.5`, `35.36`), `parsed_metrics_json` matches primary,
`scope_deviations_json=[]`, `flagged=0`; `log_path` under dbDir with `benchmark.log` containing
`METRIC colour_us_per_colour=49.50` / `=35.36`. Session row: `max_iterations=2`, `primary_metric=colour_us_per_colour`,
`direction=lower`, `scope_paths_json=["work"]`, `off_limits_json` = 6 entries. No `GUARD FAIL` / `999999`.

## Exact CLI invocation (SOURCE + MEASURED)

1. Build disposable repo (target must be missing or empty; needs `bun`, `git`, `bwrap`; `make-repo.sh:22-35`):
   ```sh
   bash /home/vgpnk/Projects/rosebutton-agent/autoresearch/make-repo.sh \
     /fast/scratch/ufotmux/autoresearch-runs/<name> colour
   ```
   Copies `templates/colour/`, then `RB_XXT_DIR` (default `/home/vgpnk/Projects/rosebuttonxxt/src/color`)
   → `work/color` (`make-repo.sh:54-57`); decode instead copies `RB_ROSEBUTTON_DIR` default
   `/home/vgpnk/Projects/rosebutton` (`src/capture/hid/{dualsense,crc32}.ts`, `src/core/schema.ts`).
   Runs `gen-golden.ts`, positive substrate check, negative goldens / per-round 2 & 3 tamper checks
   (`GUARD FAIL` + one `METRIC <metric>=999999` + exit 1), then commits baseline on `main`
   (`make-repo.sh:69-151`). Failure leaves target uncommitted.
2. Run loop (README:120; `drive.ts:75-112,236-253`):
   ```sh
   cd /home/vgpnk/Projects/rosebutton-agent
   bun autoresearch/drive.ts /fast/scratch/ufotmux/autoresearch-runs/<name> \
     --model @m_flash --iterations 2 --max-seconds 300
   ```
   Flags: `--model` required; `--iterations` positive int, **counts baseline** (`2` = baseline + 1 experiment);
   `--max-seconds` default 600; `--out` default `<dir>/autoresearch-out` (must be git-ignored if inside
   repo; generated `.gitignore` is `autoresearch-out/`). Existing run 2 `outDir` is the default path, so
   `--out` was omitted. Absolute script path resolves imports from any cwd (MEASURED usage rc=2 from scratch:
   `drive: exactly one <dir> argument is required`; full run from another cwd is INFERENCE).
   Driver spawns `omp --mode rpc … --model … --max-time <max-seconds>` with `OMP_AUTORESEARCH_DB_DIR=<out>/db/run-<ts>`
   (`drive.ts:236-253`). Run 1 (`colour-20261218-1`) `wallSeconds=303.3`, `outcome=timeout`, `ompExitCode=0`
   implies `--max-seconds 300` was used there (INFERENCE; summary omits it). Keep margin: wall ≥ max-seconds
   forces `timeout` even if capped (`drive.ts:574`).
3. After a live run, inspect evidence:
   ```sh
   jq . /fast/scratch/ufotmux/autoresearch-runs/<name>/autoresearch-out/summary.json
   git -C /fast/scratch/ufotmux/autoresearch-runs/<name> log --format=%H --name-only \
     "$(jq -r .baselineCommit …/summary.json)"..HEAD
   sqlite3 <dbPath> 'select id,status,exit_code,timed_out,metric,parsed_primary,parsed_metrics_json,commit_hash,scope_deviations_json,log_path from runs order by id;'
   ```
   BetterMUX contract `src/contracts.ts:297-310` (`AutoresearchSummary`) expects `outcome`, `ompExitCode`,
   `promptStatus`, `promptCompleted`, `guardFailedEver`, `auditFailedEver`, `outsideScope`, `baselineMetric`,
   `bestMetric`. Note: as of recon, main checkout has no `src/autoresearch/` or `scripts/verify-autoresearch.ts`
   (only worktree base `contracts.ts`/`paths.ts`), so the lead's proposed verifier CLI is not yet runnable.

## Pitfalls / integration constraints

- **exit 0 ≠ clean**: scope/off-limits violations set `guardFailedEver:true` and populate `outsideScope`,
  but not `auditFailedEver`; `outcome` can still be `capped` with exit 0 (`drive.ts:570-597`,
  `recon/18-autoresearch-harness.md:14`). Consumer must check both flags and `outsideScope.length===0`.
- `outsideScope` is computed from `git log initialCommit..HEAD` + dirty status + OMP `scopeDeviations`,
  and also includes off-limits hits inside `work/`; it does not independently prove per-run `runs[].commit`
  history if you only read the JSON.
- `--iterations` cap is per segment; `--iterations 1` records only baseline; `--iterations 2` = baseline+1.
  `summary.json` `iterations` is requested; `maxIterations` is from DB session.
- Cross-run metric baselines are not comparable (`colour-20261218-1` baseline 21.24 vs run 2 49.5); improvement
  must be checked within one summary (`best` vs `baseline`, direction-aware).
- `make-repo.sh` colour source is live `rosebuttonxxt/src/color`; decode source includes
  `rosebutton/src/core/schema.ts` (reportedly zeroed in the shared worktree — verify before decode runs).
- Driver sets fresh DB dir per invocation and truncates `rpc-events.jsonl`/`rpc-stderr.log` on reused `--out`.

## Remaining unknowns

- Exact live invocation of `colour-20261218-2` (cwd, env `TMPDIR`, `--max-seconds` value) is not recorded in
  `summary.json` or artifacts; `--out` omission, model, iterations proven by values, `--max-seconds 300` inferred.
- No live decode/colour loop was re-run (read-only lane, paid model/network avoided).
