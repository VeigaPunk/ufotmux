# 06 — rosebutton-agent rb_keys compatibility

## Verdict
- **MEASURED**: `bun test src/keys/index.test.ts` on the current (zeroed-schema) worktree = **36 pass / 0 fail / 153 expect()** (Bun 1.4.4). `parseListKeysCompat` parses real default `list-keys` from tmux 3.4 (260 lines), 3.7 (275), 3.8 (308) with **0 parse errors**; controlled 3.4/3.7/3.8 fixtures (16/23/23 lines) also 0 errors. `src/core/schema.ts` being zeroed does not affect this path (`tmux.ts` imports it type-only; `bridge/tmux.mjs`, `src/dict/tmux.ts`, `src/dict/tmux-dictionary.ts` are intact).
- **SOURCE**: `rb_keys` is explicitly **tmux 3.8-only** in contract and code (`CONTRACT.md:56-70`, `compat.ts:1-7`), using rosebutton's 3.8 key table/parser (`rosebutton/src/dict/tmux.ts:61`, `src/data/tmux/key-names.ts:15`). There is **no version detection or branch**: bridge captures `sections.version` (`bridge/tmux.mjs:56-60`) but `keys/index.ts` drops it (`TmuxRead` interface `index.ts:25-30`).
- **MEASURED (3.4 failures)**: tmux 3.4 folds Ctrl combos (`tmux-3.4/key-string.c:284-302`): `C-[`≡`Escape`, `^[`≡`Escape`, `C-A`≡`C-a`, `C-X`≡`C-x`, `C-@`≡`C-Space`≡`0x00`, `C-?`≡raw `\177`; and lacks C0 names. On a real 3.4 fixture `keysTool` reports **no binding** for `C-[`, `^[`, `C-A`, `C-X`, `C-@`, `0x00`, `[NUL]` though real 3.4 fires the folded binding (`Escape`, `C-a`, `C-x`, `C-Space`). It also accepts `User1000` and resolves it to the `User100` binding, while real 3.4 rejects `User1000` (`key-string.c:169` `< KEYC_NUSER` vs 3.7/3.8 `<=` `key-string.c:205`).
- **MEASURED (3.7/3.8 false resolution)**: in 3.7/3.8 `C-?` (63|CTRL) and raw `\177` (127) are **distinct internal keys that both print `C-?`** (`key-string.c:452-459` + `282-300`), and `User100`/`User1000` both print `User100` (`tmp[8]` truncation). `list-keys` emits duplicate identical tokens; `dictionaryFromBindings` is last-wins, so `keysTool` maps `\177` to the `C-?` binding (MK02, not MK10) and `User100`/`User1000` to the last `User100` line (MK11, not MK12).
- **MEASURED (preserved correctly)**: `Space` (named key) vs `0x20` (unicode-space printed `" "`) distinct across all 3 versions; `0x7f` printed `\177` vs `C-?`; aliases `PgDn`/`PageDown`/`NPage`; quoted `"M-{"`/`"M-}"`, `\;`, `M-;`, `\~`, raw C1 `\302\200`, octal `\101`, `\040`, `\u0041`/`\U00000041` accepted and `\40`/`\400`/`\7`/`\377` rejected, matching real tmux config parsing in 3.4/3.7/3.8. 3.4 prints `M-C-b` where 3.7/3.8 print `C-M-b`, but compat canonicalizes both to `C-M-b` and both user spellings resolve on all 3 fixtures.
- **MEASURED (default-binding drift)**: 3.4 260 lines / 19 `-r`; 3.7 275 / 19; 3.8 308 / 17. 3.7 added copy-mode `C-[`, prefix `*`/`M-6`/`M-7`, mouse keys; 3.8 added the 19-key `move` table, prefix `g` (`switch-client -T move`), `BTab`/`Tab`/`T`/`@`, copy-mode `L`/`C-M-Up`/`C-M-Down`, mouse keys; 23 same-key commands changed 3.4→3.7 and 48 3.7→3.8. `rb_keys` follows runtime `list-keys`, so `C-b g 1` resolves `move-pane -P top-left` only on 3.8; `C-[` copy-mode resolves only on 3.7/3.8.
- **SOURCE/MEASURED (non-version gaps)**: `Binding.repeat` is parsed but ignored by `resolve` — `C-b Up Down` returns only `select-pane -U` on all fixtures while tmux repeat-time keeps the prefix table. `switch-client -T` is only followed when the command's first token is literally `switch-client` (`index.ts:243-255`); `switchc`, `if-shell … switch-client -T`, or `\;` chains are not. Pane mode tables (copy-mode) are not auto-selected; `table` must be passed. Live prefix extraction from `show -g prefix` has raw-quoting bugs: prefix `0x20` prints `prefix  ` (raw space → `parseShowOption` trims to empty → prefix lost), prefix `0x7f` prints `\177` on 3.4 and raw byte `0x7f` on 3.7/3.8 (→ `normalisePrefix` maps to `C-?`, not list canonical `0x7f`), and 3.4 `show` folds `C-A`/`C-[`/`C-@` to `C-a`/`Escape`/`C-Space`.
- **MEASURED**: fixture prefix2 default is `C-b` (`index.ts:58,131-132`), unlike host default `prefix2 None`; fixtures must set `RB_TMUX_PREFIX2=None` to model no secondary prefix.

