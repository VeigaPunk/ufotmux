# Showcase — ytchan (trndsttr-media) timeline & edit demonstration (instance 13)

Instance #13 axis: build the UFO showcase demonstration video from 1920×1080
slides/screenshots through the `trndsttr-media` pipeline from source
(`PYTHONPATH=/home/vgpnk/Projects/ytchan/src python3 -m trndsttr_media`), covering
the media timeline script, media-style captions/flash/overlays, synthesized WAV
SFX tracks, `media edit` with poster extraction, and output verification.

## Axes (named, measured)

1. **Source media** — six 1920×1080 slides rendered deterministically from real
   ufotmux evidence (`out/verify-all.json`, `out/showcase/cli/*.json`, docs/recon)
   plus the live hatch-wall screenshot (`out/showcase/wall/wall-full.png`, 3440×1440;
   input sha256 `9780bf0b…` recorded in `evidence.json` and frozen inside the package
   as `source/screenshots/wall-source-3440x1440.png`). The rightmost tiled window is
   the hatch wall (`+2578+26`, 848×1400), cropped to
   `source/screenshots/wall-panel-848x1400.png` and resized 582×960 onto the
   1920×1080 slide (`source/screenshots/wall-1920x1080.png`).
2. **Timeline script → `media-timeline`** — 6 cues, 1 marker, 6 chapters, trim 0→12 s.
3. **Media style** — 7 captions (accent borders), 5 full-frame flashes, 2 RGBA overlays.
4. **Media SFX** — 7 tracks across 4 synthesized WAV files (48 kHz stereo PCM16) over a
   12 s ambient source bed with `source_gain_db: -4.0`.
5. **`media edit`** — one FFmpeg pass, timeline trim, caption/flash/overlay compositing,
   SFX mix (`amix normalize=0` + limiter), poster extraction at 10.5 s, manifest.
6. **Verification** — `media verify --platform youtube`, `media probe --json`,
   `media loudness --json`, poster/frame match, audio/luma deltas, package manifest
   and `SHA256SUMS`, plus the independent Bun verifier.

## Reproduce

```sh
cd /home/vgpnk/Projects/ufotmux/.tower/showcase-wt/inst-13
python3 scripts/showcase-ytchan-edit.py            # -> out/showcase/ytchan-edit
bun scripts/verify-ytchan-edit.ts --root out/showcase/ytchan-edit --json
```

The builder reads the ytchan source read-only (no bytecode written:
`PYTHONDONTWRITEBYTECODE=1`) and never modifies sibling repositories. The shared
copy of the artifact package lives at
`/home/vgpnk/Projects/ufotmux/out/showcase/ytchan-edit/`.

## Pipeline artifacts (measured)

| Stage | File | Observed |
| --- | --- | --- |
| script | `assets/script.txt` | `000 title 002 tmux-gating 004 dualsense-spatial 006 image-and-autoresearch 008 ytchan-pipeline 010 live-wall 011 012` |
| timeline | `assets/timeline.json` | trim 0..12 s (12 s), 6 cues (2 s each; `live-wall` 10..11 s), 1 marker raw `011`, 6 chapters, checks ok |
| style | `assets/style.json` | 7 captions (`title`, `tmux-gating`, `dualsense-spatial`, `image-and-autoresearch`, `ytchan-pipeline`, `live-wall`, `011`), 5 flashes (alpha 0.20–0.28, 0.22–0.25 s), 2 overlays (`badge-demo` at 0.35 s, `badge-live` at 10.1 s) |
| sfx | `assets/sfx.json` + 4 WAVs | 7 tracks: whoosh 0.05 s, chime ×4 at 2/4/6/8 s, impact 10.05 s (trimmed 2.2→1.6 s), pop 11.0 s; source gain −4 dB; 0 skipped tracks |
| source | `source/demo-source.mp4` | 1920×1080 30 fps h264 yuv420p + AAC 48 kHz stereo, 12.000 s, 360 frames (6×60-frame zoompan clips concatenated) |
| edit | `deliverables/ytchan-showcase-edit.mp4` | 12.000 s, 360 frames, 1920×1080 h264 High yuv420p 30/1, AAC LC 48 kHz stereo, 4,511,998 bytes |
| poster | `deliverables/poster.png` | 1920×1080 PNG extracted at 10.5 s, sha256 `f5d3adc9…` |
| edit manifest | `deliverables/ytchan-showcase-edit.mp4.manifest.json` | 14/14 checks ok, all 7 SFX tracks active, 2 overlays active, poster {at 10.5, 1920×1080} |
| reports | `reports/{timeline.stdout,edit,verify,probe,loudness}.json` | verify ok (7/7), probe 12.0 s, loudness kind `media-loudness` |
| package | `manifest.json`, `SHA256SUMS`, `evidence.json` | 31 artifacts hashed with sha256 + bytes; `sha256sum -c SHA256SUMS` 32/32 hashes OK |

Output sha256: `bea124e40539106bb79f64db6f352ae3bc9a7c788c966f7b1df7b4f918c77354`.

## Verification results (observed)

