# 16 — opdomp_image tool surface

Repo root: `/home/vgpnk/Projects/opdomp`（只读侦察；未生成任何图像、未调用 AMR）。

## Verdict

- **工具注册与审批（SOURCE）**：`opdomp_image` 在 `src/tools/image.ts:105-113` 注册，`loadMode:"essential"`，`approval: generationApproval`。`generationApproval` 仅在 `args.dryRun === true`（严格布尔）时返回 `"read"`；否则返回 `PAID_GENERATION_APPROVAL = {tier:"write", reason:"Paid OpenDesign generation", override:true}`（`src/tools/context.ts:36-49`）。`override:true` 在非 yolo 审批模式强制弹窗；omp 默认 yolo 下不弹；用户策略 `tools.approval.opdomp_image: prompt` 在 `--auto-approve` 下仍强制提示；无 UI 时 fail-closed 为 `requires approval but no interactive UI available` 且零 AMR 请求（SOURCE `docs/USAGE.md:188-203`、`README.md:202-211`、`test/e2e/approvals.e2e.test.ts:1-140`）。
- **参数面（SOURCE）**：共 21 个参数（`src/tools/image.ts:74-103`）：`model?`、`prompt`（必填）、`aspectRatio?`、`resolution?`、`size?`、`quality?`、`outputFormat?`、`background?`、`n?`、`thinkingLevel?`、`watermark?`、`negativePrompt?`、`webSearch?`、`imageSearch?`、`mask?`、`markup?`、`options?`、`references?`（默认 `[]`）、`seed?`、`out?`、`dryRun?`。命名参数与 `options` 都在 wire body **顶层**合并（`snake_case`）；`options` 中与命名参数同名的 key 无论是否传了命名参数都被拒绝（`invalid_arguments`，`image.ts:61-70,121-150`）。`model` 无默认值，必须传参或设 `imageModel` 设置（无 schema 默认，`package.json:23-26`）。
- **dryRun vs 付费（SOURCE）**：`dryRun:true` 仍做本地 workspace 路径检查、reference/mask/markup 的图片模态嗅探、provenance 预检，然后调用真实 `AmrClient.validate`，只发 catalog GET（`/models?expand=schema&include_audio=false`），返回 `ImageDryRunDetails {dryRun:true, model, kind:"image", route, body, uploads}`；`uploads` 是已解析的绝对本地路径，body 里是 `$upload:<n>` 占位，`ma_` id 原样保留。不 upload、不 POST、不建输出目录、不写 asset/sidecar、不写 state、不建 job（`image.ts:204-216`、`client.ts:338-347`、`schema.ts:469-499`、`docs/USAGE.md:266-281`；单测 `test/extension/tool-image.test.ts:149-195` 断言只有 1 次 GET、0 次 POST、0 条 state）。付费路径每个 tool call 仅一次 submit；每次带 body 的 POST 都带新的 `Idempotency-Key`（`transport.ts:93-108`），付费 POST 从不自动重试。
- **模型 ids（SOURCE + MEASURED 夹具）**：entitled 10 个 image 模型：`gpt-image-2`、`gpt-image-2.6-flare`、`gpt-image-2.6-sunburst`、`nano-banana-2`、`nano-banana-2-lite`、`nano-banana-3`、`seedream-5.0`、`seedream-5.0-flash`、`seedream-5.0-pro`、`seedream-5.5`（`docs/MODELS.md:103-124`、`docs/CATALOG.md:85-90`）。公共目录夹具还有 `nano-banana-3-lite`（`test-fixtures/public-media-catalog.json` 共 11 个 image row），但它不属于 entitled catalog，`opdomp_image` 会以 `model_not_found` 拒绝。全部 image 模型异步（I/IE/IP）：`/api/v1/media/images/generations`、`/api/v1/media/images/edits`、`/api/v1/media/images/tasks/{taskId}`（SOURCE `docs/MODELS.md:103-110`）。
- **输出路径/workspace（SOURCE）**：不传 `out` 时默认 `path.join(outputDir, "image-<epochMs>-<uuid8>.<ext>")`，`outputDir` 默认 `out/opdomp`（`context.ts:228-232`、`package.json:39-43`）。显式 `out` 经 `resolveWorkspacePath(cwd, out)`：拒绝 `..`、workspace 外路径、`scheme://`、经 symlink 逃逸；workspace 内绝对路径按原样接受；`allowOutsideWorkspace` 仅 user-level 且只字面 `true` 生效（`workspace.ts:25,61-75`、`docs/USAGE.md:86-128,136-168`）。asset 与 `<asset>.generation.json` 均严格 no-overwrite：`preflightOutput` 在任何 upload/POST 之前检查两者都不存在；父目录在 schema/引用校验通过后才 `mkdir`（`assets.ts:22-50`、`client.ts:102-110`）。`n>1` 时 `out` 只作 stem，实际写 `<stem>-1<ext>..<stem>-n<ext>`，不写 `out` 本身；每个输出独立校验并独立 sidecar（`assets.ts:133-140`、`client.ts:361-404`、`docs/USAGE.md:316-340`）。
- **sidecar（SOURCE）**：`<asset>.generation.json`，字段顺序固定、2 空格缩进、末尾换行、0600 权限、同目录 temp + hard-link 原子发布、目标已存在则拒绝。关键点：`request.width/height` 恒 `null`（AMR 用 `aspect_ratio`/`resolution`）；`output.width/height` 由图片头实测；`request.negative_prompt/quality/output_format/background/aspect_ratio/resolution/seed` 与 `request.parameters`（其余 wire 字段如 `size/n/thinking_level/watermark/web_search/image_search/complexity/moderation/frame_count/...`）来自真实 prepared body；`evidence` 硬编码 `"empirically_tested"`；`opdomp = {tool:"opdomp_image", transport:"native"}`（无 `jobId`）；image 的 `role:"cover"`、`platform:null`、`provider:"amr"`、`synthetic:true`、`output.duration_seconds:null`（`src/amr/sidecar.ts:7-44,94-145`、`src/results.ts:177-245`）。sidecar 写失败不删除已付费 asset：结果 `sidecar:null` + `note`，不重提（`image.ts:263-287`）。
- **轮询/任务/状态（SOURCE）**：`opdomp_image` 同步阻塞（无 `startAsyncJob`/local jobId），但会持久化 provider task：`onProgress("task_id=<id>")` 立即 `state.record({providerTaskId,kind:"image",model,status:"queued",startedAt})`，终态写 `succeeded` + `path=assets[0].path`；失败写 `error.taskStatus` 或 `"unknown"`；abort 写 `localCanceled:true`（`image.ts:221-236,313-328`、`state.ts:8-24`）。轮询 `GET /images/tasks/{id}`：首 poll 立即进行，之后指数退避 `pollDelayMs(interval, attempt)`，`interval` 先截到 `[1,10000]` ms，再 ×2、上限 10 s（`polling.ts:1-17`）；总 deadline `maxPollMs` 默认 1,800,000 ms；瞬时 poll 错误（`retryable`：GET 网络/超时、429、5xx）最多连续重试 3 次，同一 task id，不重放 POST；终态 failed/canceled/expired 抛 `job_failed` 并带 `taskStatus`（quota/model not found 分别映射）（`client.ts:128-193`）。`opdomp_status`（read）可按 id（+kind）远端 poll；`opdomp_cancel`（write）对 image 还会 `DELETE /api/v1/media/images/tasks/{id}`（documented，未 live 验证；`tools/status.ts:76-120`、`docs/USAGE.md:670-698`）。
- **验证与像素采样（MEASURED）**：用既有实拍产物 `/fast/scratch/e2e/opdomp/paid/live/image/ws/live.png`（1024×1024, 869,904 B, sha256 `cf3508fc…bffce`）核验：`sha256sum`、`stat`、`pngSize`、`readPngPixel` 全部与 `live.png.generation.json` 一致；`media probe` exit 0（1024×1024 rgb24）；`media metadata --generated` exit 0，`synthetic_media.declared=true` 且 asset `sha256` 匹配。像素取样可用 rosebuttonxxt 的 `tools/png.mjs`：`readPng(bytes)` → `{width,height,rgba:Buffer}`（8-bit RGBA），`readPngPixel(bytes,x,y)` → `{width,height,rgba:[r,g,b,a]}`（仅非 interlaced PNG）。实测样本：`(0,0)=[9,113,111,255]`、`(512,512)=[3,117,114,255]`、`(1023,1023)=[9,112,109,255]`。

