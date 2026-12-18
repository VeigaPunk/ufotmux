# ShowcaseRecon03 — ytchan evidence + multi-platform showcase package layout

## Verdict
- **MEASURED** (repo `/home/vgpnk/Projects/ytchan` @ `fc16828`, clean): a full local 5-platform package (youtube/vimeo/tiktok/x/pornhub) assembles from a 3 s synthetic source in **~30 s**, **6.7 MB**, **87 files** (24 deliverables, 46 reports, 13 assets, source, manifest, SHA256SUMS, evidence), **37 SHA256SUMS entries**, and passes **15/15** independent verifier checks. No network, no paid generation, no live upload; 0 tools installed.
- **MEASURED** demo package lives at `/fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence/demo/`; assembler/verifier at `../build_package.py`, `../verify_package.py`. `media` CLI = `PYTHONPATH=/home/vgpnk/Projects/ytchan/src python3 -m trndsttr_media` (`media 0.1.0`, Python 3.14.8, ffmpeg/ffprobe n9.0.2, Chromium 155.0.8059.84).
- **SOURCE** `media release` only builds music packages (`src/trndsttr_media/release.py:329,469`); there is **no CLI command** for a multi-platform video package manifest/SHA256SUMS. Lunar's assembler exists only in git history: `git -C /home/vgpnk/Projects/ytchan show d63c1fc:work/lunar-spellcast/tmp/prod/gen_manifest.py` (manifest+SHA256SUMS) and `.../build_reports.py` (uploads-dry-run + production reports).
- **SOURCE** `docs/VERIFICATION.md:5` ("only live uploads are the two YouTube uploads") is **stale**: `docs/VERIFICATION.md:453-465` records the 2026-12-17 lunar publish wave and `evidence/ytchan-surface-proof-2026-12-17.json` records 4 more `verified_public` URLs. Trust the evidence JSONs, not that sentence.
- **INFERENCE** for the ufotmux demo: copy/adapt `gen_manifest.py` + `build_reports.py` (or the scratch pair) into demo tooling; keep `media` CLI for all media/metadata/verify/dry-run steps; emit one evidence record with `schema: "trndsttr-media/evidence/v1"`.

## Evidence records (source facts)
- **SOURCE** Lunar `evidence/lunar-spellcast-2026-12-17.json` (`schema trndsttr-media/evidence/v1`, record `lunar-spellcast`, 2026-12-17T03:35:00Z, evidence `empirically_tested`): source `lunaticspellcasting.mp4` sha256 `2c5f4ff6…`, 3,263,256,354 B, `stored_in_repo:false` (HEVC 1920x1080 rot -90, 1060.347 s); script 10 timestamps 923…1510, trim 563→910 s = 347 s, 7 cues/2 markers/7 chapters (`:44`, `:430` in VERIFICATION).
- **SOURCE** Lunar local package (`:95-100`): 5 platforms, `manifest.json` + `SHA256SUMS` **50 entries**, `sha256sums_verified:true`, `all_local_verified:true`; videos 1920x1080 (youtube/vimeo/pornhub byte-identical, 323,024,579 B) and 1080x1920 (tiktok/x, 716,025,555 B) + X 720x1280 fallback 315,201,712 B; 4 direct edit manifests + X borrowed tiktok manifest; 5 covers (4 synthetic sidecars; Pornhub 640x360 frame thumb no sidecar); 5 metadata JSON (4 `synthetic_media` declared, Pornhub null); 15 dry-runs = 11 `dry_run`/4 `unavailable`, 0 live (`:820-829`); verification **21/21 checks**, hashes 50/50, tests 593 passed/2 skipped/323 subtests/22.0 s (`:848-865`); loudness −22.9 LUFS/LRA 22.4/TP −1.8 dBFS.
- **SOURCE** Surface proof `evidence/ytchan-surface-proof-2026-12-17.json` (record `ytchan-surface-proof`, 2026-12-17T23:20:18Z, scratch `/fast/scratch/ytchan-surface-proof-20261217` — **MEASURED** absent now): 8 s source landscape 3,279,313 B sha `6b2fab…`, portrait 3,141,599 B sha `fd26d8…`, audio 48k/24-bit stereo 2,304,102 B sha `1405fd…`, background 1024x1024 sha `d1996c…` (gpt-image-2.6-flare); deliverables yt/vimeo 3,279,313 B sha `6de3d8…`, tiktok/x 3,141,599 B sha `04b6b3…`, pornhub 16,004,936 B, spotify FLAC 1,354,840 B + 3000x3000 cover.
- **SOURCE** Surface proof outcome (`:445-824`): 6 mapped surfaces (youtube,vimeo,tiktok,x,pornhub,spotify), 18 m_flash lanes (6 deliverable + 6 publish + 6 verify), 4 `verified_public` public URLs (YouTube `gXLuuoF0KFk`, Vimeo `1256328712`, TikTok `7720414637006671125`, X `2133701454997413942`), Pornhub/Spotify `operator_required`, all 4 published via real browser UI (no native API publish), 2 GitHub Pages session exports (1,793,312 B sha `2e3d6c…`; 4,023,892 B sha `76d24f…`). Every platform record carries `synthetic_media` field/value/surface; Vimeo=`web` operator-required, Pornhub=`web`, Spotify=`none` manual AI credits.
- **SOURCE** `docs/VERIFICATION.md:7-16` mandates `TMPDIR` under scratch (never host `/tmp`); `:37-72` gives integration-test commands (not run here — read-only lane; docs record 593 passed on 2026-12-17).

