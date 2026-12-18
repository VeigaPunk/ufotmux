# ShowcaseRecon01 — ytchan `media timeline` / `media edit` pipeline

All paths relative to `/home/vgpnk/Projects/ytchan` unless noted.
Scratch artifacts: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon01/` (`src.mp4`, `style/`, `sfx/`, `out/`).
Invocation (MEASURED; no `media` binary on PATH): `PYTHONPATH=/home/vgpnk/Projects/ytchan/src python3 -m trndsttr_media {timeline,edit}`. Entry point in `pyproject.toml` `[project.scripts] media = "trndsttr_media.cli:main"`. Host ffmpeg/ffprobe n9.0.2 with libfreetype (`ffmpeg -version`).

## CLI (MEASURED `--help` / SOURCE cli.py:226-262,398-431)
- `media timeline SCRIPT [--clip-end SECONDS] [--include-unlabeled-chapters] [--out FILE] [--overwrite] [--json]` -> prints JSON; `--out` writes atomically and refuses existing file without `--overwrite` (exit 2).
- `media edit INPUT --platform PLATFORM --out FILE [--timeline FILE] [--style FILE] [--sfx FILE] [--crop X:Y:W:H] [--frame landscape|portrait|square] [--fit contain|cover|stretch] [--clip START:DURATION] [--poster-at SEC] [--poster-out PNG] [--overwrite] [--ffmpeg BIN] [--ffprobe BIN]` -> writes `FILE` + `FILE.manifest.json` (kind `media-edit`, `schema_version:1`, `evidence:"empirically_tested"`); optional poster PNG.
- `--style` requires `--timeline` (MEASURED exit 2: `media: error: --style requires --timeline`); `--poster-out` requires `--poster-at`; INPUT == OUT rejected; all failures exit 2 (validation) or 1 (ffmpeg / verification).

## `media-timeline` schema (SOURCE timeline.py:101-334,340-422; MEASURED out/timeline.json)
- `parse_script` grammar: whitespace tokens; timestamps are compact 3–4 digits `[M]M:SS` (4-digit is minutes, never hours; seconds 00–59) or explicit `MM:SS`/`HH:MM:SS`; 5+ digit numeric tokens -> `invalid_timestamp`; timestamps strict increasing; one/two-digit numbers are label words.
- First timestamp = trim start; final timestamp with no following words = end sentinel; otherwise `--clip-end SECONDS` (must equal sentinel if both; conflict/`missing_end_boundary` exit 2). Text before first timestamp -> `text_before_first_timestamp`.
- Labeled spans -> `cues[]` (`slug = slugify(label)` = lowercase ASCII `[a-z0-9-]`, duplicate suffix `-2`, `-3`); interior unlabeled -> `markers[]` (`slug = unlabeled-<raw>`, `reason:"unlabeled"`); timestamp inventory includes end sentinel (`role:"end"`).
- `chapters[]` from cues (plus `Untitled MM:SS` for markers with `--include-unlabeled-chapters`); first must be `00:00` (else `chapters_must_start_at_zero`, exit 2), strictly increasing, `< duration` (media.py:1166).
- Output document: `kind`, `schema_version`, `source`, `trim{source_start_seconds,source_end_seconds,duration_seconds,source_start_time,source_end_time,duration_time}`, `timestamps[]{index,raw,source_time,source_seconds,relative_time,relative_seconds,role}`, `cues[]{index,timestamp_index,raw_timestamp,source_time,source_seconds,relative_time,relative_seconds,end_source_seconds,end_relative_seconds,duration_seconds,slug,label}`, `markers[]{same minus label, plus reason}`, `chapters[]{time,title}`, `checks[]`.
- `validate_timeline` requires: `kind=="media-timeline"`, `schema_version==1`, consistent `trim` (end-start == duration >0), non-empty `cues` with unique non-empty `slug`, non-empty `raw_timestamp`, strictly increasing `relative_seconds >= 0`, end via `end_relative_seconds` or positive `duration_seconds`, end <= duration; optional `markers[]`/`timestamps[]` with required `raw`/`raw_timestamp` and `relative_seconds >= 0`; `chapters` mandatory (validated). No extra-field ban on timeline.

## `media-style` schema (SOURCE edit.py:165-300; MEASURED style/style.json)
Required: `kind:"media-style"`, `schema_version:1`, `font` (TTF path; relative to the style JSON dir or absolute; must exist/be a file).
Optional defaults: `font_size` 48 (int >=1), `fg` `#ffffff`, `bg` `#070506`, `box_alpha` 0.62 (0..1), `border` `#f07dec`, `border_width` 3 (int >=0), `shadow` `#000000`, `caption_y` 0.34 (0..1, fraction of output height), `display_seconds` 1.8 (>0), `fade_seconds` 0.18 (>=0). Colors must be `#rrggbb` (lowercased).
- `captions` (default `{}`): object keyed by cue slug, marker slug, or raw timestamp present in timeline (unknown key = exit 2); entry required `text` (non-empty string); optional `accent` `#rrggbb`, `display_seconds` >0, `flash{color,alpha,seconds}` where all three flash keys are required (`alpha` 0..1, `seconds` >0).
- `overlays` (default `[]`): each required `file` (exists, relative to style JSON dir), `at` >=0, `duration` >0, `width` int >=1, `x` `"center"` or int px, `y` int >=0; optional `alpha` 0..1 default 1.0.
- Resolution (`_timeline_anchors`/`resolve_caption_schedule`, edit.py:379-460): anchors are cues, markers, and raw timestamps; key lookup tries slug then raw timestamp; duplicate matched key error; caption start >= effective duration (or <0) skipped; `end = min(start + display_seconds, duration)`; `fade = min(fade_seconds, (end-start)/2)`; caption `accent` defaults to style `border`. Known keys with no emitted caption land in manifest `decisions.style.unused_caption_keys` (edit.py:913).
- Overlays with `at >= effective` skipped (`decisions.style.skipped_overlays`); otherwise span clamped to `min(duration, effective-at)`.

