# ShowcaseRecon04 — ytchan source synthesis + Hyprland screenshots

Scope: empirical probe only; scratch `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon04/`.
No sibling repo edited, no packages installed, no tmux server touched.

## Host / toolchain (MEASURED)
- `ffmpeg -version` → FFmpeg n9.0.2; buildconf has `--enable-libx264 --enable-libfreetype --enable-libharfbuzz --enable-libass`.
- Encoders present: `libx264`, `libx264rgb`, `libx265`, `h264_nvenc/vaapi/amf/qsv`, `libvpx/libvpx-vp9`, `aac`, `png`, `mjpeg`.
- Filters present: `xfade`, `fade`, `concat`, `zoompan`, `scale`, `pad`, `overlay`, `loop`, `tile`, `drawtext`, `subtitles`, `color`, `geq`, `format`, `settb`.
- `grim 1.5.0-2`; `hyprctl` / Hyprland 0.56.2; session `WAYLAND_DISPLAY=wayland-1`, `XDG_RUNTIME_DIR=/run/user/1000`, `DISPLAY=:0`.
- `identify`/`magick` (ImageMagick), `ffprobe`, `jq` on PATH; `media` CLI is NOT on PATH.
- Fonts: `/usr/share/fonts/TTF/JetBrainsMonoNerdFont-Bold.ttf`, `/usr/share/fonts/TTF/DejaVuSans-Bold.ttf` (also Noto/DejaVu families).

## Desktop capture: Hyprland DP-1 (MEASURED)
Monitor query:
```sh
hyprctl -j monitors | jq -r '.[] | select(.name=="DP-1") | "\(.name) \(.width)x\(.height)@\(.refreshRate) scale=\(.scale) at=\(.x),\(.y) focused=\(.focused)"'
# DP-1 3440x1440@99.99700 scale=1 at=0,0 focused=true
```
- Whole monitor (all layers + windows): `grim -o DP-1 full.png` → rc=0, PNG 3440x1440 RGB, 1,929,254 B.
- Same area region: `grim -g "0,0 3440x1440" full-region.png` → 3440x1440; differs from `-o DP-1` by 125,350 px (0.025%) only because captures are at different instants (live terminals/clock).
- Bad output: `grim -o DP-9 bad.png` → rc=1 `unknown output 'DP-9'`.
- Cursor is excluded by default (help: `-c` includes cursors).

Client windows (`hyprctl -j clients`; 7 clients during recon = 6 Alacritty + 1 `org.omarchy.gkeep`; workspace 1):
```sh
hyprctl -j clients | jq -r '.[] | "\(.stableId)\t\(.class)\t\(.title)\t\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"'
# 18000011  org.omarchy.gkeep  gkeep  1785,472 440x500
# 1800000d  Alacritty  π > 󰅧 SWEEP: …  2580,26 860x1414
```
Window capture — `stableId` is the working identifier:
```sh
SID=$(hyprctl -j clients | jq -r '.[] | select(.class=="org.omarchy.gkeep") | .stableId' | head -1)
grim -T "$SID" gkeep-sid.png          # rc=0 → 440x500 (matches hyprctl size)
```
- `grim -T 0x5608427baca0` (window **address** 0x…, not stableId) → rc=1 `cannot find toplevel`; `-T` needs `stableId` such as `18000011` (Hyprland 0.56.2 `ext_foreign_toplevel_list_v1`).
- Alacritty `1800000d` → `grim -T 1800000d alacritty-T.png` → 860x707 (matches `size`).
- Region alternative: `grim -g "1785,472 440x500" gkeep-region.png` → 440x500, but captures composited screen (Hyprland rounded corners/overlap), not raw window:
  - `gkeep` 1x1 corner pixel: `-T` `#FFF475` vs `-g` `#E8DF6B`; whole-window diff metric 12,585.8 (0.057%).
  - Occluded Alacritty `18000010` (at 1720,733 860x707, overlapped by floating gkeep 1785,472 440x500): `grim -T 18000010` vs `grim -g "1720,733 860x707"` differ by 56,630 px (9.31%) — use `-T` for a clean single-window shot.
