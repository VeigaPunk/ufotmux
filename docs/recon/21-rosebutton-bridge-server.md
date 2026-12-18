# 21 — rosebutton bridge server contract (from git index)

## Verdict
- **SOURCE/MEASURED — worktree is a silent no-op, not a startup error.** `bridge/server.mjs`, `ingest.mjs`, `ir.mjs`, `README.md`, `src/capture/hid/spatial.ts`, `src/core/schema.ts`, `src/capture/bridge/client.ts` and 54 files total are 0 bytes (`git status --short | grep '^AM ' | wc -l` = 54); `node bridge/server.mjs --help` exits **0 with no output** (empty ESM module). Running the systemd unit would appear to start and exit 0, not restart (`Restart=on-failure`). The full index content is intact (`git show :<path>`): `server.mjs` 679 lines / 26089 B, `ingest.mjs` 304 lines / 15653 B, `ir.mjs` 330 lines / 11257 B, `spatial.ts` 430 lines / 17134 B, `schema.ts` 535 lines / 16712 B.
- **SOURCE — bridge binds `127.0.0.1` only, default port 5180** (`server.mjs:43,621`), optional ephemeral `--port 0`; prints `rosebutton bridge: http://127.0.0.1:<port>` and `ROSEBUTTON_TOKEN=<43-char base64url>` or `ROSEBUTTON_TOKEN_FILE=<path>` (`server.mjs:664-665`). No npm runtime deps; Node 24 ESM; global `WebSocket` for CDP.
- **SOURCE/MEASURED — routes:** `GET /health`, `GET /clock`, `GET /tmux/dictionary`, `GET /events` (SSE), `POST /cdp/inject`, `POST /ingest/v1/observations`, `POST /ir/transmit`, `GET /ir/status`; everything else 404 JSON. Every route except CORS preflight requires bearer token (or `?token=` except `/ir/*` and `/ingest/v1/observations`). `/ingest` additionally rejects any `Origin` header and query token.
- **SOURCE — env vars are minimal:** no `ROSEBUTTON_*` env input (CLI flags / `createBridge` options only). Only `TMUX_TMPDIR || TMPDIR || /tmp` for the private tmux probe socket (`tmux.mjs:77`), inherited env for normal tmux calls, `LC_ALL=C` for `ir-ctl` (`ir.mjs:129`), `os.tmpdir()` for IR pattern file (`ir.mjs:307`), and `PATH` lookup for bare `tmux` (`tmux.mjs:30`).
- **SOURCE — `GET /tmux/dictionary` is the only tmux surface** and is read-only: `tmux -V`, `show -g prefix`, `show -g prefix2`, `list-keys`, `list-commands`, 2500 ms timeout, 8 MiB maxBuffer; if the selected server is unavailable it creates an isolated `-L rosebutton-<pid>-<hex>` server with one detached session, loads the user's normal tmux config, then always `kill-server` + unlinks socket. It has **no cursor/DECRQSS/DECRQM/prompt-cursor probes** — bettermux must add those itself.
- **SOURCE — evdev routing:** read-only `O_RDONLY|O_NONBLOCK` open, no `EVIOCGRAB`/ioctls; `--evdev auto` selects PlayStation controller nodes (VID/PID `05c4,09cc,0ba0,0ce6,0df2`) or nodes with `BTN_GAMEPAD`/`ABS_HAT0X`; `all` opts into keyboards/mice with warning; explicit paths allowed. Observations are channel `native-tap`, session `native` (broadcast to every SSE subscriber with rewritten `sessionId`), `t` in realtime µs (no `EVIOCSCLOCKID`), canonical control IDs (`face.bottom`, `axis.lx`, `dpad.x`, `motion.gyro.x`, `touch.x`, `key:<DOMCode>:<location>`, `mouse.*`); ABS per-axis rate-limited to 4 ms by default.
- **SOURCE/MEASURED — `.tower/worktrees/color-join/bridge/server.mjs` is an older, smaller contract** (288 lines / 11478 B, Dec 9): only `/health`, `/clock`, `/tmux/dictionary`, `/events`, `/cdp/inject`; **no `/ingest/v1/observations`, no `/ir/*`, no `--token-file`, no `--allow-ir-transmit`, no per-path Origin gating**. Its `tmux.mjs` (85 lines) lacks ENOENT short-circuit, `TMUX_TMPDIR` isolation and probe cleanup; `evdev.mjs` (382 lines) lacks recovery/backoff; `schema.ts` (13704 B) lacks `ir`/`environment`/`device-command`; `spatial.ts` and `client.ts` are absent from that worktree. Git index is the newer source of truth (Dec 16).
- **Recommendation — reuse the contract/design, do not import the broken worktree at runtime.** Vendor/pin exact index modules if reusing code, or call a manually started bridge from extracted index blobs. Avoid its tmux runner as-is for bettermux capability tests (bare `tmux` from PATH, no `-f /dev/null`, no binary selection); see Implications.

