# 19 — omegag action/argv parsing (`commands.rs` + `mapper.rs` grammar)

## Verdict
- **Split of responsibilities [SOURCE]** `commands.rs` owns `parse_argv` + detached executors; action-prefix dispatch is **not** there — it is `mapper.rs:495-583` (`resolve_grammar`) called last in `ButtonMap::resolve` (`mapper.rs:587-663`, after empty/tmux-name/Claude/launcher).
- **Tokenizer exact rules [MEASURED]** Compiled the real `/home/vgpnk/Projects/omegag/src/commands.rs` read-only via `rustc --edition=2024 probe.rs` (stub `log`/`serde_json` modules), ran `./probe` (`probe.out`):
  - Splits on Rust `char::is_whitespace` (Unicode), outside quotes; repeated/leading/trailing whitespace skipped; `""`/whitespace-only → `Some([])`.
  - `'…'`: **no escapes at all** (backslash is literal); unterminated → `None`. `"…"`: only `\" \\ \$ \` \<newline>` are escapes (escaped newline is dropped: `"a\<NL>b"` → `"ab"`); any other `\x` keeps **both** chars (`"keep\q"` → `keep\q`); trailing `\` or unclosed → `None`.
  - Outside quotes `\X` → literal `X` for any char (`a\ b` → `a b`, `\;` → `;`, `a\<NL>b` → embedded newline), trailing `\` → `None`; empty quoted words yield empty argv entries (`'' ""` → `["",""]`); adjacent quoted/unquoted concatenate (`a''b` → `ab`).
  - **No shell semantics** [MEASURED]: `$HOME`, `` `id` ``, `$(id)`, `; | & && > < * ? ~`, `#` are all literal; no comments/expansion/globbing/redirection. Observed: `echo $HOME ...` → `["echo","$HOME","`id`","$(id)",";","|","&","&&",">","out","<","in","*","?","~"]`.
  - Parse failures [MEASURED]: `parse_argv("'unterminated")`, `"\"unterminated"`, `"bad \\"`, `"bad \"escape\\"` all `None`; `"bad \"\\q\""` → `Some(["bad","\\q"])`.
- **Error/execution semantics [SOURCE]** `parse_argv` failure in `resolve_grammar` → `None` → `log::warn!("unknown button mapping {value:?}")` at startup/reload (`mapper.rs:658-662`), mapping dropped, daemon continues. Invalid TOML instead falls back to full defaults (`config.rs:552-576`). Spawn failures warn (`commands.rs:143-145`); non-zero child exit is **debug only** (`commands.rs:98-102`); stdout/stderr are null, no exit status feedback (`commands.rs:118-148`). Unix `process_group(0)` + reaper thread; returns immediately after spawn (`commands.rs:118-148`).
- **betermux status [MEASURED]** `ufotmux/src` currently has only `contracts.ts`/`paths.ts` (+fixtures); no emitter exists yet. Examples below are the target strings from `docs/recon/31` + `leads/omegag.md`, TOML-round-tripped and executed end-to-end on tmux 3.4/3.7.

## Action grammar: exact accepted syntax + validation (`mapper.rs:495-583`)
Resolution order [SOURCE `mapper.rs:606-663`]: `""` → None/no warning; tmux action name (detected exact, then first-token base; builtin `default_key_for_action` exact/base `map:366-393`) → **sends prefix+key**, not CLI; Claude binding; `launcher:<name>` (`launcher.rs:42-51`, `mapper.rs:640-657`: user launcher then builtin `godspeed` `"| godspeed"`+Enter; empty/missing text → warning `launcher:{name} — no such non-empty action`, None); then grammar below; then bare combo/sequence. Values are **not trimmed**; prefix matches are case-sensitive at index 0 (`profile:next ` fails; `tmux: cmd ` still works because `parse_argv` ignores outer whitespace; `text: `/`sh:` preserve trailing spaces).

