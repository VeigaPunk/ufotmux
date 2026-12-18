# ShowcaseRecon09 — ufo-swarm-wave validator recon (read-only)

- Artifact: `/fast/scratch/ufo-rsi-20261218/substrate/scripts/ufo-swarm-wave.mjs` (2071 lines; schemas `ufo-swarm-wave-v1`, `ufo-swarm-wave-dispatch-v1`, error `ufo-swarm-wave-error-v1`). [SOURCE `ufo-swarm-wave.mjs:151-153`]
- Scratch: `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon09/` (`specs/`, `out/`); only `plan` invoked; no `run`/`record`; no writes to substrate or sibling repos (this report excepted). [MEASURED]
- LSP: `lsp status` showed `typescript-native` ready, but hover on the substrate file warns it indexes `/home/vgpnk/Projects/ufotmux` only and cannot load the substrate checkout; citations below are direct source reads. [MEASURED]
- Runtime: `/home/vgpnk/.local/share/fnm/aliases/default/bin/node` v26.11.1. [MEASURED]

## 1. Exact spec keys / item keys / validation [SOURCE `ufo-swarm-wave.mjs:265-308,809-1100`]

- `SPEC_KEYS` (line 278): `wave`, `context`, `template`, `reportDir`, `maxLanes`, `items`, `priorRegistry`, `axes`, `milestone`, `hoist`, `modelAlias`.
- `ITEM_KEYS` (line 279): `item`, `prompt`, `role`, `resume`, `message`, `name`, `axes`, `milestone`, `modelAlias`.
- `SWARM_ROLES` (lines 265-276): `scout`, `reviewer`, `critic`, `connector`, `sentinel`, `executor`, `mutation-tester`, `revenger`, `simplifier`, `scribe`; planner/distiller/labrat/Main are rejected (`unknown_role`).
- Bounds: spec <=1 MiB; `wave` <=128 B and single clean path segment; `context` <=64 KiB (defaults to transport skeleton); `template` <=64 KiB and must contain `{{item}}`; `prompt` <=64 KiB; `item` <=4 KiB; `reportDir` <=512 B relative path (no absolute/backslash/empty/`.`/`..`); `priorRegistry` string or array <=16 root-relative paths; `axes` 1..8 distinct nonempty strings <=256 B; `milestone` nonempty <=256 B; `hoist` bool default `true`; `maxLanes` positive int.
- Spawn lane: requires `role`; `message` forbidden (`spawn_message_forbidden`); with `template`, `prompt` forbidden and `item` required; without template, `prompt` or `item` is the text (item alone is valid); expanded prompts must be pairwise distinct (`duplicate_expansion`).
- Resume lane: `resume` must match `/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/`; `role`, `item`, `axes`, `milestone`, `modelAlias` forbidden (`resume_role_forbidden`, `resume_item_forbidden`, `resume_meta_forbidden`, `resume_model_forbidden`); `message` or `prompt` alias (not both); duplicate resume ids refused (`duplicate_resume_id`).
- `name`: optional CamelCase 2-32 chars (`/^[A-Z][A-Za-z0-9]{1,31}$/`); unique (`duplicate_name`); defaults spawn `Swarm<CamelRole><NN>` (e.g. `SwarmScout01`), resume `SwarmResume<NN>` (e.g. `SwarmResume01`).
- Prompt composition: spawn tasks get `/skill:godspeed\n\n` unless already leading, leaf-bound line (`Lane bounds: leaf member — no subagent dispatch.`; executor adds `except your single labrat.`), optional `Judged on:`/`Milestone:`, then `Report: write your scoped findings to <reportDir>/<name>.md` when `reportDir` is set; envelope check requires zero or exactly one terminal `| godspeed` marker (`checkEnvelopeMarker`).
- Default context (measured): `# Goal\nWave member: execute your lane task and report its observable outcome.\n\n# Constraints\nLeaf member — no subagent dispatch except your single labrat. Fleet and isolation bindings arrive in your lane task text.\n\n# Contract\nReturn the lane's result; the wave collector joins it by member name.`
- Registry path: `reportDir/swarm-registry.json` when `reportDir` declared, else `.ufo/scopes/<wave|wave>/swarm-registry.json` (`registryRelPath`).

