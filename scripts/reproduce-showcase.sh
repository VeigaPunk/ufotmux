#!/usr/bin/env bash
# Regenerate the deterministic ufotmux showcase artifacts in this checkout and
# run the offline evidence verifier.
#
# Usage: bash scripts/reproduce-showcase.sh
#
# Writes only under <repo>/out/ (gitignored). Never touches the main checkout
# or sibling checkouts; does not call any paid generation API; does not run
# tmux probes against any shared server (each probe/apply uses an isolated
# tmux binary + unique socket name).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

CLI_DIR="out/showcase/cli"
PROBE_TMP="out/showcase/probe-tmp"
# Network/paid calls are never made here.
unset HTTP_PROXY HTTPS_PROXY http_proxy https_proxy || true

TMP_FILES=()
cleanup() {
  for f in "${TMP_FILES[@]:-}"; do
    if [ -n "$f" ]; then rm -f "$f"; fi
  done
}
trap cleanup EXIT

die() {
  echo "ERROR: $*" >&2
  exit 1
}

note() {
  echo "==> $*"
}

command -v bun >/dev/null 2>&1 || die "bun not found on PATH"

TMUX_34="/fast/scratch/ufotmux/tmux/inst-3.4/bin/tmux"
TMUX_37="/fast/scratch/ufotmux/tmux/inst-3.7/bin/tmux"
TMUX_38="/usr/bin/tmux"
for bin in "$TMUX_34" "$TMUX_37" "$TMUX_38"; do
  [ -x "$bin" ] || die "required tmux binary missing or not executable: $bin"
done

RB_PNG="/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png"
RB_SIDECAR="/home/vgpnk/Projects/rosebuttonapk/out/round2-image-verify/red-square.png.generation.json"
AR_RUN="/fast/scratch/ufotmux/autoresearch-runs/colour-20261218-2"
AR_SUMMARY="$AR_RUN/autoresearch-out/summary.json"

note "Preparing output directories under $REPO_ROOT/out/showcase"
mkdir -p "$CLI_DIR" "$PROBE_TMP/3.4" "$PROBE_TMP/3.7" "$PROBE_TMP/3.8"
mkdir -p out/showcase/apply-3.4 out/showcase/apply-3.7 out/showcase/apply-3.8

# tmux limits: TMUX_TMPDIR child path must be <= 90 bytes and the socket path
# <= 107 bytes. Linked worktrees can make out/showcase/probe-tmp/<ver> too long,
# so fall back to shorter (still gitignored) dirs under out/ when needed.
# Neither path is recorded in the JSON artifacts.
probe_dir_for() {
  local ver="$1"
  local rel="out/showcase/probe-tmp/$ver"
  local abs="$REPO_ROOT/$rel"
  # "/tmux-" + 7-digit pid + "-xx" = 15 bytes, plus joining slash.
  if [ "$(( ${#abs} + 16 ))" -le 90 ]; then
    printf '%s' "$rel"
  else
    mkdir -p "$REPO_ROOT/out/p/$ver"
    printf '%s' "out/p/$ver"
  fi
}

apply_dir_for() {
  local ver="$1"
  local abs="$REPO_ROOT/out/showcase/apply-$ver"
  # "/tmux-<uid>/" (11) + "bm-repro-<tag>-<7-digit pid>" (19) = 30 bytes.
  local short="$REPO_ROOT/out/a/$ver"
  if [ "$(( ${#abs} + 30 ))" -le 107 ]; then
    printf '%s' "$abs"
  else
    mkdir -p "$short"
    printf '%s' "$short"
  fi
}

run_json() {
  # run_json <dst> <cmd...>: write stdout to a temp sibling and move on success.
  local dst="$1"
  shift
  local tmp="$dst.tmp.$$"
  TMP_FILES+=("$tmp")
  "$@" >"$tmp" || die "command failed: $*"
  mv "$tmp" "$dst"
}

for ver in 3.4 3.7 3.8; do
  case "$ver" in
    3.4) bin="$TMUX_34" ;;
    3.7) bin="$TMUX_37" ;;
    3.8) bin="$TMUX_38" ;;
  esac
  pdir="$(probe_dir_for "$ver")"
  note "probe tmux $ver ($bin, temp-dir $pdir)"
  run_json "$CLI_DIR/probe-$ver.json" \
    bun bin/bettermux.ts probe --tmux-bin "$bin" --temp-dir "$pdir" --json
done

for ver in 3.4 3.7 3.8; do
  case "$ver" in
    3.4) bin="$TMUX_34"; tag="34" ;;
    3.7) bin="$TMUX_37"; tag="37" ;;
    3.8) bin="$TMUX_38"; tag="38" ;;
  esac
  socket="bm-repro-$tag-$$"
  pdir="$(probe_dir_for "$ver")"
  adir="$(apply_dir_for "$ver")"
  note "bootstrap tmux $ver -> $CLI_DIR/bettermux-$ver.conf (socket $socket, tmpdir $adir)"
  run_json "$CLI_DIR/bootstrap-$ver.json" \
    bun bin/bettermux.ts bootstrap \
    --tmux-bin "$bin" \
    --temp-dir "$pdir" \
    --color '#1e90ff' \
    --out "$CLI_DIR/bettermux-$ver.conf" \
    --apply \
    --tmpdir "$adir" \
    --socket "$socket" \
    --json
done

note "theme 3.7"
run_json "$CLI_DIR/theme-3.7.json" \
  bun bin/bettermux.ts theme --color '#1e90ff' --emit --fixture 3.7 --json

