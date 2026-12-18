# ShowcaseRecon24 — rosebutton bridge + agent wiring (read-only recon)

## Bottom line
- Bridge and agent sources are intact today (no zero-byte/NUL-filled files in `rosebutton/bridge`, `rosebutton/src`, `rosebutton-agent/src`; `git -C rosebutton status --porcelain` = 0 lines). Only zero file is the intentional `rosebutton-agent/eval/fixtures/empty.hex` (MEASURED).
- There is **no `bridge/index.mjs`**; the bridge entrypoint is `bridge/server.mjs` (`package.json` script `"bridge": "node bridge/server.mjs"`). (SOURCE `rosebutton/package.json`, `ls bridge/`).
- A scratch-isolated bridge is fully runnable now and answers `/health`, `/clock`, `/tmux/dictionary`, `/events` (MEASURED below).
- Host services are **not** demo-ready as-is: `rosebutton-bridge.service` is inactive (no 5180, no token), `rosebutton-surface.service` is "active" but Vite lost its config and listens on `[::1]:5173` only, and Kimi WebBridge has `extension_connected:false` (MEASURED). Live `rb_surface` currently fails with `WebBridge: the Kimi WebBridge extension is not connected`.

## Intact modules / zeroed paths
- Bridge: `bridge/{server.mjs,tmux.mjs,evdev.mjs,evdev-codes.mjs,cdp.mjs,ingest.mjs,ir.mjs}`, `bridge/test/*.test.mjs`, 3 systemd unit templates, `bridge/README.md`. All non-zero, no NUL bytes (MEASURED sizes: server 26089, tmux 5089, evdev 18505).
- Agent: `extension/index.ts` + `src/{paths,types}.ts`, `src/color`, `src/keys` (+fixtures), `src/pad` (+fixtures), `src/spatial`, `src/surface`. All intact (MEASURED).
- Avoid/ignore: `rosebutton-agent/eval/fixtures/empty.hex` (0 bytes, intentional malformed fixture). `/fast/scratch/rosebutton-substrate/wt/bridge` appears in `git worktree list` as prunable but directory does not exist (MEASURED). Current `rosebutton` main checkout is clean; the stale "zeroed worktree" warning does not match the files on disk now.

## Bridge CLI, auth, endpoints (SOURCE `rosebutton/bridge/server.mjs`)
- Entry: `node bridge/server.mjs [--port 5180] [--cdp http://127.0.0.1:9222] [--evdev auto|all|off|/dev/input/eventN,...] [--tmux-socket NAME] [--origin URL]... [--no-public-origins] [--token-file PATH] [--abs-min-interval-ms 4] [--allow-ir-transmit]`. Binds `127.0.0.1` only (line 621); Node >=24, zero npm deps.
- Auth: `Authorization: Bearer <token>` (or `?token=` only for non-IR/non-ingest GET/SSE). `--token-file` writes mode 0600 atomically and keeps token out of stdout/journal (lines 162-185, 626, 665). No token printed here.
- Endpoints (lines 390-543): `GET /health`, `GET /clock`, `GET /tmux/dictionary`, `GET /events?session=<id>` (SSE, 15 s keepalive), `POST /cdp/inject`, `POST /ir/transmit` (dry-run unless `--allow-ir-transmit`), `GET /ir/status`, `POST /ingest/v1/observations` (64 KiB, bearer-only, no Origin, channels ir rx/environment/device-command). Unauthenticated non-OPTIONS -> 401.
- `/health` schema (line 442): `{ok, service:"rosebutton-bridge", version:1, cdpUrl, evdev:{enabled, discoveryError, devices:[{devicePath,deviceName,open,error}]}, sessions}`. Agent `checkHealth` (`src/surface/index.ts:67`) requires `ok===true` and numeric `sessions`.
- `/tmux/dictionary` schema (`tmux.mjs:56`): `{sections:{version,prefix,prefix2,listKeys,listCommands}, errors:[{section,message,code,signal,timedOut,stdout,stderr}], usedProbe, probeSocket}`. Runs `tmux -V`, `show -g prefix`, `show -g prefix2`, `list-keys`, `list-commands` with 2500 ms timeout, no shell.
- Evdev module (`evdev.mjs`): pure exports `parseInputDevices` (20), `resolveDeviceSelection` (104), `parseInputEvent` (123), `canonicalControl` (185), `NativeTapEncoder` (215), `EvdevTap` (289, `start/getStatus/stop`); read-only `O_RDONLY|O_NONBLOCK`, never EVIOCGRAB/ioctls; `auto` only PlayStation/gamepad nodes (104). Use `--evdev off` for demos without hardware.