## 2. Wave band / policy resolution [MEASURED + SOURCE `ufo-swarm-wave.mjs:142-145,386-397,814-850`; `ufo-mission-result.mjs:2272,2572-2678`]

- `ROOT` = `UFO_PROJECT_ROOT` or script parent (`/fast/scratch/ufo-rsi-20261218/substrate`); config = `UFO_CONFIG_PATH` or `<ROOT>/config/ufo.json`; an outside-root `UFO_CONFIG_PATH` is refused `EXEC_PATH_OUTSIDE_ROOT` unless `UFO_FLEET_ALLOW_EXTERNAL_TOOLS=1` (measured).
- Defaults (`MIN_SWARM_LANES=2`, `MAX_SWARM_LANES=256`, ramp 5/700, `globalRunnerCeiling=null`): absent config yields `policy.source:"default"`; present config yields `"config"` even if `sighting.dispatch.swarm` is absent.
- Measured `policy` blocks (all exit 0):
  - Substrate config present (`config/ufo.json:70-92`): `{source:"config", maxLanes:256, minLanes:32, waveMinLanes:32, waveMaxLanes:256, declaredMaxLanes:null, hardCeiling:256, rampBatchSize:5, rampIntervalMs:700, globalRunnerCeiling:1056}`.
  - Scratch root with no `config/ufo.json`: `{source:"default", maxLanes:256, minLanes:2, waveMinLanes:2, waveMaxLanes:256, ... ramp 5/700, globalRunnerCeiling:null}`.
  - Scratch root with `config/ufo.json = {}`: `{source:"config", maxLanes:256, minLanes:2, waveMinLanes:2, waveMaxLanes:256, ... ramp 5/700, globalRunnerCeiling:null}`.
  - Scratch root with `{sighting:{dispatch:{globalRunnerCeiling:7,swarm:{maxLanes:999,minLanes:4,waveMinLanes:2,waveMaxLanes:5,rampBatchSize:2,rampIntervalMs:100}}}}`: `{source:"config", maxLanes:256 (clamped from 999), minLanes:4, waveMinLanes:2, waveMaxLanes:5, rampBatchSize:2, rampIntervalMs:100, globalRunnerCeiling:7}`.
- Effective checks: `policyMaxLanes=min(policy.maxLanes,256)`; `cap=min(policyMaxLanes, spec.maxLanes if set)`; `policyFloor=min(policy.waveMinLanes ?? policy.minLanes ?? 2, policyMaxLanes)`; `policyCeiling=min(policy.waveMaxLanes ?? policyMaxLanes, policyMaxLanes)`; inverted policy band -> `invalid_policy`; spawn wave with `min(policyCeiling,cap) < policyFloor` -> `impossible_band`; `total > cap` -> `too_many_lanes`; spawn `total < policyFloor` -> `too_few_lanes`; spawn `total > min(policyCeiling,cap)` -> `wave_too_wide`; resume-only waves are exempt from the wave floor/ceiling but still need >=1 lane and <=cap.
- `plan.policy.maxLanes` is the effective `cap`; `plan.policy.declaredMaxLanes` records raw `spec.maxLanes`; `waveMaxLanes` remains the policy value (effective wave ceiling also applies `cap`). [SOURCE `ufo-swarm-wave.mjs:1354-1367`]
- Measured errors: substrate config + 1-lane spec -> exit 1, stderr `{"schema":"ufo-swarm-wave-error-v1","code":"too_few_lanes","message":"a wave with spawn lanes needs at least 32 lanes (got 1); ... 32-256 ..."}`; absent config + 1-lane -> same code with `at least 2 lanes ... 2-256`. [MEASURED]
- Doc pitfall: JSDoc at `ufo-mission-result.mjs:2582` says “hard 100 ceiling”, but `MAX_SWARM_LANES=256` (line 2572) and measured policy/config are 256. [SOURCE/MEASURED]

