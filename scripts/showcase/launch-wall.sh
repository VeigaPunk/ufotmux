#!/usr/bin/env bash
# Launch the 18-pane interactive omp UFO showcase wall on the ufotmux deliverable.
# Requires: hatch already opened (scripts/ufo-sighting open), bettermux config sourced,
# 18 showcase worktrees under .tower/showcase-wt/inst-01..18.
set -uo pipefail

UFO_COPY="${UFO_COPY:-/fast/scratch/ufotmux/showcase/ufo}"
STATE_DIR="${UFO_SIGHTING_STATE_DIR:-/fast/scratch/ufotmux/showcase/ufo-state}"
SHOW="${SHOW:-/fast/scratch/ufotmux/showcase}"
REPO="/home/vgpnk/Projects/ufotmux"
OUT="$REPO/out/showcase/wall"
GEOM="${GEOM:-3440x1440}"
mkdir -p "$OUT"

unset TMUX TMUX_PANE TMUX_TMPDIR UFO_SIGHTING_TMUX_SOCKET
export UFO_SIGHTING_STATE_DIR="$STATE_DIR"
export PATH="$HOME/.local/bin:$HOME/.local/share/fnm/aliases/default/bin:$PATH"

titles=(
  "UFO 01 tmux-cursor" "UFO 02 tmux-dictionary" "UFO 03 config-bootstrap" "UFO 04 theme-emit"
  "UFO 05 xxt-color" "UFO 06 xxt-png" "UFO 07 dualsense" "UFO 08 spatial-actions"
  "UFO 09 omegag-toml" "UFO 10 omegag-keys" "UFO 11 rb-bridge" "UFO 12 autoresearch"
  "UFO 13 ytchan-edit" "UFO 14 ytchan-publish" "UFO 15 ufo-wall" "UFO 16 evidence-docs"
  "UFO 17 cli-ergonomics" "UFO 18 integration-regress"
)

launch_one() {
  local i="$1"
  local nn; nn=$(printf '%02d' "$i")
  local wt="$REPO/.tower/showcase-wt/inst-$nn"
  local idx=$((i - 1))
  local title="${titles[$idx]}"
  bash "$UFO_COPY/scripts/ufo-sighting" launch \
    --run-id "showcase-$nn" --session-id "sess-showcase-$nn" --title "$title" \
    --cwd "$wt" --no-open --auto-open --geometry "$GEOM" \
    -- omp --cwd "$wt" --session-dir "$STATE_DIR/sessions/inst-$nn" \
       --no-title --no-lsp --motion reduced --max-fps 15 \
       --model @m_flash \
       --config "$UFO_COPY/config/mission-nightcall.yml" \
       --config "$SHOW/bounds.yml" \
    > "$OUT/launch-$nn.json" 2> "$OUT/launch-$nn.err"
  local rc=$?
  if [[ $rc -ne 0 ]]; then
    echo "launch $nn failed rc=$rc: $(head -c 200 "$OUT/launch-$nn.err")" >&2
  else
    echo "launched showcase-$nn ($title)"
  fi
  return 0
}

echo "== launching 18 interactive omp missions in 3 waves ==" >&2
for i in $(seq 1 6); do launch_one "$i"; sleep 1.2; done
sleep 4; free -m | awk 'NR==2{print "mem after wave1: avail="$7" MiB"}' >&2
for i in $(seq 7 12); do launch_one "$i"; sleep 1.2; done
sleep 4; free -m | awk 'NR==2{print "mem after wave2: avail="$7" MiB"}' >&2
for i in $(seq 13 18); do launch_one "$i"; sleep 1.2; done
sleep 4; free -m | awk 'NR==2{print "mem after wave3: avail="$7" MiB"}' >&2

echo "== waiting for omp TUI panes to become ready ==" >&2
sleep 8

echo "== steering /skill:godspeed -> /skill:eurekabutwwkd -> mission directive ==" >&2
for i in $(seq 1 18); do
  local_nn=$(printf '%02d' "$i")
  bash "$UFO_COPY/scripts/ufo-sighting" steer --mission "showcase-$local_nn" --text "/skill:godspeed" >> "$OUT/steers.log" 2>&1 || echo "steer1 $local_nn failed" >&2
  sleep 0.35
  bash "$UFO_COPY/scripts/ufo-sighting" steer --mission "showcase-$local_nn" --text "/skill:eurekabutwwkd" >> "$OUT/steers.log" 2>&1 || echo "steer2 $local_nn failed" >&2
  sleep 0.35
  bash "$UFO_COPY/scripts/ufo-sighting" steer --mission "showcase-$local_nn" --text "Read /fast/scratch/ufotmux/showcase/prompts/inst-$local_nn.md and execute it now." >> "$OUT/steers.log" 2>&1 || echo "steer3 $local_nn failed" >&2
  sleep 0.35
done

echo "== capturing status ==" >&2
bash "$UFO_COPY/scripts/ufo-sighting" status > "$OUT/status-after-launch.json" 2> "$OUT/status-after-launch.err" || true
free -m > "$OUT/memory-after-launch.txt"
env -u TMUX -u TMUX_TMPDIR tmux list-panes -a -F '#{session_name}:#{window_index}.#{pane_index} #{pane_id} #{pane_title} #{pane_width}x#{pane_height}' > "$OUT/panes.txt" 2>&1 || true
echo "done" >&2
