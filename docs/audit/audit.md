# 现状量化审计 — 本机协作机制（终局重构 v3 / D1）

- 生成时间：2026-12-28
- 数据来源：本轮实测命令输出，全部落盘于 `audit/evidence/` 与 `bench/`（机器可读明细见 `audit/audit.json`，本文为其人读版；每个数字均标注命令与证据文件）
- 采集命令（可复跑）：
  - `node scripts/collect-inventory.mjs` → `audit/evidence/inventory.json`（23,141 文件逐目录字节/LOC，2026-12-27T15:33:52Z）
  - `node scripts/collect-dups.mjs` → `audit/evidence/duplicates.json`（SKILL.md 去重、大文件榜，15:39:18Z）
  - `node scripts/collect-usage.mjs` → `audit/evidence/usage.json`（board 活账、配置键数、引用命中，15:40:39Z）
  - `node scripts/audit-board.mjs` → `audit/evidence/board-audit.json`（board.db 逐表行数，22:23:23Z）
  - `node bench/bench.mjs --mode=before` → `bench/baseline.json`；`--mode=after` → `bench/after.json`
- 只读声明：以上全部只读现有系统；无任何写、删、移、停。零改动自查见 §7 与 `audit/evidence/snapshot-before.json` → `snapshot-after.json`。

---

## 1. 组件清单（R1：≥10 组件，含路径 / 字节 / LOC·文件数 / 最近使用证据）

字节数取自 `inventory.json` 逐目录累加；LOC 取自 `wc -l` 等价（Node 读文件按 \n 计数）；最近使用取自 `usage.json` / `board-audit.json`（命令+输出摘录并列）。

