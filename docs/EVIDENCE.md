# ufotmux showcase — evidence map and claim ledger (instance #16)

This is the canonical evidence map for the `ufotmux` / `bettermux` showcase (2026-12-18):
command → output → artifact → hash → verification gate → grade → limit, an artifact inventory,
a claim ledger for `docs/AXES.md` and `docs/AUTORESEARCH.md`, honest limits, reproducibility
commands, and a known-gaps table. It is consistent with the 32-lane recon notes under
`docs/recon/00..32-*.md` (main copy: `docs/showcase-recon/`), the real artifacts under `out/`
and `/fast/scratch/ufotmux/`, and the main-checkout showcase report.

## 0. Grading legend and snapshot policy

- **MEASURED** — a command was run here and its observed output is quoted (or recorded verbatim in
  an artifact that was re-read here). **SOURCE** — a file, line, recon note, prompt or primary doc
  states it; it was not independently re-executed at this snapshot. **INFERENCE** — reasoned from
  evidence, explicitly labelled. **STALE / UNVERIFIED** — a previously measured claim that no longer
  matches current disk state, or whose underlying artifact is missing/cannot be re-checked.
- **Worktree:** `/home/vgpnk/Projects/ufotmux/.tower/showcase-wt/inst-16`, branch
  `ufo/showcase-inst-16`, HEAD `22bb4e62c87677462b0007813a91002f550324d0` (git status was clean at
  recon start; uncommitted branch edits at this snapshot are `docs/AXES.md`,
  `docs/AUTORESEARCH.md`, `package.json`, this doc, and the sibling reproducibility scripts; the
  parent integrates and commits).
- **Main checkout (read-only):** `/home/vgpnk/Projects/ufotmux` HEAD `5119369583beb5d657feb2a86161ec0df1aa5063`
  (`22bb4e6` → `9226df9` docs/showcase/evidence → `5119369` wall screenshot example). Its
  `out/showcase/` is **live, not frozen**: the showcase runner was writing it during recon
  (18:51–19:06; `evidence-chain.json` appeared 19:05, wall screenshots and `status-live.json` were
  rewritten at 19:00–19:06, `ytchan/` at 19:03–19:04, and `ytchan-edit/` was regenerated at
  19:12:32 while this doc was being written). Every main-side hash below is a point-in-time
  snapshot taken 2026-12-18 19:08–19:15 -03 (UTC 22:08–22:15Z), except where a lane-1 snapshot
  (18:58 -03) is explicitly attributed.
- `out/` is gitignored (`.gitignore:2`), so artifacts are local point-in-time evidence, not git
  content. The frozen, byte-reproducible set is the 20 CLI artifacts under worktree
  `out/showcase/cli/` plus `out/verify-all.json` (byte-identical to main `out/showcase/cli/` at
  snapshot). `bash scripts/reproduce-showcase.sh` regenerates these byte-identically, writes
  `bun-test-summary.json`, runs `verify-all`, and ends with `bun scripts/verify-evidence.ts --json`
  (`80/80 checks`, `0 failed`, `5 warnings`; branch test suite after adding
  `tests/evidence.test.ts`: 218 pass / 2 skip / 0 fail / 3401 expects / 10 files).
- No paid image generation, no live uploads, no live DualSense capture, no edits to the main
  checkout or sibling repos, and no default tmux server interaction were performed by this lead.

## 1. End-to-end evidence chain

### 1.1 Provenance (MEASURED at snapshot)

| Item | Observed | Grade |
|---|---|---|
| Worktree commit | `22bb4e62c87677462b0007813a91002f550324d0` (`ufo/showcase-inst-16`) | MEASURED |
| Main checkout | `5119369583beb5d657feb2a86161ec0df1aa5063` (contains `22bb4e6` + `9226df9` + `5119369`) | MEASURED |
| Bun | `1.4.4` (`/home/vgpnk/.local/bin/bun`) | MEASURED |
| Node | `v24.23.0` (fnm default; `/home/vgpnk/.local/share/fnm/aliases/default/bin/node`) | MEASURED |
| tmux 3.4 / 3.7 built bins | `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux` → `tmux 3.4`; `inst-3.7/bin/tmux` → `tmux 3.7` | MEASURED |
| Host tmux | `/usr/bin/tmux` → `tmux 3.8` | MEASURED |
| ffmpeg / Python | `ffmpeg version n9.0.2`; `Python 3.14.8` | MEASURED |
| Sibling repos | `rosebutton f1ff264` (0 modified), `rosebuttonxxt 9b7af43`, `rosebutton-agent 153a169`, `omegag 5618615`, `ytchan fc16828`, `opdomp 51ee8ba` | MEASURED |
| Hardware | Sony DualSense `054c:0ce6` on USB; `/dev/hidraw12` (`DRIVER=playstation`, `HID_NAME=Sony Interactive Entertainment DualSense Wireless Controller`, `HID_UNIQ=bc:c7:46:34:c5:66`), `/dev/input/js0`/`js1` (mtimes 18:55) | MEASURED |
| Bridge service | `systemctl --user is-active rosebutton-bridge.service` → `inactive`; no listener on 5180/15181 | MEASURED |

### 1.2 Chain table

