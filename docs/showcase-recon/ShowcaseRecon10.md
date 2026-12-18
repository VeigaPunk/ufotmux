# ShowcaseRecon10 — ufotmux base contracts & fixture inventory

Scope: `/home/vgpnk/Projects/ufotmux` @ `4d17348` (`main`), read-only recon. No tmux server was started or probed (base files only).

## Verdict
- **MEASURED** base source is exactly two TS files: `src/contracts.ts` (314 lines, 8,184 B) and `src/paths.ts` (77 lines, 3,090 B), plus 21 fixtures under `src/fixtures/tmux` (145,607 B); no `src/cli.ts`, `bin/`, `tests/`, `scripts/`, `node_modules`, or lockfile exist yet.
- **SOURCE** `src/contracts.ts`: 32 exported symbols — 30 interfaces, 1 const (`TMUX_FACET_NAMES`, 11 facet names), 1 type alias (`TmuxFacetName`). All contract values are plain JSON-shaped data; header (`:1-8`) says parent owns the file and slices must not edit it.
- **SOURCE** `src/paths.ts:1-11,17-77`: module-relative `REPO_ROOT`/`FIXTURES_DIR`; sibling resolution `env override → start/../<name> → main-checkout/../<name> → /home/vgpnk/Projects/<name>`; dynamic ESM import helpers; only `fixturePath(...)` for fixtures (no read/parse helper).
- **MEASURED** env override is unconditional: `RB_XXT_DIR=/definitely/not/here` made `siblingDir("rosebuttonxxt")` return `/definitely/not/here` although the path does not exist; `existsSync` is checked only for non-env candidates.
- **MEASURED** worktree behavior: from `.tower/worktrees/tmux-core`, `REPO_ROOT=/home/vgpnk/Projects/ufotmux/.tower/worktrees/tmux-core`, `FIXTURES_DIR=<worktree>/src/fixtures`, while `siblingDir("rosebuttonxxt")` still returned `/home/vgpnk/Projects/rosebuttonxxt`. All 5 named sibling dirs exist on host; no `RB_*` env vars are set.
- **MEASURED** 8 slice worktrees (`autoresearch bootstrap image-verify omegag spatial-actions spatial-core theme tmux-core`) are all on `tower/bettermux/<slice>` at `4d17348`; `src/contracts.ts` md5 `fad46406c83a167697f3a3f112c4f969`, `src/paths.ts` md5 `07c930cf489db9e2bf24626e5abaffd2`, and fixture files are identical across main + all worktrees.
- **SOURCE** `package.json`: `"type":"module"`, `engines.node >=24`, scripts `test="bun test"`, `cli="bun bin/bettermux.ts"`, `verify="bun scripts/verify-all.ts"`. **MEASURED** all three targets (`bin/bettermux.ts`, `scripts/verify-all.ts`, `src/cli.ts`) and `tests/` are MISSING; Bun 1.4.4, Node v24.23.0, host tmux 3.8.
- **MEASURED** fixtures: 3 versions × 7 files; `cursor.json` is empty hex strings on 3.4 and byte-identical on 3.7/3.8 (`1b5031247220713020711b5c`, `1b5b3f31323b322479`).