## MEASURED isolated bridge probe (scratch only; cleaned up)
Command shape (scratch `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon24`, tmux 3.7 built binary, `-f /dev/null`, unique `-L rb-recon24-$$`, `TMUX_TMPDIR=$SCR/tmux-tmp`):
```
TMUX_TMPDIR=$SCR/tmux-tmp /fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux -f /dev/null -L $SOCK new-session -d -s recon24
TMUX_TMPDIR=$SCR/tmux-tmp PATH=/fast/scratch/ufotmux/tmux/inst-3.7/bin:$PATH \
  ~/.local/share/fnm/aliases/default/bin/node /home/vgpnk/Projects/rosebutton/bridge/server.mjs \
  --port 15180 --evdev off --tmux-socket $SOCK --no-public-origins --token-file $SCR/token
```
Observed:
- stdout line 1: `rosebutton bridge: http://127.0.0.1:15180`; token file 43 bytes; unauth `GET /health` -> `http=401`.
- `GET /health` (bearer): `{"ok":true,"service":"rosebutton-bridge","version":1,"cdpUrl":"http://127.0.0.1:9222","evdev":{"enabled":false,"discoveryError":null,"devices":[]},"sessions":0}`.
- `GET /clock`: `{"monoUs":7374397235,"realtimeUs":1797630021510000,"evdevClock":"realtime",...}`.
- `GET /tmux/dictionary`: `{"version":"tmux 3.7\n","prefix":"prefix C-b\n","prefix2":"prefix2 None\n","listKeysLines":275,"listCommandsLines":91,"errors":[],"usedProbe":false,"probeSocket":null}` (scratch server had `-f /dev/null`, hence default C-b and no user binds; host 3.8 dictionary differs).
- `GET /events?session=recon24` SSE greeting: `: rosebutton bridge` / `retry: 2000`.
- Cleanup verified after trap: scratch `tmux-tmp/tmux-1000/` empty, port 15180 closed, no stray processes (MEASURED). Node used: fnm default `v24.23.0` (host PATH `node` is v26.11.1; agent requires Bun 1.4.4 at `/home/vgpnk/.local/bin/bun`).

## Agent wiring (`rosebutton-agent`)
- `extension/index.ts` registers 5 tools: `rb_color`, `rb_keys`, `rb_pad`, `rb_spatial` (`approval:"read"`) and `rb_surface` (`approval:"write"`, input `{press: string[1..6]}`). Package `"omp": {"extensions":["./extension/index.ts"]}`.
- Sibling loading: `src/paths.ts` — `RB_ROSEBUTTON_DIR` (default `../rosebutton`), `RB_XXT_DIR` (default `../rosebuttonxxt`), dynamic `loadRosebutton()`.
- `rb_surface` (`src/surface/index.ts`): env defaults `RB_SURFACE_URL=http://127.0.0.1:5178/?debug`, `RB_BRIDGE_URL=http://127.0.0.1:5180`, `RB_BRIDGE_TOKEN_FILE` or `$XDG_RUNTIME_DIR/rosebutton-bridge.token`, `RB_WEBBRIDGE_URL=http://127.0.0.1:10086` (lines 39-54). Flow: ping WebBridge `/status` (requires `running:true` and `extension_connected:true`), ensure tab, wait for `#rb-capture` + `details.bridge`, health-check bridge, submit page form (`.bridge-form input[type=url]`, `input[type=password]`, `button[type=submit]`; `page.ts:208`), dispatch chords, read `window.__rosebutton` records (`?debug` required; `rosebutton/src/main.ts`).
- `rb_keys` (`src/keys/index.ts:145-171`): fixture mode when `RB_TMUX_LIST_KEYS` set (`RB_TMUX_PREFIX`, `RB_TMUX_PREFIX2`); live mode calls `bridge/tmux.mjs getTmuxDictionary()` with `socketName=null` — it does **not** use the bridge's `--tmux-socket` or HTTP server, so live `rb_keys` probes the default tmux server (or spawns a private probe under `TMUX_TMPDIR/TMPDIR//tmp`).
- MEASURED agent tools via Bun (no live side effects): `rb_surface({"press":["C-Space","c"]})` -> `{"text":"WebBridge: the Kimi WebBridge extension is not connected","isError":true}`; `rb_keys` with `RB_TMUX_LIST_KEYS=eval/fixtures/tmux-list-keys.txt RB_TMUX_PREFIX=C-Space` -> `C-Space c -> new-window -c "#{pane_current_path}" | table prefix | prefix C-Space`; `rb_pad` with `RB_PAD_FIXTURE=src/pad/fixtures/rest.hex` -> `pad usb 250 Hz, 50 reports | still yes | ... | battery 100% full`; `rb_color({"text":"#1e90ff"})` -> `read as hex6 | #1e90ff | ...`.