- "Desktop wall": currently the wallpaper is a layer-shell surface, not a client: `hyprctl -j layers` →
  `DP-1 level=0 ns=wallpaper addr=0x5608421687a0 geom=0,0 3440x1440 pid=1715` (swaybg)
  `DP-1 level=2 ns=waybar addr=0x5608421ba260 geom=0,0 3440x26 pid=1712` (waybar).
  - Wallpaper source: `/home/vgpnk/.config/omarchy/current/background` → symlink `…/theme/backgrounds/0-ship-at-sea.jpg`, 3840x2160.
  - `grim -T 0x5608421687a0` (layer address) → rc=1 `cannot find toplevel` — layers are not foreign toplevels.
  - For desktop incl. wall + waybar + windows: `grim -o DP-1 full.png`. For a wallpaper-only 16:9 asset: scale/crop the source JPG or `grim -g "0,0 3440x1440"` and crop. For a future showcase wall **client** window: select its `stableId` by class/title and use `grim -T "$SID"`.
- Dimension checks (all work):
```sh
identify -format '%f %wx%h\n' full.png gkeep-sid.png    # full.png 3440x1440 / gkeep-sid.png 440x500
magick identify -format '%wx%h\n' gkeep-sid.png         # 440x500
ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 gkeep-sid.png  # 440,500
file full.png                                            # PNG image data, 3440 x 1440, 8-bit/color RGB, non-interlaced
```

## 1920x1080 slide/screenshot synthesis (MEASURED)
Build slide PNGs (all generated at 1920x1080):
- Title card (lavfi color + drawtext with explicit `fontfile=`/`textfile=` to avoid escaping; `-frames:v 1`):
```sh
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=c=0x0b0e14:s=1920x1080:r=30" \
 -vf "drawtext=fontfile=/usr/share/fonts/TTF/JetBrainsMonoNerdFont-Bold.ttf:textfile=slides/t1.txt:fontsize=88:fontcolor=0xf5f5f5:x=(w-text_w)/2:y=(h-text_h)/2-60,drawtext=fontfile=/usr/share/fonts/TTF/DejaVuSans-Bold.ttf:textfile=slides/t2.txt:fontsize=40:fontcolor=0x7dd3fc:x=(w-text_w)/2:y=(h-text_h)/2+60" \
 -frames:v 1 slides/slide1.png
```
- 3440x1440 monitor PNG → 1080p: center 16:9 crop (`crop=2560:1440:440:0,scale=1920:1080:flags=lanczos`; 3440x1440 is 21:9, full-height 16:9 width is 2560). Alternative letterbox `scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0e14` (used for 440x500 window capture → 1920x1080).
- `identify -format '%f %wx%h\n' slides/slide1.png slides/slide2.png slides/slide3.png` → all `1920x1080`.

Filters tested (`zoompan`, `xfade`, `fade`, `concat`, `settb`, `format`):
- zoompan (single PNG input, no `-loop`): `zoompan=z='min(zoom+0.001,1.04)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=36:s=1920x1080:fps=30` → **36 frames / 1.200000 s**. Default `s=hd720` (1280x720) if omitted.
- **Pitfall**: `-loop 1 -framerate 30 -t 0.2` (6 input frames) + `zoompan=d=5` → **30 frames / 1.0 s** (d multiplies each input frame); single PNG + `d=5` → 5 frames / 0.166667 s. Never combine `-loop 1` with `d=N`.
- xfade chain (each branch must match: `scale=1920:1080,zoompan=…,format=yuv420p,setsar=1,settb=AVTB`):
  `[v0][v1]xfade=transition=fade:duration=0.3:offset=0.9[x1];[x1][v2]xfade=transition=fade:duration=0.3:offset=1.8[x2]` with three 1.2 s clips → **90 frames / 3.000000 s**.
- **Pitfall**: appending `fps=30` after xfade (xfade output timebase 1/15360) drops 1 frame: 89 frames / 2.966667 s. Omit the trailing `fps=30` and set `-r 30` on the encoder; exact 3.000000 s.
- fade: `fade=t=in:st=0:d=0.3,fade=t=out:st=2.7:d=0.3` (3.0 s total).
- concat: `[0:v][1:v]concat=n=2:v=1:a=0[v]` on two `d=0.25` lavfi color inputs → **16 frames / 0.533333 s** at 30 fps (lavfi color `d=0.25` emits 8 frames; frame-rounded up, no crossfade).
- Color tag pitfall: `-color_range tv` alone (or `scale=out_range=tv`) still probes `color_range=unknown color_space=unknown`; adding `-colorspace bt709` gives `color_range=tv color_space=bt709` (transfer/primaries remain `unknown`; not checked by ytchan verify).

