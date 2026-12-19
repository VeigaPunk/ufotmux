# Public standalone showcase

This is the expanded-capability evidence surface for bettermux v0.1.0. Every command below is
offline and uses repository/package inputs. Fixture runs need only Bun >= 1.4; the optional live
probe also needs a user-provided tmux and `python3`.

## One command, six demos

```sh
bun demos/verify-demos.ts
# PASS tmux-probe-fixtures: golden ok
# SKIP tmux-probe-live: missing binaries: ...   # only when optional tools are absent
# PASS omegag-emit: golden ok
# PASS theme-emit-gating: golden ok
# PASS bootstrap-gating: golden ok
# PASS image-verify-sidecar: golden ok
# demo manifest OK (6 demos)
```

`bun demos/verify-demos.ts --json` emits `{kind:"bettermux-demo-verify", ok, results}`. Optional
live-probe skips are explicit and do not pretend to be live assertions. All five offline demos and
the optional tool-gated demo remain in the six-entry manifest. Each demo is run in a child with its
sibling environment removed.

| Demo | Exact source command | Capability-level golden |
| --- | --- | --- |
| `tmux-probe-fixtures` | `bun demos/probe-fixtures.ts` | stdout SHA-256 `75a40c9bc14caae85657f5c6ee9f289e1abcebacd066f0cf5ee34cc8fec628b5`; 0/11, 7/11, 11/11 facets; 260/275/308 bindings; 4/4/5 tables; 90/91/92 commands |
| `tmux-probe-live` | `bun demos/probe-live.ts --tmux-bin tmux` | `cleaned:true`, nonempty command/key counts, and version-appropriate cursor replies; isolated `-L` and `-f /dev/null` only |
| `omegag-emit` | `bun demos/omegag-emit.ts` | stdout SHA-256 `c8d24d1e7ac3bc9a3c8d493b463ba67d44c2348985866f38329578a48589a66e`; 1,486-byte, 78-line TOML; 42 keys; 0 warnings; TOML SHA-256 `2f08bd523d50b33253515cc577795f7fc3c0d316b5e9e6e373b25c6d44b45716` |
| `theme-emit-gating` | `bun demos/theme-emit.ts` | stdout SHA-256 `0b8b7226c412215cd9caea7009bb5961ef7cdf48682d043dc453e83dfca78b24`; base `#1e90ff` / `colour33`; fg `#78bcff`; bg `#092b4d`; contrast `7.12:1` / `4.43:1`; 6 lines + 3 skips on 3.4 and 8 lines + 1 skip on 3.7 |
| `bootstrap-gating` | `bun demos/bootstrap-gating.ts` | stdout SHA-256 `c0ba5916befb36658f3f041597b6b737d1633d093a6f3ebd4100ecef43ee81fc`; conf hashes `5d804c0e524e4944b2c91faff298be551b2aae16eb1422e5e808c289f29db782`, `138048d74e20eab1a8deb022140b5dd553f5f80f09bbb9fd682e3dff769c969c`, `b5f799db96d001dbf20f15016c1de78c26b1a6c56801c83102204e5ce65645b1` for 3.4/3.7/3.8; entry key `b` |
| `image-verify-sidecar` | `bun demos/image-verify.ts` | stdout SHA-256 `e08af5c6503f18a47539af7557cd3ac51bda43af2e33244433797c2f00443772`; 8×8 red PNG SHA-256 `7ab7e9deb6ae8e9d884a2cb18cf8f68ba04f498877ade5f134373cb8dd1110a2`; centre `[255,0,0,255]`; coverage `1`; **48 checks**, 0 failed |

The probe hash is not mislabeled as private-parser output: the demo separately reports raw binding
counts and derives facets. The release CLI separately exercises the clean-room local dictionary
(`parseDictionary` and `resolveKeySequence`) with the same fixture counts and zero binding errors.
The bootstrap demo composes the same public functions as the CLI, not a hard-coded config.

### Negative and boundary evidence

- `bun bin/bettermux.ts probe --fixture 3.9 --json` exits 2 and identifies `--fixture`.
- `bun bin/bettermux.ts bootstrap '#1e90ff' --fixture 3.8 --apply` exits 2 because fixture/apply
  cannot be combined.
- Expected image colour `00ff00` instead of `ff0000` produces named pixel/coverage failures.
- Changing sidecar `output.sha256` without the bytes fails `sidecar.output.sha256`.
- The release verifier mutates a copy of `bettermux.mjs`; its internal `SHA256SUMS` check must fail.
- Extended commands in the standalone bundle fail closed instead of being counted as supported.

## Interactive expanded-capabilities tour

```sh
bun scripts/showcase/interactive-demo.ts
bun scripts/showcase/interactive-demo.ts --once --json
bun scripts/showcase/interactive-demo.ts --only probe-3.8 --once
```