| # | Link | Command / source | Observed result | Artifact(s) and hash | Gate | Grade | Limit |
|---|---|---|---|---|---|---|---|
| 1 | tmux capability probes | `bun bin/bettermux.ts probe --tmux-bin <bin> --temp-dir out/showcase/probe-tmp/<ver> --json` (`<bin>` = 3.4/3.7 built bins, `/usr/bin/tmux` for 3.8) | 3.4: 260 bindings / 4 tables / 90 cmds / 0-of-11 facets / no DECRQSS-DECRQM reply; 3.7: 275 / 4 / 91 / 7-of-11 / DECRQSS `1b5031247220713020711b5c` (cursorStyle 0), DECRQM `1b5b3f31323b322479` (steady); 3.8: 308 / 5 (move 19) / 92 / 11-of-11; all `bindingErrors=0 issueCount=0 cleaned=true` | `probe-3.4.json` `9de8d6cc…efcf`, `probe-3.7.json` `a2e45e7c…560d`, `probe-3.8.json` `219096f8…6543` | `verify-all.json`: `fixture-3.4/3.7/3.8-*`, `live-3.4-{cleaned,cursor,dictionary}`, `live-3.7-{...}` (no live-3.8) | MEASURED | Stock `-f /dev/null` only; 3.8 probe is host binary; host user-config 349 bindings is SOURCE-only (`recon/32`) and its snapshot is missing |
| 2 | Capability-gated configs | `bun bin/bettermux.ts bootstrap --tmux-bin <bin> --temp-dir … --color '#1e90ff' --out out/showcase/cli/bettermux-<ver>.conf --apply --tmpdir out/showcase/apply-<ver> --socket <unique> --json` | 3.4/3.7/3.8 all `ok:true`, `install.ok:true`, `applied` 11 keys, `errors:[]`, `conflicts:[]`, `skipped:[]`, `cleaned:true`; confs carry 0 / 3 / 4 `prompt-*cursor*` lines respectively; entry key `b` | `bootstrap-3.{4,7,8}.json` `0daccab8…` / `8c1d4ede…` / `2e4a1baf…`; `bettermux-3.{4,7,8}.conf` `82cbc307…` / `81f935cd…` / `1e940eea…` | `fixture-3.x-config-options-valid`, `fixture-3.x-config-gated`, `live-3.4-apply`, `live-3.7-apply` | MEASURED | `--apply` only against isolated `-L` sockets; 3.8 apply has no `live-3.8-*` verify-all check (captured in `bootstrap-3.8.json`) |
| 3 | Theme | `bun bin/bettermux.ts theme --color '#1e90ff' --emit --fixture 3.7 --json` | `ok:true`; base `#1e90ff`/`colour33`; roles bg `#092b4d`, fg `#78bcff`, accent `#1e90ff`, muted `#1563af`, alert `#ff6b6b`; contrast `fgOnBg 7.13:1`, `accentOnBg 4.43:1`; skips `prompt-command-cursor-colour` on 3.7 | `theme-3.7.json` `0e0fabb7…0b37` | `fixture-3.4/3.7/3.8-theme` | MEASURED | Fixture-driven; 3.7 only |
| 4 | Spatial (fixtures) | `bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/{touch-two,nose-up-60}.hex --session main --window main:0 --json` | touch-two: `select-pane -t main:0.{top-left}`; nose-up: `if-shell -F -t main:0 '#{pane_in_mode}' 'send-keys -X -t main:0 page-up' 'copy-mode -u -t main:0'` | `spatial-touch-two.json` `eebac3ac…a56bd`, `spatial-nose-up.json` `a461609e…40f79a` | `spatial-*` 6 checks in verify-all | MEASURED | Fixture-only; DualSense attached but **no live capture/action run** |
| 5 | omegag TOML | `bun bin/bettermux.ts omegag --color '#1e90ff' --prefix C-Space --session main --window main:0 --out out/showcase/cli/ds4cc-config.toml --json` | `ok:true`, `warnings:[]`; 72-line TOML, 42/42 button keys (21 controls + 21 `_long`), `[tmux] auto_detect=false`, `prefix='Ctrl+Space'`, `[lightbar] 30/144/255`, explicit `-t main:0`/`-t main` | `omegag.json` `43ce7508…f926d1`; `ds4cc-config.toml` `c4cd7000…f8cf` | `omegag-{buttons,tables,targets,key-compat}` (4 checks) | MEASURED | No `ds4cc` binary built on host; key-compat checked on prefix token tables (`3.4 83 ok / 3.7 86 ok`, `DC`,`PPage` rejected) |
| 6 | Image verification | `bun bin/bettermux.ts verify-image --png /home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png --sidecar …red-square.png.generation.json --color ff0000 --json` | `ok:true`, 38 checks; PNG 828,365 B sha `af7b3064…ba8d1`, 1024×1024, center `[246,2,3,255]` (`#f60203`), `maxChannelDelta=21`, `inToleranceFraction=1`, mean `[245.41,2.08,3.24]`; sidecar 1,110 B, `provider_task_id=mit_yk9cax90thvd4fei58hfsnru`, `synthetic:true` | `verify-image-red.json` `b8fc0ad3…916594` | `image-red-square`, `image-apple-pixel`, `image-theme-from-image` (3 checks) | MEASURED | Historical Dec-17 artifact + free pipeline only; no paid generation; no C2PA signature verification |
| 7 | Autoresearch evidence | `bun bin/bettermux.ts verify-autoresearch --summary /fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/autoresearch-out/summary.json --commits-from /fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2 --json` | `ok:true`, `improved:true`, 12 checks; baseline 49.5 → best 35.36 (`colour_us_per_colour`, lower), `outcome:capped`, `ompExitCode:0`, `promptStatus:completed`, `promptCompleted:true`, `guardFailedEver:false`, `auditFailedEver:false`, `outsideScope:[]`, `wallSeconds:171.3`; 2 keep runs, 1 commit `3f8f117e` (4 paths all `work/color/*`) | `verify-autoresearch.json` `dfcb4043…7b17a6` | `autoresearch-evidence` in verify-all; `bun test tests/autoresearch.test.ts` | MEASURED | External fixed run directory under `/fast/scratch`; re-running the live loop is nondeterministic and consumes `@m_flash` quota |
| 8 | Unit/integration tests | `bun test` (recorded 18:55) | 201 pass / 2 skip / 0 fail / 3343 `expect()` / 203 tests / 9 files / 2.84 s; 2 skips are removed `rosebutton-agent/out` artifacts in `tests/image.test.ts` | main `out/showcase/cli/bun-test.out` `22c32224…8168c` (114 B); `bun-test-summary.json` `83c69304…18dd8` (107 B) | `verify-all.json` + `docs/examples/verify-all.json` | MEASURED (recorded; re-check with `bun test`) | `bun-test.out` has timing text (not byte-stable); summary JSON was hand-aggregated |
| 9 | Full verifier | `bun scripts/verify-all.ts --json` | `schema=bettermux-verify-all-v1`, `ok:true`, `total:42`, `failed:0`, 0 `skipped:` details; groups: fixture 20, live 8 (3.4/3.7 only), spatial 6, omegag 4, image 3, autoresearch 1 | worktree `out/verify-all.json` == main `out/showcase/cli/verify-all.json` == `docs/examples/verify-all.json`: `2a7c3eb5…f0969` (5,613 B) | itself | MEASURED | Skips are written as `ok:true`; hardcoded external paths; no live-3.8, bridge, wall, ytchan or evidence-chain coverage |
| 10 | Wall screenshots | Main showcase runner capture (`ufo-sighting` status/peek + 3440×1440 screenshot) | `wall-full.png` 1,952,019 B 3440×1440 RGB; `wall-window-3440.png` 389,589 B 3440×1440 RGB (hash matches `evidence-chain.json` S7); `wall-window.png` 183,951 B **860×1414** RGB (changed from 3440×1440 during recon); `docs/examples/wall-18-panes.jpg` 305,182 B | `wall-full.png` `9780bf0b…c6af`; `wall-window-3440.png` `a6019c32…ea2b`; `wall-window.png` `63b6db86…caba`; `wall-18-panes.jpg` `4947a301…7f99` | `evidence-chain.json` S7 records `wall-window-3440.png` sha; no manifest covers wall files | MEASURED (point-in-time) | Live capture, not reproducible deterministically; `wall-window.png` is now a downscaled 860×1414 crop, not 3440×1440 |
| 11 | Early hatch smoke | Scratch smoke before final wall | `hatch-test.json`: wallId `027e351b-66cd-43c1-9824-f5a3cac2dccf`, geometry 2560×1080, missionCount 0, 18:41; `test-hatch-full.png` 3440×1440, 1,877,971 B | `hatch-test.json` `6bcdc557…e550`; `test-hatch-full.png` `30d0df22…9fc5` | none (no manifest/report reference) | MEASURED files; **STALE** as final-wall evidence | Different wallId/PID from final wall `e7d471d2-…`; JSON geometry 2560×1080 disagrees with its 3440×1440 PNG |
| 12 | UFO wall status/peek | `scripts/showcase/launch-wall.sh` (main-only; launches 18 `omp` missions + 54 steers) + ad-hoc `ufo-sighting status/peek` and screenshot | `hatch-open.json`: attached/open, wallId `e7d471d2-…`, missionCount 0; `status-live.json`: missionCount 18, `levels {l1:18,l2:null,l3:0}`, working 18, capacity 18, profile 21:9, geometry 3440×1440 3×6, registryRevision 149; `status-after-launch.json`: l2 0, working 18; 18 `launch-NN.json` (+ 0-B `.err`); `steers.log` 54 JSON records (324 physical lines); `panes.txt` 19 lines; `memory-after-launch.txt`; 5 peeks (`01,02,05,10,18`) | keys listed in §2.3 | `evidence-chain.json` S7 (structural); no SHA256SUMS covers wall | MEASURED (point-in-time) | Wall files are live, not frozen; `launch-wall.sh` writes main checkout and operates on the shared wall/default tmux server — not run by verifier |
| 13 | Live wall registry | `/fast/scratch/ufotmux/showcase/ufo-state/manifest.json` (`ufo-sighting-wall-v1`) | 26,976 B, 18 missions all `running`, `steerCount=3` each, `registryRevision=149`, `nextSequence=19`, geometry 3440×1440; 18 steer files × 3 JSONL lines = 54 records; re-hashed the 3 steer texts (`/skill:godspeed` 15 B, `/skill:eurekabutwwkd` 20 B, `Read /fast/scratch/ufotmux/showcase/prompts/inst-NN.md and execute it now.` 74 B) → **54/54 match**; `sessions/` grew 98→148 (18:54→18:58, lane 1) → **552 files** at 19:11 | manifest `d20106f7…fc0e` | `evidence-chain.json` S7 cross-check; steer hash check | MEASURED (live) | Not frozen; `ownerRoot` is not a git repo; manifest has no file hashes; sessions keep growing |
| 14 | ytchan scratch 3 s demo | `build_package.py`/`verify_package.py` in `/fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence` (not in repo) | 87 files, 6,669,302 B; manifest summary: 5 platforms, 5 videos verified, 5 edit manifests, 5 covers, 5 metadata, 13 assets, 15 upload reports (`dry_run:11`, `unavailable:4`), `live_uploads_executed:0`, `total_deliverable_bytes:5500023`, `all_checks_ok:true`; 5 platform verify 7/7; SHA256SUMS 37/37 OK | `manifest.json` `857a865a…0a9b` (33,671 B); `SHA256SUMS` `b00f64fe…593a` (3,898 B); evidence `462c18f0…f838` (46,818 B) | `sha256sum -c SHA256SUMS` exit 0 | MEASURED | Evidence references missing `reports/verification.json`; SHA256SUMS excludes manifest/reports/evidence; 13 assets count ≠ main 22 |
| 15 | ytchan main 60 s package | `python3 scripts/showcase/build-demo.py` (main only) | 100 files, 43,561,650 B; manifest summary: 5 platforms, 5 videos verified, 5 covers, 5 metadata, **22 assets**, 15 upload reports, `upload_live:0`, `all_checks_ok:true`; 5 `verify.json` each `ok:true` 7/7; `uploads-dry-run.json` `executed_live:0`, 15 entries (webbridge dry_run 5, agent-browser dry_run 5, vimeo api dry_run 1, api unavailable 4), all `executed:false`; evidence schema `trndsttr-media/evidence/v1`, `verification {all_local_verified:true, videos_verified:5, sha256sums_entries:46, uploads_dry_run:15}` | `manifest.json` `aa3d59b0…a883` (39,326 B); `SHA256SUMS` `48b69ca2…f760` (4,631 B; 46/46 OK); evidence `07fac981…9888` (11,691 B); `uploads-dry-run.json` `b92b06cc…059e` | `(cd out/showcase/ytchan && sha256sum -c SHA256SUMS)` exit 0; `reports/<p>/verify.json` all ok | MEASURED | Evidence limitations still say "No DualSense hardware is attached" (**STALE**; hardware attached 18:55); SHA256SUMS covers 12 assets + 24 deliverables + 10 slides = 46 entries and excludes manifest/reports/evidence/source; build is nondeterministic (timestamps/derived media) |
| 16 | ytchan-edit main 12 s | Inst-13 generator (not checked in on main; output under main `out/showcase/ytchan-edit`, regenerated 19:12:32 -03) | 33 files; manifest `ok:true`, duration 12.0 s, 1920×1080, 8/8 checks ok, 6 cues/6 chapters/7 captions; `reports/verify.json` ok 7/7; evidence `ok:true`, 14 edit checks + 7 verify checks, loudness −22.5 LUFS / −6.4 dBFS, limits: no live publish, no paid AMR, wall screenshot derived from `wall-full.png` (pinned sha `9780bf0b…`); SHA256SUMS 32/32 OK (32 hash entries in 34 lines) | `manifest.json` `5dae21af…98f4` (6,473 B); `SHA256SUMS` `5391b3e0…7429` (2,963 B); `evidence.json` `0f53fb98…0262` (4,849 B) | `(cd out/showcase/ytchan-edit && sha256sum -c SHA256SUMS)` exit 0 | MEASURED | No checked-in generator on main; regenerated 19:12:32 -03 during snapshot (earlier `a140cfb7…`/`7f947257…`/`2226e8e9…` are superseded); `inputs.wall_screenshot` points to live `out/showcase/wall/wall-full.png` (full hash pinned in evidence); SHA covers all 32 files (including manifest/evidence/reports/source), excluding only itself |
| 17 | Bridge captures | Historical capture from `rosebutton/bridge/server.mjs` at 18:52 (not scripted in repo) | `bridge-summary`: `bridge_version "tmux 3.7"`, prefix `C-b`, `listKeysLines:287`, `listCommandsLines:91`, `bettermux_bindings:11`, `unauth_health_http:401`, `health.ok:true`, `errors:[]`, `usedProbe:false`; `bridge-health`: evdev disabled, devices []; `bridge-clock`: live clock fields; `bridge-dictionary`: 39,853 B | `bridge-clock.json` `b2580299…033d`; `bridge-dictionary.json` `efbd4b65…5152`; `bridge-health.json` `eb4e93bd…8c58`; `bridge-summary.json` `0c3bb75a…541e` | none (no generator; service inactive) | **SOURCE** / captured MEASURED at capture time (18:52) | **Not reproducible here**: `rosebutton-bridge.service` inactive, no listener, no token path recorded in repo; `bridge-clock` is inherently nondeterministic; `listKeysLines:287` = stock 275 + 11 bettermux + 1 entry binding |
| 18 | Evidence chain | Written by main showcase runner (no in-branch generator) | `schema=ufotmux-showcase-evidence-chain-v1`, `generated_at 22:05:15Z`, `integration_commit 22bb4e6`, 9 stages `S0-axes-recon` … `S8-ytchan-demo-package`, all `status:"measured"`; S3 embeds the three probe hashes; S7 embeds `wall-window-3440.png` sha `a6019c32…` | main `out/showcase/evidence-chain.json` `4ce44a5b…9cb7` (8,789 B) == `docs/examples/showcase-evidence-chain.json` | byte-identical copy; semantic invariants checked by branch verifier | MEASURED | Its `limits` still carry the stale "No DualSense hardware is attached" line and the unverified-on-disk 402 claim; no generator in branch scripts |