## Evidence

### Source state and comparison
```text
$ cd /home/vgpnk/Projects/rosebutton
$ stat -c '%n %s bytes' bridge/server.mjs bridge/ingest.mjs bridge/ir.mjs bridge/README.md src/capture/hid/spatial.ts src/core/schema.ts
bridge/server.mjs 0 bytes
bridge/ingest.mjs 0 bytes
bridge/ir.mjs 0 bytes
bridge/README.md 0 bytes
src/capture/hid/spatial.ts 0 bytes
src/core/schema.ts 0 bytes
$ git show :bridge/server.mjs | wc -lc      # 679 26089
$ git show :bridge/ingest.mjs | wc -lc      # 304 15653
$ git show :bridge/ir.mjs | wc -lc          # 330 11257
$ git show :src/capture/hid/spatial.ts | wc -lc  # 430 17134
$ git show :src/core/schema.ts | wc -lc     # 535 16712
$ git show :bridge/README.md | wc -lc       # 378 18951
$ git status --short | grep -c '^AM '       # 54
$ node bridge/server.mjs --help; echo exit=$?
exit=0        # no output
$ node --test bridge/test/server.test.mjs
SyntaxError: The requested module '../server.mjs' does not provide an export named 'createBridge'
```
`git log` fails (`fatal: your current branch appears to be broken`; `.git/HEAD` = `ref: refs/heads/main`, ref missing). Index-extracted import succeeds: `exports: [ 'createBridge', 'parseArgs', 'writeTokenFile' ]`.

Worktree diff summary (`wc -l`): color-join `server.mjs` 288 vs index 679 (zeroed in tree), `tmux.mjs` 85 vs 119, `evdev.mjs` 382 vs 496; `schema.ts` 13704 B vs 16712 B; color-join route lines only `server.mjs:133 /health`, `:144 /clock`, `:158 /tmux/dictionary`, `:163 /events`, `:181 /cdp/inject`.

### CLI / port / env / units
- Defaults `server.mjs:43`: `{port:5180, cdpUrl:'http://127.0.0.1:9222', evdev:'auto', tmuxSocket:null, origins:[], noPublicOrigins:false, tokenFile:null, absMinIntervalMs:4, allowIrTransmit:false}`.
- Flags (`parseArgs` `server.mjs:42-138`, USAGE `:25-40`): `--port N`, `--cdp URL`, `--evdev auto|all|off|/dev/input/eventN,...`, `--tmux-socket NAME` (tmux `-L` label), `--origin ORIGIN` (repeatable), `--no-public-origins`, `--token-file PATH`, `--abs-min-interval-ms N`, `--allow-ir-transmit`, `--help/-h`.
- Bind: `server.listen(options.port ?? 5180, '127.0.0.1', ...)` (`server.mjs:621`); `requestTimeout=0`, `headersTimeout=10000` (`:561-562`).
- Token: `randomBytes(32).toString('base64url')` (`server.mjs:281`) = 43 chars; constant-time compare (`validToken` `:152-157`); bearer regex case-insensitive (`bearerToken` `:159-163`). `--token-file` atomically writes mode 0600 via temp+rename (`writeTokenFile` `:175-189`, called `:626`), directory must exist, file left on shutdown, token not printed (`:665`).
- Env: `process.env` appears only in `tmux.mjs:29,77` and `ir.mjs:129,307` (plus tests). `TMUX_TMPDIR || TMPDIR || '/tmp'` selects probe socket dir; `Path=tmux` lookup uses inherited `PATH`; `ir-ctl` is absolute `/usr/bin/ir-ctl` (`ir.mjs:18`). `HOME`/tmux config implicitly used by tmux probe.
- Units: `bridge/rosebutton-bridge.service` `ExecStart=%h/.local/share/fnm/aliases/default/bin/node %h/Projects/rosebutton/bridge/server.mjs --evdev auto --no-public-origins --token-file %t/rosebutton-bridge.token` with `Environment=PATH=/usr/bin:/bin`, `Restart=on-failure`; surface unit Vite on `127.0.0.1:5178`; Kimi WebBridge daemon on `127.0.0.1:10086`. None are installed by repo.

