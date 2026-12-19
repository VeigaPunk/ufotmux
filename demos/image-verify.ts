/** Demo: PNG + sidecar provenance verification (sibling: rosebuttonxxt, public MIT). */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyGeneratedImage } from "../src/image/verify.ts";

const sourcePng = new URL("fixtures/red8.png", import.meta.url);
const pngPath = fileURLToPath(existsSync(sourcePng) ? sourcePng : new URL("demos/fixtures/red8.png", import.meta.url));
const result = await verifyGeneratedImage({
  pngPath,
  expected: { color: [255, 0, 0], tolerance: 32 },
  width: 8,
  height: 8,
});

process.stdout.write(
  `${JSON.stringify(
    {
      demo: "image-verify",
      ok: result.ok,
      sha256: result.metrics.sha256,
      width: result.metrics.width,
      height: result.metrics.height,
      center: result.metrics.center,
      coverage: result.metrics.inToleranceFraction,
      checks: result.checks.length,
      failed: result.checks.filter((check) => !check.ok).map((check) => check.name),
    },
    null,
    2,
  )}\n`,
);
