# ShowcaseRecon16 — spatial→tmux actions on tmux 3.4 & 3.7

## Verdict
- **No spatial→tmux mapper exists in rosebutton-agent** (SOURCE): `rb_spatial` (`extension/index.ts:92-104`) only emits a `SpatialSnapshot`; there is no `select-pane`/`resize-pane`/`copy-mode`/`send-keys` call anywhere in `src/pad` or `src/spatial` (grep hits only `extension/index.ts:35` key-table description `copy-mode-vi`). Doc 31's action tables are a design proposal, not existing code.
- **All listed commands exist in both 3.4 and 3.7** (MEASURED): `list-commands` gives **90** (3.4) vs **91** (3.7) commands; the only name diff is **`new-pane`** (3.7-only). Doc 31's "89/90" count is off by one; diff is still exactly `new-pane`.
- **Verified common flags** (MEASURED, `list-commands` + live probes): `select-pane -t <pane|win> -L/-R/-U/-D/-Z`, `resize-pane -t <pane|win> -L/-R/-U/-D N -x/-y -Z`, `if-shell -F -t <pane|win>`, `copy-mode -t/-u/-q`, `send-keys -t/-X`, `previous-window/next-window/last-window -t <session>`, `display-message -p -t <pane> '#{...}'`, `next-layout/previous-layout -t <win>`.
- **3.7-only, avoid** (MEASURED): `new-pane` (3.4: `unknown command: new-pane` rc=1; 3.7 creates floating pane), `copy-mode -d`/`-S` (3.4: `command copy-mode: unknown flag -d/-S` rc=1; 3.7 rc=0), `display-message -C` (3.4 unknown flag rc=1; 3.7 rc=0), `main-horizontal-mirrored` layout (3.4 `invalid layout` rc=1; 3.7 rc=0).
- **Doc 31 correction (MEASURED)**: `select-layout -t <win> next-layout` is **invalid in both** (`invalid layout: next-layout`, rc=1). Use the separate commands `next-layout -t <win>` / `previous-layout -t <win>` (both rc=0). Doc 31's D-table `options` row is wrong.
- **Detached `-t` is mandatory** (MEASURED): after creating `s1` then `s2`, `display-message -p` with no `-t` returned `s2:0.%5` and `select-pane -L` with no `-t` changed **s2**'s active pane (`%5→%4`), leaving `s1:0` untouched. Always pass `-t <sess>:<win>` (active pane) or `-t %<id>`.
- **Edge/wrap and resize pitfalls** (MEASURED): `select-pane -L/-R` and `{left-of}/{up-of}` **wrap** with rc=0; `resize-pane -L/-U` **shrinks** the target pane while `-R/-D` expands it; `send-keys -X` outside copy-mode is rc=1 `not in a mode`; `copy-mode -u` while already in copy-mode pages up again (`scroll_position` 38→76); `copy-mode -q` is idempotent rc=0.
- **Layout rounding differs 3.4 vs 3.7** (MEASURED, 120x40, 2-pane): `even-horizontal` 3.4 `59x40`/`60x40` vs 3.7 `60x40`/`59x40`; `even-vertical` 3.4 `19`/`20` high vs 3.7 `20`/`19`; `window_layout` checksums differ (`010f` vs `f91e`). Never cache pane pixel rects.
- **Detached client commands fail** (MEASURED): `switch-client -t s1` → `no current client` rc=1; `display-panes -t s1` → `can't find client: s1` rc=1.

## Evidence

