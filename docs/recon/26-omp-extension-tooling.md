# 26 — omp extension/tool option for bettermux (registration, approvals, loadMode, workspace)

## Verdict

- **SOURCE** — An omp extension is a TS/JS module with default factory `(pi: ExtensionAPI)`; `pi.registerTool({ name, label, description, parameters, execute, loadMode, approval, strict, ... })` uses omptype schemas (`pi.zod`), and `pi.registerCommand` registers slash commands. Packages ship via `package.json#omp.extensions` (`omp plugin link <dir>` / `omp -e <dir>` / `~/.omp/plugins/node_modules/<pkg>`), and optional settings via `package.json#omp.settings` (`string|number|boolean|enum`, validated on `omp plugin config set`).
- **MEASURED** — opdomp (the reference full plugin) registers **10 tools, all `loadMode: "essential"`**. Their serialized function entries (`{type:"function", name, description, parameters, strict:false}`) total **26,277 chars** (~6.6K tokens at chars/4; largest `opdomp_pipeline` 9,051 chars, schema 8,616). Essential extension tools are paid for on every request.
- **SOURCE + MEASURED (contract)** — rosebutton-agent already ships 5 essential tools (`rb_color`, `rb_keys`, `rb_pad`, `rb_spatial`, `rb_surface`) with `strict: false`, approvals `read,read,read,read,write`, descriptions ≤200 chars; its contract measured the 5-tool array at **660 tokens** on the local tokenizer (per-tool 85–217 tokens). Color/PNG-pixel, tmux key dictionary, DualSense pad and spatial parsing are **already covered** as omp tools; bettermux would duplicate them.
- **SOURCE** — Non-essential tool names default to `loadMode: "discoverable"`: schema is removed from top-level requests and either mounted under `xd://` when `tools.xdev: true` (schema default `true`) or surfaced through BM25 tool search. So an extension can expose tools at near-zero top-level token cost, at the price of an extra `read xd://…` + `write xd://…` round trip.
- **INFERENCE (strong, from the above)** — bettermux should stay **CLI + library** (Bun/Node, no omp runtime dependency) as the primary deliverable. Add an omp extension only as a thin optional adapter: (a) a `/bettermux` slash command for operator bootstrap/emit flows (zero schema tokens), and (b) at most 1 tool, `loadMode: "discoverable"` (or `essential` only if ≤220 tokens / ≤200-char description), flat `action`-enum schema, `strict: false`. Do not re-register `rb_*`-equivalent tools, and do not duplicate opdomp's paid image tools (reuse `opdomp_image`/`opdomp_pipeline`).
- **SOURCE** — Approval tiers: `read` (probe/parse), `write` (workspace/session mutation), `exec` (spawns code/shells; **default when omitted**). Modes: `always-ask` (auto `read`), `write` (auto `read`+`write`), `yolo` (schema default, all auto). Object `{ tier, override: true, reason, policy: "prompt" }` forces a prompt even under `yolo` and fails closed headless (opdomp uses this for paid generation and live uploads). Read-only parsing/probes → `read`; workspace config writes → `write`; writes to `~/.tmux.conf`/user omegag config or any live-server mutation → `write` + `override: true` (always prompt).
- **SOURCE** — Workspace: `ExtensionContext` exposes only `cwd` (no `additionalDirectories`; `workspace.additionalDirectories` is host-managed). opdomp's `resolveWorkspacePath(cwd, input, { allowOutside })` is the proven containment model: resolve against cwd, reject `scheme://`, reject lexical escapes (`..`/absolute), canonicalize via realpath of the deepest existing ancestor to reject symlink escapes, return the lexical absolute path, and re-check at background-write time (TOCTOU residual documented). Dangerous settings (`allowOutsideWorkspace`, `tmuxBin`, config paths) must be **user-level only**: `getPluginSettings(name, cwd)` merges project `plugin-overrides.json` over user settings, so opdomp re-reads at a no-`.omp` cwd (`import.meta.dir`) and drops project values with a warning.
- **Unavailability** — `lsp status` reports "No language servers configured for this project"; `typescript-native` indexes only `/home/vgpnk/Projects/ufotmux` (empty) and explicitly "cannot load the checkout /home/vgpnk/Projects/oh-my-pi". Claims below are **SOURCE** from direct file reads + grep (literal fallback), not semantic LSP proof.