## Evidence — `src/contracts.ts` exports (SOURCE, `/home/vgpnk/Projects/ufotmux/src/contracts.ts`)
- L14 `TmuxVersion { raw; major; minor; patch }`
- L22 `TmuxProbeRaw { version; optionsGlobal; optionsWindow; optionsServer; commands; listKeys; decrqssReplyHex; decrqm12ReplyHex; prefix?; prefix2? }`
- L37 `const TMUX_FACET_NAMES` = `["cursor_query","decrqm_cursor_blink","prompt_cursor_options","prompt_command_cursor_colour","floating_panes","copy_mode_line_numbers","move_table","extended_keys_format","theme_colors","style_fill","mouse_default_on"]`; L51 `type TmuxFacetName`
- L53 `TmuxFacet { supported: boolean; evidence: string[] }`
- L58 `BindingSummary { table; key; canonicalKey: string|null; command; repeat: boolean }`
- L66 `DictionarySummary { version; prefix: string|null; prefix2: string|null; bindings: BindingSummary[]; tables: Record<string,number>; bindingErrors; issueCount; hasMoveTable }`
- L78 `TmuxCapabilities { tmux:{version:TmuxVersion;bin:string|null}; facets:Record<TmuxFacetName,TmuxFacet>&Record<string,TmuxFacet>; options:{session:string[];window:string[];server:string[]}; commands:string[]; dictionary:DictionarySummary; probes:{decrqss:{replied:boolean;cursorStyle:number|null;replyHex:string}; decrqm12:{replied:boolean;blink:"blink"|"steady"|null;replyHex:string}} }`
- L90 `OptionLineResult { lines: string[]; skipped: {name:string;reason:string}[] }`
- L99 `ThemeColor { hex6; rgb:[number,number,number]; tmuxColour; tmuxRgb }`
- L108 `ThemeRoles { bg; fg; accent; muted; alert: ThemeColor }`
- L116 `ThemeModel { source; base:ThemeColor; roles:ThemeRoles; contrast:{fgOnBg;accentOnBg} }`
- L123 `ThemeEmitResult { lines: string[]; skipped:{name:string;reason:string}[] }`
- L132 `BindingPlan { entryKey; tableName; lines:string[]; conflicts:{key:string;command:string}[]; skipped:{key:string;reason:string}[] }`
- L140 `BetterMuxConfigInput { capabilities:TmuxCapabilities; dictionary:DictionarySummary; themeLines?:string[]; optionLines?:string[]; entryKey?:string; tableName?:string }`
- L151 `BetterMuxConfig { conf:string; lines:string[]; conflicts:{key;command}[]; skipped:{name;reason}[] }`
- L158 `InstallResult { ok:boolean; applied:string[]; errors:string[] }`
- L168 `SpatialStick { dir:string; magnitude:number; x:number; y:number }`
- L175 `SpatialTouch { slot; id; raw_x; raw_y; norm_x; norm_y; cell_x; cell_y; zone:string }`
- L187 `SpatialSnapshot { window_ms; transport; rate_hz; reports; pose:{pitch_deg;roll_deg;tilt:string}; nav; dpad; sticks:{left:SpatialStick;right:SpatialStick}; touches:SpatialTouch[]; buttons:string[]; battery:{percent:number;status:string}|null }`
- L206 `TmuxAction { kind:"tmux-command"; argv:string[]; reason:string }`
- L212 `SpatialActionPlan { actions:TmuxAction[]; held:{source:string;value:string}[] }`
- L217 `SpatialActionTarget { session:string; window:string }`
- L222 `PaneRect { id:string; left:number; top:number; width:number; height:number }`
- L234 `OmegaGConfigOptions { session?; window?; prefix?:string|null; theme?:ThemeModel|null; profiles?:number; buttons?:Record<string,string>; touchpad?:{enabled?;sensitivity?}; gyro?:{enabled?}; lightbar?:[number,number,number]|null }`
- L246 `OmegaGConfigResult { toml:string; warnings:string[] }`
- L251 `KeyCompatReport { accepted:string[]; rejected:string[]; mouse:string[] }`
- L261 `ImageExpected { color:[number,number,number]; tolerance?:number; center?:[number,number]; model?:string; prompt?:string }`
- L272 `ImageCheck { name:string; ok:boolean; detail:string }`
- L278 `ImageVerifyResult { ok; checks:ImageCheck[]; metrics:{width?;height?;bytes?;sha256?;center?:[number,number,number,number];maxChannelDelta?;inToleranceFraction?;mean?:[number,number,number]} }`
- L297 `AutoresearchSummary { outcome?; ompExitCode?; promptStatus?; promptCompleted?; guardFailedEver?; auditFailedEver?; outsideScope?:string[]; baselineMetric?:number|null; bestMetric?:number|null; [key:string]:unknown }`
- L310 `AutoresearchVerdict { ok:boolean; improved:boolean; checks:{name:string;ok:boolean;detail:string}[] }`