### 1. rosebutton-agent pad/session + spatial code (SOURCE)
- `src/pad/session.ts:69-84` — `readPadWindow`: `RB_PAD_FIXTURE` → `readFixtureReports`/`decodePadReports`, else live hidraw read; returns `{windowMs, hid, samples}`.
- `src/pad/index.ts:12-32` — `BUTTON_FIELDS` maps DualSense fields (`buttons0.cross`…`buttons2.edge_right_paddle`); `:91-104` `buttonNames` inserts dpad `up/down/left/right` from `hatToDpad(buttons0.hat)`; `:107-116` `touchPart` normalises `touch0/1.x/y` by 1920x1080.
- `src/spatial/index.ts:19-49` — `spatialTool` builds `SpatialSnapshot`; `:51-55` `stickFromFields` (`-normalizeStick(y)` so +y is up); `:57-74` `readTouches` keeps active slots in order `touch0`, `touch1`.
- `src/spatial/geometry.ts:6-19` — 8 directions, 9 touch zones, `STICK_DEADZONE=0.2`; `:65-75` snapshot schema `{window_ms, transport, rate_hz, reports, pose{pitch_deg,roll_deg,tilt}, nav, sticks{left,right}{dir,magnitude,x,y}, dpad, touches[]{slot,id,raw_x,raw_y,norm_x,norm_y,cell_x,cell_y,zone}}`.
- `src/spatial/geometry.ts:82-114` — `directionOf` (half-open 22.5° sectors), `stickState` (clamp 1), `dpadDirection`, `navDirection` priority dpad > left stick > right stick; `:117-135` `touchInfo` (`cell = floor(raw*3/1920|1080)` clamp 0..2).
- `src/pad/measure.ts:24-30` — `TILT_DEAD_ZONE_DEG=15`, `TILT_ON_SIDE_DEG=60`, `TILT_UPSIDE_DOWN_UP_Y=-0.7`; `:144-158` `tiltWords` (`flat face up`, `tilted left/right`, `nose up/down`, `on its side`, `upside down`).
- `src/pad/constants.ts:7-8` — touch panel 1920x1080. `extension/index.ts:78-104` — `rb_pad` and `rb_spatial` tool schemas (`window_ms` only).

### 2. Command/flag matrix (MEASURED — `tmux -L <sock> -f /dev/null list-commands`)
```
3.4: copy-mode [-eHMuq] [-s src-pane] [-t target-pane]
3.7: copy-mode [-deHMqSu] [-s src-pane] [-t target-pane]
3.4/3.7: select-pane [-DdeLlMmRUZ] [-T title] [-t target-pane]
3.4/3.7: resize-pane [-DLMRTUZ] [-x width] [-y height] [-t target-pane] [adjustment]
3.4/3.7: if-shell [-bF] [-t target-pane] shell-command command [command]
3.4/3.7: send-keys [-FHKlMRX] [-c target-client] [-N repeat-count] [-t target-pane] key ...  (3.7: [key ...])
3.4/3.7: previous-window/next-window [-a] [-t target-session]; last-window [-t target-session]
3.4/3.7: display-message [-aIlNpv] ... [-t target-pane] [message]   (3.7 adds -C)
3.7 only: new-pane (newp) [-bdefhIklPvZ] ... [-t target-pane] [shell-command ...]
3.4/3.7: select-layout [-Enop] [-t target-pane] [layout-name]; next-layout/previous-layout [-t target-window]
```
Source corroboration: `tmux-3.4/cmd-copy-mode.c:33` args `eHMs:t:uq` vs `tmux-3.7/cmd-copy-mode.c:33` `deHMqSs:t:u`; `tmux-3.7/cmd-split-window.c:37-40` defines `new-pane` (no `new-pane` in 3.4); `tmux-3.4/cmd-display-message.c:42` vs `tmux-3.7/cmd-display-message.c:42` (`-C` added); `cmd-select-pane.c:36`, `cmd-resize-pane.c:39/43`, `cmd-if-shell.c:45`, `cmd-send-keys.c:36` identical across versions; `cmd-select-window.c:46/59/72` defines next/previous/last-window in both.

