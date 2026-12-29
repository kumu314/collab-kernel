# 企业级路线执行板（E1–E4，2026-12-28 → 2026-12-29）

> 依据：`design/enterprise-readiness.md` 的 E01–E14 差距与 E1–E4 阶段。柯木 2026-12-28 同意「T3c + 7 天等待 + 企业级 E1–E4」后开工；2026-12-29 柯木令启动 Docker 并继续剩余工作。

## 已做

### E1 内核硬化（2026-12-28）

| ID | 项 | 状态 | 证据/验证 |
|---|---|---|---|
| E1-01 | 默认拒绝未知 actor + actorRoles 映射（RBAC 起点） | ✅ | `tests/authz.test.mjs`；线上 dashboard `/events` POST → `role-forbidden` |
| E1-02 | dashboard token 只读（reader 去 `mcp:*`） | ✅ | 线上 `/state` 200、`/events` POST 拒绝、`/mcp` 401 |
| E1-03 | 每租户 HTTP/MCP 限流（`policy.slo.rateLimitPerMin=600`，429） | ✅ | `tests/authz.test.mjs` rate limit 测试；`core.rateAllows` |
| E1-04 | 密钥轮换（`rotateActorKey` / `actor.key.1..9` / CLI `rotate-key`） | ✅ | `tests/key-rotation.test.mjs` 2 项；`verifyChain` 旧+新签名 ok |
| E1-05 | 审计导出（JSONL + manifest + sha256） | ✅ | `scripts/export-audit.mjs` → `execution-20261228/logs/audit-export-20261228.{jsonl,manifest.json}`（7,915 events, chain ok） |
| E1-06 | API 契约 OpenAPI 3.1 | ✅ | `openapi.json` |
| E1-07 | 安全头 + dashboard 转义（XSS） | ✅ | `core.mjs serve/dashboardHtml`；curl 实测 nosniff/DENY/CSP 头 |
| E1-08 | 备份 gzip + 解压恢复验证 | ✅ | `scripts/maintenance.mjs`；gz 解压 integrity ok |
| E1-09 | 7 天 SLO 记录 | ▶️ 第 2/7 天 | `slo-history.jsonl`（2026-12-28 起，2027-01-03 复核；day 2 2026-12-29 已记） |

### E2 数据与部署（2026-12-29）

| ID | 项 | 状态 | 证据/验证 |
|---|---|---|---|
| E2-01/06 | Docker 容器构建/运行验收 | ✅ | Docker Desktop 启动；`docker build -t collab-kernel:2.0.0 .` 成功；容器内 `node --test tests/*.test.mjs` **63/63**；容器 `/healthz` 200；dashboard token 只读（修 `--host 0.0.0.0`） |
| E2-02 | 远程 CI（GitHub Actions，Node 24） | ✅ | 私仓 `kumu314/collab-kernel`；run **52485087013** success（63/63）；提交 `06f79c0` |
| E2-03 | Postgres 可选后端（零依赖 wire 客户端 + worker 同步桥） | ✅ | `pgwire.mjs`/`pgstore.mjs`/`pgworker.mjs`；`COLLAB_BACKEND=postgres COLLAB_PG_URL=...`；`scripts/pg-smoke.mjs` 对真实 PG 16 通过（append/query/register/tasks/claim/progress/complete/check/signed/skillUpsert/verifyChain） |
| E2-04 | 对象/产物存储（content-addressed blob store） | ✅ | `blobs.mjs`；CLI `blob-put/get/stats`；HTTP `/blobs`；`tests/blobs.test.mjs`；去重实测 |
| E2-05 | PITR/备份恢复演练 + 保留策略 | ✅ | `scripts/restore-drill.mjs`：解压→check→链校验→对比 live head（ok=true, events 7915, chain ok, lag 0）；`maintenance` 保留最新 2 份 gz（`COLLAB_KEEP_BACKUPS`） |
| E2-07 | 对象存储 S3/MinIO 适配 | ⏳ | 待做（本地 content-addressed store 已可用；S3 适配后续） |

### E3 运行时与控制面（起点）

| ID | 项 | 状态 | 证据/验证 |
|---|---|---|---|
| E3-01 | OIDC/JWT 验签（RS256/ES256，JWKS，iss/aud/exp/nbf） | ✅（验签层） | `core.verifyJwt` + `policy.auth.jwt`（默认 disabled）；`tests/jwt.test.mjs` 2 项（RS256 正/负例 + ES256） |
| E3-01b | 接真实 IdP（OIDC discovery/登录流） | ⏳ | 待做（需要 IdP 配置/凭据） |
| E3-02 | Worker 池 + 沙箱 | ✅（单进程 worker） | `worker.mjs`：claim → 允许列表正则 → spawn 超时 → evidence → complete；CLI `worker --once --allow`；`tests/worker.test.mjs` 2 项 |
| E3-03 | 模型网关（OpenAI-compatible 代理 + 用量 + 配额） | ✅（基础版） | `gateway.mjs` + HTTP `/gateway/chat` + CLI `gw-chat`；`policy.slo.quota.monthlyTokensPerTenant`；`usage` 事件；`tests/gateway.test.mjs`（mock 上游 + 配额耗尽） |
| E3-04 | 控制面 + 审批流 + Web 控制台 | ✅ | `control.mjs` + `control-web.mjs`：`/control` 只读控制台、`/approvals` GET/POST（agent 只能申请，仅 admin 角色 kumu/admin 可批）、`admin-summary`、`billing-report`；`tests/control.test.mjs`、`tests/control-web.test.mjs` |
| E3-05 | 配额与计费 | ✅ 基础 | 租户月 token 配额（网关强制）+ `billing-report`（按模型/按天 + `policy.slo.pricing.per1kTokensUSD` 估算成本）；账单/发票待做 |

### E4 商业与合规

- E4-01 计费/用量报表：`billing-report` ✅ 基础版；E4-02 审计 WORM/脱敏：`scripts/export-worm.mjs`（只读 0444 + manifest + redaction 应用）+ `cli redact` ✅；E4-03 SOC2 证据包：`scripts/evidence-pack.mjs` ✅ 基础版；**E4-04 SDK（TS/Python）**：`sdk/python/collab_kernel.py`、`sdk/ts/client.ts` ✅ 最小版；E4-05 SLA：`SLA.md`（RPO/RTO/升级/人工红线）✅ — 账单发票/正式合规审计/Web 控制台仍待做。

## 当前验收快照（2026-12-29）

- `audit/evidence/acceptance-score.json`：`verdict PASS`、`allAutomatedPass true`、Q=100、G6=9/10（唯一 boundary：7 天 SLO 进行中）。
- 本地 CI + 远程 CI（run 52492255126，提交 `afd0840`）均 **69/69**；容器内 69/69。
- 仓库：`https://github.com/kumu314/collab-kernel`（private，main，提交 `afd0840`）。
- 空间：活跃 19 根 31.20 MiB + `_cold` 27.46 MiB = 58.66 MiB = 基线 9.25%（-90.75%）。
- 账本：7,915 events / 3,766 facts / 405 tasks / 325 skill_index；`check ok`。
