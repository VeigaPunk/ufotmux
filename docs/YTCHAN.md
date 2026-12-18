# ytchan（trndsttr-media）发布准备验证（MEASURED）

本文记录 `scripts/verify-ytchan-publish.ts` 对展示包
`/home/vgpnk/Projects/ufotmux/out/showcase/ytchan`（100 文件）的可复现验证结果。
所有数据均为本机实测（`MEASURED`），未执行任何 live 上传、未联系任何 daemon 或网络、未调用付费生成。

## 1. 调用路径与环境

ytchan 没有 `.venv`，也未安装到 PATH；本脚本统一通过以下形式调用 `media` CLI：

```bash
env PYTHONDONTWRITEBYTECODE=1 \
  PYTHONPATH=/home/vgpnk/Projects/ytchan/src \
  python3 -m trndsttr_media <args>
```

- `YTCHAN_DIR` 可覆盖 ytchan 源码目录，默认 `/home/vgpnk/Projects/ytchan`；子进程 `PYTHONPATH` 指向 `<YTCHAN_DIR>/src`。
- 主机环境（`MEASURED`）：Bun 1.4.4、Python 3.14.8、Chromium 155.0.8059.84 Arch Linux、ffmpeg/ffprobe n9.0.2。
- 每个子进程都有显式超时：`compose` 120 s，其余 60 s；捕获 stdout/stderr 并记录 `argv`。
- 所有子进程环境删除匹配 `*_ACCESS_TOKEN` 的变量（仅记录变量名，不记录值）。独立 scratch 注入
  `YOUTUBE_ACCESS_TOKEN`/`VIMEO_ACCESS_TOKEN` 的测试中，`stripped_token_env_names` 记录到这两个变量名，
  结果仍为 `token_env_present=false`，且输出无 token 值泄漏；默认发布的 `summary.json` 因宿主环境未设置
  token，该字段为空数组 `[]`。

## 2. 脚本用法与退出码

```bash
cd /home/vgpnk/Projects/ufotmux/.tower/showcase-wt/inst-14
bun scripts/verify-ytchan-publish.ts --help
bun scripts/verify-ytchan-publish.ts [--package <dir>] [--out <dir>] [--json]
```

- `--package <dir>`：默认通过 `git rev-parse --git-common-dir` 推导主 checkout，指向
  `<main-checkout>/out/showcase/ytchan`。
- `--out <dir>`：默认 `<repo-root>/out/showcase/ytchan-publish`（gitignored），每次运行前仅清理该目录。
- `--json`：stdout 打印完整 `summary.json`；默认打印逐项 PASS/FAIL 摘要。
- 退出码：`0` 全部检查通过；`1` 任一检查失败；`2` 用法错误、包/输入缺失或 `--out` 不安全。
- `--out` 安全校验：拒绝 `/`、主 checkout 顶层、仓库顶层、等于/位于 package 内、以及包含 package
  （避免清理时误删 package）。未知/重复参数 exit 2（实测 `--bogus`、`--json --json` 均为 2）。
- 输出结构：`<out>/{compose,metadata,verify,upload}/` 与 `<out>/summary.json`；
  `summary.json` schema 为 `ufotmux-verify-ytchan-publish-v1`，包含
  `ok/package/generated_at/environment/checks/results/limits`。

## 3. 检查项（29 项，实测 29/29 通过）

| 类别 | 数量 | 结果 |
| --- | ---: | --- |
| `inputs`（29 个输入文件存在并记录 sha256/bytes） | 1 | PASS |
| `package_cover:<p>`（现有封面/侧车/thumb 校验） | 5 | PASS |
| `fresh_compose:<p>`（新鲜 headless Chromium compose） | 4 | PASS |
| `fresh_metadata:<p>`（新鲜 metadata 复现） | 5 | PASS |
| `fresh_verify:<p>`（新鲜 verify 复现） | 5 | PASS |
| `upload_dryrun:<name>`（7 条上传 dry-run） | 7 | PASS |
| `upload_no_live_guard`（argv/字段/guard 自检） | 1 | PASS |
| `package_upload_report`（交叉核对包内报告） | 1 | PASS |