## Package layout (MEASURED demo; mirrors lunar gen_manifest.py)
```
demo/
  source/demo-source.mp4                     # excluded from SHA256SUMS
  assets/{timeline.json,style.json,sfx/sfx.json,sfx/tick.wav,vfx/overlay.png,
          background.png,background.png.generation.json,chapters.json,tags-<p>.json}  # 13 files
  deliverables/<p>/video/demo-<p>.mp4(+.mp4.manifest.json)    # p=youtube,vimeo,tiktok,x,pornhub
  deliverables/<p>/cover/<p>-cover.jpg(+.generation.json)     # 4 platforms; pornhub-thumb-640x360.jpg no sidecar
  deliverables/<p>/metadata/<p>.metadata.json
  reports/<p>/{ffprobe.json,verify.json,loudness.json,upload-api-dryrun.json,
               upload-webbridge-attach-dryrun.json,upload-agent-browser-attach-dryrun.json,
               edit.stdout.json,metadata.stdout.json[,compose.stdout.json,poster.png]}
  reports/uploads-dry-run.json
  manifest.json                              # kind=ufotmux-showcase-manifest (lunar: lunar-production-manifest)
  SHA256SUMS                                 # 37 entries: 24 deliverables + 13 assets; sorted "<sha>  <relpath>"
  evidence/ufotmux-showcase-2026-12-18.json  # schema trndsttr-media/evidence/v1
```
- **MEASURED** per-platform outputs: youtube/vimeo/pornhub 1920x1080 571,334 B sha `c75339b1…` (identical encode plan); tiktok/x 1080x1920 1,719,630 B sha `a67893ba…`; every video 3.0 s h264 yuv420p + AAC 48 kHz stereo. Covers: youtube 3840x2160 161,230 B; vimeo 1920x1080 54,944 B; tiktok/x 1080x1920 53,662 B (identical bytes); pornhub 640x360 15,269 B. Total deliverables **5,500,023 B**.
- **MEASURED** manifests: 5 `media-edit` manifests, each 14 checks, 0 failed; skips match profile unknowns — tiktok `audio_codec`, x `max_bytes`/`max_duration`, pornhub `video_codec`/`audio_codec`/`max_duration`, youtube/vimeo none. `media verify --json` = 7 checks each, all `ok:true` (skipped entries have `ok:true, skipped:true`). Metadata: 4–3 checks all ok, 2 chapters, 4 tags; disclosure fields youtube `status.containsSyntheticMedia`(api), vimeo `Includes AI-generated content that appears real`(web), tiktok `post_info.is_aigc`(api), x `made_with_ai`(api), pornhub `null`.