## Evidence

### 参数 → wire / 本地行为（SOURCE `src/tools/image.ts:74-202`、`src/amr/schema.ts:175-285`、`docs/USAGE.md:283-315`）

| 参数 | 类型/默认 | 映射与行为 |
| --- | --- | --- |
| `model?` | string | 顶层 `model`；缺省取 `settings.imageModel`，两者都缺则抛错并提示运行 `opdomp_models`。 |
| `prompt` | string（必填） | 顶层 `prompt`；非空且受 `limits.max_prompt_length` 约束（`schema.ts:477-481`）。 |
| `aspectRatio?` / `resolution?` | string | 写入嵌套 `output.aspect_ratio` / `output.resolution`；必须在模型 `capabilities.profiles.{generations,edits}.profiles` 或 schema `output.oneOf/anyOf` 中匹配到**同一对** published `{aspect_ratio,resolution}`，否则 `invalid_arguments`；都缺省时不发 `output`（`schema.ts:175-199`）。 |
| `size?` | string | 顶层 `size`；与 `output`（即 aspectRatio/resolution/options.output）互斥，schema 检查 `size and output cannot be combined`；受 `capabilities.sizes` 约束。 |
| `quality?` | string | 顶层 `quality`。 |
| `outputFormat?` | string | 顶层 `output_format`；也决定默认扩展名：`png→.png`、`jpeg/jpg→.jpg`、`webp→.webp`、`gif→.gif`、`svg→.svg`，缺省 fallback `.png`（`image.ts:12-21,166`）。 |
| `background?` | string | 顶层 `background`。 |
| `n?` | int ≥1 | 顶层 `n`；>1 走 `client.generateImages` 一次提交并下载全部返回资产（schema 最大值为准）；返回数量须等于 `body.n`，否则 `asset_error`（`client.ts:371-376`）。 |
| `thinkingLevel?` | string | 顶层 `thinking_level`。 |
| `watermark?` | boolean | 顶层 `watermark`。 |
| `negativePrompt?` | string | 顶层 `negative_prompt`。 |
| `webSearch?` / `imageSearch?` | boolean | 顶层 `web_search` / `image_search`。 |
| `mask?` / `markup?` | string | edits 的 `mask_asset_id` / `markup_asset_id`；值可为 workspace 图片路径（上传）或 committed `ma_...` id（原样）；只要出现 mask/markup 即选 edits，且 schema 强制至少 1 个 reference（否则 `mask and markup require at least one reference image`）。 |
| `options?` | record<string,unknown> | 其它 published provider 顶层 snake_case 属性（如 `complexity`、`moderation`、`frame_count`、`frame_duration_ms`、`temperature`、`top_p`、`task`、`optimize_prompt`、`prompt_optimization_mode`）。完全被命名参数覆盖的 key 一律拒绝：`size, quality, output_format, background, n, thinking_level, watermark, negative_prompt, web_search, image_search, model, prompt, output, images, seed, mask_asset_id, markup_asset_id`（`image.ts:121-150`）。未知属性即使 catalog 省略 `additionalProperties:false` 也被 `assertPublished` 拒绝（`schema.ts:137-151`）。 |
| `references?` | string[]，默认 `[]` | edits 的 `images[]`；local path 先 workspace 解析+regular file 检查+image magic 嗅探，再在 client preflight 按模型 `limits` 检查 MIME/大小；`ma_[\w-]+` 直接透传；任一 reference 即选 edits；上限取 `min(capabilities.max_input_images, schema.images.maxItems)`。 |
| `seed?` | int | 顶层 `seed`；仅当 selected endpoint schema 发布 `seed` 属性时允许，否则 local 拒绝（`schema.ts:496`）。 |
| `out?` | string | 本地输出路径，不发送给 AMR；规则见 Verdict。 |
| `dryRun?` | boolean | 仅 `=== true` 进入免费 validate 分支。 |