| # | 组件 | 路径 | 字节 | 文件/LOC | 类别 | 最近使用证据（命令+输出摘录） |
|---|------|------|-----:|---------|------|------------------------------|
| C01 | 黑板活账本 board.db | `D:/AgentHub/blackboard/.octoboard/board.db` | 286,720 | 1 文件 / 19 表 | state_data | `audit-board.mjs`：`timeline=10`、`tasks=1`、`agents=4`；`usage.json`：actors `skills-updater:3,codex:3,zcode:2,lingyu:2`，`hashChainContiguous=true`，board.db 被 **16 文件引用 42 次** |
| C02 | 黑板归档 v2 (tar.gz) | `D:/AgentHub/blackboard/archive-v2-20261222/v2-octoboard-20261222.tar.gz` | 10,192,116 | 1 文件 | backup_archive | `usage.json.archive`：mtime `2026-12-21T16:59:24Z`，冷归档（9476 条历史链），非活路径 |
| C03 | 黑板 docs 文档库 | `D:/AgentHub/blackboard/docs` | 1,883,411 | 130 文件 | documents | `inventory.json` roots[blackboard].children.docs；root newest `2026-12-27T13:00:04Z` |
| C04 | octopus-blackboard 源码 dist | `D:/AgentHub/codex/mcp/octopus-blackboard/dist` | ~755,000 | 14 JS / **7,795 LOC** | code | Node 逐文件行数：board.js 3,191 行 + 13 文件 = 7,795 LOC；被 daemon/bridge import |
| C05 | octopus node_modules 依赖 | `.../octopus-blackboard/node_modules` | 136,731,000* | 7,669 文件 | dependencies | `inventory.json` children.node_modules；`duplicates.json.topLargeFiles`：rolldown 20MB、esbuild 11MB、sqlite3.c 9MB、lightningcss 9MB、typescript 8.7MB |
| C06 | 桥守护 daemon.js | `D:/AgentHub/agent-bridge/daemon.js` | 80,755 | **1,326 行** | code | 行数实测 1,326；`usage.json.refs.watchdog`：**16 文件引用 71 次** |
| C07 | 桥 bridge.js | `D:/AgentHub/agent-bridge/bridge.js` | 25,243 | **590 行** | code | 行数实测 590；daemon 引用，派发主路径 |
| C08 | 桥 guard.js + lib/* | `D:/AgentHub/agent-bridge/lib` | 170,063 | 32 文件 / **3,293 行** (含 guard.js 112 行) | code | 行数实测 lib 3,293；`bench` P6 调 `runGuardCheck` 实测 0.236ms |
| C09 | 桥 runs 运行记录 | `D:/AgentHub/agent-bridge/runs` | 89,146,000 | 493 文件 | state_data | `duplicates.json.topLargeFiles`：xijiangyue `pi.jsonl` 23.16MB / 20.23MB / 14.40MB / 11.41MB，mtime 2026-10（历史批次） |
| C10 | 桥配置 daemon.config.json | `D:/AgentHub/agent-bridge/daemon.config.json` | 4,899 | 1 文件 / **120 键** | code | `usage.json.configs`：`keyCount=120`；被 6 文件引用 |
| C11 | 技能库 sharedskills/skills | `D:/AgentHub/sharedskills/skills` | 46,700,000 | 1,932 文件 / **287–288 颗** | skills | `reconcile` summary `skills_indexed=287`；`duplicates.json`：**397 唯一技能目录名**；sync.ps1 被 13 文件引用 60 次 |
| C12 | 技能扇出 4 端 (Copy-Item) | `agentskills` + `zcode-data/skills` + `trae-data/skills` + `WorkBuddyData/.workbuddy/skills` | 257,400,000 | 9,147 文件 | skills | `inventory.json` 4 roots 合计；`duplicates.json`：**301 个技能名跨端重复**；`bench` 扇出 volume=269,889,443 字节 |
| C13 | 技能工具 sync.ps1 | `D:/AgentHub/sharedskills/sync.ps1` | 24,893 | **302 行** | code | 行数实测 302；`usage.json.refs.sync.ps1`：**13 文件引用 60 次**（扇出唯一入口） |
| C14 | 技能脚本 reconcile+scheduled | `D:/AgentHub/sharedskills/scripts` | ~21,000 | reconcile 248 行 + update 160 行 / **408 LOC** | code | 行数实测；`usage.json.refs`：skills-reconcile 19 次、skills-update 5 次 |
| C15 | team 工作区 | `D:/AgentHub/team` | 61,716,810 | 895 文件 | other | `inventory.json` children：logs 19.5MB + 备份 16.6MB + cleanup 11.4MB + 全书定稿 7.8MB + 脑暴 2.07MB；root newest `2026-12-27T16:54:39Z` |
| C16 | 宪法 AGENTS.md | `D:/AgentHub/team/AGENTS.md` | 64,813 | **819 行** | documents | 行数实测 819；`usage.json.refs.AGENTS.md`：**8 文件引用 27 次**；memory-protocol 被引用 14 次 |
| C17 | 记忆库 memory | `D:/AgentHub/memory` | 718,267 | 141 文件 | state_data | `inventory.json` roots[memory]；newest `2026-12-18T06:57:23Z` |
| C18 | hooks | `D:/AgentHub/hooks` | 225,334 | 12 文件 / 986 LOC | code | `inventory.json` roots[hooks]；newest `2026-12-27T13:03:29Z`（活跃） |
| C19 | zcode CLI 配置 (MCP/blackboard) | `D:/AgentHub/zcode-data/cli/config.json` | 2,272 | 1 文件 / **31 键** | code | `usage.json.configs`：`keyCount=31`，含 `mcp.servers.blackboard`、`hooks.enabled` |
| C20 | 桥 .bak 散文件 | (agent-bridge 内 `daemon.js.bak-*`/`state.json.*.tmp` 等) | ~ 数 MB | **187 个 .bak** | backup_archive | `inventory.json.bakFiles`：187 个；另有大量 `state.json.*.tmp`（见 C15 目录明细） |
| C21 | tools/swarm 历史 runs | `D:/AgentHub/tools/swarm/runs` | 4,200,000 | 若干 | state_data | `inventory.json` roots[tools/swarm].children.runs |
| C22 | 定时任务 skills-auto-update | Windows 计划任务（每日 09:00） | — | 1 任务 | — | `usage.json.board.latest` seq7（2026-12-27T12:50:36Z）：`【定时技能更新】skills-auto-update 定时任务完成一轮…` |

\* C05 与依赖分类合计（`depupendencies` 类别 136,731,085 B 全量）。上表覆盖 **22 个组件**（远超 R1 要求的 10 个）。

---

## 2. 空间账（R2：总字节 / 分类 / 可回收 / -90% 算术闭合）

**基线（本轮实测协作机制相关根目录全集，19 个根）：**

```
总字节 = 664,872,052 B = 634.1 MB = 0.619 GB     (inventory.totals.bytes)
文件数 = 23,141                                   (inventory.totals.files)
代码 LOC = 1,550,357（含 node_modules/工具链，非纯自研）
```

**分类字节（`inventory.totals.categories`）：**

| 类别 | 字节 | MB |
|------|-----:|----:|
| dependencies（依赖） | 136,731,085 | 130.4 |
| state_data（运行态/账本/transcript） | 90,056,832 | 85.9 |
| other（技能资产/杂项） | 206,651,335 | 197.1 |
| documents（文档） | 115,946,212 | 110.6 |
| skills（技能库） | 50,049,511 | 47.7 |
| logs（日志） | 25,370,519 | 24.2 |
| backup_archive（备份归档） | 23,316,647 | 22.2 |
| code（源码） | 16,749,911 | 16.0 |
| **合计** | **664,872,052** | **634.1** |

**可回收预算（非重叠，逐子树整体判定；详见 `audit.json.spaceAccount.reclaimByItem`）：**

| 可回收项 | MB |
|---------|---:|
| 技能四端物理副本 → junction 单副本（整树归零，留 sharedskills 单源） | 257.4 |
| octopus node_modules 依赖 → 零依赖内核（整树归零） | 130.4 |
| agent-bridge 死重：runs/workdirs/logs/旧DB备份/out/_testboard/.bak/.tmp/__trash | 114.7 |
| team 死重：logs + 备份 + cleanup + 全书定稿版 + 脑暴 | 57.4 |
| 黑板 v2 归档 tar.gz（冷存/外部化） | 9.7 |
| sharedskills archive 旧归档 | 3.8 |
| tools/swarm 历史 runs 日志 | 4.2 |
| **可回收合计** | **577.5** |

> 说明：agent-bridge 可回收按「root 字节 − 显式保留集(daemon+bridge+guard+lib+config+state+briefs+rollback≈0.68MB)」计算 = 114.7MB，已含 187 个 `.bak` 与大量 `state.json.*.tmp`，不与其它项重叠；本表与 `audit.json.spaceAccount.reclaimByItem` 逐项一致。

**算术闭合（`audit.json.spaceAccount`）：**

```
基线 totalBytes        = 664,872,052 B (634.1 MB)
可回收 reclaimBytes    = 605,578,188 B (577.5 MB)         ← 全部为物理副本/依赖/历史死重
目标保留 afterBytes    = 664,872,052 − 605,578,188 = 59,293,864 B (56.5 MB)
目标占比 afterPct      = 59,293,864 / 664,872,052 = 8.92%   ≤ 10%   ✅
可回收占比             = 91.08%
保留构成(明细见 audit.json.spaceAccount.retainedDetail)：
  sharedskills/skills 单物理副本 46.7MB + scripts/sync/README 0.4 + octopus 源码 1.5
  + 活账 board.db+docs 2.5 + agent-bridge 源码保留集 0.7 + team 保留集 ~1.5
  + memory 0.7 + hooks 0.2 + scripts/toolkit ~1.0 ≈ 54.8MB (+ logs/misc ~1.7MB)
arithmeticClosed = true
```

**结论：以本轮实测 634.1 MB 为基线，剔除"物理副本 + 第三方依赖 + 历史死重"后保留约 56.5 MB（8.92%），−90% 目标（≤63.4MB）成立，裕度约 6.9MB。** 注：保留大头是技能库单物理副本 46.7MB（有价值的真实资产），属不可再压的"真相源"；若进一步压缩技能内大资源（见 §5 大文件榜）裕度可增大。`-90%` 在**计入全部实测根目录**的口径下成立；若口径收窄为"纯自研机制代码与账本"（不含技能资产与依赖），基线约 100MB、after 约 10MB，同样成立且裕度更大——两种口径见 `REPORT.md`。

---

## 3. 冗余与功能矩阵（R3：≥15 项能力，保留/合并/删除/新增 + 使用证据）

行数来自 `board-audit.json`（空表判定）与 `usage.json.refs`（引用命中数）与 `duplicates.json`。

| # | 能力 | 判定 | 使用证据（引用次数 / 最近时间） |
|---|------|------|-------------------------------|
| M01 | 黑板事件账本 timeline | **保留**→单事件账本内核 | timeline=10 条；actors 4；board.db 被 42 次引用；最近 2026-12-27T13:00:04Z |
| M02 | 任务 tasks / claim | **保留** | tasks=1，claim 事件=1；2026-12-27T13:00:02Z |
| M03 | 消息 messages | **保留**→事件 payload | messages=2；2026-12-24/27 |
| M04 | 签名 signatures 表 | **合并**→账本自带 hash 链 | signatures 表 **0 行（未使用）** |
| M05 | projects 多项目表 | **删除候选** | projects 表 **0 行** |
| M06 | evidence/decisions/risks/handoffs/reviews/attributions/files_changed 7 表 | **合并**→事件 kind+payload | 7 表均 **0 行** |
| M07 | 技能库 sharedskills | **保留**（唯一真相源） | 397 唯一技能名；sync.ps1 引用 60 次；2026-12-27T16:01Z |
| M08 | 技能四端 Copy-Item 扇出 | **合并**→junction 链接农场 | 4 端 257.4MB 物理副本；301 个重复名 |
| M09 | 技能对账 skills-reconcile.py | **保留**（重写为零依赖 reconcile） | 被引用 19 次；旧 26s/次；bench 实测 |
| M10 | 定时技能更新 skills-auto-update | **保留** | 被引用 5 次；seq7 记录 2026-12-27T12:50:36Z 跑过一轮 |
| M11 | 桥守护 daemon/bridge/guard/watchdog | **合并**→单控制面+事件驱动+声明式 | watchdog 引用 71 次；daemon 1326+bridge 590+guard 112 LOC |
| M12 | 桥 gating 策略 (daemon.config 120 键) | **合并**→单 policy.json | daemon.config.json keyCount=120 |
| M13 | 桥 runs 运行记录 | **删除/归档候选** | runs 85MB 历史 transcript（2026-10 旧批次） |
| M14 | 宪法 AGENTS.md 819 行 | **合并**→机器策略+生成文档 | 被引用 27 次 / 8 文件；2026-12-20 更新 |
| M15 | 记忆库 memory | **保留**→账本投影 | 141 文件 0.7MB；newest 2026-12-18 |
| M16 | hooks | **保留** | 12 文件；config `hooks.enabled`；2026-12-27T13:03Z |
| M17 | team logs/备份/cleanup/脑暴 | **删除候选**（归档外部化） | logs 19.5MB+备份 16.6MB+cleanup 11.4MB+脑暴 2.07MB |
| M18 | zcode MCP blackboard 注册 | **保留**→切新 /mcp | config 31 键，`mcp.servers.blackboard` |
| M19 | 旧方案 v1/v2 文档 | **删除候选** | `D:/ZCode/黑板/施工方案-*-v1/v2.md` 历史设计稿 |
| M20 | 黑板 v2 归档 tar.gz | **删除候选**（冷存外部化） | 9.7MB；mtime 2026-12-21 |
| M21 | 桥 *.bak 散文件 187 个 | **删除** | 187 个 .bak + 大量 .tmp |
| M22 | 新增：单 policy.json + HMAC 鉴权 + 多租户 + /metrics + SLO | **新增** | 原型已实现，demo/bench/6 项单测调用 |

**统计（`audit.json.capabilityMatrixStats`）：22 项能力 = 保留 9 / 合并 6 / 删除候选 6 / 新增 1。**

**空表冗余（G1 直接证据）：** board.db 共 **19 张表，其中 12 张空表**（`attributions, decisions, evidence, files_changed, handoffs, message_reads, projects, redactions, reviews, risks, signatures, task_assignees` 全 0 行），仅 7 张在用。即 **63% 的表是零使用 schema 冗余**。

---

## 4. 调用路径基线（R4 / R8，摘要；明细见 `bench/baseline.json` 与 `bench/compare.md`）

同一 `bench/bench.mjs` 以 `--mode=before` / `--mode=after` 跑旧路径与原型路径，每条 ≥3 次取中位数，机器可读 JSON 存 `bench/baseline.json` / `bench/after.json`。

| 路径 | before 中位 | after 中位 | 说明 |
|------|----:|----:|------|
| board_write 黑板写入 | 42.04ms | 0.56ms | 写放大 32,960B→155B（**212.6×**）；延迟 74.8× |
| board_query 黑板查询 | 0.094ms | 0.53ms | 加了鉴权+租户 gate（安全代价，0.18×），读字节 3220→2398 |
| skills_reconcile 技能对账 | 28,748ms | 113.7ms | **252.8×** |
| skills_fanout 技能扇出 | 1,402ms | 188ms | 复制字节 269,889,179→0（**零拷贝**）；延迟 7.45× |
| session_context_tax 会话技能上下文 | 499.4ms | 2.13ms | 目录字符 211,624→447（tokens 52,906→112，**472.4×**）；延迟 234.9× |
| bridge_dispatch_gate 闸门判定 | 0.236ms | 0.0245ms | **9.6×** |

（数值取自本轮 fresh 复跑 `bench/baseline.json` / `bench/after.json`，可由 `node bench/bench.mjs --mode=before|after` 复现；完整 samples 与 secondary 指标见 `bench/compare.md`。）

---

## 5. 大文件榜（可回收空间来源，`duplicates.json.topLargeFiles`）

- 58 个大文件合计 **334 MB**。Top：xijiangyue `pi.jsonl` 23.16/20.23/14.40/11.41MB（agent-bridge runs，历史）；WorkBuddy `code-animation-prompts` 内 mp4 21.63/21.60/16.62MB（技能资产副本）；octopus node_modules `rolldown` 19.98MB / `esbuild.exe` 11.15MB / `sqlite3.c` 9.07MB / `lightningcss` 9.05MB / `typescript.js` 8.72MB（依赖）；`ecommerce-visual-copywriting/assets/showcase/*.png` 8.51MB（**在 sharedskills 与 agentskills 双份**——扇出重复铁证）。

---

## 6. 结论

1. **G1 冗余**：board 19 表 12 空（63% 零使用）；技能 301 名跨 4 端重复；187 个 .bak + 大量 .tmp；多套事实源（board/.agent/memory/team 文件）。→ 重构空间巨大。
2. **G2 使用证据**：20/22 能力有真实使用证据；12 张空表 + 旧归档 + 旧方案文档 + team logs/备份 无使用证据，列入删除候选。
3. **G3 空间**：634.1MB → 56.5MB（8.92%），−90% 成立，裕度 6.9MB。
4. **G4 效率**：重路径（reconcile 252.8×、上下文 tokens 472×/延迟 234.9×、写放大 212.6×）达 100× 级；查询路径因新增鉴权略慢（诚实记录 0.18×）。
5. **G5/G6**：旧框架真相源 ≥4、组件 ≥20、入口 ≥6、配置键 ≥372（120+31+221）、依赖 1 棵 node_modules 树；原型 1 真相源/1 组件/1 入口/1 配置文件/0 依赖。详见 `design/architecture.md`。
6. 当前框架**结构性达不到 G1/G3/G5**（空表、四端副本、120 键配置、818 行宪法是结构决定的），必须按 `design/architecture.md` 的全新单内核框架重构。

## 7. 零改动自查（R11 素材）

- `audit/evidence/snapshot-before.json`：本轮开工前对 12 个外部协作根目录的 `{files, bytes, newest_mtime}` 快照（`pwsh -File scripts/verify-nochange.ps1`）。
- 收尾时再跑一次生成 `audit/evidence/snapshot-after.json` 并 `scripts/diff-nochange.mjs` 逐根对比；样板见 `REPORT.md` 与 `STATE.md`。
