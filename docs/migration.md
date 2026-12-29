# 分阶段迁移方案 — 协作机制「终局重构 v3」（D5 / R9）

> 本文只写「怎么迁」。所有删除/切换/停用现有机制的**破坏性动作仅列在 §3 待柯木逐项批准清单，本轮一律不执行**。当前一切现有系统保持只读、原样运行。

## 0. 原则

- 分阶段、可回滚、每阶段有可复跑验收命令；上一阶段 PASS 才进下一阶段。
- 迁移期「影子双跑」：新内核先只读旁路，与旧系统对账 0 差异后再切。
- 每阶段前 `pwsh -File scripts/verify-nochange.ps1` 建快照，阶段后对比证明该阶段改动符合预期且其它未动。
- 全程不删无备份、不跨卷依赖 junction（同卷方可，跨卷 fallback 硬链接/复制）。

## 1. 阶段总览

| 阶段 | 目标 | 破坏性 | 回滚点 |
|------|------|--------|--------|
| P0 冻结与基线 | 建 before 快照、备份 | 否 | 无 |
| P1 部署内核（旁路只读） | 新内核导入真实快照并验链 | 否 | 删新目录 |
| P2 影子双跑对账 | 新内核旁路接收，与旧 board 对账 | 否 | 停影子进程 |
| P3 桥声明式策略灰度 | 单控制面 + policy.json 灰度一个 agent | 是(灰度) | 恢复旧 config |
| P4 技能单副本 + junction | 4 端改链接农场 | 是 | 恢复 Copy-Item |
| P5 记忆/台账合并投影 | .agent/memory/team 事件化 | 是 | 保留旧目录只读 |
| P6 清理死重 | 归档/删除备份·runs·logs·旧文档 | 是 | 从归档恢复 |
| P7 入口切换 + 下线旧 MCP | 全部走新 API | 是 | 双入口并存 |
| P8 企业级收尾 | SLO/审计/CI/打包/许可 | 否 | 无 |

## 2. 各阶段步骤 + 验收命令 + 回滚

### P0 冻结与基线（无破坏）
- 步骤：跑 `scripts/verify-nochange.ps1 -Out audit/evidence/snapshot-before.json`；对 board.db 备份到交付目录外冷存。
- 验收：`pwsh -File scripts/verify-nochange.ps1 -Out audit/evidence/snapshot-after.json` 后 `node scripts/diff-nochange.mjs`（本交付已附脚本）输出 `NO-CHANGE` 或仅允许的差异项。
- 回滚：无（不写）。