- 编辑路由判定：`edits = references.length > 0 || mask !== undefined || markup !== undefined`；路由 `/images/${edits ? "edits" : "generations"}`（`image.ts:165`、`schema.ts:484-488`）。任何 reference/mask/markup 的本地文件在 `image.ts:154-172` 先做 workspace containment、`AssertReferenceModality(...,"image")` 和 provenance 预检；client 提交前还会用模型真实 limits 再检查（`client.ts:64-70,94-110`）。
- 默认扩展名逻辑：若 `out` 与 `outputFormat` 都省略且非 dryRun，先 `publishedDefaultFormat` 读一次 catalog（其快照复用给 submit）取选中 endpoint schema 的 `output_format.default`，据此重解析默认 `out`（`image.ts:180-190`）；若仍未知，下载完成后按实际 MIME 用 hardlink+rm 改扩展名（`image.ts:245-258`）。显式 `out` 永远原样保留（即使扩展名与 format 不一致）。
- 付费结果 details（`src/results.ts:21-66,271-393`）：单图 `ImageResultDetails {mediaPath, imagePaths:[path], model, taskId, sidecar, bytes, sha256, mime, width?, height?, imageIncluded, imageOmittedReason?, note?}`；多图 `MultiImageResultDetails` 保留首图字段并加 `sidecars[]`, `assets[{path,sidecar,bytes,sha256,mime,width?,height?}]`, `previewsOmitted`，`imagePaths` 含全部路径但最多附 1 个 image block。预览仅在当前模型 `input` 含 `"image"`、MIME 为 png/jpeg/webp、字节 ≤ `MAX_IMAGE_RESULT_BYTES`(20 MiB) 时附带；否则 `imageIncluded:false` + omitted reason。
- 变更/错误守卫：`assertRequestProvenance` 在付费 submit 前对 model/prompt/out basename/reference basenames 执行 `assertSafeProvenance`（拒绝含 bearer、`op://`、`sk-...`、带 query 的 http(s) URL 的字符串，以及敏感 key 名；`sidecar.ts:47-92`）；含 active key 的输入由 `checkSecret` 拒绝（`errors.ts:61-63`、各 client/transport 调用点）；`tier_limit_exceeded` 映射 `quota_exceeded` 且不轮换 key、不换模型重试；`audio_outcome_unknown`→`outcome_unknown` 硬停（`errors.ts:37-58`、`README.md:214-229`）。