| Prefix | Parsed by / constraint | Action / execution |
|---|---|---|
| `macro:<steps>` | `parse_macro` (`404-469`): whitespace tokens; `"text"` supports only `\"`, `\\`, must be followed by whitespace/EOF (`""` valid, empty step ok); `+K`/`-K` require `parse_combo` to yield **exactly 1 key**; `~N` u64 **≤5000**; empty body or bad token → `Err` → warning `mapping {body:?} unmapped: invalid macro token {tok:?}`, None | `Action::Macro`; auto-releases held keys in reverse |
| `workspace:` | `prev\|next` + optional `:MIN-MAX` (`471-493`); default `1-5`; `min<=0` or `max<min` rejects; i32 (max unbounded) | `next_workspace` (`mapper.rs:135-142`), waits on both `hyprctl` calls (`commands.rs:181-244`), Linux only |
| `text:` / `line:` | raw remainder must be **non-empty** (no trim, any chars) | `LauncherText{enter:false/true}` |
| `hold:` | `mouse:left\|right\|middle` or `parse_combo` | `Hold` (not fire); `_long` ignored + warning, base kept (`mapper.rs:696-702`) |
| `repeat:` | `parse_combo` | `Repeat`; `_long` ignored + warning, base kept |
| `seq:` | `parse_sequence` (whitespace-separated `parse_combo` tokens `keys.rs:875-881`), **len > 1** required; 1 chord → None (no fallback) | `KeySequence` |
| `exec:` | `parse_argv`; argv must be **non-empty** | `spawn_argv`: program+args directly, no shell, stdio null, detached |
| `sh:` | raw remainder **non-empty**; no argv split | `sh -c <str>` (Unix) / `cmd /C` (Windows), detached |
| `hypr:` | `parse_argv`; **empty allowed** (quirk → spawns `hyprctl dispatch`); bad quote → None | `hyprctl dispatch <args>` detached; Windows warn+ignore |
| `tmux:` | `parse_argv`; **empty allowed** (quirk → bare `tmux`, argv `[]`); bad quote → None | `spawn_detached("tmux", argv)` detached; **no shell, no implied `-L`**; Windows warn+ignore (`commands.rs:246-257`) |
| `mouse:` | exact lowercase `left\|right\|middle` | click down+up; `hold:mouse:` for drag |
| `rumble:` | `split(',')` exactly 3 parts, **no whitespace**; `left:u8`, `right:u8` (0..=255), `ms:u32` (0..=4294967295) (`555-563`); Rust `parse` accepts leading `+`/`0` padding, rejects spaces/negatives/overflow [MEASURED `probe.out`] | Rumble; Linux strong=left/weak=right, `ms.min(65535)` (`platform/linux/device.rs:894-905`); parsed but no feedback on Windows |
| `profile:` | `next\|prev` or `u8` (`565-571`); `0` parses but runtime warns `ignoring unavailable profile:0`; `N>profiles` warns/ignores (`mapper.rs:976-981`); `>255`/empty/garbage → None/unknown; `profiles` clamped `1..=5` + warning (`819-821`) | Profile change; `_long` cannot be Profile (rejected, base kept) |
| `mic:toggle` | exact whole string | toggles mic |
| bare | `parse_sequence`: whitespace tokens, each `parse_combo` (`keys.rs:815-881`); 1 chord → `KeyCombo`, >1 → `KeySequence` | Input injection |

- `_long` combination [SOURCE `mapper.rs:688-721`]: base Hold/Repeat → warning `_long ignored…`, keep base; long Hold/Repeat/Profile → warning `_long requires a fire-once or mouse mapping`, keep base; **long invalid/None → whole control becomes None (base is also dropped)**.
- `launcher:` is matched before grammar, tmux/Claude names before that; **never emit bare tmux commands** (`new-window -d -t s1` first token `new-window` matches builtin `c` and injects prefix+c instead of running CLI; `default_key_for_action` only has 12 names, `mapper.rs:366-393`). Always prefix `tmux:`.

## Spatial tmux action strings for bettermux — end-to-end MEASURED
Staging: `spatial_probe.py` wrote these as TOML basic strings, decoded with Python `tomllib` (25/25 byte-identical values), parsed by compiled real `commands::parse_argv` (`argv_cli.rs`), then executed as argv on tmux 3.4 and 3.7 under isolated `TMUX_TMPDIR` + unique `-L recon19-*` + `-f /dev/null`; both versions matched unless noted. Output: `spatial_probe.out` (sessions killed, sockets unlinked).

