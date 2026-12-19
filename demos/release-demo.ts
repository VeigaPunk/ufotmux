#!/usr/bin/env bun
/** Select one demo; literal lazy imports keep the shared release bundle complete. */
const id = process.argv[2];
switch (id) {
  case "tmux-probe-fixtures":
    await import("./probe-fixtures.ts");
    break;
  case "tmux-probe-live":
    await import("./probe-live.ts");
    break;
  case "omegag-emit":
    await import("./omegag-emit.ts");
    break;
  case "theme-emit-gating":
    await import("./theme-emit.ts");
    break;
  case "bootstrap-gating":
    await import("./bootstrap-gating.ts");
    break;
  case "image-verify-sidecar":
    await import("./image-verify.ts");
    break;
  default:
    console.error("usage: bettermux-demo <tmux-probe-fixtures|tmux-probe-live|omegag-emit|theme-emit-gating|bootstrap-gating|image-verify-sidecar>");
    process.exit(2);
}