- `media timeline`: exit 0; `checks: [trim ok "source 00:00..00:12 = 00:12 (12s)", chapters ok "6 chapters start at 00:00 and strictly increase (last 00:10)"]`.
- `media edit`: exit 0; manifest checks 14/14 (dimensions, planned codecs, duration,
  audio_stream, audio_sample_rate 48000, audio_channels 2, video_stream, container,
  video_codec, pix_fmt, audio_codec, max_bytes, max_duration, poster extraction);
  `decisions.style.unused_caption_keys=[]`, `skipped_overlays=[]`, `skipped_tracks=[]`.
- `media verify --platform youtube --json`: `ok: true`, 7/7 checks
  (`video_stream`, `container`, `video_codec`, `pix_fmt`, `audio_codec`, `max_bytes`, `max_duration`).
- `media probe --json`: video `h264 1920x1080 yuv420p r_frame_rate 30/1`, audio
  `aac 48000 Hz 2ch`, format duration `12.0` s; `-count_frames` = 360.
- `media loudness --json`: integrated `-22.5` LUFS, true peak `-6.4` dBFS, LRA `4.8` LU.
- Poster: 1920×1080, `YAVG=39.5627` (non-blank); re-extracted frame at 10.5 s from the
  encoded mp4 vs `poster.png` `psnr average: inf` (byte-identical frame).
- Flash evidence: frame YAVG at 0.03 s (title flash active) = `47.51` vs `39.66` at 0.60 s.
- SFX evidence: mean volume chime window 2.05–2.55 s = `-22.8 dB` vs bed-only window
  3.00–3.50 s = `-25.6 dB`; impact window 10.10–10.60 s = `-17.4 dB`.
- `sha256sum -c SHA256SUMS`: 32/32 hashes OK (31 artifacts + `manifest.json`; `SHA256SUMS`
  itself excluded, 34 lines including header and blank line).
- Rebuild determinism: building twice, the second run consuming the first run's frozen
  `wall-source-3440x1440.png`, produced byte-identical slides, WAVs, source mp4, edit mp4,
  poster, verify/probe/loudness reports and edit manifest; only `evidence.json` differed
  because it records the `--wall` path string.
- `bun scripts/verify-ytchan-edit.ts --root out/showcase/ytchan-edit --json`: exit 0,
  `15 passed, 0 failed` on both the worktree package and the shared
  `/home/vgpnk/Projects/ufotmux/out/showcase/ytchan-edit` copy. Key measured details:
  `output-probe: 1920x1080 h264 yuv420p 30/1 (avg 30/1) aac 48000/2 dur=12.000s timeline=12.000s delta=0.000s bytes=4511998`;
  `decode: ffmpeg -v error decode exit=0 stderr_bytes=0`;
  `edit-manifest: checks=14/14 ok ... poster_at=10.5s poster=1920x1080 poster_sha_match=true`;
  `poster-image: PNG 1920x1080 YAVG=39.563 YMIN=16.000 YMAX=235.000 range=219.000`;
  `poster-match: poster_at=10.5s mae=0.0000 (require <12)`;
  `package-manifest: artifacts=31 verified=31/31`; `sha256sums: entries=32 verified=32/32`.
  The verifier rejected 3 independent scratch mutations with exit 1 (wrong duration:
  `output-probe` delta `1.000s`; bad manifest hash: `package-manifest` `sha256=fd01... expected=0d01...`;
  blank poster: `poster-image range=0.000` + `poster-match mae=126.4916`) and exits 2 on
  missing root / unknown flags.

## Recon lanes & lead (showcase mission)

- Recon wave: 2 read-only `ufo-scout-m_flash` lanes.
  - Lane A — trndsttr-media timeline/edit schema + empirical probes:
    `/fast/scratch/ufotmux/instances/inst-13/recon/lane-a-edit-schema.md`.
  - Lane B — slide facts + wall crop analysis:
    `/fast/scratch/ufotmux/instances/inst-13/recon/lane-b-slide-content.md`.
- Tower lead: 1 `mflash-lead` owning `scripts/verify-ytchan-edit.ts`; 0 nested `m_ast`.

## Limits

- No live publishing/uploads: local `media verify` and dry structural checks only.
- No paid image/video generation: slides, badges and WAVs are synthesized deterministically
  from measured repository evidence; AMR was not called.
- The wall screenshot is derived from the shared `out/showcase/wall/wall-full.png`
  capture (3440×1440, 2026-12-18 19:00:01, sha256 `9780bf0b…`); it is a point-in-time
  snapshot, frozen inside the package for reproducibility.
- `media edit` captions are anchored to timeline cues/markers; the marker caption uses
  raw key `011` because unlabeled markers have slug `unlabeled-011`.
- ytchan is read-only here; recon lane A measured that `--poster-out` equal to INPUT is not
  guarded and with `--overwrite` replaces the input with a PNG (this package passes distinct
  paths), and that timeline timestamps are whole-second only.
- The slide deck's live-wall stat values (`18 missions`, `runners 18/1056`, `hatch(open)`,
  `6×3`) are read from the frozen capture's panel; later wall captures can change.