## Evidence

### Tests and module loading
```
$ cd /home/vgpnk/Projects/rosebutton-agent && bun test src/keys/index.test.ts
 36 pass
 0 fail
 153 expect() calls
Ran 36 tests across 1 file. [38.00ms]
```
- `src/paths.ts:4`: `ROSEBUTTON_DIR = process.env.RB_ROSEBUTTON_DIR ?? join(import.meta.dir, "..", "..", "rosebutton")`; `XXT_DIR` unused by keys.
- `src/keys/index.ts:63-74` dynamically imports `rosebutton/src/dict/tmux.ts`, `src/dict/tmux-dictionary.ts`, `bridge/tmux.mjs`. Measured current sizes: `tmux.ts` 14506 B, `tmux-dictionary.ts` 23206 B, `bridge/tmux.mjs` 5089 B (intact); `src/core/schema.ts` 0 B but type-only in `tmux.ts:1`.
- Tests include worktree sibling fallback (`src/keys/index.test.ts:12-19`), 36 tests covering prefix/table/Any/fallback, proto-table safety, escapes, aliases, Space/0x20, 0x7f/C-?, User truncation, repeated prefix.

### Fixture parse counts (real binaries, isolated sockets)
Generated with `TMUX_TMPDIR=<lane>/tmux`, unique `-L`, `-f /dev/null`; never the default server:
```
3.4: 260 bindings, 0 parse errors (copy-mode:72 copy-mode-vi:87 prefix:85 root:16)
3.7: 275 bindings, 0 parse errors (copy-mode:75 copy-mode-vi:88 prefix:88 root:24)
3.8: 308 bindings, 0 parse errors (copy-mode:78 copy-mode-vi:88 move:19 prefix:93 root:30)
```
(3.8 has the `move` table because host `/usr/bin/tmux` 3.8 defaults; `prefix C-b` / `prefix2 None` on all three.)

### Controlled binding probe (source-file on isolated 3.4/3.7/3.8 servers)
`bind-key -T root <key> display-message MKnn`, then `list-keys`:
```
input         3.4 output        3.7 / 3.8 output
C-[           Escape            C-[
^[            Escape            C-[
C-@           C-Space           C-@
C-Space       C-Space           C-Space
0x00          C-Space           [NUL]
C-?           C-?               C-?
\177          C-?               C-?        (3.7/3.8 internal key differs from C-?; both print C-?)
0x7f          \177              \177
C-A           C-a               C-A
C-a           C-a               C-a
C-X           C-x               C-X
C-M-b         M-C-b             C-M-b
User1000      ERR unknown key   User100    (3.7/3.8 accepted; prints User100)
User100       User100           User100
Space         Space             Space
0x20          " "               " "
NPage/PgDn    NPage             NPage
"M-{"         "M-{"             "M-{"
"M-}"         "M-}"             "M-}"      (unquoted M-} is a config syntax error)
```
- `3.4/key-string.c:284-302` control folding clears `KEYC_CTRL`; `3.4:327-329` special-cases C-@→C-Space; `3.4:169` rejects `User1000`; `3.7/key-string.c:64-99` adds `[NUL]…[US]`; `3.7:282-288` new short `^x` rule; `3.7:205` accepts `User1000`; `3.7:452-459` prints raw 127 as `C-?`.
- `3.4` `show -g prefix` / dump: `C-@`→`C-Space`, `0x00`→`C-Space`, `C-A`→`C-a`, `C-[`→`Escape`; `C-?`→`C-?`, `\177`→`C-?`, `0x7f`→`\177`. `3.7/3.8`: `C-@`→`C-@`, `0x00`→`[NUL]`, `C-A`→`C-A`, `C-[`→`C-[`, `User1000`→`User100`, `0x7f` show raw byte `0x7f` (`od`: `70 72 65 66 69 78 20 7f 0a`), while 3.4 show emits literal `\177` (`... 20 5c 31 37 37 0a`).

