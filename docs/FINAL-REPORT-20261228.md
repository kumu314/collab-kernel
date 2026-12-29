# 终局重构 v3 — 合并终报（设计 × 原型 × 生产落地 × 复核）

- 日期：2026-12-28
- 两条线合并：
  1. **设计与原型（本目录前序交付）**：`audit/audit.md`、`design/architecture.md`、`design/enterprise-readiness.md`、`prototype/`、`bench/`、`migration.md`、`REPORT.md`。
  2. **生产落地（另一会话 M0–M4）**：`D:/AgentHub/blackboard/collab-kernel/`、`REPORT-EXECUTION-20261228.md`、`ACCEPTANCE-METRICS.md §12`、`execution-20261228/`。
- 本文是两者合并后的**唯一状态口径**；冲突处以本文与 `audit/evidence/acceptance-score.json` 的最新实测为准。

## 0. 一句话结论

单内核架构已从原型变成**可运行的生产内核**：账本 7,915 events / 3,766 facts / 405 tasks / 325 skill_index（60 活跃 + 265 懒加载），4 端技能改 junction（0 物理副本），活跃 19 根 **32,284,747 B（4.86%，-95.14%）**，会话技能上下文 4,654 token，`check` 链完整，**59/59 测试**，Q-score 100。**物理盘**：按柯木第二轮授权已执行方案 C——`_cold` 从 742.0 MiB 最终压到 **22.53 MiB**（`skills-archive` 18.26 + 内核 gzip 备份 4.26；`upgrade-20261228` 整树已删），**活跃 19 根 + 冷存合计 55,907,528 B = 53.32 MiB = 基线 664,872,052 B 的 8.41% → -91.59%**。T2 鉴权硬化 / T3a 密钥轮换 / T4 文档层导入已完成（见 §3.1）。

## 1. 两条线如何结合

| 设计/原型（本目录） | 生产内核（落地） | 合并结论 |
|---|---|---|
| `prototype/core.mjs` 309 行：事件账本 + projections + skill_index + gate + HMAC + HTTP/MCP | `collab-kernel/core.mjs` 818 行：events（哈希链 + actor HMAC + Brotli 压缩 payload）、facts、tasks_current、skill_index、gate、多租户、SLO、HTTP | 原型的设计方向被完整吸收并扩展；以生产内核为准 |
| `prototype/policy.json` 15 键 | `collab-kernel/policy.json` 15 键（租户/角色/kind/技能根/扇出端点/SLO） | 一致，生产版多了旧 name 兼容与 kind 清单 |
| 6 个 MCP 工具 | 28 个兼容 `board_*` 工具 + `skill_search`/`skill_load`/`event_*` | 生产版覆盖旧生态接口，28/28 smoke 有证据 |
| 6 项单测 | 53 项测试（链/租户/策略/任务/消息/证据/技能/备份/并发/崩溃/HTTP/MCP/CLI） | 生产版取代原型测试 |
| `bench/` 6 路径对比（reconcile 252.8×、context 472× tokens、写放大 212.6× 等） | `bench/registration*`/`soak-24h-equiv`/`concurrency`/`crash-recovery`/`tool-smoke`/`migration-reconcile`/`backup-restore` | 保留为设计期对比；生产期用后一组证据 |
| `migration.md` P0–P8 + A1–A13 待批 | 已按 M0–M4 执行（`execution-20261228/ROLLBACK.md`） | 迁移已落地；待批事项已转为「冷存处置 / 生态更新 / 企业化」三类 |
| `design/enterprise-readiness.md` E01–E14 + E1–E4 | 生产内核已覆盖内核级 9/10；企业级未做 | 保留为生产化路线图 |
| 我的复核发现（本文 §3） | 已修 P0 项 | 见下 |

**保留双份的东西**：`prototype/` 作为设计基线只读保留（不参与运行）；生产运行只走 `collab-kernel/`。