## Assembly commands (MEASURED; run from demo root, never write into ytchan)
```sh
export TMPDIR=/fast/scratch/ufotmux/recon-tmp/03-ytchan-evidence/demo/tmp
export PYTHONPATH=/home/vgpnk/Projects/ytchan/src; M="python3 -m trndsttr_media"
# 1 source + timeline (MEASURED 491,560 B, 3.0 s, 360x640)
ffmpeg -v error -y -f lavfi -i testsrc2=size=360x640:rate=30:duration=3 -f lavfi -i sine=frequency=440:sample_rate=48000:duration=3 -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 48000 -ac 2 -shortest source/demo-source.mp4
$M timeline "000 intro 001 middle 002 003" --out assets/timeline.json --overwrite --json
# 2 edit: 1.16-1.53 s each; --overwrite only on edit/metadata/timeline (compose has no --overwrite)
$M edit source/demo-source.mp4 --platform tiktok --timeline assets/timeline.json --style assets/style.json --sfx assets/sfx/sfx.json --frame portrait --fit contain --out deliverables/tiktok/video/demo-tiktok.mp4 --poster-at 1 --poster-out reports/tiktok/poster.png
$M edit source/demo-source.mp4 --platform x --timeline assets/timeline.json --style assets/style.json --sfx assets/sfx/sfx.json --frame portrait --fit contain --out deliverables/x/video/demo-x.mp4
for p in youtube vimeo pornhub; do $M edit deliverables/tiktok/video/demo-tiktok.mp4 --platform "$p" --frame landscape --fit cover --crop 0:180:1080:608 --out "deliverables/$p/video/demo-$p.mp4"; done
# 3 covers (0.88-1.41 s each): bg 1920x1080 gradients + honest local-ffmpeg generation sidecar (synthetic:true), then compose
ffmpeg -v error -y -f lavfi -i gradients=s=1920x1080:d=0.1 -frames:v 1 assets/background.png
# write assets/background.png.generation.json: schema_version=1, kind=image, provider=local-ffmpeg, model=gradients,
#   output{name,sha256,bytes,width,height}, synthetic=true  (compose verifies output.sha256 == file sha)
for p in youtube vimeo tiktok x; do $M compose cover --background assets/background.png --title "UFOTMUX SHOWCASE" --subtitle "ufotmux x ytchan" --template title-band --platform "$p" --out "deliverables/$p/cover/$p-cover.jpg"; done
ffmpeg -v error -y -ss 1.5 -i deliverables/pornhub/video/demo-pornhub.mp4 -frames:v 1 -vf scale=640:360:flags=lanczos -q:v 2 deliverables/pornhub/cover/pornhub-thumb-640x360.jpg
# 4 metadata (titles <= limits yt100/vimeo128/x280/tiktok2200/pornhub65; chapters strictly increasing < duration)
for p in youtube vimeo tiktok x; do $M metadata "deliverables/$p/video/demo-$p.mp4" --platform "$p" --title "$TITLE" --description "$DESC" --tags "assets/tags-$p.json" --chapters assets/chapters.json --generated "deliverables/$p/cover/$p-cover.jpg.generation.json" --out "deliverables/$p/metadata/$p.metadata.json"; done
$M metadata deliverables/pornhub/video/demo-pornhub.mp4 --platform pornhub --title "UFOTMUX SHOWCASE 3s" --description "$DESC" --tags assets/tags-pornhub.json --chapters assets/chapters.json --out deliverables/pornhub/metadata/pornhub.metadata.json
# 5 reports per platform
for p in youtube vimeo tiktok x pornhub; do
  $M probe "deliverables/$p/video/demo-$p.mp4" --json > "reports/$p/ffprobe.json"
  $M verify "deliverables/$p/video/demo-$p.mp4" --platform "$p" --json > "reports/$p/verify.json"
  $M loudness "deliverables/$p/video/demo-$p.mp4" --json > "reports/$p/loudness.json"
done
```
- **MEASURED** upload dry-runs (15 files, 7.15 s): wrap each raw stdout into `reports/<p>/upload-*-dryrun.json` as `{kind:"media-upload-dryrun",schema_version:1,platform,surface,dry_run:true,executed:false,exit_code,result}`. API: `env -u YOUTUBE_ACCESS_TOKEN -u VIMEO_ACCESS_TOKEN $M upload api --platform <p> --file <video> --title "$TITLE" [--privacy private|nobody] --metadata-file <meta> [--synthetic-media true] --ack-disclosure`. Browser: `$M upload webbridge attach ...` / `agent-browser attach --platform <p> --file <video> --metadata-file <meta> --ack-disclosure`; **never** pass `--execute`/`--yes`. Outcome: API youtube/tiktok/x/pornhub exit 3 `unavailable`, vimeo exit 0 `dry_run`; all 10 browser attach exit 0 `dry_run` (14 entries have an operator step).
- **MEASURED** assembly: `python3 ../build_package.py` writes `reports/uploads-dry-run.json`, `manifest.json`, `SHA256SUMS`, `evidence/...json` and prints `ok:true, problems:[], summary.all_checks_ok:true`; `python3 ../verify_package.py` prints **15/15 passed**; `(cd demo && sha256sum -c SHA256SUMS)` → **37/37 OK**; timeline CLI rerun JSON-equal; 61 JSON files parse; no absolute/host paths in manifest/evidence.
- **SOURCE** manifest schema keys (lunar `gen_manifest.py:311-334`): `kind`, `schema_version:1`, `generated_at`, `root`, `paths_relative_to`, `source_clip{name,sha256,bytes,trim}`, `timeline{relative_path,sha256}`, `platforms.<p>.{video,cover,metadata,reports,uploads}`, `assets[]`, `reports`, `summary{platforms,videos,videos_verified,covers,metadata,synthetic_declared_platforms,synthetic_null_platforms,assets,total_deliverable_bytes,all_checks_ok,problems}`, `evidence{manifest,verification}`. SHA256SUMS writer `gen_manifest.py:337-345`: all non-hidden `deliverables/**` + listed assets, sorted `sha256  relpath`.
- **SOURCE** evidence JSON required common keys (`lunar…json:1-8,95,820,848,880-921`; `surface-proof…json:1-8,445,490,776,798,826-843`): `schema:"trndsttr-media/evidence/v1"`, `record`, `date`, `generated_at`, `title`, `evidence:"empirically_tested"`, `environment`, `source`, `deliverables`, `uploads`, `verification`, `limitations`, `not_claimed`, `artifacts`, `tool_installs:[]`; optional `scratch_root`, `method`, `platforms`, `publish_results`, `verification_results`, `session_exports`, `wave_summary`. Paths relative only; no host paths/credentials (lunar `evidence_sanitization`).

