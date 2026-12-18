# 19 — rosebutton-agent eval harness

## Verdict

- `[SOURCE]` The harness is a zero-dependency Bun runner (`eval/run.ts`, 841 行) that spawns `omp -p --mode json`, parses the event stream with `eval/grade.ts` (1451 行), and writes `out/<model>/results.jsonl` + `summary.md`. 64 cases in `eval/cases.jsonl` across 6 capabilities (`colour` 12, `pixel` 11, `keys` 13, `surface` 3, `spatial` 20, `image` 5; 2 paid + 3 free `needsOpdomp`).
- `[SOURCE]` **Deterministic stream grading only** — no LLM judge. Checks declared tool allowlist (extra tool call fails), tool arguments (`contains`/`equals`/`approx`/`elements_exact`/nested paths/`only_args`/`strict`), structured `details`, structured PNG artifacts (`artifact` + `artifact_args` with full inline PNG validation and pixel binding), answer predicates (`hex`/`hex_near`/`number` near keyword/`one_of`/`contains`/`same_hex_as_tool`/`all`), plus timeout and exit-code checks.
- `[MEASURED]` `out/m_flash/results.jsonl` contains **64/64 pass** (64 unique ids, no fail/skip rows). The most recent run (`out/m_flash/summary.md`, generated `2026-12-17T02:59:44Z`) was `--filter image` → image **5/5 pass**, median 4.6 s, including the two paid image generations (`image-centre-red` 33.0 s, `image-centre-blue` 25.59 s).
- `[MEASURED]` Model routing: `@m_flash` → `provider=amr`, `model_id=deepseek-v4.1-flash-1214`; `@m_fre` → `provider=llama.cpp`, `model_id=atomicchat-dsv41-iq2xxs-q3k`. Selector is passed straight to `omp --model`; identity is resolved by a zero-turn `omp --mode rpc ... get_state` probe and recorded in each result's `fingerprint`.
- `[MEASURED]` Token/cost: `m_flash` 64-case totals = 110,936 prompt tokens, 5,829 generated, 113,664 cache-read, 238 s wall, median 2.77 s. Non-image cases run ~1.27k prompt / 1.28k cache / 25–256 generated; image cases ~7.1k prompt / 7.0–8.1k cache / 103–269 generated. **Cost is not measured**: every stream's `message.usage.cost.total` is `0` (both providers), and results.jsonl stores no cost field.
- `[SOURCE]` Evaluation is resumable and fingerprint-gated (schema 3): a recorded pass is reused only if case hash, selector, provider/model, native/paid flags, tool list, fixture hashes, extension hash, opdomp identity/version, timeout/max-time all match; fail/timeout rows never reused. `--force` only drops selected ids.
- `[SOURCE]` Tests: `eval/grade.test.ts` (1419 行, 94 `test(`/`describe(` declarations) grades recorded event streams from `eval/fixtures/streams/*.jsonl` plus synthetic PNGs, asserts `cases.jsonl` shape/counts (64 cases, exact per-capability counts), fingerprints, resume, PNG validation, opdomp resolution, and runner arg/env hardening. `bun test eval` is the documented command (not run here; its mkdtemp writes `eval/.grade-fixtures-*`).

## Evidence

### Files and sizes

- `eval/README.md` 299 lines (18,643 B), `cases.jsonl` 64 lines (33,497 B), `grade.ts` 1451 lines (65,236 B), `run.ts` 841 lines (33,159 B), `grade.test.ts` 1419 lines (63,794 B).
- Fixtures: `eval/fixtures/apple.png` (1.4 MB), `small-rgba.png`, `small-palette-trns.png`, `small-rgb16.png`, `interlaced.png`, `empty.hex`, `malformed.hex`, `tmux-list-keys.txt` (44,662 B), `eval/fixtures/streams/` 18 recorded streams.
- Extension under test: `extension/index.ts` registers `rb_color`, `rb_keys`, `rb_pad`, `rb_spatial`, `rb_surface`; image cases add opdomp's `opdomp_models`/`opdomp_image` via `-e <opdompDir>`.

### Case schema (`eval/grade.ts:10-98`, validated in `loadCases` `grade.ts:115-172`)

