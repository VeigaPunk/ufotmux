#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec bun "$ROOT/scripts/verify-standalone.ts" "$@"
