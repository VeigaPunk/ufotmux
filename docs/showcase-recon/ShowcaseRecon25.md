# ShowcaseRecon25 — bettermux parent CLI integration design

Axes: (1) contract fit across all 8 slices, (2) isolated-tmux safety/verifiability on 3.4/3.7/3.8, (3) showcase usability.
All probes: `TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon25/tmux`, unique `-L lane25-*`, `-f /dev/null` or explicit conf; every server killed + socket unlinked (0 leftovers, `ps` clean). Bun `1.4.4` (`/home/vgpnk/.local/bin/bun`), node `v26.11.1`.

## MEASURED facts that constrain the CLI
- E2E isolated apply (quoted theme lines + gated prompt-cursor lines + 11 `bettermux` bindings + prefix `b` entry) via `tmux -L lane25-<ver>-e2e -f e2e.conf new-session -d -s bettermux-install`: 3.4/3.7/3.8 all `rc=0`, stderr empty, `bettermux_bindings=11`, `prefix_b=1`, `show-options -gv status-style`=`bg=#1e1e1e,fg=#f5f5f5`, `-gwv cursor-style`=`block`, `-gwv cursor-colour`=`#f5f5f5`; `prompt-cursor-style`=`invalid option` on 3.4, `block` on 3.7/3.8; `prompt-command-cursor-colour`=`#f5f5f5` only on 3.8. `SOURCE`: `/fast/scratch/ufotmux/tmux/tmux-{3.4,3.7}`; 3.8 `/usr/bin/tmux`.
- **`kill-server` leaves the socket file on all 3 versions** (measured `socket_after_kill=present`); explicit `unlinkSync(join(tmpdir,"tmux-"+uid,socket))` required. `display-message -p '#{socket_path}'` confirmed path `$TMUX_TMPDIR/tmux-<uid>/<socket>` (measured 81 bytes).
- **`-f` is ignored if the socket/server already exists**: 3.7 first `-f conf1` (`history-limit 1111`), second `-f conf2` (`2222`) `rc=0` but history stayed `1111`. Apply must use a fresh socket and refuse existing sockets.
- **Startup config errors are silent**: 3.4 conf containing 3.7-only options started `rc=0`, stderr empty, unsupported options absent, later lines applied. Runtime `source-file` reports `rc=1` (`invalid option: …`, `table bettermux doesn't exist`) but still executes subsequent lines (measured `history-limit 4321` applied + binding created). Never trust startup rc/stderr or `source-file` rc alone — verify by readback.
- **tmux 3.7 `list-keys` single-row bug**: `tmux-3.7/cmd-list-keys.c:240-243` routes `n == 1` to `status_message_set` instead of `cmdq_print`. Measured: `list-keys -T bettermux` empty with 1 binding, prints with 2; `list-keys -T prefix b` empty even when bound (full `list-keys -T prefix` grep finds it). 3.4/3.8 print single rows. `-F` works 3.7/3.8 but 3.4 errors `unknown flag -F`. **Verify via full plain `list-keys` (no `-T`, no key filter)**.
- **Unquoted `#rrggbb` in tmux conf is a comment and swallows the next line**: `set -g cursor-colour #f5f5f5` + `set -g cursor-style block` → cursor-style stayed `default`, source-file error `:2: empty value`; following line after that applied. Quoted `"#f5f5f5"` works on all 3. Theme brief lines `set -g cursor-colour <fgHex>` / `prompt-cursor-colour <fgHex>` must emit quotes (CLI adds a normalizer guard).
- 3.8 defaults differ: `status-style`=`bg=themegreen,fg=themeblack`, `cursor-colour`=`''`; 3.4/3.7 `cursor-colour`=`none`. `show-options -gv status-style` / `-gwv cursor-style` readback works all 3.
- `list-keys` spacing differs: 3.4 `bind-key -T prefix b …` vs 3.7/3.8 `bind-key    -T prefix       b …`; parse with `^bind-key\s+(?:-\S+\s+)*-T\s+(\S+)\s+(\S+)\s+(.*)$`.
- Existing showcase evidence: `/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-1/autoresearch-out/summary.json` (`outcome=timeout`, `promptStatus=aborted`, `baselineMetric=bestMetric=21.24` → expected verdict `ok:false`), `colour-20261218-2/.../summary.json` (`capped`, `completed`, `49.5→35.36` → expected `ok:true`); `/fast/scratch/bchrm-20261218/evidence/red-square/red-square.png` + `.generation.json` (1024×1024, `synthetic:true`); `/home/vgpnk/Projects/rosebutton-agent/src/pad/fixtures/rest.hex`.