## 2. Artifact inventory

All hashes are SHA-256 (full hex in tables where space allows; abbreviations use `…` and are
resolved in the full column). `scripts/verify-evidence.ts` (added on this branch) checks this
inventory's hashes and invariants offline; `bun scripts/verify-evidence.ts --json` is the gate.

### 2.1 Worktree `out/showcase/cli/` — 20 files, 279,298 B total (frozen, byte-identical to main `out/showcase/cli/`)

| File | Bytes | SHA-256 |
|---|---:|---|
| `bettermux-3.4.conf` | 1,271 | `82cbc307dc4dede259064e101141fa0de9bf064d5225aa949d4252b433a981f9` |
| `bettermux-3.7.conf` | 1,387 | `81f935cd15b55e3cff16aaa93f88a00f495c10fd39e5559c5561ded904d6583d` |
| `bettermux-3.8.conf` | 1,429 | `1e940eea5bb7167b31b442b7eef8dd777c677492574ed7c43e011e6aa6b15d2e` |
| `bootstrap-3.4.json` | 3,143 | `0daccab8b67cee875fa0488b75e5aafa3b431c46d0b8f31aa093091ece1771ee` |
| `bootstrap-3.7.json` | 3,411 | `8c1d4edee16c60bc7b7d31bf8d427bf3e36ba6dfbde29fffa4d1c88fd2ed611b` |
| `bootstrap-3.8.json` | 3,507 | `2e4a1baf0c310895cc24fafc2777d23e0d21a19ddc297cb5a754351bb9bc01be` |
| `bridge-clock.json` | 213 | `b2580299c4d40bebe24d84fed7892aed49ae9b3cf2af624e8f765e201939033d` |
| `bridge-dictionary.json` | 39,853 | `efbd4b65911c165d34fd9f7777757928183c408cb5c618c7753c551473005152` |
| `bridge-health.json` | 160 | `eb4e93bd23d92b5e7848d9451dbedc57705a938bf134c3ead1d337baed468c58` |
| `bridge-summary.json` | 500 | `0c3bb75a407017c398e4abc07c7559b11bbe7ae79dd048dc9a879bb88537541e` |
| `ds4cc-config.toml` | 1,383 | `c4cd70007e267ab7ee31c216f4640c862c48e549b95b92b430764fb2da17f8cf` |
| `omegag.json` | 1,555 | `43ce75083c3e52e161e1b330bae21e9e82b092d4ead1cd8fad538ae499f926d1` |
| `probe-3.4.json` | 61,462 | `9de8d6cceb77a1562fa33b1562368df882f9dfc01cc8117f23a37e1f4107efcf` |
| `probe-3.7.json` | 66,606 | `a2e45e7c7d402968304895c1119387ff89ef8b9cad95f9e3f1048f4776a5560d` |
| `probe-3.8.json` | 80,534 | `219096f8e48a7b734efe8829d58bcc6501aaf2f2fbaacce211bd60d1e4686543` |
| `spatial-nose-up.json` | 1,083 | `a461609e0e8fd95d2c8d5844342a64891b9879e87fb0e7fe74d237a06540f79a` |
| `spatial-touch-two.json` | 1,466 | `eebac3ac827e6a4f067cd18d76b3ea23a3a202dc22794b4c86ecbf697fea56bd` |
| `theme-3.7.json` | 1,855 | `0e0fabb7075d798993e94d9f6d24f1288a5d224c8071c5fbbc5b85857ff40b37` |
| `verify-autoresearch.json` | 3,199 | `dfcb4043ce9fb0a891978662e2a25f49dd11690e7e1a858890513e8b274b17a6` |
| `verify-image-red.json` | 5,281 | `b8fc0ad301b138d4c03a9c221a5f35112698a4de99dc404d254833ade1916594` |

