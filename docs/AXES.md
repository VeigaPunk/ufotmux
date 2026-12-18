# ufotmux / bettermux — empirical axes (after 32-lane recon, 2026-12-18)

32 m_flash scouts mapped the axes below from real artifacts (tmux 3.4/3.7 built from
source, host tmux 3.8, rosebutton, rosebuttonxxt, rosebutton-agent, omegag, opdomp).
Per-lane notes live in `docs/recon/NN-*.md`.

## A. tmux 3.4 vs 3.7 (vs 3.8) capability delta

- **Cursor query reporting is the 3.7-only delta** (introduced in tmux 3.6; absent in 3.4):
  - DECRQSS `DCS $ q SP q ST` (`\x1bP$q q\x1b\\`): 3.4 → no reply; 3.7/3.8 → `\x1bP1$r q<Ps> q\x1b\\`
    (measured `1b5031247220713020711b5c`, `Ps=0` default).
  - DECRQM `?12` (`\x1b[?12$p`): 3.4 → no reply; 3.7/3.8 → `\x1b[?12;2$y` (steady; `;1$y` blink).
  - DECSCUSR (`CSI Ps SP q`) and OSC 12/112 exist in both 3.4 and 3.7 (setting works on 3.4;
    readback via query does not).
- **prompt-cursor options**: 3.7 adds `prompt-cursor-colour`, `prompt-cursor-style`,
  `prompt-command-cursor-style`; 3.8 adds `prompt-command-cursor-colour` and changes colour options
  to strings (`''` default). 3.4 rejects all `prompt-cursor-*` (`invalid option`).
- **Floating panes**: 3.7 adds `new-pane` (prefix `*`), `#{pane_floating_flag}`, etc. 3.4 lacks both.
- **copy-mode line numbers**: 3.7 adds `copy-mode-line-numbers` (window option) + styles.
- **Bindings**: stock `-f /dev/null`: 3.4 = 260 bindings / 4 tables / 90 commands; 3.7 = 275 / 4 / 91
  (`new-pane`); 3.8 = 308 / 5 (new `move` table 19) / 92 (`switch-mode`). User-configured host 3.8 = 349.
- **Key grammar**: 3.4 folds control combos (`C-[`→`Escape`, `C-@`→`C-Space`, `C-A`→`C-a`), no
  `[NUL]`..`[US]`, `User<1000`; 3.7/3.8 preserve `C-[`/`C-@`/`C-A`, add C0 names, `User<=1000`
  (printed truncated to `User100`). rosebutton parser implements 3.7/3.8 grammar and parses all
  three versions' `list-keys` with 0 errors.
- **3.8 host extras**: theme colour names (`themeblack`..), `theme`/`dark-theme-*`/`light-theme-*`
  server options, Ss/Se terminfo preservation, `mouse on` by default, 30 new options, `show-options`
  args-escaping and `-F`.
- **Options safety**: 3.4 rejects unknown 3.7+ options (`rc=1 invalid option`); `set -gq` silently
  no-ops unknown names but does not swallow invalid values. `show-options -gv <name>` exit code is
  the reliable existence probe. Cursor settings must be gated by capability, never blindly emitted.

## B. rosebutton parsing surfaces

- `src/dict/tmux-dictionary.ts` (`parseListKeys`, `parseShowOption`, `buildDictionary`,
  `resolveSequence`), `src/dict/tmux.ts` (`parseTmuxKey`), `src/data/tmux/*` are intact; Bun loads
  TS directly; Node 24 fails on extensionless TS imports.
- `parseShowOption` drops `name[index]` array options and misparses diagnostics
  (`no server running...`); `parseListKeys` ignores `-N` notes-only output.
- `bridge/tmux.mjs` works across 3.4/3.7/3.8 with `new-session -d` probes; `start-server` leaves a
  stale socket; `kill-server` leaves the socket file on all three versions (explicit unlink needed);
  tmux only honours `TMUX_TMPDIR` (not `TMPDIR`); socket path ≤107 bytes.
- **Repo anomaly**: rosebutton working tree has 54 zeroed files (`src/core/schema.ts`,
  `src/capture/hid/spatial.ts`, `bridge/server.mjs`, etc.) and a 0-byte `refs/heads/main`.
  Do NOT restore/edit; missing content is available via `git -C rosebutton show :<path>`.
  Direct import of `src/capture/hid/dualsense.ts` works (type-only import of schema).
- rosebutton-agent `rb_keys` is 3.8-only; `src/keys/compat.ts` is a reusable pure compat layer
  (decodeKeyToken/canonicalizeKey/parseListKeysCompat). Fixture prefix2 defaults to `C-b` unless
  `RB_TMUX_PREFIX2=None`.

## C. rosebuttonxxt parsing surfaces

