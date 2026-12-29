# collab-kernel

本机协作账本的单内核实现：**一个 append-only 事件账本 + 可重建视图 + 一个策略闸门 + 一个入口**。

> 设计、审计、基准、执行与排期文档见 [`docs/`](docs/README.md)；日常用法见 [`docs/DAILY-USE-CARD.md`](docs/DAILY-USE-CARD.md)。

- 数据：`data/ledger.db`（SQLite WAL，唯一真相源；事件哈希链 + actor HMAC）
- 策略：`policy.json`（租户/角色/kind/预算/SLO/技能根/扇出端点）
- CLI：`node cli.mjs <command>`（append/register/state/check/query/import-legacy/skills/serve/mcp/backup）
- MCP：`node mcp.mjs`（stdio JSON-RPC；兼容 `board_*` 常用工具）
- HTTP：`node cli.mjs serve --port 4321`（`/healthz` `/metrics` `/state` `/events` `/tasks` `/mcp` `/`）
- 测试：`node --test tests/`
- 备份：`node cli.mjs backup <dest.db>` / `restore <src.db>`

## 设计约束

1. 任何状态变化先写 `events`，任务/消息/证据都是投影；`tasks_current` 可丢弃重建。
2. 所有写入经 `gate()`（租户 + 角色 + kind + payload 预算）；HTTP/MCP 还要求 Bearer HMAC token。
3. 事件带 `prev_hash`/`hash` 链与 actor HMAC 签名；`check` 同时校验链、view、schema allowlist。
4. 历史迁移事件保留 `source/source_seq/source_hash`，可追溯到旧账本。
5. 技能只保留单物理根；未激活的技能进入 `D:/AgentHub/_cold/skills-archive/skills`，由 `skill_search` / `skill_load` 懒加载。
6. 零第三方依赖，MIT。

## 常用命令

```bash
node cli.mjs state --json
node cli.mjs check --json
node cli.mjs register --task my-task --project demo --evidence D:/tmp/proof.txt --why "why this is done"
node cli.mjs query --limit 20 --json
node cli.mjs skills --json
node cli.mjs context "黑 板 登 记" --k 3
node cli.mjs serve --port 4321
```

## As-built（2026-12-29 最终实测）

- 账本：`data/ledger.db` = **7,915 events / 3,766 facts / 405 tasks_current / 325 skill_index**（60 active + 265 lazy archived；含 485 文件/489 chunks 的 `doc.import` 文档层）；`check` 链/视图/完整性全过；**69/69** 测试。
- 入口：CLI `cli.mjs`（含 `export`/`rotate-key`/`register`/`blob-*`/`approval-*`/`billing-report`）、MCP `mcp.mjs`（28 工具）、HTTP `:4321`（`/healthz` `/metrics` `/state` `/events` `/tasks` `/blobs` `/approvals` `/billing-report` `/control` `/gateway/chat` `/mcp` `/`，带 nosniff/X-Frame-Options/CSP/限流）；ZCode / Codex / WorkBuddy 的 `blackboard` MCP 均指向本目录。
- 鉴权：`gate()` 默认拒绝未知 actor；`roles.actorRoles` 映射真实 agent；dashboard 只读；`rotateActorKey` + `rotate-key` 支持 1–9 代旧 key 验旧事件；**E3-01 OIDC/JWT**（RS256/ES256，JWKS 来自 `policy.auth.jwt`，默认 disabled）。
- 存储后端：默认 SQLite；**E2-03 Postgres 可选后端**（`COLLAB_BACKEND=postgres COLLAB_PG_URL=postgres://...`；零依赖 wire 客户端 `pgwire.mjs` + worker 同步桥 `pgstore.mjs`/`pgworker.mjs`；`scripts/pg-smoke.mjs` 对真实 PG 16 通过）。
- 产物存储：**E2-04 content-addressed blob store**（`blobs.mjs`，`data/../blobs/<sha>`，`blobPut/blobGet`、CLI `blob-put/get/stats`、HTTP `/blobs`）。
- 备份/恢复：每日 gzip 备份（保留最新 2 份，`ledger-YYYYMMDD.db.gz`）；**E2-05 restore drill** `scripts/restore-drill.mjs`（解压→check→链校验→对比 live head，实测 ok / lag 0）。
- 技能端点：4 端（agentskills / zcode-data/skills / trae-data/skills / WorkBuddy .workbuddy/skills）为 NTFS junction → `D:/AgentHub/sharedskills/skills`。
- 运行：`HKCU Run\CollabKernelServe`；计划任务 `Collab-Kernel-Maintenance` 每日 09:05（生态更新 + reconcile + check + gzip backup + SLO 记录）。
- 空间（最终）：活跃 19 根 ~30.9 MiB + `_cold` ~22.5 MiB ≈ 53.5 MiB = 基线 ~8.4%（-91.6%）。
- 容器：`Dockerfile` + `docker-compose.yml`（含可选 `pg` profile）；**E2-06 已实测**：`docker build` 成功、容器内 66/66 测试通过、容器 `/healthz` 200、dashboard token 只读（`--host 0.0.0.0` 修复）。
- 企业化起点：`openapi.json`、`scripts/export-audit.mjs`（审计导出+manifest）、`scripts/maintenance.mjs` 每日 SLO 记录 `slo-history.jsonl`。
- **E3-02 worker**：`worker.mjs`（`cli worker --once --allow REGEX`）领取带 `cmd` 的任务 → 允许列表校验 → spawn 超时执行 → 写 `evidence` → 完成/失败；测试 `tests/worker.test.mjs`。
- **E3-03 模型网关**：`gateway.mjs`（`gatewayChat` + HTTP `POST /gateway/chat` + CLI `gw-chat`），OpenAI-compatible 上游、每租户月 token 配额（`policy.slo.quota.monthlyTokensPerTenant`）、`usage` 事件入账；测试 `tests/gateway.test.mjs`。
- **E3-04/E4-01 控制面/用量**：`control.mjs` + `control-web.mjs`（HTTP `/control` Web 控制台、`/approvals`、`/billing-report`）；`admin-summary`、`approvals`/`approval-request`/`approval-decide`（人工红线：仅 admin 角色 kumu/admin 可批，agent 只能申请）、`billing-report`（按模型/按天用量+可选单价）；**E4-04 SDK**：`sdk/python/collab_kernel.py`、`sdk/ts/client.ts`。
- **E4-02/03/05**：`scripts/export-worm.mjs`（只读 WORM 审计导出 + 应用 `redaction` 事件脱敏 + manifest）、`cli redact <seq> --reason`、`scripts/evidence-pack.mjs`（SOC2 风格证据包）、`SLA.md`（SLO/RPO/RTO/升级流程）。
- 仓库：`https://github.com/kumu314/collab-kernel`（private，main；GitHub Actions `ci` 已通过）。
- 已知边界：旧系统文件级回滚已删（仅内核 gz 备份可恢复）；7 天 SLO 从 2026-12-28 起记录；企业 E3/E4 其余项（OIDC IdP 接入、worker 沙箱、模型网关、控制面、计费合规）见 `design/enterprise-readiness.md` 与 `TASKS-20261228-ENTERPRISE.md`。
