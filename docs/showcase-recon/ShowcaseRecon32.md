# ShowcaseRecon32 — tmux sockets & scratch audit (2026-12-18 18:40–18:44 -03)

## Verdict
- **MEASURED:** `/tmp/tmux-1000` holds **6 dead socket files** (`l5v34 l5v37 probe rosebutton-test-absent-264979-c4daf3e5 ufo-probe-3.4 ufo-probe-3.7`), no `default` socket, no tmux server bound to them. Every socket returns rc=1 `no server running on /tmp/tmux-1000/<name>`; inodes/mtimes unchanged by read-only probing. Safe to `rm -f` after an `ss` re-check.
- **MEASURED/SOURCE:** 5 are ufotmux-origin (`probe`, `ufo-probe-3.4/3.7` from project build probes 17:39–17:43; `l5v34/l5v37` from `spatial-actions` lead naming at 18:10); 1 is another agent's (`rosebutton-test-absent-264979-c4daf3e5`, bchrm/rosebutton bridge test 17:50).
- **MEASURED:** Live peer tmux servers churn under `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon*/...` and transiently `/tmp/tmux-1000/ufo_hatch_test` (18:41, gone 18:43). **Never bulk-remove `/tmp/tmux-1000` or active `ShowcaseRecon*` scratch**; only the 6 named stale files.
- **MEASURED:** `/fast` is **not** tight now: 158G used / **646G avail** (20%); `/tmp` 126G avail. R30's 2.9G-free state was externally cleaned (also noted in `ufo-rsi-20261218/REPORT.md` §7).
- **MEASURED:** `/fast/scratch/ufotmux` = **206M and growing** (peer wave active); `/fast/scratch/ufo-rsi-20261218` = **888M** (stable evidence). Safe reclaim candidates ≈ **175M** (details below), none executed by this lane.
- **MEASURED/SOURCE:** Showcase wall opens on `ufo_sighting:1` (`fleet`) through `ufo-sighting.mjs`; isolated recipe = existing `TMUX_TMPDIR` + `UFO_SIGHTING_TMUX_SOCKET=<name>` + `env -u TMUX`; default socket recipe requires `env -u TMUX -u TMUX_TMPDIR -u UFO_SIGHTING_TMUX_SOCKET` because `TMUX` env hijacks bare `tmux`. Opening from read-only substrate also needs `UFO_SIGHTING_STATE_DIR=<scratch>` or a writable copy.