### 模型目录（SOURCE `docs/MODELS.md:103-143`；价格与 profile 计数为文档记录的 catalog 观察值）

| id | 关键 published 参数/默认 | 尺寸/profile/默认 pair | 格式/输入限制 |
| --- | --- | --- | --- |
| `gpt-image-2` | `quality=high\|low\|medium`(low), `output_format=jpeg\|png`(png) | `1K/2K/3K/4K`; 16/16 profiles; 默认 `16:9@2K` | ≤10 refs; 30 MiB |
| `gpt-image-2.6-flare` | `quality`(low), `complexity=low\|medium\|high`(high), `background=auto\|opaque\|transparent`(auto), `moderation=auto\|low`(auto), `n=1..10`(1), GIF `frame_count=2..16`(9), `frame_duration_ms=20..2000`(200) | `1K/2K/3K/4K`; 15 gen/14 edit; 默认 `1:1@1K` | `output_format=png\|jpeg\|webp\|gif`(png); ≤16 refs; 30 MiB; edits 接受 mask/markup |
| `gpt-image-2.6-sunburst` | schema/默认同 Flare，仅 model const 不同 | 同 Flare | 同 Flare |
| `nano-banana-2` | `seed=-1..2147483647`, `thinking_level=minimal\|high`(minimal), `web_search/image_search`(false), `temperature/top_p=0..1` | `1K/2K/4K`; 30 profiles; 默认 `1:1@2K` | 无 published `output_format`; ≤14 refs; 30 MiB |
| `nano-banana-2-lite` | `seed`, `thinking_level=minimal\|high`(minimal) | 仅 `1K`; 14 profiles; 默认 `1:1@1K` | ≤14 refs; 30 MiB |
| `nano-banana-3` | `thinking_level=minimal\|medium\|high`(medium), `web_search/image_search=false`, `background=auto\|opaque\|transparent`(auto), edits-only `task=upscale` | `1K/2K/4K/8K`; 56 profiles; 默认 `1:1@1K` | `output_format=png\|jpeg\|svg`(png); ≤14 refs; **输入 ≤15 MiB** |
| `seedream-5.0` | `output_format=jpeg\|png`(jpeg) | `2K/3K`; 16 profiles; 默认 `1:1@2K` | ≤10 refs; 30 MiB |
| `seedream-5.0-flash` | `seed`, `negative_prompt`, `optimize_prompt`, `watermark`(false), edits-only `background=opaque\|transparent`(opaque) | `1K/1.5K/2K`; 24 profiles; 默认 `1:1@2K` | `output_format=jpeg\|png`(jpeg); ≤10 refs; 30 MiB |
| `seedream-5.0-pro` | `prompt_optimization_mode=standard\|fast`(standard), edits-only `background=opaque\|transparent`(opaque) | `1K/1.5K/2K`; 14 profiles; 默认 `1:1@2K` | `output_format=jpeg\|png`(jpeg); ≤10 refs; 30 MiB |
| `seedream-5.5` | `seed`, `background=auto\|opaque\|transparent`(auto), `optimize_prompt`(true), `watermark`(false) | `1K/1.5K/2K`; 24 profiles; 默认 `1:1@1K` | `output_format=png\|jpeg`(png); ≤10 refs; 30 MiB |