## `media-sfx` schema (SOURCE edit.py:308-377; MEASURED sfx/sfx.json)
Required: `kind:"media-sfx"`, `schema_version:1`, `tracks` (list). `source_gain_db` number default 0. Each track requires `file` (exists, relative to sfx JSON dir) and `at` >=0; optional `duration` >0, `gain_db` number default 0, `label` string. Every referenced file must exist at validation. Tracks with `at >= effective` skipped (`decisions.sfx.skipped_tracks`); input index assigned after active overlays (edit.py:846).

## FFmpeg/filter behavior (SOURCE edit.py:465-691; MEASURED manifest `command.filtergraph`/`argv`)
- One pass: `-hide_banner -nostdin -nostats -v error -y [-ss start] -i INPUT` + per active overlay `-loop 1 -framerate 30 -t span -i OVERLAY` + per active track `-i TRACK` + `-/filter_complex GRAPHFILE` (not `-filter_complex_script`) + `-map [vout] -map [aout] -t DURATION -c:v libx264 -pix_fmt yuv420p -color_range tv -crf 20 -preset medium -c:a aac -b:a 192k -ar 48000 -ac 2 -map_metadata 0 -movflags +faststart -f mp4|mov OUT`.
- Window: `--clip START:DURATION` overrides timeline trim (`window_source:"clip"`); else timeline trim; else whole input (requires known duration). Effective duration = min(requested, input_duration-start).
- Video base: `[0:v][crop=W:H:X:Y,]scale=out_range=tv,<geometry>[vbase]`; geometry (media.py:688): contain `scale=W:H:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=W:H:(ow-iw)/2:(oh-ih)/2,setsar=1`; cover `scale=W:H:force_original_aspect_ratio=increase,crop=W:H,setsar=1`; stretch `scale=W:H,setsar=1`.
- Overlays: `[N:v]scale=width:-2,format=rgba,colorchannelmixer=aa=ALPHA[,fade in/out when fade_seconds>0],setpts=PTS+at/TB[ovN]` then `overlay=x=(W-w)/2|px:y=Y:enable='between(t,at,at+span)'`.
- Flash (per caption): `color=c=0xRRGGBB:s=WxH:r=30:d=seconds,format=rgba,colorchannelmixer=aa=ALPHA[,fade in / fade out],setpts=PTS+start/TB[flashN]` + overlay with `enable='between(t,start,start+span)'`; seconds clamped to `duration-start`; fade_in = min(fade_seconds, span/2), fade_out = span-fade_in.
- Captions: `drawtext=fontfile=...:textfile=caption-N.txt:expansion=none:fontsize=F:fontcolor=0xRRGGBB:box=1:boxcolor=bg@alpha:boxborderw=max(8,font_size//3):borderw=B:bordercolor=accent:shadowx=3:shadowy=3:shadowcolor=shadow:x=(w-text_w)/2:y=h*caption_y+padding:alpha='<4-branch fade expr>'|alpha=1:enable='between(t,start,end)'`. Caption text lives in temp files, never in the graph (`expansion=none`), so `%`, `:`, quotes are safe; paths use two-level filter escaping (`_escape_filter_value`).
- Audio: bed from `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=0:D,asetpts=PTS-STARTPTS[,volume=source_gain_db dB],apad=whole_dur=D,atrim=0:D[bed]` or `anullsrc=r=48000:cl=stereo,atrim=0:D,asetpts=PTS-STARTPTS[bed]` when source silent. Each SFX: `[N:a]aformat=..., [atrim=0:min(duration,D)],asetpts=PTS-STARTPTS[,volume=gain_db dB][,adelay=round(at*1000):all=1],atrim=0:D[tK]`. Mix: `amix=inputs=N:duration=first:dropout_transition=0:normalize=0,atrim=0:D,alimiter=limit=0.891:attack=5:release=50:level=false:latency=true[aout]` (alimiter also applied to bed-only). Output AAC 192 kb/s 48 kHz stereo.
- Checks before writing manifest (edit.py:923-994; MEASURED): `dimensions`, `planned_video_codec` (h264), `planned_audio_codec` (aac), `duration` within 0.1s, `audio_stream`, `audio_sample_rate` 48000, `audio_channels` 2, plus `verify_probe` (`container`, `video_codec`, `pix_fmt` yuv420p, `audio_codec` if documented, `max_bytes`, `max_duration`; undocumented marked `skipped:true`). Any failure returns exit 1 and writes no manifest/output.