## 2. 六目标最终读数（as-built）

| 目标 | 设计/原型口径 | 生产落地实测 | 状态 |
|---|---|---|---|
| **G1 冗余清零** | 1 账本 / 1 技能根 / 1 入口 / 1 policy | 1 内核 7 表；4 端 junction；0 重复 SKILL.md；0 .bak/.tmp；60 活跃 + 265 懒加载；485 份文档已导入账本（doc.import） | ✅ |
| **G2 有价值** | 22 项能力：保留 9 / 合并 6 / 删除 6 / 新增 1 | 28/28 MCP 能力 smoke；技能索引 325 | ✅ |
| **G3 空间 -90%** | 预算闭合 634.1MB → 56.5MB（8.92%） | 活跃 19 根 **32,284,747 B = 4.86%（-95.14%）**；`_cold` 22.53 MiB（skills-archive 18.26 + 内核备份 4.26）；**活跃+冷存 = 53.32 MiB = 8.41%（-91.59%）** | ✅ 物理 -90% 达标（方案 C 已执行） |
| **G4 效率** | reconcile 252.8×、tokens 472×、写放大 212.6× | SDU 登记 1 命令 p50 192.5ms / p95 265.6ms（原 17 步 ~600s）；T2 4,654 token（原 52,906）；登记 R-03 1000 次 0 静默失败 | ✅ |
| **G5 优雅/先进** | 真相源 6→1 等 7 维；复合指数 2.07×10⁷ | 1/1/1/1 配置（15 键）/0 依赖/4 概念；core 863 行（全内核 1,288 行：core+cli+mcp+tools） | ✅（LOC 口径见 §4.4） |
| **G6 商业级** | 原型 9/9（内核示范） | 自定清单 9/10；gate 默认拒绝未知 actor、dashboard 只读、密钥轮换已实现；**远程 CI 通过（GitHub Actions run 52250641991, 60/60）**；7 天 SLO 第 1/7 天；企业 E2–E4 未做 | ⚠️ 本机单用户生产级 + E1 硬化；企业多租户生产化未达（`TASKS-20261228-ENTERPRISE.md`） |

**当前自动记分卡**：`audit/evidence/acceptance-score.json` → `verdict=PASS`、`allAutomatedPass=true`、Q=100/100（最新：S3 4.86%、T2 4,654、**59/59** 测试；S-01 board-only 9.13%，含 T4 文档层 10.70%）。

## 3. 本轮复核后已修复的 P0

| 项 | 修复 | 验证 |
|---|---|---|
| WorkBuddy 黑板 MCP 断口 | `D:/WorkBuddyData/.workbuddy/mcp.json` 的 `blackboard` 改指 `collab-kernel/mcp.mjs`（env: COLLAB_HOME/COLLAB_ACTOR=workbuddy/COLLAB_TENANT=default）；备份 `execution-20261228/backups/workbuddy-mcp.json.bak-20261228-postfix` | JSON 合法；MCP 握手 `initialize` 成功、`tools/list` 返回 28 工具 |
| 崩溃测试 flaky（全量 52/53） | `tests/resilience.test.mjs` 改为轮询到 `events>=1` 再 SIGKILL（替换固定 500ms sleep） | 全量 `node --test tests/` **53/53**；`ci-gate` 刷新为 53 pass/0 fail |
| 旧 sync 指令可能破坏 junction | `sync.ps1` 顶部加退役闸（检测到 junction 即 exit 2 + 指引）；更新 4 颗活跃技能（`skills-sync-maintenance`、`agentskill-distribute`、`skill-installer-shared`、`agent-reach`）+ `collab-kernel` 技能数字（60/265/325，WorkBuddy 入口）；`node cli.mjs reconcile` 刷新索引 | `pwsh -File sync.ps1` → exit 2 + 明确报错；reconcile 325/60/265 |
| 文档/脚本小漂移 | `collab-kernel/package.json` selftest 改 `node --test tests/`；README 归档路径改 `_cold/skills-archive/skills` 并补 As-built 段 | 文件已更新 |

