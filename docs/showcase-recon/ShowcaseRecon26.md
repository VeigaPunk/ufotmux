# 26 — ufotmux verification harness design (`scripts/verify-all.ts`)

## Verdict
- **Fixture counts (MEASURED)** via Bun 1.4.4 + rosebutton `src/dict/tmux-dictionary.ts` over `src/fixtures/tmux/` (`recon-tmp/ShowcaseRecon26/fixture-probe.ts`):
  - **3.4**: 260 bindings, 4 tables `{copy-mode:72, copy-mode-vi:87, prefix:85, root:16}`, 90 commands, 0 bindingErrors, 0 issues, `hasMoveTable:false`, prefix `C-b`, prefix2 `null`; options lines global/window/server = 56/55/25.
  - **3.7**: 275 bindings, 4 tables `{copy-mode:75, copy-mode-vi:88, prefix:88, root:24}`, 91 commands, 0 errors, 0 issues, `hasMoveTable:false`; options 68/74/32; `new-pane` present, `switch-mode` absent.
  - **3.8**: 308 bindings, 5 tables `{copy-mode:78, copy-mode-vi:88, move:19, prefix:93, root:30}`, 92 commands, 0 errors, 0 issues, `hasMoveTable:true`; options 66/84/54; `new-pane` + `switch-mode` present.