Worktree `out/verify-all.json`: 5,613 B, SHA-256
`2a7c3eb5d49f689186f8f4ebc527a14f5d42dad0483f7dc85acc938d504f0969` (also mirrored at main
`out/showcase/cli/verify-all.json` and `docs/examples/verify-all.json`).

### 2.2 Main-only CLI extras and copied examples

| Path | Bytes | SHA-256 | Notes |
|---|---:|---|---|
| main `out/showcase/cli/bun-test.out` | 114 | `22c32224e91be919bf7112cd2599a88f5406b1c1de9708e14db31d256ca8168c` | bun test output (201 pass/2 skip/0 fail, 2.84 s); timing text not byte-stable |
| main `out/showcase/cli/bun-test-summary.json` | 107 | `83c6930451a4673afdc629d9fa8ba66944e2ba4374a6f903ae6bbf888fd18dd8` | hand-aggregated `{command:"bun test",pass:201,skip:2,fail:0,expect_calls:3343,files:9}` |
| main `out/showcase/cli/verify-all.json` | 5,613 | `2a7c3eb5d49f689186f8f4ebc527a14f5d42dad0483f7dc85acc938d504f0969` | identical to worktree `out/verify-all.json` |
| main `out/showcase/evidence-chain.json` | 8,789 | `4ce44a5b3e02cbce7e7ea6a6c4d5ad829ed7a2ec71f8a3cb66878bd56f359cb7` | 9 stages S0–S8, integration_commit `22bb4e6`; live-written 22:05:15Z |
| main `docs/examples/showcase-evidence-chain.json` | 8,789 | `4ce44a5b3e02cbce7e7ea6a6c4d5ad829ed7a2ec71f8a3cb66878bd56f359cb7` | byte-identical copy |
| main `docs/examples/showcase-manifest.json` | 39,326 | `aa3d59b058074a053f8790231f4e8e2de272602d59017f6166b8551c5276a883` | copy of main ytchan manifest |
| main `docs/examples/ufotmux-showcase-evidence.json` | 11,691 | `07fac9817ada7c90a5b4204e91fd44173c6eeafcb58a90241d98cbfe721e9888` | copy of main ytchan evidence |
| main `docs/examples/rosebutton-bridge-summary.json` | 500 | `0c3bb75a407017c398e4abc07c7559b11bbe7ae79dd048dc9a879bb88537541e` | copy of `bridge-summary.json` |
| main `docs/examples/verify-all.json` | 5,613 | `2a7c3eb5d49f689186f8f4ebc527a14f5d42dad0483f7dc85acc938d504f0969` | copy |
| main `docs/examples/wall-18-panes.jpg` | 305,182 | `4947a3016274666a13f528aa73097c573716e265d1ae919d6b78af4f53717f99` | downscaled wall example |

### 2.3 Main wall files (`/home/vgpnk/Projects/ufotmux/out/showcase/wall/`, 52 files at snapshot)

Worktree `out/showcase/wall/` is **empty** (0 files).

| File | Bytes | SHA-256 | Notes |
|---|---:|---|---|
| `hatch-open.json` | 2,697 | `09df8a0421efd7037bd2996a25b46a39f19010f36ccd912433eee704ed695030` | attached/open, wallId `e7d471d2-ee07-435a-a8ad-c2b4f6441828`, missionCount 0, 3440×1440 |
| `status-live.json` | 33,890 | `4b5dc2f398d8c59d62131ebb40eca3fcab57ad3f44bf6f078d7a62b4ac9fd49c` | missionCount 18, working 18, `levels {l1:18,l2:null,l3:0}`, registryRevision 149, profile 21:9 |
| `status-after-launch.json` | 29,334 | `b722f30b9f22fefbea7897983dd2929b1d0d42c26b805cb7ca7931530df6f837` | 18 missions, working 18, `levels {l1:18,l2:0,l3:0}` |
| `steers.log` | 5,697 | `35fb54fe3e0ca8ad5259dc365af5a6dfb7a21bd076339bfb409983a6c28c1523` | 54 JSON records (18 missions × 3), 324 physical lines |
| `panes.txt` | 803 | `7477522bd4625c580be217940b519c576b3dff913dbd1dafeb04e50bbb5b0ce6` | 19 lines (1 overview + inst-01..18) |
| `memory-after-launch.txt` | 207 | `7173384f240d191f4355a5abc33aa519597f6d54c4702446a273b7d6dd7f9229` | 3 lines (`free -m`) |
| `peek-01.txt` | 918 | `610d3d5660cbb6d3220304011b73adf94fc437aa329961c837479311d3594074` | 47 lines; rewritten during recon (was 2,245 B) |
| `peek-02.txt` | 418 | `4ccf8bdc26f4419d6b2f8500589c067f332589eb0c2e924378f88b5546b90f12` | 39 lines |
| `peek-05.txt` | 1,912 | `35214385c4e8b9769913b702bdeda68300811497d96d0b5fd2438ff47fe03a1d` | 37 lines |
| `peek-10.txt` | 346 | `886c41b6aacc4565293e3d401ea625b6011bdd57ba3a4796deb389df08b0c547` | 31 lines |
| `peek-18.txt` | 372 | `9ee761f519b260e0bcb7856d66f26fbdb56b96e5015962b78904d05daa722ef8` | 34 lines |
| `wall-full.png` | 1,952,019 | `9780bf0bcb5a3d83e1f1bc4b3d3e9c65a39f16878e7d2a42fd79acac56c0c6af` | PNG 3440×1440 RGB |
| `wall-window-3440.png` | 389,589 | `a6019c32080007cf0d5621ddab33cc057f1e04686adeb316a7e64e9bb8a1ea2b` | PNG 3440×1440 RGB; sha matches evidence-chain S7 |
| `wall-window.png` | 183,951 | `63b6db868b7d8ffde3f9efd4e55d05f34a263a0d55d23d83359508923b0ecaba` | PNG **860×1414** RGB (not 3440×1440) |
| `hatch-open.err`, `launch-01..18.err`, `status-after-launch.err` | 0 each | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | empty stderr |

`launch-01..18.json` (all parse, each carries wallId `e7d471d2-…`, tmux `ufo_sighting:1`):
`launch-01 919bd0056f94e1ed4c4e17ab1c870f6f0e2340a58a290f8a194b683206380ca0` (4,371 B),
`02 6da83b2e…`, `03 34f78043…`, `04 e92c1925…`, `05 149303e5…`, `06 4cee0f2e…`,
`07 0a647a0b…`, `08 a6b4ccba…`, `09 0d7bd675…`, `10 a3449b5e…`, `11 9e31f747…`,
`12 db01e636…`, `13 062a25e1…`, `14 b9b3d7ea…`, `15 ae27445c…`, `16 e51c7186…`,
`17 32ff93fc…`, `18 26a796a0cb4f276f3a9db477e492f084b685b6f3972bc07f5f7af30273e13566`
(29,523 B). Sizes grow monotonically from 4,371 B to 29,523 B as missions registered.

### 2.4 ytchan / ytchan-edit packages

