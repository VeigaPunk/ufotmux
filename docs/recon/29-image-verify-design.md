# 29 — Image generation verification design (opdomp_image + rosebuttonxxt PNG pixel parse)

## Verdict
- **MEASURED**: prior paid evidence exists at `/home/vgpnk/Projects/rosebutton-agent/out/opdomp/`: `red-1024.png` (830,925 B) + `image-1797333472793-40e0c410.png` (785,146 B), both 1024×1024 PNG with sidecars, model `gpt-image-2.6-flare`, 1:1/1K/low/PNG. SHA-256 and bytes match sidecars exactly.
- **MEASURED**: generated flat colours are approximate, not exact. Red centre `[248,2,2,255]` = `#f80202`, full-image per-channel range R 239–253, G 0–14, B 0–6, mean `[248.70,1.59,1.81]`; blue centre `[0,2,253,255]` = `#0002fd`, max channel deviation 21 (B min 243), mean `[0.24,2.60,252.72]`. A ±32 max-channel tolerance (the rosebutton-agent grader standard) and mean tolerance ±24 are grounded in this data.
- **MEASURED**: rosebuttonxxt `tools/png.mjs` is a dependency-free ESM decoder (only `node:zlib`) that validates the full PNG and works headless under both Node 24 and Bun 1.4.4 when imported by absolute path from `/home/vgpnk/Projects/ufotmux`. `src/lib/pixel.js` `decodeCapturedPng` is browser-only (`createImageBitmap`/`OffscreenCanvas`) and must not be used for CLI verification (**SOURCE**).
- **SOURCE**: `opdomp_image` is the right tool to verify: it accepts workspace-relative `out`, returns `mediaPath`/`sidecar`/`sha256`/`bytes`/`width`/`height` details, and writes sidecars with `opdomp.tool: "opdomp_image"` + `provider_task_id`. The `generate_image` provider hook (`catalog-image.ts`) ignores `out`, picks its own name, records `opdomp.tool: "generate_image"` and `provider_task_id: null` — do not target it.
- **SOURCE**: paid generation approval is `generationApproval` = `{tier:"write", override:true, reason:"Paid OpenDesign generation"}`; `dryRun: true` is `read`. Headless prompting fails closed (`requires approval but no interactive UI available`); cost ≈ `$0.008704/image` for `gpt-image-2.6-flare` 1K low. Verification must therefore gate paid calls behind explicit `--paid` and default to free dry-run/schema checks.
- **MEASURED**: `out` and `<out>.generation.json` obey strict no-overwrite (`AMR asset_error: refusing to overwrite an existing file`) and workspace containment (relative paths inside session `cwd` only; `/fast`, `/tmp`, `..` and symlink escapes are refused before any AMR request). `/home/vgpnk/Projects/ufotmux` is currently empty; `/home/vgpnk` is a git repo whose root `.gitignore:3` (`/*`) ignores everything under it except an allowlist.

## Evidence
### Prior artifacts (MEASURED)
```text
$ ls -la /home/vgpnk/Projects/rosebutton-agent/out/opdomp/
-rw------- 1 vgpnk vgpnk 785146 Dec 15 08:18 image-1797333472793-40e0c410.png
-rw------- 1 vgpnk vgpnk    991 Dec 15 08:18 image-1797333472793-40e0c410.png.generation.json
-rw------- 1 vgpnk vgpnk 830925 Dec 15 08:08 red-1024.png
-rw------- 1 vgpnk vgpnk   1025 Dec 15 08:08 red-1024.png.generation.json

$ sha256sum .../out/opdomp/*.png
b577172d... red-1024.png        (matches sidecar output.sha256)
08267942... image-1797333472793-40e0c410.png (matches sidecar)

# decode via rosebuttonxxt/tools/png.mjs (Node 24, cwd=/home/vgpnk/Projects/ufotmux, absolute import)
red-1024.png  {"width":1024,"height":1024} center [248,2,2,255] #f80202
image-...png  {"width":1024,"height":1024} center [0,2,253,255] #0002fd
# samples red: tl 246/3/2, tr 244/7/5, bl 239/14/2, br 242/11/3, q1 249/2/2, q3 248/2/2
# samples blue: tl 1/6/243, tr 2/11/247, bl 2/21/244, br 3/19/245, q1 0/2/253, q3 0/2/253
# Bun 1.4.4: pngSize(readFileSync(red-1024.png)) -> {"width":1024,"height":1024}
```
Sidecar shape (both prior files): `schema_version:1, kind:"image", role:"cover", platform:null, provider:"amr", model:"gpt-image-2.6-flare"`, `request:{prompt,negative_prompt:null,width:null,height:null,duration_seconds:null,seed:null,references:[]}` (+ `aspect_ratio`/`resolution`/`quality`/`output_format` when supplied; prior two files omit them because out-of-band runs predate that, current builds record them), `provider_task_id:"mit_…"`, `output:{name,sha256,bytes,width:1024,height:1024,duration_seconds:null,postprocess:[]}`, `synthetic:true`, `started_at`/`finished_at` UTC seconds, `evidence:"empirically_tested"`, `opdomp:{tool:"opdomp_image",transport:"native"}`.

