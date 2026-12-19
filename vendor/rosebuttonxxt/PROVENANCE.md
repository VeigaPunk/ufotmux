# Vendored rosebuttonxxt provenance

- Source repository: <https://github.com/VeigaPunk/rosebuttonxxt> (public, MIT)
- Pinned commit: `9b7af430d2d95b9d067286dcbb93a9ded4e2919e` (`9b7af43`, `docs(store): record 0.1.1 store states and blockers`)
- Release tag: `v0.1.1` = `c7cc377f14b8658c5fb0fab83e9d7675797c2030` (the pinned commit is one docs-only commit after the tag; `git diff v0.1.1 9b7af43 -- src/color tools/png.mjs LICENSE` is empty)
- License: MIT (`LICENSE`, Copyright (c) 2026 VeigaPunk); vendored Culori is MIT (`src/color/vendor/culori.LICENSE`, Copyright (c) 2018 Dan Burzo)
- Copied verbatim (byte-identical) from the public sibling checkout; no private `rosebutton` or `rosebutton-agent` code is included.

## Runtime closure (14 files, 146,414 bytes)

`src/color/schema.js` is JSDoc-only (`@typedef` comments referenced only from `convert.js`/`parse.js`
comments) and is never imported at runtime, so it is excluded from this minimal closure.

| File | Bytes | SHA-256 |
|---|---:|---|
| `LICENSE` | 1066 | `ad2f2fc73a22eb10554e7ccb02be4697bb934166ea6e45519740895d37e8b9cd` |
| `src/color/convert.js` | 9069 | `7716c687b8556c87005ead9fa2f7f237c6d510f002ec8948a7f0a6a3afd144cb` |
| `src/color/css.js` | 2556 | `e84101f32312105e9696c5ebbab1507f4eb065e51df35228d71f4c4fb330f2d9` |
| `src/color/derived.js` | 3717 | `36895349c82dc2a227e0d1d25f03826518ced4f5e341cad3dfe7ab93a3fbd0e3` |
| `src/color/format.js` | 1506 | `a4c1d69f56fc190d7aa456373792ee1f5060361d07719d68663eb4054ca9c035` |
| `src/color/index.js` | 3376 | `f7a52717b2e814be196c5afe669be2fad4f9d8dff051eeca0af68f9c8d393e79` |
| `src/color/numeric.js` | 5022 | `be71871a653a7852fa4f3e92d28e2430bd7ed04dadd0377c08c4713a159756f9` |
| `src/color/parse.js` | 3535 | `5df9730b65eeeb77a99bd3b098251886472cf209b9ae2cb2bd534676bfd4c8fe` |
| `src/color/platform.js` | 3237 | `5df75f02b855a3c7d80b83c2696f83c62a89be41af29c671ac04ea0edea47fea` |
| `src/color/srgb.js` | 5759 | `06560a674aed7841d9eb3ff707a2c9bd84f37dd65aff3fdf6c3b04cd2dd10b23` |
| `src/color/terminal.js` | 4188 | `2e14e43bd9760466fa35edf46fd0603244825b632a595143aac54b9041ab37f3` |
| `src/color/vendor/culori.LICENSE` | 1066 | `5e9ac3317f048184d001bd3814aed28d4874bdcac9da1d001465e52e1a0e8077` |
| `src/color/vendor/culori.mjs` | 73012 | `f30cc0567246db760d5f84e654d449ce33aa6b1f00eecd7841b6e33ad06b97e0` |
| `tools/png.mjs` | 29305 | `9029c8c43e919f24f6e16754cc5adec21d761dd7e8dc50385743df8e6db42894` |

The colour core is pinned at 43 registered notations (37 parseable, 6 format-only);
`src/theme/color.ts` and `src/image/png.ts` import it statically, so theme, colour, PNG
and image-verification code run from a clean clone with no sibling checkouts or env overrides.
