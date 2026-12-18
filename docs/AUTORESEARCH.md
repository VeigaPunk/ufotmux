# Autoresearch verification (recursive self-improvement)

`bettermux` does not reimplement the optimization loop. It wraps the
`rosebutton-agent` autoresearch harness in a bounded run + fail-closed evidence
check, because a zero exit code alone does **not** prove a clean improvement.

Evidence grades: **MEASURED** (command + observed output), **SOURCE** (file/line), **INFERENCE**
(marked). The per-claim ledger and honest limits are in `docs/EVIDENCE.md`; current measured
corrections are noted inline below (fresh colour run 171.3 s; offline verdict failure exits 1;
the loop creates missing parent directories; wrapper default 300 s vs drive default 600 s;
rosebutton is clean at `f1ff264`).

## What the loop does

1. `rosebutton-agent/autoresearch/make-repo.sh <repoDir> <decode|colour>` builds a
   disposable Git repository in scratch (`main` baseline commit). It copies the
   frozen benchmark template (`autoresearch.sh`, `bench/`, `golden/`,
   `autoresearch.meta.json`, `README.md`, `.gitignore`) and vendors the editable
   sources under `work/` from `RB_ROSEBUTTON_DIR` or `RB_XXT_DIR`. It then runs
   golden generation and negative self-checks (wrong golden / tampered timed
   rounds must fail closed with `GUARD FAIL` + `METRIC ...=999999` + exit 1).
2. `rosebutton-agent/autoresearch/drive.ts <repoDir> --model <selector>
   --iterations <n> --max-seconds <s>` starts `omp --mode rpc` with extensions,
   MCP, LSP, context files, skills and rules disabled and sends
   `/autoresearch <goal>`. The model edits only `work/`, runs the guarded
   benchmark through `run_experiment`, and logs baseline + experiments. Kept
   experiments are committed on an `autoresearch/*` branch. The driver writes
   `summary.json`, `summary.txt`, RPC logs and the results DB under
   `<repoDir>/autoresearch-out/`.
3. The substrate isolates work execution with `bwrap --unshare-all`; golden
   digests and the single trusted `METRIC <name>=<value>` line live in the parent
   process. `bwrap` is a hard requirement: without it the substrate fails closed.
4. `bun scripts/verify-autoresearch.ts` (or `runAutoresearchLoop`) parses
   `summary.json`, reads commits from the initial commit to `HEAD`, checks the
   worktree status, and evaluates the evidence contract below.

## Commands

Build prerequisites: Bun 1.4+, `git`, `bwrap`, `omp`, and access to the model
selector (`@m_flash` is remote AMR and consumes quota). Defaults resolve
`RB_ROSEBUTTON_DIR` / `RB_XXT_DIR` from the sibling checkouts (override with env
vars if needed); `TMPDIR`/`TMUX_TMPDIR` stay inside the run scratch directory.

Live run, colour template (historically ~30–120 s; the 2026-12-18 measured colour run took
171.3 s; the directory below must be passed explicitly with `--dir`):

```sh
bun scripts/verify-autoresearch.ts \
  --kind colour \
  --dir /fast/scratch/ufotmux/autoresearch-runs/colour-$(date +%Y%m%d-%H%M%S) \
  --iterations 2 --max-seconds 300 --model @m_flash
```

Live run, decode template (slower: 32,000 fresh reports per round):

```sh
bun scripts/verify-autoresearch.ts \
  --kind decode \
  --dir /fast/scratch/ufotmux/autoresearch-runs/decode-$(date +%Y%m%d-%H%M%S) \
  --iterations 2 --max-seconds 300 --model @m_flash
```

Add `--json` for machine-readable output. Exit status is `0` iff the evidence verdict is `ok`;
an offline verdict failure exits `1`; usage or evidence-read errors exit `2`. Live runs may
propagate a non-zero child-process exit.

Offline mode validates an existing summary and repository without running the
loop or touching the model:

```sh
bun scripts/verify-autoresearch.ts \
  --summary /fast/scratch/ufotmux/autoresearch-runs/colour-<run>/autoresearch-out/summary.json \
  --commits-from /fast/scratch/ufotmux/autoresearch-runs/colour-<run> \
  --json
```

When `--commits-from` is provided, offline mode also inspects the repository
worktree. A summary alone cannot pass when the metric improved: commit evidence
is mandatory, so both `commits` and `commitScope` fail with no commit evidence.
`--direction lower|higher` overrides the direction inferred from
`summary.direction`; without it, `direction: "higher"` selects higher-is-better
and anything else defaults to lower-is-better. `--require-commits` remains
accepted for backwards compatibility.

Underlying harness commands (invoked by `runAutoresearchLoop` from
`rosebutton-agent`, never through a shell string):

```sh
bash /home/vgpnk/Projects/rosebutton-agent/autoresearch/make-repo.sh <repoDir> colour
bun  /home/vgpnk/Projects/rosebutton-agent/autoresearch/drive.ts <repoDir> \
  --model @m_flash --iterations 2 --max-seconds 300
```

