# ShowcaseRecon22 — bettermux image sidecar contract (2026-12-18)

Axis: `bettermux-image-sidecar-contract`. Read-only recon; scratch `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon22/` (`measure.mjs`, `measure.json`).

## 0. Artifact availability (MEASURED)
- `ls /home/vgpnk/Projects/rosebutton-agent/out` → `No such file or directory`. Both named `out/opdomp/` and `out/m_flash/work/image-centre-red/` are gone; `docs/recon/17` measurements of `solid-red.png` (833,326 B, `36672343…`), `red-1024.png` (830,925 B, `b577172d…`) and blue (787,552 B) are now historical/doc-only.
- Surviving real `opdomp_image` pair: `/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png` + `red-square.png.generation.json` (byte-identical copies in `/fast/scratch/bchrm-20261218/evidence/red-square/` and `.../worktrees-backup/studio/tests/studio/fixtures/`). MEASURED: PNG 828,365 B mode 600 sha256 `af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1`; sidecar 1,110 B mode 600 sha256 `b65a29fe…3425`.
- Committed C2PA fixture: `/home/vgpnk/Projects/rosebutton-agent/eval/fixtures/apple.png` (1,400,083 B, `e8bec9da…68db2`).
- Source of truth (SOURCE): `opdomp/src/amr/sidecar.ts:7-145`, `src/results.ts:177-245`, `src/tools/image.ts:240-310`, `src/amr/client.ts:349-396`, `src/amr/assets.ts:7-30,313-389`; `rosebutton-agent/eval/grade.ts:47-62,330-364,583-608,849-1030`; `rosebutton-agent/eval/cases.jsonl:60-64`; `rosebuttonxxt/tools/png.mjs:1-28,116,316,330`; `rosebuttonapk/tools/verify/verify-image.mjs:194,848-957`.

## 1. Exact sidecar schema (SOURCE sidecar.ts:7-45,94-145; results.ts:177-245; MEASURED red-square)
Root key order is fixed; UTF-8, 2-space indent, trailing `\n`, mode `0600`:
```jsonc
{
  "schema_version": 1,
  "kind": "image",
  "role": "cover",                       // opdomp_image hardcodes role "cover" (image.ts:269)
  "platform": null,                      // opdomp_image always null; ytchan media may set e.g. "youtube"
  "provider": "amr",
  "model": "gpt-image-2.6-flare",
  "request": {
    "prompt": "A solid vivid red square … #ff0000 …", // non-empty string
    "negative_prompt": null,             // string when sent, else null
    "width": null, "height": null,       // always null for native AMR images (results.ts:212-214)
    "duration_seconds": null,
    "seed": null,                        // number when sent, else null
    "references": [],                    // [{name: basename, sha256: 64-hex | "" for ma_ id}]
    "aspect_ratio": "1:1",               // optional: written only if present in actual wire body
    "resolution": "1K",                  // optional
    "quality": "low",                    // optional
    "output_format": "png",              // optional
    // "background": "auto",             // optional, only if sent
    "parameters": { "complexity": "low", "n": 1 } // optional: wire body keys outside known set
  },
  "provider_task_id": "mit_yk9cax90thvd4fei58hfsnru", // null if unavailable; task id emitted before download
  "output": {
    "name": "red-square.png",            // forced to basename(assetPath) at write
    "sha256": "af7b3064…ba8d1",          // 64 lowercase hex, streamed at download
    "bytes": 828365,                     // must equal stat.size (>0) at write
    "width": 1024, "height": 1024,       // measured from image header at download
    "duration_seconds": null,
    "postprocess": []
  },
  "synthetic": true,
  "started_at": "2026-12-17T00:56:27Z",  // UTC seconds; milliseconds stripped (sidecar.ts:46-50)
  "finished_at": "2026-12-17T00:56:44Z",
  "evidence": "empirically_tested",      // hardcoded in buildGenerationManifest (results.ts:238)
  "opdomp": { "tool": "opdomp_image", "transport": "native" } // + "jobId" only when set
}
```
- `request.parameters` known-field exclusion set (results.ts:193-200): `model,prompt,negative_prompt,output,images,mask_asset_id,markup_asset_id,seed,aspect_ratio,resolution,quality,output_format,background,duration`. MEASURED red-square `request` has 12 keys incl. `parameters:{complexity:"low",n:1}`; `background` absent; 17 s duration.
- Producer checks (SOURCE): `save()` streams to temp `0600`, computes sha256/bytes, caps 256 MiB, checks Content-Length, sniffs image magic, measures dims from header, atomically hard-links into place (`assets.ts:313-389`). `preflightOutput` refuses existing asset OR sidecar before any network call (`asset_error: refusing to overwrite an existing file`, `assets.ts:7-30`). `writeSidecar` re-checks `asset.isFile() && size === output.bytes && size > 0` (`asset does not match provenance`), writes `<target>.<uuid>.tmp` with `wx` 0600 then `link` (`sidecar.ts:124-141`). It does **not** re-hash `output.sha256`; consumer must recompute. `assertSafeProvenance` rejects secret-like keys (`authorization|api_key|access_token|token|secret|key`) and values matching bearer/`op://`/`sk-…`/http(s) URL with query (`sidecar.ts:53-73`).
- Sidecar failure mode (SOURCE image.ts:260-290): paid asset is kept; result `sidecar:null` + note `generation sidecar not written: <message>` (multi: per asset). Verification must fail on that.