## 3.1 第二轮（T1–T4）已执行

| 任务 | 结果 | 证据 |
|---|---|---|
| **T1 物理 -90%**（方案 C） | `_cold` 742.0 → **22.53 MiB**；活跃+冷存 **53.32 MiB = 8.41% → -91.59%** | `_cold/COLD-DISPOSAL-20261228.md`；`REMOVED-MEDIA-20261228b.json`；`REMOVED-BINARIES-20261228.json` |
| **T2 鉴权硬化** | `gate()` 默认拒绝未知 actor（`unknown-actor`）；reader 去掉 `mcp:*`；dashboard token 只读；actorRoles 收进 `roles`（顶层仍 15 键）；新增 4 项 authz 测试 | 57→**59 测试全绿**；线上实测 dashboard `/state` 200、`/events` POST 返回 `role-forbidden`、`/mcp` 401；zcode CLI 可写 |
| **T3a 密钥轮换** | `rotateActorKey()`：`actor.key`→`actor.key.1`，保留 1–9 代旧 key 验旧事件；新增 CLI `rotate-key`；2 项测试 | 轮换后旧+新签名链均 `verifyChain ok`；测试通过 |
| **T3b SLO 7 天** | 维护任务每日写 `slo-history.jsonl`（availability/chain/check/events/sqlite）；已记第 1 天（2026-12-28） | `slo-history.jsonl`：`availability=true, chain_ok=true, check_ok=true`；7 天后（2027-01-03）复核 |
| **T3c 远程 CI** | ✅ `kumu314/collab-kernel` private 仓库已建（main）；GitHub Actions `ci`（Node 24 + `node --test tests/*.test.mjs`）run **52250641991** success 60/60 | `https://github.com/kumu314/collab-kernel`；本地 `git push` 成功 |
| **E1 企业化起点** | ✅ 限流 600/min、审计导出 JSONL+manifest、OpenAPI 3.1、安全头+CSP+XSS 转义；见 `TASKS-20261228-ENTERPRISE.md` | `openapi.json`；`scripts/export-audit.mjs`；`audit-export-20261228.*` |
| **T4 文档层并入** | `D:/AgentHub/memory`（132 文件：facts 16 / procedures 33 / lessons 82 / profile 1）+ `team/AGENTS.md` + team inbox 309 + tasks 43 → **485 文件 / 489 chunks / 982KB** 导入 `kind=doc.import`（幂等，重跑 0 新增）；文件保留只读双跑 | `scripts/import-docs.mjs`；`query --kind doc.import --category memory.fact` 返回 2 条；`check` 链完整 7,915 events |

## 3.2 E2/E3 进展（2026-12-29，Docker 启动后继续）