### P1 部署内核（旁路只读）
- 步骤：把 `prototype/`（core.mjs/cli.mjs/policy.json）复制到新目录 `D:\AgentHub\collab-kernel\`（**待批准后才做**）；`node cli.mjs demo` 导入真实 board 快照。
- 验收命令：`node D:\AgentHub\collab-kernel\cli.mjs demo` → `ok:true, snapshot.imported=10=sourceRows, chainValid:true, headSeq=11`。
- 回滚：删除新目录即可，旧系统零改动。

### P2 影子双跑对账（无破坏）
- 步骤：新内核以只读方式旁路订阅 board 写入（通知/tail），按 timeline seq 影子追加；每日对账。
- 验收命令：`node prototype/cli.mjs query --limit=100` 的 seq 集合 == 旧 board timeline seq 集合；连续 3 日差异=0。
- 回滚：停影子读取进程。

### P3 桥声明式策略灰度（破坏性：灰度一个 agent）
- 步骤：把 `daemon.config.json` 的 120 键语义折叠为 `policy.json`（租户/角色/kind/预算/gating tokens）；先只让 1 个 agent 走新 gate，其余旧守护不动。
- 验收命令：对新旧 gate 同输入影子比对：`gate verdict 一致率 == 100%`（用 `bench` 的 `runGuardCheck` 与 `k.gate` 对同一批合成 ctx 各跑 N 次）；runs 对账差异=0。
- 回滚：把该 agent 指回旧 daemon.config.json（文件保留未改则直接切回）。

### P4 技能单副本 + junction 扇出（破坏性：改 4 端分发方式）
- 步骤：①先 `reconcile` 列出 4 端有、sharedskills 无的**独有技能**，人工并入 sharedskills（保证单源包含全集）；②把 4 端目录用 `mklink /J` 指向 `D:\AgentHub\sharedskills\skills`（同卷）。
- 验收命令：`node prototype/cli.mjs fanout` → `planned_copy_bytes=0, endpoints=4`；`node prototype/cli.mjs reconcile` → `skills_indexed=287`（各端可见 287）；磁盘 `du` 4 端合计从 257.4MB 降到 ~0（junction 不计物理）。
- 回滚：删除 junction 重建 Copy-Item（从 sharedskills 复制回去）。

### P5 记忆/台账合并投影（破坏性）
- 步骤：把 memory/profile|facts|procedures|lessons、team/inbox|tasks、.agent/ 产物以事件 kind 写入新内核，生成投影视图；旧目录保留只读。
- 验收命令：`node prototype/cli.mjs query` 能重建投影 == 旧目录内容清单（逐项计数一致）。
- 回滚：旧目录仍在，读回即可。

### P6 清理死重（破坏性：删除/归档）
- 步骤：仅执行 §3 已批准项：归档 board v2 tar.gz 到冷存、删 *.bak / state.json.*.tmp / 超期 runs>30 天 / team logs·备份·cleanup·脑暴 / 旧方案文档。
- 验收命令：`node scripts/build-audit.mjs` 后 `audit.json.spaceAccount.targetAfterPct ≤ 10`；`scripts/verify-nochange.ps1` 仅显示预期删除项。
- 回滚：从冷存归档/回收站恢复。

### P7 入口切换 + 下线旧 MCP（破坏性：停用旧入口）
- 步骤：zcode config 的 `mcp.servers.blackboard` 指向新内核 `/mcp`；Agent 全走新 CLI/API；旧 board MCP 进入只读观察期。
- 验收命令：新旧入口并存期，新入口调用量占比→100%，旧入口 0 调用连续 7 天；`/metrics` 正常。
- 回滚：config 切回旧 MCP（保留旧服务未停之前）。

### P8 企业级收尾（无破坏）
- 步骤：接 `/metrics` 到监控；`node --test prototype/tests/` 进 CI；`policy.slo` 采集；打包 `package.json engines/license`；补 SECURITY/LICENSE/迁移工具。
- 验收命令：`node --test prototype/tests/core.test.mjs` 全绿；`/metrics` 200。

## 3. 待柯木逐项批准清单（破坏性动作 — 只列，本轮绝不执行）

> 以下任一动作都会改动/停用现有系统。**在柯木对本清单逐项签字前，一律不执行**；本交付内所有原型仅旁路只读验证，未触碰下列任何一项。

- [ ] **A1** 新建 `D:\AgentHub\collab-kernel\` 部署内核（P1）。
- [ ] **A2** 将 4 个技能端点（agentskills / zcode-data\skills / trae-data\skills / WorkBuddyData\.workbuddy\skills）由 Copy-Item 物理副本改为 NTFS junction（P4）——会移动/替换现有 257.4MB 目录。
- [ ] **A3** 把 4 端独有技能合并进 sharedskills 后再合流（P4 前置）——会向 sharedskills 写入。
- [ ] **A4** 桥守护从旧 `daemon.config.json`(120 键) 切到 `policy.json` 并灰度 agent（P3）——会改变派发行为。
- [ ] **A5** 停用/改写旧 MCP `mcp.servers.blackboard`，切到新内核 `/mcp`（P7）。
- [ ] **A6** 删除 187 个 `*.bak` 与大量 `state.json.*.tmp`（P6）。
- [ ] **A7** 归档/删除黑板 v2 `archive-v2-20261222\v2-octoboard-20261222.tar.gz`（9.7MB，P6）。
- [ ] **A8** 删除 agent-bridge `runs\` 超期 transcript（85MB）与 `workdirs/out/_testboard/backup-*`（P6）。
- [ ] **A9** 删除 team `logs/备份/cleanup/全书定稿版/脑暴`（P6）。
- [ ] **A10** 删除 819 行宪法的生成物/旧方案 v1·v2 文档（P5/P6）。
- [ ] **A11** 停用/改写 Windows 计划任务 `skills-auto-update`（切到新 reconcile 入口，P7）。
- [ ] **A12** 删除 `octopus-blackboard\node_modules`（130MB，切换到零依赖内核后，P8）。
- [ ] **A13** 任何对 `board.db` 生产账本的写入切换/迁移（P2→P7 切换点）。

## 4. 迁移期风险与缓解

| 风险 | 缓解 |
|------|------|
| junction 跨卷失效 | 仅同卷；跨卷 fallback 硬链接/复制并 log |
| 独有技能在合流时丢失 | P4 前置 reconcile 差集清单 + 人工确认后才改 |
| 旧 board 历史链断裂 | P1 用真实 10 条 timeline 导入验证 `chainValid:true` 后才继续 |
| 桥派发行为漂移 | P3 灰度单 agent + 新旧 gate verdict 100% 对账 |
| 回滚不彻底 | 每阶段保留旧文件只读 + 冷存归档 + snapshot diff |