| Use | omegag value (TOML string content) | argv after `tmux:` → `parse_argv` | MEASURED tmux 3.4 / 3.7 |
|---|---|---|---|
| dpad focus | `tmux:select-pane -t s1:0 -R` | `select-pane -t s1:0 -R` | rc 0; active %0→%2 (3-pane layout) |
| resize step | `tmux:resize-pane -t s1:0 -L 2` / `… -R 2` | `resize-pane -t s1:0 -L 2` | rc 0; %0 `60x40→58x40→60x40` |
| zoom | `tmux:resize-pane -Z -t s1:0` | `resize-pane -Z -t s1:0` | rc 0; `window_zoomed_flag` 0→1→0 |
| layout | `tmux:select-layout -t s1:0 tiled` | `select-layout -t s1:0 tiled` | rc 0; layout changed |
| next layout (CORRECTION) | `tmux:select-layout -t s1:0 next-layout` **BROKEN** → use `tmux:next-layout -t s1:0` (or `tmux:select-layout -o -t s1:0`) | `next-layout -t s1:0` | `select-layout … next-layout`: **rc 1 `invalid layout: next-layout`** on both 3.4 & 3.7; `next-layout` cmd rc 0 and layout changed; `select-layout -o` rc 0 |
| copy-mode | `tmux:copy-mode -t s1:0` / `tmux:copy-mode -q -t s1:0` | same | rc 0; `pane_in_mode` 0→1 / 0 |
| copy-mode scroll | `tmux:if-shell -F -t s1:0 '#{pane_in_mode}' 'send-keys -X -t s1:0 scroll-up' 'copy-mode -t s1:0'` | `if-shell -F -t s1:0 #{pane_in_mode} "send-keys -X -t s1:0 scroll-up" "copy-mode -t s1:0"` | rc 0; caller 1: mode 0→1 pos 0; call 2: pos 1; call 3: pos 2 |
| touch token | `tmux:select-pane -t 's1:0.{top-left}'` | `select-pane -t s1:0.{top-left}` | rc 0; active %0 (top-left) |
| window cycle | `tmux:next-window -t s1` / `previous-window` / `last-window` | same | rc 0; active @0↔@1 (2 windows) |
| new window | `tmux:new-window -d -t s1 -c ~` | `new-window -d -t s1 -c ~` | rc 0; adds `@1` window, keeps `@0` active (`-d`); without `-d` selects `@1` (measured) |
| split / swap / last-pane | `tmux:split-window -h -t s1:0` / `tmux:swap-pane -U -t s1:0` / `tmux:last-pane -t s1:0` | same | rc 0; panes 3→4, pane order/active changed |
| message | `tmux:display-message -p -t s1:0 bettermux` | `display-message -p -t s1:0 bettermux` | rc 0, stdout `bettermux`; without `-p` rc 0 silent |
| socket-scoped | `tmux:-L <sock> -f /dev/null display-message -p -t s1:0 '#{pane_id} #{window_width}'` | `-L <sock> -f /dev/null display-message …` | rc 0, stdout `%0 120` on both (TMUX_TMPDIR set); `-L` must precede command |
| apostrophe | `tmux:display-message -p -t s1:0 'it'\''s ok'` | `… "it's ok"` | rc 0, stdout `it's ok`; TOML basic string `"… 'it'\\''s ok'"` round-trips |

## Pitfalls for bettermux emitter/validator
- **Quoting inverse [MEASURED]**: wrapping `'…'` cannot escape `'` (`'it's'` → None) and keeps `\` literal; use raw token when no whitespace/`'`/`"`/`\` (shell metachars-safe), else single-quote with `'` → `'\''` (`'it'\''s'` → `it's`; `'back\slash'` → `back\slash`; verified on edge tokens). Newline inside single/double quotes is preserved (`probe.out`). TOML layer: emit basic double-quoted strings with JSON-style escaping (`\` and `"` escaped); doing `json.dumps(value)` round-tripped 25/25 values through `tomllib` and matched `parse_argv` on reparse.
- `tmux:` never adds `-L`/`-f`/`-t`; daemon env (systemd unit has no `Environment=`) picks socket dir (`TMUX_TMPDIR` else `/tmp`). Emit explicit `-t <sess>:<win>` and, for isolated targets, `tmux:-L <sock> …` (still needs daemon `TMUX_TMPDIR` for non-`/tmp` dir). `-f /dev/null` only matters if that invocation boots the server. `-L` is also a `select-pane`/`resize-pane` direction flag, so only the pre-command `-L <sock>` is the socket.
- `tmux:`/`hypr:` empty string is accepted (`Some([])`) and really spawns bare `tmux`/`hyprctl dispatch`; validate non-empty in `validateOmegaGAction` even though omegag accepts it.
- Actions are detached/async: `ActionQueue` FIFO (`main.rs:49-111,553-554`) only orders **spawn**; independent tmux processes can race/reorder, and failures are invisible (debug log only). `workspace:` is synchronous; `tmux:` is not. For burst spatial nav/resize, bettermux should pace/sequence outside or use single if-shell commands.
- Targetless tmux commands act on the server's "current" session/window (non-deterministic with multiple sessions); use `-t <sess>:<win>` or `%pane`. Note `select-pane -D` from a full-height left pane stayed on `%0` in our 3-pane layout (no neighbor), while `-R` moved; edge behavior is geometry-dependent.
- `new-window`/`split-window`/`select-layout` etc are 3.4+3.7 common; avoid 3.7-only flags (`copy-mode -d/-S`, `new-pane`, new layouts). `select-layout <layout>` accepts named layouts (`tiled`, `even-*`, `main-*`), **not** `next-layout`; use `next-layout`/`previous-layout` commands or `select-layout -o`.

## Evidence paths
- Source: `/home/vgpnk/Projects/omegag/src/commands.rs` (`parse_argv` 8-88; tests 259-293; `hypr` 165-179; `workspace` 181-244; `tmux` 246-257); `src/mapper.rs` (Action 76-114; `default_key_for_action` 366-393; `parse_macro` 404-469; `resolve_grammar` 495-583; `resolve` 587-663; `_long` 688-721; execution 1959-1975); `src/keys.rs:815-881`; `src/config.rs:552-585`; `src/launcher.rs:42-76`; `src/platform/linux/device.rs:894-905`.
- Scratch/artifacts (own subdir): `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon19/{probe.rs,probe.out,argv_cli.rs,spatial_probe.py,spatial_probe.out}`. No sibling repo or substrate edited; no default/other tmux socket touched.
