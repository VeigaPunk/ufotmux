# ufotmux / bettermux

**bettermux** turns measured tmux capabilities into safe, deterministic configuration. The public
standalone release focuses on the useful core: probe tmux 3.4/3.7/3.8 behavior, resolve its default
bindings with a clean-room local dictionary, render a capability-gated bootstrap, derive accessible
colour themes from text or PNG pixels, emit omegaG-compatible TOML, and verify a generated PNG with
its sidecar.

The public commands use committed fixtures and vendored MIT code. They need **Bun 1.4+**, but no
sibling repositories, network access, npm dependencies, tmux binary, Python, or hardware. Node 24
can run selected pure modules, but the supported CLI, demos, and tests use Bun; Node is not a
supported CLI runtime.

## Standalone quick start

```sh
git clone https://github.com/VeigaPunk/ufotmux.git
cd ufotmux

bun bin/bettermux.ts --help
bun bin/bettermux.ts --version

# Offline committed fixture: 275 bindings, 4 tables, 91 commands, 7/11 facets.
bun bin/bettermux.ts probe --fixture 3.7 --json

# One colour, gated by measured capabilities rather than a version assumption.
bun bin/bettermux.ts theme '#1e90ff' --emit --fixture 3.7 --json
bun bin/bettermux.ts bootstrap '#1e90ff' --fixture 3.8 --json

# Deterministic omegaG-compatible output: 42 button keys, 78 lines, 0 warnings.
bun bin/bettermux.ts omegag '#1e90ff' --prefix C-Space --session main --window main:0 --json

# Public synthetic PNG + sidecar: 48 checks, no external artifacts.
bun bin/bettermux.ts verify-image --png demos/fixtures/red8.png \
  --sidecar demos/fixtures/red8.png.generation.json \
  --color ff0000 --width 8 --height 8 --json
```

The theme example has base `#1e90ff`, tmux colour `colour33`, foreground `#78bcff`, background
`#092b4d`, and contrast `7.12:1`; tmux 3.7 emits 8 lines and skips
`prompt-command-cursor-colour`. The example omegaG TOML is 1,486 bytes with SHA-256
`2f08bd523d50b33253515cc577795f7fc3c0d316b5e9e6e373b25c6d44b45716`.

## Why capability probing matters

| Observed facet / inventory | tmux 3.4 | tmux 3.7 | tmux 3.8 |
| --- | --- | --- | --- |
| DECRQSS `DCS $ q SP q ST` | no reply | `1b5031247220713020711b5c` | same as 3.7 |
| DECRQM `CSI ? 12 $ p` | no reply | `1b5b3f31323b322479` | same as 3.7 |
| `prompt-cursor-colour/style` | absent | present | present |
| `prompt-command-cursor-colour` | absent | absent | present |
| Floating panes | absent | present | present |
| `copy-mode-line-numbers` | absent | present | present |
| `move` key table | absent | absent | present |
| Default bindings / tables / commands | 260 / 4 / 90 | 275 / 4 / 91 | 308 / 5 / 92 |
| Supported facets | **0 / 11** | **7 / 11** | **11 / 11** |

The tables come from committed raw probe fixtures and the local parser. A live probe starts only a
private `tmux -L <unique> -f /dev/null` server and cleans up its server, socket, and temporary
files. It never touches the user's default tmux server:

```sh
# Optional: requires a user-supplied tmux binary and python3.
bun bin/bettermux.ts probe --tmux-bin tmux --json
# Applying also requires an absolute short temporary directory.
bun bin/bettermux.ts bootstrap '#1e90ff' --tmux-bin tmux --apply \
  --tmpdir /short/writable/scratch --out out/bettermux.conf --json
```

`TMUX_TMPDIR`/`--temp-dir` paths must stay below the probe's 90-byte guard, and the final socket
path must fit tmux's 107-byte limit. Fixture commands do not have this environmental dependency.

## Six executable demonstrations

```sh
bun demos/verify-demos.ts
bun demos/verify-demos.ts --json
```

The verifier covers fixture probing, an optional isolated live probe, omegaG emission, theme
gating, bootstrap generation, and synthetic-image verification. Goldens and exclusions live in
`demos/demo-manifest.json`; exact outputs and commands are documented in
[`docs/SHOWCASE.md`](docs/SHOWCASE.md).