Per JSONL line: `{ id, capability, prompt, tools[], env?, expect, paid?, needsOpdomp? }`.
- `id` must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`, no `..`, unique.
- `capability` ∈ `CAPABILITIES = ["colour","pixel","keys","surface","spatial","image"]`.
- `env`: per-case env merged over runner env; `PATH` and `PI_AUTO_QA` cannot be overridden (`grade.ts:98`, `run.ts:32`); relative `RB_TMUX_LIST_KEYS`/`RB_PAD_FIXTURE` resolved against repo root (`run.ts:33,430`).
- `expect.tool?: ToolExpect | ToolExpect[]`: `{ name: string|string[], expectError?, args?, details?, artifact?, artifact_args?, strict?, only_args? }`.
- `artifact`: `{ id, path_field? (default mediaPath), format:"png", width?, height?, fresh?, within_cwd?, pixel?:{x,y}, expected_hex_near? }`.
- `expect.answer`: `{ all } | { hex } | { hex_near:{hex,tolerance} } | { number, tolerance, near } | { one_of } | { contains } | { same_hex_as_tool }`.
- `expect.exitCodes?: number[]` default `[0]`. `paid: true` requires `--paid`; `needsOpdomp: true` loads opdomp without enabling generation.

Image case example (`image-centre-red`, `cases.jsonl:61`): `tools=["opdomp_models","opdomp_image","rb_color"]`, tool[0] requires `opdomp_image` non-dryRun, model `gpt-image-2.6-flare`, quality `low` when present, `1:1`/`1K`/`png`, details model/mime/width/height, artifact `generated` 1024×1024 fresh within cwd with pixel (512,512) near `#ff0000` ±32; tool[1] requires `rb_color` with only `image,x,y` (no `notations`), `artifact_args: [{arg:"image", artifact:"generated"}]`; answer must be `hex_near #ff0000 ±32` and `same_hex_as_tool rb_color`. Blue is identical with `#0000ff`.

### Graders (`eval/grade.ts`)

- Input events (`StreamCollector`, `grade.ts:400-515`; `parseEventStream` 515): `session` (cwd + start ts), `tool_execution_start` (name/args), `tool_execution_end` (result text, `details`, structured output, `isError` from top level or `result.isError`), last assistant `message_end` text; `message_update`/`tool_execution_update` skipped in hot path. Tokens: first non-zero `usage.input + usage.cacheRead` for prompt, sum of `usage.output` for generated, plus `cacheRead` (`grade.ts:370-374`, README "prompt_tokens is the first non-zero...").
- `gradeCase` (`grade.ts:550-610`): rejects tool calls not in declared `tools`, unfinished calls (start without end), non-dryRun `opdomp_image` in non-paid cases. Tool checks: error calls never satisfy normal expectations; retryable errors tolerated only if same tool later succeeds; artifact/`artifact_args` and paid cases are strict (every call to tool must match); `expectError` requires matching erroring call and rejects matching successful calls; `checkDetails` and `checkArgs` support nested dotted paths (`pose.pitch_deg`, `sticks.left.x`, `touches.0.raw_x`, `body.model`); `strict` rejects extra successful unmatching calls (`grade.ts:655-848`).
- Artifact checks (`grade.ts:849-1208`): path from `details[path_field]` fallback `Saved image to <path>` in text, resolved against stream cwd; lexical + `realpath` containment; regular file; mtime ≥ session start (fresh); full PNG decode inline: signature, IHDR CRC/depth/colour-type validation, chunk CRCs, chunk order, PLTE/tRNS rules, IDAT inflate, scanline filters, non-interlaced, exact inflated size, IEND, no trailing bytes, colour types 0/2/3/4/6, depths 1–16, zlib `inflateSync` from `node:zlib`. Pixel bound from artifact, compared to answer `hex_near` targets and to consumer tool result colour.
- Answer predicates (`grade.ts:1220-1451`): hex parsing accepts `#C70904`, `c70904`, `rgb(199, 9, 4)`, `#c70904ff`; bare hex needs ≥1 digit; `hex_near` max per-channel delta ≤ tolerance; `number` searches within 80 chars around word-boundary keywords (label-bound forms like `pitch is 30` bind to the label; bare number accepted when no keyword); `one_of`/`contains` word-boundary, case-insensitive, reject negated occurrences; `same_hex_as_tool` takes colour from matched non-error tool result header; answer missing final text fails all answer predicates without throwing.

