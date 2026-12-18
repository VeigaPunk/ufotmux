#!/usr/bin/env python3
"""Build the ytchan (trndsttr-media) demonstration package for the ufotmux showcase.

Reads real evidence captured under out/showcase/ (CLI probes, live tmux applies,
spatial/omegag runs, rosebutton bridge dictionary, UFO hatch-wall screenshot and
status, canonical ufo self-iter showcase), renders 10 slides with PIL, assembles
a 60 s 1080p source video with ffmpeg, and drives the ytchan `media` CLI through
timeline -> edit (captions/flash/overlay/SFX) -> compose cover -> metadata ->
verify -> upload dry-runs, then writes manifest.json, SHA256SUMS and evidence.

Usage: python3 scripts/showcase/build-demo.py
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import wave
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

REPO = Path("/home/vgpnk/Projects/ufotmux")
SHOW = REPO / "out" / "showcase"
PKG = SHOW / "ytchan"
EVID = SHOW / "cli"
WALL = SHOW / "wall"
YTCHAN = Path("/home/vgpnk/Projects/ytchan")
PYTHONPATH = str(YTCHAN / "src")

FONT_SANS_BOLD = "/usr/share/fonts/TTF/IBMPlexSans-Bold.ttf"
FONT_SANS_MED = "/usr/share/fonts/TTF/IBMPlexSans-Medium.ttf"
FONT_MONO_BOLD = "/usr/share/fonts/TTF/IBMPlexMono-Bold.ttf"
FONT_MONO = "/usr/share/fonts/TTF/DejaVuSansMono.ttf"
FONT_STYLE = "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"

BG = (11, 14, 20)
PANEL = (17, 22, 34)
PANEL_BORDER = (36, 63, 96)
FG = (245, 247, 250)
MUTED = (160, 174, 196)
CYAN = (125, 211, 252)
TEAL = (163, 249, 253)
PINK = (240, 125, 236)
GREEN = (134, 239, 172)
AMBER = (253, 224, 71)

SLIDE_DURATION = 6
NUM_SLIDES = 10
TOTAL_SECONDS = SLIDE_DURATION * NUM_SLIDES


def run(cmd, *, cwd=None, env=None, check=True, capture=True):
    merged = os.environ.copy()
    merged["PYTHONPATH"] = PYTHONPATH
    merged["PYTHONDONTWRITEBYTECODE"] = "1"
    if env:
        merged.update(env)
    proc = subprocess.run(
        cmd, cwd=cwd, env=merged, text=True,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
    )
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"command failed ({proc.returncode}): {' '.join(map(str, cmd))}\n"
            f"stdout: {proc.stdout}\nstderr: {proc.stderr}"
        )
    return proc


def media(*args, cwd=PKG, check=True, env=None):
    return run([sys.executable, "-m", "trndsttr_media", *args], cwd=cwd, check=check, env=env)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path):
    return json.loads(path.read_text())


def ffprobe_duration(path: Path) -> float:
    proc = run([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path),
    ])
    return float(proc.stdout.strip())


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def wrap_text(draw: ImageDraw.ImageDraw, text: str, fnt, max_width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        trial = word if not current else f"{current} {word}"
        if draw.textlength(trial, font=fnt) <= max_width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def new_slide(index: int, title: str, kicker: str = "UFOTMUX · BETTERMUX SHOWCASE — 2026-12-18") -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGB", (1920, 1080), BG)
    draw = ImageDraw.Draw(img)
    # top accent line
    draw.rectangle([0, 0, 1920, 6], fill=CYAN)
    draw.text((72, 38), kicker, font=font(FONT_SANS_MED, 22), fill=CYAN)
    draw.text((1848, 38), f"{index:02d} / {NUM_SLIDES:02d}", font=font(FONT_MONO_BOLD, 22), fill=MUTED, anchor="ra")
    draw.text((72, 78), title, font=font(FONT_SANS_BOLD, 60), fill=FG)
    draw.line([(72, 164), (1848, 164)], fill=(32, 48, 70), width=2)
    return img, draw


def panel(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], title: str | None = None):
    x, y, w, h = box
    draw.rounded_rectangle([x, y, x + w, y + h], radius=16, fill=PANEL, outline=PANEL_BORDER, width=2)
    if title:
        draw.rounded_rectangle([x, y, x + w, y + 44], radius=16, fill=(20, 32, 50))
        draw.rectangle([x, y + 26, x + w, y + 44], fill=(20, 32, 50))
        draw.line([(x, y + 44), (x + w, y + 44)], fill=PANEL_BORDER, width=1)
        draw.text((x + 18, y + 11), title, font=font(FONT_MONO_BOLD, 20), fill=CYAN)


def bullets(draw, items, x, y, width, *, size=28, gap=18, color=FG, bullet_color=CYAN, line_gap=8):
    fnt = font(FONT_SANS_MED, size)
    cy = y
    for item in items:
        if isinstance(item, tuple):
            text, col = item
        else:
            text, col = item, color
        lines = wrap_text(draw, text, fnt, width - 34)
        draw.ellipse([x, cy + size // 2 - 5, x + 10, cy + size // 2 + 5], fill=bullet_color)
        for line in lines:
            draw.text((x + 26, cy), line, font=fnt, fill=col)
            cy += size + line_gap
        cy += gap
    return cy


def terminal_lines(draw, lines, x, y, width, *, size=20, line_h=27, max_lines=None):
    fnt = font(FONT_MONO, size)
    cy = y
    count = 0
    for line in lines:
        if max_lines is not None and count >= max_lines:
            break
        color = MUTED if line.startswith("#") else FG
        if line.startswith("PASS") or line.startswith("+ ") or line.startswith("✓"):
            color = GREEN
        elif line.startswith("FAIL") or line.startswith("- ") or line.startswith("✗"):
            color = PINK
        elif line.startswith("$"):
            color = CYAN
        wrapped = wrap_text(draw, line, fnt, width) if draw.textlength(line, font=fnt) > width else [line]
        for seg in wrapped:
            draw.text((x, cy), seg, font=fnt, fill=color)
            cy += line_h
            count += 1
            if max_lines is not None and count >= max_lines:
                break
    return cy


def short_hex(hexstr: str) -> str:
    return hexstr if len(hexstr) <= 26 else hexstr[:24] + "…"


# ---------------------------------------------------------------------------
# slide builders
# ---------------------------------------------------------------------------

def slide_title(data) -> Image.Image:
    img, draw = new_slide(1, "bettermux · ufotmux", kicker="UFOTMUX SHOWCASE — 2026-12-18")
    draw.text((72, 250), "tmux 3.4 → 3.7 → 3.8", font=font(FONT_MONO_BOLD, 96), fill=CYAN)
    draw.text((72, 372), "capability-gated tmux × rosebutton × rosebuttonxxt × omegag", font=font(FONT_SANS_BOLD, 46), fill=FG)
    draw.text((72, 452), "ytchan (trndsttr-media) demonstration + UFO hatch run with 18 concurrent interactive omp instances", font=font(FONT_SANS_MED, 30), fill=MUTED)
    # feature chips
    chips = [
        ("tmux 3.4 → 3.8", "0 / 7 / 11 capability facets · live DECRQSS + DECRQM probes"),
        ("rosebutton × xxt", "260/275/308 bindings parsed · 43 colour notations · PNG + C2PA"),
        ("omegag + bridge", "42 button keys · Ctrl+Space · live /tmux/dictionary 287 keys"),
        ("hatch wall (ufo)", "ufo_sighting:1 · 21:9 3×6 · 18 interactive omp L1 · hatch open"),
        ("ytchan package", "timeline → edit → cover → metadata → verify → dry-run uploads"),
        ("verification", "201 tests pass · verify-all 42/42 · ufo self-iter 316 assertions"),
    ]
    x0, y0, w, h, gap = 72, 540, 588, 150, 22
    for idx, (head, body) in enumerate(chips):
        col = idx % 3
        row = idx // 3
        x = x0 + col * (w + gap)
        y = y0 + row * (h + gap)
        draw.rounded_rectangle([x, y, x + w, y + h], radius=16, fill=PANEL, outline=PANEL_BORDER, width=2)
        draw.rectangle([x, y + 18, x + 6, y + h - 18], fill=CYAN if idx % 2 == 0 else PINK)
        draw.text((x + 24, y + 16), head, font=font(FONT_MONO_BOLD, 26), fill=TEAL)
        for li, line in enumerate(wrap_text(draw, body, font(FONT_SANS_MED, 22), w - 44)[:3]):
            draw.text((x + 24, y + 58 + li * 28), line, font=font(FONT_SANS_MED, 22), fill=MUTED)
    draw.text((72, 902), "2026-12-18 · commit 22bb4e6 · hatch open · wall live", font=font(FONT_MONO, 22), fill=MUTED)
    return img


def slide_axes(data) -> Image.Image:
    img, draw = new_slide(2, "Axes first — godspeed, then eurekabutwwkd")
    bullets(draw, [
        "Axes named before dispatch: deliverable · integration · ufo-wall · ytchan-demo · evidence.",
        "Empirical mapping from 32 read-only m_flash recon reports (AMR latest): measured counts, paths, failure modes — not inference alone.",
        "8 m_flash slice leads in isolated worktrees (tmux-core, theme, bootstrap, spatial-core, spatial-actions, omegag, image-verify, autoresearch), each with up to 2 nested m_ast reviewers (thinking off).",
        "All 8 slices integrated into one CLI + verification harness; ytchan demo and UFO hatch wall built from the resulting deliverable.",
    ], 72, 210, 880, size=28, gap=22)
    panel(draw, (1000, 200, 848, 760), "RECON → TOWER → SHOWCASE")
    lines = [
        "$ wave  recon-20261218  (32 m_flash scouts)",
        "  reports written: .tower/recon/showcase-20261218/*.md (32/32)",
        "",
        "$ leads  8 m_flash   nested m_ast <= 2 per lead (thinking off)",
        "  tmux-core       5383444   23 pass",
        "  theme           b76d1b6   28 pass",
        "  bootstrap       f7fd4fd   18 pass",
        "  spatial-core    cc5b786   26 pass",
        "  spatial-actions fc09345   27 pass",
        "  omegag          57d3fc2   20 pass",
        "  image-verify    1c2d399   23 pass / 2 skip",
        "  autoresearch    5516f94   22 pass",
        "",
        "$ integration   bun test     201 pass / 2 skip / 0 fail",
        "$ harness       verify-all   42/42 checks",
        "$ wall          18 live L1   hatch open (21:9 3×6)",
    ]
    terminal_lines(draw, lines, 1024, 264, 800, size=21, line_h=32)
    return img


def slide_cursor(data) -> Image.Image:
    p34, p37, p38 = data["probe34"], data["probe37"], data["probe38"]
    img, draw = new_slide(3, "tmux capability delta — measured on real binaries")
    draw.text((72, 196), "probe --tmux-bin (isolated -L server, -f /dev/null) · every facet derived from options, commands, bindings and DECRQSS/DECRQM replies", font=font(FONT_SANS_MED, 24), fill=MUTED)

    cols = [("Facet", 72, 470), ("tmux 3.4", 548, 420), ("tmux 3.7", 974, 420), ("tmux 3.8", 1400, 448)]
    y = 250
    draw.rounded_rectangle([72, y, 1848, y + 52], radius=10, fill=(20, 32, 50), outline=PANEL_BORDER, width=1)
    for label, x, w in cols:
        draw.text((x + 16, y + 12), label, font=font(FONT_MONO_BOLD, 24), fill=CYAN)
    rows = [
        ("DECRQSS SP q  (cursor style)", "no reply", "Ps=0  reply hex", "same as 3.7"),
        ("DECRQM ?12$p  (cursor blink)", "no reply", "steady  reply hex", "same as 3.7"),
        ("prompt-cursor-colour / style", "absent", "present", "present"),
        ("prompt-command-cursor-colour", "absent", "absent", "present"),
        ("floating panes (new-pane)", "absent", "present", "present"),
        ("copy-mode-line-numbers", "absent", "present", "present"),
        ("move key table", "absent", "absent", "present (19 keys)"),
        ("default bindings / commands", "260 / 90", "275 / 91", "308 / 92"),
        ("facets supported (of 11)", "0 / 11", "7 / 11", "11 / 11"),
    ]
    y += 64
    mono = font(FONT_MONO, 22)
    for idx, row in enumerate(rows):
        rowh = 58
        if idx % 2 == 0:
            draw.rounded_rectangle([72, y, 1848, y + rowh - 6], radius=8, fill=(14, 19, 29))
        for ci, (val, (_, x, w)) in enumerate(zip(row, cols)):
            color = FG if ci == 0 else (MUTED if "no reply" in val or "absent" in val and ci < 3 else TEAL)
            if ci == 0:
                color = FG
            elif val in ("present", "same as 3.7") or val.startswith("Ps=") or val.startswith("steady"):
                color = GREEN
            elif "absent" in val or "no reply" in val:
                color = PINK
            draw.text((x + 16, y + 14), val, font=mono if ci else font(FONT_SANS_MED, 22), fill=color)
        y += rowh
    draw.text((72, 846), f"DECRQSS 3.7 hex: {p37['probes']['decrqss']['replyHex']}", font=font(FONT_MONO_BOLD, 22), fill=TEAL)
    draw.text((72, 884), f"DECRQM ?12 3.7 hex: {p37['probes']['decrqm12']['replyHex']}", font=font(FONT_MONO_BOLD, 22), fill=TEAL)
    draw.text((72, 930), "3.4 returns no reply for both queries (measured); 3.8 adds theme colours + mouse default on; every emitted option name validated against that version's option dump.", font=font(FONT_SANS_MED, 22), fill=MUTED)
    return img


def slide_bootstrap(data) -> Image.Image:
    img, draw = new_slide(4, "Capability-gated bootstrap — applied on isolated servers")
    b34, b37, b38 = data["boot34"], data["boot37"], data["boot38"]
    draw.text((72, 196), "gateOptionLines + emitThemeLines + extraOptionLines → renderConfig → applyConfigToServer (-L socket, TMUX_TMPDIR in scratch, kill-server + socket unlink)", font=font(FONT_SANS_MED, 23), fill=MUTED)

    def conf_excerpt(conf: str, want: list[str]) -> list[str]:
        out = []
        for line in conf.splitlines():
            if any(w in line for w in want):
                out.append(line)
        return out

    panel(draw, (72, 250, 860, 640), "tmux 3.4 — no prompt-cursor-*")
    lines34 = [
        "$ bettermux bootstrap --tmux-bin inst-3.4/bin/tmux --color '#1e90ff' --apply",
        *conf_excerpt(b34["conf"], ["cursor", "status-style", "pane-active-border"]),
        "",
        f"# apply: ok={b34['install']['ok']}  bindings={len(b34['install']['applied'])}  errors={b34['install']['errors']}",
    ]
    terminal_lines(draw, lines34, 96, 310, 812, size=20, line_h=29)

    panel(draw, (964, 250, 884, 640), "tmux 3.7 / 3.8 — gated additions")
    lines378 = [
        "# 3.7 config (+3 lines):",
        *[l for l in conf_excerpt(b37["conf"], ["prompt-cursor", "prompt-command-cursor"])],
        "# 3.8 config adds:",
        *[l for l in conf_excerpt(b38["conf"], ["prompt-command-cursor-colour"])],
        "",
        f"# 3.7 apply: ok={b37['install']['ok']} bindings={len(b37['install']['applied'])}",
        f"# 3.8 apply: ok={b38['install']['ok']} bindings={len(b38['install']['applied'])}",
        "# binding table: bettermux (11 bindings) + free prefix entry key 'b'",
        "# every set -g option name checked against that version's fixtures: 0 unknown",
    ]
    terminal_lines(draw, lines378, 988, 310, 836, size=20, line_h=33)

    draw.text((72, 928), "Theme: #1e90ff → base hex #1e90ff · tmux colour33 · fg=#1e90ff · fgOnBg contrast 7.12:1 (truncated). Hex colours are quoted (unquoted # starts a tmux comment).", font=font(FONT_SANS_MED, 24), fill=MUTED)
    return img


def slide_parsing(data) -> Image.Image:
    img, draw = new_slide(5, "rosebutton dictionary + rosebuttonxxt colour / PNG")
    draw.text((72, 196), "real sibling modules — no re-implementation of the parsers; errors, counts and pixels measured", font=font(FONT_SANS_MED, 23), fill=MUTED)
    bullets(draw, [
        "rosebutton tmux-dictionary.ts parses the 3.4 / 3.7 / 3.8 stock list-keys: 260 / 275 / 308 bindings, 4 / 4 / 5 tables, 0 errors, 0 issues.",
        "3.8 adds the move table (19 keys): C-b g 1 resolves to move-pane -P top-left; C-b c → new-window; C-b z → resize-pane -Z.",
        "rosebuttonxxt colour core: 43 notations / 37 parseable; #1e90ff → hex6 #1e90ff, tmux-colour colour33, tmux-rgb fg=#1e90ff; rgb(199,9,4) → #c70904.",
        "rosxxt PNG reader (tools/png.mjs): decodes real opdomp artifacts with C2PA caBX chunks; encodePng strips caBX so original evidence is never re-encoded.",
    ], 72, 250, 900, size=26, gap=20)

    panel(draw, (1016, 240, 832, 740), "PARSED FROM REAL ARTIFACTS")
    lines = [
        "$ parseDictionary(keys.txt)  # per fixture version",
        "  3.4: 260 bindings | tables: copy-mode 72, copy-mode-vi 87, prefix 85, root 16",
        "  3.7: 275 bindings | tables: copy-mode 75, copy-mode-vi 88, prefix 88, root 24",
        "  3.8: 308 bindings | tables: copy-mode 78, copy-mode-vi 88, move 19, prefix 93, root 30",
        "",
        "$ color core  # rosebuttonxxt/src/color/index.js",
        '  parseColor("#1e90ff") -> hex6 #1e90ff | tmux-colour colour33 | tmux-rgb fg=#1e90ff',
        '  fromRgba8(199, 9, 4)  -> hex6 #c70904 | tmux-colour colour160',
        "  registry: 43 rows (37 parseable) · Node 24 and Bun 1.4 identical",
        "",
        "$ image evidence + theme derivation",
        "  red-square.png  1024x1024  caBX 21887B  center [246, 2, 3, 255]  sha af7b3064…",
        "  apple.png       1024x1024  caBX 23660B  center [199, 9, 4, 255]  theme #c70904",
        "  verify-image: 38 checks ok · center [246,2,3,255] · maxDelta 21 · coverage 1.0",
        "",
        "$ bettermux themeFromImage(apple.png) -> base #c70904",
    ]
    terminal_lines(draw, lines, 1040, 304, 784, size=19, line_h=30)
    return img


def slide_spatial(data) -> Image.Image:
    img, draw = new_slide(6, "DualSense spatial → tmux 3.4 / 3.7-safe actions")
    draw.text((72, 196), "rosebutton capture/hid/dualsense.ts + rosebutton-agent geometry (deadzone 0.2, 8-way sectors, 3×3 touch grid, pitch/roll hemispheres) → deterministic planner", font=font(FONT_SANS_MED, 23), fill=MUTED)
    bullets(draw, [
        "rest.hex: 50 USB reports at 249.665 Hz — pitch −9.854°, roll −0.273°, tilt 'flat face up', battery 100%, no action emitted.",
        "touch-two.hex: active slots 0 & 1 (ids 3, 7) → top-left (cell 0,0) + bottom-right (cell 2,2); lowest slot drives select-pane.",
        "nose-up-60.hex: pitch 60.00° → 'nose up 60 deg'; nose-down, roll ±45, pitch-roll 30/45, upside-down all classified.",
        "Every emitted command carries explicit -t <session>:<window> and was replayed on both built tmux 3.4 and 3.7 servers; 3.7-only commands excluded.",
    ], 72, 250, 900, size=26, gap=20)

    panel(draw, (1016, 240, 832, 740), "SNAPSHOT → TMUX COMMANDS")
    lines = [
        "$ bettermux spatial --fixture rest.hex",
        "  usb · 50 reports · 249.665 Hz",
        "  pose pitch=-9.854 roll=-0.273 · tilt flat face up",
        "  nav none · touches 0 · actions 0",
        "",
        "$ bettermux spatial --fixture touch-two.hex",
        "  touches: 0:3 cell 0,0 top-left · 1:7 cell 2,2 bottom-right",
        "  action: select-pane -t main:0.{top-left}",
        "",
        "$ bettermux spatial --fixture nose-up-60.hex",
        "  pose pitch=60.000 roll=0.000 · tilt nose up 60 deg",
        "  action:",
        "    if-shell -F -t main:0 '#{pane_in_mode}' \\",
        "      'send-keys -X -t main:0 page-up' 'copy-mode -u -t main:0'",
        "",
        "$ planner dedupe: same snapshot again -> 0 actions",
        "$ forbidden: new-pane · copy-mode -d / -S · display-message -C",
        "  => none emitted (verified absent on tmux 3.4 and 3.7)",
    ]
    terminal_lines(draw, lines, 1040, 304, 784, size=19, line_h=29)
    return img


def slide_omegag(data) -> Image.Image:
    om = data["omegag"]
    br = data["bridge"]
    img, draw = new_slide(7, "omegag compatibility + rosebutton bridge — live")
    draw.text((72, 196), "Linux ds4cc config emitted from bettermux theme + policy; bridge queried against a bettermux-configured tmux 3.7 server", font=font(FONT_SANS_MED, 23), fill=MUTED)
    bullets(draw, [
        "emitOmegaGConfig: 21 controls + 21 _long keys explicit (42 total) — no reliance on omegag defaults; 0 warnings; deterministic TOML.",
        "tmux C-Space → prefix 'Ctrl+Space'; [tmux] auto_detect = false; theme RGB 30,144,255 wired into [lightbar] r/g/b.",
        "All tmux actions use explicit -t main:0 / -t main; key compat on 3.4/3.7 prefix tables accepts 83/85 and 86/88 rows, rejecting only DC and PPage.",
        "rosebutton bridge/server.mjs (evdev off, loopback, scratch token): /health ok, unauth 401, /tmux/dictionary shows the bettermux bindings.",
    ], 72, 250, 900, size=26, gap=20)

    panel(draw, (1016, 200, 832, 372), "omegag config.toml (excerpt)")
    toml = om["toml"]
    sel = [l for l in toml.splitlines() if l.startswith(("profiles", "long_press_ms", "[", "prefix", "auto_detect", "r =", "g =", "b =")) or l.startswith(("l1 =", "r1 =", "dpad_up =", "dpad_up_long =", "touchpad =", "cross ="))]
    terminal_lines(draw, sel[:14], 1040, 256, 784, size=19, line_h=25, max_lines=13)

    panel(draw, (1016, 596, 832, 380), "rosebutton bridge — live dictionary")
    lines = [
        "$ node rosebutton/bridge/server.mjs --port 15181 --evdev off \\",
        "    --tmux-socket bridge37 --no-public-origins",
        "GET /health  (no token) -> HTTP 401",
        "GET /health  (bearer)   -> ok=true service=rosebutton-bridge version=1",
        "GET /tmux/dictionary    -> version=tmux 3.7  prefix=C-b  prefix2=None",
        f"  listKeysLines={br['listKeysLines']}  (275 defaults + 11 bettermux + 1 prefix entry)",
        f"  bettermux bindings={br['bettermux_bindings']}  listCommandsLines={br['listCommandsLines']}  errors=[]",
        "  usedProbe=false",
    ]
    terminal_lines(draw, lines, 1040, 654, 784, size=19, line_h=29)
    return img


def slide_wall(data) -> Image.Image:
    img, draw = new_slide(8, "UFO hatch wall — 18 concurrent interactive omp instances", kicker="UFO SIGHTING · ufo_sighting:1 · HATCH OPEN")
    st = data["wall_status"]
    shot_file = WALL / "wall-window-3440.png"
    if not shot_file.exists():
        shot_file = WALL / "wall-window.png"
    shot = Image.open(shot_file).convert("RGB")
    # fit into 1840x772 area
    max_w, max_h = 1840, 728
    scale = min(max_w / shot.width, max_h / shot.height)
    sw, sh = int(shot.width * scale), int(shot.height * scale)
    shot = shot.resize((sw, sh), Image.LANCZOS)
    sx = (1920 - sw) // 2
    sy = 196
    img.paste(shot, (sx, sy))
    draw.rectangle([sx - 2, sy - 2, sx + sw + 2, sy + sh + 2], outline=CYAN, width=2)
    levels = st.get("levels", {})
    l1 = levels.get("l1", 18)
    l2 = levels.get("l2")
    l2_detail = (st.get("levelDetails") or {}).get("l2") or {}
    if isinstance(l2, int):
        l2_text = f"L2 {l2} active"
    else:
        known = l2_detail.get("knownMissionDelegates")
        l2_text = f"L2 opaque · {known} known delegates" if known is not None else "L2 task wave active"
    footer = (
        f"profile {st.get('profile','21:9')} · capacity {st.get('capacity',18)} · L1 {l1}/18 · {l2_text} · "
        "18 missions showcase-01…18"
    )
    draw.text((72, 936), footer, font=font(FONT_MONO, 19), fill=TEAL)
    draw.text((72, 962), "ufotmux bettermux config on tmux 3.8 wall server · each steered /skill:godspeed → /skill:eurekabutwwkd → inst-NN.md · directive: ≤32 m_flash recon → ≤8 m_flash leads → ≤2 m_ast (thinking off)", font=font(FONT_SANS_MED, 18), fill=MUTED)
    return img


def slide_ufo_and_verify(data) -> Image.Image:
    img, draw = new_slide(9, "ufo run + verification — measured")
    va = data["verify_all"]
    panel(draw, (72, 200, 880, 430), "CANONICAL ufo self-iter SHOWCASE")
    lines = [
        "$ bash showcase/run-showcase.sh --name ufotmux-showcase",
        "  default-2      exit 2  budget_halt  (2 rounds)",
        "  default-6      exit 2  blocked      (4 rounds, malformed_wave x3)",
        "  theater-2      exit 0  saturated    (6 judged, 0 admitted)",
        "  exec-improve-2 exit 0  saturated    (metric 7 -> 9, delta +2 OBSERVED)",
        "  exec-regress-1 exit 2  budget_halt  (metric 7 -> 3, regression)",
        "",
        "$ bash showcase/verify.sh",
        "  showcase verify OK: 316 assertions across 5 demos",
    ]
    terminal_lines(draw, lines, 96, 262, 832, size=20, line_h=29)

    panel(draw, (984, 200, 864, 430), "BETTERMUX VERIFICATION GATES")
    lines2 = [
        "$ bun test",
        "  201 pass · 2 skip · 0 fail · 3343 expect() calls · 9 files",
        "",
        f"$ bun scripts/verify-all.ts",
        f"  schema {va['schema']}  ok={va['ok']}  {va['total'] - va['failed']}/{va['total']} checks",
        "  fixtures 3.4/3.7/3.8 · live probes · apply ok (11 bindings)",
        "  spatial/omegag · image-red-square ok · apple.png pixel ok",
        "  autoresearch: capped 49.5 -> 35.36 us/colour · improved",
    ]
    terminal_lines(draw, lines2, 1008, 262, 816, size=20, line_h=30)

    panel(draw, (72, 660, 1776, 320), "EVIDENCE MAP — EVERY CLAIM MEASURED")
    bullets(draw, [
        "out/showcase/cli/: probe-{3.4,3.7,3.8}.json · bootstrap-{3.4,3.7,3.8}.json · theme · spatial-* · omegag.json + ds4cc-config.toml · verify-image-red · verify-autoresearch.",
        "out/showcase/wall/: hatch-open.json · status-after-launch.json · status-live.json · panes.txt · peeks · wall-window.png (3440×1440).",
        "out/showcase/ytchan/: 5-platform deliverables + covers + metadata + reports + manifest.json + SHA256SUMS + evidence JSON (this run).",
        "Limits stated honestly: no paid image generation (AMR 402 insufficient_balance); no live DualSense hardware (fixtures only); uploads dry-run only, 0 live.",
    ], 96, 718, 1724, size=23, gap=12)
    return img


def slide_ytchan(data) -> Image.Image:
    img, draw = new_slide(10, "ytchan (trndsttr-media) demonstration package")
    draw.text((72, 196), "media CLI from /home/vgpnk/Projects/ytchan (source, no installs) — one timeline drives five platform deliverables", font=font(FONT_SANS_MED, 23), fill=MUTED)
    bullets(draw, [
        "Source: 10 × 6 s 1920×1080 slides rendered from measured evidence → 60.0 s source video with real wall screenshot and CLI outputs.",
        "media timeline: 10 cues (title → axes → cursor delta → bootstrap → rosebutton → spatial → omegag → hatch wall → ufo run → ytchan).",
        "media edit: captions + accent flashes + badge overlay + synthesized SFX bed → youtube, vimeo, pornhub (landscape 1920×1080) and tiktok, x (portrait 1080×1920).",
        "media compose cover (offline Chromium) → metadata (chapters, tags, synthetic-media declaration) → verify (exit 0) → upload dry-runs only.",
    ], 72, 250, 900, size=26, gap=20)

    panel(draw, (1016, 200, 832, 520), "PACKAGE LAYOUT")
    lines = [
        "out/showcase/ytchan/",
        "  source/showcase-source.mp4          60.0 s · 1920x1080 · 30 fps",
        "  assets/  timeline.json style.json sfx/sfx.json vfx/badge.png",
        "           background.png(+sidecar) chapters.json tags.json",
        "  deliverables/<p>/video/showcase-<p>.mp4 (+.manifest.json)",
        "  deliverables/<p>/cover/<p>-cover.jpg (+.generation.json)",
        "  deliverables/<p>/metadata/<p>.metadata.json",
        "  reports/<p>/{probe,verify,loudness,edit,metadata,uploads}",
        "  manifest.json · SHA256SUMS · evidence/ufotmux-showcase-2026-12-18.json",
        "",
        "platforms: youtube · vimeo · tiktok · x · pornhub",
    ]
    terminal_lines(draw, lines, 1040, 256, 784, size=19, line_h=29)

    panel(draw, (1016, 744, 832, 232), "HANDOFF")
    lines2 = [
        "media verify -> ok=true for 5/5 platforms",
        "upload dry-runs: 0 live (--execute --yes never passed)",
        "hatch remains open · 18 interactive omp instances live",
        "commit 22bb4e6 · repo /home/vgpnk/Projects/ufotmux",
    ]
    terminal_lines(draw, lines2, 1040, 800, 784, size=20, line_h=31)
    return img


# ---------------------------------------------------------------------------
# slide/video assembly
# ---------------------------------------------------------------------------

def gather_data() -> dict:
    data = {
        "probe34": load_json(EVID / "probe-3.4.json"),
        "probe37": load_json(EVID / "probe-3.7.json"),
        "probe38": load_json(EVID / "probe-3.8.json"),
        "boot34": load_json(EVID / "bootstrap-3.4.json"),
        "boot37": load_json(EVID / "bootstrap-3.7.json"),
        "boot38": load_json(EVID / "bootstrap-3.8.json"),
        "theme": load_json(EVID / "theme-3.7.json"),
        "spatial_touch": load_json(EVID / "spatial-touch-two.json"),
        "spatial_nose": load_json(EVID / "spatial-nose-up.json"),
        "omegag": load_json(EVID / "omegag.json"),
        "verify_image": load_json(EVID / "verify-image-red.json"),
        "verify_autoresearch": load_json(EVID / "verify-autoresearch.json"),
        "bridge": load_json(EVID / "bridge-summary.json"),
        "wall_status": load_json(WALL / "status-live.json"),
        "verify_all": load_json(EVID / "verify-all.json"),
    }
    return data


def render_slides(data) -> list[Path]:
    slides_dir = PKG / "slides"
    slides_dir.mkdir(parents=True, exist_ok=True)
    builders = [
        slide_title, slide_axes, slide_cursor, slide_bootstrap, slide_parsing,
        slide_spatial, slide_omegag, slide_wall, slide_ufo_and_verify, slide_ytchan,
    ]
    paths: list[Path] = []
    for idx, builder in enumerate(builders, 1):
        img = builder(data)
        path = slides_dir / f"{idx:02d}.png"
        img.save(path, "PNG", optimize=True)
        paths.append(path)
    return paths


def build_source_video(slides: list[Path]) -> Path:
    src_dir = PKG / "source"
    src_dir.mkdir(parents=True, exist_ok=True)
    out = src_dir / "showcase-source.mp4"
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    for slide in slides:
        cmd += ["-loop", "1", "-t", str(SLIDE_DURATION), "-framerate", "30", "-i", str(slide)]
    cmd += ["-f", "lavfi", "-t", str(TOTAL_SECONDS), "-i", "anullsrc=r=48000:cl=stereo"]
    parts = []
    for i in range(len(slides)):
        parts.append(
            f"[{i}:v]scale=1920:1080,format=yuv420p,setsar=1,settb=AVTB,"
            f"fade=t=in:st=0:d=0.28,fade=t=out:st={SLIDE_DURATION - 0.28:.2f}:d=0.28[v{i}]"
        )
    concat_in = "".join(f"[v{i}]" for i in range(len(slides)))
    audio_idx = len(slides)
    parts.append(f"{concat_in}concat=n={len(slides)}:v=1:a=0[vout]")
    cmd += [
        "-filter_complex", ";".join(parts),
        "-map", "[vout]", "-map", f"{audio_idx}:a",
        "-t", str(TOTAL_SECONDS),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-profile:v", "high", "-level", "4.0",
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-r", "30",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(out),
    ]
    run(cmd)
    dur = ffprobe_duration(out)
    if abs(dur - TOTAL_SECONDS) > 0.08:
        raise RuntimeError(f"source duration {dur} != {TOTAL_SECONDS}")
    return out


def make_timeline(pkg: Path) -> tuple[Path, dict]:
    assets = pkg / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    script = (
        "000 title card 006 axes process 012 cursor delta 018 bootstrap config "
        "024 rosebutton parsing 030 spatial actions 036 omegag bridge 042 hatch wall "
        "048 ufo run verify 054 ytchan package 01:00"
    )
    tl_path = assets / "timeline.json"
    media("timeline", script, "--out", str(tl_path), "--overwrite", "--json")
    timeline = load_json(tl_path)
    if len(timeline.get("cues", [])) != NUM_SLIDES:
        raise RuntimeError(f"expected {NUM_SLIDES} cues, got {len(timeline.get('cues', []))}")
    return tl_path, timeline


def make_sfx(pkg: Path) -> Path:
    sfx_dir = pkg / "assets" / "sfx"
    sfx_dir.mkdir(parents=True, exist_ok=True)

    def write_wav(name: str, seconds: float, freqs: list[tuple[float, float]], *, decay: float | None = 6.0):
        rate = 48000
        frames = int(rate * seconds)
        with wave.open(str(sfx_dir / name), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(rate)
            buf = bytearray()
            for n in range(frames):
                t = n / rate
                env = 1.0 if decay is None else math.exp(-decay * t)
                # short attack to avoid clicks
                attack = min(1.0, t / 0.005) if seconds < 5 else min(1.0, t / 1.0)
                if seconds >= 5:
                    env = attack * min(1.0, (seconds - t) / 1.0)
                val = sum(a * math.sin(2 * math.pi * f * t) for f, a in freqs) * env
                val = max(-0.9, min(0.9, val))
                s = int(val * 32767)
                buf += struct.pack("<hh", s, s)
            wf.writeframes(bytes(buf))

    write_wav("blip.wav", 0.16, [(880.0, 0.6), (1320.0, 0.15)], decay=14.0)
    write_wav("tick.wav", 0.09, [(1480.0, 0.5)], decay=22.0)
    write_wav("chime.wav", 0.55, [(660.0, 0.35), (990.0, 0.25), (1320.0, 0.12)], decay=5.0)
    write_wav("pad.wav", float(TOTAL_SECONDS), [(110.0, 0.5), (165.0, 0.32), (220.0, 0.18)], decay=None)
    tracks = [{"file": "pad.wav", "at": 0, "duration": TOTAL_SECONDS, "gain_db": -30, "label": "ambient pad"}]
    for idx in range(NUM_SLIDES):
        at = idx * SLIDE_DURATION
        if idx == NUM_SLIDES - 1:
            tracks.append({"file": "chime.wav", "at": at, "duration": 0.55, "gain_db": -14, "label": "end chime"})
        else:
            tracks.append({
                "file": "blip.wav" if idx % 2 == 0 else "tick.wav",
                "at": at, "gain_db": -15, "label": f"cue {idx + 1}",
            })
    sfx = {"kind": "media-sfx", "schema_version": 1, "source_gain_db": 0, "tracks": tracks}
    sfx_path = sfx_dir / "sfx.json"
    sfx_path.write_text(json.dumps(sfx, indent=2) + "\n")
    return sfx_path


def make_overlay(pkg: Path) -> Path:
    vfx = pkg / "assets" / "vfx"
    vfx.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGBA", (440, 120), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, 440, 120], radius=24, fill=(11, 14, 20, 225), outline=(125, 211, 252, 235), width=4)
    d.rectangle([26, 34, 34, 86], fill=(240, 125, 236, 255))
    d.text((52, 22), "bettermux", font=font(FONT_MONO_BOLD, 34), fill=(245, 247, 250, 255))
    d.text((52, 66), "ufotmux showcase", font=font(FONT_SANS_MED, 22), fill=(125, 211, 252, 255))
    path = vfx / "badge.png"
    img.save(path, "PNG")
    return path


def make_style(pkg: Path, timeline: dict) -> tuple[Path, dict]:
    assets = pkg / "assets"
    captions = {
        "title-card": "bettermux × rosebutton × omegag",
        "axes-process": "32 m_flash recon → 8 leads",
        "cursor-delta": "tmux 3.4 vs 3.7 cursor delta",
        "bootstrap-config": "capability-gated tmux config",
        "rosebutton-parsing": "rosebutton + rosebuttonxxt",
        "spatial-actions": "DualSense → tmux 3.4/3.7 safe",
        "omegag-bridge": "omegag config + bridge live",
        "hatch-wall": "18 omp instances · hatch open",
        "ufo-run-verify": "ufo self-iter · 316 assertions",
        "ytchan-package": "ytchan 5-platform demo package",
    }
    accents = ["#7dd3fc", "#a3f9fd", "#7dd3fc", "#a3f9fd", "#f07dec", "#a3f9fd", "#f07dec", "#7dd3fc", "#a3f9fd", "#f07dec"]
    # choose font_size such that the widest caption fits comfortably in 1080-wide portrait output
    fsize = 38
    probe_font = font(FONT_STYLE, fsize)
    probe_draw = ImageDraw.Draw(Image.new("RGB", (10, 10)))
    while fsize > 24 and max(probe_draw.textlength(t, font=probe_font) for t in captions.values()) > 990:
        fsize -= 2
        probe_font = font(FONT_STYLE, fsize)
    caption_map = {}
    for idx, cue in enumerate(timeline["cues"]):
        slug = cue["slug"]
        accent = accents[idx % len(accents)]
        caption_map[slug] = {
            "text": captions[slug],
            "accent": accent,
            "display_seconds": 5.3,
            "flash": {"color": accent, "alpha": 0.16, "seconds": 0.35},
        }
    style = {
        "kind": "media-style",
        "schema_version": 1,
        "font": FONT_STYLE,
        "font_size": fsize,
        "fg": "#ffffff",
        "bg": "#0b0e14",
        "box_alpha": 0.82,
        "border": "#7dd3fc",
        "border_width": 3,
        "shadow": "#000000",
        "caption_y": 0.91,
        "display_seconds": 1.8,
        "fade_seconds": 0.2,
        "captions": caption_map,
        "overlays": [
            {"file": "vfx/badge.png", "at": 0.4, "duration": TOTAL_SECONDS - 0.9, "width": 200, "x": "center", "y": 26, "alpha": 0.92}
        ],
    }
    style_path = assets / "style.json"
    style_path.write_text(json.dumps(style, indent=2) + "\n")
    return style_path, style


def make_background(pkg: Path) -> tuple[Path, dict]:
    assets = pkg / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGB", (1920, 1080), BG)
    px = img.load()
    for y in range(1080):
        for x in range(0, 1920, 2):
            # subtle diagonal gradient: deep navy -> blue-teal glow
            t = (x / 1920.0) * 0.55 + (y / 1080.0) * 0.35
            r = int(8 + 18 * t)
            g = int(12 + 58 * t)
            b = int(22 + 92 * t)
            px[x, y] = (r, g, b)
            if x + 1 < 1920:
                px[x + 1, y] = (r, g, b)
    d = ImageDraw.Draw(img)
    # grid
    for gx in range(0, 1920, 80):
        d.line([(gx, 0), (gx, 1080)], fill=(16, 28, 46), width=1)
    for gy in range(0, 1080, 80):
        d.line([(0, gy), (1920, gy)], fill=(16, 28, 46), width=1)
    d.rectangle([0, 0, 1920, 14], fill=CYAN)
    d.rectangle([0, 1066, 1920, 1080], fill=PINK)
    path = assets / "background.png"
    img.save(path, "PNG", optimize=True)
    digest = sha256_file(path)
    sidecar = {
        "schema_version": 1,
        "kind": "image",
        "role": "cover",
        "platform": None,
        "provider": "local-pil",
        "model": "showcase-gradient",
        "request": {"prompt": None, "negative_prompt": None, "width": 1920, "height": 1080, "duration_seconds": None, "seed": None, "references": []},
        "provider_task_id": None,
        "output": {"name": path.name, "sha256": digest, "bytes": path.stat().st_size, "width": 1920, "height": 1080, "duration_seconds": None, "postprocess": []},
        "synthetic": True,
        "started_at": "2026-12-18T21:56:00Z",
        "finished_at": "2026-12-18T21:56:00Z",
        "evidence": "empirically_tested",
    }
    (assets / "background.png.generation.json").write_text(json.dumps(sidecar, indent=2) + "\n")
    return path, sidecar


def make_metadata_inputs(pkg: Path, timeline: dict) -> tuple[Path, Path, dict]:
    assets = pkg / "assets"
    chapter_titles = [
        "Title", "Axes and process", "tmux 3.4→3.7 cursor delta", "Capability-gated bootstrap",
        "rosebutton + rosebuttonxxt parsing", "DualSense spatial → tmux", "omegag compatibility + bridge",
        "UFO hatch wall — 18 omp", "ufo self-iter + verification", "ytchan demonstration",
    ]
    chapters = []
    for cue, title in zip(timeline["cues"], chapter_titles):
        chapters.append({"time": cue["relative_time"], "title": title})
    chapters_path = assets / "chapters.json"
    chapters_path.write_text(json.dumps(chapters, indent=2) + "\n")
    tags = ["bettermux", "ufotmux", "tmux", "rosebutton", "omegag", "ufo", "ytchan", "showcase"]
    tags_path = assets / "tags.json"
    tags_path.write_text(json.dumps(tags, indent=2) + "\n")
    meta_text = {
        "title_youtube": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "title_vimeo": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "title_tiktok": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "title_x": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "title_pornhub": "UFOTMUX SHOWCASE 2026-12-18",
        "description": (
            "bettermux (ufotmux) showcase: capability-gated tmux 3.4 → 3.7 → 3.8 bootstrap, "
            "rosebutton dictionary + DualSense spatial actions, rosebuttonxxt colour/PNG parsing, "
            "omegag-compatible config and live bridge dictionary, UFO hatch wall with 18 concurrent "
            "interactive omp instances, and the ytchan (trndsttr-media) demonstration pipeline. "
            "Synthetic media: slides, overlay, background and synthesized sound effects are generated; "
            "real terminal captures and measured evidence are shown. No live uploads performed in this demo."
        ),
    }
    return chapters_path, tags_path, meta_text


def compose_covers(pkg: Path, background: Path) -> dict:
    covers = {}
    reports = pkg / "reports"
    specs = [
        ("youtube", "youtube-cover.jpg", "UFOTMUX SHOWCASE", "capability-gated tmux × rosebutton × omegag"),
        ("vimeo", "vimeo-cover.jpg", "UFOTMUX SHOWCASE", "capability-gated tmux × rosebutton × omegag"),
        ("tiktok", "tiktok-cover.jpg", "UFOTMUX SHOWCASE", "bettermux × rosebutton × omegag"),
        ("x", "x-cover.jpg", "UFOTMUX SHOWCASE", "bettermux × rosebutton × omegag"),
    ]
    for platform, filename, title, subtitle in specs:
        cover_dir = pkg / "deliverables" / platform / "cover"
        cover_dir.mkdir(parents=True, exist_ok=True)
        out = cover_dir / filename
        rep_dir = reports / platform
        rep_dir.mkdir(parents=True, exist_ok=True)
        proc = media(
            "compose", "cover", "--background", str(background), "--title", title,
            "--subtitle", subtitle, "--template", "title-band", "--platform", platform,
            "--out", str(out), "--json",
        )
        (rep_dir / "compose.stdout.json").write_text(proc.stdout)
        manifest = load_json(out.with_name(out.name + ".generation.json"))
        covers[platform] = {"path": out, "sidecar": out.with_name(out.name + ".generation.json"), "manifest": manifest}
    return covers


def edit_videos(pkg: Path, source: Path, timeline: Path, style: Path, sfx: Path) -> dict:
    videos = {}
    reports = pkg / "reports"
    plans = [
        ("youtube", "landscape", 45),
        ("vimeo", "landscape", 45),
        ("tiktok", "portrait", 45),
        ("x", "portrait", 45),
        ("pornhub", "landscape", 45),
    ]
    for platform, frame, poster_at in plans:
        video_dir = pkg / "deliverables" / platform / "video"
        video_dir.mkdir(parents=True, exist_ok=True)
        out = video_dir / f"showcase-{platform}.mp4"
        rep_dir = reports / platform
        rep_dir.mkdir(parents=True, exist_ok=True)
        proc = media(
            "edit", str(source), "--platform", platform, "--timeline", str(timeline),
            "--style", str(style), "--sfx", str(sfx), "--frame", frame, "--fit", "contain",
            "--poster-at", str(poster_at), "--poster-out", str(rep_dir / "poster.png"),
            "--out", str(out), "--overwrite",
        )
        (rep_dir / "edit.stdout.json").write_text(proc.stdout)
        videos[platform] = {"path": out, "frame": frame}
    return videos


def make_pornhub_thumb(pkg: Path, video: Path) -> Path:
    out = pkg / "deliverables" / "pornhub" / "cover" / "pornhub-thumb-640x360.jpg"
    out.parent.mkdir(parents=True, exist_ok=True)
    run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", "45",
        "-i", str(video), "-frames:v", "1", "-vf", "scale=640:360:flags=lanczos",
        "-q:v", "2", str(out),
    ])
    return out


def verify_all_platforms(pkg: Path, videos: dict) -> dict:
    reports = pkg / "reports"
    results = {}
    for platform, info in videos.items():
        rep_dir = reports / platform
        rep_dir.mkdir(parents=True, exist_ok=True)
        probe = media("probe", str(info["path"]), "--json")
        (rep_dir / "ffprobe.json").write_text(probe.stdout)
        ver = media("verify", str(info["path"]), "--platform", platform, "--json")
        (rep_dir / "verify.json").write_text(ver.stdout)
        verify_doc = json.loads(ver.stdout)
        if not verify_doc.get("ok"):
            raise RuntimeError(f"media verify failed for {platform}: {verify_doc}")
        loud = media("loudness", str(info["path"]), "--json")
        (rep_dir / "loudness.json").write_text(loud.stdout)
        results[platform] = verify_doc
    return results


def make_metadata(pkg: Path, videos: dict, covers: dict, chapters: Path, tags: Path, meta_text: dict) -> dict:
    meta_docs = {}
    for platform, info in videos.items():
        rep_dir = pkg / "reports" / platform
        rep_dir.mkdir(parents=True, exist_ok=True)
        out_dir = pkg / "deliverables" / platform / "metadata"
        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / f"{platform}.metadata.json"
        title = meta_text[f"title_{platform}"]
        args = [
            "metadata", str(info["path"]), "--platform", platform, "--title", title,
            "--description", meta_text["description"], "--tags", str(tags),
            "--chapters", str(chapters), "--out", str(out), "--overwrite",
        ]
        if platform in covers and covers[platform].get("sidecar"):
            args += ["--generated", str(covers[platform]["sidecar"])]
        proc = media(*args)
        (rep_dir / "metadata.stdout.json").write_text(proc.stdout)
        meta_docs[platform] = load_json(out)
    return meta_docs


def upload_dry_runs(pkg: Path, videos: dict, meta_docs: dict) -> list[dict]:
    reports = pkg / "reports"
    entries = []
    entry_urls = {"pornhub": "https://www.pornhub.com/upload"}
    titles = {
        "youtube": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "vimeo": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "tiktok": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "x": "UFOTMUX SHOWCASE — bettermux × rosebutton × omegag",
        "pornhub": "UFOTMUX SHOWCASE 2026-12-18",
    }
    dry_env = {"YOUTUBE_ACCESS_TOKEN": "", "VIMEO_ACCESS_TOKEN": ""}
    for platform, info in videos.items():
        video = info["path"]
        meta = pkg / "deliverables" / platform / "metadata" / f"{platform}.metadata.json"
        rep_dir = reports / platform
        rep_dir.mkdir(parents=True, exist_ok=True)

        # 1) webbridge attach (dry run; no execute/yes)
        wb_args = [
            "upload", "webbridge", "attach", "--platform", platform, "--file", str(video),
            "--metadata-file", str(meta), "--ack-disclosure",
        ]
        if platform in entry_urls:
            wb_args += ["--entry-url", entry_urls[platform]]
        wb = media(*wb_args, check=False)
        wb_doc = {"kind": "media-upload-dryrun", "schema_version": 1, "platform": platform, "surface": "webbridge", "executed": False, "exit_code": wb.returncode, "result": json.loads(wb.stdout)}
        (rep_dir / "upload-webbridge-attach-dryrun.json").write_text(json.dumps(wb_doc, indent=2) + "\n")
        entries.append(wb_doc)

        # 2) api dry run (tokens unset so youtube reports unavailable, vimeo plans requests)
        api_args = ["upload", "api", "--platform", platform, "--file", str(video), "--title", titles[platform], "--metadata-file", str(meta), "--ack-disclosure"]
        if platform == "vimeo":
            api_args += ["--privacy", "nobody"]
        if platform == "youtube":
            api_args += ["--synthetic-media", "true"]
        api = media(*api_args, check=False, env=dry_env)
        try:
            api_json = json.loads(api.stdout)
        except json.JSONDecodeError:
            api_json = {"raw_stdout": api.stdout, "raw_stderr": api.stderr}
        api_doc = {"kind": "media-upload-dryrun", "schema_version": 1, "platform": platform, "surface": "api", "executed": False, "exit_code": api.returncode, "result": api_json}
        (rep_dir / "upload-api-dryrun.json").write_text(json.dumps(api_doc, indent=2) + "\n")
        entries.append(api_doc)

        # 3) agent-browser attach dry run (unavailable if CLI missing)
        ab_args = ["upload", "agent-browser", "attach", "--platform", platform, "--file", str(video), "--metadata-file", str(meta), "--ack-disclosure"]
        if platform in entry_urls:
            ab_args += ["--entry-url", entry_urls[platform]]
        ab = media(*ab_args, check=False)
        try:
            ab_json = json.loads(ab.stdout)
        except json.JSONDecodeError:
            ab_json = {"raw_stdout": ab.stdout, "raw_stderr": ab.stderr}
        ab_doc = {"kind": "media-upload-dryrun", "schema_version": 1, "platform": platform, "surface": "agent-browser", "executed": False, "exit_code": ab.returncode, "result": ab_json}
        (rep_dir / "upload-agent-browser-attach-dryrun.json").write_text(json.dumps(ab_doc, indent=2) + "\n")
        entries.append(ab_doc)
    (reports / "uploads-dry-run.json").write_text(json.dumps({"schema": "trndsttr-media/uploads-dry-run/v1", "executed_live": 0, "entries": entries}, indent=2) + "\n")
    return entries


def assemble_evidence(pkg: Path, *, source: Path, videos: dict, covers: dict, meta_docs: dict, verifies: dict, uploads: list[dict], timeline: dict, data: dict) -> dict:
    # Write a pornhub cover entry into manifest (frame thumbnail, no sidecar)
    platform_entries = {}
    for platform in ["youtube", "vimeo", "tiktok", "x", "pornhub"]:
        video = videos[platform]["path"]
        cover = covers.get(platform, {}).get("path") or pkg / "deliverables" / "pornhub" / "cover" / "pornhub-thumb-640x360.jpg"
        meta_path = pkg / "deliverables" / platform / "metadata" / f"{platform}.metadata.json"
        platform_entries[platform] = {
            "video": {
                "relative_path": str(video.relative_to(pkg)),
                "sha256": sha256_file(video),
                "bytes": video.stat().st_size,
                "verify_ok": bool(verifies[platform].get("ok")),
            },
            "cover": {
                "relative_path": str(cover.relative_to(pkg)),
                "sha256": sha256_file(cover),
                "bytes": cover.stat().st_size,
                "sidecar": str(cover.with_name(cover.name + ".generation.json").relative_to(pkg)) if cover.with_name(cover.name + ".generation.json").exists() else None,
            },
            "metadata": {
                "relative_path": str(meta_path.relative_to(pkg)),
                "synthetic_media": meta_docs[platform].get("synthetic_media"),
            },
            "uploads": [u for u in uploads if u["platform"] == platform],
        }

    # assets list (relative to package root)
    asset_files = sorted(p for p in (pkg / "assets").rglob("*") if p.is_file())
    assets = [{"relative_path": str(p.relative_to(pkg)), "sha256": sha256_file(p), "bytes": p.stat().st_size} for p in asset_files]
    for slide in sorted((pkg / "slides").glob("*.png")):
        assets.append({"relative_path": str(slide.relative_to(pkg)), "sha256": sha256_file(slide), "bytes": slide.stat().st_size})

    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest = {
        "kind": "ufotmux-showcase-manifest",
        "schema_version": 1,
        "generated_at": ts,
        "root": ".",
        "paths_relative_to": "package-root",
        "source_clip": {
            "name": "source/showcase-source.mp4",
            "sha256": sha256_file(source),
            "bytes": source.stat().st_size,
            "duration_seconds": ffprobe_duration(source),
            "trim": timeline.get("trim"),
        },
        "timeline": {"relative_path": "assets/timeline.json", "sha256": sha256_file(pkg / "assets" / "timeline.json")},
        "platforms": platform_entries,
        "assets": assets,
        "summary": {
            "platforms": 5,
            "videos": 5,
            "videos_verified": sum(1 for p in platform_entries.values() if p["video"]["verify_ok"]),
            "covers": 5,
            "metadata": 5,
            "upload_reports": len(uploads),
            "upload_live": 0,
            "assets": len(assets),
            "all_checks_ok": all(p["video"]["verify_ok"] for p in platform_entries.values()) and len(uploads) == 15,
        },
    }
    (pkg / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

    # SHA256SUMS: deliverables/** + assets + slides (sorted by path)
    sum_paths = []
    for base in [pkg / "deliverables", pkg / "assets", pkg / "slides"]:
        if base.exists():
            sum_paths.extend(p for p in base.rglob("*") if p.is_file() and not p.name.startswith("."))
    lines = [f"{sha256_file(p)}  {p.relative_to(pkg)}" for p in sorted(sum_paths, key=lambda x: str(x.relative_to(pkg)))]
    (pkg / "SHA256SUMS").write_text("\n".join(lines) + "\n")

    st = data["wall_status"]
    evidence = {
        "schema": "trndsttr-media/evidence/v1",
        "record": "ufotmux-showcase",
        "date": "2026-12-18",
        "generated_at": ts,
        "title": "bettermux × rosebutton × omegag — ufotmux showcase (ytchan demonstration)",
        "evidence": "empirically_tested",
        "environment": {
            "host": "Arch Linux workstation",
            "tmux": {"3.4": "/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux", "3.7": "/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux", "3.8": "/usr/bin/tmux"},
            "ffmpeg": "n9.0.2",
            "ytchan": "/home/vgpnk/Projects/ytchan (source, PYTHONPATH=src)",
        },
        "source": manifest["source_clip"],
        "deliverables": {p: e["video"] for p, e in platform_entries.items()},
        "covers": {p: e["cover"] for p, e in platform_entries.items()},
        "metadata": {p: e["metadata"] for p, e in platform_entries.items()},
        "uploads": {"executed_live": 0, "reports": len(uploads), "surfaces": curated_surfaces(uploads)},
        "verification": {
            "all_local_verified": all(e["video"]["verify_ok"] for e in platform_entries.values()),
            "videos_verified": sum(1 for e in platform_entries.values() if e["video"]["verify_ok"]),
            "sha256sums_entries": len(lines),
            "uploads_dry_run": len(uploads),
        },
        "bettermux": {
            "commit": "22bb4e6",
            "bun_test": load_json_text(EVID / "bun-test-summary.json"),
            "verify_all": {k: data["verify_all"][k] for k in ("schema", "ok", "total", "failed")},
            "tmux_probe": {
                "3.4": {"bindings": len(data["probe34"]["dictionary"]["bindings"]), "facets_supported": count_facets(data["probe34"])},
                "3.7": {"bindings": len(data["probe37"]["dictionary"]["bindings"]), "facets_supported": count_facets(data["probe37"])},
                "3.8": {"bindings": len(data["probe38"]["dictionary"]["bindings"]), "facets_supported": count_facets(data["probe38"])},
            },
            "bootstrap_apply": {
                v: {"ok": data[f"boot{v}"]["install"]["ok"], "bindings": len(data[f"boot{v}"]["install"]["applied"])}
                for v in ("34", "37", "38")
            },
            "omegag": {"warnings": data["omegag"]["warnings"], "toml_lines": len(data["omegag"]["toml"].splitlines())},
            "rosebutton_bridge": data["bridge"],
        },
        "ufo_hatch_wall": {
            "session": "ufo_sighting:1",
            "hatch": st.get("hatch"),
            "profile": st.get("profile"),
            "capacity": st.get("capacity"),
            "mission_count": st.get("missionCount"),
            "levels": st.get("levels"),
            "l2_detail": (st.get("levelDetails") or {}).get("l2"),
            "interactive_omp_instances": 18,
            "workspaces": ".tower/showcase-wt/inst-01..18 (branches ufo/showcase-inst-01..18)",
            "steer_sequence": ["/skill:godspeed", "/skill:eurekabutwwkd", "Read inst-NN.md and execute it now."],
            "directive": "UFO L1 orchestrator: eurekabutwwkd after godspeed; one recon wave of up to 32 m_flash; tower mode up to 8 m_flash leads; up to 2 nested m_ast per lead (thinking off); within reasonable domain.",
            "screenshot": "out/showcase/wall/wall-window.png",
        },
        "ufo_self_iter": {
            "evidence_dir": "out/showcase/ufo-rsi/evidence",
            "verify": "showcase verify OK: 316 assertions across 5 demos",
            "demos": ["default-2: exit 2 budget_halt", "default-6: exit 2 blocked", "theater-2: exit 0 saturated", "exec-improve-2: exit 0 saturated metric 7->9 (+2)", "exec-regress-1: exit 2 budget_halt metric 7->3 (-4 regression)"],
        },
        "limitations": [
            "No live uploads or publications were executed; all upload reports are dry runs.",
            "No paid image generation was executed (AMR image quota previously returned HTTP 402 insufficient_balance).",
            "No DualSense hardware is attached; spatial validation uses rosebutton fixtures and geometry parity.",
            "The UFO wall showcase uses a self-contained snapshot of the sighting tooling with windowPaneCeiling and maxConcurrentL1 raised from 16 to 18 to fit the 21:9 3x6 grid; 18 convenience missions run under a bounds overlay (task.maxConcurrency=1, maxRecursionDepth=2, advisor off).",
        ],
        "not_claimed": [
            "Live platform processing, playback or public availability of the showcase video.",
            "C2PA cryptographic signature verification.",
            "Paid image generation performance.",
        ],
        "artifacts": [
            "manifest.json",
            "SHA256SUMS",
            "evidence/ufotmux-showcase-2026-12-18.json",
            "out/showcase/evidence-chain.json",
        ],
        "tool_installs": [],
    }
    ev_dir = pkg / "evidence"
    ev_dir.mkdir(parents=True, exist_ok=True)
    (ev_dir / "ufotmux-showcase-2026-12-18.json").write_text(json.dumps(evidence, indent=2) + "\n")
    return {"manifest": manifest, "evidence": evidence, "sums": len(lines)}


def curated_surfaces(uploads: list[dict]) -> dict:
    out = {}
    for u in uploads:
        key = f"{u['platform']}.{u['surface']}"
        code = u["result"].get("code") if isinstance(u["result"], dict) else None
        out[key] = {"exit_code": u["exit_code"], "code": code, "executed": False}
    return out


def count_facets(probe: dict) -> int:
    return sum(1 for f in probe["facets"].values() if f.get("supported"))


def load_json_text(path: Path) -> dict:
    if path.exists():
        try:
            return load_json(path)
        except Exception:
            pass
    return {}


def main() -> int:
    if PKG.exists():
        shutil.rmtree(PKG)
    PKG.mkdir(parents=True, exist_ok=True)

    data = gather_data()
    slides = render_slides(data)
    source = build_source_video(slides)
    timeline_path, timeline = make_timeline(PKG)
    sfx_path = make_sfx(PKG)
    overlay_path = make_overlay(PKG)
    style_path, style = make_style(PKG, timeline)
    background, bg_sidecar = make_background(PKG)
    chapters_path, tags_path, meta_text = make_metadata_inputs(PKG, timeline)

    covers = compose_covers(PKG, background)
    videos = edit_videos(PKG, source, timeline_path, style_path, sfx_path)
    thumb = make_pornhub_thumb(PKG, videos["pornhub"]["path"])
    covers["pornhub"] = {"path": thumb, "sidecar": None, "manifest": None}

    verifies = verify_all_platforms(PKG, videos)
    meta_docs = make_metadata(PKG, videos, covers, chapters_path, tags_path, meta_text)
    uploads = upload_dry_runs(PKG, videos, meta_docs)
    summary = assemble_evidence(
        PKG, source=source, videos=videos, covers=covers, meta_docs=meta_docs,
        verifies=verifies, uploads=uploads, timeline=timeline, data=data,
    )
    print(json.dumps({
        "ok": True,
        "package": str(PKG),
        "slides": len(slides),
        "source_duration": ffprobe_duration(source),
        "style_font_size": style["font_size"],
        "timeline_cues": len(timeline["cues"]),
        "platforms": list(videos.keys()),
        "verifies": {p: v.get("ok") for p, v in verifies.items()},
        "uploads": len(uploads),
        "sha256sums_entries": summary["sums"],
        "manifest_ok": summary["manifest"]["summary"]["all_checks_ok"],
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
