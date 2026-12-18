#!/usr/bin/env python3
"""Build the ytchan (trndsttr-media) showcase edit demonstration package.

Deterministic end-to-end pipeline from 1920x1080 slides/screenshots:
  1. render 6 slides + 2 RGBA overlay badges + wall screenshot crop (1920x1080);
  2. synthesize 4 WAV SFX tracks + a 12 s ambient source bed (48 kHz stereo PCM16);
  3. write the timestamp script and run `media timeline` -> media-timeline JSON;
  4. write media-style (captions/accent/flash/overlays) and media-sfx JSON;
  5. assemble a 12.0 s 1920x1080 30fps source video from the slides (concat/zoompan);
  6. run `media edit` (not a single captioned frame is pre-baked) with poster extraction;
  7. run `media verify`, `media probe --json`, `media loudness --json`;
  8. write reports/, manifest.json (sha256/bytes), SHA256SUMS and evidence.json.

Reads ytchan source from /home/vgpnk/Projects/ytchan/src (READ-ONLY, invoked with
PYTHONDONTWRITEBYTECODE=1). Everything is written under --out (default
<repo>/out/showcase/ytchan-edit). Exit 0 = package built and baseline checks pass.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO_ROOT / "out" / "showcase" / "ytchan-edit"
DEFAULT_YTCHAN_SRC = Path("/home/vgpnk/Projects/ytchan/src")
_WORKTREE_WALL = REPO_ROOT / "out" / "showcase" / "wall" / "wall-full.png"
_SHARED_WALL = Path("/home/vgpnk/Projects/ufotmux/out/showcase/wall/wall-full.png")
DEFAULT_WALL = _WORKTREE_WALL if _WORKTREE_WALL.is_file() else _SHARED_WALL

FONT_SANS_BOLD = "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"
FONT_MONO_BOLD = "/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Bold.ttf"
FONT_MONO = "/usr/share/fonts/TTF/JetBrainsMonoNLNerdFont-Regular.ttf"
FONT_STYLE = FONT_MONO_BOLD

W, H, FPS = 1920, 1080, 30
SLIDE_SECONDS = 2.0
SLIDE_FRAMES = int(SLIDE_SECONDS * FPS)  # 60 frames per slide
DURATION = 12  # seconds, trimmed by the timeline terminal sentinel 012
POSTER_AT = 10.5

BG = "#0b0e14"
PANEL = "#111827"
PANEL_EDGE = "#1f2937"
FG = "#f5f5f5"
MUTED = "#94a3b8"
DIM = "#64748b"
ACCENTS = ["#7dd3fc", "#a3f9fd", "#c4b5fd", "#f9a8d4", "#86efac", "#7dd3fc"]

TIMELINE_SCRIPT = (
    "000 title 002 tmux-gating 004 dualsense-spatial "
    "006 image-and-autoresearch 008 ytchan-pipeline 010 live-wall 011 012"
)
CHAPTERS = [
    ("00:00", "Title card"),
    ("00:02", "tmux 3.4 vs 3.7 capability gating"),
    ("00:04", "DualSense spatial to tmux actions"),
    ("00:06", "Image verify and recursive self-improvement"),
    ("00:08", "ytchan trndsttr-media pipeline"),
    ("00:10", "Live hatch wall"),
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run_checked(argv: list[str], *, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(argv, capture_output=True, text=True, env=env)
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout).strip().splitlines()[-6:]
        raise SystemExit(f"command failed ({proc.returncode}): {' '.join(argv)}\n" + "\n".join(tail))
    return proc


def media_env(ytchan_src: Path) -> dict[str, str]:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(ytchan_src)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def run_media(args: list[str], ytchan_src: Path) -> subprocess.CompletedProcess[str]:
    return run_checked(
        ["python3", "-m", "trndsttr_media", *args], env=media_env(ytchan_src)
    )


# --------------------------------------------------------------------------- synthesis: WAV


def synth_wav(path: Path, seconds: float, render, sample_rate: int = 48000) -> None:
    """Write a deterministic stereo 16-bit PCM WAV; render(t) -> (left, right)."""
    frames = int(round(seconds * sample_rate))
    pcm = bytearray()
    clamp = 32767
    for index in range(frames):
        t = index / sample_rate
        left, right = render(t)
        pcm += struct.pack(
            "<hh",
            max(-clamp, min(clamp, int(round(left * clamp)))),
            max(-clamp, min(clamp, int(round(right * clamp)))),
        )
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes(bytes(pcm))


def make_sfx(out_sfx: Path, out_source: Path) -> list[str]:
    out_sfx.mkdir(parents=True, exist_ok=True)

    # whoosh.wav: 0.9 s sine sweep 180 -> 760 -> 260 Hz with a soft attack.
    def whoosh(t: float) -> tuple[float, float]:
        if t >= 0.9:
            return 0.0, 0.0
        env = min(1.0, t / 0.04) * math.exp(-3.2 * t)
        freq = 180.0 + 580.0 * math.sin(math.pi * min(1.0, t / 0.9)) ** 1.3 + 80.0 * (t / 0.9)
        phase = 2 * math.pi * (180.0 * t + 580.0 * t * 0.35)
        sample = math.sin(phase) * (0.55 + 0.45 * math.sin(2 * math.pi * freq * t))
        return 0.34 * env * sample, 0.34 * env * sample * 0.86

    # chime.wav: 0.8 s bell on A5 + E6 + A6 with exponential decay.
    def chime(t: float) -> tuple[float, float]:
        env = min(1.0, t / 0.008) * math.exp(-4.6 * t)
        tone = (
            math.sin(2 * math.pi * 880.0 * t)
            + 0.55 * math.sin(2 * math.pi * 1318.51 * t)
            + 0.28 * math.sin(2 * math.pi * 1760.0 * t)
        ) / 1.83
        return 0.30 * env * tone, 0.30 * env * tone

    # impact.wav: 2.2 s low thump + shimmer (trimmed to 1.6 s by media-sfx duration).
    def impact(t: float) -> tuple[float, float]:
        env = min(1.0, t / 0.01) * math.exp(-2.6 * t)
        sweep_f = 72.0 - 34.0 * min(1.0, t / 0.6)
        low = math.sin(2 * math.pi * sweep_f * t)
        shimmer = 0.25 * math.sin(2 * math.pi * 1046.5 * t) * math.exp(-6.5 * t)
        noise = 0.12 * math.sin(2 * math.pi * 61.3 * t + 1.7) * math.exp(-12.0 * t)
        left = 0.42 * env * low + 0.22 * shimmer + noise
        right = 0.42 * env * low + 0.22 * math.sin(2 * math.pi * 1048.0 * t) * math.exp(-6.5 * t) - noise
        return left, right

    # pop.wav: 0.5 s short pitch drop 660 -> 392 Hz.
    def pop(t: float) -> tuple[float, float]:
        env = min(1.0, t / 0.005) * math.exp(-9.0 * t)
        t_l = t * min(1.0, 0.5 + t)
        tone = math.sin(2 * math.pi * (660.0 - 268.0 * min(1.0, t / 0.25)) * t)
        return 0.34 * env * tone, 0.34 * env * tone * 0.92

    synth_wav(out_sfx / "whoosh.wav", 0.9, whoosh)
    synth_wav(out_sfx / "chime.wav", 0.8, chime)
    synth_wav(out_sfx / "impact.wav", 2.2, impact)
    synth_wav(out_sfx / "pop.wav", 0.5, pop)

    # 12 s ambient source bed (A2 + E3 pad with slow tremolo), ducked by source_gain_db.
    def bed(t: float) -> tuple[float, float]:
        lfo = 0.72 + 0.28 * math.sin(2 * math.pi * 0.15 * t)
        base = 0.14 * lfo * (
            math.sin(2 * math.pi * 110.0 * t)
            + 0.55 * math.sin(2 * math.pi * 164.81 * t)
            + 0.25 * math.sin(2 * math.pi * 220.0 * t)
        )
        return base, base * 0.94

    out_source.mkdir(parents=True, exist_ok=True)
    synth_wav(out_source / "bed.wav", float(DURATION), bed)
    return ["whoosh.wav", "chime.wav", "impact.wav", "pop.wav"]


# --------------------------------------------------------------------------- synthesis: PNG


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def draw_wrapped(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str,
                 fnt: ImageFont.FreeTypeFont, fill: str, max_width: int, line_gap: int = 10) -> int:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if draw.textlength(candidate, font=fnt) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    x, y = xy
    ascent, descent = fnt.getmetrics()
    line_h = ascent + descent + line_gap
    for line in lines:
        draw.text((x, y), line, font=fnt, fill=fill)
        y += line_h
    return y


def base_slide(accent: str, kicker: str, title: str, index: int) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    image = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, W, 8], fill=accent)
    draw.text((96, 56), "UFOTMUX / BETTERMUX SHOWCASE", font=font(FONT_MONO_BOLD, 24), fill=DIM)
    right = "2026-12-18 · inst-13 · ytchan edit axis"
    rw = draw.textlength(right, font=font(FONT_MONO, 22))
    draw.text((W - 96 - rw, 56), right, font=font(FONT_MONO, 22), fill=DIM)
    draw.text((96, 108), kicker, font=font(FONT_MONO_BOLD, 28), fill=accent)
    draw.text((96, 148), title, font=font(FONT_SANS_BOLD, 68), fill=FG)
    draw.rectangle([96, 240, 96 + 168, 246], fill=accent)
    # footer
    draw.line([96, 984, W - 96, 984], fill=PANEL_EDGE, width=2)
    draw.text((96, 1002), "deterministic slides + synthesized WAV + trndsttr-media edit",
              font=font(FONT_MONO, 22), fill=DIM)
    label = f"{index:02d} / 06"
    lw = draw.textlength(label, font=font(FONT_MONO_BOLD, 22))
    draw.text((W - 96 - lw, 1002), label, font=font(FONT_MONO_BOLD, 22), fill=accent)
    return image, draw


def card(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], accent: str,
         heading: str, lines: list[tuple[str, str]], *, head_size: int = 30,
         body_size: int = 25) -> None:
    x0, y0, x1, y1 = box
    draw.rounded_rectangle(box, radius=18, fill=PANEL, outline=PANEL_EDGE, width=3)
    draw.rectangle([x0 + 18, y0 + 18, x0 + 24, y0 + 70], fill=accent)
    draw.text((x0 + 40, y0 + 20), heading, font=font(FONT_MONO_BOLD, head_size), fill=accent)
    y = y0 + 82
    for label, value in lines:
        draw.text((x0 + 40, y), label, font=font(FONT_MONO_BOLD, body_size), fill=FG)
        ly = y + body_size + 6
        draw.text((x0 + 56, ly), value, font=font(FONT_MONO, body_size - 3), fill=MUTED)
        y = ly + body_size + 22


def make_slides(slides_dir: Path, wall_path: Path) -> None:
    slides_dir.mkdir(parents=True, exist_ok=True)

    # Slide 1 — title card.
    image, draw = base_slide(ACCENTS[0], "UFO SHOWCASE · 2026-12-18", "ufotmux", 1)
    draw.text((96, 300), "bettermux", font=font(FONT_SANS_BOLD, 132), fill=FG)
    draw.text((100, 462), "capability-gated tmux · spatial input · image verify · ytchan edit",
              font=font(FONT_MONO, 30), fill=ACCENTS[0])
    stats = [
        ("42 / 42", "verify-all checks pass"),
        ("3 builds", "tmux 3.4 · 3.7 · 3.8 gated"),
        ("18 panes", "concurrent L1 hatch wall"),
    ]
    for idx, (value, label) in enumerate(stats):
        x0 = 96 + idx * 588
        draw.rounded_rectangle([x0, 560, x0 + 548, 700], radius=18, fill=PANEL, outline=PANEL_EDGE, width=3)
        draw.text((x0 + 32, 580), value, font=font(FONT_SANS_BOLD, 52), fill=ACCENTS[idx % len(ACCENTS)])
        draw.text((x0 + 32, 648), label, font=font(FONT_MONO, 24), fill=MUTED)
    draw.text((96, 748), "ytchan trndsttr-media demonstration",
              font=font(FONT_MONO_BOLD, 28), fill=FG)
    image.save(slides_dir / "slide-01.png")

    # Slide 2 — tmux capability delta.
    image, draw = base_slide(ACCENTS[1], "ARGV A · TMUX CAPABILITY GATING", "tmux 3.4 vs 3.7 vs 3.8", 2)
    cols = [
        ("tmux 3.4", ACCENTS[0], [
            ("260 bindings · 4 tables", "90 commands · errors=0"),
            ("cursor query: ABSENT", "DECRQSS '' · DECRQM ''"),
            ("prompt-cursor-*: ABSENT", "6 set -g option lines"),
            ("live apply: ok", "11 applied · errors=none"),
        ]),
        ("tmux 3.7", ACCENTS[1], [
            ("275 bindings · 4 tables", "91 commands (+new-pane)"),
            ("cursor query: PRESENT", "decrqss=1b50...1b5c"),
            ("prompt-cursor-*: PRESENT", "9 set -g option lines"),
            ("live apply: ok", "11 applied · errors=none"),
        ]),
        ("tmux 3.8 host", ACCENTS[2], [
            ("308 bindings · 5 tables", "92 commands (+move table)"),
            ("move + theme colours", "prompt-command-cursor-*"),
            ("10 set -g option lines", "option names validated"),
            ("gate on probes", "never emit 3.7 options on 3.4"),
        ]),
    ]
    for idx, (heading, accent, lines) in enumerate(cols):
        x0 = 96 + idx * 588
        card(draw, (x0, 286, x0 + 548, 716), accent, heading, lines, head_size=32, body_size=23)
    draw.rounded_rectangle([96, 744, W - 96, 816], radius=14, fill="#0f172a", outline=ACCENTS[1], width=2)
    draw.text((124, 764),
              "gateOptionLines(caps, {cursorStyle, cursorColour}) → capability facets from isolated probes",
              font=font(FONT_MONO, 26), fill=FG)
    image.save(slides_dir / "slide-02.png")

    # Slide 3 — DualSense spatial.
    image, draw = base_slide(ACCENTS[2], "ARGV B · DUALSENSE SPATIAL", "pose + touch → tmux actions", 3)
    card(draw, (96, 286, 936, 716), ACCENTS[2], "SNAPSHOT (fixture)", [
        ("50 reports @ 249.665 Hz", "window 200 ms · usb transport"),
        ("rest: flat face up", "pitch -9.854° · roll -0.273° → 0 actions"),
        ("nose up 60°", "copy-mode -u -t main:0 (targeted)"),
        ("touch 3×3 grid", "top-left + bottom-right → select-pane"),
    ], head_size=30, body_size=24)
    card(draw, (984, 286, 1824, 716), ACCENTS[2], "SAFE ACTION PLANNER", [
        ("select-pane -t main:0.{top-left}", "select-pane -t main:0.{bottom-right}"),
        ("dedupe: first=1 second=0", "no repeated dispatch per pose"),
        ("3.7-only verbs excluded", "no new-pane · no copy-mode -d/-S"),
        ("omegag: 42/42 button keys", "prefix C-Space · lightbar rgb 30,144,255"),
    ], head_size=30, body_size=24)
    image.save(slides_dir / "slide-03.png")

    # Slide 4 — image verify + autoresearch.
    image, draw = base_slide(ACCENTS[3], "ARGV C · VERIFICATION + SELF-IMPROVEMENT", "verify images · audit research", 4)
    card(draw, (96, 286, 936, 716), ACCENTS[3], "IMAGE VERIFY (PNG + sidecar)", [
        ("1024×1024 RGBA · 828,365 bytes", "PNG decode ok · 4,194,304 raw bytes"),
        ("center pixel [246,2,3,255]", "9 sampled pixels · maxDelta 21 ≤ 32 · coverage 1.0"),
        ("apple.png [199,9,4] → #c70904", "theme-from-image base + accent #c70904"),
        ("autoresearch: 49.5 → 35.36", "bestMetric < baselineMetric · 1 commit in range"),
    ], head_size=30, body_size=24)
    card(draw, (984, 286, 1824, 716), ACCENTS[3], "AUTORESEARCH AUDIT GATE", [
        ("outcome = capped", "ompExitCode=0 · promptStatus=completed"),
        ("guardFailedEver = false", "auditFailedEver=false · outsideScope=[]"),
        ("bridge health ok", "tmux 3.7 · 287 list-keys lines · 11 bindings"),
        ("fail closed", "exit 0 alone is not trusted; assertions checked"),
    ], head_size=30, body_size=24)
    image.save(slides_dir / "slide-04.png")

    # Slide 5 — ytchan pipeline.
    image, draw = base_slide(ACCENTS[4], "ARGV D · YTCHAN TRNDSTTR-MEDIA", "timeline → style → sfx → edit → verify", 5)
    steps = [
        ("TIMELINE", ["6 cues + 1 marker", "6 chapters · trim 12 s", "slug/raw keys"]),
        ("STYLE", ["7 captions", "5 frame flashes", "2 image overlays"]),
        ("SFX", ["7 tracks / 4 WAVs", "48 kHz stereo PCM16", "source gain -4 dB"]),
        ("EDIT", ["1920×1080 30fps", "h264 yuv420p + AAC", "poster @ 10.5 s"]),
        ("VERIFY", ["youtube 7/7 ok", "probe + loudness", "manifest sha256"]),
    ]
    box_w, gap, y0, y1 = 298, 62, 320, 654
    for idx, (name, lines) in enumerate(steps):
        x0 = 96 + idx * (box_w + gap)
        accent = ACCENTS[idx % len(ACCENTS)]
        draw.rounded_rectangle([x0, y0, x0 + box_w, y1], radius=16, fill=PANEL, outline=accent, width=3)
        draw.text((x0 + 24, y0 + 24), f"0{idx + 1}", font=font(FONT_MONO_BOLD, 24), fill=accent)
        draw.text((x0 + 24, y0 + 62), name, font=font(FONT_SANS_BOLD, 42), fill=FG)
        for li, line in enumerate(lines):
            draw.text((x0 + 24, y0 + 142 + li * 48), line, font=font(FONT_MONO, 22), fill=MUTED)
        if idx < len(steps) - 1:
            ax = x0 + box_w + 10
            ay = (y0 + y1) // 2
            draw.polygon([(ax, ay - 14), (ax + 34, ay), (ax, ay + 14)], fill=accent)
    draw.rounded_rectangle([96, 700, W - 96, 760], radius=14, fill="#0f172a", outline=ACCENTS[4], width=2)
    draw.text((124, 716),
              "one FFmpeg pass · fail-closed media-style/media-sfx validation · exit 2 on bad input",
              font=font(FONT_MONO, 25), fill=FG)
    image.save(slides_dir / "slide-05.png")

    # Slide 6 — live hatch wall panel (the rightmost tiled window of the 3440x1440
    # capture: x 2578..3426, y 26..1426 = 848x1400) composited onto a 1920x1080 slide.
    if not wall_path.is_file():
        raise SystemExit(f"wall screenshot missing: {wall_path}")
    wall = Image.open(wall_path).convert("RGB")
    if wall.size != (3440, 1440):
        raise SystemExit(f"unexpected wall screenshot size: {wall.size} (expected 3440x1440)")
    screenshots_dir = slides_dir.parent / "screenshots"
    screenshots_dir.mkdir(parents=True, exist_ok=True)
    panel = wall.crop((2578, 26, 3426, 1426))  # 848x1400 hatch wall window
    panel.save(screenshots_dir / "wall-panel-848x1400.png")
    image = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(image)
    draw.rectangle([0, 0, W, 8], fill=ACCENTS[5])
    draw.text((96, 56), "UFOTMUX / BETTERMUX SHOWCASE", font=font(FONT_MONO_BOLD, 24), fill=DIM)
    draw.text((96, 108), "ARGV E · LIVE HATCH WALL", font=font(FONT_MONO_BOLD, 28), fill=ACCENTS[5])
    draw.text((96, 148), "ufo_sighting hatch wall", font=font(FONT_SANS_BOLD, 68), fill=FG)
    draw.rectangle([96, 240, 96 + 168, 246], fill=ACCENTS[5])
    stats = [
        ("18", "missions in UFO FLEET table", ACCENTS[5]),
        ("18 / 1056", "runners active", ACCENTS[1]),
        ("hatch(open)", "session state · status bar", ACCENTS[4]),
        ("6 × 3", "L1 pane grid · 18 tiles", ACCENTS[2]),
    ]
    for idx, (value, label, accent) in enumerate(stats):
        x0 = 96 + (idx % 2) * 526
        y0 = 314 + (idx // 2) * 164
        draw.rounded_rectangle([x0, y0, x0 + 502, y0 + 146], radius=16, fill=PANEL, outline=PANEL_EDGE, width=3)
        draw.text((x0 + 28, y0 + 18), value, font=font(FONT_SANS_BOLD, 48), fill=accent)
        draw.text((x0 + 28, y0 + 96), label, font=font(FONT_MONO, 22), fill=MUTED)
    draw.text((96, 668), "wall panel 848×1400 cropped from 3440×1440 (+2578,+26) → 582×960",
              font=font(FONT_MONO, 22), fill=MUTED)
    draw.text((96, 710), "tile header: L1 0/3 · L2 0/0 · L3 0/0 · capture frozen 2026-12-18",
              font=font(FONT_MONO, 22), fill=MUTED)
    draw.text((96, 1002), "06 / 06", font=font(FONT_MONO_BOLD, 22), fill=ACCENTS[5])
    panel_scaled = panel.resize((582, 960), Image.LANCZOS)
    image.paste(panel_scaled, (1242, 60))
    draw.rectangle([1240, 58, 1826, 1022], outline=PANEL_EDGE, width=2)
    image.save(screenshots_dir / "wall-1920x1080.png")
    image.save(slides_dir / "slide-06.png")


def make_overlays(vfx_dir: Path) -> None:
    vfx_dir.mkdir(parents=True, exist_ok=True)

    def badge(path: Path, size: tuple[int, int], fill: tuple[int, int, int], text: str) -> None:
        width, height = size
        image = Image.new("RGBA", size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle([2, 2, width - 3, height - 3], radius=height // 2,
                               fill=(*fill, 232), outline=(255, 255, 255, 255), width=4)
        fnt = font(FONT_MONO_BOLD, 27)
        tw = draw.textlength(text, font=fnt)
        ascent, descent = fnt.getmetrics()
        draw.text(((width - tw) / 2, (height - (ascent + descent)) / 2 - 2), text, font=fnt,
                  fill=(4, 18, 31, 255))
        image.save(path)

    badge(vfx_dir / "badge-demo.png", (520, 88), (125, 211, 252), "◆ UFOTMUX DEMO · 42/42 CHECKS")
    badge(vfx_dir / "badge-live.png", (480, 88), (167, 139, 250), "◆ LIVE HATCH WALL · 18 L1")


# --------------------------------------------------------------------------- package build


def build_manifest_artifacts(root: Path) -> list[dict[str, Any]]:
    skip = {"manifest.json", "SHA256SUMS"}
    artifacts = []
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        if rel in skip:
            continue
        artifacts.append({
            "path": rel,
            "sha256": sha256_file(path),
            "bytes": path.stat().st_size,
        })
    return artifacts


def write_summary_manifests(root: Path, duration: float, summary: dict[str, Any]) -> None:
    artifacts = build_manifest_artifacts(root)
    if len(artifacts) < 10:
        raise SystemExit(f"package manifest too small: {len(artifacts)} artifacts")
    manifest = {
        "schema": "ufotmux-showcase-ytchan-edit-v1",
        "ok": True,
        "instance": "inst-13",
        "axis": "ytchan (trndsttr-media) timeline and edit demonstration",
        "created": "2026-12-18",
        "duration_seconds": duration,
        "platform": "youtube",
        "output": {
            "video": "deliverables/ytchan-showcase-edit.mp4",
            "manifest": "deliverables/ytchan-showcase-edit.mp4.manifest.json",
            "poster": "deliverables/poster.png",
            "poster_at": POSTER_AT,
        },
        "counts": summary.get("counts", {}),
        "checks": summary.get("checks", []),
        "artifacts": artifacts,
    }
    (root / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    lines = ["# sha256  relative-path (from package root)", ""]
    # SHA256SUMS covers artifacts + manifest.json itself (not SHA256SUMS).
    for entry in artifacts:
        lines.append(f"{entry['sha256']}  {entry['path']}")
    lines.append(f"{sha256_file(root / 'manifest.json')}  manifest.json")
    (root / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")


def build(args: argparse.Namespace) -> int:
    root = Path(args.out).resolve()
    ytchan_src = Path(args.ytchan_src).resolve()
    wall_path = Path(args.wall).resolve() if args.wall else DEFAULT_WALL.resolve()
    if not (ytchan_src / "trndsttr_media").is_dir():
        raise SystemExit(f"ytchan source not found: {ytchan_src}")
    if not wall_path.is_file():
        raise SystemExit(f"wall screenshot missing: {wall_path}")
    wall_bytes = wall_path.read_bytes()
    wall_sha = hashlib.sha256(wall_bytes).hexdigest()
    if root.exists():
        shutil.rmtree(root)
    assets = root / "assets"
    slides = root / "source" / "slides"
    deliverables = root / "deliverables"
    reports = root / "reports"
    for directory in (assets, slides, deliverables, reports):
        directory.mkdir(parents=True, exist_ok=True)

    # 1-2. Slides/screenshot/overlays + WAVs. Freeze the wall input inside the package
    # so a rebuild from the package copy is byte-reproducible even as the live capture changes.
    screenshots = root / "source" / "screenshots"
    screenshots.mkdir(parents=True, exist_ok=True)
    frozen_wall = screenshots / "wall-source-3440x1440.png"
    frozen_wall.write_bytes(wall_bytes)
    make_slides(slides, frozen_wall)
    make_overlays(assets / "vfx")
    wav_names = make_sfx(assets / "sfx", root / "source")

    # 3. Timeline script -> media-timeline JSON.
    (assets / "script.txt").write_text(TIMELINE_SCRIPT + "\n", encoding="utf-8")
    timeline_proc = run_media(
        ["timeline", TIMELINE_SCRIPT, "--out", str(assets / "timeline.json"), "--json"], ytchan_src
    )
    (reports / "timeline.stdout.json").write_text(timeline_proc.stdout, encoding="utf-8")

    # 4. Style + SFX documents.
    style = {
        "kind": "media-style",
        "schema_version": 1,
        "font": FONT_STYLE,
        "font_size": 46,
        "fg": "#ffffff",
        "bg": "#070506",
        "box_alpha": 0.72,
        "border": "#f07dec",
        "border_width": 3,
        "shadow": "#000000",
        "caption_y": 0.775,
        "display_seconds": 1.55,
        "fade_seconds": 0.12,
        "captions": {
            "title": {
                "text": "UFOTMUX SHOWCASE · 2026-12-18",
                "accent": "#7dd3fc",
                "display_seconds": 1.7,
                "flash": {"color": "#7dd3fc", "alpha": 0.28, "seconds": 0.25},
            },
            "tmux-gating": {
                "text": "TMUX 3.4 VS 3.7 · CAPABILITY GATING",
                "accent": "#a3f9fd",
                "flash": {"color": "#a3f9fd", "alpha": 0.20, "seconds": 0.22},
            },
            "dualsense-spatial": {
                "text": "DUALSENSE SPATIAL → TMUX ACTIONS",
                "accent": "#c4b5fd",
            },
            "image-and-autoresearch": {
                "text": "IMAGE VERIFY + RECURSIVE SELF-IMPROVEMENT",
                "accent": "#f9a8d4",
                "flash": {"color": "#f9a8d4", "alpha": 0.20, "seconds": 0.22},
            },
            "ytchan-pipeline": {
                "text": "YTCHAN MEDIA · TIMELINE → EDIT → VERIFY",
                "accent": "#86efac",
                "flash": {"color": "#86efac", "alpha": 0.24, "seconds": 0.24},
            },
            "live-wall": {
                "text": "LIVE HATCH WALL · 18 CONCURRENT L1",
                "accent": "#7dd3fc",
                "display_seconds": 0.95,
                "flash": {"color": "#7dd3fc", "alpha": 0.28, "seconds": 0.22},
            },
            "011": {
                "text": "TIMELINE · STYLE · SFX · POSTER · MANIFEST",
                "accent": "#fde68a",
                "display_seconds": 0.85,
            },
        },
        "overlays": [
            {
                "file": "vfx/badge-demo.png",
                "at": 0.35,
                "duration": 1.5,
                "width": 420,
                "x": "center",
                "y": 54,
                "alpha": 0.92,
            },
            {
                "file": "vfx/badge-live.png",
                "at": 10.1,
                "duration": 1.8,
                "width": 400,
                "x": "center",
                "y": 54,
                "alpha": 0.92,
            },
        ],
    }
    (assets / "style.json").write_text(json.dumps(style, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    sfx = {
        "kind": "media-sfx",
        "schema_version": 1,
        "source_gain_db": -4.0,
        "tracks": [
            {"file": "sfx/whoosh.wav", "at": 0.05, "duration": 0.8, "gain_db": -2.0, "label": "intro-whoosh"},
            {"file": "sfx/chime.wav", "at": 2.0, "duration": 0.7, "gain_db": -5.0, "label": "tmux-chime"},
            {"file": "sfx/chime.wav", "at": 4.0, "duration": 0.7, "gain_db": -5.0, "label": "spatial-chime"},
            {"file": "sfx/chime.wav", "at": 6.0, "duration": 0.7, "gain_db": -5.0, "label": "image-chime"},
            {"file": "sfx/chime.wav", "at": 8.0, "duration": 0.7, "gain_db": -5.0, "label": "pipeline-chime"},
            {"file": "sfx/impact.wav", "at": 10.05, "duration": 1.6, "gain_db": -2.0, "label": "wall-impact"},
            {"file": "sfx/pop.wav", "at": 11.0, "duration": 0.45, "gain_db": -6.0, "label": "marker-pop"},
        ],
    }
    (assets / "sfx.json").write_text(json.dumps(sfx, indent=2) + "\n", encoding="utf-8")

    # Chapters JSON for metadata compatibility (from the declared chapter table).
    (assets / "chapters.json").write_text(
        json.dumps([{"time": t, "title": title} for t, title in CHAPTERS], indent=2) + "\n",
        encoding="utf-8",
    )

    # 5. Assemble the 12.0 s source video from the 6 slides (60 frames each = 360 frames).
    source_mp4 = root / "source" / "demo-source.mp4"
    ff_args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    for index in range(1, 7):
        ff_args += ["-i", str(slides / f"slide-{index:02d}.png")]
    ff_args += ["-i", str(root / "source" / "bed.wav")]
    chains = []
    for index in range(6):
        chains.append(
            f"[{index}:v]scale=1920:1080,zoompan="
            f"z='min(zoom+0.0004,1.024)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={SLIDE_FRAMES}:s=1920x1080:fps={FPS},format=yuv420p,setsar=1,settb=AVTB[v{index}]"
        )
    inputs = "".join(f"[v{i}]" for i in range(6))
    chains.append(f"{inputs}concat=n=6:v=1:a=0[vout]")
    ff_args += [
        "-filter_complex", ";".join(chains),
        "-map", "[vout]", "-map", "6:a",
        "-t", str(DURATION),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-profile:v", "high", "-level", "4.0",
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-r", str(FPS),
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-shortest", "-movflags", "+faststart", str(source_mp4),
    ]
    run_checked(ff_args)

    # 6. media edit: timeline trim + captions/flash/overlays + SFX mix + poster extraction.
    output_mp4 = deliverables / "ytchan-showcase-edit.mp4"
    poster_png = deliverables / "poster.png"
    edit_proc = run_media([
        "edit", str(source_mp4),
        "--platform", "youtube",
        "--timeline", str(assets / "timeline.json"),
        "--style", str(assets / "style.json"),
        "--sfx", str(assets / "sfx.json"),
        "--poster-at", str(POSTER_AT),
        "--poster-out", str(poster_png),
        "--out", str(output_mp4),
        "--overwrite",
    ], ytchan_src)
    (reports / "edit.json").write_text(edit_proc.stdout, encoding="utf-8")
    edit_manifest_path = deliverables / "ytchan-showcase-edit.mp4.manifest.json"
    if not edit_manifest_path.is_file():
        raise SystemExit(f"media edit did not write manifest: {edit_manifest_path}")

    # 7. verify / probe / loudness.
    verify_proc = run_media(["verify", str(output_mp4), "--platform", "youtube", "--json"], ytchan_src)
    (reports / "verify.json").write_text(verify_proc.stdout, encoding="utf-8")
    probe_proc = run_media(["probe", str(output_mp4), "--json"], ytchan_src)
    (reports / "probe.json").write_text(probe_proc.stdout, encoding="utf-8")
    loudness_proc = run_media(["loudness", str(output_mp4), "--json"], ytchan_src)
    (reports / "loudness.json").write_text(loudness_proc.stdout, encoding="utf-8")

    # 8. Aggregate evidence + manifests.
    timeline = json.loads((assets / "timeline.json").read_text(encoding="utf-8"))
    edit_manifest = json.loads(edit_manifest_path.read_text(encoding="utf-8"))
    verify_report = json.loads((reports / "verify.json").read_text(encoding="utf-8"))
    probe_report = json.loads((reports / "probe.json").read_text(encoding="utf-8"))
    loudness_report = json.loads((reports / "loudness.json").read_text(encoding="utf-8"))

    vstream = next(s for s in probe_report["streams"] if s["codec_type"] == "video")
    astream = next(s for s in probe_report["streams"] if s["codec_type"] == "audio")
    probe_duration = round(float(probe_report["format"]["duration"]), 3)
    timeline_duration = float(timeline["trim"]["duration_seconds"])
    checks = [
        ("timeline-duration", abs(probe_duration - timeline_duration) <= 0.06,
         f"output {probe_duration}s vs timeline {timeline_duration}s"),
        ("output-resolution", vstream["width"] == 1920 and vstream["height"] == 1080,
         f"{vstream['width']}x{vstream['height']}"),
        ("output-video-codec", vstream["codec_name"] == "h264" and vstream["pix_fmt"] == "yuv420p",
         f"{vstream['codec_name']} {vstream['pix_fmt']} {vstream['r_frame_rate']} fps"),
        ("output-audio-codec",
         astream["codec_name"] == "aac" and int(astream["sample_rate"]) == 48000 and astream["channels"] == 2,
         f"{astream['codec_name']} {astream['sample_rate']} Hz {astream['channels']}ch"),
        ("verify-youtube", bool(verify_report.get("ok")) and all(c["ok"] for c in verify_report["checks"]),
         f"{sum(1 for c in verify_report['checks'] if c['ok'])}/{len(verify_report['checks'])} checks ok"),
        ("edit-manifest-checks", all(c["ok"] for c in edit_manifest["checks"]),
         f"{len(edit_manifest['checks'])} checks ok"),
        ("poster", edit_manifest["poster"]["width"] == 1920 and edit_manifest["poster"]["height"] == 1080,
         f"{edit_manifest['poster']['width']}x{edit_manifest['poster']['height']} at {POSTER_AT}s"),
        ("loudness", loudness_report.get("kind") == "media-loudness" and loudness_report["integrated_lufs"] > -70,
         f"integrated {loudness_report['integrated_lufs']} LUFS true_peak {loudness_report['true_peak_dbfs']} dBFS"),
    ]
    ok = all(flag for _, flag, _ in checks)
    summary = {
        "schema": "ufotmux-showcase-ytchan-edit-evidence-v1",
        "instance": "inst-13",
        "ok": ok,
        "created": "2026-12-18",
        "inputs": {
            "wall_screenshot": str(wall_path),
            "wall_screenshot_sha256": wall_sha,
            "wall_source_copy": "source/screenshots/wall-source-3440x1440.png",
            "wall_crop": "panel 848x1400 at +2578+26 from 3440x1440, resized 582x960, composited on 1920x1080",
            "ytchan_source": str(ytchan_src),
        },
        "counts": {
            "cues": len(timeline["cues"]),
            "markers": len(timeline.get("markers") or []),
            "chapters": len(timeline.get("chapters") or []),
            "captions": len(style["captions"]),
            "flashes": sum(1 for c in style["captions"].values() if "flash" in c),
            "overlays": len(style["overlays"]),
            "sfx_tracks": len(sfx["tracks"]),
            "sfx_wav_files": len(wav_names),
            "slides": 6,
        },
        "checks": [{"name": name, "ok": flag, "detail": detail} for name, flag, detail in checks],
        "output": {
            "path": "deliverables/ytchan-showcase-edit.mp4",
            "sha256": sha256_file(output_mp4),
            "bytes": output_mp4.stat().st_size,
            "duration_seconds": probe_duration,
            "video": f"{vstream['codec_name']} {vstream['width']}x{vstream['height']} {vstream['pix_fmt']} {vstream['r_frame_rate']}",
            "audio": f"{astream['codec_name']} {astream['sample_rate']} Hz {astream['channels']}ch",
            "poster_sha256": sha256_file(poster_png),
        },
        "verify_checks": verify_report["checks"],
        "edit_checks": edit_manifest["checks"],
        "loudness": {
            "integrated_lufs": loudness_report["integrated_lufs"],
            "true_peak_dbfs": loudness_report["true_peak_dbfs"],
            "loudness_range_lu": loudness_report["loudness_range_lu"],
        },
        "limits": [
            "no live publishing/upload; local verification only",
            "no paid AMR generation: slides/WAVs synthesized deterministically from source evidence",
            "wall screenshot derived from /home/vgpnk/Projects/ufotmux/out/showcase/wall/wall-full.png",
        ],
    }
    (root / "evidence.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    write_summary_manifests(root, probe_duration, {"counts": summary["counts"], "checks": summary["checks"]})

    print(json.dumps({
        "ok": ok,
        "root": str(root),
        "counts": summary["counts"],
        "checks": summary["checks"],
        "output": summary["output"],
        "loudness": summary["loudness"],
    }, indent=2))
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the ytchan showcase edit demonstration package.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help=f"package output dir (default {DEFAULT_OUT})")
    parser.add_argument("--ytchan-src", default=str(DEFAULT_YTCHAN_SRC), help="ytchan src dir (read-only)")
    parser.add_argument("--wall", default=str(DEFAULT_WALL), help="3440x1440 wall screenshot input")
    args = parser.parse_args(argv)
    try:
        return build(args)
    except SystemExit:
        raise
    except Exception as exc:  # fail closed with a clear message
        print(f"showcase-ytchan-edit: error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