### Source references (SOURCE)
- `/home/vgpnk/Projects/opdomp/src/tools/image.ts:106-230`: `opdomp_image` params; `resolveOutputPath(ctx.cwd, params.out, "image", …)`; `assertRequestProvenance`; `dryRun` returns `ImageDryRunDetails = {dryRun:true, model, kind:"image", route, body, uploads}`; paid path calls `generateImage`/`generateImages`.
- `/home/vgpnk/Projects/opdomp/src/tools/image.ts:230-330`: sidecar via `runtime.containedSidecarWriter`; failure yields `sidecar:null` + note; result details `mediaPath,imagePaths,model,taskId,sidecar,bytes,sha256,mime,width?,height?`.
- `/home/vgpnk/Projects/opdomp/src/tools/context.ts:32-48`: `PAID_GENERATION_APPROVAL` / `generationApproval(args)`. `context.ts:200-236`: `assertOutputInside`, `containedSidecarWriter`, `resolveOutputPath` (default `${outputDir}/${prefix}-${now}-${uuid8}.${ext}`).
- `/home/vgpnk/Projects/opdomp/src/workspace.ts:50-90`: `resolveWorkspacePath` — lexical + symlink canonical containment, URL scheme refused; `allowOutsideWorkspace` default false and user-level only.
- `/home/vgpnk/Projects/opdomp/src/amr/sidecar.ts:18-118`: `GenerationManifest` interface; `writeSidecar` checks asset is a file with exact `output.bytes`, refuses existing target, writes temp `0o600` then hard-links, UTC timestamps stripped to seconds (`replace(/\.\d{3}Z$/, "Z")`), trailing newline.
- `/home/vgpnk/Projects/opdomp/src/results.ts:177-240`: `buildGenerationManifest` — `request.width/height` always null; `output.width/height` measured from header; `evidence:"empirically_tested"`; `opdomp.transport:"native"`.
- `/home/vgpnk/Projects/opdomp/src/results.ts:12`: `MAX_IMAGE_RESULT_BYTES = 20 * 1024 * 1024` (preview cap).
- `/home/vgpnk/Projects/opdomp/src/amr/assets.ts:7-38`: `absent` throws `asset_error` "refusing to overwrite an existing file"; `preflightOutput` checks asset + sidecar; `prepareOutput` runs containment check before and after `mkdir`.
- `/home/vgpnk/Projects/opdomp/src/amr/client.ts:338-347`: `validate` = catalog read + prepare + preflightUploads, no POST/write. `client.ts:350-356`: `generateImage` emits `onProgress("task_id=" + taskId)` before download (source of `provider_task_id`).
- `/home/vgpnk/Projects/opdomp/src/settings.ts:52-70`: `outputDir` default `out/opdomp`; containment default false.
- `/home/vgpnk/Projects/opdomp/docs/USAGE.md:156,175,195-214,283-330,612`: dry-run semantics, approvals, params, `$0.008704 / image` (`low` tier, 1K).
- `/home/vgpnk/Projects/opdomp/src/catalog-image.ts` (provider hook): `out` not accepted; sidecar built with `providerTaskId: null`, `tool: "generate_image"`.
- `/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs:1-28,116,316,330,762`: normalized 8-bit RGBA decode (color types 0/2/3/4/6, depths, filters, multiple IDAT, tRNS; rejects Adam7, bad CRC/dims/trailing bytes; 2^25 pixel cap); `pngSize`, `readPng`, `readPngPixel`, `encodePng`.
- `/home/vgpnk/Projects/rosebuttonxxt/src/lib/pixel.js:148-250`: browser-only data-URL decode (`createImageBitmap`, `OffscreenCanvas`).
- `/home/vgpnk/Projects/rosebutton-agent/eval/README.md:259-275` and `eval/cases.jsonl:60-63`: prior image-case contract — `gpt-image-2.6-flare`, `quality:"low"`, `1:1`/`1K`, PNG, fresh 1024×1024, centre `(512,512)` `hex_near` ±32 (`#ff0000`/`#0000ff`), `rb_color` cross-check, dry-run route `/images/generations` + empty uploads, `5:7`/`1K` dry-run errors `unsupported image aspect ratio and resolution pair`.
- `/home/vgpnk/.gitignore:3`: `/*` with narrow allowlist; `git ls-files Projects/ufotmux` empty.

