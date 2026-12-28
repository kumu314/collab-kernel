# collab-kernel

本机协作账本的单内核实现：**一个 append-only 事件账本 + 可重建视图 + 一个策略闸门 + 一个入口**。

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

## As-built（2026-12-28 最终实测）

- 账本：`data/ledger.db` = **7,915 events / 3,766 facts / 405 tasks_current / 325 skill_index**（60 active + 265 lazy archived；含 485 文件/489 chunks 的 `doc.import` 文档层）；`check` 链/视图/完整性全过；**60/60** 测试。
- 入口：CLI `cli.mjs`（含 `export`/`rotate-key`/`register`）、MCP `mcp.mjs`（28 工具）、HTTP `:4321`（`/healthz` `/metrics` `/state` `/events` `/tasks` `/mcp` `/`，带 nosniff/X-Frame-Options/CSP/限流）；ZCode / Codex / WorkBuddy 的 `blackboard` MCP 均指向本目录。
- 鉴权：`gate()` 默认拒绝未知 actor；`roles.actorRoles` 映射真实 agent（zcode/codex/workbuddy/…）；dashboard 只读；`rotateActorKey` + `rotate-key` 支持 1–9 代旧 key 验旧事件。
- 技能端点：4 端（agentskills / zcode-data/skills / trae-data/skills / WorkBuddy .workbuddy/skills）为 NTFS junction → `D:/AgentHub/sharedskills/skills`。
- 运行：`HKCU Run\CollabKernelServe`；计划任务 `Collab-Kernel-Maintenance` 每日 09:05（生态更新 + reconcile + check + gzip backup + SLO 记录）。
- 空间（最终）：活跃 19 根 32,284,747 B（30.79 MiB）+ `_cold` 22.53 MiB = 53.32 MiB = 基线 8.41%（-91.59%）；`_cold` 仅剩 `skills-archive`(18.26) + `ledger-20261228.db.gz`(4.26)。
- 企业化起点：`openapi.json`、`scripts/export-audit.mjs`（审计导出+manifest）、`Dockerfile`/`docker-compose.yml`（本机 Docker daemon 未启动，未本地构建）、`scripts/maintenance.mjs` 每日 SLO 记录 `slo-history.jsonl`。
- 仓库：`https://github.com/kumu314/collab-kernel`（private，main；GitHub Actions `ci` 已通过：Node 24 + `node --test tests/*.test.mjs`）。
- 已知边界：旧系统文件级回滚已删（仅内核 gz 备份可恢复）；7 天 SLO 从 2026-12-28 起记录（day 1）；远程 CI 已通过；企业 E1–E4 其余项（OIDC/KMS/Postgres/HA/OTel/计费）见 `design/enterprise-readiness.md`。