## Evidence — `src/paths.ts` exports & rules (SOURCE `/home/vgpnk/Projects/ufotmux/src/paths.ts`)
- L17 `REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")`; L18 `FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures")` → `<repo>/src/fixtures` (module-relative, independent of cwd; **MEASURED** main `/home/vgpnk/Projects/ufotmux/src/fixtures`).
- L20-26 private `ENV_BY_SIBLING`: `rosebutton→RB_ROSEBUTTON_DIR`, `rosebuttonxxt→RB_XXT_DIR`, `rosebutton-agent→RB_ROSEBUTTON_AGENT_DIR`, `omegag→RB_OMEGAG_DIR`, `opdomp→RB_OPDOMP_DIR`.
- L28-40 private `mainCheckoutRoot(start)`: `git -C <start> rev-parse --path-format=absolute --git-common-dir`; if non-empty returns `dirname(common)`, else (non-git/error) returns `start`.
- L43-58 `siblingDir(name, opts:{env?,start?}={})`: (1) `envName = opts.env ?? ENV_BY_SIBLING[name]`; if `process.env[envName].trim() !== ""` return `resolve(value)` immediately (no existence check); (2) `start = opts.start ?? REPO_ROOT`, `main = mainCheckoutRoot(start)`; candidates `[resolve(start,"..",name), resolve(main,"..",name)]` then `/home/vgpnk/Projects/<name>` if not already included; first `existsSync` wins; none existing → returns `candidates[0]` (`resolve(start,"..",name)`) without throwing.
- **INFERENCE** in a linked worktree, candidate 1 is `<worktree>/../<name>` (i.e. `.tower/worktrees/<name>`), candidate 2 is `/home/vgpnk/Projects/<name>`; candidate 1 wins if such a path exists, and is also the returned fallback when all are missing.
- L65-67 `loadModule<T>(absPath)`: `await import(pathToFileURL(absPath).href)` — ESM dynamic import; works for TS under Bun; no cache-bust, existence check, or zero-byte guard.
- L70-72 `loadSibling<T>(sibling, relPath)`: `loadModule<T>(join(siblingDir(sibling), relPath))`; no containment/existence check.
- L75-76 `fixturePath(...parts)`: `join(FIXTURES_DIR, ...parts)`; path-only, no read/parse/caching helper. **MEASURED** `readFileSync(fixturePath("tmux","3.7","cursor.json"),"utf8")` + `JSON.parse` works; `TMUX_FACET_NAMES.length=11`.

## Fixtures — `/home/vgpnk/Projects/ufotmux/src/fixtures/tmux` (MEASURED bytes/lines)
| ver | version.txt | cursor.json | commands.txt | keys.txt | options-global.txt | options-server.txt | options-window.txt |
|---|---|---|---|---|---|---|---|
| 3.4 | 9/1 | 54/4 | 6026/90 | 28305/260 | 3065/56 | 691/25 | 1764/55 |
| 3.7 | 9/1 | 96/4 | 6687/91 | 31355/275 | 4466/68 | 881/32 | 3020/74 |
| 3.8 | 9/1 | 96/4 | 7165/92 | 41053/308 | 4728/66 | 2301/54 | 3827/84 |
- Total 145,607 B across 21 files. `version.txt` = `tmux 3.4`, `tmux 3.7`, `tmux 3.8`. `cursor.json` keys `decrqssReplyHex`/`decrqm12ReplyHex`: 3.4 both `""`; 3.7 & 3.8 identical (`1b5031247220713020711b5c`, `1b5b3f31323b322479`, md5 `de9f22896c75af2c32cdf97ab65aaeaf`). `keys.txt` line counts = 260/275/308 stock bindings; `commands.txt` = 90/91/92.
- **SOURCE** `src/contracts.ts:22-35`: `TmuxProbeRaw` expects raw section text + hex reply fields; fixture names map 1:1 (`version.txt`, `options-{global,window,server}.txt`, `commands.txt`, `keys.txt`, `cursor.json`).

