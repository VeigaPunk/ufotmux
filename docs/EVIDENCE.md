# bettermux / ufotmux — verification evidence (2026-12-18)

All numbers below were observed on this host on 2026-12-18. Evidence grades: **MEASURED** =
command + observed output, **SOURCE** = file:line, **INFERENCE** = marked. The 32 showcase recon
reports are in `docs/showcase-recon/` (copied from the gitignored
`.tower/recon/showcase-20261218/`).

## 1. Axes, godspeed and the 32-lane recon wave

- Axes named before dispatch: **deliverable** (bettermux rebuild), **integration** (rosebutton,
  rosebuttonxxt, omegag, bridge), **ufo-wall** (hatch open, 18 concurrent interactive omp),
  **ytchan-demo** (trndsttr-media package), **evidence** (measured chain, limits).
- One wave of **32 read-only `ufo-scout-m_flash` lanes** (AMR latest `m_flash` = DeepSeek V4.1
  Flash 1214 via OMP routing), validated with `/fast/scratch/ufo-rsi-20261218/substrate/scripts/ufo-swarm-wave.mjs`
  (`waveMinLanes 32`, policy source `config`; all 32 spawn lanes, 0 resumes). Reports:
  `docs/showcase-recon/ShowcaseRecon01.md` … `ShowcaseRecon32.md` (32/32 written, 516 KB).
- Key measured recon facts used by the build:
  - tmux 3.4/3.7/3.8 fixtures match fresh isolated probes byte-for-byte; bindings 260/275/308,
    commands 90/91/92; facets 0/11, 7/11, 11/11; DECRQSS `1b5031247220713020711b5c`, DECRQM
    `1b5b3f31323b322479` on 3.7/3.8, empty on 3.4.
  - Unquoted `#rrggbb` in tmux config starts a comment and swallows the next line; hex colours
    are emitted quoted. tmux 3.7 `list-keys -T <table>` has a single-row status-message bug;
    verification uses full `list-keys`.
  - `rosebutton-agent/out` was removed by an external sweep; surviving real artifacts are
    `rosebuttonapk/out/round2-image-verify/red-square.png` (+ sidecar, center `246,2,3`, sha
    `af7b3064…`) and `rosebutton-agent/eval/fixtures/apple.png` (center `199,9,4`, `caBX`).
  - Sightseeing wall ceilings: upstream snapshot `maxConcurrentL1=16`, `windowPaneCeiling=16`;
    21:9 layout 3×6 = 18. An isolated snapshot with both gates at 18 admits 18 default-wall
    missions and refuses the 19th with `L1_CEILING_EXCEEDED` (probed by lanes 06/30).
  - `ufo run` is not a Rust CLI subcommand; the canonical run is `ufo self-iter` and the
    executable-axis showcase (`showcase/run-showcase.sh` + `verify.sh`).
  - ytchan `media` is not installed on PATH; run from source with
    `PYTHONPATH=/home/vgpnk/Projects/ytchan/src python3 -m trndsttr_media`. Covers target
    `generation.targets.cover`; compose refuses overwrite; metadata synthetic media requires
    matching surface/field/value; uploads are dry-run unless `--execute --yes`.

## 2. Tower slices (8 m_flash leads, isolated worktrees)

All leads worked in `/home/vgpnk/Projects/ufotmux/.tower/worktrees/<slice>` on branches
`tower/bettermux/<slice>` (base `4d17348`) and committed only owned paths.

| Slice | Lead commit | Slice tests observed | Nested m_ast |
| --- | --- | --- | --- |
| tmux-core | `5383444` | 23 pass / 0 fail (277 expects; live 3.4/3.7 probe + cleanup) | 2 reviews, fixes then approve-with-nits |
| theme | `b76d1b6` | 28 pass / 0 fail (1099 expects) | 2 reviews, PASS |
| bootstrap | `f7fd4fd` | 18 pass / 0 fail (129 expects; live apply 3.4/3.7) | 1 review, 5 fixes then re-test |
| spatial-core | `cc5b786` | 26 pass / 0 fail (492 expects) | none spawned |
| spatial-actions | `fc09345` | 27 pass / 0 fail (330 expects; replayed on 3.4/3.7) | 1 review, fixes incl. `$` escaping |
| omegag | `57d3fc2` | 20 pass / 0 fail (492 expects) | none spawned |
| image-verify | `1c2d399` | 23 pass / 2 skip / 0 fail (236 expects) | 1 review, date-roundtrip fix |
| autoresearch | `5516f94` | 22 pass / 0 fail (142 expects) | none spawned |