## 3. `modelAlias` and generated agent cards [MEASURED + SOURCE]

- Grammar: `MODEL_ALIAS_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/` (`ufo-swarm-agent-cards.mjs:52`); any `/` or `:` is `concrete_model_forbidden`; invalid grammar is `invalid_model_alias`; unknown alias in global `modelRoles` is `unknown_model_alias`; missing/unreadable global config is `route_config_unavailable`. [SOURCE `ufo-swarm-agent-cards.mjs:96-126`; `ufo-swarm-wave.mjs:1038-1061`]
- Scope: `spec.modelAlias` is the wave default; `items[].modelAlias` wins outright; resume lanes inherit the owner's alias/card from the registry and may not restate it. [SOURCE `ufo-swarm-wave.mjs:896,998,1155-1167`; measured `resume_model_forbidden` for a resume item with `modelAlias`]
- Global table lookup: candidates under `$HOME` in order `.omp/agent/config.yml`, `.omp/agent/config.yaml`, `.config/omp/config.yml`, `.config/omp/config.yaml`, `.omp/config.yml`, `.omp/config.yaml` (`omp-global-config.mjs:29-36,381-417`); fd-bound read-only; never modifies config. Measured host path `/home/vgpnk/.omp/agent/config.yml`; `m_flash` resolves to `amr-max/deepseek-v4.1-flash-1214:max` with fallback chain `["amr-pro/deepseek-v4.1-flash-1214:max","commandcode/deepseek/deepseek-v4.1-flash:max","mistral-vibe/deepseek-v4-1-flash-1017:max","opencode-go/deepseek-v4.1-flash:max"]`. [MEASURED via `readGlobalRoutingMaps()`]
- Card naming: `agentCardName(role, alias)` = `ufo-${role}-${alias}` (`ufo-scout-m_flash`, `ufo-reviewer-m_flash`); pattern `/^ufo-[a-z0-9][a-z0-9_-]{1,62}$/`; one card per distinct (role, alias), max 256 (`MAX_AGENT_CARDS`), sorted by role then alias. [SOURCE `ufo-swarm-agent-cards.mjs:57-61,129-136,210-227`; MEASURED `agentCards.cards` order `ufo-reviewer-m_flash`, `ufo-scout-m_flash`]
- Measured aliased plan (`tiny2.json`, `modelAlias:"m_flash"`): tasks use `agent:"ufo-scout-m_flash"` / `agent:"ufo-reviewer-m_flash"`; registry members add `modelAlias:"m_flash"` and `card:"ufo-..."`; `agentCards` = `{schema:"ufo-swarm-agent-cards-v1", scope:".ufo/scopes/tiny2/agent-cards", cards:[{name,role,alias,route,fallbackChain}]}`. [MEASURED]
- `run` persists cards via `persistWaveAgentCards` -> `writeAgentCards`: sources under `<scope>/<name>.md` + `manifest.json`, projection to `<ROOT>/.omp/agents/<name>.md`; frontmatter `name`, `description`, `ufo: true`, `model: - "@<alias>"`; body is role-card body verbatim; `agentCardResult` = `{projected, reaped, skipped}`. Foreign bytes at projection path fail `card_path_conflict`; missing role card fails `role_card_missing`. [SOURCE `ufo-swarm-agent-cards.mjs:177-185,345-464`; `ufo-swarm-wave.mjs:1775-1790,2035-2043`]

## 4. `plan` JSON output schema [MEASURED + SOURCE `ufo-swarm-wave.mjs:1350-1429,1966-2060`]