| Package | Key file | Bytes | SHA-256 | Check |
|---|---|---:|---|---|
| main `out/showcase/ytchan` (100 files, 43,561,650 B) | `manifest.json` | 39,326 | `aa3d59b058074a053f8790231f4e8e2de272602d59017f6166b8551c5276a883` | summary 5 platforms / 5 verified / 22 assets / 15 upload reports / 0 live / `all_checks_ok:true` |
| | `SHA256SUMS` | 4,631 | `48b69ca23e280fd6eff6b668084b8dc0638c6cdf1ba58e67f2dc039aff31f760` | 46 entries, `sha256sum -c` exit 0 (46/46 OK) |
| | `evidence/ufotmux-showcase-2026-12-18.json` | 11,691 | `07fac9817ada7c90a5b4204e91fd44173c6eeafcb58a90241d98cbfe721e9888` | schema `trndsttr-media/evidence/v1`; limitations include stale DualSense line |
| | `reports/uploads-dry-run.json` | — | `b92b06ccc5ad04949d8e0930835bbdd84259fe21edb58adb660af0e65be3059e` | schema `trndsttr-media/uploads-dry-run/v1`, 15 entries, `executed_live:0`, all `executed:false` (5+5 webbridge/agent-browser dry_run, 1 vimeo api dry_run, 4 api unavailable) |
| | `reports/<p>/verify.json` (5) | — | — | each `ok:true`, 7/7 checks (youtube, vimeo, tiktok, x, pornhub) |
| main `out/showcase/ytchan-edit` (33 files, regenerated 19:12:32 -03) | `manifest.json` | 6,473 | `5dae21afd12cde5033d7c3901c269c97bf0aec435a823b2c406a7444201698f4` | schema `ufotmux-showcase-ytchan-edit-v1`, `ok:true`, 8/8 checks, 12.0 s, 1920×1080 |
| | `SHA256SUMS` | 2,963 | `5391b3e0d39635245db9ff62e6932242af6a79ba562c326573f862693c357429` | 32 hash entries (34 physical lines incl. 2 header/blank), `sha256sum -c` exit 0 (32/32 OK); covers all files except itself |
| | `evidence.json` | 4,849 | `0f53fb98775bbff8c1e1bb60147ec9fb587698f2449bab56ddf2bd31fed10262` | schema `ufotmux-showcase-ytchan-edit-evidence-v1`, `ok:true`, 14 edit + 7 verify checks; `wall_screenshot_sha256` `9780bf0b…` |
| | `reports/verify.json` | — | — | `ok:true`, 7/7 checks |
| scratch demo `/fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence/demo` (87 files) | `manifest.json` | 33,671 | `857a865a6b9cae3a5416dec466c690fe94eed9ba330d2cc065c1a2ca2b680a9b` | summary 5 platforms / 5 verified / 13 assets / 15 upload reports (`dry_run:11`, `unavailable:4`) / 0 live |
| | `SHA256SUMS` | 3,898 | `b00f64feb0641fbf4b3620003f61cbc567b19b00df4a456e822bc5e8f1f3593a` | 37 entries, `sha256sum -c` exit 0 (37/37 OK) |
| | `evidence/ufotmux-showcase-2026-12-18.json` | 46,818 | `462c18f03bb4c3b4b85a8bb60d52323c3e291d0db552dd3ab41d98d3e76af838` | references `reports/verification.json` which is **missing** |

### 2.5 Live registry and scratch smoke

| Path | Bytes | SHA-256 | Notes |
|---|---:|---|---|
| `/fast/scratch/ufotmux/showcase/ufo-state/manifest.json` | 26,976 | `d20106f798dde180d405728e79be0cfc0f2a2f6064d39d7b3226a76caa98fc0e` | live `ufo-sighting-wall-v1`; 18 missions all `running`, `steerCount:3`, registryRevision 149; 18 `steers/showcase-NN.jsonl` × 3 records (54/54 text hashes match `launch-wall.sh`); `sessions/` 552 files at 19:11 |
| `/fast/scratch/ufotmux/showcase/hatch-test.json` | 2,697 | `6bcdc557b914d470444baaa562bbf7c5fe5bcaec33c4cf032f6fd77797c8e550` | early smoke 18:41; wallId `027e351b-…`, geometry 2560×1080, missionCount 0 |
| `/fast/scratch/ufotmux/showcase/shots/test-hatch-full.png` | 1,877,971 | `30d0df22fc08e7982f9f263f481ca298920dbfd92dc54d6e4a8581ed05c99fc5` | PNG 3440×1440; historical smoke, not bound to any manifest |

## 3. Claim ledger — `docs/AXES.md` (sections A–I) and `docs/AUTORESEARCH.md`

Both docs carried **zero** `MEASURED`/`SOURCE`/`INFERENCE` tags at the base `22bb4e6` audit.
Parent has since corrected the stale claims and added grading headers/pointers in
`docs/AXES.md` and `docs/AUTORESEARCH.md` on this branch (uncommitted edits at this snapshot;
not edited by this lead). The ledger below records **original snapshot (stale) → corrected in
this branch** for each section, grades every claim against current artifacts, and flags what
remains SOURCE-only or unverified.

### 3.1 `docs/AXES.md`