16:9/9:16 均有 published pairs 的模型见 `docs/MODELS.md:128-143`；`gpt-image-2.6-flare` 与 `nano-banana-2-lite` 的 16:9/9:16 最低档分别为 2K / 1K。

### Sidecar 精确形状（SOURCE `src/amr/sidecar.ts:7-44,94-145`、`src/results.ts:177-245`；MEASURED 既有 `live.png.generation.json`）

```jsonc
{
  "schema_version": 1, "kind": "image", "role": "cover", "platform": null,
  "provider": "amr", "model": "gpt-image-2.6-flare",
  "request": {
    "prompt": "...", "negative_prompt": null,
    "width": null, "height": null, "duration_seconds": null, "seed": null,
    "references": [{ "name": "<basename>", "sha256": "<本地真实 sha256；ma_ id 为 ''>" }],
    // 可选（仅当值存在）：aspect_ratio, resolution, quality, output_format, background, parameters
  },
  "provider_task_id": "<AMR task id 或 null>",
  "output": { "name": "<basename>", "sha256": "...", "bytes": 869904,
              "width": 1024, "height": 1024, "duration_seconds": null, "postprocess": [] },
  "synthetic": true,
  "started_at": "2026-12-13T00:30:32Z", "finished_at": "2026-12-13T00:30:50Z",
  "evidence": "empirically_tested",
  "opdomp": { "tool": "opdomp_image", "transport": "native" } // 有 jobId 时才多 jobId
}
```

- `request.references` 的来源是 `[...references, mask?, markup?]`（`image.ts:167-171`），local 文件流式计算真实 sha256，不可读则抛 `asset_error`；`ma_` id 记为 `{name, sha256:""}`（`results.ts:137-169`）。`request.parameters` 收录 wire body 中不在 known 集合的所有字段（`results.ts:193-223`）；`mask_asset_id`/`markup_asset_id`/`images` 在 known 集合中，不作为独立字段写出，仅体现在 references 与 `provider_task_id` 之外的 output。
- 时间戳经 `utc()` 去掉毫秒保留 `...Z`；`writeSidecar` 校验 asset 是普通文件、大小等于 `output.bytes` 且非空，然后写 `<asset>.generation.json.<uuid>.tmp`（`wx`, 0600）再 `link` 到目标；目标已存在时 `absent()` 抛 `refusing to overwrite an existing file`（`sidecar.ts:94-145`、`assets.ts:8-18`）。

### 轮询/任务细节（SOURCE `src/amr/client.ts:87-224,349-404`、`src/amr/polling.ts:1-26`、`src/amr/transport.ts:40-190`）