### Model routing / runner (`eval/run.ts`)

- CLI (`parseArgs` `run.ts:85-151`): `--model <selector>` (required), `--filter <id prefix>`, `--native`, `--paid`, `--force`, `--timeout <sec>` default 900, `--max-time <sec>` default timeout, `--keep-streams`; boolean flags accept `--flag=false/true/1/0`. Usage/bad cases/missing extension/missing opdomp exit 2; completed runs exit 0 regardless of pass rate.
- Model identity `resolveModelIdentity` (`run.ts:333-424`): spawns `omp --mode rpc --model <selector> --no-session --no-skills --no-rules --no-context-files --no-extensions --no-title --no-lsp --thinking off`, writes `{"id":"eval-model","type":"get_state"}` after `ready`, reads provider/model id, kills process. Failure only warns; fingerprints then can't match stored rows.
- Per-case command `buildArgs` (`run.ts:446-487`): `omp -p --mode json --model <selector> --no-skills --no-rules --no-context-files --no-extensions --no-lsp --no-pty --thinking off --no-title --no-session --auto-approve --system-prompt <short> --append-system-prompt "" --max-time <s>`; native adds `--no-tools --tools ""`; tools adds `-e <repo>/extension/index.ts`, optionally `-e <opdompDir>` for `needsOpdomp`/`paid --paid`, and `--tools <case.tools.join(",")>`, then `-- <prompt>`. System prompt is one sentence (`TOOL_SYSTEM_PROMPT`/`NATIVE_SYSTEM_PROMPT`, `run.ts:34-35`).
- Tool listing limitation (README lines 12-21): `--tools` does not restrict extension tools on OMP 19.7; the case `tools` array is enforced as the allowlist by grading (out-of-list call fails). `--auto-approve` is passed, so `--paid` must be deliberate.
- Cwd (`runCase` `run.ts:530-621`): image capability gets fresh per-case `out/<model>/work/<case-id>` (removed/recreated); all other cases run with repo root cwd so committed fixture paths resolve.
- Env (`buildEnv` `run.ts:426-444`): copies env, forces `PI_AUTO_QA=0`, auto-fills `RB_ROSEBUTTON_DIR`/`RB_XXT_DIR` by walking up to sibling checkouts (`findSibling`), merges case env, resolves path env keys.
- Opdomp resolution (`run.ts:179-187`): `RB_OPDOMP_DIR` if set & existing, else sibling `opdomp` by walking up; missing is exit 2 when required.
- Outputs: `out/<model>/results.jsonl` (or `out/<model>/native/results.jsonl`), per row `{id,capability,status,failed_predicates,reason,tool_calls[{name,args,is_error}],answer(≤400 chars),seconds,prompt_tokens,generated_tokens,cache_read_tokens,exit_code,timed_out,model,native,paid,fingerprint}`; atomic write temp+rename (`writeResults` `run.ts:678`); `summary.md` table per capability + failure/skip lists (`buildSummary` `run.ts:698-740`). With `--keep-streams`, raw stream + stderr saved under `out/<model>/[native/]streams/<id>.jsonl` and `.stderr.log`.

### Run commands (README "Run")

```sh
bun eval/run.ts --model @m_fre
bun eval/run.ts --model @m_fre --filter colour
bun eval/run.ts --model @m_fre --native
bun eval/run.ts --model @m_fre --paid --filter image --keep-streams
bun eval/run.ts --model @m_fre --filter pixel --force
bun eval/run.ts --model @m_fre --force
```
(Existing outputs: `out/m_flash` full tool run all 64 pass; `out/m_flash/summary.md` is the later `--filter image --paid` rerun 5/5; `out/m_fre` tool run 5/6 colour, median 56.1 s; `out/m_fre/native` 4/6 colour + 1/5 keys, rest skipped.)

### Current results (MEASURED from `out/m_flash/results.jsonl`)