- Color core `src/color/index.js` exports exactly `parseColor`, `fromRgba8`, `formatAll`, `registry`
  (43 notations; 37 parseable). `tmux-colour` formats bare `colourN` (caller adds `fg=`/`bg=`),
  `tmux-rgb` formats `fg=#rrggbb`; `xterm-256` formats bare decimal (not a tmux token).
  0–15 xterm table differs from tmux's internal table on 9/16 entries; nearest-xterm 16–255 matches.
  No palette/theme API; contrast/luminance exist only as formatted rows. `parseColor` throws on
  non-strings (guard).
- PNG headless path: `tools/png.mjs` (`PngError`, `pngSize`, `readPng`, `readPngPixel`, `encodePng`)
  works in Node 24 and Bun; rejects Adam7 interlaced; limits 65535 dim / 2^25 px; `encodePng`
  requires Buffer. `src/lib/pixel.js` `decodeCapturedPng` is browser-only.
- Font core `src/font/*` is browser `FontRun` reporting only; no terminal/font file parsing.
- rosebuttonxxt repo clean, 834 tests pass, `node tools/check.mjs` 84 files ok.

## D. DualSense spatial parsing

- `rosebutton/src/capture/hid/dualsense.ts` decodes USB 0x01 (64B), BT 0x31 (78B), BT simple 0x01
  (10B), DS4, Edge, calibration feature 0x05 (41B/40B); all 39 fixtures (1950 frames) decode.
  Pitfall: `decodeDualSense(0x01, data)` silently falls back to BT-simple for lengths 9..62; gate on
  exact frame lengths; inactive touch slots can carry stale coordinates.
- Spatial geometry (rosebutton-agent `src/spatial/geometry.ts` + `src/pad/measure.ts`): pure TS;
  `SpatialSnapshot` fields, 8-way compass, deadzone 0.2, 3×3 touch cells (1920×1080, `floor(raw*3/W)`),
  pitch/roll from accel with back-hemisphere rules, tilt words. 40 fixtures (~250KB) are ready
  regression corpus. No hardware attached; live paths fixture-only.
- `bridge/evdev.mjs` (intact) gives read-only evdev observations for live DualSense; no server
  needed; `rosebutton-bridge` service inactive and worktree `server.mjs` is 0 bytes.

## E. omegag compatibility

- Config: `~/.config/ds4cc/config.toml`, all tables optional; `[buttons]` 21 controls + `_long`
  (42 keys), `[profile_1..4]`, `[lightbar]`, `[scroll]`, `[stick_mouse]`, `[touchpad]`, `[gyro]`,
  `[rumble]`, `[tmux]`, `[launchers.*]`, `[voice]`, `[codex_micro]`. Linux defaults: profiles=2,
  P1 = omp map, P2 = classic. Unknown keys ignored; invalid TOML falls back to defaults.
- Action grammar order: braced/empty → tmux action-name (with first-token fallback) → Claude action
  → `launcher:` → `macro:`/`workspace:`/`text:`/`line:`/`hold:`/`repeat:`/`seq:`/`exec:`/`sh:`/
  `hypr:`/`tmux:`/`mouse:`/`rumble:`/`profile:`/`mic:toggle` → bare combo/sequence.
  `tmux:<args>` runs `tmux <args>` detached (no shell, no `-L`; default socket). Always pass
  explicit `-t <session>:<window>`.