| Section | Grade | Confirmed by current artifacts | Stale / ungraded / limits |
|---|---|---|---|
| A. tmux 3.4/3.7/3.8 delta | MEASURED (core numbers) + SOURCE (details) | `probe-3.{4,7,8}.json`: 260/4/90, 275/4/91, 308/5(move 19)/92; facets 0/11, 7/11, 11/11; DECRQSS `1b5031247220713020711b5c` and DECRQM `1b5b3f31323b322479` only on 3.7/3.8; `prompt-cursor-*` absent/present/4 options; bootstrap gating 0/3/4 lines; `verify-all` fixture + live checks | User-config host 3.8 = 349 bindings is SOURCE-only (`recon/04,32`; `rb-substrate/parent/dict.json` now missing) — **UNVERIFIED**; DECSCUSR/OSC 12/112 reading, 30 new options, `invalid option` text, exact `set -gq` semantics are SOURCE (recon/23,24,27,28) not re-run here; probes are stock `-f /dev/null` |
| B. rosebutton parsing surfaces | SOURCE (parser semantics) + MEASURED (current repo state) | Current: `rosebutton` clean @ `f1ff264`, 0 modified files, **0 zero-byte files** outside `.git`/`node_modules`; `schema.ts` 16,712 B, `spatial.ts` 17,134 B, `server.mjs` 26,089 B | **STALE (corrected)**: the base doc's "54 zeroed files / 0-byte `refs/heads/main` / Do NOT restore / `git show :path`" (and line 150) described the `recon/32` snapshot at ~01:54; restored by 18:00. Parser caveats (`parseShowOption` array items, `parseListKeys -N`) and `bridge/tmux.mjs` socket behavior remain SOURCE only |
| C. rosebuttonxxt parsing surfaces | MEASURED (color exports 43/37; PNG decode) + SOURCE (specifics) | Color core: 43 notations / 37 parseable, formatOnly 6; `tools/png.mjs` decodes `red-square.png` (`[246,2,3,255]`) and `apple.png` (`[199,9,4,255]`); `verify-image-red.json` 38 checks | 834 tests / 84 files check, 9/16 xterm table difference, nearest-xterm parity, no palette API, browser-only font core are SOURCE (`recon/07,09,22`) not re-run here |
| D. DualSense spatial parsing | MEASURED (fixtures/hardware state) + SOURCE (decoder/geometry) | 40 `.hex` fixtures in `rosebutton-agent/src/pad/fixtures` = 251,633 B; bettermux bundles 15 fixture files (14 `.hex` + `calibration.hex`); spatial 6 checks ok; action outputs quoted above | **STALE (corrected)**: "No hardware attached; live paths fixture-only" — since 18:55 a Sony DualSense `054c:0ce6` is attached (`/dev/hidraw12` `DRIVER=playstation`, `/dev/input/js0`/`js1`), but **no live capture/action test was run**; spatial remains fixture-only. `server.mjs` 0 bytes is stale. Decoder 39 fixtures/1950 frames, geometry formulas, `bridge/evdev.mjs` are SOURCE (recon/10,11)`; `bridge-health.json` was captured 18:52 before attach (evdev disabled, devices []) |
| E. omegag compatibility | MEASURED (output side) + SOURCE (semantics) | `omegag.json` `ok:true, warnings:[]`; `ds4cc-config.toml` 72 lines, 42/42 button keys (21 + 21 `_long`), `[tmux] auto_detect=false`, `prefix='Ctrl+Space'`, `[lightbar] 30/144/255`, explicit `-t` targets; omegag 4 checks incl. key-compat `3.4 83 ok / 3.7 86 ok`, `DC`,`PPage` rejected | Full config schema/defaults, action grammar order, `parse_combo` full-table counts 23/168 & 34/179, prefix-detection fallback, `l2_full`/`r2_full` thresholds are SOURCE (`recon/13–15,27,30`); no `ds4cc` binary built on host |
| F. Image generation capability | MEASURED (surviving artifact) + SOURCE (catalog/policy) | `red-square.png` 828,365 B sha `af7b3064…ba8d1`, 1024×1024, center `[246,2,3,255]` (`#f60203`), mean `[245.41,2.08,3.24]`, max delta 21, coverage 1, `caBX` chunk present, sidecar `synthetic:true` / `provider_task_id=mit_yk9cax90thvd4fei58hfsnru`; `verify-image-red.json` 38 checks ok; `verify-all` image 3 checks | **STALE/SOURCE**: old centres `#f80202`/`#f90201`/`#0002fd` and `rosebutton-agent/out` PNGs are gone (`recon/17,19` historical). "10 entitled models", price text `$0.025–$0.053/image` vs docs `$0.008704–$0.046144` are SOURCE only; "prior measured cost ≈ $0.0087/image" conflates doc price with measured billing (cost totals are 0; no receipt; **INFERENCE/UNVERIFIED**). **AMR 402 paid image generation**: policy/mission constraint stated in prompt and main ytchan evidence limitations (SOURCE/policy); **no paid POST was issued in this session**, no raw 402 response log was re-measured on disk (`opdomp/docs/MODELS.md` notes 402 envelope never observed); sidecar actually contains `request.parameters` (contradicts `recon/29:79`). No C2PA cryptographic signature check |
| G. Recursive self-improvement capability | MEASURED (current run) + SOURCE (historical) | Current `colour-20261218-2`: 49.5 → 35.36 µs/colour (capped, 171.3 s, 4 paths under `work/color/*`, clean guard/audit/scope), `verify-autoresearch.json` ok improved 12 checks, `verify-all` autoresearch check ok | **SOURCE-only / UNVERIFIED**: historical 112.96→25.16 and 2.61→1.84 (`recon/18`, scratch dirs gone); docs-claimed 110.37→27.66 and 3.2141→1.1102 have **no summary/DB/git files** (`recon/18:72,143`); `bun test autoresearch` 57 pass SOURCE. **STALE (corrected)**: "`schema.ts` is 0 bytes now" — rosebutton is clean (0 zero-byte, schema.ts 16,712 B). `make-repo.sh` copies live sources and checks only `-f` (SOURCE) |
| H. Bootstrap architecture | MEASURED (CLI artifacts, gates) + SOURCE (implementation) | Probe/theme/bootstrap/spatial/omegag/verify-image/verify-autoresearch outputs all pass their gates; verify-all 42/42 with 0 skipped; bootstrap applied 11 keys on 3 versions, `cleaned:true`; entry key `b` | Isolated socket/`-f /dev/null`/`TMUX_TMPDIR`/kill+unlink/free-set `a b e u y` mechanics are SOURCE (implementation + recon/23); no `live-3.8-*` gate; "spatial live decode" exists in CLI interface but was not exercised live |
| I. Compatibility / hygiene | MEASURED (runtime/probe cleanup/workspace) + SOURCE (host config) | Bun 1.4.4, Node v24.23.0; probes cleaned 3/3; `out/` gitignored; no `/tmp` used by this lead; main/siblings untouched | "pure modules Node 24-compatible where cheap" not exhaustively re-verified; host tmux 3.8 user config (`prefix C-Space`/`C-b`, `base-index 1`, `renumber-windows off`, `extended-keys on csi-u`) read from config files (lane 2) — SOURCE; **STALE (corrected)**: damaged-rosebutton line; note `wall/out` snapshots are live and not frozen |

### 3.2 `docs/AUTORESEARCH.md`