All eight merged into `main`; parent integration commit **`22bb4e62`** adds
`bin/bettermux.ts`, `src/cli.ts`, `src/assemble.ts`, `scripts/verify-all.ts`,
`tests/integration.test.ts`, `agents/` (UFO role cards) and `config/{ufo.json,mission-nightcall.yml}`.

## 3. Integration gates (MEASURED)

- `bun test` → **201 pass / 2 skip / 0 fail**, 3343 `expect()` calls across 9 files
  (`out/showcase/cli/bun-test.out`). The 2 skips are the two removed `rosebutton-agent/out`
  artifacts in `tests/image.test.ts` (the surviving artifacts are tested separately and pass).
- `bun scripts/verify-all.ts --json` (`schema bettermux-verify-all-v1`) → **ok true, 42/42
  checks** (`out/showcase/cli/verify-all.json`, `docs/examples/verify-all.json`).
- CLI evidence captured under `out/showcase/cli/`: `probe-{3.4,3.7,3.8}.json`,
  `bootstrap-{3.4,3.7,3.8}.json` + configs, `theme-3.7.json`, `spatial-{touch-two,nose-up}.json`,
  `omegag.json` + `ds4cc-config.toml`, `verify-image-red.json`, `verify-autoresearch.json`,
  `bridge-{health,clock,dictionary}.json` + `bridge-summary.json`.

## 4. tmux 3.4 vs 3.7 vs 3.8 (MEASURED live)

`bun bin/bettermux.ts probe --tmux-bin … --temp-dir out/showcase/probe-tmp/<v>` (isolated `-L`
server, `-f /dev/null`, cleaned):

| Metric | tmux 3.4 | tmux 3.7 | tmux 3.8 |
| --- | --- | --- | --- |
| Version | `tmux 3.4` | `tmux 3.7` | `tmux 3.8` |
| Bindings / tables / commands | 260 / 4 / 90 | 275 / 4 / 91 | 308 / 5 / 92 |
| Facets supported | 0 / 11 | 7 / 11 | 11 / 11 |
| DECRQSS reply | `""` (no reply) | `1b5031247220713020711b5c` (cursorStyle 0) | same |
| DECRQM ?12 reply | `""` (no reply) | `1b5b3f31323b322479` (steady) | same |
| prompt-cursor-* | absent | present | present |
| prompt-command-cursor-colour | absent | absent | present |
| floating panes / line numbers / move | no / no / no | yes / yes / no | yes / yes / yes |

`bootstrap --tmux-bin … --color '#1e90ff' --apply` on each binary:

- 3.4: `ok: true`, 11 bindings applied, 0 errors; config has `cursor-style block`,
  `cursor-colour "#78bcff"`; no `prompt-cursor-*`/`prompt-command-cursor-*`.
- 3.7: `ok: true`, 11 bindings; adds `prompt-cursor-style`, `prompt-cursor-colour`,
  `prompt-command-cursor-style`.
- 3.8: `ok: true`, 11 bindings; adds `prompt-command-cursor-colour`.
- All emitted `set -g` option names validated against that version's fixtures: **0 unknown**;
  bindings use the `bettermux` table + free prefix entry key `b`.

## 5. rosebutton + rosebuttonxxt integration (MEASURED)

- **Dictionary:** 3.4 = 260 bindings / 4 tables (`copy-mode 72, copy-mode-vi 87, prefix 85, root 16`),
  3.7 = 275 / 4 (`75,88,88,24`), 3.8 = 308 / 5 (`78,88,move 19,93,30`), 0 errors, 0 issues.
  Resolution: `C-b c` → `new-window`; `C-b z` → `resize-pane -Z`; 3.8 `C-b g 1` → `move-pane -P top-left`.
- **Colour core:** 43 notations / 37 parseable; `#1e90ff` → hex6 `#1e90ff`, tmux-colour `colour33`,
  tmux-rgb `fg=#1e90ff`; `rgb(199,9,4)` → `#c70904`, `colour160`; Node 24 and Bun 1.4 identical.