| 项 | 结果 | 验证 |
|---|---|---|
| **E2-06 Docker 构建/运行** | Docker Desktop 启动；`docker build -t collab-kernel:2.0.0 .` 成功；容器内跑测试 **63/63**；容器 `/healthz` 200；dashboard token 只读 | 修复容器内需 `--host 0.0.0.0`（`cli serve --host`） |
| **E2-03 Postgres 后端** | 零依赖 PG wire 客户端 `pgwire.mjs` + worker 同步桥 `pgstore.mjs`/`pgworker.mjs`；`COLLAB_BACKEND=postgres` 可选，默认 SQLite | `scripts/pg-smoke.mjs` 对真实 PG 16（docker `ck-pg`）通过：append/query/register/tasks/claim/progress/complete/check/signed/skillUpsert/verifyChain |
| **E2-04 Blob 存储** | content-addressed `blobs.mjs`；CLI `blob-put/get/stats`；HTTP `/blobs`；去重 | `tests/blobs.test.mjs`；线上 CLI 实测 sha256/bytes |
| **E2-05 恢复演练** | `scripts/restore-drill.mjs`：解压→check→链校验→对比 live head（ok=true, 7,915 events, chain ok, lag 0）；备份保留最新 2 份 gz | 每日 `slo-history.jsonl` day 2（2026-12-29）已记 |
| **E3-01 JWT 验签** | `verifyJwt`：RS256/ES256、JWKS（`policy.auth.jwt.jwks`）、iss/aud/exp/nbf；默认 disabled，可并存 HMAC token | `tests/jwt.test.mjs` 2 项（RS256 正/负例 + ES256） |
| **E3-02 worker** | `worker.mjs`：claim 带 `cmd` 任务 → 允许列表正则 → spawn 超时 → `evidence` → complete；CLI `worker --once --allow` | `tests/worker.test.mjs` 2 项（允许执行完成 / 未允许跳过） |
| **E3-03 模型网关** | `gateway.mjs` + HTTP `POST /gateway/chat` + CLI `gw-chat`；OpenAI-compatible 上游、租户月 token 配额（`policy.slo.quota.monthlyTokensPerTenant`）、`usage` 事件入账 | `tests/gateway.test.mjs`（mock 上游 + 配额耗尽） |
| **E3-04/E4-01 汇总** | `control.mjs` + CLI `admin-summary`（事件/任务状态/用量/配额/审批计数） | 线上实测 `admin-summary` ok：events 7915 / tasks 405 / quota 5,000,000 |
| **E4-04 SDK** | `sdk/python/collab_kernel.py`（stdlib，host 白名单 + http.client 无重定向）、`sdk/ts/client.ts` | 文件已加 |
| **E3-04/E4-01 审批与账单** | `control.mjs`：`approval-request`（agent 只能申请）/ `approval-decide`（仅 kumu/admin 可批，人工红线）；`billing-report`（按模型/天用量 + 单价估算）；`tests/control.test.mjs` 2 项 | 线上 `approvals`/`billing-report` ok |
| **E4-02/03/05 合规/证据/SLA** | `scripts/export-worm.mjs`（只读 0444 JSONL + `redaction` 脱敏 + manifest）、`scripts/evidence-pack.mjs`（SOC2 风格证据包）、`SLA.md`（SLO/RPO≤24h/RTO<5min/升级/人工红线） | WORM 导出 7,915 events；证据包 68/68 + SLO day 1–2 |
| **CI** | 私仓提交 `afd0840`；Actions run **52492255126** success（Node 24，69/69）；容器内 69/69 | 本地 ci-gate + 远程 CI 均绿 |

## 4. 仍未解决的边界 / 待柯木决策

### 4.1 冷存处置（B → C 已完成，物理 -90% 达标）
- 第一轮 B（可逆压缩）：`_cold` 742.0 → 339.0 MiB（archive→tar.gz 226.2 MiB；示例媒体 82.5 MiB 移除）。
- 第二轮 C（柯木授权）：删除 `upgrade-20261228` 整树（281.0 MiB，含 archive tgz 与 47.4 MiB 源备份）；`skills-archive` 再删 226 个媒体（14.8 MiB）+ 5 个二进制依赖（9.66 MiB，whl/zip/exe）→ **18.26 MiB**（只留文本/脚本）；`maintenance` 改 gzip 备份并只留最新 `ledger-20261228.db.gz`（4.26 MiB）。
- **最终：`_cold` 22.53 MiB；活跃 19 根 32,284,747 B（30.79 MiB）；合计 53.32 MiB = 8.41% → -91.59%。**
- 回滚边界：旧系统文件级回滚（旧端点/node_modules/旧 board 归档）不可恢复；内核账本 gz 备份可恢复（解压实测 integrity ok）。manifest：`skills-archive/REMOVED-MEDIA-20261228b.json`、`REMOVED-BINARIES-20261228.json`；详见 `_cold/COLD-DISPOSAL-20261228.md`。