实测命令：`bun scripts/verify-ytchan-publish.ts --json` exit 0，`ok=true`，29/29 检查为 true；
人类摘要 exit 0；`--help` exit 0；`--bogus`、`--package /nonexistent`、`--out /`、
`--out /home/vgpnk/Projects/ufotmux`、`--out .../out/showcase/ytchan` 均 exit 2。

## 4. Package 输入与现有封面（MEASURED）

公共背景 `assets/background.png`：1920×1080，64,929 B，sha256
`5c698c8b5d58368676ce8ce569edd5f2c912ff23091c320eaa761acd53008de2`；
侧车 `provider=local-pil`、`model=showcase-gradient`、`synthetic=true`，输出 sha/bytes 与文件一致。

| 平台 | 封面/thumb | 尺寸 | bytes | sha256 |
| --- | --- | --- | ---: | --- |
| youtube | `youtube-cover.jpg` + 侧车 | 3840×2160 | 195,553 | `8783e9e1b77e2d1e5baeda115aefee7646651aca11ff33ca23d3f25852789bd0` |
| vimeo | `vimeo-cover.jpg` + 侧车 | 1920×1080 | 75,623 | `b8d783641eec830d10d3099ba290d9272d48a725f4ae068420e6e744a319f839` |
| tiktok | `tiktok-cover.jpg` + 侧车 | 1080×1920 | 62,629 | `6547c2d98644a9bfc173881f33c5ba67c789cbf291e05a7a03f20ad7e3b50434` |
| x | `x-cover.jpg` + 侧车 | 1080×1920 | 62,629 | `6547c2d98644a9bfc173881f33c5ba67c789cbf291e05a7a03f20ad7e3b50434` |
| pornhub | `pornhub-thumb-640x360.jpg`（无侧车） | 640×360 | 60,176 | `71a3e4931f92aa65deb78b7d3d2b319c8ca4e405a4ac8ffd08627aad4f97a1ae` |

- 4 个平台侧车均满足 `role=cover`、`platform=<p>`、`synthetic=true`，background 引用
  `synthetic=true` 且 sha256 等于背景文件；`output.width/height` 等于
  `platforms/<p>.json` 的 `generation.targets.cover`，`output.sha256/bytes` 等于落盘文件。
- pornhub thumb 经 `ffprobe` 实测 640×360，且不存在 `.generation.json` 侧车。

视频文件实际大小与 sha256（5 平台）：

| 平台 | bytes | sha256 |
| --- | ---: | --- |
| youtube / vimeo / pornhub | 5,123,585 | `501a0172620294820d6b48b6a53e31671926d5c51a49dd9e22013b9df01d2ae9` |
| tiktok / x | 3,759,524 | `da79369bf4112de114aba48ca52be59c469d4b53b40b6c23bdb559e2db0c5ea5` |

## 5. 新鲜 compose cover 复现（MEASURED）

对 youtube/vimeo/tiktok/x 以 package 背景、`--template title-band`、标题 `UFOTMUX SHOWCASE`、
副标题（youtube/vimeo：`capability-gated tmux × rosebutton × omegag`；tiktok/x：
`bettermux × rosebutton × omegag`）重新 compose 到 `<out>/compose/<p>-cover.jpg`：

- 4/4 exit 0；stdout JSON 与 `<out>/compose/<p>-cover.jpg.generation.json` deep-equal。
- manifest 均满足 `provider=local-compose`、`model=title-band`、`role=cover`、`platform=<p>`、
  `synthetic=true`；background 引用 sha/synthetic 正确；template 引用为 `title-band.html`；
  `output.width/height` 匹配平台 target；`output.sha256/bytes` 等于落盘文件；
  `output.postprocess[0]` 含 `chromium screenshot`（如 `chromium screenshot 3840x2160 dpr1 template=title-band (Chromium 155.0.8059.84 Arch Linux)`）。
- 4/4 新鲜封面与 package 现有封面 **逐字节一致**（脚本用原始字节 `Buffer.equals` 与 sha256 双重断言，
  `byte-identical-to-package=true`）。
- 侧车字段：`schema_version=1`、`kind=image`、`request.title/subtitle/references`、
  `output.{name,sha256,bytes,width,height,postprocess}`、`synthetic=true`、`evidence=empirically_tested`；
  仅 `started_at/finished_at` 时间戳与 package 侧车不同。

