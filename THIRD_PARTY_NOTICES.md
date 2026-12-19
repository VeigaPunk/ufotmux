# Third-party notices and provenance

The public standalone bettermux bundle contains original bettermux code plus the
MIT-licensed dependencies below. It contains no source code from the private,
unlicensed `rosebutton` or `rosebutton-agent` repositories. Those siblings are
not fetched, vendored, or required by the standalone bundle. Host-only extended
integrations (spatial decoding, bridge probing, and live autoresearch) are not
standalone release capabilities.

## tmux probe fixtures and clean-room dictionary

`src/fixtures/tmux/` contains captured command output from tmux 3.4, 3.7, and
3.8 (`show-options`, `list-commands`, `list-keys`, version data, and cursor
query replies). The local dictionary and sequence resolver under `src/tmux/`
were implemented clean-room against those formats and the public tmux command
interface. No `rosebutton` parser source was copied or bundled.

## rosebuttonxxt

The pinned public rosebuttonxxt closure under `vendor/rosebuttonxxt/` supplies
colour parsing/formatting and PNG encoding/decoding. Source:
`https://github.com/VeigaPunk/rosebuttonxxt`, commit
`9b7af430d2d95b9d067286dcbb93a9ded4e2919e` (runtime files identical to tag
`v0.1.1`). See `vendor/rosebuttonxxt/PROVENANCE.md` for its file inventory.

MIT License

Copyright (c) 2026 VeigaPunk

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Culori

The rosebuttonxxt colour closure includes a tree-shaken Culori 4.0.2 module at
`src/color/vendor/culori.mjs`. Its original notice is also retained beside the
module in `culori.LICENSE`.

MIT License

Copyright (c) 2018 Dan Burzo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## omegaG key/config compatibility

`src/omegag/` adapts the public omegaG key table, configuration schema, action
grammar, and command parsing behaviour. Compatibility reference:
`https://github.com/VeigaPunk/omegaG`, commit
`5618615f3a1b0bf548d9c51d37b5b07bedd3e4c0`. This notice covers the adapted
omegaG-compatible code; bettermux does not claim to be the omegaG authority.

MIT License

Copyright (c) 2025-2026 VeigaPunk

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
