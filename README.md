# ufotmux / bettermux

**bettermux** is a tmux capability-bootstrap, theme, DualSense-spatial and omegag-compatibility
layer for **tmux 3.4 / 3.7 / 3.8**, built on the parsing cores of
[`rosebutton`](../rosebutton), [`rosebuttonxxt`](../rosebuttonxxt), and the wiring of
`rosebutton-agent`, with an omegag-compatible config emitter, an image/evidence verification
harness, a ytchan (`trndsttr-media`) demonstration package, and a live UFO hatch-wall showcase
with **18 concurrent interactive omp instances**.

Built on 2026-12-18 in one 32-lane m_flash recon wave followed by eight isolated-worktree m_flash
slice leads (each with up to two nested m_ast reviewers under Godspeed, thinking off) and parent
integration. Every claim in `docs/EVIDENCE.md` is evidence-graded against real artifacts: tmux 3.4
and 3.7 built from upstream tags, host tmux 3.8, rosebutton/rosebuttonxxt, omegag, ytchan, and the
UFO substrate.

## What it does

| Area | Module | Behaviour |
| --- | --- | --- |
| tmux capabilities | `src/tmux/` | Parses `tmux -V`, `show-options -g/-gw/-gs`, `list-commands`, `list-keys`, and live pane-pty DECRQSS / DECRQM ?12 replies into 11 data-derived facets (0/11 on 3.4, 7/11 on 3.7, 11/11 on 3.8). |
| tmux dictionary | `src/tmux/dictionary.ts` | Wraps rosebutton's `parseListKeys`/`buildDictionary`/`resolveSequence`; parses 3.4/3.7/3.8 default bindings with 0 errors (260/275/308 bindings, 4/4/5 tables, 90/91/92 commands). |
| Isolated probe | `src/tmux/probe.ts` | Runs a private `tmux -L <unique> -f /dev/null` server, collects cursor replies from a pane pty, and always kills the server + unlinks the socket. Never touches the default server. |
| Colour / PNG parsing | `src/theme/` | rosebuttonxxt 43-notation colour core (`parseColor`/`formatAll`) + headless PNG decoder (`tools/png.mjs`); deterministic theme roles, WCAG contrast, `themeFromColor` / `themeFromImage`. |
| Capability-gated config | `src/theme/emit.ts`, `src/tmux/options.ts`, `src/bootstrap/` | Emits `cursor-style`/`cursor-colour` on every version, `prompt-cursor-*` only when supported (3.7+), `prompt-command-cursor-colour` only on 3.8; conflict-aware `bettermux` key table + free prefix entry key (`b`); isolated `applyConfigToServer` verified on 3.4, 3.7 and 3.8. |
| DualSense spatial | `src/spatial/decode.ts`, `geometry.ts`, `snapshot.ts` | Decodes rosebutton DualSense HID frames (USB 0x01 / BT 0x31 / BT simple 0x01) with calibration, computes pose/tilt/nav/sticks/dpad/touch 3×3 grid/buttons from hex fixtures, matching rosebutton-agent geometry (rate 249.665 Hz on rest.hex). |
| Spatial → tmux | `src/spatial/actions.ts`, `plan.ts` | Deterministic mapping of nav/dpad, sticks, tilt classes and touch zones to tmux commands valid in both 3.4 and 3.7 with explicit `-t <session>:<window>`; tilt edge-triggering and planner dedupe. |
| omegag compat | `src/omegag/` | Emits Linux `ds4cc/config.toml` (42 button keys: 21 controls + 21 `_long`, `[tmux] auto_detect=false`, `prefix='Ctrl+Space'`, `[lightbar]` rgb, `[touchpad]`, `[stick_mouse]`, `[scroll]`, `[gyro]`), shell-like argv tokenizer/quoter, action validator, key-compat checker. |
| Image verification | `src/image/`, `scripts/verify-image.ts` | Verifies generated PNG + `.generation.json` sidecar: sha256/bytes/dims, model/provider/task fields, pixel tolerance ±32, ≥95% coverage, mean ±24; accepts C2PA `caBX` ancillary chunks. Real artifact `red-square.png` verified (38 checks). |
| Recursive self-improvement | `src/autoresearch/`, `scripts/verify-autoresearch.ts` | Wraps rosebutton-agent's guarded `autoresearch` loop and validates the full evidence contract; live run `colour-20261218-2` verified 49.5 → 35.36 µs/colour with clean scope/audit/guard. |
| CLI | `bin/bettermux.ts`, `src/cli.ts` | `probe`, `theme`, `bootstrap`, `spatial`, `omegag`, `verify-image`, `verify-autoresearch`. |
| Showcase | `scripts/showcase/` | `build-demo.py` builds the ytchan 5-platform demo package from live evidence; `launch-wall.sh` launches the 18-pane UFO hatch wall. |