| Claim / area | Grade | Current evidence |
|---|---|---|
| Harness wrap and fail-closed contract (`verify-autoresearch`, `src/autoresearch/{verify,run}.ts`) | MEASURED (fresh run through verifier) + SOURCE (implementation) | `verify-autoresearch.json`: 12/12 checks ok; summary `outcome:capped`, `ompExitCode:0`, `promptStatus:completed`, `promptCompleted:true`, `guardFailedEver:false`, `auditFailedEver:false`, `outsideScope:[]`, `baselineMetric:49.5`, `bestMetric:35.36`, `direction:lower`; 1 commit `3f8f117eb883a7cd53be6911a3482227d18c8117`, 4 changed paths all under `work/color/` (`commitScope` ok) |
| `make-repo.sh` template/vendor/golden/negative self-checks; `drive.ts` RPC/branch/log layout; `bwrap --unshare-all` hard requirement | SOURCE | `recon/18` and `rosebutton-agent/autoresearch/*`; `bwrap` 0.13.1 present; not re-run by this showcase. Fresh run directory has `summary.json/txt`, `rpc-events.jsonl`, `rpc-stderr.log`, `db/run-…` on branch `autoresearch/optimize-the-colour-benchmark-colour-us-per-colo-20261218` |
| Exit status text ("`0` iff verdict ok; usage/read errors exit `2`") | **Corrected in doc**; original was incomplete | Implementation (lane 2 SOURCE): offline verdict failure exits `1`; usage/read/UTF-8/parse/git errors exit `2`; live runs propagate child exit. Doc now states 0/1/2 |
| Time budget (originally "~30–120 s"; "60–120 s, sometimes 3+ min") | **Corrected**; measured current run exceeded original range | Fresh colour run `wallSeconds=171.3` (>120 s, <300 s); wrapper default `--max-seconds 300` (`scripts/verify-autoresearch.ts`/`run.ts`) vs underlying `drive.ts` default 600; doc now notes both and the measured 171.3 s. Decode 300 s margin remains UNVERIFIED |
| Scratch isolation ("rejects … missing-parent directories") | **Corrected** | Implementation (lane 2 SOURCE): rejects `/tmp`, bettermux checkout, non-empty/file targets; **auto-creates missing parents** (`mkdirSync(..., {recursive:true})`); doc corrected |
| Source drift / zeroed rosebutton files ("currently 54 zero-byte files including schema.ts") | **STALE → corrected** | Current rosebutton clean @ `f1ff264`, 0 zero-byte files, `schema.ts` 16,712 B; doc now labels the zeroed state historical (recon time) while keeping the hash-pinning advice |
| Historical claimed numbers 110.37→27.66 / 3.2141→1.1102 (and docs' `112.96→25.16` / `2.61→1.84`) | **SOURCE-only / UNVERIFIED** | No summary/DB/git artifacts on disk (`recon/18:72,143`; source scratch dirs missing). Measured current run is 49.5→35.36; record as historical claim, not current evidence |
| Git log command (`git -C <repo> log --format=%H --name-only --no-renames <initial>..HEAD`) | SOURCE (minor doc divergence) | Implementation adds trailing `--` (`src/autoresearch/verify.ts:248`) |
| Unit tests (`bun test tests/autoresearch.test.ts` offline) | SOURCE (structure) / MEASURED (suite counts from `bun test`) | `tests/autoresearch.test.ts` uses local repos/canned spawn; full `bun test` recorded 203 tests / 201 pass / 2 skip / 0 fail across 9 files. `bun test autoresearch` 57 pass in rosebutton-agent is SOURCE (`recon/18:5`) |
| `--iterations 2` = baseline + 1 experiment; no-clean-on-exit-0 pitfalls | MEASURED (fresh summary) + SOURCE | Fresh summary `iterations:2, maxIterations:2, loggedInSegment:2`, 2 runs keep (49.5 / 35.36); negative/exit-0-with-guard-failure cases are SOURCE (`recon/18`) |

## 4. Honest limits

- **Paid image generation (AMR 402 constraint).** No paid image generation was attempted or
  executed in this showcase: no paid POST was issued, and the image evidence is the surviving
  historical `red-square.png` + sidecar (Dec 17) plus `apple.png` fixture verified by the free
  `verify-image` path. The `HTTP 402 insufficient_balance` statement is a mission/policy
  constraint and appears in the prompt and main ytchan evidence limitations (`SOURCE`); no raw
  402 response log or receipt was re-measured on disk here, and `opdomp/docs/MODELS.md:392`
  notes the 402 envelope was never observed. Catalog pricing is `SOURCE`; actual billing cost
  was never measured (`cost.total` was 0, no receipt). C2PA `caBX` presence is recorded, not
  cryptographically verified.
- **DualSense hardware correction.** Since 18:55 a Sony DualSense (`054c:0ce6`, `/dev/hidraw12`,
  `/dev/input/js0`/`js1`, `DRIVER=playstation`) is attached — the "No DualSense hardware is
  attached" line in `docs/AXES.md` (original), `out/showcase/evidence-chain.json` limits, main
  `out/showcase/ytchan/evidence/ufotmux-showcase-2026-12-18.json` limitations, main
  `docs/EVIDENCE.md`, and prompts is **STALE**. However, **no live hardware capture or live
  action verification was run**: spatial outputs are fixture-only (15 bundled fixtures in this
  repo; 40 `.hex` fixtures in `rosebutton-agent`), and `rosebutton-bridge.service` is inactive
  with `bridge-health.json` captured at 18:52 (evdev disabled, devices []). Do not read the
  fixture results as live-device validation.
- **Uploads are dry-run only.** No publishing, attachment or live platform call occurred.
  Scratch demo: 15 reports = 11 `dry_run` + 4 `unavailable`, `live_uploads_executed:0`, all
  `executed:false`, `executed_flag_used:false`, `ack_disclosure_passed:true`. Main 60 s package:
  15 reports (`webbridge` dry_run 5, `agent-browser` dry_run 5, Vimeo API dry_run 1, API
  unavailable 4). Main manifest `upload_live:0`; uploads report `executed_live:0`; all
  `executed:false`.
- **Bridge artifacts are historical captures.** `bridge-{health,clock,dictionary,summary}.json`
  were captured at 18:52 from `rosebutton/bridge/server.mjs`; the service is inactive and no
  capture generator or token path exists in the repo. They are SOURCE / measured-at-capture-time
  and **not reproducible** here; `bridge-clock.json` is inherently nondeterministic.
- **Wall and main artifacts are live point-in-time snapshots.** The main checkout was being
  rewritten by the showcase runner during recon (18:51–19:06): `status-live.json` changed
  `levels.l2` 7 → null and hash/size; `wall-window.png` changed 3440×1440 → 860×1414;
  `peek-01.txt` was rewritten 2,245 → 918 B; extra peeks appeared; `evidence-chain.json`
  appeared at 19:05. Wall files have **no manifest/SHA256SUMS coverage**; only
  `wall-window-3440.png` is hashed in `evidence-chain.json`. `ufo-state/manifest.json` is the
  live registry (`ownerRoot` not a git repo, sessions grew 98→148→552 files, 18 running); it is
  not frozen and carries no artifact hashes (only the 54 steer text hashes match
  `launch-wall.sh`). Worktree `out/showcase/wall/` is empty.
- **Environment isolation.** No sibling repo, main checkout, or other worktree was edited; no
  default tmux server was touched — probes used unique `-L` sockets under `TMUX_TMPDIR`,
  `-f /dev/null`, and reported `cleaned:true`; scratch stayed under
  `/fast/scratch/ufotmux/instances/inst-16/leads/lead-doc/` (no `/tmp`).
- **`out/` is gitignored.** All artifacts are local snapshots outside git; branch changes are
  docs and reproducibility scripts only. `verify-all.ts` records skipped checks as `ok:true`
  and hardcodes external paths (tmux binaries, `/home/vgpnk/Projects/rosebuttonapk/...`,
  `rosebutton-agent/eval/fixtures/apple.png`, `/fast/scratch/ufotmux/autoresearch-runs/...`);
  the current snapshot has 0 skipped details, but missing externals would silently turn checks
  into skips. It has no `live-3.8-*`, bridge, wall, ytchan or evidence-chain coverage.
  Linked worktrees can exceed tmux's 90-byte `TMUX_TMPDIR` / 107-byte socket path limits in
  `out/verify-tmp/...`; `verify-all.ts` now honors `BETTERMUX_VERIFY_TMPDIR` with compact
  `p34`/`p37`/`a34`/`a37` subdirs and `tests/integration.test.ts` uses short `out/t` paths.
- **Historical evidence removed.** `rosebutton-agent/out` and `/fast/scratch/{rb-substrate,
  rosebutton-impl,rosebutton-substrate,substrate-capability}` are missing; historical 64/64
  m_flash results, old pixel values, host 349-binding snapshot, and the older autoresearch
  numbers cannot be re-verified from disk (SOURCE at best).

## 5. Reproducibility commands

All commands run from the repo root. Deterministic CLI commands below were verified by the
parent to regenerate byte-identical files. `scripts/reproduce-showcase.sh` and
`scripts/verify-evidence.ts` are present on this branch alongside `tests/evidence.test.ts`
(`package.json`: `showcase:reproduce`, `showcase:verify`, `showcase:check`) and were verified
end-to-end on 2026-12-18: `bash scripts/reproduce-showcase.sh` regenerated all 20 CLI artifacts
byte-identically, ran `verify-all` 42/42 and `bun test` 218 pass / 2 skip / 0 fail / 3401
expects / 10 files, and ended with `verify-evidence` 80/80 checks, 0 failed, 5 warnings. The
reproduce script uses short temp dirs under `out/p`, `out/a`, `out/v` and sets
`BETTERMUX_VERIFY_TMPDIR` when needed to stay under tmux's path-length limits in a linked
worktree. `bridge-*.json`, wall captures, `evidence-chain.json` and main-pointing
ytchan/ytchan-edit builders are **not** replayed by them.

```sh
# --- Provenance ---
git rev-parse HEAD
bun --version
/home/vgpnk/.local/share/fnm/aliases/default/bin/node --version
/usr/bin/tmux -V
/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux -V
/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux -V
ffmpeg -version | head -1
python3 --version

# --- tmux probes (isolated -L server, -f /dev/null, cleaned in finally) ---
bun bin/bettermux.ts probe --tmux-bin /fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux --temp-dir out/showcase/probe-tmp/3.4 --json
bun bin/bettermux.ts probe --tmux-bin /fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux --temp-dir out/showcase/probe-tmp/3.7 --json
bun bin/bettermux.ts probe --tmux-bin /usr/bin/tmux --temp-dir out/showcase/probe-tmp/3.8 --json

# --- bootstrap (repeat per version; <bin> = 3.4/3.7 built bins, /usr/bin/tmux for 3.8) ---
bun bin/bettermux.ts bootstrap --tmux-bin <bin> --temp-dir out/showcase/probe-tmp/<ver> \
  --color '#1e90ff' --out out/showcase/cli/bettermux-<ver>.conf \
  --apply --tmpdir out/showcase/apply-<ver> --socket <unique> --json

# --- deterministic CLI artifacts ---
bun bin/bettermux.ts theme --color '#1e90ff' --emit --fixture 3.7 --json
bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/touch-two.hex --session main --window main:0 --json
bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/nose-up-60.hex --session main --window main:0 --json
bun bin/bettermux.ts omegag --color '#1e90ff' --prefix C-Space --session main --window main:0 --out out/showcase/cli/ds4cc-config.toml --json
bun bin/bettermux.ts verify-image --png /home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png --sidecar /home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png.generation.json --color ff0000 --json
bun bin/bettermux.ts verify-autoresearch --summary /fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/autoresearch-out/summary.json --commits-from /fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2 --json

# --- test and full verification gates ---
bun test
bun scripts/verify-all.ts --json > out/verify-all.json
# (copy out/verify-all.json to out/showcase/cli/verify-all.json and docs/examples/verify-all.json)

# --- branch reproducibility entrypoints (added in this branch) ---
bash scripts/reproduce-showcase.sh      # deterministic CLI regeneration into isolated scratch/out
bun scripts/verify-evidence.ts --json   # offline hash + invariant verifier for this evidence map

# --- ytchan package checks (main checkout artifacts) ---
(cd /home/vgpnk/Projects/ufotmux/out/showcase/ytchan && sha256sum -c SHA256SUMS)          # 46/46 OK, exit 0
(cd /home/vgpnk/Projects/ufotmux/out/showcase/ytchan-edit && sha256sum -c SHA256SUMS)     # 32/32 OK, exit 0
(cd /fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence/demo && sha256sum -c SHA256SUMS)   # 37/37 OK, exit 0
# media is not on PATH; run from ytchan source:
PYTHONPATH=/home/vgpnk/Projects/ytchan/src PYTHONDONTWRITEBYTECODE=1 \
  python3 -m trndsttr_media verify \
  /home/vgpnk/Projects/ufotmux/out/showcase/ytchan/deliverables/youtube/video/showcase-youtube.mp4 \
  --platform youtube --json

# --- not replayed by verifier (live/shared resources) ---
# Wall capture: bash scripts/showcase/launch-wall.sh (main-only, launches 18 interactive omp
# missions on the shared wall/default tmux server and writes main out/showcase/wall/).
# Do not run for verification; wall status/peek/screenshot checks are read-only reads of current
# files only. bridge-*.json are historical captures (service inactive) and cannot be regenerated.
```

Notes: `bridge-*.json` are historical captures, not reproducible; wall files, `evidence-chain.json`
and main-pointing `ytchan` / `ytchan-edit` packages come from live or nondeterministic builders in
the main checkout (`scripts/showcase/build-demo.py`, `scripts/showcase/launch-wall.sh`, inst-13
edit output) and are validated by semantic invariants and `sha256sum -c`, not by frozen-hash
comparison. The `ytchan-edit` package's current `SHA256SUMS` has 32 entries (not 30).

## 6. Known gaps

| # | Gap | Detail / evidence | Impact |
|---|---|---|---|
| 1 | Missing `reports/verification.json` (scratch demo) | Demo evidence `verification.report = "reports/verification.json"`, file absent; `reports/` only has `uploads-dry-run.json`; `build_package.py:412` writes only the string, `verify_package.py` writes no report | Broken evidence-internal reference; package checks must be re-run rather than citing that file |
| 2 | `SHA256SUMS` coverage gaps | Main ytchan 46 entries cover 12 assets + 24 deliverables + 10 slides, **not** `manifest.json`, `reports/`, `evidence/`, `source/`; demo 37 entries cover 13 assets + 24 deliverables, **not** manifest/reports/evidence/source; ytchan-edit 32 entries cover everything except `SHA256SUMS` itself. No top-level `out/showcase/SHA256SUMS`; no wall manifest | Integrity of main ytchan/demo manifests/reports relies on cross-checks; wall files have no hash listing |
| 3 | Showcase builders not on branch base | `scripts/showcase/{build-demo.py,launch-wall.sh}` were untracked in main at lane-1 snapshot (18:58) and later committed on main `9226df9`/`5119369`; absent from branch base `22bb4e6`. They hardcode `/home/vgpnk/Projects/ufotmux`, `ytchan` sibling, scratch paths, shared tmux server. `ytchan-edit` has no checked-in generator | Reproducing ytchan/wall from this branch alone is not possible; builders must be parameterized/ported |
| 4 | Worktree vs main artifact split | Worktree `out/showcase/wall/` empty; before reproduction worktree `out/showcase/cli/` lacked `verify-all.json`, `bun-test.out`, `bun-test-summary.json` (it had `out/verify-all.json` at `out/` root); `scripts/reproduce-showcase.sh` now writes those three into worktree `out/showcase/cli/` and the verifier falls back to main `out/showcase/wall/` (or `--wall-dir`) | Branch-only checkout lacks wall evidence; reproduction fills CLI/test summary from byte-identical sources |
| 5 | Main artifacts live / no wall hash listing | Main checkout concurrently written 18:51–19:15; `status-live.json` (`l2: 7 → null`, hash `0f6b83b6…` → `4b5dc2f3…`), `wall-window.png` (3440×1440 → 860×1414, hash changed), `peek-01.txt` (2,245 → 918 B), extra peeks `02,10,18` appeared, `evidence-chain.json` appeared 19:05, `ytchan-edit/` regenerated 19:12:32 (manifest/SHA/evidence hashes replaced) | Any main hash here is point-in-time; re-read before citing; do not treat main evolutions as frozen without re-check |
| 6 | `ufo-state` live registry / not frozen | `manifest.json` 18 missions `running`, 0 completed; `sessions/` grew 98→148→552 files; `ownerRoot` not a git repo; no file hashes in manifest (only 54 steers hash-match `launch-wall.sh`, 54/54) | Registry state is not immutable evidence; steer hashes are the only reproducible binding |
| 7 | `out/showcase/ufo-rsi/evidence` path mismatch | `build-demo.py` and ytchan evidence declare `out/showcase/ufo-rsi/evidence`; actual evidence lives at `/fast/scratch/ufotmux/showcase/ufo-rsi/evidence` (5 demos, 316 assertions per evidence-chain S6); `out/showcase/ufo-rsi` does not exist | Path reference in ytchan evidence is wrong/misplaced; S6 cannot be re-verified from repo `out/` |
| 8 | `evidence-chain.json` hand-written by main runner | No generator in branch scripts; carries stale DualSense limit line and the unverified 402 line; S0 references `docs/showcase-recon` (32 files in main) while worktree has `docs/recon` (33 files = brief + 32 notes) | Must be treated as showcase-runner metadata; corrections documented here, not in that JSON |
| 9 | `verify-all.ts` semantics & coverage | Skip branches record `ok:true`; hardcoded tmux/rosebuttonapk/rosebutton-agent/autoresearch paths; live checks only 3.4/3.7 (no `live-3.8-*`); does not cover bridge, wall, ytchan, evidence-chain. Linked-worktree path length fixed via `BETTERMUX_VERIFY_TMPDIR` + compact `p34`/`a34` dirs; `tests/integration.test.ts` uses short `out/t` paths | 42/42 currently concrete (0 skipped), but external-path loss silently degrades to skips; full showcase coverage requires `verify-evidence.ts` (80 checks) |
| 10 | Historical artifacts removed | `rosebutton-agent/out` missing; `/fast/scratch/{rb-substrate,rosebutton-impl,rosebutton-substrate,substrate-capability}` missing | 64/64 m_flash, old pixel centres, host 349-binding dictionary, historical autoresearch numbers and any 402 receipt are not re-verifiable (SOURCE only) |
| 11 | Top-level docs were ungraded and partly stale | Base `docs/AXES.md` / `docs/AUTORESEARCH.md` had 0 grading tags and stale rosebutton/hardware statements; main `docs/EVIDENCE.md` (256 lines, sha `f6abb61c…e08a`) still contains stale "No DualSense hardware attached" and main-only paths; this branch doc replaces it | Current branch edits add grades/corrections pointing here; main checkout copy remains stale until parent integrates |
| 12 | ytchan count discrepancies | Scratch 3 s demo: 13 assets, `root=demo`, 3.0 s; main 60 s package: 22 assets, 100 files; `ytchan-edit` SHA256SUMS has 32 hash entries (34 lines) while an earlier note said 30 OK; steers.log "54 lines" is 54 JSON records / 324 physical lines | Always state which package/measurement is meant; do not mix scratch and main counts |
| 13 | Branch verifier scripts verified | `scripts/reproduce-showcase.sh`, `scripts/verify-evidence.ts`, `tests/evidence.test.ts` were added and run on this branch (nested m_ast review PASS/ACCEPT_WITH_FIXES; fixes applied): reproduce exits 0 with 20 byte-identical CLI artifacts, `verify-all` 42/42, `bun test` 218 pass / 2 skip / 0 fail / 3401 expects / 10 files, `verify-evidence` 80/80 with 5 warnings (bridge capture, scratch SHA256SUMS coverage, missing scratch `verification.json`, stale DualSense wording in main ytchan evidence and main evidence-chain) | Remaining warnings are known gaps documented above, not unreported failures |