- Rows: 64, all `status=pass`, unique ids 64, `exit_code=0`, `timed_out=false`, `model=@m_flash`; fingerprints all `provider=amr`, `model_id=deepseek-v4.1-flash-1214`, `extension_hash=aabf775b…14a43`, `timeout_seconds=900`, `max_time_seconds=900`; opdomp `{dir:"/home/vgpnk/Projects/opdomp",version:"0.1.0"}` on the 5 image cases, `null` elsewhere.
- Totals: 238 s, median 2.77 s, sum prompt 110,936, generated 5,829, cache_read 113,664. By capability: colour 12 (median 2.65 s, prompt 15,375/gen 1,076/cache 15,360); pixel 11 (2.80 s, 14,108/1,283/14,720); keys 13 (2.83 s, 16,606/941/16,640); surface 3 (3.00 s, 3,831/276/3,840); spatial 20 (2.59 s, 25,515/1,207/25,600); image 5 (4.61 s, 35,501/1,046/37,504).
- Paid image cases: `image-centre-red` 33.0 s, prompt 7,119, gen 269, cache 8,064; `image-centre-blue` 25.59 s, prompt 7,119, gen 260, cache 8,064. Outputs on disk: `out/m_flash/work/image-centre-red/solid-red.png` 833,326 B + `.generation.json` (sidecar `model: gpt-image-2.6-flare`, `provider: amr`, `sha256: 3667…f0f7`, `synthetic: true`, task `mit_fnvh0xmex8297mg79kwhcfgq`, width/height 1024); `out/m_flash/work/image-centre-blue/out/opdomp/image-1797455186087-c1ce5a99.png` 787,552 B + sidecar (task `mit_ipm5emolwhxu7cembc2r1sw6`). Red tool chain: `opdomp_image` args without `quality` (equals_when_present tolerated) and `out: "solid-red.png"`, result text `Saved image to solid-red.png`; `rb_color` pixel result `#f90201` → answer `#f90201`. Blue chain: `opdomp_image` default path `out/opdomp/...png`; `rb_color` result `#0002fd` → answer `#0002fd`. Both within ±32 of `#ff0000`/`#0000ff`.
- Free image cases: `image-dryrun-validate` 4.03 s (details dryRun/route `/images/generations`/uploads `[]`), `image-dryrun-invalid-pair-error` 3.67 s (error `unsupported image aspect ratio and resolution pair`), `image-schema-query` 4.61 s (`low`/`1:1`/`1K`).
- `m_fre` comparison: tools 5/6 colour (fail `colour-rgb-to-hex`: tool `rb_color` argument "text" does not contain "199"; 35.9–76.7 s); native 4/6 colour (two "no final assistant text"), 1/5 keys, all pixel/surface/spatial/image skipped in native mode.
- Streams: sample image streams 56–63 lines; tool calls observed as `opdomp_image` (args include prompt, model, aspectRatio, resolution, outputFormat, optional quality/out/references) then `rb_color`; usage events carry provider `amr` and per-turn input/output/cacheRead (cost all zero).

### Test suite (`eval/grade.test.ts`)

- 94 test/describe declarations; fixtures under `eval/fixtures/streams/` (answer-hex/same-colour variants, answer-number, invalid, command, tool pass/missing/wrong/contradiction, surface, pixel follow-up/contradiction, no-final-text); inline synthetic streams and PNG builder (`makeStream`, `solidPng`, `pngChunk`).
- Guards `cases.jsonl`: length 64 + unique ids, exact capability counts, 2 paid + 3 needsOpdomp, pixel prompts reference committed fixtures, image cases declare `opdomp_models` + artifact bindings (`grade.test.ts:724-780`).
- `loadCases` rejection tests: unknown capability, artifact reference with no producer.
- Fingerprints/resume tests (`grade.test.ts:800+`), opdomp dir resolution (857+), predicate/tool hardening (892+, 947+), artifact PNG validation & pixel binding (1097+), runner hardening (1242+).
- README notes `grade.test.ts` scratch dir uses `mkdtempSync(join(import.meta.dir, ".grade-fixtures-"))` cleaned in `afterAll` (`grade.test.ts:18-20`), so running tests writes transiently inside `eval/`.

## Implications for bettermux