## Evidence

### omp extension contract (docs + types)

- `docs/extensions.md:20-33` — "An extension is a TS/JS module exporting a default factory… Extensions can combine … `pi.registerTool(...)`, `pi.registerCommand(...)`". Registration happens in the factory; session actions (`sendMessage`, etc.) throw during load; runtime behavior from events/commands/tools.
- `docs/extensions.md:679` — "`registerTool` uses `ToolDefinition` from `types.ts`. Its `parameters` field accepts omptype schemas; the injected TypeBox compatibility shim remains available for legacy extensions."
- `docs/extensions.md:795-797` — "`loadMode`: `"discoverable"` for new tool names by default; known essential built-in names retain `"essential"` … `approval`: defaults to `"exec"`; accepts a tier, a decision object, or a function of the arguments."
- `packages/coding-agent/src/extensibility/extensions/types.ts:1076-1086` — `ToolLoadMode` doc: `"essential"` = normal top-level tools; `"discoverable"` = "removed from the top-level schema and either mounted under `xd://` device URLs (when that transport is active) or surfaced through BM25 tool search — keeping their schemas off every request."
- `types.ts:999-1013` — `loadMode?: ToolLoadMode` ("Extension tools default to `"discoverable"`; set `"essential"` to stay top-level"), `approval?: ToolApproval`, `strict?: boolean` ("`false` is meaningful: OpenAI-family serializers preserve an explicit `strict: false` on the wire").
- `docs/settings.md:643-646` — `tools.xdev` default `true` ("Mount discoverable tools under `xd://` device URLs instead of exposing every schema directly. Disabling it exposes enabled tools top-level."); `tools.xdevDocs` default `catalog` (devices listed, docs fetched on demand).
- `docs/rpc.md:550-560` — invocation path for discoverable tools: `read({"path":"xd://"})` lists devices, `read({"path":"xd://<name>"})` returns docs/schema, `write({"path":"xd://<name>","content":"{}"})` invokes.
- `docs/extensions.md:103-108` — `pi.registerCommand("hello-ext", { description, handler: async (_args, ctx) => ... })`; command context adds session-control methods (`docs/extensions.md:500-505`). No schema is advertised to the model.
- `docs/extension-loading.md:31-40, 63-85, 120-135` — native discovery `<cwd>/.omp/extensions`, user `<agentDir>/extensions`, settings `extensions:` list, installed plugins via `package.json#omp.extensions`, explicit `-e/--extension`; project root is cwd-only, no ancestor walk.

### Plugin packaging, settings, user-vs-project risk

- `opdomp/package.json` — `"omp": { "extensions": ["./src/index.ts"], "settings": { mediaBaseUrl, imageModel, videoModel, audioModel, mediaBin, outputDir(default "out/opdomp"), allowOutsideWorkspace(default false), pollIntervalMs, requestTimeoutMs, maxPollMs } }`.
- `packages/coding-agent/src/extensibility/plugins/types.ts:27-48, 52-93` — `PluginManifest { name?, version, description?, tools?, hooks?, extensions?, commands?, features?, settings? }`; `PluginSettingSchema = StringSetting | NumberSetting | BooleanSetting | EnumSetting` with `type, description?, secret?, env?, default?, min?, max?, step?, values?`.
- `packages/coding-agent/src/cli/plugin-cli.ts:1020-1040` — `omp plugin config set` parses and `validateSetting(value, schema)` before `manager.setPluginSetting(...)`.
- `packages/coding-agent/src/extensibility/plugins/loader.ts:489-498` — `getPluginSettings(pluginName, cwd)` returns `{ ...global, ...projectOverrides }`: **project `.omp/plugin-overrides.json` settings win over user settings**.
- `opdomp/src/settings.ts:13` — `USER_ONLY_SETTING_KEYS = ["mediaBin", "allowOutsideWorkspace", "mediaBaseUrl"]`; `:143` `USER_SCOPE_CWD = import.meta.dir`; `:169-215` `loadOpdompSettings` reads the merged view plus a user-only view at a cwd without `.omp`; project values for user-only keys are dropped and pushed to `provenance.warnings` (shown via `ctx.ui.notify` in `src/index.ts:57`). If the user-only read fails, those keys fall back to defaults (fail closed).
- `opdomp/src/index.ts:39-66` — registration only in factory (no settings read, no network); settings load and state restore in `pi.on("session_start", ...)`.
- Host state: `omp --version` → `omp/19.8.2`; `~/.omp/plugins/omp-plugins.lock.json` has `opdomp` `enabled: true`.

