# ShowcaseRecon17 — omegaG config grammar

Scope: `/home/vgpnk/Projects/omegag` at HEAD `5618615` (`git describe`: `v3.3.0-2-g5618615`, clean tree; MEASURED). Read-only; no tmux probe/daemon touched.

## Artifact / binary status (MEASURED)
- `test -e /home/vgpnk/Projects/omegag/target/{release,debug}/ds4cc`: both **ABSENT**; `/home/vgpnk/Projects/omegag/target` itself is **ABSENT**; `command -v ds4cc` -> `<none>`.
- `cargo metadata --manifest-path /home/vgpnk/Projects/omegag/Cargo.toml --no-deps --format-version 1`: package `ds4cc 3.3.0`, bin target `ds4cc`, `target_directory=/home/vgpnk/Projects/omegag/target` (not built).
- No live `ds4cc` binary exists to run `--help`; all CLI/dry-run facts below are **SOURCE** unless marked otherwise.

## Config location and load semantics (SOURCE)
- Path: Linux `$XDG_CONFIG_HOME/ds4cc/config.toml` when non-empty, else `$HOME/.config/ds4cc/config.toml`, else relative `.config/ds4cc/config.toml` (`config.rs:594-604`, `platform/linux/paths.rs:7-25`). Windows `%APPDATA%\ds4cc\config.toml`, else `ds4cc.toml` (`config.rs:594-604`, `platform/win_impl.rs:3-10`).
- Missing file -> all defaults; malformed TOML or type error -> all defaults with warning `Failed to parse config file <path>: <error>. Using defaults.` (`config.rs:553-588`). Unknown keys/fields are silently ignored (`config.rs:724-730` test).
- Top-level scalars must precede the first `[table]` (TOML rule; `docs/MAPPING.md:16`). `[buttons]` = P1; `[profile_1]`..`[profile_4]` = P2..P5 (`docs/MAPPING.md:614-642`).

## Accepted TOML schema, types, defaults (SOURCE unless noted)
| Table / key | Fields (type) and defaults | Notes / evidence |
|---|---|---|
| top-level | `profiles: u8 = 2` (Linux) / `4` (other); `long_press_ms: u64 = 750`; `profile_lightbar: Vec<[u8;3]> = []` | `config.rs:9-38,507-538`; top-level scalars only |
| `[lightbar]` | `r: u8 = 255`, `g: u8 = 140`, `b: u8 = 0` | `config.rs:165-178`; **no `serde(default)` on ColorConfig** (see pitfalls) |
| `[scroll]` | `dead_zone: u8 = 20`, `sensitivity: f32 = 1.0`, `horizontal: bool = true` | `config.rs:183-215` |
| `[stick_mouse]` | `enabled: bool = true`, `sensitivity: f32 = 7.0`, `dead_zone: u8 = 6` | `config.rs:393-417` |
| `[touchpad]` | `enabled: bool = true`, `sensitivity: f32 = 1.0 Linux / 10.0 other`, `acceleration: bool = true Linux / false other` | `config.rs:421-428,473-487` |
| `[gyro]` | `enabled: bool = false`, `sensitivity: f32 = 12.0`, `dead_zone: f32 = 1.5`, `activate: String = ""`, `invert_x: bool = false`, `invert_y: bool = false` | `config.rs:446-470`; Linux behavior only |
| `[rumble]` | `on_profile_switch: bool = false` | `config.rs:431-439`; Linux pulse `left=0,right=96,ms=60` (`mapper.rs:985`) |
| `[tmux]` | `auto_detect: bool = true`, `prefix: String = "Ctrl+B"` | `config.rs:369-390` |
| `[buttons]`, `[profile_1]`..`[profile_4]` | 21 base `String` fields + 21 `<base>_long` `String` fields = **42** | `config.rs:217-263`; field count measured by parsing config.rs: 21 base, 21 `_long` |
| `[launchers.<name>]` | `text: String = ""`, `enter: bool = false`; map key `<name>` arbitrary | `config.rs:155-162`; built-in `godspeed` = `text="| godspeed", enter=true`, merged if absent (`config.rs:543-550`) |
| `[voice]` | `app_command: String = ""` | `config.rs:47-60`; empty disables tray item; split via `parse_argv` (`launcher.rs:66-79`) |
| `[codex_micro]` | `enabled=false, demo_mode=false, codex_executable="codex", cwd="", request_timeout_ms=15000, reconnect_min_ms=250, reconnect_max_ms=8000, composer_limit=16384, voice_argv=[], voice_timeout_ms=30000, voice_output_limit=16384, brightness=70, inactivity_seconds=180, analog_dead_zone=48, analog_hysteresis=12, source_policy="recent", custom_order=[], commands={}, skills={}, cardinal_actions={}` (last three maps of `String->String`) | `config.rs:65-120`; Linux warns if `enabled`; `normalize()` clamps (`config.rs:122-152`) |