Keys `1`, `2`, `3`, `t`, `b`, `o`, `i` select probe 3.4/3.7/3.8, theme, bootstrap, omegag, and image;
`a` runs all seven and `q` exits. The TUI invokes the real CLI, so its results are not mock panels.
`--json` returns `kind:"bettermux-showcase-v1"`, `ok`, per-capability `results`, and `errors`; no
host paths appear in the report. Raw mode is enabled only for an interactive TTY; non-TTY execution
automatically uses one-shot mode, making it safe for CI and hidden tv/tmux workspaces.

The standalone package uses adjacent entrypoints:

```sh
bun showcase.mjs --once --json
bun demos/verify-demos.mjs
bun bettermux.mjs probe --fixture 3.4 --json
bun bettermux.mjs probe --fixture 3.7 --json
bun bettermux.mjs probe --fixture 3.8 --json
bun bettermux.mjs theme '#1e90ff' --emit --fixture 3.7 --json
bun bettermux.mjs bootstrap '#1e90ff' --fixture 3.8 --json
bun bettermux.mjs omegag '#1e90ff' --prefix C-Space --session main --window main:0 --json
bun bettermux.mjs verify-image --png demos/fixtures/red8.png \
  --sidecar demos/fixtures/red8.png.generation.json --color ff0000 --width 8 --height 8 --json
```

## Deterministic asset gate

```sh
bun scripts/release/build-assets.ts   # builds twice; compares bytes
bun scripts/verify-standalone.ts      # clean archive + isolation + behavior + tamper gate
```

The builder embeds the 21 tmux fixture files and the pinned MIT colour/PNG closure. It emits a
single-file public CLI, shared demo dispatcher, demo verifier, and showcase TUI as JavaScript, then
normalizes modes/timestamps and creates sorted tar/zip file lists with `gzip -n` and UTC ZIP metadata.
The manifest records every packaged file's bytes/hash and the public capability/exclusion set.
Archive-level sizes and hashes are written to `out/release/SHA256SUMS`; report timestamps are not
part of the reproducible payload.

Verification extracts the generated tarball, uses `env -i` with fresh HOME/TMPDIR and sibling env
paths forced to `/nonexistent`, and (when bubblewrap is usable) hides the author's Projects folder
and disables network access. It checks `--help`, `--version`, all three probes, theme, bootstrap,
omegag, image verification, demos twice, the one-shot TUI, negative paths, and tamper rejection.

## Why these capabilities passed the Godspeed gate

The axes were **capability value**, **standalone operation**, **verification**, **public/legal
safety**, and **minimal harm**. tmux probing/dictionary/bootstrap exposes the unique measured
3.4→3.7→3.8 delta. Theme/PNG adds reusable deterministic transformation without adding a service.
omegaG adds exact compatible configuration output. Image verification is retained as a conditional
Tier-2 utility because it now has public synthetic input and the same MIT PNG closure.

The selection deliberately excludes capabilities that would improve spectacle by sacrificing one
of those axes:

- **Spatial/DualSense decode** — private decoder and private-derived fixture/provenance surface;
  no standalone or live-hardware claim.
- **Bridge** — starts a private sibling server; not reproducible from public artifacts.
- **Live autoresearch** — requires the private runner and host orchestration. The offline summary
  schema checker remains source tooling, not a headline autonomous-improvement demo.
- **Wall / ytchan / historical showcase harnesses** — depend on host binaries, gitignored media,
  external orchestrators, or another project; they are not standalone bettermux capabilities.

No private `rosebutton` or `rosebutton-agent` source enters the public standalone bundle. The local
tmux implementation is clean-room; the public MIT rosebuttonxxt/Culori and omegaG notices are retained.

## Honest limits

1. Bun >= 1.4 is the supported CLI/demo runtime on Linux/POSIX. Node 24 runs selected pure modules,
   not the supported CLI or Bun-based test runner.
2. Live tmux probes require `python3`, a user-supplied binary, unique isolated sockets, and a short
   temp path (90-byte probe guard; 107-byte socket limit). The 3.4/3.7 fixture snapshots replace
   host-built binaries for ordinary demonstrations.
3. Clean-room `repeat`/canonical-key reporting is limited to fixture-observable information; new or
   malformed tmux key syntax should be added with fixtures rather than assumed compatible.
4. `verify-image` is a PNG + scoped `.generation.json` verifier, not a C2PA authenticity verifier.
   Ancillary `caBX` chunks are tolerated; C2PA signatures and `caBX` CRC are not checked.
5. The older integrated baseline was `bun test` = **415 pass / 3 skip / 0 fail**, 25,862 assertions,
   21 files; `verify-all` = **72/72**. **31/72** verify-all entries rely on host artifacts and record
   missing live checks as skip-as-pass. Neither number is standalone proof. The six demos and the
   strict standalone gate are the release evidence; the full extended suite remains a separate host
   regression run.
6. omegaG emission/validation is not a claim that physical controller input drove a live tmux action.
7. `verify-standalone.ts` uses fnm Node 24 solely to orchestrate nested demo processes inside
   bubblewrap (Bun cannot spawn children in that sandbox on the verified host). Product entrypoints
   and capability children remain Bun-only; ordinary `bun demos/verify-demos.ts` needs no Node.