## Capability delta: tmux 3.4 vs 3.7 (vs host 3.8)

Measured on source-built binaries and host packages (isolated `-L` sockets, `-f /dev/null`):

| Facet | 3.4 | 3.7 | 3.8 |
| --- | --- | --- | --- |
| DECRQSS `DCS $ q SP q ST` cursor-style reply | no reply | `1b5031247220713020711b5c` (`Ps=0`) | same as 3.7 |
| DECRQM `CSI ? 12 $ p` cursor blink | no reply | `1b5b3f31323b322479` (steady) | same as 3.7 |
| `prompt-cursor-colour/style`, `prompt-command-cursor-style` | absent | present | present |
| `prompt-command-cursor-colour` | absent | absent | present |
| Floating panes (`new-pane`, prefix `*`) | absent | present | present |
| `copy-mode-line-numbers` | absent | present | present |
| `move` key table / `switch-mode` | absent | absent | present |
| Default bindings / commands | 260 / 90 | 275 / 91 | 308 / 92 |
| Mouse default | off | off | on |
| Capability facets supported | 0 / 11 | 7 / 11 | 11 / 11 |

`bettermux` never assumes a version: every facet is derived from probed options, commands,
bindings and cursor-protocol replies, so a patched or future tmux is gated by behaviour.

## Quick start

Bun 1.4+ is the primary runtime; Node 24 works for pure helpers and rosebuttonxxt modules.

```sh
# Probe a tmux binary (isolated server; never the default server)
bun bin/bettermux.ts probe --tmux-bin /path/to/tmux --json
# ...or a committed fixture
bun bin/bettermux.ts probe --fixture 3.7 --json

# Generate and apply a capability-gated config
bun bin/bettermux.ts bootstrap --tmux-bin /path/to/tmux --color '#1e90ff' \
  --out out/bettermux.conf --apply --tmpdir /path/to/scratch --json

# Colour theme from text or an image pixel
bun bin/bettermux.ts theme '#1e90ff' --fixture 3.7 --emit --json
bun bin/bettermux.ts theme --image /path/to/screenshot.png --json

# DualSense fixture -> spatial snapshot -> tmux actions
bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/touch-two.hex --json

# omegag-compatible config
bun bin/bettermux.ts omegag --color '#1e90ff' --prefix C-Space --out out/config.toml --json

# Verify an image + sidecar / autoresearch evidence offline
bun bin/bettermux.ts verify-image --png /path/to/red-square.png --color ff0000 --json
bun bin/bettermux.ts verify-autoresearch --summary <run>/autoresearch-out/summary.json \
  --commits-from <run> --json
```

Run the full verification harness and test suite:

```sh
bun test                        # 415 pass / 3 skip / 0 fail (25862 expects, 21 files)
bun scripts/verify-all.ts       # 72/72 checks, writes out/verify-all.json
```

## Integration with rosebutton, rosebuttonxxt and omegag

- **rosebutton** (`src/capture/hid/dualsense.ts`, `src/dict/tmux-dictionary.ts`, `bridge/server.mjs`):
  bettermux decodes DualSense frames with the intact decoder and parses stock tmux
  `list-keys` through the real dictionary parser. A live `rosebutton/bridge/server.mjs` run
  against a bettermux-configured tmux 3.7 server returned `/health` `ok:true` (401 without token),
  `/clock`, and `/tmux/dictionary` with `version=tmux 3.7`, `prefix=C-b`, `listKeysLines=287`
  (275 defaults + 11 `bettermux` bindings + 1 prefix entry), `listCommandsLines=91`, `errors=[]`.
- **rosebuttonxxt**: colour core rows (`#1e90ff` → `#1e90ff` / `colour33` / `fg=#1e90ff`; `rgb(199,9,4)`
  → `#c70904`) and PNG reader feed theme derivation and image verification. Real opdomp PNGs with
  C2PA `caBX` chunks decode cleanly; `encodePng` strips `caBX` so original evidence is never re-encoded.
- **omegag**: emitted TOML is deterministic, has 42 explicit `[buttons]` entries, `[tmux] auto_detect=false`,
  `prefix = 'Ctrl+Space'` from tmux `C-Space`, full `[lightbar] r/g/b` from the theme, and zero warnings.
  Key compatibility matches omegag's parser: 3.4 prefix 83/85 accepted (only `DC`,`PPage` rejected),
  3.7 prefix 86/88 accepted; full fixtures 145 accepted / 5 and 8 rejected plus 18/26 mouse tokens.