- Base URL：`ctx.modelRegistry.getProviderBaseUrl("amr-max")` 存在则用 provider `amr-max`，否则回退 legacy `amr`；都取不到则需设置 `mediaBaseUrl`。chat base 须以 `/v1` 结尾（除非给了 `mediaBaseUrl`）；media base 由 chat base 去掉 `/v1` 后拼 `/api/v1/media`。`mediaBaseUrl` 若与 provider 不同源仅当双方都是 loopback 才允许（`context.ts:165-195`、`transport.ts:57-72`）。
- transport：`redirect:"manual"`, `credentials:"omit"`，默认 per-request timeout 30 s；`Authorization: Bearer <key>` 只发 AMR origin；下载走 signed URL，无 `Authorization`（`transport.ts:103-139`）；Status map：queued/pending/submitted→queued，running/processing/in_progress→running，succeeded，failed/error→failed，cancelled/canceled→canceled，expired（`client.ts:22-27`）。
- 单图 `generateImage`：`submit`（preflight output→catalog→preflight uploads→`prepareOutput`→上传 references→`applyUploads`→POST `/images/generations|edits` 带 `submit=true`）→ `onProgress(task_id=)` → `awaitImage` → 下载到 `req.out`（若 task 返回多个 asset，单图只取 index 0）。多图 `generateImages`：`submit(...,{multiple:true})`，返回 asset 数必须等于 `body.n`；所有目标路径先 `prepareOutput`；每个下载先写 `<path>.<uuid>.partial` 再统一 hard-link 发布，任一失败清理 stage 与已发布文件（`client.ts:87-126,349-404`）。
- `download` 使用 `save()`：流式写 temp + sha256 + 256 MiB 上限 + `Content-Length` 校验（无 content-encoding 时）+ MIME/图片 magic 校验 + head 缓存；图片从头读 `imageDimensions`（PNG IHDR、GIF、WebP VP8X/VP8 /VP8L、JPEG SOF、SVG width/height/viewBox）；原子 hard-link 发布，返回 `{path,mime,bytes,sha256,width?,height?}`（`assets.ts:231-389`）。`save` 文件权限 0600（temp `wx` 0600 + link）。

### 确认验证与像素取样（MEASURED 2026-12-18，针对既有文件，未生成）

```sh
# 1) sidecar 与文件一致性
sha256sum /fast/scratch/e2e/opdomp/paid/live/image/ws/live.png
# cf3508fcebc3a9fecc35dfdbbb3cf775cafe02ace3b98e3bc3245474bd6bffce
stat -c '%s' .../live.png          # 869904 == sidecar.output.bytes
# sidecar: width 1024, height 1024, kind image, role cover, model gpt-image-2.6-flare, evidence empirically_tested

# 2) PNG 头 + 像素样本（rosebuttonxxt/tools/png.mjs，无第三方依赖）
/home/vgpnk/.local/bin/bun -e '
import { pngSize, readPng, readPngPixel } from "/home/vgpnk/Projects/rosebuttonxxt/tools/png.mjs";
const b = await Bun.file(".../live.png").bytes();
console.log(pngSize(b));                 // { width: 1024, height: 1024 }
console.log(readPng(b).rgba.length);     // 4194304 = 1024*1024*4
console.log(readPngPixel(b, 512, 512));  // { width:1024, height:1024, rgba:[3,117,114,255] }
'
# 实测：(0,0)=[9,113,111,255], (512,512)=[3,117,114,255], (1023,1023)=[9,112,109,255]

# 3) 真实 media CLI（不在 PATH；解析顺序：mediaBin → PATH → ~/Projects/ytchan/.venv/bin/media → uv run）
/home/vgpnk/Projects/ytchan/.venv/bin/media probe .../live.png --json
# exit 0: png, width 1024, height 1024, pix_fmt rgb24, size 869904
/home/vgpnk/Projects/ytchan/.venv/bin/media metadata .../live.png --platform youtube \
  --title "recon verify" --generated .../live.png.generation.json --out <scratch>/meta.json
# exit 0: synthetic_media.declared=true, surface=api, assets[0].role=cover, sha256=cf3508fc...
```