## 6. 新鲜 metadata 复现（MEASURED）

对 5 平台使用 package 视频、`assets/chapters.json`、`assets/tags.json`、package metadata 中的
title/description，4 个平台加 `--generated <package cover sidecar>`（pornhub 不加）：

- 5/5 exit 0；stdout JSON 与 `<out>/metadata/<p>.metadata.json` deep-equal，并与 package 现有 metadata JSON deep-equal。
- 所有平台均为 10 个 chapters（`00:00` 起，`seconds` 从 0 严格递增到 54）、8 个 tags，`checks` 全部 ok
  （youtube/vimeo/tiktok/x 为 4/4，pornhub 为 3/3）。
- `synthetic_media` 声明：
  - youtube：`declared=true`，`surface=api`，`field=status.containsSyntheticMedia`，`value=true`
  - vimeo：`declared=true`，`surface=web`，`field=Includes AI-generated content that appears real`，`value=true`
  - tiktok：`declared=true`，`surface=api`，`field=post_info.is_aigc`，`value=true`
  - x：`declared=true`，`surface=api`，`field=made_with_ai`，`value=true`
  - 上述 4 平台的 `assets[0].sha256` 均等于对应 package 封面 sha256；pornhub 为 `synthetic_media=null`。
- package 标题：4 平台为 `UFOTMUX SHOWCASE — bettermux × rosebutton × omegag`；pornhub 为 `UFOTMUX SHOWCASE 2026-12-18`。

## 7. 新鲜 verify 复现（MEASURED）

对 5 平台 package 视频执行 `media verify --json`：

- 5/5 exit 0，`ok=true`，无 `ok=false` 检查；检查名均为
  `video_stream, container, video_codec, pix_fmt, audio_codec, max_bytes, max_duration`（7 项）。
- 输出保存到 `<out>/verify/<p>.json`，并与 package `reports/<p>/verify.json` deep-equal。

## 8. 新鲜上传 dry-run（7 条，0 live，MEASURED）

所有记录保存到 `<out>/upload/<name>.json`，字段为
`{kind:"media-upload-dryrun", schema_version:1, platform, surface, executed:false, exit_code, argv, result}`。
dry-run 子进程环境删除所有 `*_ACCESS_TOKEN`；webbridge 一律带
`--daemon-url http://127.0.0.1:9` 且不传 `--ack-disclosure`；api 不传 `--execute/--yes`。

| 名称 | exit | code | 关键观测 |
| --- | ---: | --- | --- |
| `webbridge-youtube` | 0 | `dry_run` | entry `https://studio.youtube.com/`；file 5,123,585 B；`kind=video`；`handoff_required` 非空；`synthetic_media`: api/`status.containsSyntheticMedia`=true、`acknowledged=false`、`evidence=operator_required`、`operator_step` 非空、`planned_api_payload={status:{containsSyntheticMedia:true}}` |
| `webbridge-vimeo` | 0 | `dry_run` | entry `https://vimeo.com/upload`；file 5,123,585 B；synthetic: web/`Includes AI-generated content that appears real`=true、`acknowledged=false`；无 `planned_api_payload` |
| `webbridge-tiktok` | 0 | `dry_run` | entry `https://www.tiktok.com/tiktokstudio/upload`；file 3,759,524 B；synthetic: api/`post_info.is_aigc`=true、`acknowledged=false`、`planned_api_payload={post_info:{is_aigc:true}}` |
| `webbridge-x` | 0 | `dry_run` | entry `https://x.com/compose/post`；file 3,759,524 B；synthetic: api/`made_with_ai`=true、`acknowledged=false`、`planned_api_payload={made_with_ai:true}` |
| `api-vimeo` | 0 | `dry_run` | `token_env=VIMEO_ACCESS_TOKEN`、`token_env_present=false`；requests 方法 `GET, POST, PATCH, HEAD`，URL 为 `https://api.vimeo.com/oauth/verify`、`https://api.vimeo.com/me/videos`、`{upload.upload_link}`、`{upload.upload_link}`；POST body `upload={approach:"tus",size:5123585}`、`privacy.view=nobody`；synthetic: web、`acknowledged=false` |
| `api-youtube` | 3 | `unavailable` | `success=false`、`evidence=unavailable`、`token_env=YOUTUBE_ACCESS_TOKEN`、`token_env_present=false`；message 含 `is not set; nothing was sent`；`synthetic_media.declared=true`、`acknowledged=false` |
| `webbridge-pornhub-no-entry-url` | 3 | `operator_required` | `success=false`；message 含 `no verified upload URL for pornhub` 与 `--entry-url`；`docs=docs/FALLBACKS.md`；结果无 `entry_url` 字段 |

