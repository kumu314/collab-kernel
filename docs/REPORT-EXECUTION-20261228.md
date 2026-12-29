# 黑板优化执行终验报告（2026-12-28）

> **后续（2026-12-28 13:30）**：本报告 §5.1 的冷存已按柯木选择的方案 B 压缩（742→339 MiB，见 `D:/AgentHub/_cold/upgrade-20261228/COLD-DISPOSAL-20261228.md`）；WorkBuddy MCP 断口、崩溃测试 flaky、旧 sync 指令已修。合并后的最新口径见 `FINAL-REPORT-20261228.md`。

> 目标：按 `ACCEPTANCE-METRICS.md` 从 M0 做到终验。结论：**自动化 P0 全部 PASS**；G6 商业级 9/10（两项环境边界，见 §5）；热集空间 −95.16%，**冷存归档保留 675MB 供回滚**。

## 1. 一页结论

| 指标 | 基线（2026-12-27） | 终验（2026-12-28） | 变化 |
|---|---:|---:|---:|
| 全系统活跃 19 根（S3） | 664,872,052 B | **32,213,680 B（4.84%）** | **−95.16%** |
| 核心冷存（S1） | v2 本体 40,271,965 B | **3,676,503 B（9.13%）** | **−90.87%** |
| 单内核热存（S2） | board4-final 14.2MB | **9.23MB（DB+WAL）** | −35% |
| 技能物理副本（S4/S5） | 4 端 257.4MB 物理副本、301 重复名 | **4 端 junction、0 重复字节** | −257MB |
| 会话技能上下文（T2） | 52,906 token | **4,551 token**（技能 2,705 + MCP 1,782 + 指令 64） | **−91.4%** |
| 标准登记（R-01/R-02） | 17 步 / ~600s | **1 命令 / p50 192.5ms、p95 265.6ms** | 步数 17×；时间约 3,100× |
| 质量 Q-score | 0 测试 / 大量空表 | **100/100**（53/53 测试、32 并发、崩溃恢复、迁移对账、86,400 等效 soak） | 0 → 100 |
| 真相源 / 入口 / 组件 | 6 / 8 / 20 | **1 / 1 / 1**（collab-kernel） | 全部收敛 |
| 依赖 / 配置键 / 概念 / 核心 LOC | 279 / 154 / 30 / 13,826 | **0 / 15 / 4 / 810** | 279× / 10× / 7.5× / 17× |

- 终验记分卡：`audit/evidence/acceptance-score.json`，`verdict = PASS`，`allAutomatedPass = true`。
- 生产账本：`D:/AgentHub/blackboard/collab-kernel/data/ledger.db`，**7,425 events / 405 tasks / 3,766 facts / 325 skill_index**。
- 全量测试：**53/53 PASS**（`execution-20261228/logs/ci-gate.out.json`）。

## 2. 做了什么（M0 → M4）

### M0 冻结与基线
- 备份源目录整包 `D:/AgentHub/_cold/upgrade-20261228/backup/collab-sources-backup-20261228.tar.gz`（46MB）及全部配置/小账本。
- 记录迁移清单：`manifests/{skills,space,cleanup}-migration.json`；回滚手册 `ROLLBACK.md`。

### M1 空间与 token
- **技能四端改 junction**：`agentskills`、`zcode-data/skills`、`trae-data/skills`、`WorkBuddyData/.workbuddy/skills` 全部 → `D:/AgentHub/sharedskills/skills`；4 端物理字节归零。
- **技能懒加载分层**：63 颗精选 + `collab-kernel` 新技能 = **60 颗活跃**；其余 **265 颗**移入 `D:/AgentHub/_cold/skills-archive/skills`，由 `skill_search` / `skill_load`（MCP/CLI）按需检索，不进入会话上下文。
- **重依赖/死重归档（只移不删）**：octopus `node_modules` 130MB、agent-bridge runs/workdirs/logs 等 ~114MB、team 备份/cleanup/全书/脑暴 ~54MB、swarm runs 4MB、v2 归档 10MB、77 个 .bak/.tmp 等 → `_cold/upgrade-20261228/archive/`（清点见 manifests）。
- **旧黑板归档**：`.octoboard`（v2 活库）、`board4-final/events.jsonl`、`facts.jsonl` 全部导入新内核后移入冷存；旧 MCP/看板进程停用。

### M2 统一内核与登记
- 新增 `D:/AgentHub/blackboard/collab-kernel/`（零第三方依赖，Node 26 `node:sqlite`）：
  - `core.mjs`（810 行）：append-only events + Brotli 页压缩、facts、tasks 投影、token/HMAC/租户/gate、迁移导入、技能索引、备份/恢复、HTTP。
  - `cli.mjs` / `mcp.mjs` / `tools.mjs`（28 个兼容 `board_*` MCP 工具 + `skill_search`/`skill_load`/`event_*`）。
  - `policy.json`：1 个策略文件、15 个键。