- CLI: `plan --spec <wave.json|-> | --spec-json <json> [--emit-tasks] [--route-families|--route-probe <exe>]`; exactly one spec source; `--spec -` reads bounded stdin.
- `ufo-swarm-wave-v1`: `schema`, `wave`, `context`, `policy` (keys above), `counts:{spawn,resume,total}`, `compaction:{applied,mechanism,reason,savedBytes,payloadBytesBefore,payloadBytesAfter}`, `dispatch:{calls,kind:"task",note}`, `registry:{schema:"ufo-swarm-registry-v1", path, reportDir?, members}`, `priorRegistries`, optional `agentCards`, `tasks`.
- `registry.members`: spawn row `{kind:"spawn",agentId:null,role,item}`; resume row `{kind:"resume",agentId:null,member,item}`; optional `axes`, `milestone`, `modelAlias`, `card`.
- `tasks`: spawn `{name,agent,task}` (`agent` is card name when aliased, else role); resume `{name,resume,member,item,message}`. Measured 1-lane resume plan (`resume-valid.json`): counts `{spawn:0,resume:1,total:1}`, task `{name:"SwarmResume01",resume:"agent-aaa",member:"SwarmScout01",item:"src/auth",message:"continue"}`, inherited axes/milestone/modelAlias/card on registry row. [MEASURED]
- `--emit-tasks` emits bare `tasks` array (measured 2-element array for `tiny2.json`), or `{context,tasks}` when `compaction.applied === true`; `run --emit-tasks` is usage error 64. [SOURCE + MEASURED]
- Output: success pretty JSON on stdout + newline, exit 0; errors compact JSON on stderr `{schema:"ufo-swarm-wave-error-v1",code,message,details?}`, exit 1; usage exit 64. Measured `plan` with no spec: exit 64 `{"code":"usage","message":"plan requires --spec <wave.json|-> or --spec-json <json>"}`; both sources: exit 64 `declare exactly one spec source...`. [MEASURED]

## 5. `run` JSON output schema & side effects [SOURCE `ufo-swarm-wave.mjs:1441-1484,2010-2058`; NOT EXECUTED]

- `ufo-swarm-wave-dispatch-v1`: `schema`, `wave`, `policy`, `counts`, `registry`, optional `handlesReset`, `compaction`, `routePreflight`, `agentCards`, `agentCardResult`, `taskCall`, `resumeSends`, `note`.
- `taskCall` = `{context, tasks: spawns}` or `null` when resume-only; `resumeSends` = resume task entries; `handlesReset` only when non-empty (`[{name,previousAgentId,agentId}]`); `note` is operator guidance (one batched task call / one hub send per resume).
- `run` persists registry at `plan.registry.path` BEFORE emitting (`persistWaveRegistry`; spawn rows reset `agentId:null`; same-wave resets surface `handlesReset`; different-wave assigned-handle collision -> `wave_registry_collision`), then persists cards BEFORE emitting (`persistWaveAgentCards`; alias-free waves write no card bytes); card refusal fails typed with no stdout payload.
- CLI flags: `run --spec <file|-> | --spec-json <json> [--route-families|--route-probe <exe>]`; no `--emit-tasks`; `plan` additionally accepts `--emit-tasks`. [SOURCE `ufo-swarm-wave.mjs:1485-1500,1966-2010`]

## 6. `record` contract [SOURCE `ufo-swarm-wave.mjs:1793-1960`; tests `ufo-swarm-wave.test.mjs:539-711,936-950`; NOT EXECUTED]

- CLI: `record --registry <path> --assignments <json>`; both required, no other flags; `--registry` relative root-contained; registry must already exist (`run` creates it; missing -> `invalid_registry`); `--assignments` is a JSON object `{memberName: agentId}`, <=1 MiB.
- Mutations under `<registry>.lock` (`withRegistryLock`): fills `entry.agentId`; same id idempotent; re-pointing to different non-null handle -> `conflicting_assignment`; unknown member -> `unknown_member`; malformed id (pattern above) -> `invalid_agent_id`; duplicate agentId in payload/at rest/cross-file prior conflict -> `conflicting_assignment`; lock faults -> `registry_lock_timeout`/`registry_lock_unsafe`.
- Output (stdout pretty JSON, exit 0): `{path:<rel registry path>, schema:"ufo-swarm-registry-v1", wave, createdAt, updatedAt, reportDir?, priorRegistries?, members}` (`emitJson({path:rel,...registryDoc})`); errors compact JSON on stderr, exit 1; usage exit 64.