### keysTool results on real default fixtures (`RB_TMUX_PREFIX=C-b`, `RB_TMUX_PREFIX2=None`)
```
3.4: copy-mode C-[ -> no binding | table copy-mode;  Escape -> send-keys -X cancel
3.7: copy-mode C-[ -> send-keys -X cancel; copy-mode-vi C-[ -> send-keys -X clear-selection
3.8: same as 3.7 plus C-b g -> switch-client -T move; C-b g 1 -> move-pane -P top-left | table move
3.4/3.7: C-b g -> no binding | table prefix
```
Controlled-fixture `keysTool` (labels MKnn from source order):
```
ctl-3.4: C-[ no binding; ^[ no binding; Escape MK24; C-A no binding; C-a MK16;
         C-X no binding; C-x MK14; C-@ no binding; 0x00 no binding; [NUL] no binding;
         C-Space MK26; C-? MK10; \177 MK10; 0x7f MK09; User1000 MK12;
         Space MK08; " " MK08; 0x20 MK07; M-{ MK03; ; MK22; M-; MK21
ctl-3.7/3.8: C-[ MK17; ^[ MK17; Escape MK24; C-A MK15; C-a MK16; C-X MK13; C-x MK14;
         C-@ MK18; C-Space MK19; 0x00 MK26; [NUL] MK26;
         C-? MK02; \177 MK02; 0x7f MK09; User100 MK11; User1000 MK11; Space MK08; 0x20 MK07
```
(In ctl-3.4 MK01/MK02/MK13/MK15/MK17/MK18/MK19 were folded/overwritten by later aliases in tmux; in ctl-3.7/3.8 MK10 is the raw `\177` binding and MK02 the `C-?` binding; MK12/MK11 are `User100`/`User1000` in order, both printed `User100`.)

### Resolution semantics vs tmux source
- `index.ts:257-333`: no explicit table → start `root`; each chord: if prefix/prefix2 (`index.ts:228-231`) in non-prefix table → switch to `prefix` and consume without running any binding (`276-286`); in prefix table repeated prefix checks exact/Any only then consumes (`282-287`, `287-295`); other chords lookup exact then `Any` in current table (`208-218`), non-root miss falls back to root exact then `Any` (`220-226`); `switch-client -T <table>` moves next chord to that table (`243-255`, `297-304`); a non-switch binding stops sequence resolution (later chords ignored). Explicit `table`: one chord, same prefix precedence (`260-270`), root fallback (`272-273`).
- tmux source: prefix precedence `tmux-3.4/server-client.c:1938-1947`, `tmux-3.7/server-client.c:1267-1276`, `tmux-3.8/server-client.c:1546-1553` (3.8 tarball); exact→Any retry `3.4:1960-2013`; non-root miss resets to root and re-checks prefix `3.4:2021-2031`; 3.8 adds `prefix-timeout` (`3.8/server-client.c:1572-1591`) and focus/mouse special cases. Static model matches core rules.
- Repeat (`-r`) is parsed into `Binding.repeat` (`Binding` interface `compat.ts:21-30`; parse flag `compat.ts:357`, push `compat.ts:380`) but `resolve` never reads it; measured `C-b Up Down` → `select-pane -U | table prefix` on 3.4/3.7/3.8 (tmux repeat-time default keeps prefix table and would run `Down`).
- `switch-client` detection (`index.ts:243-255`) uses regex token list and first token equality; `switchc` alias, `if-shell`/`command-prompt` wrappers, or `\;`-prefixed commands are not followed.

### Live-prefix extraction (`buildLiveState` + `parseShowOption`)
- `index.ts:145-162` reads `sections.prefix`/`prefix2` through `parseShowOption` (`rosebutton/src/dict/tmux-dictionary.ts:357-373`) then `normalisePrefix` (`compat.ts:389-396`, user mode).
- Measured perturbations:
  - `RB_TMUX_PREFIX=0x20` + keys `0x20 c` → `new-window | table prefix | prefix 0x20`; `Space c` → no binding. But real `show -g prefix` for `0x20` is `prefix  ` + raw space (same hex 3.4/3.7/3.8), which `parseShowOption` trims to empty → prefix `none`.
  - `RB_TMUX_PREFIX=0x7f` fixture works (`0x7f c -> new-window`), but live show for 0x7f emits raw byte 0x7f (3.7/3.8) or `\177` (3.4); `decodeKeyToken`→`\x7f`→user canonical `C-?`, while list-keys canonical for the 0x7f binding is `0x7f` → prefix detection misses and may misclassify `C-?` as prefix.
  - `RB_TMUX_PREFIX=" "` → trimmed → prefix `none`; `RB_TMUX_PREFIX=Foo` with valid chord returns prefix `none` (invalid prefix silently dropped; user input invalid still errors).
  - 3.4 `show -g prefix C-A` is `C-a`, `C-[` is `Escape`, `C-@` is `C-Space`; `keysTool` only matches the folded spelling, not the 3.8 spellings a user may type.

