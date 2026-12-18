# ShowcaseRecon12 — rosebutton tmux dictionary parser

Read-only scout. No tmux server spawned; fixture files read directly. Scratch: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon12/{run.ts,out.json,quirks.ts,quirks.json,chain.ts,table.ts}`. Bun 1.4.4.

## SOURCE: exported surface

`/home/vgpnk/Projects/rosebutton/src/dict/tmux-dictionary.ts` (617 lines)
- `TmuxBinding` (:4): `{ table: string; key: string; canonicalKey: string | null; parsedKey: TmuxKey | null; command: string; repeat: boolean; note: string | null; line: number; error: string | null; shadowedBy: number | null; flags: string[] }`
- `TmuxDictionaryIssue` (:20): `{ type: "unparseable-binding" | "unparseable-prefix" | "shadowed"; bindingIndex?: number; detail: string }`
- `TmuxDictionary` (:26): `{ prefix, prefix2: TmuxKey | null; prefixName, prefix2Name: string | null; bindings: TmuxBinding[]; tables: Record<string, Record<string, number>>; byCommand: Record<string, number[]>; issues: TmuxDictionaryIssue[]; commands: string[]; version: string }`
- `BuildDictionaryInput` (:41): `{ prefix: string | TmuxKey | null; prefix2?: string | TmuxKey | null; bindings: readonly TmuxBinding[]; commands?: string | readonly string[] }`
- `TmuxResolution` (:48): `{ status: "complete"; binding: TmuxBinding; table: string } | { status: "partial" | "none"; binding?: never; table: string }`
- `parseListKeys(text: string): TmuxBinding[]` (:266)
- `parseShowOption(text: string): Record<string, string>` (:357)
- `buildDictionary(input: BuildDictionaryInput): TmuxDictionary` (:410)
- `switchedTable(command: string): string | null` (:506)
- `resolveSequence(dictionary: TmuxDictionary, chords: readonly string[], table?: string): TmuxResolution` (:531)

`/home/vgpnk/Projects/rosebutton/src/dict/tmux.ts` (311 lines)
- `TmuxSentinel` (:6) = `"None" | "Any" | "Unknown"`; `TmuxBase` (:7) = named | character | control | mouse | user | sentinel; `TmuxKey` (:16) = `{ base: TmuxBase; ctrl: boolean; alt: boolean; shift: boolean }`
- `parseTmuxKey(input: string): TmuxKey | null` (:61); `formatTmuxKey(parsed: TmuxKey): string` (:135)
- `TMUX_UNREPRESENTABLE_DOM_KEYS` (:170); `tmuxKeyFromDom(fields: DomKeyFields): string | null` (:179); `tmuxBytes(input: string | TmuxKey, mode: "legacy" | "csi-u"): number[] | null` (:268)
- Runtime import: `../data/tmux/key-names`; type-only imports `../core/schema`, `./keys`; `tmux-dictionary.ts` imports `parseTmuxKey` from `./tmux`.

## MEASURED: fixtures (sha256 verified identical across fixture copies)

- 3.4: `/fast/scratch/ufotmux/fixtures/keys-3.4.txt` = `src/fixtures/tmux/3.4/keys.txt` = `3c485991…` (260 lines)
- 3.7: `/fast/scratch/ufotmux/fixtures/keys-3.7.txt` = `src/fixtures/tmux/3.7/keys.txt` = `31775d48…` (275 lines)
- 3.8: `/fast/scratch/ufotmux/probe/keys-3.8.txt` = `src/fixtures/tmux/3.8/keys.txt` = rosebutton `src/dict/fixtures/tmux-list-keys.txt` = `f6df4027…` (308 lines)
- Options (`opts-3.{4,7}.txt`, `probe/opts-3.8.txt`) in all three: `prefix C-b`, `prefix2 None`; `parseShowOption` yields `prefix: "C-b"`, `prefix2: "None"`.

Command: `cd /fast/scratch/ufotmux/recon-tmp/ShowcaseRecon12 && bun run.ts` (imports absolute `tmux-dictionary.ts`; exit 0).

| ver | bindings | tables (counts) | errors | issues | shadowed | repeat flags | note flags | distinct byCommand | version |
|-----|----------|-----------------|--------|--------|----------|--------------|------------|--------------------|---------|
| 3.4 | 260 | 4: copy-mode 72, copy-mode-vi 87, prefix 85, root 16 | 0 | 0 | 0 | 17 | 0 | 169 | `fnv1a-73692b87` |
| 3.7 | 275 | 4: copy-mode 75, copy-mode-vi 88, prefix 88, root 24 | 0 | 0 | 0 | 17 | 0 | 180 | `fnv1a-5eeca23b` |
| 3.8 | 308 | 5: copy-mode 78, copy-mode-vi 88, move 19, prefix 93, root 30 | 0 | 0 | 0 | 17 | 0 | 211 | `fnv1a-720a1d39` |

- Every binding has `canonicalKey !== null`; `tables` entry totals equal binding totals; `prefixName="C-b"`, `prefix2Name=null` (sentinel `None` normalized to null), `prefix2=null`.
- `commands` length = 0 in all three because `commands` input omitted; `byCommand` is still populated (incl. shadowed/unparseable entries).

## MEASURED: resolveSequence spot checks (3.4 and 3.8 identical)

- `["C-b"]` -> `partial`, table `prefix`; `["C-b","c"]` -> complete `new-window` (prefix); `["C-b","z"]` -> `resize-pane -Z` (prefix); `["C-b","["]` -> `copy-mode` (prefix); `["C-b","C-b"]` -> `send-prefix` (prefix).
- 3.8 only: `["C-b","g","1"]` -> complete table `move`, `move-pane -P top-left` (`prefix g` = `switch-client -T move`).
- `["C-b","g","z"]` -> none, table `move`; `["C-b","g","g"]` -> none, table `move` (fallback is root-only, never prefix).
- `["C-b","g","C-b"]` -> `partial`, table `prefix` (prefix/prefix2 win in non-prefix tables).
- `resolveSequence(d, ["C-b"], "copy-mode")` -> `{status:"none", table:"prefix"}`; `["Escape"], "copy-mode"` -> complete `send-keys -X cancel`; `["Escape"], "move"` -> none (no root fallback key).
- `switchedTable`: handles `switch-client -T copy-mode`, `-Tcopy-mode`, `-T 'copy-mode'` -> `"copy-mode"`; `send-keys x` -> null.

## MEASURED/SOURCE: quirks and pitfalls

- 3.8 adds the `move` table (19 entries) plus `prefix g -> switch-client -T move`; 3.4/3.7 fixtures have only 4 tables. 3.8 also increases root 16->24->30, prefix 85->88->93, copy-mode 72->75->78.
- No `-N` option notes in default fixtures: 22 lines match ` -N ` text in every fixture, but all are command args (`send-keys -X -N 5 …`). `parseListKeys` stops option scanning at the first non-option token, so `note` is null and `flags` has no `note` (SOURCE :284-321).
- Synthetic malformed probe (`quirks.ts`): duplicate same-table key flags the earlier binding `shadowedBy: index` + pushes `{type:"shadowed", bindingIndex, detail:"prefix C-a shadowed by binding 2"}`; 2nd binding wins; last bind wins in `tables`.
- Synthetic unparseable key `bad\777` (octal 4-7 rejected) -> `error:"invalid-token"`, `flags:["unparseable"]`, `canonicalKey:null`, excluded from `tables`, still indexed in `byCommand`; `buildDictionary` pushes `{type:"unparseable-binding", detail:"4: invalid-token"}`. Non-`bind-key`/`bind` lines are silently skipped (not in bindings/issues).
- List-mode canonical identity keeps distinct keys: `" "` -> `0x20` vs `Space` -> `Space`; `C-?` vs `0x7f` remain separate table entries (`canonicalizeKey` list mode, :226). `-n` maps table to `root`; bare `bind-key` defaults to `prefix`.
- `version` is `fnv1a-` hash of `[prefixName, prefix2Name, bindings.map([table,canonicalKey,command,repeat,note])]` (:455-460), NOT the tmux version string — hashes differ per fixture even with identical prefix.
- `resolveSequence` with explicit `table` resolves only one chord (`table !== undefined` branch returns after first chord, :539-556); multi-chord chaining applies only in the no-table walk. Prefix table miss on repeating prefix consumes chord (`partial`), never falls back to root.
- `parseListKeys` key/command schema quirks: `command` is raw slice from end of key token to line end (preserves `\;`, quotes, braces); table mention like 3.8 `move` long `display-menu` lines parse cleanly (0 errors on 308 lines).
- Bun direct-TS load works with zero install; note Bun cold invocation measured ~6-7 s per script.

## Confidence / unknowns

- HIGH for exports/signatures, fixture counts, resolution behavior (SOURCE + MEASURED).
- Not exercised: `tmuxKeyFromDom`, `tmuxBytes`, full `tmux.ts` DOM/CSI-U paths, and real tmux live `list-keys -N` notes (fixtures only).