- `opdomp_pipeline` 的 `step:"probe"` 即跑 `media probe <file> --json`（`src/pipeline/index.ts:421-423`）；`step:"metadata"` 拼 `media metadata <file> --platform ... --title ... --generated ... --out ...`（**不传 `--json`**；实测该 CLI 的 `metadata` 不接受 `--json`，传了 exit 2）。`media metadata` 的 `synthetic_media.assets[].sha256` 与 sidecar 一致，可作为付费生成后的 provenance 复核。
- 非 PNG（JPEG/WebP）的像素采样：rosebuttonxxt `png.mjs` 仅解码非 interlaced PNG；本机有 `/usr/bin/ffmpeg`、`/usr/bin/ffprobe`、`/usr/bin/magick`/`convert` 可做通用取样（例如 `magick in.webp -format '%[pixel:p{512,512}]' info:` 或 ffmpeg crop 1×1 rawvideo）。

### `generate_image` provider hook（`amr-max` 路径；与 `opdomp_image` 不同；SOURCE `src/catalog-image.ts:288-425`、`src/catalog.ts:1-60`、`docs/CATALOG.md:159-185`）

- `registerCatalogProvider` 给 `amr-max` 注册 `generateImage: createCatalogImageHook(runtime)`；omp 以 `modelRoles.image: amr-max/<id>` 调用 `generate_image` 时走它（`offline` 模式会跳过非当前 provider 行）。
- 逻辑：要求已捕获 `sessionContext`（否则 `invalid_arguments`）；非空 prompt、count≥1；一次 `client.catalog({includeAudio:false})` 读 catalog 并确认 `id` 是 enabled image；默认 `out` 为 `outputDir/catalog-image-<epochMs>-<uuid8>.<ext>`（按 schema `output_format.default`）；`selectedOutput` 将 omp `aspectRatio`/`imageSize` 映射到一对 published `{aspect_ratio,resolution}`（aspect 优先；`2K` 之类 K 档锁定 resolution；若 aspect 匹配模型默认则保留默认 pair，否则取该 aspect 最低 resolution；无匹配则不发 `output`，用 AMR 默认；`catalog-image.ts:169-213`）。
- `inputImages` base64（可带 `data:` 前缀）写入 workspace 内 `.opdomp-tmp/catalog-image-<uuid>/input-N.<ext>`（0600），作为 edits 的 references 上传，`finally` 清理目录；`count>1` 走 `generateImages` 并加 `extra.n`。
- 返回 `{images:[{data:base64,mimeType,size?}], text, usage 全 0, model}`；sidecar 使用 `tool:"generate_image"`、`role:"cover"`，但**`references: []` 与 `provider_task_id: null`**（`catalog-image.ts:355-367`）——输入引用与 task id 不写入该 sidecar（与 `opdomp_image` 不同）。该 hook 只读取 `prompt/count/inputImages/aspectRatio/imageSize`；`quality`/`seed` 等其他 omp 请求字段未映射，且无 dryRun；审批由 omp `generate_image` 工具策略控制，而非 `generationApproval`（SOURCE/INFERENCE）。

### 设置（SOURCE `package.json:18-67`、`src/settings.ts:7-45,70-82`、`docs/USAGE.md:86-128`）

| key | 默认 | 说明 |
| --- | --- | --- |
| `imageModel` | 无 | `opdomp_image` 的默认模型；无默认避免意外付费。 |
| `outputDir` | `out/opdomp` | workspace 相对目录，默认输出前缀 `image-`（hook 用 `catalog-image-`）。 |
| `allowOutsideWorkspace` | `false` | **仅 user-level**；只有字面 `true` 才放开。project override 被忽略并告警。 |
| `mediaBaseUrl` | 派生 | **仅 user-level**；必须与 AMR provider 同源（或双 loopback）。 |
| `mediaBin` | 无 | **仅 user-level**；解析顺序 mediaBin → PATH → `~/Projects/ytchan/.venv/bin/media` → `uv run --project ~/Projects/ytchan media`。 |
| `pollIntervalMs` | `2000`（250–30000） | 首 poll 后等待基数，实际先截到 ≤10000 ms 再 ×2，上限 10 s。 |
| `requestTimeoutMs` | `30000`（1000–120000） | 每个 HTTP 请求超时。 |
| `maxPollMs` | `1800000`（1000–86400000） | 单次生成/任务总轮询 deadline。 |

## Implications for bettermux

