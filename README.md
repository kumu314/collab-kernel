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

## As-built（2026-12-28 迁移后实测）

- 账本：`data/ledger.db` = **7,425 events / 3,766 facts / 405 tasks_current / 325 skill_index**（60 active + 265 lazy archived）；`check` 链/视图/完整性全过。
- 入口：CLI `cli.mjs`、MCP `mcp.mjs`（28 工具）、HTTP `:4321`（`/healthz` `/metrics` `/state` `/events` `/tasks` `/mcp` `/`）；ZCode / Codex / WorkBuddy 的 `blackboard` MCP 均指向本目录。
- 技能端点：4 端（agentskills / zcode-data/skills / trae-data/skills / WorkBuddy .workbuddy/skills）为 NTFS junction → `D:/AgentHub/sharedskills/skills`。
- 运行：`HKCU Run\CollabKernelServe`；计划任务 `Collab-Kernel-Maintenance` 每日 09:05（reconcile + check + VACUUM backup）。
- 执行报告与回滚：`D:/ZCode/黑板/协作机制重构-20261227/REPORT-EXECUTION-20261228.md`、`execution-20261228/ROLLBACK.md`；企业生产化差距见 `design/enterprise-readiness.md`。
- 已知边界：`_cold` 按方案 B 压缩后约 **339 MiB**（原 742 MiB；处置记录 `_cold/upgrade-20261228/COLD-DISPOSAL-20261228.md`）；WorkBuddy MCP 已切本内核（旧 shim 不再使用）；`skills-auto-update` 已禁用的同时，生态更新已并入每日维护（`scripts/maintenance.mjs` 第一步）。