### Routes (index `bridge/server.mjs`)
| Route | Auth / origin | Behavior |
|---|---|---|
| `GET /health` (`:442-452`) | token (bearer or query) | `{ok:true, service:'rosebutton-bridge', version:1, cdpUrl, evdev:{enabled, discoveryError, devices:[{devicePath,deviceName,open,error}]}, sessions}` |
| `GET /clock` (`:453-466`) | token | `{monoUs, realtimeUs, evdevClock:'realtime', monotonicSource, realtimeSource}` from `hrtime.bigint()`/`Date.now()` |
| `GET /tmux/dictionary` (`:467-471`) | token | `getTmuxDictionary({socketName: options.tmuxSocket})` response (below) |
| `GET /events?session=<id>` (`:472-493`) | token (query allowed for EventSource) | SSE `text/event-stream`, initial `: rosebutton bridge\nretry: 2000`, 15 s `: keepalive`, `event: observation`, `id: <obsId>`, no-transform; 5 s backpressure drop (`slowClientTimeoutMs=5000` `:285,303-322`); invalid session 400 |
| `POST /cdp/inject` (`:494-506`) | token | Body ≤64 KiB JSON; `sessionId` default `default`; actions key/text/mouse; returns Observation[] (`cdp` channel) and publishes only to that session; refused/unreachable DevTools 502, malformed 400 |
| `POST /ingest/v1/observations` (`:339-380,390`) | bearer only, **no Origin header**, **no query token**, `Content-Type: application/json`, POST | ≤64 KiB, 1 or `{observations:[1..32]}`, channels `ir`(rx only)/`environment`/`device-command`; 404 unknown SSE session; 409 duplicate `obsId` (FIFO cache 1024); 202 `{accepted, delivered}`; pure validate+publish, never triggers IR/CDP/tmux/hardware |
| `POST /ir/transmit` (`:507-531`) | bearer only, no query token; loopback/explicit origins only | Body fields only `segments, carrierHz, commandId, attempt` (≤64 KiB, JSON content-type); odd-length pulse pattern ≤1024 edges, <0xffffff µs/edge, ≤2 s total, carrier <0xffffff; **dry-run unless `--allow-ir-transmit`** (`:518`); response pins `evidence` `{scope:'transmit-operation', remoteEffect:'unknown', deviceStateConfirmed:false, applianceResponseObserved:false}`; completion in `rejected|error|short-write` → 502, thrown → 500 |
| `GET /ir/status` (`:532-550`) | bearer only | Probes `ir-ctl -d /dev/lirc0 -f` with `dryRun:true` by default (no device open) |

CORS/auth rules (`:140-150,398-439`): `Vary: Origin`, `Cross-Origin-Resource-Policy: cross-origin` on all non-ingest responses; allowed origins = loopback `http://127.0.0.1|localhost` (exact `url.origin === origin`, any port), hosted `https://rosebutton.ds4cc.com` and `https://rosebutton.pages.dev` (disabled on `/ir/*` paths and by `--no-public-origins`), plus explicit `--origin`. Allowed origin gets ACAO/ACAH/ACAM + `Access-Control-Max-Age: 600`; `OPTIONS` is unauthenticated 204, echoes `Access-Control-Allow-Private-Network: true` when requested. Rejected origin → 403 JSON before auth. Missing/invalid token → 401 with `WWW-Authenticate: Bearer realm="rosebutton-bridge"`; invalid Authorization does not mask a valid query token (`:435`). `/ingest` checks Origin first (403 any origin), bearer second, query token third (403).

SSE publish (`publish` `:564-573`): `native-tap` observations go to every subscriber with `sessionId` replaced by subscriber's session and `arrivalIndex` incremented; all other channels go only to matching `sessionId`.