## 7. Minimal valid 32-lane spec (measured) [MEASURED]

- Spec `/fast/scratch/ufotmux/recon-tmp/ShowcaseRecon09/specs/wave32.json` (1961 B): `{"wave":"probe32","items":[{"role":"scout","item":"lane-01"}, ... 32 distinct items ..., {"role":"scout","item":"lane-32"}]}`.
- Command: `node /fast/scratch/ufo-rsi-20261218/substrate/scripts/ufo-swarm-wave.mjs plan --spec /fast/scratch/ufotmux/recon-tmp/ShowcaseRecon09/specs/wave32.json` -> exit 0, 10833 B pretty JSON; `schema:"ufo-swarm-wave-v1"`, `policy.source:"config"`, band 32..256, `counts:{spawn:32,resume:0,total:32}`, `registry.path:".ufo/scopes/probe32/swarm-registry.json"`, 32 members `SwarmScout01`..`SwarmScout32`, 32 tasks, no `agentCards`, `compaction.applied:false`.
- Minimal template variant (source): `{"template":"Audit {{item}}","items":[{"role":"scout","item":"lane-01"},...]}` is valid only when each item has `item` and no `prompt`; pairwise-distinct expansions still required.

## 8. Observed probe errors (all plan-only; stderr JSON, exit 1 unless noted) [MEASURED]

- `alias-concrete.json` (concrete `provider/model:effort`): `{"code":"concrete_model_forbidden","message":"spec.modelAlias \"amr-max/deepseek-v4.1-flash-1214:max\" is a concrete provider/model selector; only bare aliases from the global modelRoles table are allowed"}`.
- `alias-unknown.json` (`m_nope`): `{"code":"unknown_model_alias","message":"modelAlias \"m_nope\" is not in the global modelRoles table"}`.
- `resume-alias.json`: `{"code":"resume_model_forbidden","message":"items[0] is a resume; the model alias binds at spawn, not per wake"}`.
- `unknown-key.json`: `{"code":"invalid_spec","message":"unknown spec key \"bogusKey\""}`.
- `dup.json`: `{"code":"duplicate_expansion","message":"items[0] and items[1] expand to identical prompts; expansions must be pairwise distinct"}`.
- Outside-root `UFO_CONFIG_PATH`: exit 1 `{"code":"EXEC_PATH_OUTSIDE_ROOT","message":"UFO_CONFIG_PATH resolves outside the project root — set UFO_FLEET_ALLOW_EXTERNAL_TOOLS=1 to allow external tools"}`.

## 9. Pitfalls / remaining unknowns

- Pitfall [MEASURED]: default substrate wave floor is 32, so 1- or 2-lane probes fail `too_few_lanes` unless `UFO_PROJECT_ROOT` points at a scratch root with absent/empty config (floor 2) or a custom policy; resume-only waves bypass the floor.
- Pitfall [SOURCE]: `spec.priorRegistry` is loaded and consistency-checked even on spawn-only waves; missing/corrupt/contradictory prior -> `invalid_registry` (or `invalid_registry_path`).
- Pitfall [SOURCE]: `plan` is read-only; `run` writes registry/cards under `ROOT` (`.ufo/...`, `.omp/agents/...`), so a read-only substrate must not be used as `UFO_PROJECT_ROOT` for `run`; `record` requires the `run`-created registry.
- Pitfall [SOURCE]: `modelAlias` validation reads `$HOME` global OMP config, independent of `UFO_PROJECT_ROOT`; `m_flash` is host-config-dependent, not hardcoded. `plan` emits `route_config_unavailable`/`unknown_model_alias` if missing/changed.
- Pitfall [SOURCE]: card projection ownership is per-scope manifest; a pre-existing `<ROOT>/.omp/agents/<card>.md` with different bytes and no matching claim fails `card_path_conflict` at `run`.
- Unknowns: `run`/`record` behavior is SOURCE-only here (not executed per plan-only restriction); live OMP task spawn and host-side card resolution were not tested; `route-probe`/route preflight was not exercised.
