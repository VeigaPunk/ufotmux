# ShowcaseRecon14 — rosebuttonxxt PNG reader + image evidence

## Verdict
- **[MEASURED] Assigned Dec-15 artifacts are GONE**: `/home/vgpnk/Projects/rosebutton-agent/out` does not exist; `stat`/`find` found none of `red-1024.png`, `red-1024.png.generation.json`, `image-1797333472793-40e0c410.png` anywhere under `/home/vgpnk` or `/fast`. `[SOURCE]` `/home/vgpnk/Projects/allience-frontier-browser/tests/studio/fixtures/PROVENANCE.md:3-5` records an external storage sweep at 18:28 local removing sibling `out/` artifacts; byte-identical recovery copies of `red-square.png`/`apple.png` were checked in there.
- **[MEASURED]** Surviving real opdomp PNG `rosebuttonapk/out/round2-image-verify/red-square.png` (`gpt-image-2.6-flare`, 1024x1024 RGB8, 828365 B, sha256 `af7b3064…9e1ba8d1`, centre `[246,2,3,255]` = `#f60203`, chunk list `IHDR:13, caBX:21887, IDAT:806409, IEND:0`) decodes cleanly via `rosebuttonxxt/tools/png.mjs` on Node 24.23.0 and Bun 1.4.4 with identical output. `apple.png` (1400083 B, sha `e8bec9da…b6b68db2`, centre `[199,9,4,255]` = `#c70904`, `caBX:23660`) also decodes identically.
- **[MEASURED]** `caBX` (C2PA JUMBF ancillary chunk) is accepted and pixel-transparent. Flipping the `caBX` CRC byte or payload byte still decodes the same pixels; `pngSize` ignores every chunk after IHDR (even corrupt IDAT / truncated `caBX`), while `readPng`/`readPngPixel` enforce chunk framing, IDAT CRC, IDAT contiguity, IEND and no trailing bytes.
- **[MEASURED]** `encodePng` is deterministic 8-bit RGBA (filter 0, deflate level 9) and emits only `IHDR,IDAT,IEND` — it **strips `caBX`/C2PA** and changes bytes/sha256. Never re-encode original provenance PNGs.
- **[SOURCE]** Historical (missing) Dec-15 pair measured by prior recon: red `830925 B`, sha `b577172d…052a44`, 1024x1024 RGB8, centre `#f80202`, `IHDR:13 caBX:23660 IDAT:807196 IEND:0`; blue `785146 B`, sha `08267942…34d1c3`, centre `#0002fd`, `IHDR:13 caBX:21887 IDAT:763190 IEND:0`; both legacy sidecars (no `request.aspect_ratio/resolution/quality/output_format`). Not re-measured today.

## Evidence

### 1. Missing assigned paths (MEASURED)
```sh
ls -ld /home/vgpnk/Projects/rosebutton-agent/out /home/vgpnk/Projects/rosebutton-agent/out/opdomp
# ls: cannot access '.../out': No such file or directory (both)
find /home/vgpnk /fast -xdev -type f \( -name 'red-1024.png*' -o -name 'image-1797333472793-40e0c410.png*' \)
# (no output)
find /home/vgpnk /fast -xdev -type f \( -size 830925c -o -size 785146c \) -printf '%s %p\n'
# (no output)
```
Historical values only (prior recon, not re-verified): `[SOURCE]` `/fast/scratch/ufotmux/recon/17-prior-image-evidence.md:18-19`, `/fast/scratch/bchrm-20261218/recon/B20.md:76-77`, `/fast/scratch/ufotmux/recon/29-image-verify-design.md:15-22`.

### 2. Surviving real artifacts decoded with `tools/png.mjs` (MEASURED)
Command: `~/.local/share/fnm/aliases/default/bin/node /fast/scratch/ufotmux/recon-tmp/ShowcaseRecon14/probe.mjs` (and same probe under `bun 1.4.4`).

| Artifact | Bytes / sha256 | Format / chunks | Centre (512,512) + whole-frame stats |
|---|---|---|---|
| `rosebuttonapk/out/round2-image-verify/red-square.png` (= `allience-frontier-browser/tests/studio/fixtures/red-square.png`) | 828365; `af7b30646793e1fd8c3b28a594e2b6480f7a82127dc6793b5f6be1d90e1ba8d1` | 1024x1024 RGB8 non-interlaced; `IHDR:13@8 caBX:21887@33 IDAT:806409@21932 IEND:0@828353`, endOffset 828365 | `[246,2,3,255]` `#f60203`; corners `(0,0)=[241,4,5,255]`, `(1023,1023)=[240,13,4,255]`; distinct 186; min `[234,0,0,255]`, max `[251,15,6,255]`, mean `[245.41,2.08,3.24,255]` |
| `rosebuttonapk/fixtures/image/apple.png` (= `rosebutton-agent/eval/fixtures/apple.png` = allience copy) | 1400083; `e8bec9da1aa7916bd43bb63a15664d93ccdb1f6ecab4f67c325c3a85b6b68db2` | 1024x1024 RGB8 non-interlaced; `IHDR:13@8 caBX:23660@33 IDAT:1376354@23705 IEND:0@1400071`, endOffset 1400083 | `[199,9,4,255]` `#c70904`; corners `(0,0)=[247,247,249,255]`, `(1023,1023)=[247,247,247,255]`; distinct 231035; min `[13,0,0,255]`, max `[255,255,255,255]` |