### tmux dictionary (`bridge/tmux.mjs`, index)
- `SECTION_ARGS` (`:6-11`): `prefix: ['show','-g','prefix']`, `prefix2: ['show','-g','prefix2']`, `listKeys: ['list-keys']`, `listCommands: ['list-commands']`; `version` from `tmux -V`.
- `runTmux` (`:26-34`): `execFile('tmux', args, {timeout:2500, maxBuffer:8 MiB, windowsHide:true})`, no shell; `withSocket` prepends `-L <name>` (`:36-38`). `-V` ENOENT returns early with no probe (`:61-63`).
- Probe: if `show -g prefix` on configured socket fails, creates `rosebutton-${process.pid}-${randomBytes(6).hex}` (`:74`), `TMUX_TMPDIR = TMUX_TMPDIR || TMPDIR || '/tmp'` (`:77`), dir `join(probeTmpDir, 'tmux-'+uid)` (`:79`), `tmux -L <probe> new-session -d -s rosebutton-probe` (`:85`, session needed because tmux 3.8 exits sessionless `start-server`), collects all sections on probe socket, always `kill-server` + `unlink` socket in `finally` with `probeCleanup` errors (`:98-117`).
- Response shape: `{sections:{version,prefix,prefix2,listKeys,listCommands}, errors:[{section,message,code,signal,timedOut,stdout,stderr}], usedProbe, probeSocket}`. Existing server is never killed/reconfigured. No tmux config/cursor probes; user's normal config is loaded by the probe (verified `prefix C-Space` from host config).
- `-L` bypasses `$TMUX` in tmux source (`/fast/scratch/ufotmux/tmux/tmux-3.7/tmux.c:551-557`: `$TMUX` only consulted when `path==NULL && label==NULL`). Without `--tmux-socket`, bridge calls have no `-L` and inherit `$TMUX`/default socket.

### Ingest / IR modules (index)
- `ingest.mjs`: constants `:7-15` (`INGEST_PATH='/ingest/v1/observations'`, 64 KiB, max 32 obs, 2000 IR segments, 10 s total, JSON depth 32); allowed channels/kinds/stages/domains/units `:17-21`; reserved keys `type,isTrusted,timeStamp,sensorTimestamp,seqNumber` rejected at any depth `:27,87`; credential-like keys normalized case/punctuation-insensitively rejected `:29-34,63-66`; IR tx fields rejected on rx `:40,118-122`; environment forbids frequency/RPM units/metrics `:46-47,188,201`; device-command evidence must be fixed unconfirmed shape `:214-236`; closed body shapes `:273-288`; `createObsIdCache` FIFO 1024 `:291-304`.
- `ir.mjs`: `IR_CTL_PATH='/usr/bin/ir-ctl'`, default device `/dev/lirc0`, carrier 38000 Hz `:18-21`; `validatePulsePattern` `:48-76`; `parseIrFeatures` `:88-116`; `probeIr` dry-run unless `dryRun===false` `:164-205`; `transmitIr` probes features, requires `canSendRaw`+`canSetCarrier`, writes 0600 pattern file under `os.tmpdir()` (`:307`), removes workdir in `finally`.

### Evdev routing (`bridge/evdev.mjs`, intact in worktree/index)
- `PLAYSTATION_CONTROLLER_PRODUCTS = {05c4,09cc,0ba0,0ce6,0df2}` `:97`; `resolveDeviceSelection` `:104-120`: `auto` = PlayStation or `KEY 0x130` (`BTN_GAMEPAD`/`BTN_SOUTH`) or `ABS 0x10` (`ABS_HAT0X`); `all` = every event node; explicit list synthesizes placeholder device if absent.
- `dualSenseRole` `:144-150`: `isPlayStationController` only, name regex `Motion Sensors`→motion, `Touchpad`→touchpad, `Headset Jack`→headset, else gamepad.
- `canonicalControl` `:185-208`: gamepad `BTN_*`→`face.bottom/right/top/left`, `shoulder.*`, `trigger.*`, `select/start/meta`, `stick.left/right`, `paddle.*`; ABS→`axis.lx/ly/rx/ry`, `trigger.left/right`, `dpad.x/y`; motion ABS→`motion.accel.{x,y,z}`, `motion.gyro.{x,y,z}`, `MSC_TIMESTAMP`→`status.sensorTimestamp`; touchpad keys/ABS→`touchpad.click`, `touch.finger/contact/doubletap`, `touch.x/y/slot/mt.x/mt.y/trackingId`; headset switches→`status.headphone/microphone`; keyboard/mouse fallback→`key:<DOMCode>:<location>`, `mouse.left/right/middle/back/forward`.
- `deviceKey = uniq || 'vendorId:productId:eventPath'` `:210-212`; `NativeTapEncoder` `:215-280`: session default `native`, epoch, `SYN_REPORT` packet grouping, `SYN_DROPPED` marks desync and drops until next report, ABS rate limit per axis (`absMinIntervalUs`), `obsId = tap:<path>:<epoch>:<packet>:<sec>:<usec>:<type>:<code>:<value>`, `t={domain:'realtime',value:timeUs,unit:'us'}`, `stage:'kernel'`, `clockDomain:'realtime'` (no `EVIOCSCLOCKID`).
- `EvdevTap` `:289-496`: opens `O_RDONLY|O_NONBLOCK` `:363`, 24-byte input_event parse `:123-133`, EAGAIN 5 ms poll `:456-460`, discovery/reopen recovery backoff 1 s→10 s `:399-441`, `getStatus` `:483-485`.
- Schema discrepancy: `src/core/schema.ts:509` comment says native-tap `timeUs` is `CLOCK_MONOTONIC µs`, but bridge/evdev/README all say `CLOCK_REALTIME` (no ioctl). Treat the schema comment as stale.