note "spatial touch-two"
run_json "$CLI_DIR/spatial-touch-two.json" \
  bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/touch-two.hex --session main --window main:0 --json

note "spatial nose-up 60deg"
run_json "$CLI_DIR/spatial-nose-up.json" \
  bun bin/bettermux.ts spatial --fixture src/spatial/fixtures/nose-up-60.hex --session main --window main:0 --json

note "omegag config"
run_json "$CLI_DIR/omegag.json" \
  bun bin/bettermux.ts omegag --color '#1e90ff' --prefix C-Space --session main --window main:0 \
    --out "$CLI_DIR/ds4cc-config.toml" --json

if [ -f "$RB_PNG" ] && [ -f "$RB_SIDECAR" ]; then
  note "verify-image red-square"
  run_json "$CLI_DIR/verify-image-red.json" \
    bun bin/bettermux.ts verify-image --png "$RB_PNG" --sidecar "$RB_SIDECAR" --color ff0000 --json
else
  echo "SKIP verify-image-red: $RB_PNG or sidecar missing; keeping existing artifact (verifier will flag if absent)."
fi

if [ -f "$AR_SUMMARY" ] && [ -d "$AR_RUN" ]; then
  note "verify-autoresearch"
  run_json "$CLI_DIR/verify-autoresearch.json" \
    bun bin/bettermux.ts verify-autoresearch --summary "$AR_SUMMARY" --commits-from "$AR_RUN" --json
else
  echo "SKIP verify-autoresearch: $AR_SUMMARY or $AR_RUN missing; keeping existing artifact (verifier will flag if absent)."
fi

echo "NOTE bridge-{health,clock,dictionary,summary}.json are historical captures of rosebutton-bridge (service inactive); not regenerated."

note "verify-all (42 checks)"
verify_tmp="$CLI_DIR/.verify-all.$$.tmp"
TMP_FILES+=("$verify_tmp")
# Keep verify-all's tmux temp paths under tmux's 90-byte TMUX_TMPDIR limit
# even from deeply nested linked worktrees.
VERIFY_TMP_SHORT="$REPO_ROOT/out/v"
mkdir -p "$VERIFY_TMP_SHORT"
BETTERMUX_VERIFY_TMPDIR="$VERIFY_TMP_SHORT" bun scripts/verify-all.ts --json >"$verify_tmp" || {
  echo "ERROR: bun scripts/verify-all.ts --json failed" >&2
  cat "$verify_tmp" >&2 || true
  exit 1
}
mv "$verify_tmp" out/verify-all.json
cp out/verify-all.json "$CLI_DIR/verify-all.json"

note "bun test (full suite)"
bun_test_out="$CLI_DIR/bun-test.out"
set +e
bun test >"$bun_test_out" 2>&1
bun_test_status=$?
set -e
if [ "$bun_test_status" -ne 0 ]; then
  echo "ERROR: bun test failed (exit $bun_test_status); output follows:" >&2
  cat "$bun_test_out" >&2
  exit "$bun_test_status"
fi

parse_metric() {
  local pattern="$1"
  local label="$2"
  local value
  value="$(grep -oE "$pattern" "$bun_test_out" | tail -n 1 | awk '{print $1}' || true)"
  if [ -z "$value" ]; then
    die "failed to parse $label from $bun_test_out"
  fi
  printf '%s' "$value"
}

pass="$(parse_metric '[0-9]+ pass' pass)"
skip="$(parse_metric '[0-9]+ skip' skip)"
fail="$(parse_metric '[0-9]+ fail' fail)"
expect_calls="$(parse_metric '[0-9]+ expect\(\) calls' 'expect() calls')"
files="$(grep -oE 'across [0-9]+ files' "$bun_test_out" | tail -n 1 | awk '{print $2}' || true)"
if [ -z "$files" ]; then
  die "failed to parse files count from $bun_test_out"
fi

cat >"$CLI_DIR/bun-test-summary.json" <<EOF
{
  "command": "bun test",
  "pass": $pass,
  "skip": $skip,
  "fail": $fail,
  "expect_calls": $expect_calls,
  "files": $files
}
EOF
echo "bun test summary: pass=$pass skip=$skip fail=$fail expect_calls=$expect_calls files=$files"

note "verify-evidence"
ve_tmp="$CLI_DIR/.verify-evidence.$$.tmp"
TMP_FILES+=("$ve_tmp")
set +e
bun scripts/verify-evidence.ts --json >"$ve_tmp"
ve_status=$?
set -e
if [ ! -s "$ve_tmp" ]; then
  die "verify-evidence produced no output (exit $ve_status)"
fi
mv "$ve_tmp" out/verify-evidence.json
bun -e '
const r = await Bun.file("out/verify-evidence.json").json();
console.log(`verify-evidence: ok=${r.ok} checks=${r.total - r.failed}/${r.total} warnings=${r.warnings.length}`);
for (const w of r.warnings) console.log(`  WARN ${w}`);
'
if [ "$ve_status" -ne 0 ]; then
  echo "ERROR: verify-evidence reported failures (exit $ve_status)" >&2
  bun -e '
const r = await Bun.file("out/verify-evidence.json").json();
for (const c of r.checks) if (!c.ok) console.log(`FAIL [${c.group}] ${c.name}: ${c.detail}`);
' >&2
  exit "$ve_status"
fi

note "reproduce-showcase complete"