## 2. Consumer verification contract (SOURCE grade.ts:849-930; recon 29 §4-5; MEASURED)
- Path: read `details.mediaPath` (absolute; fallback regex `Saved image to <path>`), resolve against session `cwd`; require lexical AND `realpath` containment (symlink escape fails), regular file, `fresh` mtime `>=` session start and not `> now+5min`.
- File/details/sidecar cross-checks: `details.sha256 == sha256(file) == sidecar.output.sha256`; `details.bytes == stat.size == sidecar.output.bytes > 0`; `details.width/height == PNG header dims == sidecar.output.width/height`; `details.mime == "image/png"`; `details.model == sidecar.model`; `details.sidecar` non-null `== <mediaPath>.generation.json`; `details.taskId == sidecar.provider_task_id` (`/^mit_/`).
- Sidecar assertions: parses as JSON; `schema_version===1`; `kind==="image"`; `role==="cover"`; `platform===null`; `provider==="amr"`; `synthetic===true`; `evidence==="empirically_tested"`; `opdomp` deep-equals `{tool:"opdomp_image",transport:"native"}`; `request.prompt` non-empty/equals sent prompt; `request.references` deep-equals `[]` for no-ref generation; `request.negative_prompt/width/height/duration_seconds/seed` null; optional `aspect_ratio/resolution/quality/output_format` equal sent args **when present**; `output.name===basename(png)`; `output.duration_seconds===null`; `output.postprocess` deep-equals `[]`; timestamps match `/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/`, `finished>=started`, sane wall duration; canonical bytes `JSON.stringify(sidecar,null,2)+"\n"`, sidecar size `<=256 KiB`, secret scan (`verify-image.mjs:848-957`).
- Caveat: optional request fields are omitted when the caller omitted them — recon 17/29 note Dec-16 `solid-red.png` sidecar has no `quality` (model omitted it). Require explicit `quality:"low"` in the paid call if the sidecar must prove it; do not require `request.parameters` absent (real red-square has it).

## 3. Pixel tolerance / coverage expectations
- Eval contract (SOURCE `cases.jsonl:60-61`, `grade.ts:583-608,900-930`, `eval/README.md:195`): sample pixel `(512,512)`; `expected_hex_near {hex:"#ff0000"|"#0000ff", tolerance:32}`; metric is max per-channel delta over RGBA (including alpha) `<= 32`; answer must also match `hex_near ±32` and repeat the consumer tool colour (`same_hex_as_tool`). Tolerance 32 rationale: measured centres `#f80202`/`#0002fd` pass, `#00ff00` fails.
- Design coverage (SOURCE recon 29 §5): dims exactly 1024×1024; 9 sample points (centre + 8); whole-image fraction within ±32 `>= 0.95` (prior 100%); per-channel mean within ±24; byte size `[50 KiB, 20 MiB]`.
- MEASURED red-square (1024×1024, 8-bit RGB colorType 2, interlace 0): centre `#f60203` [246,2,3,255] delta 9; 13 samples `#ea0f03` (0,1023) … `#f60203` (512,512); distinct colours 186; ranges R[234,251] G[0,15] B[0,6] A[255,255]; means [245.41,2.08,3.24]; full-frame max channel delta 21; **100.0000%** pixels within ±32 of `#ff0000`. Prior docs: red max delta 15–21, blue max delta 21 (R[0,3] G[1,21] B[242,255]), so 32 leaves ~11-channel headroom.
- MEASURED apple.png: 231,035 distinct colours, centre `#c70904` — photographic fixture for exact/notation tests, not a tolerance fixture.