All structs except `ColorConfig` carry `#[serde(default)]`, so partial tables are accepted and unnamed fields take defaults (`config.rs:8,46,64,156,184,218,370,394,420,432,447`).

### Exact 21 button controls (`config.rs:217-263`; `mapper.rs:225-322`)
`l2,l1,ps,mute,l2_full,r2_full,r1,r2,square,share,options,touchpad,cross,circle,triangle,l3,r3,dpad_up,dpad_down,dpad_left,dpad_right`
Each also accepts `<name>_long`: `l2_long,l1_long,ps_long,mute_long,l2_full_long,r2_full_long,r1_long,r2_long,square_long,share_long,options_long,touchpad_long,cross_long,circle_long,triangle_long,l3_long,r3_long,dpad_up_long,dpad_down_long,dpad_left_long,dpad_right_long`.

### Missing-field/profile fallback and default maps (SOURCE)
- `[buttons]` missing fields -> `ButtonsConfig::default()` = `omp()` on Linux, `classic()` elsewhere (`config.rs:339-346`). A present `[profile_N]` table overlays supplied keys onto `classic()` (never P1); absent tables resolve to classic in MapperState (`config.rs:348-368`, `mapper.rs:810-818`). `Config::default` seeds Linux `profile_1=Some(classic)` and `profiles=2` (`config.rs:507-538`).
- Linux P1 `omp` overrides (`config.rs:316-337`): `cross=macro:+enter ~15 -enter`; `circle=macro:+escape ~15 -escape`; `triangle=macro:"/switch" +enter ~15 -enter`; `square=macro:"/restart" +enter ~15 -enter`; `share=macro:"/export" +enter ~15 -enter`; `options=macro:+super ~5 +alt ~5 +enter ~11 -super ~5 -alt ~5 -enter ~5 "cd projects" +enter ~5 -enter ~5 "omp" +enter ~5 -enter`; `l1=workspace:prev:1-5`; `r1=workspace:next:1-5`; `l2=super+alt+space`; `r2=super+space`; `l3=macro:+alt ~5 +a ~17 -alt ~5 -a`; `l3_long=macro:+super ~5 +a ~5 -super ~5 -a ~17 +super ~5 +c ~5 -super ~5 -c`; `r3=macro:+shift ~5 +alt ~17 -shift ~5 -alt`; `r3_long=macro:+super ~5 +v ~5 -super ~5 -v ~17 +enter ~5 -enter`; `touchpad=mouse:left`; `touchpad_long=macro:+contextmenu ~5 -contextmenu`. Unlisted keys inherit classic.
- `classic` (`config.rs:267-315`): `cross=enter`, `circle=escape`, `triangle=tab`, `square=new-window`, `l1=previous-window`, `r1=next-window`, `r2=kill-window`, `l2=hold:ctrl+super`, `l3=launcher:godspeed`, `r3=ctrl+u`, `ps=profile:next`, `touchpad="new-window -c ~"`, `dpad_up/down/left/right=repeat:up/down/left/right`; `share,options,mute,l2_full,r2_full` and every `_long` are `""`.