### 3. Isolated live probe (MEASURED)
Setup per version: `TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon16/tmux-<ver>`, `tmux -L r16-<ver> -f /dev/null new-session -d -s s1 -x 120 -y 40`; all `env -u TMUX -u TMUX_PANE`; `kill-server` + socket unlink + `rmdir` cleanup. Outputs saved in `out-3.4.txt`, `out-3.7.txt`, `out2-3.4.txt`, `out2-3.7.txt`; scripts `probe.sh`, `probe2.sh`. Both versions produced byte-identical outputs except where noted.
```
2-pane hsplit: %0 0,0 60x40 | %3 61,0 59x40
select-pane -t s1:0 -L: active %0; -L again: %3 (wrap); -R: %0; -U single row rc=0
select-pane -t 's1:0.{top-left}' rc=0; 's1:0.{center}' rc=1 can't find pane: {center}; 's1:{top-left}' rc=1 can't find window
4-pane tiled tokens: s1:0.{top-left,top,top-right,left,right,bottom-left,bottom,bottom-right} all rc=0; {left-of}/{up-of} rc=0 (wrap)
resize-pane -t %0 -L 3: %0 57 / %3 62; -R 2: %0 59 / %3 60; -x 20%: %0 24 / %3 95; -Z: zoom flag 1→0
copy-mode -t %0: pane_in_mode=1; copy-mode -u: mode=1; copy-mode -u again: scroll_position 38→76
copy-mode -q: mode=0; -q again rc=0; copy-mode -d / -S: 3.4 rc=1 unknown flag, 3.7 rc=0
send-keys -X -t %0 scroll-up (not in mode): rc=1 [not in a mode]; in copy-mode rc=0 (scroll-up, page-down)
if-shell -F -t %0 '#{pane_in_mode}' 'send-keys -X -t %0 scroll-up' 'copy-mode -t %0': mode 0→1 (else branch); repeat rc=0 (then branch)
if-shell -F -t s1:0 (window target) same behavior; send-keys -t %0 'echo R16_HELLO' Enter → capture-pane shows R16_HELLO
next-window -t s1: active 0→1; previous-window: 1→0; select-window s1:2 then last-window: 2→0; select-window s1:+: 0→1
single window: next-window rc=1 [no next window]; previous-window rc=1 [no previous window]; last-window rc=1 [no last window]
select-window -t s1:99 rc=1 [can't find window: 99]
detached s1+s2: no -t display-message → s2:0.%5; no -t select-pane -L changed s2 %5→%4, s1 unchanged
switch-client -t s1 rc=1 [no current client]; display-panes -t s1 rc=1 [can't find client: s1]
display-message -p -t s1:0 formats: 120x40 %0 0,0 120x19 active=1 mode=0 zoom=0
3.7 new-pane -d -t s1:0 -x 20 -y 5: rc=0, list-panes adds %4 4,2 20x5; 3.4 rc=1 unknown command: new-pane
display-message -C: 3.4 rc=1 unknown flag -C; 3.7 rc=0
layouts: select-layout next-layout rc=1 [invalid layout: next-layout] both; next-layout -t s1:0 rc=0; previous-layout rc=0 both
3.4 vs 3.7 layout rounding: even-horizontal 59x40/60x40 vs 60x40/59x40; even-vertical 19/20 vs 20/19; tiled identical
```
Note: the tmux socket is created at `$TMUX_TMPDIR/tmux-<uid>/<socket>`, not directly in `$TMUX_TMPDIR`; cleanup must unlink that path (initial cleanup missed it, then removed; no sockets/processes remain).

## Implications for bettermux
- Action generator: always emit explicit `-t <sess>:<win>` (active pane) or `-t %<id>` (fixed pane); never rely on current session/client when detached.
- Keep the 3.4/3.7 common subset: no `new-pane`, no `copy-mode -d/-S`, no `display-message -C`, no `main-*-mirrored` layout, no `switch-client` without a client name.
- Layout cycling: emit `next-layout -t <win>` / `previous-layout -t <win>` (not `select-layout ... next-layout`).
- Mode-dependent scroll: `if-shell -F -t <win|%pane> '#{pane_in_mode}' 'send-keys -X -t <win|%pane> scroll-up' 'copy-mode -t <win|%pane>'` works on both; format is evaluated without a shell.
- Geometry: query `list-panes -t <win> -F '#{pane_id} #{pane_left} #{pane_top} #{pane_width} #{pane_height}'` per action; token targets `-t <sess>:<win>.{top-left}` etc. work on both but `{center}` errors and edge tokens/select-pane wrap.
- Mapping inputs from rosebutton-agent snapshot: `nav`/`dpad`/sticks for `select-pane`; left/right stick magnitude for `resize-pane` step; `pose.tilt` words for `copy-mode -u`/`-q`/resize; `touches[].zone` for `select-pane -t <win>.{zone}` (center = no-op or active pane); window buttons for `previous-window`/`next-window`/`last-window`.
- Pitfall: detached `select-pane -L/-R` at an edge wraps and returns rc=0 — if non-wrapping is wanted, check geometry first or accept wrap.

## Open questions
- 3.7 floating-pane geometry with `{top-*}` tokens / `window_get_active_at` was not re-probed here beyond confirming `new-pane` creates `%4`; doc 31 lists it open.
- Whether bettermux drives actions directly or extends omegag's button schema (doc 31 open question) is unchanged; rosebutton-agent exposes no action layer.