## Implications for bettermux
Implementable design for tower leads — verification lives entirely inside `/home/vgpnk/Projects/ufotmux` with session `cwd` = repo root.

### 1. Module layout
- Add `verify/image.mjs` (Node fnm or Bun; no deps). Resolve rosebuttonxxt parser from `RB_XXT_DIR` env, else sibling `../rosebuttonxxt/tools/png.mjs` (walk up like rosebutton-agent `eval/run.ts:166`), and import `pngSize, readPng, readPngPixel, encodePng`. Do **not** import `src/lib/pixel.js`.
- Export pure functions: `verifyPngPixels(buffer, {targetRgb, center:[512,512], tolerance:32})` and `verifySidecar({pngPath, sidecarPath, expected})` and `verifyGeneratedImage({pngPath, sidecarPath, expected}) -> {ok, checks[], metrics}`. Pure functions allow offline unit tests with `encodePng` fixtures (green flat PNG must fail; corrupt PNG/CRC must fail; tampered sha/bytes must fail).
- Exemplar free fixtures: generate 1024×1024 red/green PNG in memory with `encodePng` inside tests (never commit multi-MB fixtures; 1024×1024 RGBA = 4 MiB raw, flat PNG compresses to a few KB).

### 2. Workspace-safe output paths
- Always invoke `opdomp_image` from omp with session `cwd = /home/vgpnk/Projects/ufotmux`; pass relative `out` only:
  - red: `out/verify/image/<runId>/red-1024.png`
  - blue: `out/verify/image/<runId>/blue-1024.png`
  - `runId` sanitized `[A-Za-z0-9._-]+` (validate with `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` and no `..`, mirroring `eval/run.ts:478-507`); e.g. `${timestamp}-${random8}` or fixed `current` cleaned before each run.
- Pre-clean `<out>` and `<out>.generation.json` before every paid call (no-overwrite refuses stale pairs; `rmSync` guarded by `isPathInside(ufotmux, target)`). Parent dirs are created by opdomp (`prepareOutput`), so do not pre-create via opdomp; the harness may `mkdir -p` the run dir.
- Never pass `/fast/...`, `/tmp`, `..`, or absolute outside paths, and never set `allowOutsideWorkspace` (user-level only; do not touch user config). Refusal is expected `invalid_arguments: out: path ... resolves outside the workspace ...` before any AMR call.
- Add `out/` (or `out/verify/`) to bettermux `.gitignore`; default run keeps evidence, `--clean` removes the run dir afterwards. No `/tmp`; if scratch needed for subprocess logs, keep it inside `out/verify/image/<runId>/logs/`.