## Validation rules and action grammar (SOURCE)
- **Load-time**: serde/toml type errors (wrong TOML type, u8 outside 0..255, `[profile_N]` non-table, malformed syntax, missing `r/g/b` in a present `[lightbar]`) reject the whole file -> defaults. Wrong types in button/table strings also reject whole file.
- **`profiles`**: u8 accepted 0..255 then clamped to `1..=5` with warning `profiles must be 1..=5; clamping N` (`mapper.rs:819-821,869`); `profile:next/prev` wrap within active count; `profile:N` with `N=0` or `N>active` logs `ignoring unavailable profile:N` and ignores (`mapper.rs:969-991`).
- **`profile_lightbar`**: `[u8;3]` exact triples; no length check; missing index falls back to `[lightbar]`; extra entries unused; Linux output only (`mapper.rs:929-934`, `docs/MAPPING.md:644-666`).
- **`gyro.activate`**: empty = always active; non-empty validated by `Control::from_name`, which is **case-insensitive** (`to_ascii_lowercase`, `mapper.rs:305-322`) against the 21 controls; unknown warns `unknown gyro activation button ...` and becomes `None` (always active) (`mapper.rs:822-830,1427-1435`). (MAPPING says exact lowercase; source is more lenient.) Gyro motion is Linux-only; Windows parses `[gyro]` but its input path supplies no gyro (`docs/MAPPING.md:956-978`).
- **`_long`**: if base resolves to `hold:`/`repeat:`, non-empty long is ignored with warning and base kept. Otherwise non-empty long: resolve Fire/Click -> wraps long; valid disallowed kind (`hold:`,`repeat:`,`profile:`) -> warning `_long requires a fire-once or mouse mapping; ignored ...`, base kept; **unresolved/invalid long -> entire button None (both base and long lost)** (`mapper.rs:694-718`; `docs/MAPPING.md:27-31,588-610`).
- **Button value resolution order** (`mapper.rs:587-663`): `""` -> unmapped; tmux action (detected exact/base token, then built-in defaults) -> `prefix + key`; Claude Code binding; `launcher:<name>` (must exist and have non-empty text, else warning/None); then explicit grammar prefixes; then bare combo / whitespace sequence.
- **Explicit prefixes** (`mapper.rs:495-582`): `macro:` steps `+KEY`/`-KEY` (single-key combo only), `~N` (0..=5000 ms), quoted `"text"` (`\"`/`\\` escapes only); `workspace:prev|next[:MIN-MAX]` (default 1-5, min>0, max>=min); `text:`/`line:` (non-empty, line adds Enter); `hold:` (`mouse:left|right|middle` or combo); `repeat:` (combo); `seq:` (>1 chord); `exec:` (non-empty argv); `sh:` (non-empty); `hypr:`/`tmux:` (argv); `mouse:left|right|middle`; `rumble:L,R,ms` (exactly 3 ints; L/R u8, ms u32; kernel caps 65535 ms); `profile:next|prev|N` (N u8); `mic:toggle`; otherwise bare combo/sequence.
- **Keys** (`keys.rs:815-884`): `'+'`-separated names case-insensitive; tmux modifiers `C-`, `M-C-`, `M-S-`, `M-`, `S-` (prefix case-sensitive); named keys/aliases, F1-F24, keypad/media/VK names, raw `vk:0xNN`/`vk:NN`; single chars expand US Shift (`&`->Shift+7); `\;` escaped; whitespace sequence requires every token valid; invalid -> None.
- **Commands** (`commands.rs:8-80`): `parse_argv` supports single/double quotes and backslash escapes, no expansion/substitution/redirection; unterminated quote/trailing backslash -> None. `exec:` runs argv directly; `sh:` uses `sh -c` (Linux) / `cmd /C` (Windows); `hypr:` prepends `dispatch` and calls `hyprctl` (Linux only); `tmux:` runs `tmux` directly (Linux only) (`commands.rs:118-256`).
- **`[tmux]`** (`mapper.rs:598-607`; `tmux_detect.rs:30-89`; `detect.rs:116-150`): auto-detect runs `tmux show-options -g prefix` and `tmux list-keys -T prefix` (2 s timeout each), else reads `~/.tmux.conf` or `~/.config/tmux/tmux.conf`; parsed prefix/bindings win when present. Invalid configured `prefix` falls back to Ctrl+B. `parse_tmux_key` delegates to `keys::parse_combo` (`tmux_detect.rs:280-282`).