- **[MEASURED] Runtime parity**: Node v24.23.0 and Bun 1.4.4 both returned `pngSize={"width":1024,"height":1024}`, `readPngPixel(512,512)={width:1024,height:1024,rgba:[246,2,3,255]}`, `readPng` rgbaLen `4194304`, full-frame pixel at centre `[246,2,3,255]`.
- **[MEASURED]** Probe also confirmed all 7 sampled points (`0,0`, `1023,0`, `0,1023`, `1023,1023`, `512,512`, `256,256`, `768,768`) match between `readPng` indexing and `readPngPixel`.
- **[MEASURED]** Target test subset: `cd /home/vgpnk/Projects/rosebuttonxxt && node --test test/tools-png.test.js` → `tests 22, pass 22, fail 0` (129.9 ms). No repo files modified.

### 3. Sidecar fields (MEASURED on surviving `red-square.png.generation.json`)
`jq . /home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png.generation.json`:
- Top-level: `schema_version:1`, `kind:"image"`, `role:"cover"`, `platform:null`, `provider:"amr"`, `model:"gpt-image-2.6-flare"`, `provider_task_id:"mit_yk9cax90thvd4fei58hfsnru"`, `synthetic:true`, `started_at:"2026-12-17T00:56:27Z"`, `finished_at:"2026-12-17T00:56:44Z"`, `evidence:"empirically_tested"`, `opdomp:{"tool":"opdomp_image","transport":"native"}`.
- `request`: `prompt` (red-square prose), `negative_prompt:null`, `width:null`, `height:null`, `duration_seconds:null`, `seed:null`, `references:[]`, `aspect_ratio:"1:1"`, `resolution:"1K"`, `quality:"low"`, `output_format:"png"`, `parameters:{"complexity":"low","n":1}`.
- `output`: `name:"red-square.png"`, `sha256:"af7b3064…9e1ba8d1"`, `bytes:828365`, `width:1024`, `height:1024`, `duration_seconds:null`, `postprocess:[]` — sha/bytes/dims match the PNG file; file modes 0600; sidecar 1110 B.
- **[MEASURED]** Allience copy `allience-frontier-browser/tests/studio/fixtures/red-square.png.generation.json` has the same fields (1110 B, sha/bytes match); originals in `rosebuttonapk/out` are 0600, fixture copies 0644.
- **[SOURCE]** Historical missing sidecars were 1025 B (red-1024) / 991 B (blue), schema v1 legacy: `request` omitted optional `aspect_ratio/resolution/quality/output_format` (`recon/29-image-verify-design.md:17-25`, `B20.md:76-77`); current opdomp writes optional fields when supplied (`opdomp/src/results.ts:177-240`).

### 4. C2PA `caBX` ancillary chunk behavior (MEASURED + SOURCE)
- **[MEASURED] Chunk structure**: `caBX` sits immediately after IHDR at offset 33; red-square length 21887, data `[41,21928)`, CRC valid; head hex `0000557f6a756d620000001e6a756d646332706100110010800000aa00389b71` = JUMBF box `jumb` + `jumdc2pa`; payload contains ASCII markers `jumb`, `c2pa`, `c2pa.hash.data`, `trainedAlgorithmicMedia`, `gpt-image-2.6-flare`. Apple: length 23660, head `00005c6c6a756d62…`, same markers.
- **[SOURCE]** `/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs:174-203`: ancillary bit is `(buffer[typeOffset] & 0x20) === 0` check (lowercase first letter = ancillary); CRC is computed only for critical chunks or `tRNS`; critical mismatch throws `ERR_PNG_CRC`; non-`tRNS` ancillary chunks with bad CRC are skipped at lines 199-203 (unknown ancillaries ignored). Chunk framing/length/bounds/type letters are still checked at 157-173; unknown ancillary chunks fall through at 277-281. Bad `tRNS` CRC is skipped silently (not thrown), whereas valid `tRNS` payload is honored.
- **[MEASURED] Mutation matrix** (copies of `red-square.png` mutated in memory; `pngSize` / `readPngPixel(512,512)` / `readPng`):
  - `caBX` CRC last byte flipped (`red-square.cabx-bad-crc.png`, sha `1368b164…`): `pngSize=OK {1024,1024}`, `readPngPixel=OK [246,2,3,255]`, `readPng=OK (4194304 B)`.
  - `caBX` payload byte flipped (`red-square.cabx-bad-data.png`, sha `62564043…`): same three `OK` results.
  - IHDR CRC flipped: all three `ERR_PNG_CRC`.
  - IDAT CRC flipped: `pngSize=OK`, `readPngPixel`/`readPng` `ERR_PNG_CRC`.
  - Truncated inside `caBX` (51 B file): `pngSize=OK`, `readPngPixel`/`readPng` `ERR_PNG_TRUNCATED`.
  - One byte appended after IEND: `pngSize=OK`, `readPngPixel`/`readPng` `ERR_PNG_TRAILING`.
  - `caBX` moved after IDAT (before IEND): all three `OK`; `caBX` inserted between two IDAT chunks: `readPng` `ERR_PNG_ORDER: PNG IDAT chunks must be consecutive` (lines 185, 265-269).