### 3. Paid tool call parameters (deterministic flat colour)
Use the exact previously measured prompts and minimal live-verified args:
- red prompt: `"A solid pure red image (#FF0000) filling the entire 1024x1024 canvas edge to edge. Flat, uniform, no gradients, no texture, no patterns, no borders, no text, no objects, no shadows, no lighting variations."`
- blue prompt: `"A solid, uniformly flat pure blue image. Every pixel is the exact same saturated blue, #0000FF, with no gradients, patterns, borders, text, or objects."`
- args: `{ model: "gpt-image-2.6-flare", prompt, quality: "low", aspectRatio: "1:1", resolution: "1K", outputFormat: "png", out }`. Do not send `n`, `seed`, `references`, `dryRun:false`, or optional properties the schema may not publish (no `negativePrompt`); every supplied key must match the published schema (dry-run validates this for free first).
- Tool details assertions: `details.mediaPath === path.resolve(cwd, out)`, `details.imagePaths` includes it, `details.sidecar === <mediaPath>.generation.json` (non-null), `details.model === "gpt-image-2.6-flare"`, `details.mime === "image/png"`, `details.width === 1024`, `details.height === 1024`, `details.bytes === stat.size`, `details.sha256 === sha256(file)`, `details.taskId` matches `/^mit_/`.

### 4. Sidecar assertions (all mandatory)
- File exists, JSON parses, file ends with `\n`, permissions `0o600` (optional strict check; opdomp writes `0o600` via temp hard-link).
- Exact/required fields:
  - `schema_version === 1`, `kind === "image"`, `role === "cover"`, `platform === null`, `provider === "amr"`, `model === "gpt-image-2.6-flare"`.
  - `request.prompt === sent prompt`; `request.negative_prompt === null`; `request.width === null`; `request.height === null`; `request.duration_seconds === null`; `request.seed === null`; `request.references` deep-equals `[]`; `request.aspect_ratio === "1:1"`; `request.resolution === "1K"`; `request.quality === "low"`; `request.output_format === "png"`; `request.parameters` absent.
  - `provider_task_id` is a non-empty string matching `/^mit_[a-z0-9]+$/i` (task id emitted before download; force this check — if null, fail and note).
  - `output.name === basename(pngPath)`; `output.sha256 === actual sha256 hex (64 lowercase)`; `output.bytes === stat.size` (and `>0`); `output.width === 1024`; `output.height === 1024`; `output.duration_seconds === null`; `output.postprocess` deep-equals `[]`.
  - `synthetic === true`; `evidence === "empirically_tested"`; `opdomp` deep-equals `{tool:"opdomp_image", transport:"native"}` (not `generate_image`).
  - `started_at`, `finished_at` match `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/`, `finished_at >= started_at`, wall duration `<= 300 s`.
- Sidecar failure mode to detect: if result note contains `generation sidecar not written`, fail.

### 5. PNG / pixel checks
- Decode with `readPng` (validates signature, IHDR, CRCs, chunk order, PLTE/tRNS, filters, IEND, no trailing bytes; throws `PngError` → check fails with code/message). `pngSize` must agree with `readPng` dimensions.
- Dimensions exactly `1024 × 1024`. Byte size in `[50*1024, 20*1024*1024]` (preview cap `MAX_IMAGE_RESULT_BYTES`; measured prior files 785,146 / 830,925 B — do **not** expect small PNG; model adds pixel noise so file ≈0.8 MiB).
- Pixel target and tolerance: red `[255,0,0]`, blue `[0,0,255]`, alpha `255`. For every sample point compute `max(|R−r|,|G−g|,|B−b|) <= 32`.
  - Sample points: centre `(512,512)` plus `(128,128)`, `(896,128)`, `(128,896)`, `(896,896)`, `(512,128)`, `(128,512)`, `(512,896)`, `(896,512)` (measured prior corners/quarters max diff 21; centre diff 7/2). All samples alpha 255.
  - Whole-image: fraction of pixels with max channel diff <= 32 must be `>= 0.95` (prior both 100%) and per-channel mean within ±24 of target (prior red mean `[248.70,1.59,1.81]`, blue `[0.24,2.60,252.72]`). Iterate `rgba` once (4M bytes, <100 ms).
  - Cross-check: `sha256` of file bytes equals `details.sha256` equals sidecar `output.sha256`; `stat.size` equals `details.bytes` equals sidecar `output.bytes`.
- Optional secondary consumer check (if rosebutton `rb_color` is loaded): read `(512,512)` and require its hex equals the decoded pixel; not required for bettermux's own verification.