### Spatial and schema blobs (index)
- `src/capture/hid/spatial.ts` (430 lines, only intact copy is git index; missing from color-join): pure TS, imports `unwrapCounter`/`WrapStatus` from `../../core/clock` and `calibrateImu`/`ImuCalibration` from `./dualsense`. Exports `tiltFromAccel` (`:117`), quaternion helpers (`:141-217`), `sensorTimeStep` (`:248-286`, 32-bit 3 MHz `sensor_timestamp`, wrap ≈23.86 min, dt >50 ms skipped/flagged), `calibratedImuSample` (`:304-312`, kernel gyro semantics), `deriveSpatialPose` (`:371-430`, relative 6-axis attitude only, accel gravity gate 0.97–1.03 g, no yaw/position/double integration). No bridge dependency or importers found (`git grep` on index for `hid/spatial`/`deriveSpatialPose` returned only the file itself).
- `src/core/schema.ts` (535 lines, index newer than color-join): `OBSERVATION_SCHEMA='rosebutton.observation/1'` `:11`; `ChannelId` includes `native-tap`,`cdp`,`ir`,`environment`,`device-command` `:17-40`; `ObservationBase` `:91-114`; `DeviceCommandEvidence` `:123-128`; `NativeTapData` `:496-513`; `ObservationPayload` `:526-535`. Bridge JS (`ingest.mjs`) duplicates a subset of schema validation rather than importing TS; typed channels are not enforced at runtime by the bridge for SSE/CDP outputs.
- `src/capture/bridge/client.ts` (index; worktree 0 B): `createBridgeCapture({baseUrl, token})` `:104`; uses `Authorization: Bearer` fetch for `/clock`, `/tmux/dictionary`, `/cdp/inject`, and `EventSource` with `?session=&token=` for `/events` (`:117-120,209-212,240-260`); restamps native-tap observations to perf ms using min-RTT `/clock` samples 5× initially then 3×/30 s (`:123-153,206-218`).

### Measured probe of index-extracted bridge (lane scratch)
Extracted index blobs into lane scratch and ran:
```sh
node idx/bridge/server.mjs --port 0 --evdev off --no-public-origins \
  --token-file token --tmux-socket rb21-scout-probe
# log: rosebutton bridge: http://127.0.0.1:39283
#      ROSEBUTTON_TOKEN_FILE=.../token   (printed as ROSEBUTTON_TOKEN_FILE, token 43 bytes, not printed)
curl /health (no auth)                         -> 401
curl -H "Authorization: Bearer $TOK" /health   -> 200 {"ok":true,"service":"rosebutton-bridge","version":1,
  "cdpUrl":"http://127.0.0.1:9222","evdev":{"enabled":false,"discoveryError":null,"devices":[]},"sessions":0}
/clock  -> {"monoUs":4127120973,"realtimeUs":1797626774233000,"evdevClock":"realtime",...}
/tmux/dictionary -> {"version":"tmux 3.8\n","prefix":"prefix C-Space\n","keysBytes":44662,
  "cmdsBytes":7165,"errors":[],"usedProbe":true,"probeSocket":"rosebutton-217713-a6793aca099c"}
/events?session=s1&token=... -> 200 text/event-stream, Vary/ CORP headers, ": rosebutton bridge\nretry: 2000"
/ingest (channel native-tap) -> 400 {"error":"channel must be one of ir, environment, device-command"}
/ir/status -> 200 {"ok":false,"dryRun":true,"device":"/dev/lirc0","features":null,"error":"dry-run: feature probe not executed"}
SIGTERM -> exit 0; find $TMUX_TMPDIR -> no leftover socket files
```
Node was fnm v24.23.0; host tmux `/usr/bin/tmux` 3.8. No user default tmux server touched (unique `-L`). Probe cleanup verified.