- 若 bettermux 需要生成验收图：优先 `opdomp_image` + `model:"gpt-image-2.6-flare"`、`aspectRatio:"1:1"`、`resolution:"1K"`、显式 workspace 内 `out`（例如 `out/opdomp/bettermux-cover.png`）；先以 `dryRun:true` 免费验证 route/body/uploads，再减掉 `dryRun` 做一次付费调用；不要自动重试付费 submit。历史实拍 1024×1024 PNG 为 869,904 B，价格文档区间 $0.008704–$0.046144/image（按 catalog 展示价，不保证账单）。
- 不要把 `out` 指到 `/tmp`、`/fast` 或工具 scratch 之外：workspace containment 只认 omp session `cwd`；lane scratch 在 repo 外时必须 `allowOutsideWorkspace:true`（user-level）或把输出放在 session workspace 内。`out` 及 `<out>.generation.json` 任一已存在都会在任何网络请求前失败——重跑必须换新文件名或清理旧产物。
- 验收脚本（零额外生成）可直接复用：比对 `details.sha256`、`sidecar.output.sha256`、文件 `sha256` 三者；比对 `bytes`/`width`/`height`；用 `rosebuttonxxt/tools/png.mjs` 的 `readPngPixel` 抽样若干坐标（PNG 8-bit RGBA）；再以 `media probe --json` 和 `media metadata --generated ...` 验收 CLI 兼容性。`readPngPixel` 对 interlaced PNG 会抛错，且最多 33,554,432 像素。
- 用 sidecar 的 `provider_task_id` 做后续状态巡检：`opdomp_status {id:"<taskId>", kind:"image", remote:true}` 是免费 read；不要用 `opdomp_cancel` 尝试取消已完成任务（image remote DELETE 仅 documented，本地 job 对 `opdomp_image` 不存在）。
- 审批语义按 omp 运行模式处理：yolo / `--auto-approve` 下付费调用自动执行；交互式 `write` 模式会弹 `Paid OpenDesign generation` 确认；headless 会 fail-closed。若 bettermux 自己包装调用，不要在非交互自动化里假设一定被拦截，也不要在 `opdomp_image` 失败后绕过审批直接调 AMR。
- 模型选择不要硬编码到 `nano-banana-3-lite`（仅 public，不 entitled）；`nano-banana-3` 输入上限 15 MiB，其余 image 模型 30 MiB；要 SVG 只有 `nano-banana-3`（`png|jpeg|svg`），要 GIF 只有 `gpt-image-2.6-flare/sunburst`（`png|jpeg|webp|gif`）；`seedream-5.0*` 默认扩展 `.jpg`，`gpt-image-2.6-*` 默认 `.png`。
- 如果走 omp 的 `generate_image`（`modelRoles.image`）而非 `opdomp_image`：没有 dryRun、没有 `out` 控制（只落 `outputDir/catalog-image-*`），sidecar 的 `provider_task_id:null` 且不记录 references；需要完整 provenance 时坚持用 `opdomp_image`。

## Open questions

- `n > 1`（多资产响应）与 `mask_asset_id`/`markup_asset_id` 在源码中都标注 "documented, not live-verified"；未做任何付费实测（`client.ts:195-208,361-364`、`schema.ts:272-278`）。
- 文档 `docs/USAGE.md:298` 称 dry run 不要求 `generateImages` 能力，但代码 `image.ts:177-179` 在 dryRun 分支之前就检查 `client.generateImages`；对真实 `createAmrClient` 无差异（始终提供），仅影响自定义 client/double。
- 本 lane 未联网读取 2026-12-18 之后的 live entitled catalog；模型清单依赖 `docs/MODELS.md`/`docs/CATALOG.md` 的 2026-12-18 记录与本地夹具（public fixture 11 image rows；entitled 记录 10）。
- `request.parameters` 中是否包含未在工具表列出的未来模型属性，取决于 selected endpoint schema；`opdomp_models {model:"<id>"}` 是唯一权威发现路径，不能靠本笔记的模型表代替。
- PNG 以外的像素采样未在 rosebuttonxxt 中实现；JPEG/WebP 需依赖 ffmpeg/magick（本机已确认存在，但未对既有 JPEG/WebP 生成物做实测）。