- **PNG + theme:** `apple.png` 1024×1024 center `[199,9,4,255]` (`#c70904`, `caBX:23660`), theme
  `base #c70904`; `red-square.png` 1024×1024 center `[246,2,3,255]`, `caBX:21887`, sha
  `af7b3064…ba8d1`. `verify-image` → **38 checks, ok true**, max channel delta 21, coverage 1.0.
- **Live bridge:** `rosebutton/bridge/server.mjs --port 15181 --evdev off --tmux-socket bridge37
  --no-public-origins --token-file <scratch>` against isolated tmux 3.7 started with
  `bettermux-3.7.conf`: unauthenticated `/health` → HTTP 401; authenticated `/health` →
  `{ok:true, service:"rosebutton-bridge", version:1, sessions:0}`; `/tmux/dictionary` →
  `version:"tmux 3.7"`, `prefix:"C-b"`, `prefix2:"None"`, `listKeysLines:287` (275 default +
  11 `bettermux` + 1 prefix entry), `listCommandsLines:91`, `errors:[]`, `usedProbe:false`
  (`docs/examples/rosebutton-bridge-summary.json`).

## 6. DualSense spatial → tmux 3.4/3.7-safe actions (MEASURED)

- `rest.hex` → usb, 50 reports, 249.665 Hz, pitch −9.854°, roll −0.273°, tilt `flat face up`,
  battery 100%, nav none; no action emitted.
- `touch-two.hex` → touches slot 0 (id 3) cell 0,0 `top-left` and slot 1 (id 7) cell 2,2
  `bottom-right`; lowest slot action `select-pane -t main:0.{top-left}`.
- `nose-up-60.hex` → pitch 60.00°, tilt `nose up 60 deg`; action
  `if-shell -F -t main:0 '#{pane_in_mode}' 'send-keys -X -t main:0 page-up' 'copy-mode -u -t main:0'`.
- Verified: `roll-right/left-45` → `tilted right/left 45 deg`; `pitch-roll-30-45` → 30°/45°;
  `upside-down` → `upside down`; `left-stick-up` nav up; `dpad-up-right` nav up-right;
  planner dedupes a repeated snapshot. All actions carry explicit `-t`; none use `new-pane`,
  `copy-mode -d/-S`, or `display-message -C`. Representative actions were replayed on isolated
  tmux 3.4 and 3.7 servers with rc=0 (lead measurement).

## 7. omegag compatibility (MEASURED)

- `emitOmegaGConfig` (theme `#1e90ff`, prefix `C-Space`) → 72-line TOML, 0 warnings, all 21 controls
  + 21 `_long` keys present, `[tmux] auto_detect = false`, `prefix = 'Ctrl+Space'`, `[lightbar]`
  `r = 30`, `g = 144`, `b = 255`, explicit `-t main:0` / `-t main` targets.
- Key compat on fixture prefix tables: 3.4 83 accepted / only `DC`, `PPage` rejected; 3.7 86 accepted /
  only `DC`, `PPage` rejected. Full-table recon via real omegag source: 3.4 145 accepted / 5 short or
  quoted rejected + 18 mouse (23 not accepted); 3.7 145 accepted / 8 rejected + 26 mouse (34 not
  accepted). No `ds4cc` binary is built on this host (`target/` absent); schema validated from source.

## 8. Recursive self-improvement evidence (MEASURED)

- `verify-autoresearch --summary /fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/autoresearch-out/summary.json
  --commits-from <run> --json` → `ok: true`, `improved: true`, baseline 49.5 → best 35.36 µs/colour
  (28.6%), `outcome:"capped"`, `ompExitCode:0`, `promptCompleted:true`, `guardFailedEver:false`,
  `auditFailedEver:false`, `outsideScope:[]`, 1 commit (`3f8f117e`) touching only `work/color/*`.
- Negative sample `colour-20261218-1` (`outcome:"timeout"`, aborted, no improvement) is rejected by
  the verifier (measured in the slice tests). `verify-all.ts` includes the autoresearch check.

## 9. UFO run with the hatch open — canonical self-iter showcase (MEASURED)

- Isolated snapshot `/fast/scratch/ufotmux/showcase/ufo-rsi-src` (clone of UFO substrate HEAD
  `58eadde`); `showcase/run-showcase.sh --name ufotmux-showcase --base /fast/scratch/ufotmux/showcase/ufo-rsi/run
  --evidence /fast/scratch/ufotmux/showcase/ufo-rsi/evidence` with the pinned CLI
  `/home/vgpnk/.cache/ufo-rsi-target-showcase/debug/ufo` and candidate global config
  `lead-phase0/.omp/agent/config.yml` → exit 0 in ~20 s.