### Interactive terminal showcase

```sh
bun scripts/showcase/interactive-demo.ts
# Deterministic CI/non-TTY form (all seven capability runs):
bun scripts/showcase/interactive-demo.ts --once --json
```

In a terminal use `1`/`2`/`3` for the three probes, `t` for theme, `b` for bootstrap, `o` for
omegag, `i` for image verification, `a` for all, and `q` to quit. It uses ordinary ANSI/raw-mode
input and no full-screen library, so it also works inside tmux, kitty, and alacritty.

## Deterministic release assets

```sh
# Complete clean-clone + isolated release gate, including two identical builds:
bun scripts/verify-standalone.ts
# Build only (still builds twice and compares all generated assets):
bun scripts/release/build-assets.ts
```

Outputs are written to gitignored `out/release/`: `bettermux-0.1.0.tar.gz`, `.zip`, the extracted
`bettermux-0.1.0/` directory, `manifest.json`, `SHA256SUMS`, and `verify-report.json`. The bundle is
JavaScript for Bun, not a non-reproducible `bun build --compile` executable. The release verifier
uses an empty environment, fresh HOME/TMPDIR, no network (bubblewrap when available), a clean
`git archive HEAD` clone, and the hidden/absent sibling boundary. It also runs the demo verifier
and public showcase from the extracted archive. For nested child orchestration inside bubblewrap,
the development verifier uses fnm Node 24; each capability child and every shipped entrypoint still
uses Bun, and ordinary `demos/verify-demos.ts` runs need Bun only.

In the package:

```sh
bun bettermux.mjs --help
bun bettermux.mjs probe --fixture 3.8 --json
bun showcase.mjs --once --json
bun demos/verify-demos.mjs
sha256sum -c SHA256SUMS
```

## Verification and honest limits

The original integrated baseline at `dbc6949` was **415 pass / 3 skip / 0 fail** (25,862 assertions,
21 test files), with `scripts/verify-all.ts` reporting **72/72**. Those were host-integrated numbers,
not standalone proof: **31 of the 72** verify-all checks depend on host binaries/artifacts and use
skip-as-pass behavior. The standalone evidence for this release is the demo verifier plus
`verify-standalone.ts`; run the full extended suite separately when its host fixtures are available.

- Runtime: Bun >= 1.4, Linux/POSIX. Live probing additionally requires tmux and `python3`.
- The local dictionary is clean-room and fixture-tested. `repeat` and canonical-key fidelity are
  limited to what the recorded `list-keys` data can establish; exotic/new tmux syntax needs new
  fixtures and tests.
- Image verification checks PNG bytes, pixels, dimensions, and the scoped `.generation.json`
  sidecar. It tolerates ancillary `caBX` chunks; it does **not** validate C2PA signatures, `caBX`
  CRCs, or an editable sidecar's authenticity. The public fixture is synthetic, 8×8, and passes
  **48 checks**.
- The omegaG-compatible emitter targets its schema/key grammar; it does not prove a live controller
  drives tmux. Its 78-line golden includes all 21 controls and 21 `_long` bindings.
- Spatial DualSense decoding, bridge probing, live autoresearch, wall/ytchan showcase harnesses,
  and their private/host-only dependencies are **excluded** from the standalone bundle. Private
  `rosebutton` and `rosebutton-agent` source is not vendored. In a full source checkout those
  extended commands remain lazy and fail closed when their explicitly configured siblings are absent.
- Historical scripts and internal recon notes are not standalone release evidence. In particular,
  `verify-all`'s 72/72 result must not be read as 72 host-independent assertions.

## License and ecosystem

MIT © 2026 VeigaPunk; see [`LICENSE`](LICENSE). The pinned public
[`rosebuttonxxt`](https://github.com/VeigaPunk/rosebuttonxxt) closure supplies colour/PNG support,
including Culori. The omegaG-compatible slice references public
[`omegaG`](https://github.com/VeigaPunk/omegaG). Exact versions, provenance, and full license texts
are in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and
`vendor/rosebuttonxxt/PROVENANCE.md`.