- 7 条记录全部 `executed:false`；`argv` 中均不含 `--execute`/`--yes`（脚本在执行前显式 guard 拒绝这两个参数，
  并在 `upload_no_live_guard` 中自检 guard 会抛出）；结果中无 live 字段（`uploaded/published/video_id/...`）。
- 实测细节：CLI 的 dry-run `result.message` 文本本身包含提示语
  `rerun with --execute --yes ...`（以及 summary 的 limits/guard 说明提到这两个参数名），
  但没有任何 `argv` 传入它们，也没有任何 live 调用。
- `upload_no_live_guard` 同时校验每条 webbridge `argv` 带不可达 `--daemon-url http://127.0.0.1:9`，
  且 CLI 在连接前返回 `dry_run`（exit 0）；脚本未做抓包，安全边界依据该不可达地址与 dry-run 路径。

## 9. Package 现有 `reports/uploads-dry-run.json` 交叉核对（MEASURED）

- `executed_live=0`；共 15 条 entries，全部 `executed=false`、`kind=media-upload-dryrun`、`schema_version=1`。
- surface/code 映射：`webbridge:dry_run=5`、`agent-browser:dry_run=5`、`api:dry_run=1`（仅 vimeo）、
  `api:unavailable=4`（youtube/tiktok/x/pornhub）。
- package 中 pornhub 的 webbridge 报告使用了显式
  `--entry-url https://www.pornhub.com/upload`，记录为 `exit_code=0`、`code=dry_run`。
- package 报告里 `operator_required` 条目数为 0；本脚本新增的 mission 必需检查
  `webbridge-pornhub-no-entry-url` 在无 `--entry-url` 时得到 `operator_required`、exit 3，
  补上了该门禁（见 `results.package_upload_report`）。

## 10. 已知不一致（未修改 `docs/EVIDENCE.md`）

1. `docs/EVIDENCE.md:203` 记录的视频字节数为 `5,273,859 B`（1920×1080）与 `3,813,150 B`（1080×1920），
   与当前 package `manifest.json` 及实际文件不符：实际为 `5,123,585 B` 与 `3,759,524 B`
   （脚本在 `results.known_inconsistencies` 中记录 documented 与 actual）。
2. package 现有 `reports/uploads-dry-run.json` 不含 pornhub 无 `--entry-url` 的 `operator_required` 门禁
   （它用了显式 `--entry-url` 得到 `dry_run` exit 0）；本脚本补齐并记录两者差异。

## 11. 限制与安全边界

- **0 live uploads**：所有上传均为 dry-run 规划/交接（`executed:false`），没有任何发布、点击 publish 或平台确认。
- 脚本与保存的 `argv` 从未传 `--execute`/`--yes`；执行前 guard 显式拒绝；api dry-run 下
  youtube 无 token 返回 exit 3 `unavailable`、vimeo 返回 `token_env_present=false`。
- **未联系 daemon/网络**：webbridge dry-run 带不可达 `--daemon-url http://127.0.0.1:9`，CLI 在打开连接前返回
  `dry_run`；脚本断言该 argv、exit/code 与无 live 字段（未做抓包）；package 侧车/背景/视频/metadata/verify
  输入全部只读。
- **未执行付费生成**：compose 使用本机 headless Chromium，metadata/verify 使用本机 ffprobe，
  upload 仅生成计划；未调用任何付费图像/视频/音频模型。
- 本机实测 `bun scripts/verify-ytchan-publish.ts` 耗时约 4–5 s；所有断言失败都会在 `checks[].detail`
  给出具体字段与期望/实际值，`summary.json` 保存完整 `argv` 与结果。