### Approval model

- `docs/approval-mode.md:7-14` — tiers `read`/`write`/`exec`; "Tools without an `approval` declaration, and decisions without a valid tier, use `exec`"; MCP tools declare `write`.
- `docs/approval-mode.md:21-27` — mode table: `always-ask` auto-approves `read`, prompts `write`/`exec`; `write` auto-approves `read`+`write`; `yolo` (schema default) auto-approves all.
- `docs/approval-mode.md:154-171` — `ToolApprovalDecision` object `{ tier, reason?, override?, policy? }`; `approvalCacheTargets(args)` feeds `always-ask-cached` grants (derive with `approvalTargetKey`).
- `opdomp/src/tools/context.ts:36-49` — `PAID_GENERATION_APPROVAL = { tier: "write", reason: "Paid OpenDesign generation", override: true }`; `generationApproval(args)` returns `"read"` for `dryRun === true`, else the always-prompt decision.
- `opdomp/src/tools/pipeline.ts:57-58, 109-121` — `READ_STEPS = {probe, plan, verify, loudness}` and `OPENTV_READ_ACTIONS = {inspect, plan, verify}` → `"read"`; live upload (`step === "upload" && execute === true`) → `{ tier: "write", override: true, policy: "prompt", reason: ... }`; everything else (including dry-run uploads) → `"write"`. Precedent: spawning a local read-only CLI step is classified `read`.
- `docs/approval-mode.md:216` — subagents run headless with `yolo`; any call resolving to `prompt` rejects because no UI can answer.

### Workspace containment

- `opdomp/src/workspace.ts:28-71` — `resolveWorkspacePath(cwd, input, { allowOutside })`: `path.resolve(cwd, input)`; `URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//` refused ("tools take local files only"); lexical `isInside(root, resolved)` check; `canonicalize()` walks to the deepest existing ancestor with `realpath` and appends missing components; refuses if canonical target is outside canonical root; returns the lexical absolute path. Comment documents residual TOCTOU symlink-swap risk.
- `opdomp/src/tools/context.ts:200-231` — `assertOutputInside` re-checks at background write time; `resolveWorkspaceInput` wraps `WorkspacePathError` as `AmrError("invalid_arguments")` before any client is created; `resolveOutputPath` defaults to `path.join(outputDir, name)` then runs the same containment; `resolveInputFile` refuses existing non-regular files (directory/FIFO/device).
- `docs/approval-mode.md:59-65` — host `tools.restrictedFolders` gates tool targets (incl. `approvalCacheTargets`); paths compared via cwd/symlink resolution.
- `packages/coding-agent/src/extensibility/extensions/types.ts:760-800` — `ExtensionContext` fields include `ui`, `mode`, `hasUI`, `cwd`, `sessionManager`, `modelRegistry`, `model`, `models`, `isIdle()`, `abort()`, `hasPendingMessages()`, `shutdown()`, `agent`, `isProjectTrusted()` (always `true` — "project-level settings and extensions load unconditionally"), `getSystemPrompt()`; **no workspace-roots list**.
- `docs/settings.md:804` — `workspace.additionalDirectories` exists as a host setting (`/add-dir`, `/remove-dir`), not surfaced to extensions via `ctx`.

### Measured token cost (opdomp, `bun run` on 2026-12-18)

Script imported `/home/vgpnk/Projects/opdomp/src/index.ts` with the repo's `createFakeExtensionAPI()` and serialized each registered tool as `{type:"function", name, description, parameters: parameters.toJsonSchema(), strict:false}`:

```
opdomp_pipeline entryChars=9051  desc=345 schema=8616 loadMode=essential approval=fn
opdomp_audio    entryChars=5502  desc=370 schema=5045 loadMode=essential approval=fn
opdomp_image    entryChars=3523  desc=150 schema=3286 loadMode=essential approval=fn
opdomp_video    entryChars=2641  desc=127 schema=2427 loadMode=essential approval=fn
opdomp_3d       entryChars=1798  desc=199 schema=1515 loadMode=essential approval=fn
opdomp_models   entryChars=1115  desc=121 schema=906  loadMode=essential approval=read
opdomp_asset    entryChars=904   desc=174 schema=643  loadMode=essential approval=fn
opdomp_status   entryChars=711   desc=94  schema=529  loadMode=essential approval=read
opdomp_cancel   entryChars=711   desc=245 schema=378  loadMode=essential approval=write
opdomp_upload   entryChars=321   desc=86  schema=147  loadMode=essential approval=write
TOTAL tools=10 entryChars=26277 approxTokens=6569 descChars=1911 schemaChars=23492
```

(Char counts are MEASURED; `approxTokens=chars/4` is an estimate; rosebutton-agent's measured 5-tool budget of 660 tokens is on a different tokenizer.)

### rosebutton-agent precedent (already-existing omp tools)

- `rosebutton-agent/package.json` — `"omp": { "extensions": ["./extension/index.ts"] }`.
- `rosebutton-agent/extension/index.ts:1-117` — registers `rb_color` (`text|image,x,y,notations`), `rb_keys` (`keys, table?`), `rb_pad` (`window_ms?`), `rb_spatial` (`window_ms?`), `rb_surface` (`press[1..6]`); every tool: `loadMode: "essential"`, `strict: false`, approvals `read,read,read,read,write`; thin wrapper returns `{ content: [{type:"text", text: result.text}], details, isError }` ("`content` is the only part the model sees; `details` stays in the transcript").
- `rosebutton-agent/CONTRACT.md:8-10, 184-199` — budget: per-tool schema ≤220 tokens, description ≤200 chars, result text ≤600 chars (`MAX_RESULT_CHARS`); measured 2026-12-16: `rb_color` 191 chars/217 tokens, `rb_keys` 152/132, `rb_pad` 153/95, `rb_spatial` 150/85, `rb_surface` 180/134; five-entry tools array = 660 tokens.
- `rosebutton-agent/profile/omp-fre:34-46` — isolated profile uses `--no-extensions -e "$root" --tools rb_color,rb_keys,rb_pad,rb_spatial,rb_surface --only-mcp __rosebutton_no_mcp__` and a 190-token system prompt naming the five tools.

## Implications for bettermux

1. **Default shape: CLI + library, not an extension-first product.** bettermux's core work (tmux 3.4 vs 3.7 capability gating, config bootstrap, conflict-aware tmux config, theme/color core, PNG pixel parser, omegag config emitter, spatial→tmux actions) is operator/bootstrap work. The agent can already run a `bettermux` binary through `bash` with its `exec` approval; no omp runtime dependency is needed, and the library stays usable from rosebutton/rosebutton-agent/scripts/tests.
2. **If an extension is added, keep it thin and optional** in `/home/vgpnk/Projects/ufotmux`:
   - `package.json#omp.extensions: ["./extension/index.ts"]`; default factory registers `/bettermux` command (e.g. `status`, `probe`, `bootstrap --dry-run`, `emit-omegag`) for operator-driven flows at zero schema token cost.
   - Optionally one tool `bettermux` with `loadMode: "discoverable"` (default; off-request under `tools.xdev: true`, reachable via `read xd://` / `write xd://bettermux`) or `essential` only with the rosebutton-agent budget: description ≤200 chars, full function entry ≤220 tokens, flat `action` enum + ≤4 optional fields, `strict: false`.
   - Do not add `bettermux_color`/`bettermux_keys`/`bettermux_spatial` tools: `rb_color`/`rb_keys`/`rb_spatial`/`rb_pad` already occupy that surface as essential tools; overlap costs tokens and confuses discovery. If bettermux adds new tmux-3.4/3.7 capability data, expose it through a `bettermux_capabilities` read tool (discoverable) or the CLI, not by re-registering rosebutton's.
3. **Approval mapping for a bettermux tool** (if shipped):
   - Pure parse/inspect (`color`, PNG pixel, key dictionary, capability matrix, spatial fixture parse, version check): `approval: "read"`.
   - Isolated tmux probe (`tmux -L <lane-unique> -f /dev/null show-options/list-keys/display-message` with `TMUX_TMPDIR` in workspace scratch): follow opdomp `pipelineApproval` precedent → `read` only if strictly read-only and isolated; if it starts a server/socket or sends keys, use `"write"` or `"exec"` (tier `exec` for anything that sends input to a live server/terminal).
   - Config writes inside the workspace (`--out` file, emitted omegag config, theme file): `"write"`.
   - Writes to user-global paths (`~/.tmux.conf`, user omegag config) or live-server mutation (`source-file`, `set-option -g`): `{ tier: "write", override: true, policy: "prompt", reason: "..." }` so it always prompts even under `yolo` and fails closed headless — same pattern as opdomp paid generation/live upload. Prefer keeping user-global writes in the CLI path only.
   - Live image verification reuses `opdomp_image` / `opdomp_pipeline` approvals; bettermux must not submit paid generations itself.
4. **Workspace rules for a bettermux tool**:
   - Reuse opdomp's `resolveWorkspacePath` semantics (`src/workspace.ts`): resolve relative to `ctx.cwd`, reject `scheme://`, lexical escape, and symlink escape via realpath of deepest existing ancestor; re-check before any deferred/background write; refuse non-regular input files. Return workspace-relative paths in `content` text, absolute paths in `details` only.
   - Treat `ctx.cwd` as the only workspace root (`ExtensionContext` has no `additionalDirectories`); document that `workspace.additionalDirectories` is not honored by the tool unless read from host settings (not exposed on `ctx`).
   - Settings schema in `package.json#omp.settings`; dangerous keys (`allowOutsideWorkspace`, `tmuxBin`, config target paths, `dualsenseDevice`) must be user-level-only: re-read at a cwd without `.omp` (opdomp `USER_SCOPE_CWD = import.meta.dir` pattern) and drop project `.omp/plugin-overrides.json` values with a `session_start` `ctx.ui.notify` warning, because `getPluginSettings(name, cwd)` merges project over user.
   - Probe isolation: unique `-L` socket, `TMUX_TMPDIR` under workspace/scratch, `-f /dev/null`, kill probe server in `finally`; honor `signal?.throwIfAborted()`; never read/print the rosebutton bridge token or AMR keys.
   - Result shaping: `content` text capped (rosebutton-agent 600 chars; opdomp caps 64KB pipeline / 128KB model list), details in `details`, `isError` passed through.
5. **Host-version note**: host omp is `19.8.2`, opdomp pins `@oh-my-pi/pi-coding-agent@19.6.0` (its CONTRACT §2 warns not to typecheck against another checkout version). If bettermux adds TS extension code, either keep host imports type-only (opdomp's rule) or pin the devDependency to the host package version; `getPluginSettings` is a host-internal subpath and must be dynamically imported lazily so the extension still loads if the subpath is absent.

## Open questions

- Is any model-invoked bettermux action actually needed in an omp session, or are bootstrap/capability/emit flows purely operator CLI? (Decides whether an extension ships at all vs. `/bettermux` command only.)
- Should bettermux tools be `discoverable` (zero top-level tokens, needs `read xd://bettermux` discovery) or `essential` (immediate visibility, ~100–220 tokens each)? Depends on whether the target sessions are token-tight local-model profiles (rosebutton-agent uses 65K/8192 context) or full omp sessions.
- Does bettermux need to read/write `~/.tmux.conf` and `~/.config/omegag/...` directly? If yes, define whether that is CLI-only (operator runs it) or a tool with an always-prompt override + user-level-only setting; workspace containment forbids it by default.
- Can `ExtensionContext` gain workspace roots later, or should the tool shell out to `bettermux` and let the CLI own containment? (Current host exposes only `ctx.cwd`.)