### 4.2 skills.sh 生态更新（已并入维护任务）
`Collab-Kernel-Maintenance`（每日 09:05）已把 `skills update -g` 并入 `scripts/maintenance.mjs` 第一步（best effort，不阻塞 reconcile/check/backup）：走 `D:/node.js/node_modules/npm/bin/npx-cli.js --yes skills update -g`（绕开坏掉的 AppData npx shim），实测 `ecosystem.ok=true / code=0`（输出「No global skills tracked in lock file」）。`skills-auto-update` 仍保持 Disabled（其 sync 扇出已不适用）。

### 4.3 商业级 / 企业级（E1 已完成，E2–E4 待做）
- **已修**：`gate()` 默认拒绝未知 actor；dashboard token 只读；actorRoles；密钥轮换（T3a）；每租户限流 600/min；审计导出；OpenAPI 3.1；安全头/CSP/XSS 转义；远程 CI 通过（run 52250641991）；Dockerfile/compose 已加（本机 Docker daemon 未启动，未本地 build）。
- **仍待**：7 天 SLO 第 1/7 天（2027-01-03 复核）；token 未绑定 per-actor 签名密钥（事件签名密钥轮换已实现）；企业 E2–E4：Postgres 适配、对象存储、PITR、OIDC/SAML、worker 沙箱、模型网关、控制面/计费、SOC2/SDK/SLA（见 `TASKS-20261228-ENTERPRISE.md` 与 `design/enterprise-readiness.md`）。
- 企业多租户生产化仍未做：OIDC/SAML、RBAC/ABAC、KMS、Postgres 适配、对象存储、HA/备份 PITR、OTel、SDK/控制台、计费合规（见 `design/enterprise-readiness.md` E1–E4）。

### 4.4 口径说明
- **单一真相源**覆盖账本状态；T4 已把 `D:/AgentHub/memory`（132 文件）与 `team/AGENTS.md` + inbox/tasks（353 文件）导入 `doc.import`（485 文件 / 489 chunks），原文件保留只读（双跑，写入切换未做）。
- **LOC**：`G5 coreLoc 864` 只计 `core.mjs`；全内核 = core 863 + cli 179 + mcp 67 + tools 179 = **1,288 行**（相对 13,826 行 ≈ 10.7×）。
- **S-01**：board 状态冷存 3,676,560 B（9.13% PASS）；含 T4 文档层 4,307,583 B（10.70%），在 `acceptance-score.json` 的 `S-01.totalWithDocs` 单列，不计入原 board 门槛。
- **24h soak**：86,400 次等效负载在 70.5s 内完成（RSS 614MB），不是墙钟 24h；生产前需真实长跑。

## 5. 验证命令与证据

```powershell
# 内核自检
node D:/AgentHub/blackboard/collab-kernel/cli.mjs check --json      # ok=true, events=7915
node D:/AgentHub/blackboard/collab-kernel/cli.mjs skills --json     # active 60, archived 265, total 325
node D:/AgentHub/blackboard/collab-kernel/scripts/ci-gate.mjs       # 60/60, ledger check ok
# 验收
node D:/ZCode/黑板/协作机制重构-20261227/scripts/acceptance-score.mjs
# 服务
curl http://127.0.0.1:4321/healthz                                  # {"ok":true,"service":"collab-kernel","version":"2.0.0"}
```

- 终验记分卡：`audit/evidence/acceptance-score.json`
- 执行报告：`REPORT-EXECUTION-20261228.md`；回滚：`execution-20261228/ROLLBACK.md`
- 设计/原型：`design/architecture.md`、`prototype/`、`bench/compare.md`、`audit/audit.md`
- 企业化：`design/enterprise-readiness.md`
- 本轮修复备份：`execution-20261228/backups/workbuddy-mcp.json.bak-20261228-postfix`