## CLI / dry-run flags (SOURCE; binary absent — cannot execute)
- Hand-rolled parser (`main.rs:130-202`): `-h/--help` (exit 0), `-V/--version` (`ds4cc 3.3.0`), `-v/--verbose` (debug logging), `--no-tray`, Linux only: `--dry-run`, `--device <ID>` or `--device=<ID>` (HID id e.g. `0003:054C:0CE6.000D`); unknown arg / missing device value -> usage + exit 2.
- `--dry-run` (`main.rs:890-895,1064-1069,1096-1119,1161-1164`): skips injector init, logs decoded `Input { ... }` and `Action (dry-run, not executed): ...`, does not grab touchpad or write controller output; still acquires the single-instance lock (`$XDG_RUNTIME_DIR/ds4cc.lock`, fallback config lock) before dry-run setup (`platform/linux/instance.rs:45-80`), so stop a running service first.

## Pitfalls / unresolved (evidence inline)
- **Partial `[lightbar]` fails whole config** [SOURCE]: `ColorConfig` has no `#[serde(default)]` (`config.rs:165-170`); e.g. `[lightbar]\nr=1` is a parse error -> all defaults. Omitting `[lightbar]` entirely is fine.
- Unknown keys are silently ignored [SOURCE]: `config.rs:724-730`; typos like `cross_logn` do nothing. An invalid `_long` can wipe both actions for that button [SOURCE]: `mapper.rs:694-718`.
- `macro:` cannot encode chords in one step (`+ctrl+a` invalid; use `+ctrl +a`), `seq:` requires at least 2 chords, `rumble:` motors are u8/ms u32 with no mapper-side clamp [SOURCE]: `mapper.rs:406-468,548-560`.
- Numeric motion settings (`scroll/stick_mouse/touchpad/gyro`, `long_press_ms`) have only TOML type checks, no range/finite clamp [SOURCE]: `mapper.rs:837-861`. `codex_micro.normalize()` clamps: `brightness<=100`, `analog_dead_zone 1..127`, `analog_hysteresis<=dead_zone-1`, `request_timeout_ms 100..120000`, `reconnect_min_ms 50..30000`, `reconnect_max_ms >=min && <=120000`, `composer_limit`/`voice_output_limit 1..1048576`, `voice_timeout_ms 100..300000`; truncates `commands`/`cardinal_actions` prompts to `composer_limit` (`config.rs:122-152`). `source_policy` is case-insensitive with unknown -> `recent` (`codex_micro.rs:49-56`), `cardinal_actions` reads keys `up/down/left/right`.
- Docs/source nuance [SOURCE]: `docs/MAPPING.md:939` says exact lowercase for `gyro.activate`, but `Control::from_name` lowercases input (`mapper.rs:305-322`). `packaging/linux/config.toml:51` calls P2..P5 built-in; `Config::default` seeds only `profile_1` on Linux (`config.rs:507-538`) and mapper resolves absent `profile_2..4` to classic (`mapper.rs:810-818`).
- Unresolved: no built `ds4cc` exists [MEASURED]; live TOML deserialization/dry-run not run because repo is read-only and unbuilt [INFERENCE].