- `showcase/verify.sh /fast/scratch/ufotmux/showcase/ufo-rsi/evidence` → **`showcase verify OK: 316
  assertions across 5 demos`**. Outcomes: `default-2` exit 2 `budget_halt`; `default-6` exit 2
  `blocked`; `theater-2` exit 0 `saturated`; `exec-improve-2` exit 0 `saturated` (metric 7→9,
  delta +2 observed, accepted); `exec-regress-1` exit 2 `budget_halt` (metric 7→3, delta −4,
  regression rejected). `missionGoal` stays `unverified`; provenance `paper-parity`.

## 10. UFO hatch wall — 18 concurrent interactive omp instances (MEASURED)

- Self-contained sighting snapshot `/fast/scratch/ufotmux/showcase/ufo` (archive of substrate HEAD
  `58eadde`) with `windowPaneCeiling=18` and `maxConcurrentL1=18` (upstream 16/16; identical to
  `config/ufo.json` in this repo). State under `/fast/scratch/ufotmux/showcase/ufo-state`.
- Hatch opened with `ufo-sighting open --geometry 3440x1440` on the default tmux server:
  `status:"attached"`, `hatch:"open"`, `attachedClientCount:1`, profile `21:9` (3×6, cap 18).
  Alacritty window class `org.omarchy.ufo-sighting`, fullscreen 3440×1440 when captured.
- bettermux config applied to the wall tmux server (`tmux source-file bettermux-3.8.conf` during
  capture: 11 `bettermux` bindings + prefix entry `b`, `status-style "bg=#092b4d,fg=#78bcff"`,
  `cursor-style block`, `cursor-colour "#78bcff"`; `source-file` rc 0 on second pass).
- 18 showcase worktrees created via `omp worktree add -C /home/vgpnk/Projects/ufotmux -b ufo/showcase-inst-NN
  .tower/showcase-wt/inst-NN HEAD` (branches `ufo/showcase-inst-01..18` at `22bb4e6`).
- 18 missions launched via `ufo-sighting launch --run-id showcase-NN --session-id sess-showcase-NN
  --no-open --auto-open --geometry 3440x1440 -- omp --cwd <wt> --session-dir <state>/sessions/inst-NN
  --no-title --no-lsp --motion reduced --max-fps 15 --model @m_flash --config config/mission-nightcall.yml
  --config bounds.yml` in 3 waves of 6 (script `scripts/showcase/launch-wall.sh`). Each mission is an
  interactive omp TUI (`omp` argv accepted by `ufo-sighting` preflight; no `-p`/`--mode`).
- Each mission steered through the wall: `/skill:godspeed` → `/skill:eurekabutwwkd` → `Read
  /fast/scratch/ufotmux/showcase/prompts/inst-NN.md and execute it now.` (54 steers, log
  `out/showcase/wall/steers.log`; steer counts 3 per mission).
- Observed after launch/steer (`out/showcase/wall/status-live.json`, `status-after-launch.json`):
  `missionCount:18`, `completed:0`, `stopped:0`, levels `l1:18`, `l3:0`, phases `working:18`,
  profile `21:9`, capacity 18, hatch open attached. With transcripts >2 MiB the wall reports
  `l2:null` status `opaque` while tracking `knownMissionDelegates` (26–32) and
  `observedChildSessions` (20–22) from host-child-session transcripts. `tmux list-panes` shows
  19 panes (1 overview + 18 mission panes) in the 3440×1440 341×63 window.
- Peeks (`out/showcase/wall/peek-01.txt`, `peek-05.txt`, `peek-10.txt`) show missions dispatching
  their recon waves and working through tasks (e.g. `DICTParseAudit`, `ConfigAudit`,
  `ThemeAxisScout`, `ColorMatrixScout`, `DualSenseDecoder`, `OmegaGAxis`, `ReconImageClip`, etc.).
- Screenshot full 3440×1440: `out/showcase/wall/wall-window-3440.png` (sha256 recorded in
  `out/showcase/evidence-chain.json`); downscaled copy `docs/examples/wall-18-panes.jpg`.
- The wall remains live with the hatch open and 18 instances running; the showcase copy, state
  dir and `.tower/showcase-wt` are intentionally preserved.