## Spatial and omegag compatibility

- Eight-way stick directions with deadzone 0.2, 3×3 touch grid over 1920×1080, front/back-hemisphere
  pitch/roll, and tilt phrases (15° flat, 60° on-its-side, `upY <= -0.7` upside down) mirror
  rosebutton-agent geometry.
- Every emitted tmux command carries explicit `-t <session>:<window>` and exists in both 3.4 and 3.7;
  3.7-only `new-pane`, `copy-mode -d/-S`, `display-message -C` are never emitted.
- The omegag emitter writes `<key>` and `<key>_long` for all 21 controls; key/action compatibility and
  argv quoting are validated against omegag's own grammar.

## Showcase artefacts (2026-12-18)

- **ytchan demonstration package** — `out/showcase/ytchan/` (42 MB, 100 files): 10-slide 60.0 s
  1920×1080 source, `media timeline` (10 cues), `media edit` (captions, accent flashes, badge overlay,
  synthesized SFX) to 5 platforms (youtube/vimeo/pornhub 1920×1080; tiktok/x 1080×1920), offline
  Chromium covers, metadata with synthetic-media declarations, `media verify` 5/5 ok, 15 upload
  dry-run reports (0 live), `manifest.json`, 46-entry `SHA256SUMS` (all OK), and
  `evidence/ufotmux-showcase-2026-12-18.json`. Build/reproduce: `python3 scripts/showcase/build-demo.py`.
  Example summaries: `docs/examples/showcase-manifest.json`, `docs/examples/ufotmux-showcase-evidence.json`.
- **Live UFO hatch wall** — session `ufo_sighting:1` opened with the hatch attached, 21:9 3×6 layout
  capacity 18, 18 registered live missions (`showcase-01`…`showcase-18`) running interactive `omp`
  in worktrees `.tower/showcase-wt/inst-01..18` (branches `ufo/showcase-inst-01..18`), each steered
  `/skill:godspeed` → `/skill:eurekabutwwkd` → its mission directive (`32 m_flash` recon wave →
  `≤8 m_flash` leads → `≤2 nested m_ast` thinking off). Screenshot: `docs/examples/wall-18-panes.jpg`
  (full 3440×1440 capture at `out/showcase/wall/wall-window-3440.png`). Launch script:
  `scripts/showcase/launch-wall.sh`.
- **Canonical UFO self-iter showcase** — `/fast/scratch/ufotmux/showcase/ufo-rsi/evidence/`: five
  `ufo self-iter` demos (`budget_halt`, `blocked`, `saturated`, executable-axis improve 7→9,
  executable-axis regression 7→3) verified by `showcase/verify.sh` with **316 assertions**.
- **Evidence chain** — `docs/examples/showcase-evidence-chain.json` and `docs/EVIDENCE.md`; the
  32 recon reports are copied to `docs/showcase-recon/`.

## Known limits and environment notes

- **No paid image generation**: AMR image quota previously answered HTTP 402
  `insufficient_balance`; image verification runs against surviving real artifacts
  (`rosebuttonapk/out/round2-image-verify/red-square.png`, `rosebutton-agent/eval/fixtures/apple.png`)
  plus synthetic fixtures.
- **DualSense hardware** (`054c:0ce6`) is attached on USB; spatial validation uses bundled fixtures and geometry parity (no live capture run).
- **Uploads are dry-run only** (0 live). The ytchan package is local-first and does not publish.
- **UFO wall config**: the self-contained sighting snapshot under
  `/fast/scratch/ufotmux/showcase/ufo` raises `windowPaneCeiling` and `maxConcurrentL1` from 16 to 18
  to fit the 21:9 3×6 grid; `config/ufo.json` in this repo carries the same 18/18 values. The 18
  interactive instances run under `bounds.yml` (`task.maxConcurrency=1`, `maxRecursionDepth=2`,
  advisor off) to keep the shared host stable.
- **Shared desktop**: another session's fullscreen terminal can take focus/fullscreen; the hatch
  remains open and attached, and the 3440×1440 wall capture was taken while it was fullscreen.
- **Runtime**: Bun loads rosebutton's TypeScript modules; Node 24 cannot load extensionless TS
  imports from rosebutton. rosebuttonxxt modules load in both. The rosebutton checkout is intact now
  (the earlier 54-zero-file anomaly no longer applies).
- Scratch and probes stay inside the workspace or `/fast/scratch`; tmux probes use unique `-L`
  sockets and explicit cleanup (`kill-server` + socket unlink).