- **[MEASURED] `encodePng` round-trip**: `encodePng({width:1024,height:1024,rgba})` on red-square → 596874 B, sha `18e540bf…`, deterministic (`re.equals(re2)` true), chunks `IHDR:13,IDAT:596817,IEND:0`, centre still `[246,2,3,255]`, **no `caBX`** (`encodePngPreservesCaBX false`). On apple → 1857718 B, sha `52fa10dd…`, `IHDR:13,IDAT:1857661,IEND:0`, centre `[199,9,4,255]`, no `caBX`.
- **[SOURCE] Contrast with strict decoders**: `/home/vgpnk/Projects/rosebutton-agent/eval/grade.ts:1019-1021` verifies CRC of every chunk; `/home/vgpnk/Projects/rosebuttonapk/tools/verify/verify-image.mjs:107-111,194` verifies every chunk CRC and explicitly notes unknown ancillary chunks (e.g. `caBX`) are ignored only *after* CRC check; `/home/vgpnk/Projects/rosebuttonapk/tools/selfimprove/png.mjs:9-20` documents strict all-chunk CRC as a deliberate difference from rosebuttonxxt. Hence rosebuttonxxt `readPng` tolerates a corrupted `caBX`/other ancillary CRC, while those verifiers reject it.

### 5. API / integration facts (SOURCE)
- `/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs`: only `node:zlib` dependency (line 16); exports `PngError` (41-47, `.name="PngError"`, `.code="ERR_PNG*"`), `pngSize` (116-119), `readPng` (316-322), `readPngPixel` (330-339), `encodePng` (762-784). Limits `MAX_DIMENSION=65535`, `MAX_PIXELS=33_554_432` (37-38); rejects Adam7 interlaced (132-134); supports color types 0/2/3/4/6 and listed bit depths (23-30); `readPngPixel` validates whole file but for non-palette only unfilters rows up to `y` and checks later filter bytes (`decodePixel` 693-725); `encodePng` does not call `checkDimensions`.
- `rosebutton-agent` consumer: `/home/vgpnk/Projects/rosebutton-agent/src/color/index.ts:141-150` loads `tools/png.mjs` via `loadXxtModule` (from `src/paths.ts:7,17-20`, override `RB_XXT_DIR`), calls `pngSize` then `readPngPixel` (fallback `readPng` if `readPngPixel` absent, `index.ts:483-510`); this is the headless path used by `rb_color`.
- `pngSize` is header-only (validates signature/IHDR CRC/dims/interlace field but not Adam7 rejection) and is not a substitute for `readPng` validation: corrupt/truncated post-IHDR chunks and trailing bytes were invisible to `pngSize` in every mutation above.

## Pitfalls / remaining unknowns
- **[MEASURED] Gap**: Dec-15 `red-1024.png` / blue images and sidecars are absent today; only prior recon notes and the surviving `red-square.png`/`apple.png` artifacts were available. Do not cite historical `b577172d…`/`08267942…` hashes or centres as freshly re-verified.
- **[INFERENCE]** If provenance integrity matters (detect tampered C2PA `caBX` or ancillary metadata), pair `tools/png.mjs` with an independent strict CRC walk (or the `eval/grade.ts`/`verify-image.mjs` policy); `png.mjs` itself will silently ignore a bad `caBX` CRC. All real opdomp artifacts observed have a valid `caBX` (red-square 21887 B, apple 23660 B) located directly after IHDR; tolerate it and never assume its CRC is checked by `png.mjs`.
- **[INFERENCE]** `caBX` is `~22–24 KB` in observed 1024x1024 outputs; stripping/re-encoding would drop the C2PA manifest store and break sidecar `sha256`/`bytes` matching. Preserve original bytes and hash the file as stored; use `readPng` only for pixel/format validation.
- Tool installs/updates: none (used existing fnm Node v24.23.0 and `/home/vgpnk/.local/bin/bun` 1.4.4). Scratch writes confined to `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon14/`; no sibling/substrate edits.