## Host TTF fonts (MEASURED `fc-list : file | grep -i '\.ttf' | wc -l` = 904)
Verified usable:
- `/usr/share/fonts/TTF/DejaVuSans-Bold.ttf` (used in verified example)
- `/usr/share/fonts/TTF/JetBrainsMonoNLNerdFontMono-Bold.ttf` (used by tests/test_edit.py `FONT`)
- `/usr/share/fonts/noto/NotoSans-Bold.ttf`
Also present: `/usr/share/fonts/TTF/DejaVuSans.ttf`, `/usr/share/fonts/TTF/IBMPlexSans-{Bold,Medium,Light}.ttf`, Noto families under `/usr/share/fonts/noto/`.

## Minimal verified example (MEASURED)
Scratch `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon01/`:
1. `ffmpeg -v error -y -f lavfi -i "testsrc2=size=640x360:rate=30:duration=6" -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=6" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest src.mp4`
2. `... timeline "000 first cue 002 003 second cue 005" --out out/timeline.json --overwrite` -> trim 0..5s, 2 cues (`first-cue` 0–2, `second-cue` 3–5), 1 marker (`unlabeled-002` 2–3), chapters 00:00/00:03, 4 timestamps.
3. Style JSON (font DejaVuSans-Bold, caption `first-cue` with flash `#a3f9fd` alpha 0.32 0.3s, `second-cue`, overlay `corner.png` at 0.5s + out-of-window at 99s), SFX JSON (`source_gain_db:-6.0`, `beep.wav` at 3.0s duration 0.3 gain -3 dB + out-of-window at 99s).
4. `... edit src.mp4 --platform tiktok --out out/edited.mp4 --timeline out/timeline.json --style style/style.json --sfx sfx/sfx.json --frame square --fit contain --poster-at 0.5 --poster-out out/poster.png --overwrite` -> exit 0 in ~1.5s total; output 1080x1080 h264 yuv420p + aac 48 kHz stereo, duration 5.0s, 1,381,396 bytes; 14 checks all `ok:true` (`audio_codec` skipped: tiktok `audio_codecs: []` undocumented); manifest records filtergraph/argv/decisions; out-of-window overlay/track listed in `skipped_overlays`/`skipped_tracks`; `--clip 1:2` rerun verified `window_source:"clip"` and `second-cue` skipped/unused.

## Pitfalls (observed/source-backed)
- `media` is not installed on PATH; use `PYTHONPATH=.../ytchan/src python3 -m trndsttr_media`.
- Timeline with first span unlabeled fails `chapters_must_start_at_zero` unless `--include-unlabeled-chapters` (MEASURED exit 2).
- `--clip` changes input window only; it does NOT rebase timeline cue/overlay/SFX times (MEASURED: `--clip 1:2` keeps `first-cue` at output 0.0–1.2s and drops `second-cue` at 3s as unused).
- Platform gate uses `platforms/<id>.json` `accepted_containers` intersected with `{mp4,mov}`; `.m4v` maps to mp4; `spotify` rejects all video (`use one of none`, exit 2) due to `music.role == "distributor"`. TikTok enforce `max_duration_seconds` 600 and `max_bytes` 4e9.
- Style/SFX/overlay paths resolve relative to their own JSON file's directory, not cwd; absolute paths allowed.
- Captions at/after effective duration are validated then silently skipped and reported in `unused_caption_keys`; overlays/tracks at/after duration listed as skipped.
- Chapters are validated/counted only; `media edit` does not embed chapter metadata.
- Verification failure (e.g. duration drift >0.1s) exits 1 with no manifest and prints `media: error: edited output failed verification; no manifest written`.