- **DECRQSS/DECRQM (MEASURED, fixture `cursor.json` + live isolated probe)**:
  - 3.4: `decrqssReplyHex:""` (no reply) → `{replied:false,cursorStyle:null}`; `decrqm12ReplyHex:""` → `{replied:false,blink:null}`.
  - 3.7 & 3.8: `decrqssReplyHex:"1b5031247220713020711b5c"` = `ESC P 1 $ r SP q 0 SP q ESC \` → `{replied:true,cursorStyle:0}`; `decrqm12ReplyHex:"1b5b3f31323b322479"` = `ESC [ ? 12 ; 2 $ y` → `{replied:true,blink:"steady"}`. Edge replies: `1b5031247220713220711b5c`→style 2; `1b5031247220713520711b5c`→style 5; `1b503024721b5c`→replied true/style null; `1b5b3f31323b312479`→blink.
  - Query bytes: DECRQSS `1b50247120711b5c`; DECRQM `1b5b3f31322470`.
- **Capability facets (MEASURED derived from fixtures; all 11 in `TMUX_FACET_NAMES`)**: 3.4 all false; 3.7 true for `cursor_query, decrqm_cursor_blink, prompt_cursor_options, floating_panes, copy_mode_line_numbers, extended_keys_format, style_fill`, false for `prompt_command_cursor_colour, move_table, theme_colors, mouse_default_on`; 3.8 all true except none (all 11 true).
- **Live binaries (MEASURED)**: `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux -V`=`tmux 3.4`, `inst-3.7/bin/tmux -V`=`tmux 3.7`, `/usr/bin/tmux -V`=`tmux 3.8`; isolated live probe reproduced fixture counts exactly (3.4 56/55/25/90/260; 3.7 68/74/32/91/275) and cursor replies in 1.68s; fresh isolated apply loaded 11 `bettermux` bindings + options on both (`2.53s`), sockets cleaned.
- **Critical tmux config pitfall (MEASURED on 3.4 & 3.7)**: a standalone unquoted `#rrggbb` arg (`set -g cursor-colour #f5f5f5`) makes tmux report `empty value`, leaves the option unchanged, and **skips the following config line** (`history-limit 4321` stayed `2000`, next line applied); startup returns `rc=0` with empty stderr. Quote hex (`set -g cursor-colour '#f5f5f5'`) or use `colourN`; verify-all MUST read back values.
- **Prior image artifacts (MEASURED today)**: `/home/vgpnk/Projects/rosebutton-agent/out/opdomp/*` and `out/m_flash/*` are **absent** (recon 17/29 paths gone; recon 18 historical `/fast/scratch/rosebutton-impl|rb-substrate` dirs also absent). Present fallbacks: `/home/vgpnk/Projects/rosebutton-agent/eval/fixtures/apple.png` (1,400,083 B, sha256 `e8bec9da…b68db2`, 1024×1024, center `[199,9,4,255]`, C2PA `caBX` accepted, 231035 distinct colors, top color `[243,243,245,255]` count 20712) and `/fast/scratch/bchrm-20261218/evidence/red-square/red-square.png` (828,365 B, sha256 `af7b3064…e1ba8d1`, center `[246,2,3,255]`, matching `gpt-image-2.6-flare` sidecar; optional).
- **Autoresearch evidence (MEASURED today)**: clean pass at `/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/autoresearch-out/summary.json` (`outcome:capped`, `ompExitCode:0`, `promptStatus:completed`, `promptCompleted:true`, `guardFailedEver:false`, `auditFailedEver:false`, `outsideScope:[]`, `baselineMetric:49.5`, `bestMetric:35.36`, `loggedInSegment:2/2`, `wallSeconds:171.3`; repo commits `124797e9→3f8f117e` only `work/color/{convert,css,index,numeric}.js`; benchmark logs `METRIC colour_us_per_colour=49.50` / `=35.36`). Negative sample: `colour-20261218-1/autoresearch-out/summary.json` (`outcome:timeout`, `promptStatus:aborted`, `promptCompleted:false`, `baselineMetric==bestMetric==21.24`).
- **PNG/color API facts (MEASURED)**: `formatAll(parseColor("#1e90ff").color)` → 43 rows, `hex6 "#1e90ff"`, `rgb "rgb(30 144 255)"`, `xterm-256 "33"`, `tmux-colour "colour33"`, `tmux-rgb "fg=#1e90ff"`; `fromRgba8(199,9,4,255)` returns Color directly → `hex6 "#c70904"`, `tmux-colour "colour160"`; `readPngPixel(buffer,x,y)` requires Buffer (not path) and returns `{width,height,rgba}`; `encodePng({width,height,rgba})` requires object arg; `Bun.TOML.parse` works in Bun 1.4.4.
- **Slice state (MEASURED)**: all slice worktrees are still at base `4d17348` (no `src/tmux|theme|bootstrap|spatial|omegag|image|autoresearch` code yet); `scripts/verify-all.ts` must import the briefed slice exports after integration. Run with **Bun** (`/home/vgpnk/.local/bin/bun scripts/verify-all.ts`); Node 24 cannot import rosebutton's extensionless TS in `tmux-dictionary.ts`.

## `scripts/verify-all.ts` design (groups → checks)
CLI: `bun scripts/verify-all.ts [--out out/verify-all.json] [--no-live] [--live-autoresearch] [--keep-tmp]`. Default is local-only: no paid generation, no network/upload; exit 0 iff every non-skipped check passes. Scratch root `<repo>/out/verify-tmp/run-<pid>-<rand>` (never `/tmp`), cleaned in `finally`. Each check is `{id, group, status:"pass"|"fail"|"skip", detail, expected?, actual?, duration_ms}`.

1. `fixtures` — for `v ∈ {3.4,3.7,3.8}` call `readFixtureRaw(v)`, `parseTmuxVersion`, `parseDecrqssReply`, `parseDecrqm12Reply`, `parseDictionary(v)`, `resolveKeySequence`, `deriveCapabilities`, `gateOptionLines`; assert exact counts/replies/facet matrix above, per-table counts, `0` bindingErrors/issues, version `tmux 3.x`, `prefix:"C-b"`, `prefix2:null`, commands counts and `new-pane`/`switch-mode` presence. `resolveKeySequence`: 3.8 `["C-b","g","1"]` → `complete`, table `move`, command `move-pane -P top-left`; 3.4/3.7 same → `none`; 3.4/3.7 `["C-b","c"]` → `complete`, table `prefix`, command starts `new-window`. Also hand-fed parser vectors: DECRQSS style 2/5/unknown-error, DECRQM blink `;1$y`, array option names `status-format[0]`/`terminal-overrides[0]`, diagnostic line ignored. Option-gate assertions: 3.4 emits no `prompt-cursor-*` and skips them; 3.7 emits `prompt-cursor-style`, `prompt-command-cursor-style`, `prompt-cursor-colour`, skips `prompt-command-cursor-colour`; 3.8 emits all four; every emitted option name exists in that version's fixture options; **no unquoted standalone `#` token** in any emitted config line.
2. `fixtures.theme` — `#1e90ff` → `colour33` / `fg=#1e90ff`; `fromRgba8(199,9,4)` → `#c70904` / `colour160`; `themeFromColor` deterministic, fgOnBg contrast ≥7 (or brief threshold), accentOnBg ≥4.5, all roles valid; `themeFromImage(apple.png)` → 1024×1024, base `#c70904`; `emitThemeLines` emitted names exist in each fixture options; 3.4/3.7/3.8 prompt-line delta; PNG checks: apple dims/center, synthetic `encodePng` decode + `pngPalette` determinism, corrupt-CRC/truncated/interlaced rejection preserving `PngError.code`.
3. `fixtures.bootstrap` — `planBindings` on each stock dictionary: `entryKey:"b"` (candidate list starts `b,a,e,u,y,…`; bare `b` is free in all three prefix tables), `tableName:"bettermux"`, 11 default `bind-key -T bettermux` lines, `unbind-key -a -T bettermux`, `bind-key -T prefix b switch-client -T bettermux`, conflicts `[]`; synthetic prefix-bound `b` → picks `a`; explicit conflict recorded; no candidate → `entryKey:""` + skipped. `renderConfig` ends `\n`, deterministic, includes theme+option+plan lines, propagates conflicts/skips.
4. `live` (skipped only with `--no-live`; missing binary without flag = fail) — for 3.4 `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux`, 3.7 `.../inst-3.7/bin/tmux` (env override allowed):
   - `probeTmux(bin,{tempDir})`: `cleaned:true`, raw/capabilities/dictionary equal fixture expectations (260/275, 4/4, options 56/55/25 & 68/74/32, commands 90/91, replies `""`/`1b5031…1b5c` and `""`/`1b5b3f…2479`), no server/socket left.
   - `applyConfigToServer`: render gated conf with theme/option lines + labels, 11 bindings, prefix entry `b`; assert `ok:true`, `errors:[]`, `list-keys -T bettermux` = 11, readback `status-style`, `cursor-style=block`, `cursor-colour=<hex>` (catches unquoted `#`), 3.7 `prompt-cursor-style=block` + `prompt-cursor-colour=<hex>`, 3.4 `prompt-cursor-style` probe non-zero/invalid; socket unlinked, server dead, conf removed. Pitfall: `-f` is honored only when starting a **fresh** server on that socket; reusing probe server silently ignores it.
5. `spatial` — bundled `src/spatial/fixtures/` 15 files (calibration 1 line; 14 windows 50 lines). `snapshotFromFixture`: rest `reports:50`, `rate_hz≈249.66499034458863`, pitch≈-9.8540, roll≈-0.2727, tilt `flat face up`, nav/dpad `none`, touches `[]`, battery 100; nose-up-60 `nose up 60 deg`; nose-down-60 `nose down 60 deg`; roll-right/left-45 `tilted right/left 45 deg`; pitch-roll-30-45 `tilted right 45 deg`; upside-down `upside down`; left-stick-up nav/stick `up` mag 1; stick-up-right `up-right` (x=1,y=1); dpad-up-right `dpad/nav up-right`; touch-centre slot 0 raw 960,540 cell 1,1 norm 0.500,0.500 `center`; touch-top-left cell 0,0; touch-bottom-right slot 1 id 7 raw 1919,1079 cell 2,2; touch-two slots 0/1 ids 3/7 cells 0,0 / 2,2. `actionsForSnapshot`/`SpatialActionPlanner`: target `main:0`; nav/dpad → `select-pane -t main:0 -U`; touch-top-left → `select-pane -t main:0.{top-left}`; center → none; nose-up-60 → if-shell `#{pane_in_mode}` / `page-up` / `copy-mode -u -t main:0`; upside-down → `copy-mode -q -t main:0`; on-side → `resize-pane -Z -t main:0`; tilted-right 45 → `resize-pane -t main:0 -R 3`; button map (`shoulder.l1`→`previous-window -t main`, `face.bottom`→`display-message -t main:0 bettermux`); repeated identical snapshot → empty plan (edge/dedupe). Every argv has `-t`, contains no `new-pane` and no copy-mode `-d`/`-S`; command tokens exist in both 3.4/3.7 `commands.txt`.
6. `omegag` — `emitOmegaGConfig({session:"main",window:"main:0",prefix:"C-b",theme,profiles:2,touchpad:{enabled:false},gyro:{enabled:false}})`: parse with `Bun.TOML.parse`; top-level `profiles=2`, `long_press_ms=750` before first table; `[buttons]` exactly 21 base + 21 `_long` = 42 keys (`l1 r1 l2 r2 square share options cross circle triangle l3 r3 ps touchpad mute l2_full r2_full dpad_up dpad_down dpad_left dpad_right`); every non-empty value passes `validateOmegaGAction`; `tmux:` values include `-t`; defaults per brief (`dpad_* select-pane`, `l1 previous-window`, `r1 next-window`, `l3 last-window`, `cross display-message`, `circle copy-mode`, `square resize-pane -Z`, `triangle split-window -h`, `share new-window`, `options select-layout tiled`, `ps profile:next`, `mute mic:toggle`); `[lightbar]` RGB = theme base `[30,144,255]`; `[tmux] auto_detect=false` + parseable prefix (`Ctrl+B`/`C-b`); unknown override button warns. `checkOmegaGKeyCompat` over fixture unique keys: 3.4 total 168 → accepted 145 / rejected 5 (`DC,NPage,PPage,M-{,M-}`) / mouse 18; 3.7 total 179 → accepted 145 / rejected 8 (adds `C-M-b,C-M-f,C-[`) / mouse 26; prefix-only 3.4 85 → accepted 83 / rejected 2 (`DC,PPage`), 3.7 88 → 86/2. (Recon 14's 23/34 fails include mouse; `KeyCompatReport` separates mouse.) Tokenizer/quoters round-trip cases (spaces, `#{pane_current_path}`, embedded quote); action validation positive/negative cases.
7. `image` — no paid calls. `image.synthetic`: build 1024×1024 noisy `#ff0000` PNG via `encodePng`, matching sidecar in scratch → `verifyGeneratedImage({color:[255,0,0],tolerance:32})` `ok:true` with all checks ok; mutate to green / tamper sha/bytes / delete sidecar / corrupt CRC / wrong dims → `ok:false` with specific failed checks. `image.prior`: scan candidates `BETTERMUX_PRIOR_IMAGE`, `/home/vgpnk/Projects/rosebutton-agent/out/opdomp/{red-1024.png,image-1797333472793-40e0c410.png}`, `/fast/scratch/bchrm-20261218/evidence/red-square/red-square.png`; verify any existing pair (red target `[255,0,0]`, blue `[0,0,255]`, tolerance 32; sidecar checks must not require absent optional `quality`); if none exist mark `skip` with measured reason (today canonical paths absent; optional red-square passes, center `[246,2,3,255]`).
8. `autoresearch` — offline only by default. Parse `/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2/autoresearch-out/summary.json` (or `BETTERMUX_AUTORESEARCH_SUMMARY`+`REPO`); `gitCommitsInRange(repo, baselineCommit, "HEAD")` must yield `3f8f117e…` touching only `work/color/{convert,css,index,numeric}.js`; `evaluateAutoresearchEvidence({summary,commits,direction:"lower",requireCommits:true})` → `ok:true, improved:true`, all checks true; assert DB/summary.txt/benchmark.log `METRIC` lines agree (`49.50`, `35.36`). Negative sample `colour-20261218-1` (`outcome:timeout`, aborted, 21.24→21.24) must return `ok:false, improved:false`. `autoresearch.live` = `skip` unless `--live-autoresearch` (then `make-repo.sh <scratch>/repo-<kind> <kind>` + `bun autoresearch/drive.ts <repo> --model @m_flash --iterations 2 --max-seconds 600`; assert same clean verdict + commits).

## `out/verify-all.json` shape
```json
{
  "schema": "bettermux-verify-all-v1",
  "generated_at": "2026-12-18T22:00:00Z",
  "ok": true,
  "duration_ms": 0,
  "command": "bun scripts/verify-all.ts",
  "environment": {
    "bun": "1.4.4", "node": "v24.23.0",
    "tmux_34": "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux",
    "tmux_37": "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux",
    "tmux_38": "/usr/bin/tmux",
    "rosebutton_dir": "/home/vgpnk/Projects/rosebutton",
    "rosebuttonxxt_dir": "/home/vgpnk/Projects/rosebuttonxxt",
    "rosebutton_agent_dir": "/home/vgpnk/Projects/rosebutton-agent",
    "scratch_root": "<repo>/out/verify-tmp/run-<pid>-<rand>",
    "live": true, "live_autoresearch": false, "paid": false
  },
  "summary": {
    "passed": 0, "failed": 0, "skipped": 0, "total": 0,
    "groups": {
      "fixtures": {"passed": 0, "failed": 0, "skipped": 0},
      "live": {"passed": 0, "failed": 0, "skipped": 0},
      "spatial": {"passed": 0, "failed": 0, "skipped": 0},
      "omegag": {"passed": 0, "failed": 0, "skipped": 0},
      "image": {"passed": 0, "failed": 0, "skipped": 0},
      "autoresearch": {"passed": 0, "failed": 0, "skipped": 0}
    }
  },
  "checks": [
    {"id": "fixtures.tmux34.dictionary", "group": "fixtures", "status": "pass",
     "detail": "bindings=260 tables=4 ...", "expected": {"bindings": 260, "tables": 4},
     "actual": {"bindings": 260, "tables": 4}, "duration_ms": 0}
  ],
  "evidence": {
    "tmux": {
      "3.4": {"bindings": 260, "tables": 4, "tableCounts": {"copy-mode": 72, "copy-mode-vi": 87, "prefix": 85, "root": 16}, "commands": 90, "decrqssReplyHex": "", "decrqm12ReplyHex": ""},
      "3.7": {"bindings": 275, "tables": 4, "tableCounts": {"copy-mode": 75, "copy-mode-vi": 88, "prefix": 88, "root": 24}, "commands": 91, "decrqssReplyHex": "1b5031247220713020711b5c", "decrqm12ReplyHex": "1b5b3f31323b322479"},
      "3.8": {"bindings": 308, "tables": 5, "tableCounts": {"copy-mode": 78, "copy-mode-vi": 88, "move": 19, "prefix": 93, "root": 30}, "commands": 92, "decrqssReplyHex": "1b5031247220713020711b5c", "decrqm12ReplyHex": "1b5b3f31323b322479"}
    },
    "image": {"synthetic": {"ok": true}, "prior": [{"path": "…", "ok": true, "center": [246, 2, 3, 255], "sha256": "…"}]},
    "autoresearch": {"summary_path": "…/colour-20261218-2/autoresearch-out/summary.json", "ok": true, "improved": true, "baselineMetric": 49.5, "bestMetric": 35.36, "commits": ["3f8f117…"]}
  }
}
```
Write atomically (temp+rename) after creating `out/`; exit 0 iff `summary.failed === 0` and no required check skipped.

## Pitfalls / integration constraints
- **Config quoting**: quote standalone hex colours (`'#rrggbb'`); `set -g status-style "bg=#101820,fg=#f5f5f5"` is safe because `#` is inside a token (MEASURED). Startup config errors are silent (`rc=0`), so read back options; `source-file` returns `rc=1` and still applies later lines.
- **Live isolation**: set `TMUX_TMPDIR` (tmux ignores `TMPDIR`), unset `TMUX`/`TMUX_PANE`, use unique `-L` socket, `-f /dev/null` (probe) or `-f <conf>` on a **new** server (apply), keep a detached session (3.8 exits sessionless servers), and in `finally` `kill-server`, unlink `$TMUX_TMPDIR/tmux-<uid>/<socket>`, delete temp dir. Socket path ≤107 bytes; measured socket path `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon26/tmux/3.4/tmux-1000/bm26v34-…`.
- `probeTmux` cursor probe needs a raw-mode python3 pane (`/usr/bin/python3` 3.14.8) with ~350–450ms timeout per query; skip gracefully if python3 absent (leave replies `""`).
- Do not import rosebutton barrel/zeroed files (`src/core/schema.ts` etc.); only intact `src/dict/tmux-dictionary.ts`/`tmux.ts`. `rosebuttonxxt` read-only modules load fine under Node/Bun; `encodePng`/`readPngPixel` argument order above.
- `fixtures` proven with `parseListKeys`: `parseShowOption` drops array-indexed lines (fits 46/52/50 global keys), but `parseShowOptionNames` must retain `name[N]` for exact 56/68/66 line counts and facet checks (`status-format[0]`, `terminal-overrides[0]`).
- `autoresearch`: `evaluateAutoresearchEvidence` must not count the baseline commit's frozen files as scope violations; inspect `baselineCommit..HEAD` (working tree clean). Current clean sample is a colour run; no clean decode sample exists on disk today (only historical docs).

## Open questions
- Exact `omegaG` prefix literal emitted (`Ctrl+B` vs `C-b`) is unverified until `src/omegag` lands; assert `auto_detect=false` + omegag-parseable combo rather than pinning spelling unless slice fixes it.
- Whether verify-all should run `bun test` slices too (separate from integration harness; currently `package.json` keeps `"test": "bun test"` and `"verify": "bun scripts/verify-all.ts"`).
- Prior image evidence path policy: canonical `rosebutton-agent/out/opdomp` artifacts are currently absent; keep candidate scan + synthetic checks, and optionally accept `BETTERMUX_PRIOR_IMAGE` override.