Working 3 s 1080p build (exact, `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon04/work/demo-3s-1080p.mp4`):
```sh
ZP="scale=1920:1080,zoompan=z='min(zoom+0.001,1.04)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=36:s=1920x1080:fps=30,format=yuv420p,setsar=1,settb=AVTB"
ffmpeg -hide_banner -loglevel warning -y -i slides/slide1.png -i slides/slide2.png -i slides/slide3.png \
 -f lavfi -i "anullsrc=r=48000:cl=stereo" \
 -filter_complex "[0:v]${ZP}[v0];[1:v]${ZP}[v1];[2:v]${ZP}[v2];[v0][v1]xfade=transition=fade:duration=0.3:offset=0.9[x1];[x1][v2]xfade=transition=fade:duration=0.3:offset=1.8[x2];[x2]fade=t=in:st=0:d=0.3,fade=t=out:st=2.7:d=0.3,format=yuv420p[v]" \
 -map "[v]" -map 3:a -t 3 \
 -c:v libx264 -preset veryfast -crf 18 -profile:v high -level 4.0 -pix_fmt yuv420p -color_range tv -colorspace bt709 -r 30 \
 -c:a aac -b:a 192k -ar 48000 -ac 2 -shortest -movflags +faststart work/demo-3s-1080p.mp4
```
Measured output: 2,433,893 B; sha256 `a2351d106430143d3628f579b2b50cb1946544044745f0859795d87d99c16a76`; format duration 3.000000 s; video h264 High 1920x1080 yuv420p color_range=tv color_space=bt709 30/1, 90 frames, 3.000000 s; audio aac LC 48000 Hz stereo 3.000000 s. Full decode `ffmpeg -v error -i work/demo-3s-1080p.mp4 -f null -` → exit 0, no errors.
Frame extraction: `ffmpeg -ss 1.0 -i work/demo-3s-1080p.mp4 -frames:v 1 f-1.0.png` → 1920x1080 PNG (frame means at 0.1/1.0/2.5 s: 1063.8 / 5379.8 / 23754.4, non-blank).

## ytchan integration check (MEASURED; SOURCE: ytchan/platforms/youtube.json)
- Profile `youtube`: landscape 1920x1080; video `h264` (yuv420p required), audio `aac` (48 kHz), containers incl. `mp4`, max_duration 43200 s.
- `media` not installed; run from source read-only:
```sh
PYTHONPATH=/home/vgpnk/Projects/ytchan/src PYTHONDONTWRITEBYTECODE=1 \
  python3 -m trndsttr_media verify work/demo-3s-1080p.mp4 --platform youtube --json
# rc=0; ok=true; 7/7 checks ok: video_stream, container, video_codec, pix_fmt, audio_codec, max_bytes, max_duration
PYTHONPATH=/home/vgpnk/Projects/ytchan/src PYTHONDONTWRITEBYTECODE=1 \
  python3 -m trndsttr_media plan work/demo-3s-1080p.mp4 --platform youtube --json
# rc=0; action=passthrough; target 1920x1080; warnings=[]
```
- SOURCE `ytchan/src/trndsttr_media/media.py:739-782`: render converts sources with `scale=out_range=tv`, encodes `libx264 -pix_fmt yuv420p -color_range tv -crf … -preset …`, AAC 48 kHz, `-movflags +faststart`; verify only gates `pix_fmt == yuv420p` (line ~838).
- SOURCE `ytchan/docs/GENERATION.md` drawtext gate: drawtext has no auto-wrap/CJK fallback/fit-to-box; break lines manually and pass explicit `fontfile=` (matches our slide1 test).

## Artifacts (scratch, NOT deliverables)
`/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon04/`: `slides/slide{1,2,3}.png` (1920x1080), `slides/t{1,2,3}.txt`, `work/demo-3s-1080p.mp4`, `full.png` (3440x1440), `gkeep-sid.png`/`gkeep-region.png` (440x500), `alacritty-T.png` (860x707), `occ-T.png`/`occ-G.png` (860x707), `f-{0.1,1.0,2.5}.png` (1920x1080), `concat-test.mp4`, `zp-single.mp4`, `zp-loop.mp4`.

## Remaining unknowns / pitfalls
- No "ufo-wall" client window existed during recon; discover at run time via `hyprctl -j clients | jq -r '.[] | select(.title|test("wall";"i")) | .stableId'`. If ufo-wall is a layer-shell surface (like swaybg), `grim -T` cannot capture it; use `grim -o DP-1` and crop `-g` (or render directly).
- `grim -g` includes overlapping floating windows and Hyprland compositing; `grim -T <stableId>` captures only that client's surface.
- Screenshot source is 3440x1440 (21:9), not 16:9; always crop (2560x1440 center) or letterbox/pad to reach 1920x1080.
- Transfer/primaries metadata stays `unknown` with basic flags; if strict BT.709 tags are needed, test x264 params separately.