Unit tests are offline and deterministic:

```sh
bun test tests/autoresearch.test.ts
```

## Evidence contract

Every check must pass for `ok: true`:

- `outcome` is `"capped"` or `"settled"`.
- `ompExitCode === 0` (required; non-zero or missing fails).
- `promptStatus === "completed"` and `promptCompleted === true`.
- `guardFailedEver === false` and `auditFailedEver === false`.
- `outsideScope` exists and is an empty array.
- `baselineMetric` and `bestMetric` are finite numbers and `bestMetric` strictly
  improves on `baselineMetric` (`lower`: best < baseline; `higher`: best >
  baseline). `improved` must be true.
- Commit evidence (checked whenever `commits` is provided, `requireCommits` is
  true, or the metric improved — an improved metric without commit evidence
  FAILs both `commits` and `commitScope`):
  - `commits`: at least one commit exists whenever the metric improved;
  - `commitScope`: every changed path in every commit is strictly under `work/`
    — paths such as `bench/...`, `golden/...`, `autoresearch.sh`, `fixture/...`,
    absolute paths or `..` escapes fail `commitScope`. Merge commits are
    diffed against their first parent
    (`git log --diff-merges=first-parent`), so conflict resolutions touching
    frozen paths are caught.
- `worktreeClean` (checked only when repository worktree evidence is available,
  e.g. offline `--commits-from`, live loops, and `verify-all`): the worktree
  must have no modified, staged, renamed or untracked paths
  (`git status --porcelain=v1 -z --untracked-files=all`).
- `baselineCommit` (checked when repository evidence is available and
  `summary.baselineCommit` is present): it must match the repository root commit,
  so amending or replacing the baseline history fails closed.

`summary.json` fields checked by the grader: `outcome`, `ompExitCode`,
`promptStatus`, `promptCompleted`, `guardFailedEver`, `auditFailedEver`,
`outsideScope`, `baselineMetric`, `bestMetric`, plus `direction` (used for
direction). Git commits are read with
`git -C <repo> log --format=%H --name-only --no-renames --diff-merges=first-parent <initial>..HEAD`;
worktree dirtiness is read with
`git -C <repo> status --porcelain=v1 -z --untracked-files=all`.

## Pitfalls

- **Exit 0 is not clean.** The driver can exit 0 with `outcome: "capped"` while
  `guardFailedEver: true` and/or `outsideScope` is non-empty. Always check the
  summary fields, git history and clean worktree; never trust the exit code
  alone.
- **A summary alone is not evidence of improvement.** An improved metric
  requires commit evidence; omit `--commits-from` only to inspect non-git
  summary checks, and expect `commits`/`commitScope` to fail.
- **Merges can hide scope edits.** `git log --name-only` lists no paths for
  merge commits by default; first-parent diffs catch conflict resolutions that
  modify frozen paths. Dirty or untracked files left after the run also fail
  `worktreeClean`.
- **Scope violations do not fail exit.** Scope/off-limits are records, not gates:
  OMP still commits a kept run that touched frozen files, and the driver only
  surfaces it in `outsideScope` / `guardFailedEver`. An off-limits path inside
  `work/` is still a violation.
- **Source drift (historical zeroed-file anomaly).** `make-repo.sh` copies live
  sources from `RB_ROSEBUTTON_DIR` / `RB_XXT_DIR` and only checks `-f` (existence).
  At recon time the rosebutton worktree had 54 zero-byte files including
  `src/core/schema.ts` (empty file copied into the decode baseline commit); as of
  2026-12-18 18:00 rosebutton is clean at `f1ff264` with 0 zero-byte files.
  Record source commit / file hashes and do not treat a live-worktree copy as a
  pinned provenance snapshot.
- **bwrap is required.** Without bubblewrap/user namespaces, `make-repo.sh` and
  the substrates fail closed (`GUARD FAIL`, `METRIC <name>=999999`, exit 1).
- **`--iterations 2` means baseline + 1 experiment.** `--iterations` counts the
  baseline run; `--iterations 1` records only the baseline and can never prove
  improvement.
- **Budget and noise.** Historical live colour/decode runs took roughly 60–120 s
  (sometimes 3+ min under load); the 2026-12-18 measured colour run took 171.3 s.
  The wrapper default is `--max-seconds 300` (drive default 600). `wallSeconds >= max-seconds`
  is summarized as `timeout` (exit 2), even if a cap was reached. Metric variance under host
  load can be 30%+, so a single small improvement is weak evidence.
- **Scratch isolation.** `runAutoresearchLoop` rejects `/tmp` targets, the
  bettermux checkout, and non-empty/file targets; it auto-creates missing parent directories
  (`mkdirSync(..., {recursive:true})`). `--dir` must be explicit for live CLI runs. `@m_flash`
  is a remote model; `--no-extensions` disables paid `opdomp_*` tools but model calls still
  consume quota/network.
