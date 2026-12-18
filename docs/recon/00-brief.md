# ufotmux / bettermux recon brief (2026-12-18)

## Mission
Bootstrap "bettermux" in `/home/vgpnk/Projects/ufotmux` (currently empty):
- parse & bootstrap tmux config/capabilities using rosebutton (tmux key dictionary parser) and rosebuttonxxt (color core + PNG pixel parser);
- handle tmux **3.4** (cursor query reporting absent) and tmux **3.7** (DECRQSS SP q + DECRQM ?12 + prompt-cursor-* present);
- integrate DualSense spatial parsing from rosebutton wiring, compatible with omegag (Rust controller mapper);
- test/verify image generation (opdomp_image) and recursive self-improvement (rosebutton-agent autoresearch) capabilities.

## Hard constraints (all lanes)
- READ-ONLY on all repos (`/home/vgpnk/Projects/*`, `~/.tmux.conf`, etc.). Write ONLY:
  - your assigned note `/fast/scratch/ufotmux/recon/<NN>-<name>.md`
  - small scratch files under `/fast/scratch/ufotmux/recon-tmp/<NN>-<name>/`
- NEVER use `/tmp`; set `TMPDIR`/`TMUX_TMPDIR` into your lane scratch dir. `/fast` has only ~2 GB free: keep scratch under ~20 MB, clean up.
- NEVER touch the user's default tmux server. Any tmux probe uses `TMUX_TMPDIR=/fast/scratch/ufotmux/recon-tmp/<lane>/tmux` and a unique `-L` socket, and kills its server at the end.
- No repo edits, no delegation (leaf), no background jobs, no credentials printed (bridge token stays unread).
- Tooling: passwordless sudo is always allowed; read `/home/vgpnk/.omp/agent/RULES.md` for source policy. Node is fnm-only (`~/.local/share/fnm/aliases/default/bin/node`, v24.23.0); Bun 1.4.4 at `/home/vgpnk/.local/bin/bun`. Never use mise for node.
- Evidence grades: `MEASURED` (command + observed output), `SOURCE` (path:line), `INFERENCE` (clearly marked).

## Known artifacts on disk (already inspected by parent)
- tmux 3.4 / 3.7 built binaries:
  `/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux`, `/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux`
- tmux sources: `/fast/scratch/ufotmux/tmux/tmux-3.4`, `/fast/scratch/ufotmux/tmux/tmux-3.7`
- host tmux 3.8: `/usr/bin/tmux`; 3.8 source tarball `/fast/scratch/rosebutton/src-tmux/tmux-3.8.tar.gz`
- existing probe outputs: `/fast/scratch/ufotmux/probe/{opts,keys,cmds}-{3.4,3.7}.txt`, `reply-{3.4,3.7}.txt`
  (parent measured: DECRQSS `ESC P $ q SP q ESC \` gets NO reply on 3.4, and `ESC P 1 $ r SP q 0 SP q ESC \` on 3.7)
- repos: `/home/vgpnk/Projects/{rosebutton,rosebuttonxxt,rosebutton-agent,omegag,opdomp,oh-my-pi}`
- rosebutton tests baseline: 541/541 (Dec 15); **currently rosebutton working tree has 54 zeroed files** (bridge/server.mjs, ingest.mjs, ir.mjs, src/capture/hid/spatial.ts, src/core/schema.ts, some UI files). Do NOT restore them. For missing content use `git -C /home/vgpnk/Projects/rosebutton show :<path>` (index holds full content) or the intact copy at `/home/vgpnk/Projects/rosebutton/.tower/worktrees/color-join/`.
- rosebuttonxxt: `node --test "test/*.test.js"` = 834 pass; `node tools/check.mjs` = 84 files ok.
- rosebutton-agent: `bun test` currently 282 pass / 37 fail (caused by rosebutton zeroed `src/core/schema.ts` in live tests); `autoresearch/` and `eval/` exist with prior `out/` evidence.
- DualSense hardware: none attached today (`lsusb` no Sony; ds4cc.service absent). Fixtures live in `rosebutton-agent/src/pad/fixtures/` (40 `.hex` files, 50 reports each).
- opdomp image models (public catalog): `gpt-image-2.6-flare`, `gpt-image-2`, `gpt-image-2.6-sunburst`, `nano-banana-2`, `nano-banana-2-lite`, `nano-banana-3`, `seedream-5.0(-flash|-pro)`, `seedream-5.5`. Prior runs used `gpt-image-2.6-flare` low 1K PNG.

## Note format
Write `/fast/scratch/ufotmux/recon/<NN>-<name>.md`:
```
# <NN> — <title>
## Verdict
(3-8 bullets, evidence-graded)
## Evidence
(commands + exact snippets, file:line)
## Implications for bettermux
(concrete APIs/behaviors/pitfalls)
## Open questions
```
Keep it <= ~250 lines. Final reply: <= 10-line summary naming the note path.