## 11. ytchan (trndsttr-media) demonstration package (MEASURED)

Built by `python3 scripts/showcase/build-demo.py` into `out/showcase/ytchan/` (42 MB, 100 files):

- 10 slides 1920×1080 rendered with PIL from the live evidence above (real wall screenshot on slide
  8); ffmpeg assembled a **60.0 s** 30 fps H.264/AAC source (`source/showcase-source.mp4`).
- `media timeline` script (`title card` … `ytchan package`, end `01:00`) → 10 cues, 10 chapters.
- `media edit` per platform with style (font 38 px captions, accent flashes, badge overlay) and
  synthesized SFX (pad bed + 9 cue blips + end chime): outputs verified **5/5 `ok:true`**:
  youtube/vimeo/pornhub 1920×1080 (5,273,859 B), tiktok/x 1080×1920 (3,813,150 B); each has
  `*.manifest.json`, poster, probe, loudness, edit/metadata reports.
- Covers via `media compose cover` (offline Chromium, background + sidecar, 4 composed covers +
  1 Pornhub frame thumb at 640×360); metadata with chapters/tags and synthetic-media declarations
  for youtube/vimeo/tiktok/x (pornhub `null` per profile).
- Upload dry-runs: **15 reports, 0 live** — webbridge `dry_run` 5, agent-browser `dry_run` 5,
  Vimeo API `dry_run` 1, API `unavailable` 4 (youtube/tiktok/x/pornhub; tokens unset).
- `manifest.json` (`summary: platforms 5, videos_verified 5, covers 5, metadata 5, upload_reports 15,
  upload_live 0, all_checks_ok true`), `SHA256SUMS` **46/46 OK**, evidence JSON
  `evidence/ufotmux-showcase-2026-12-18.json` (`schema trndsttr-media/evidence/v1`).
- Copied summaries: `docs/examples/showcase-manifest.json`,
  `docs/examples/ufotmux-showcase-evidence.json`, `docs/examples/showcase-evidence-chain.json`.

## 12. Limits and environment notes

- No paid image generation was attempted in the showcase (AMR image balance previously returned
  HTTP 402 `insufficient_balance`); image verification uses the surviving real `red-square.png` +
  `apple.png` and synthetic fixtures.
- No DualSense hardware attached (`lsusb`/hidraw show none); spatial results come from rosebutton
  fixtures and geometry parity.
- Uploads/publications are dry-run only; no live platform calls, publishing or deployment occurred.
- The UFO sighting configuration is a self-contained snapshot with ceilings raised 16 → 18 to match
  the 21:9 3×6 wall; 18 instances run with a shared-host bounds overlay (`task.maxConcurrency=1`,
  `maxRecursionDepth=2`, advisor off, retries 2). This is documented in the prompt and evidence.
- The host desktop is shared with other live sessions; an external fullscreen terminal can take
  focus, so the hatch window may be un-fullscreened after the 3440×1440 capture. The hatch remains
  open and attached (`attachedClientCount:1`, `hatch:"open"`).
- rosebutton's checkout is intact at HEAD `f1ff264` (the earlier zeroed-files anomaly is resolved);
  all sibling repos were treated as read-only.

## 13. Reproduction commands

```sh
# deliverable checks
cd /home/vgpnk/Projects/ufotmux
bun test
bun scripts/verify-all.ts --json

# ytchan showcase package (uses out/showcase/cli + out/showcase/wall evidence)
python3 scripts/showcase/build-demo.py
(cd out/showcase/ytchan && sha256sum -c SHA256SUMS)

# canonical ufo self-iter showcase
cd /fast/scratch/ufotmux/showcase/ufo-rsi-src
UFO_CLI_BIN=/home/vgpnk/.cache/ufo-rsi-target-showcase/debug/ufo \
UFO_OMP_GLOBAL_CONFIG_PATH=/fast/scratch/ufo-rsi-20261218/leads/lead-phase0/.omp/agent/config.yml \
bash showcase/run-showcase.sh --name ufotmux-showcase \
  --base /fast/scratch/ufotmux/showcase/ufo-rsi/run \
  --evidence /fast/scratch/ufotmux/showcase/ufo-rsi/evidence
bash showcase/verify.sh /fast/scratch/ufotmux/showcase/ufo-rsi/evidence

# UFO hatch wall (hatch already open; launches 18 interactive omp missions)
bash scripts/showcase/launch-wall.sh
```