## Files & shared contracts
- `bin/bettermux.ts`: `#!/usr/bin/env bun`; `import { runCli } from "../src/cli.ts"; process.exit(await runCli(process.argv.slice(2)));` (`package.json` already has `"cli": "bun bin/bettermux.ts"`; `chmod +x`).
- `src/cli.ts` exports `runCli(argv: string[], io?: {stdout, stderr, env}): Promise<number>`; no direct sibling imports — imports from slice entrypoints:
  - `./tmux/index.ts`: `probeTmux`, `parseDictionary`, `deriveCapabilities`, `readFixtureRaw`, `gateOptionLines`
  - `./theme/index.ts`: `themeFromColor`, `themeFromImage`, `emitThemeLines`
  - `./bootstrap/index.ts`: `renderConfig`, `applyConfigToServer`
  - `./spatial/snapshot.ts` (`snapshotFromFixture`) + `./spatial/actions.ts` (`actionsForSnapshot`, `formatTmuxArgv`) — **spatial-actions brief does not own `spatial/index.ts`**, so import actions directly or parent adds re-export
  - `./omegag/index.ts`: `emitOmegaGConfig`
  - `./image/verify.ts`: `verifyGeneratedImage` (brief has no `index.ts`)
  - `./autoresearch/verify.ts` + `./autoresearch/run.ts`: `parseAutoresearchSummary`, `evaluateAutoresearchEvidence`, `gitCommitsInRange`, `runAutoresearchLoop`
- Exit codes: `0` ok/verify ok; `1` user/config/verification failure (`ok:false`); `2` usage/unknown flag/probe/invariant failure.
- `--json`: exactly one JSON object on stdout (2-space indent + newline); errors `{ok:false, error:{code,message}}`; human mode errors to stderr. Unknown verb/flag/missing value/positional arg → exit 2 with usage.
- Shared capability source flags (probe/theme/bootstrap/omegag): `--fixture <3.4|3.7|3.8>` (offline: `readFixtureRaw` → `parseDictionary` → `deriveCapabilities`, no server) OR `--tmux-bin <path>` (default `env.BETTERMUX_TMUX_BIN ?? "tmux"`; live `probeTmux`), plus `--temp-dir <dir>` (default `env.BETTERMUX_PROBE_TMPDIR ?? <repo>/out/probe-tmp`), `--timeout-ms <n>` (3000).

## Verb specs (flags → JSON)
1. `probe [--tmux-bin <path>|--fixture <ver>] [--temp-dir <dir>] [--timeout-ms <n>] [--raw] [--json]`
   - `{ok, source:{kind:"live"|"fixture", tmuxBin:string|null, fixtureVersion?:string}, cleaned:boolean, capabilities:TmuxCapabilities, raw?:TmuxProbeRaw}`. `capabilities` already carries `tmux`, `facets`, `options`, `commands`, `probes`, `dictionary`. Omit `raw` unless `--raw`.
2. `theme (--color <text> | --image <png> [--x <n>] [--y <n>]) [caps flags] [--json]`
   - `themeFromColor`/`themeFromImage` → `emitThemeLines(theme, caps)` → quote-guard. `{ok, theme:ThemeModel, lines:string[], skipped:{name,reason}[], tmux:{version,bin}}`.
3. `bootstrap [--color <text>|--image <png> [--x --y]] [--cursor-style <style>] [--cursor-colour <colour>] [--entry-key <key>] [--table-name <name>] [--bindings <jsonPath>] [caps flags] [--out <confPath>] [--apply --tmpdir <abs> [--socket <name>]] [--timeout-ms <n>] [--json]`
   - Build optional theme lines + `gateOptionLines(caps,{cursorStyle,cursorColour})`; merge (below); `renderConfig({capabilities:caps,dictionary,themeLines:merged,optionLines:[],entryKey,tableName})`. Default `tableName="bettermux"`, socket `bm-<pid>-<rand>`. `--apply` requires `--tmpdir` (never default to `/tmp`), rejects existing socket, validates `/^[A-Za-z0-9_-]+$/`, abs tmpdir, socket path ≤100 bytes.
   - `{ok, config:BetterMuxConfig, skipped:{name,reason}[], conflicts:{key,command}[], applied?:InstallResult, tmux:{version,bin}}`. `skipped` = themeEmit.skipped + optionEmit.skipped + config.skipped; `conflicts` = config.conflicts.
4. `spatial --fixture <hexPath> [--calibration <hexPath>] [--window-ms <n>] [--session <s>] [--window <w>] [--in-copy-mode] [--pane-rects <json>] [--window-size <W>x<H>] [--json]`
   - Defaults: `window-ms=200`, `session="main"`, `window="0"`; target `{session, window: `${session}:${window}`}`. `snapshotFromFixture` → `actionsForSnapshot` → `formatTmuxArgv`. Plan-only (no live tmux/server); `{ok, snapshot:SpatialSnapshot, plan:SpatialActionPlan, formatted:string[]}`.