## Current host state (MEASURED 2026-12-18 ~18:40 -03)
- `systemctl --user is-active rosebutton-bridge` = inactive; status: inactive (dead) since 16:37:49, Main PID 1468 exited 0. No 127.0.0.1:5180 listener; `/run/user/1000/rosebutton-bridge.token` missing.
- `rosebutton-surface` = active, but PID 1469 Vite has cwd `/home/vgpnk/Projects/rosebutton (deleted)`; after `vite.config.ts changed, restarting server` at 18:28:05 it serves `http://localhost:5173/` on `[::1]:5173` only. `curl http://127.0.0.1:5178/` and `:5173` fail; `:5178` has no listener. Restart of the unit (outside this read-only lane) is needed to restore 5178 from the intact checkout.
- `kimi-webbridge`: systemd unit inactive, but manual daemon pid 454842 (`~/.kimi-webbridge/bin/kimi-webbridge run --addr 127.0.0.1:10086`) is listening; `/status` = `{"extension_connected":false,...,"port":10086,"running":true,...,"version":"v2.0.36","update_available":{"current":"v2.0.36","latest":"v2.0.43"}}`.
- Installed user units exist at `~/.config/systemd/user/rosebutton-{bridge,surface}.service`; bridge unit `ExecStart=...node .../bridge/server.mjs --evdev auto --no-public-origins --token-file %t/rosebutton-bridge.token` (extra `After=network.target` vs template).

## Demo recommendations / pitfalls
1. Offline/reliable demo path: run isolated bridge as measured (port 15180, `--evdev off`, scratch `TMUX_TMPDIR`, pre-started `tmux -f /dev/null -L <unique>` + `--tmux-socket`), and use agent tools with fixtures (`RB_TMUX_LIST_KEYS`, `RB_PAD_FIXTURE`). No host daemons needed.
2. Full `rb_surface` path requires: restart `rosebutton-surface.service` (must bind 127.0.0.1:5178 from intact checkout), start `rosebutton-bridge.service` (writes `/run/user/1000/rosebutton-bridge.token`), and connect a Chromium with Kimi WebBridge extension (currently `extension_connected:false`). Until then `rb_surface` fails at WebBridge ping before touching the page.
3. Bridge probe path (`tmux.mjs:74-107`) spawns `tmux -L rosebutton-<pid>-<hex> new-session -d` with **normal user config** (no `-f /dev/null`), honours `TMUX_TMPDIR`/`TMPDIR` else `/tmp`, and kills+unlinks in `finally`. For recon probes obey the lane rule by pre-starting the scratch server with `-f /dev/null` and passing `--tmux-socket` (then `usedProbe:false`).
4. tmux 3.8 leaves the socket file after `kill-server`; `tmux.mjs` explicitly unlinks it. `keys/index.ts:101` also removes leftover probe sockets (`rosebutton-<pid>-<hex>`).
5. Token hygiene: never echo `ROSEBUTTON_TOKEN`; use `--token-file` + `Authorization: Bearer`; SSE uses `?token=` only on `/events`; `/ir/*` and `/ingest/*` reject query tokens. `/ir/transmit` defaults to dry-run.