## Evidence — configs & constraints shared by all 8 slices
- `package.json`: `"name":"ufotmux"`, `"version":"0.1.0"`, `"private":true`, `"type":"module"`, `"engines":{"node":">=24"}`; scripts `test: bun test`, `cli: bun bin/bettermux.ts`, `verify: bun scripts/verify-all.ts`; no dependencies/devDependencies, no lockfile, no `node_modules`.
- `tsconfig.json`: `target ES2023`, `module ESNext`, `moduleResolution bundler`, `allowImportingTsExtensions true`, `verbatimModuleSyntax true`, `strict true`, `noEmit true`, `skipLibCheck true`, `types:["bun"]`, `include:["src/**/*.ts","bin/**/*.ts","tests/**/*.ts","scripts/**/*.ts"]` (only `src/` exists today).
- `.gitignore`: `.tower/`, `out/`, `node_modules/`, `*.log`, `.DS_Store`. **MEASURED** `git status`: clean except untracked `.omp/`, `agents/`, `config/` and ignored `.tower/` + 5 root `tmux-*.log`; reports under `.tower/` and image outputs under `out/` do not dirty tracked source.
- **MEASURED** `git worktree list`: 8 slices — `autoresearch`, `bootstrap`, `image-verify`, `omegag`, `spatial-actions`, `spatial-core`, `theme`, `tmux-core` — all at commit `4d17348` with identical `src/contracts.ts`, `src/paths.ts`, fixtures.
- **SOURCE** (`src/contracts.ts:1-8`, `src/paths.ts:1-11`, `docs/AXES.md`, `docs/recon/00-brief.md`): slices must not edit `src/contracts.ts` or `src/paths.ts`; return plain JSON-shaped independent modules (parent wires in `src/cli.ts`); module-relative paths must work from worktrees; Bun 1.4.4 primary runtime (Node 24.23.0 works for JS/Node but fails extensionless TS); read-only on `/home/vgpnk/Projects/*` siblings and substrate (rosebutton has 54 zeroed files — never restore); no `/tmp` (scratch only under `/fast/scratch/ufotmux/recon-tmp/<lane>/`); tmux probes require unique `-L`, scratch `TMUX_TMPDIR`, `-f /dev/null`, `kill-server` + socket unlink in `finally`, never default server; no secrets printed.

## Pitfalls / unresolved
- `siblingDir` env override does not verify existence; non-empty trimmed env wins unconditionally. Unknown sibling names have no env mapping unless `opts.env` is passed.
- Fallback when no candidate exists returns `candidates[0]` (`start/../name`); in a worktree that is `.tower/worktrees/<name>`, not `/home/vgpnk/Projects/<name>` (**INFERENCE** from lines 50-57).
- `loadModule`/`loadSibling` have no zero-byte/existence guard; zeroed rosebutton files can import as empty/broken — adapters need an explicit guard (docs/25 risk table).
- `package.json` scripts and `tsconfig` includes reference `bin/`, `scripts/`, `tests/`, `src/cli.ts`, none of which exist in base commit; parent/slices must create them.
- **UNKNOWN**: whether `tsc --noEmit` resolves `types:["bun"]` without `node_modules` (not measured; host fnm PATH has `tsc`/`typescript-language-server`, repo has no local TypeScript/Bun types). `docs/25-bettermux-architecture.md` predates base commit and is stale on repo contents.