5. `omegag [--session <s>] [--window <w>] [--prefix <combo|None>] [--color <text>|--image <png> [--x --y]] [--lightbar r,g,b] [--profiles <n>] [--buttons <jsonPath>] [--touchpad-enabled] [--touchpad-sensitivity <n>] [--gyro-enabled] [--out <path>] [caps flags] [--json]`
   - Options: `session` (main), `window` (`${session}:${window}`), `prefix` = flag ?? caps.dictionary.prefix ?? undefined (`None` → null/omit), `theme`, `lightbar`, `profiles` (2), etc. `emitOmegaGConfig` → `{ok, toml, warnings, out?}`; `--out` writes only on explicit path (atomic temp+rename, `.bak` if exists) and prints path in JSON.
6. `verify-image --png <path> [--sidecar <path>] --color <rrggbb|#rrggbb> [--tolerance <n>] [--center <x,y>] [--model <id>] [--prompt <text>] [--json]`
   - Defaults: sidecar `${png}.generation.json`, tolerance 32, center `[512,512]`, model `gpt-image-2.6-flare`. Returns `ImageVerifyResult` `{ok, checks, metrics}` verbatim. Missing file/usage → exit 2; `ok:false` → exit 1; exit 0 iff ok.
7. `verify-autoresearch (--summary <path> [--commits-from <repoDir> --from-ref <ref> --to-ref <ref>] | --kind <decode|colour> --dir <abs> [--iterations 2] [--max-seconds 300] [--model @m_flash]) [--direction lower|higher] [--json]`
   - Offline: parse summary → optional `gitCommitsInRange` (default root commit..HEAD) → `evaluateAutoresearchEvidence`; live: `runAutoresearchLoop` (requires explicit `--dir`, rejects `/tmp`, non-absolute, non-empty, or path inside ufotmux; default suggestion `/fast/scratch/ufotmux/autoresearch-runs/<kind>-<timestamp>`). `{ok, verdict:AutoresearchVerdict, summary?, summaryPath?, exitCode?, stdout?, stderr?}`; exit 0 iff ok.

## Theme + option line merge (cli.ts)
- `mergeStyleLines(themeLines, optionLines)`: normalize each line (no newlines; rewrite bare `#rrggbb` token to `"#rrggbb"`; reject any remaining unquoted `#`), extract option name from `set -g <name>` (keep `[idx]`), keep **last occurrence per name** (option lines win over theme's `cursor-style`/`cursor-colour`), preserve deterministic order (non-overridden theme lines in order, then overrides). Pass result as `themeLines`, `optionLines: []` because bootstrap brief orders `optionLines` before `themeLines` (otherwise theme would win). Aggregate skipped in CLI.

## Isolated apply sequence (bootstrap --apply / applyConfigToServer)
1. Validate socket/tmpdir/socket-path length; `mkdir -p tmpdir`; refuse if socket file exists.
2. Write conf to `join(tmpdir, \`bettermux-${pid}-${rand}.conf\`)`.
3. Spawn `bin -L <socket> -f <conf> new-session -d -s bettermux-install` with env `TMUX_TMPDIR=tmpdir`, `TMUX`/`TMUX_PANE` removed, timeout 3000ms; capture rc/stderr.
4. Readback (same bin/env): full `list-keys` (parse table/key/command; count `-T bettermux`, check entry key in `-T prefix`), `show-options -gv status-style`, `show-options -gwv cursor-style`, and `prompt-cursor-*` only when facet supported. Collect errors if rc≠0 or stderr matches `/invalid option|unknown command|empty value|error/i`.
5. `finally`: `bin -L <socket> kill-server`; `unlinkSync(socketPath)` (kill-server leaves socket); unlink conf; confirm socket absent. Return `{ok, applied, errors}` where `applied` = parsed `bind-key -T bettermux …` lines.

## Pitfalls / open gaps
- Slice worktrees were still at base commit `4d17348` during recon (`ls .tower/worktrees/*/src` = only `contracts.ts fixtures paths.ts`); confirm actual export names/index files at integration and adjust `src/cli.ts` imports only (no sibling edits).
- Theme brief's unquoted `#rrggbb` lines are broken in real tmux conf; either fix theme emit or rely on CLI normalizer (both recommended).
- `renderConfig` order in bootstrap brief (`optionLines` then `themeLines`) conflicts with option overrides; CLI merge avoids it, or change renderConfig to theme-then-options during integration.
- Prior image evidence at `/home/vgpnk/Projects/rosebutton-agent/out/opdomp/` is absent now (measured); `verify-image` must fail cleanly on missing sidecar/file and showcase should point to `/fast/scratch/bchrm-20261218/evidence/red-square/` or regenerate.
- 3.7 `list-keys -T <table>`/key-filter single-row emptiness and 3.4's lack of `-F` are silent traps for any install verification; always parse full plain `list-keys`.