### Escapes / config grammar (measured identical on 3.4, 3.7, 3.8 via `source-file`)
```
\101 -> A     \u0041 -> A     \U00000041 -> A     \040 -> Space
\40 error     \400 error      \7 error            \377 error (unknown key)
\8 -> 8       \177 -> C-?     \302\200 -> raw C2 80
'\' -> backslash              '\;' rejected        "\;" -> \;
M-\; -> "M-;"  ^a/^A -> C-a
```
`decodeKeyToken` (`compat.ts:67-136`) requires three octal digits (first 0-3), matches measured accepts/rejects; single-quote literal backslash handling matches.

## Implications for bettermux
1. **Versioned key identity layer**: implement explicit grammar profiles: `legacy` (tmux ≤3.4: control folding a-z→C0, @.._→C0, space→0, ?→127; `^x` legacy; C-@→C-Space; no `[NUL]` names; `User<1000` only; `C-M-b` prints `M-C-b`) and `modern` (tmux ≥3.7: modifier-preserving, C-@/C-Space/0x00 distinct, `C-[` distinct from Escape, C-A≠C-a, C-X≠C-x, C0 `[NUL]…[US]`, `User≤1000` accepted but printed truncated, short `^x`). Select from `tmux -V` (already captured by bridge) or a capability probe; never assume 3.8 for 3.4/3.7.
2. **Do not collapse printed duplicates**: keep separate internal identities (or mark ambiguous) for `C-?` (63|CTRL vs raw 127) and `User100…User1000` when parsing `list-keys`; at minimum expose ambiguity instead of silently last-wins. For 3.4 fold user queries through the 3.4 profile before table lookup (C-[→Escape, C-A→C-a, C-X→C-x, C-@/0x00→C-Space) so lookups hit folded bindings.
3. **Preserve compat mappings that are correct**: `Space` vs `0x20`, `0x7f` (`\177` printed) vs `C-?`, `\302\200` raw C1, quoted `"M-{"`/`"M-}"`, `\;`, alias tables (`PgDn`→`NPage`), escaped command slicing, null-prototype table maps.
4. **Parse prefix from `show -g prefix/prefix2` by version and raw form**: don't `trim()` a raw-space value; distinguish raw `0x7f` byte vs literal `\177` vs `C-?`; apply the legacy folding profile on 3.4 output. Alternatively read prefix through a format/probe that preserves key text (not tested here) or record it from the same version-aware key parser.
5. **Resolution engine gaps to design for**: model `-r`/repeat-time table retention (19/19/17 default repeat bindings), pane mode table selection (copy-mode/copy-mode-vi) rather than only `switch-client -T`, and detect table switches beyond a leading `switch-client` token (aliases, wrapped `if-shell` commands, `\;` chains) or explicitly scope to direct bindings. 3.8 `prefix-timeout` only matters if modeling live key state.
6. **Defaults/capabilities are version-specific**: 3.8's `move` table / prefix `g` / floating-pane keys, 3.7's `C-[` copy-mode bindings, and the 23+48 changed commands. Consume runtime `list-keys` (as rb_keys does) and gate any generated config/known-binding assumptions on version. Fixtures must be generated per real binary; set `RB_TMUX_PREFIX2=None` explicitly (rb_keys defaults fixture prefix2 to `C-b`).
7. **Probe isolation**: bettermux should accept an explicit tmux binary/version and use `TMUX_TMPDIR` + unique `-L` + `-f /dev/null` for deterministic tests (do not replicate bridge's live probe that starts a server with the user's normal config by default; bridge uses `new-session -d -s rosebutton-probe` without `-f` and cleans sockets in `TMUX_TMPDIR||TMPDIR||/tmp`).

## Open questions
- tmux 3.5/3.6 were not built/measured; source diff shows the legacy control-folding removal and C0 table landing between 3.4 and 3.7, so exact 3.5/3.6 behavior needs a binary check before setting version cutoffs.
- Can duplicate printed keys (`C-?`, `User100`) be disambiguated from tmux itself (e.g. `list-keys -F '#{...}'`, config-file parse, or interactive query)? Not probed; bettermux could parse `~/.tmux.conf` as a secondary source while using `list-keys` for resolved defaults.
- Priority/need for exotic prefixes (`0x20`, `0x7f`, `C-@`, `User1000`) and whether live prefix extraction can use a cleaner tmux format (`display-message -p` not tested).
- `parseShowOption`/show-options formatting difference (3.4 `\177` vs 3.7 raw `0x7f`; raw space in all) should be confirmed in `options.c` if live-prefix parsing is centralized.