### 6. Approval / cost / paid gating
- `opdomp_image` approval is `generationApproval`: `dryRun: true` → `read`; every other call → `{tier:"write", override:true, reason:"Paid OpenDesign generation"}`. In omp default yolo mode `override` alone does not prompt; a user policy `tools.approval.opdomp_image: prompt` prompts; headless prompt fails closed with `requires approval but no interactive UI available`. Therefore the verification runner must **not** rely on an approval prompt: it must require explicit opt-in (`--paid` / `BETTERMUX_VERIFY_PAID=1`) before issuing any non-dryRun call, mirroring `rosebutton-agent/eval/run.ts` (`--paid` adds `-e <opdomp>`; non-paid cases reject non-dryRun calls).
- Budget guard: max 2 paid generations per run (red + blue ≈ `$0.0174` at `$0.008704` each, `USAGE.md:612` snapshot); abort before second call if first fails validation; log model + out paths to a run manifest in the run dir.
- Missing opdomp / missing credential: skip paid cases with explicit reason (`skip: paid cases require --paid and opdomp`), exit 0 for a completed free run; config error exit 2 only when explicitly requested (e.g. invalid `RB_OPDOMP_DIR`) — matches eval contract.
- `--filter image` without `--paid` must run only free cases and never write files; if a recorded matching paid pass exists it may report it as kept, never fabricate a new pass.

### 7. Fallback dry-run (always available, free)
- Valid dry-run call:
  - args `{ model:"gpt-image-2.6-flare", prompt:<red prompt>, quality:"low", aspectRatio:"1:1", resolution:"1K", outputFormat:"png", dryRun:true, out:"out/verify/image/dryrun-red.png" }`.
  - expected `details`: `dryRun === true`, `model === "gpt-image-2.6-flare"`, `kind === "image"`, `route` contains `images/generations`, `uploads` deep-equals `[]`, `body.model === "gpt-image-2.6-flare"`, `body.prompt === <red prompt>`, `body.quality === "low"`, `body.output` includes `aspect_ratio:"1:1"` and `resolution:"1K"`, `body.output_format === "png"` (assert only these known keys; allow server defaults).
  - side-effect assertions: neither `out/verify/image/dryrun-red.png` nor `.generation.json` exists, no parent dir created by opdomp, no `.opdomp-tmp` left, no AMR state entry.
- Negative dry-run: `{aspectRatio:"5:7", resolution:"1K", dryRun:true}` must error with `AMR invalid_arguments: unsupported image aspect ratio and resolution pair` (measured in rosebutton-agent eval).
- Schema check (free): `opdomp_models` with `{model:"gpt-image-2.6-flare"}` returns quality enum containing `low` (values `high|low|medium`) and `1:1`+`1K` profile. Do not mock: this is the preflight that makes the paid call safe.

### 8. Cleanup and end-to-end recipe
1. `mkdir -p out/verify/image/<runId>`; remove any stale `<out>` + `<out>.generation.json` pair (guarded inside ufotmux).
2. Free: run dry-run validate + invalid-pair + schema check; assert no files created.
3. Paid only with `--paid`: call `opdomp_image` red then blue with explicit `out`; capture result JSON/details.
4. Run `verifyGeneratedImage` on each pair: sidecar assertions (§4) + PNG decode/pixel assertions (§5); write `out/verify/image/<runId>/report.json`.
5. Offline self-tests (free): `encodePng` flat green -> pixel check fails; wrong target tolerance fails; CRC-corrupt PNG -> `PngError`; tampered sidecar sha/bytes/width -> sidecar check fails; workspace guard rejects `../x` and `/tmp/x` (reuse `resolveWorkspacePath` semantics or assert tool error `invalid_arguments` / `outside_workspace`).
6. Cleanup: default keep `out/verify/image/<runId>/` for evidence (gitignored); `--clean` removes the run dir; never write outside `out/verify/image/` or `/fast/scratch` scratch. No tmux/state side effects.

## Open questions
- Whether `gpt-image-2.6-flare` publishes `negative_prompt`/`seed` in the current catalog snapshot is unverified; keep paid args to the known-live-verified set above and let dry-run preflight catch drift.
- Exact `body` key set of the live `validate` response may add catalog defaults; assert the listed keys subset, not strict deep equality.
- Sidecar file mode assertion (`0o600`) is derived from `open(temp, "wx", 0o600)` + hard link and measured `600` on prior files; keep as warn-only if portability matters.
- Whether a future model revision tightens flat-colour uniformity; tolerance 32/95%/mean±24 is calibrated to 2026-12-15/16 measured runs.