## 4. C2PA ancillary chunks (MEASURED)
- red-square chunk scan (all CRC ok, trailing bytes 0): `IHDR(13) caBX(21887) IDAT(806409) IEND(0)`; total 828,365. apple.png: `IHDR(13) caBX(23660) IDAT(1376354) IEND(0)`; total 1,400,083. Docs prior (recon 17): solid-red `caBX(23660) IDAT(809597)`, blue `caBX(21887) IDAT(765596)` — caBX size varies ~21.9–23.7 KB.
- `caBX` payload is JUMBF (red-square head hex): `0000557f 6a756d62 0000001e 6a756d64 63327061 …` → outer `jumb` box length `0x557f`=21887 (== caBX len), `jumd` description box labelled `c2pa`, then `c2ma` + `manifest`/`xmp` strings; apple `0x5c6c`=23660, same structure.
- PNG verifier requirements: accept ancillary chunks (lowercase first letter, e.g. `caBX`) and unknown ancillary payloads; reject unknown uppercase critical chunks; reject Adam7 interlace, trailing bytes after IEND, bad chunk order, CRC mismatch, inflated-size mismatch; decode color types 0/2/3/4/6, depths 1–16 (xxt normalizes RGBA8), max 33,554,432 px.
- Pitfall: `rosebuttonxxt/tools/png.mjs:174-200` ignores unknown ancillary chunks and does **not** verify their CRC (only critical + tRNS); `eval/grade.ts:1014-1021` and `verify-image.mjs:107-110` check CRC of **every** chunk including `caBX`. For strict verification add a full-chunk CRC pass or reuse the grade/verify decoder logic.

## 5. Pitfalls / integration notes
- `out` must be workspace-relative inside session `cwd`; `/tmp`, `/fast`, `..`, URL schemes and symlink escapes are refused before any network call (`workspace.ts:25,61-75`; recon 16/29). No-overwrite means pre-clean `<out>` and `<out>.generation.json` before retry.
- Paid gating: `dryRun:true` is `read`/free; any non-dryRun `opdomp_image` is paid `{tier:"write", override:true, reason:"Paid OpenDesign generation"}` (headless fails closed). Never auto-retry paid POST. Prefer `opdomp_image` over `generate_image` hook (`catalog-image.ts` records `provider_task_id:null`, `references:[]`, tool `"generate_image"`).
- `opdomp_image` embeds the PNG base64 back into model context (~1.05 MB for a 787 KB PNG, recon 17) — verification harness should do file-based checks/CLI rather than re-feeding the image.
- `rosebuttonxxt/tools/png.mjs` works headless under Bun (MEASURED via absolute import) and Node 24; `readPng` → `{width,height,rgba:Buffer}`; `readPngPixel` → `{width,height,rgba:[r,g,b,a]}`; throws `PngError` on interlace/bad critical chunk/limits.

## 6. Evidence commands (all run read-only; scratch only)
- `ls /home/vgpnk/Projects/rosebutton-agent/out` (absent); `sha256sum`/`stat -c '%a %s %n'`/`cmp` on red-square + apple + copies.
- `bun /fast/scratch/ufotmux/recon-tmp/ShowcaseRecon22/measure.mjs > measure.json`: uses `rosebuttonxxt/tools/png.mjs` (`pngSize`, `readPng`, `readPngPixel`) + independent chunk/CRC/JUMBF scanner + full-frame stats; `jq` extraction in report.
- Source reads: `opdomp/src/amr/{sidecar,assets,client}.ts`, `opdomp/src/{results,tools/image}.ts`, `opdomp/test/amr/sidecar.test.ts`, `opdomp/test/amr/cover.generation.json`, `rosebutton-agent/eval/{grade.ts,cases.jsonl,README.md}`, `rosebuttonapk/tools/verify/verify-image.mjs`, `rosebuttonxxt/tools/png.mjs`, `ufotmux/src/contracts.ts:258-281`.

## 7. Remaining unknowns
- No paid generation or live network call was run (forbidden); the old `out/opdomp/` and `out/m_flash/` PNGs are not on disk, so their recorded numbers could not be re-hashed.
- C2PA cryptographic signature validity not verified; only `caBX` presence, CRC, and JUMBF structure were measured.
- Non-PNG outputs (`jpeg/webp/gif`) and `n>1` multi-sidecars were not re-measured on disk; schema supports them (`output.name` ext/mime, multiple sidecars).
- `ufotmux/src/contracts.ts:261-281` already declares `ImageExpected {color,tolerance?,center?,model?,prompt?}`, `ImageCheck`, `ImageVerifyResult {ok,checks,metrics{width,height,bytes,sha256,center,maxChannelDelta,inToleranceFraction,mean}}` — implementation slice should fill these metrics from the checks above.