## Pitfalls / expected outcomes
- **MEASURED** metadata `--generated` requires `schema_version:1` + bool `synthetic` + `output.name` (`media.py:1195`), so a `media-edit` manifest (no `synthetic`) cannot be passed; it consumes cover/generation sidecars. Compose inherits `synthetic:true` only when the background sidecar's `output.sha256` matches (`compose.py:328-334`), and writes `provider: local-compose` sidecar with `synthetic` (`compose.py:403,425`).
- **MEASURED** YouTube API dry-run with token unset exits 3 `unavailable` before any plan; Vimeo API dry-run exits 0 with planned `requests`; `webbridge`/`agent-browser` **attach** dry-runs exit 0 without touching daemon/browser, but `status`/`inspect` are live (avoid).
- **SOURCE** profile skips are real (unknown constraint ⇒ `skipped:true`, not failed): tiktok audio codec, x max bytes/duration, pornhub codec/duration; title limits youtube 100 / vimeo 128 / tiktok 2200 / x 280 / pornhub 65; only youtube enforces joined-tags ≤500 chars; chapters must be strictly increasing and `< duration`.
- **SOURCE** Pornhub cover target 640x360 and profile requires a frame from the video; no sidecar ⇒ metadata `synthetic_media:null` (passing a generated manifest yields the web self-declaration instead). X profile has null max; lunar's 1080x1920 716 MB exceeded the common 512 MB post default → 720x1280 fallback; X web composer has no separate cover control.
- **MEASURED/SOURCE** landscape youtube/vimeo/pornhub renders are byte-identical; tiktok/x can be byte-identical when same plan — do not expect distinct hashes. `media compose` refuses overwrite (rm cover/sidecar or use new dir); `media edit/metadata/timeline` have `--overwrite`.
- **SOURCE** path-convention mismatch: lunar `manifest.json` uses package-root relative paths (`deliverables/<p>/...`), while lunar evidence JSON records deliverable `relative_path` relative to `deliverables/` plus `workdir_relative: out/lunar-spellcast/deliverables/`. Normalize (recommended: package-root relative everywhere) before cross-checking; `SHA256SUMS` excludes `manifest.json`, `reports/`, `source/`, `evidence/`, and (in our demo) includes assets/timeline.
- **SOURCE** Spotify is distributor-only (`platforms/spotify.json` music.role=distributor): no public audio upload; `media release --source DIR --platform spotify --out DIR` builds FLAC/3000x3000 cover/`release.csv`/`SHA256SUMS`; `media upload api --platform spotify` → exit 3 `unavailable`; web/android → exit 3 `operator_required`.
- **MEASURED** Chromium compose is offline by construction (`--host-resolver-rules=MAP * ~NOTFOUND --proxy-server=127.0.0.1:9`), 0.88–1.41 s/cover; scratch demo needed no tmux socket and no network.

## Remaining unknowns
- **INFERENCE** no checked-in script generates `reports/verification.json` or `reports/production.json` for the lunar package; `build_reports.py` writes `production.json`+`uploads-dry-run.json`, and the verifier script that produced `reports/verification.json` is not in `d63c1fc`. For the showcase, own the verifier (`verify_package.py` pattern) or port a small script into demo tooling.
- **UNKNOWN** whether the team wants `manifest.json` and `evidence/*.json` included in `SHA256SUMS` (lunar convention omits them; demo follows lunar).
- **UNKNOWN** live publish tab/session state from 2026-12-17 is no longer inspectable; surface-proof scratch root is absent and lunar source is not stored in repo, so any demo rebuild needs its own source/scratch. Full pytest suite was not run in this read-only lane.