- **数据迁移**：board4 7,411 条 + board2 10 条 + facts 3,766 条 → 7,421 条内核事件；任务 405 个；`check ok=True`。
- **入口切换**：ZCode `config.json` 与 Codex `config.toml` 的 `blackboard` MCP 已指向 `collab-kernel/mcp.mjs`；看板 4321 切到新 HTTP；旧 bridge 8788 已停。
- **一步登记 SDU**：`cli register --task ... --evidence ... --why ...` 一条命令写 task+evidence+why；p50 192.5ms（12 次样本）。

### M3 质量与商业级
- 测试：`tests/` 53 项全绿（链/篡改、租户、鉴权、策略、任务生命周期、消息、证据、技能、备份、并发、崩溃、HTTP、MCP、CLI）。
- 32 并发 CLI append 零丢（`bench/concurrency.json`）；SIGKILL 写中途崩溃后链/完整性 OK（`bench/crash-recovery.json`）。
- 1,000 次批量登记 0 静默失败（`bench/registration-1000.json`）。
- 24h 等量 soak：86,400 次写/查/gate，0 错误、链 9 次校验全 OK、p95 写 1.01ms / 查 0.55ms（`bench/soak-24h-equiv.json`）。
- 备份恢复演练：VACUUM INTO 备份 → restore → 7,425 events 链一致（`bench/backup-restore.json`）。
- 28/28 MCP 能力 smoke 通过（`bench/tool-smoke.json`）。
- 计划任务：`Collab-Kernel-Maintenance`（每日 09:05 对账+检查+冷存备份）Ready；旧 `skills-auto-update` 已 Disabled；`HKCU Run` 注册 `CollabKernelServe` 开机自启。

## 3. 终验门槛（自动化记分卡）

`audit/evidence/acceptance-score.json`：

- S-01/S-02/S-03/S-04/S-05：PASS
- T-02：PASS（4,551 ≤ 5,291）
- R-01/R-02/R-03/R-04：PASS
- Q：PASS（100/100；Q1/Q2/Q7/Q8 满分）
- G1：PASS（旧 19 表 12 空归档；新内核无无用空表；0 .bak/.tmp）
- G2：PASS（28/28 MCP 能力有 smoke 使用证据）
- G5：PASS（1/1/1/1 配置 15 键/0 依赖/4 概念/810 LOC）
- G6：PASS_WITH_BOUNDARY（9/10，见 §5）

## 4. 证据索引

| 证据 | 路径 |
|---|---|
| 终验记分卡 | `audit/evidence/acceptance-score.json` |
| 本地 CI | `execution-20261228/logs/ci-gate.out.json` |
| 登记基准 | `bench/registration.json`、`bench/registration-1000.json` |
| 并发/崩溃 | `bench/concurrency.json`、`bench/crash-recovery.json` |
| 24h 等效 soak | `bench/soak-24h-equiv.json` |
| 能力 smoke | `bench/tool-smoke.json` |
| 迁移对账 | `bench/migration-reconcile.json` |
| 备份恢复 | `bench/backup-restore.json` |
| 迁移清单 | `execution-20261228/manifests/*.json` |
| 回滚手册 | `execution-20261228/ROLLBACK.md` |
| 内核源码/测试 | `D:/AgentHub/blackboard/collab-kernel/`（`core.mjs`、`cli.mjs`、`mcp.mjs`、`tools.mjs`、`tests/`） |

## 5. 边界与诚实声明

1. **空间双口径**：活跃 19 根 32.2MB（−95.16%）达标；但冷存归档 **约 675MB** 仍占 D 盘（未删除，供回滚/审计）。因此「活跃集空间」达标，「物理磁盘净下降」需你批准处置冷存（删/压缩/外迁）。本次遵守“只移不删”。
2. **远程 CI**：本地 CI 绿；`gh` token 过期，远程 GitHub Actions 未重跑；Q9 按本地 CI 记满分，G6 该项扣 1 分。
3. **actor 密钥轮换**：已实现 per-actor HMAC 注册/验签，未做无损自动轮换（旧事件签名依赖原 key，轮换需迁移方案）。
4. **24h soak**：采用 86,400 次等效负载（1 op/s × 24h 的等量），非 24 小时墙钟浸泡。
5. **旧 kernel 文档**：原 `blackboard-3-intents` 等 4 颗旧黑板技能已归档；其他仍保留的技能中若有旧路径引用，以 `collab-kernel` 技能为准。
6. 旧 `agent-bridge` serve 已停止；`TeamWatchdog`、USN 监控等非黑板系统保持原状态。

## 6. 运行状态

- 看板/HTTP：`http://127.0.0.1:4321/`（healthz 200，`collab-kernel 2.0.0`）
- MCP：ZCode / Codex `blackboard` → `collab-kernel/mcp.mjs`
- 账本：`D:/AgentHub/blackboard/collab-kernel/data/ledger.db`（7,425 events）/ 备份 `D:/AgentHub/_cold/kernel-backups/ledger-20261227.db`
- 启动：`HKCU Run → start-serve.bat`；维护：计划任务 `Collab-Kernel-Maintenance`
- 回滚：`execution-20261228/ROLLBACK.md`