## Implications for bettermux
- **Do not depend on rosebutton's working tree or run `node bridge/server.mjs` from it.** It silently exits 0 and would break any CLI that assumes a listener. If a bridge is needed, start it from index-extracted blobs (with `git show`) or vendor pinned copies; never "fix" rosebutton in this recon.
- **Port/session hygiene:** default `127.0.0.1:5180` may collide; support `--port 0`/dynamic port or an explicit bettermux port and read the printed URL. Always pass a unique `--tmux-socket` (or run bettermux's own probes with explicit `-L` and `-f /dev/null`) and set `TMUX_TMPDIR`/`TMPDIR` to lane-scoped dirs; without `-L`, tmux inherits `$TMUX` and can hit the caller's live server.
- **Reuse `GET /tmux/dictionary` contract shape** (`sections{version,prefix,prefix2,listKeys,listCommands}`, `errors[]`, `usedProbe`, `probeSocket`) for bettermux's raw dictionary parser input and error reporting. But the bridge's tmux runner is not enough for bettermux: it calls bare `tmux` from PATH (no tmux 3.4/3.7 binary selection), inherits user config (`-f /dev/null` not passed), has no cursor queries, and has fixed 2500 ms timeout. Bettermux should implement its own runner (binary path, `-f /dev/null`, `-L` unique, `TMUX_TMPDIR`, explicit version/capability probes including DECRQSS SP q / DECRQM ?12 / `prompt-cursor-*`) and may reuse `getTmuxDictionary` logic only for user-config dictionary retrieval.
- **Auth/SSE contract to copy if bettermux exposes a local API:** random 43-char base64url token, `timingSafeEqual`, `--token-file` atomic 0600 write, `Authorization: Bearer` everywhere plus `?token=` only for EventSource SSE, reject query tokens + Origin on ingest, loopback-only bind, `CORP: cross-origin` + strict origin allowlist, 15 s SSE keepalive + 5 s slow-subscriber drop, `Cache-Control: no-store`. Keep token out of logs/notes; bettermux should read token file rather than scraping stdout.
- **Evdev routing reusable for DualSense action mapping, not for IMU pose.** `canonicalControl`/`NativeTapEncoder` give stable control IDs and SYN packet/desync handling for sticks/buttons/touchpad/keyboard/mouse fallback. But evdev drops report boundaries/seq and rate-limits ABS at 4 ms (motion/touch samples can be dropped; set `--abs-min-interval-ms 0` if used for sampling), and `spatial.ts` needs raw DualSense HID `calibrateImu` + u32 `sensor_timestamp` (3 MHz) — bettermux should consume HID decoder fixtures/`calibrateImu` from `src/capture/hid/dualsense.ts` (intact 34105 B) and `unwrapCounter` from `src/core/clock.ts` (intact 3413 B), copying `spatial.ts` semantics from the git index (configurable via Bun TS or transpiled).
- **Contract duplication pitfall:** bridge's runtime validator lives in `bridge/ingest.mjs` (JS), while the typed contract lives in `src/core/schema.ts` (TS, currently 0 B in worktree). If bettermux vendors either, vendor both from git index and keep one source of truth; do not import TS from JS without Bun/tsc, and do not assume the schema's stale `CLOCK_MONOTONIC` comment for native-tap timestamps.
- **Avoid reusing** `/ir/*`, `/cdp/inject`, `/events`, and browser `client.ts` for bettermux's core: they are rosebutton-specific (IR LIRC, Chromium CDP injection, browser EventSource) and add attack surface; borrow ideas (dry-run default, pinned unconfirmed evidence, closed body validation, atomic token file) only.

## Open questions
- Which bettermux module actually consumes rosebutton's bridge: a full vendored bridge or only the tmux dictionary logic + DualSense evdev mapping? (Architecture lane decides.)
- Bettermux runtime (Bun import of TS vs Node ESM) determines whether `spatial.ts`/`schema.ts` can be imported directly or must be vendored as `.ts` read by Bun/transpiled.
- Should bettermux's tmux dictionary probe load the user's `~/.tmux.conf` (rosebutton behavior, needed for real keybindings) while capability probes use `-f /dev/null`? Needs architecture decision; likely yes split.
- Host has no DualSense attached; evdev auto-selection and 4 ms ABS behavior could only be verified against fixtures (`rosebutton-agent/src/pad/fixtures/` per brief), not measured live here.