- **Copy the substrate, not the cases**: `cases.jsonl` + deterministic `grade.ts` over `omp --mode json` events is ~2.3k LoC self-contained (only `node:fs`, `node:path`, `node:zlib`, `crypto`, `Bun.spawn`) and gives zero-LLM-judge, replayable verification. Keep case ids as safe slugs and result files keyed by sanitized model selector (`@` stripped).
- **Cheap validation loop**: `--filter <prefix>` with a fast model (`@m_flash`, ~2.6 s/case, ~1.28k-token fixed prefix) plus `--force` selective rerun; fingerprint/resume avoids re-paying for unchanged cases. Keep the OMP prefix minimal (`--no-skills --no-rules --no-context-files --no-extensions --no-lsp --no-pty --thinking off --no-title --no-session` + one-sentence `--system-prompt`); the default OMP prompt is ~4.5k tokens per README.
- **Version-aware cases for bettermux**: use env-injected fixtures (like `RB_TMUX_LIST_KEYS` from 3.4/3.7 list-keys) and case-scoped env values rather than live tmux. For tmux 3.4 vs 3.7 capability delta, add cases whose fixtures encode the probe outcomes (e.g. DECRQSS SP q no reply on 3.4 vs `DCS 1 $ r SP q 0 SP q ST` on 3.7, `prompt-cursor-*` options present only on 3.7), and grade tool `details`/answer deterministically. Reuse the error-case pattern (`expectError: true`, `strict`) for missing/malformed fixtures.
- **Image/pixel verification pattern is reusable as-is**: `artifact` binding (`details.mediaPath` or `Saved image to <path>` text fallback) + `within_cwd` + `fresh` + full PNG decode + pixel `(512,512)` against `hex_near` ±32 + `artifact_args` forcing `rb_color` to consume the fresh file + `same_hex_as_tool` cross-check. This defeats stale/fake images and answer/tool contradictions without model judging. bettermux can adopt `grade.ts`'s PNG decoder directly (no external deps) to verify opdomp output and rosebuttonxxt pixel parsing.
- **Safety gates**: `paid` cases must stay opt-in (`--paid`), free `needsOpdomp` cases use `dryRun: true`; grader forbids non-dryRun `opdomp_image` outside paid cases; fresh per-case cwd for image cases prevents `out/opdomp` leaking into repo root; `--auto-approve` means never wire paid cases into default CI.
- **Pitfall**: `--tools` is not an extension allowlist on OMP 19.7 — extension tools remain callable; enforce the allowlist in the grader (already done). Keep `tools` complete per case (e.g. include `opdomp_models` when models may query schema).
- **Pitfall**: token accounting is `prompt = first non-zero input+cacheRead`, `generated = sum output`; cost fields from providers are zero, so budget in tokens + wall seconds, not dollars. m_flash image cases cost ~5.6× the prompt/cache tokens of text cases (7.1k vs 1.28k) because opdomp tool schemas are loaded.
- **Worktree-friendly discovery**: `findSibling` walking up from repo root makes eval work in tower worktrees; `RB_OPDOMP_DIR`/`RB_ROSEBUTTON_DIR`/`RB_XXT_DIR` overrides should be preserved in bettermux.
- **Tests**: bettermux should include recorded-stream fixtures + synthetic PNG/FS tests (no model calls) so `bun test eval` is deterministic and fast; assert case counts/schema to prevent silent drift.

## Open questions

- Actual paid spend for the two `opdomp_image` calls is unknown: streams carry `usage.cost.* = 0` and results.jsonl has no cost column; only tokens and sidecar metadata are recorded.
- Whether bettermux should vendor `eval/{run,grade}.ts` + fixtures (copy/adapt) or import from rosebutton-agent; the runner hardcodes extension path `extension/index.ts` and opdomp sibling discovery, so adaptation is likely needed for bettermux tools.
- How bettermux fixtures for tmux 3.4/3.7/3.8 should be generated/refreshed (static committed captures vs. a probe script), and how to isolate the tmux socket/probe without touching the user's default server (harness itself starts no services, so fixtures must be pre-captured).
- Whether image cases should use smaller output dimensions/resolutions to cut paid cost/token overhead, and whether `opdomp_image` quality `low` should be mandatory (currently `equals_when_present` tolerates omission because `low` is the default).
- `out/m_flash/results.jsonl` has 64 pass rows with extension_hash from Dec 16; later extension edits would make them non-reusable — no rerun evidence after 2026-12-16 18:06 besides the image summary rerun.