## Existing sockets — `/tmp/tmux-1000` (all `vgpnk:vgpnk` mode 660, size 0)
`ls -la /tmp/tmux-1000` + `env -u TMUX -u TMUX_TMPDIR tmux -f /dev/null -L <name> list-sessions`:
| socket | mtime / inode | list-sessions | attribution (evidence grade) |
|---|---|---|---|
| `probe` | 17:39:06 / 24512 | rc=1 no server running | **INFERENCE:** ufotmux early build probe; R30 (`recon/R30.md:16`, measured 17:34) saw dir empty; 17:39:06 falls in tmux download/build window (tarballs 17:40:30, install 17:43:31). No script in scratch names it. |
| `ufo-probe-3.4` | 17:43:39 / 178 | rc=1 no server running | **INFERENCE (strong):** ufotmux probe binaries; matches `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux` (17:43:31), `probe/reply-3.4.txt` (17:43:40). |
| `ufo-probe-3.7` | 17:43:40 / 188 | rc=1 no server running | **INFERENCE (strong):** ufotmux probe; matches `inst-3.7/bin/tmux` (17:43:32), `probe/` outputs 17:43:44. |
| `l5v34` | 18:10:56 / 24543 | rc=1 no server running | **SOURCE:** exact socket name in `/fast/scratch/ufotmux/leads/spatial-actions/verify-live.ts:138`; leaked under `/tmp` (script's configured `TMUX_TMPDIR` is `leads/spatial-actions/tmux`, which does not exist; invoker env unresolved). |
| `l5v37` | 18:10:56 / 166 | rc=1 no server running | same as `l5v34` (`verify-live.ts:138`). |
| `rosebutton-test-absent-264979-c4daf3e5` | 17:50:36 / 190 | rc=1 no server running | **SOURCE/INFERENCE:** not ufotmux; name template `rosebutton-test-absent-${pid}-${rand}` in `/fast/scratch/bchrm-20261218/rosebutton-export/bridge/test/tmux.test.mjs:92`; observed as stale in `/fast/scratch/bchrm-20261218/recon/B31.md:184` (bchrm agent). |
| `default` | absent (`ls` ENOENT) | — | **MEASURED:** no default tmux server; prior R30 check agrees. |

`/proc/net/unix` had no `/tmp/tmux-1000/*` entries; `ss -xlp` had none for these 6; `fuser -v /tmp/tmux-1000/*` returned none; `ps -eo pid,ppid,args | grep tmux` showed none of these servers.

## TMUX_TMPDIR servers & isolated probe (3.4 / 3.7 / 3.8)
- **MEASURED (18:40–18:43, churn):** `ss -xlp | grep tmux` caught live peer servers only:
  - `/fast/scratch/ufotmux/showcase/tmux-smoke/tmux-1000/ufo_smoke` (pid 835615, `ufo-sighting.mjs __idle`, pid 835738),
  - `recon-tmp/ShowcaseRecon25/tmux/tmux-1000/lane25-37-f2` (pid 837476),
  - `recon-tmp/ShowcaseRecon20/tmp-3.4/tmux-1000/r20-34-f`, `ShowcaseRecon31/tmux/tmux-1000/showcase31-probe`,
  - `/tmp/tmux-1000/ufo_hatch_test` (18:41 live: `tmux -L ufo_hatch_test new-session ... /fast/scratch/ufotmux/showcase/ufo/scripts/ufo-sighting.mjs __idle`; removed by owner by 18:43),
  - `ShowcaseRecon06/tmux/tmux-1000/recon06_cap18` (pid 863270 with live omp panes). No persistent ufotmux-owned server.
- **MEASURED (own scratch probe, `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon32/tmux-probe`, since removed):** `TMUX_TMPDIR=$BASE/tmux`, `unset TMUX`, `-f /dev/null -L sr32-v{34,37,38}-$$`:
  - Socket path is **`$TMUX_TMPDIR/tmux-1000/<socket>`** (tmux creates `tmux-1000` 0700; `TMUX_TMPDIR` itself must already exist — missing dir falls back to `/tmp/tmux-1000`, SOURCE `/fast/scratch/ufotmux/recon/05-rosebutton-bridge-tmux.md:8`).
  - `new-session -d` rc=0; `list-sessions` lists `probe`; **`kill-server` rc=0 leaves the socket file behind on 3.4, 3.7 and 3.8** → must `rm -f` socket explicitly.
  - `list-sessions` on a stale socket returns `no server running on <path>` rc=1 and does **not** unlink it or spawn a server.
  - Bare `tmux` (no `-L`) with empty scratch `TMUX_TMPDIR` targets `$TMUX_TMPDIR/tmux-1000/default` (rc=1 absent; no file created).
  - **`TMUX` env precedence (MEASURED):** with `TMUX=<sockA>,0,0` and a different `TMUX_TMPDIR`, bare `tmux list-sessions` listed **A**; `tmux -L <sockB>` listed **B** (‑L overrides `TMUX`). Hence unset `TMUX` for default-socket use; `-L` is safe even if `TMUX` leaks.
- **Cleanup:** our probe ran `kill-server`, unlinked sockets, removed scratch; `ShowcaseRecon32/` is empty; no process/socket left by this lane.

## Disk usage & live state (MEASURED 18:43–18:44)
- `df -h /fast /tmp`: `/fast` 804G size / 158G used / **646G avail (20%)**; `/tmp` 128G / 2.8G / 126G avail.
- `/fast/scratch/ufotmux` **206M** (was 97M at 18:39 — peers writing): `recon-tmp` 99M (current wave `ShowcaseRecon*` 91M + `03-ytchan-evidence` 6M + old 8 dirs **2.3M**), `autoresearch-runs` 48M (colour-20261218-{1,2}), `tmux` 30M (built 3.4/3.7 + sources + 2.2M tarballs), `showcase` 25M (peer writable copy `/fast/scratch/ufotmux/showcase/ufo` + `shots` 1.8M), `leads` 1.1M, `recon` 672K, `probe` 208K, `fixtures` 108K.
- `/fast/scratch/ufo-rsi-20261218` **888M**: `substrate` 500M (incl. `substrate/target` 468M), `leads` 174M (`lead-phase0` 163M, of which `.omp/natives` 163M + `.omp/agent` 96K; `lead-axes` 11M; `lead-showcase` 12K), `showcase-run` 120M (5 copies ~24–25M: `base-check-26cf0f3`, `final`, `manual1`, `probe0`, `showcase`), `lane-tmp` 54M (21 recon lane dirs, mtime 17:43; R18 36M, R11 8.3M, R29 4.2M, R04 4.1M), `test-tmp` **19M** (582 dirs, 2159 entries, mtime 18:35), `baseline-xsnap` 8M, `improved-xsnap` 9.4M, `xsnapshot-capture` 2.4M, `recon` 1.2M, `improved-config` 524K, evidence dirs ~0.6M.
- **Live state `ufo-rsi-20261218`:** substrate `git status --short` empty, HEAD `58eadde` (`chore(contract): align mirror and conformance vectors...`); no ufo-sighting/run-showcase/ufo-native processes found; `final-showcase-verify.out` = `showcase verify OK: 316 assertions across 5 demos`; `final-showcase-run.out` = 5 demos (exits 2,2,0,0,2) evidence in `showcase-evidence-final`. `substrate/.ufo/sighting` absent. `leads/lead-phase0/.omp/agent/config.yml` is the showcase default `UFO_OMP_GLOBAL_CONFIG_PATH` (`showcase/run-showcase.sh`) — keep. `showcase/run-showcase.sh` is the RSI demo, **not** the UFO wall.
- **Peer wall state (read-only):** `/fast/scratch/ufotmux/showcase/ufo/.ufo/sighting/manifest.json` exists (`schema ufo-sighting-wall-v1`, `ownerRoot /fast/scratch/ufotmux/showcase/ufo`, profile `21:9`, missions `[]` at read); `showcase/smoke-launch.json` shows `status:"detached"`, 1 live mission (`m_f132...`, title `Smoke 1`), `tmux:"ufo_sighting:1"`, `autoOpenWall:true`, capacity 15. `/fast/scratch/ufo-rsi-20261218/substrate/.ufo` has only `cache/` + `scopes/`.

## Safe cleanup candidates (NOT executed; re-check `ss -xlp | grep tmux` first)
1. **6 stale `/tmp/tmux-1000` sockets** (0 B): `rm -f /tmp/tmux-1000/{l5v34,l5v37,probe,ufo-probe-3.4,ufo-probe-3.7,rosebutton-test-absent-264979-c4daf3e5}`. Keep dir `/tmp/tmux-1000` and never touch a socket that `ss -xlp` shows listening (e.g. peers' `ufo_hatch_test`/`ufo_smoke`).
2. `/fast/scratch/ufotmux/recon-tmp/{02-live-probe,03-tmux-37-38-delta,05-rosebutton-bridge-tmux,14-omegag-tmux-detect,15-omegag,16-opdomp-image,27-key-token-diff-34-37,31-spatial-tmux-actions}` — **2.3M** prior-wave scratch (17:48–17:55). **Do not** delete `ShowcaseRecon*` or `03-ytchan-evidence` (current wave, ~97M).
3. `/fast/scratch/ufo-rsi-20261218/test-tmp` — **19M** (stale test debris, no related processes). `/fast/scratch/ufo-rsi-20261218/lane-tmp` — **54M** (recon-wave temp, mtime 17:43, no referencing processes).
4. `/fast/scratch/ufo-rsi-20261218/showcase-run/{base-check-26cf0f3,manual1,probe0,showcase}` — **~99M** duplicate substrate copies; keep `showcase-run/final` (referenced by `final-showcase-run.out`) + `showcase-evidence-final`.
5. Optional: `/fast/scratch/ufotmux/tmux/tmux-{3.4,3.7}.tar.gz` 2.2M; `autoresearch-runs` 48M is evidence — keep.
- **Keep:** `/fast/scratch/ufo-rsi-20261218/substrate` (read-only), `leads/lead-phase0/.omp` (config default + natives), `recon`, snapshots + `showcase-evidence-final`, `publish-result.json` (mode 600, delete token — never print), built tmux binaries, `/fast/scratch/ufotmux/showcase` (peer active), `/fast/scratch/ufotmux/{probe,recon,fixtures,leads}`.

## Exact isolated env for opening the showcase wall (SOURCE + MEASURED)
- **SOURCE:** `substrate/scripts/ufo-sighting-lib/base.mjs:17,23-29,41`: `ROOT`=substrate realpath, `SESSION_NAME="ufo_sighting"`, `WINDOW_INDEX=1`, target `ufo_sighting:1`, window `fleet`, manifest `ufo-sighting-wall-v1`. `base.mjs:316-321`: state dir = `UFO_SIGHTING_STATE_DIR || $ROOT/.ufo/sighting`, manifest `manifest.json`; lock `operation.lock` (`ufo-sighting.mjs:651,768`); queue `$ROOT/.ufo/pending-work.json` (line 1545).
- **SOURCE:** `ufo-sighting.mjs:790-796`: `UFO_SIGHTING_TMUX_SOCKET` (regex `^[A-Za-z0-9_.-]{1,80}$`) → `tmux -L <socket>`; unset → bare `tmux`. Line 802 spawns `tmux` from **PATH** (host `/usr/bin/tmux` 3.8 unless PATH changed). Line 1111 creates `new-session -d -s ufo_sighting -n fleet -x 160 -y 45 ... __idle`; `openWall` (2837+) creates/uses manifest, reconciles, attaches terminal via `terminalLauncher` (`config/ufo.json`: `omarchy-launch-or-focus-tui`, `autoOpenWall:true`; `--no-auto-open` disables launch). Config: `windowPaneCeiling:16`, `maxConcurrentL1:16`, layouts 16:9 3×5 / 21:9 3×6.
- **Dedicated isolated (recommended; matches peer staging pattern):**
  ```bash
  WALL_TMP=/fast/scratch/ufotmux/showcase/tmux-smoke   # MUST exist (mkdir -p); else tmux falls back to /tmp
  mkdir -p "$WALL_TMP"
  env -u TMUX TMUX_TMPDIR="$WALL_TMP" UFO_SIGHTING_TMUX_SOCKET=ufo_smoke \
    PATH="$HOME/.local/share/fnm/aliases/default/bin:$PATH" \
    node /fast/scratch/ufotmux/showcase/ufo/scripts/ufo-sighting.mjs open --no-auto-open
  # socket = $WALL_TMP/tmux-1000/ufo_smoke (65 bytes; sun_path ≤107)
  # every verb/attach must reuse: TMUX_TMPDIR="$WALL_TMP" UFO_SIGHTING_TMUX_SOCKET=ufo_smoke
  env -u TMUX TMUX_TMPDIR="$WALL_TMP" tmux -L ufo_smoke list-sessions
  ```
  Use the peer's writable copy `/fast/scratch/ufotmux/showcase/ufo` (or a fresh copy under scratch); **do not run `open` against read-only substrate without `UFO_SIGHTING_STATE_DIR=/fast/scratch/.../ufo-state`** because it writes `.ufo/sighting/{manifest.json,operation.lock}` + `.ufo/pending-work.json` under `$ROOT/.ufo`.
- **Default socket (not isolated):** `env -u TMUX -u TMUX_TMPDIR -u UFO_SIGHTING_TMUX_SOCKET <cmd>` → bare `tmux` / wall targets `/tmp/tmux-1000/default` (currently absent; first `open`/`new-session` creates it). `unset TMUX` is mandatory (measured hijack).
- **Cleanup sequence (measured pitfall: kill-server leaves socket):** `tmux -f /dev/null -L <socket> kill-server; rm -f "$TMUX_TMPDIR/tmux-1000/<socket>"`; if using default socket, `tmux kill-server; rm -f /tmp/tmux-1000/default` (only if you own/opened it).

## Remaining unknowns
- **INFERENCE gap:** exact process/command that created `l5v34`/`l5v37` under `/tmp` (name matches `verify-live.ts:138`, but its configured `TMUX_TMPDIR` is absent and no script passes default `/tmp`); `probe` command likewise not recorded.
- `lead-phase0/.omp/natives` (163M) purpose not inspected beyond size; keep unless its owner confirms disposable.
- Live peer tmux servers/state change minute-to-minute; re-measure before any cleanup.