- omegag `keys::parse_combo` fails on `NPage`/`PPage`/`BTab`/`DC`/`IC`, mouse tokens, `C-M-*`/`C-S-*`,
  quoted `"M-{"`, `C-+`, `KP*`, C0 names (23/168 tokens on 3.4, 34/179 on 3.7). Prefix detection on
  server output returns None on parse failure instead of falling back; config fallback only reads
  first of `~/.tmux.conf` vs XDG (wrong order vs tmux's multi-file load).
- omegag has no pose/tilt/accel/touch-grid abstraction; spatial semantics must live in bettermux.
  Gyro kernel semantics match rosebutton `calibrateImu().gyroKernelDps`; touch coords 0..1919×0..1079
  match; sticks raw 0..255 (Y down) match. `l2_full`/`r2_full` are synthetic threshold controls
  (>=250 latch, <230 reset).
- Spatial→tmux mappings (all commands/flags verified in both 3.4 and 3.7): nav/dpad → select-pane;
  sticks → resize-pane; tilt classes → copy-mode/page/resize/zoom; touch 3×3 grid →
  `select-pane -t '<win>.{top-left}'` etc. or geometry resolution; `copy-mode -d/-S` and `new-pane`
  are 3.7-only — avoid. Detached commands need `-t <session>:<window>`; edge panes wrap.

## F. Image generation capability

- `opdomp_image`: 10 entitled image models; `gpt-image-2.6-flare` default 1:1/1K/low/PNG, catalog
  price text `$0.025–$0.053/image` (prior measured cost ≈ $0.0087/image in docs). `dryRun:true` is
  free/read; any non-dryRun is paid write (`generationApproval`). `out` must be workspace-relative
  (cwd = `/home/vgpnk/Projects/ufotmux`); no-overwrite; sidecar `<out>.generation.json` with
  sha256/bytes/width/height/model/provider_task_id/synthetic:true.
- Prior measured solid-colour outputs: red centre `#f80202`/`#f90201`, blue centre `#0002fd`,
  max per-channel delta ≤21; tolerance 32 safe. 1024×1024 PNG ~0.8 MB with C2PA `caBX` ancillary
  chunk (decoder must allow ancillary chunks).
- Verify with rosebuttonxxt `tools/png.mjs` + sidecar/hash checks; free path = dryRun + schema.

## G. Recursive self-improvement capability

- rosebutton-agent `autoresearch`: `make-repo.sh <dir> <decode|colour>` +
  `bun autoresearch/drive.ts <dir> --model @m_flash --iterations 2 --max-seconds 600`; guarded
  bwrap sandbox; `METRIC <name>=<value>`. Historical improvements: colour 112.96→25.16 µs,
  decode 2.61→1.84 µs/report. `bun test autoresearch` = 57 pass.
- Exit 0 ≠ clean: must assert summary fields (`outcome`, `ompExitCode=0`, `promptStatus=completed`,
  `guardFailedEver=false`, `auditFailedEver=false`, `outsideScope=[]`, `bestMetric < baselineMetric`)
  plus git commits under `work/` only. `make-repo.sh` copies live sources (rosebutton schema.ts is
  0 bytes now) — note/guard.

## H. Bootstrap architecture (chosen: pure-core batch CLI + capability facets)

- `bettermux probe` → isolated `tmux -L <unique> -f /dev/null` with `TMUX_TMPDIR` in scratch; captures
  `-V`, `show-options -g/-gw/-gs`, `list-commands`, `list-keys`, plus pane-pty DECRQSS/DECRQM probe
  with timeout; parses with rosebutton; returns `TmuxCapabilities` + `DictionarySummary`; always
  kills server and unlinks socket.
- `bettermux theme` → rosebuttonxxt color core + PNG pixel → `ThemeModel` → capability-gated tmux
  style lines.
- `bettermux bootstrap` → conflict-aware binding table (`bettermux` key table + free prefix entry
  key from measured free set `a b e u y …`) + theme/option lines → config text; `--apply` runs
  against an explicit socket/isolated server only; never edits user config by default.
- `bettermux spatial` → DualSense fixture/live decode → `SpatialSnapshot` → deterministic tmux
  actions (3.4/3.7-safe).
- `bettermux omegag` → emit `ds4cc/config.toml` compatible TOML from theme/spatial mappings and
  validate key/action grammar.
- `bettermux verify-image` → verify generated PNG + sidecar + pixels.
- `bettermux verify-autoresearch` → validate autoresearch summary/git evidence or run a bounded loop.
- CLI contract: exit `0` success, `1` domain failure (verification/apply/runtime), `2` usage or input
  read error; `--json` success/domain-failure payloads stay pure on stdout (usage errors go to
  stderr with usage text). Strict parsing rejects duplicate flags, empty values, swallowed
  `--flags`, extra positionals, and non-decimal/out-of-range numeric flags.
- `bootstrap --apply` requires `--tmux-bin` (probe and apply target are the same binary) plus an
  absolute `--tmpdir`; prefix-entry verification parses the full `list-keys -T prefix` output
  (tmux 3.7 returns empty stdout for `list-keys -T prefix <key>`), and live coverage spans
  3.4/3.7/3.8. Live probes honor `BETTERMUX_PROBE_TMPDIR` and fall back to a short temp root when
  `./out/probe-tmp` would exceed tmux's socket/TMUX_TMPDIR byte limits.

## I. Compatibility / hygiene

- Runtime: Bun 1.4.4 primary (loads rosebutton TS); pure modules Node 24-compatible where cheap;
  rosebuttonxxt modules import by sibling path.
- Probe isolation: unique `-L` socket under caller scratch `TMUX_TMPDIR`, `-f /dev/null`, short path
  (≤107 bytes; bootstrap socket limit matches 107), kill-server + unlink in `finally`, and remove
  probe-created empty temp roots. Never touch the user's default tmux server.
- Workspace: image outputs only under repo `out/`; no `/tmp`; secrets never printed (bridge token).
- rosebutton worktree is damaged (54 zeroed files); don't restore; `git show :path` is the fallback.
- Host: tmux 3.8 (`mouse on` default), user config prefix `C-Space`/`C-b`, `base-index 1`,
  `renumber-windows off`, `extended-keys on` `csi-u`.
