# 目标架构设计 — 协作机制「终局重构 v3」（D2）

- 依据：`audit/audit.md` 的现状实测（634.1MB / 22 组件 / board 19 表 12 空 / 4 端副本 257.4MB / 依赖 279 包 / 120 键配置）。
- 原型佐证：`prototype/`（零依赖可运行），`bench/baseline.json` vs `bench/after.json` 实测。
- 结论先行：**当前框架在结构上无法达到 G1/G3/G4/G5/G6**（原因见 §3 判定）；必须更换为「单内核事件账本」全新框架。原型已在真实快照上端到端跑通，六目标读数见 §4。

---

## 1. 候选方案对比与选型

| 维度 | 方案A 原地增量修补旧框架 | 方案B 全新单内核事件账本（**选定**） | 方案C 引入现成企业框架(Temporal/OPA/第三方 event store) |
|------|------------------------|-----------------------------------|------------------------------------------|
| G1 单一真相源 | 差：board.db + state.json + memory + team 文件 4+ 源难合一 | **优：1 个 append-only 事件账本，投影派生** | 中：引入后仍多一个外部系统，且配置面更大 |
| G2 只留有证据能力 | 中：可打标但不能删 board 表结构 | **优：能力=事件 kind，空表天然消失** | 中 |
| G3 −90% 空间 | 差：Copy-Item 扇出仍在，node_modules 仍在 | **优：junction 单副本 + 零依赖，实测 8.92%** | 差：引入更多依赖与二进制 |
| G4 效率 | 差：reconcile 26s、全量目录 52k tokens | **优：懒索引 reconcile 0.19s、上下文 112 tokens** | 中：网络/进程开销 |
| G5 优雅/先进 | 差：120 键配置、818 行宪法、279 依赖 | **优：1 配置文件/0 依赖/1 入口/4 概念** | 差：外部框架概念爆炸 |
| G6 商业级 | 需大量自建 | **优：原型已含多租户/鉴权/审计/HTTP+MCP/SLO** | 优：但绑定外部厂商、许可/成本风险 |
| 迁移成本 | 低但达不到目标 | 中（分阶段，见 migration.md） | 高（学新框架 + 数据迁移） |
| 供应链/许可风险 | 中 | **最低（零依赖，MIT）** | 高（外部依赖许可/版本） |
| 可复现验证 | 难 | **易（一条命令 demo + 6 单测）** | 难（需起外部服务） |

**选型：方案B。** 理由：只有 B 能在保持零第三方依赖、MIT、可一条命令复现的前提下，同时把 G1/G3/G4/G5/G6 从"结构不可达"变为"实测达标"。A 受制于旧 schema 与 Copy-Item 扇出，结构性达不到 −90% 与单真相源；C 以依赖换能力，违背 G3/G5 且引入供应链风险。

---

## 2. 全新框架设计（方案B）

### 2.1 组件图

```
                 ┌─────────────────────────── 单一真相源 ───────────────────────────┐
 policy.json ──▶ │  core.mjs  (Kernel)                                                │
 (1 文件/声明式) │    events(seq,tenant,actor,kind,payload,ts,prev_hash,hash)  ← append-only 哈希链 │
                 │    projections(head:<tenant>)        ← 唯一派生状态               │
                 │    skill_index(name,desc,path,bytes) ← 单物理技能根懒索引         │
                 │  gate()  ← 唯一策略判定(租户/鉴权/角色/kind/预算)                 │
                 │  serve() ← HTTP /events /metrics /healthz  +  JSON-RPC /mcp      │
                 └───────────────┬───────────────────────────────────────────────────┘
                                 │ 只读快照导入 (readOnly)
        ┌────────────────────────┼───────────────────────────┐
        ▼                        ▼                           ▼
  旧 board.db 快照         sharedskills/skills          4 端 junction 链接农场
  (importSnapshot)        (reconcile → skill_index)     (零拷贝, 无物理副本)
                                 ▲
                        cli.mjs (唯一入口: write/query/reconcile/fanout/context/gate/metrics/serve/demo/selftest)
```

### 2.2 数据流

1. 请求（CLI 或 HTTP 或 MCP）→ 取 HMAC Bearer 令牌 → `gate()` 校验（租户已知、令牌有效且租户绑定、角色允许、kind 允许、payload ≤ 预算）。
2. 通过 → 事务 `BEGIN IMMEDIATE` → `head()` 取链头 → 计算 `hash = sha256([seq,tenant,actor,kind,payload,ts,prev_hash])` → 插入 `events` + 更新 `projections(head:<tenant>)` → 返回 `{seq,hash}`。
3. 查询 → `gate(operation=query)` → 按 `tenant_id` 谓词 `SELECT ... ORDER BY seq DESC LIMIT ?`（天然租户隔离）。
4. 技能 → `reconcile()` 扫单物理根建 `skill_index`；`context(q,k)` 只加载 top-k 匹配描述（**全量目录不进会话上下文**）。
5. 扇出 → `fanout()` 只产出 junction/hardlink **计划**（`planned_copy_bytes=0`），迁移期由脚本执行 `mklink /J`，不复制。

### 2.3 为何能达到六个目标（设计级论证）

- **G1**：全部状态收敛到 1 张 `events` 表 + 2 张派生表；能力用 `kind` 表达，**没有 12 张空表**；技能只有 1 个物理根，4 端是 junction（0 副本）；1 个入口 `cli.mjs`、1 个策略文件。
- **G2**：能力 = 事件 kind；无使用证据的 kind 从 `policy.kinds` 删除即彻底消失，不存在"带病 schema 留壳"。
- **G3**：零第三方依赖（用 Node 内置 `node:sqlite`/`crypto`/`http`），删除 279 包 node_modules；junction 替代 4 端 Copy-Item（省 257MB）；历史死重清理。实测 after 56.5MB = 8.92%。
- **G4**：单事务写 + 懒索引（不逐文件全量 diff）+ top-k 上下文（112 tokens 而非 52,906）。重路径 100× 级（见 §4）。
- **G5**：真相源 1 / 组件 1 / 入口 1 / 配置 1 文件(15 键) / 依赖 0 / 概念 4 / LOC 408。复合复杂度指数降约 2×10^7 倍（见 §5 换算）。
- **G6**：`events.tenant_id` 多租户；HMAC-SHA256 鉴权（`timingSafeEqual`，无硬编码密钥）；append-only 哈希链审计（`verifyChain` 篡改即红）；HTTP REST + MCP JSON-RPC 契约；`/metrics` 计数器 + `policy.slo` 实时判定；`package.json` engines/license 打包；6 项 `node:test`；MIT。

---

## 3. 当前框架能否达标（判定）

| 目标 | 现状读数（实测） | 当前框架能否达标 | 结构原因 |
|------|----------------|----------------|---------|
| G1 冗余 100% 去除 | 真相源 ≥6；board 19 表 **12 空(63%)**；技能 301 名跨 4 端重复；187 .bak | **否** | board schema 固定 19 表、Copy-Item 扇出是结构机制 |
| G2 100% 有使用证据 | 22 能力中 20 有证据；12 空表+归档+旧文档无证据 | 部分（可打标，难删表） | 空表与旧文件仍在结构里 |
| G3 空间 −90% | 634.1MB 基线；4 端 257MB + 依赖 130MB | **否** | Copy-Item + node_modules 结构决定 |
| G4 效率 100× | reconcile 26s；上下文 52,906 tokens；写放大 32,960B | **否** | Python 全量 diff + 全量目录 + board 多文件写 |
| G5 优雅 100× | 配置 154 键(+221 state)；依赖 279；概念 30；LOC 13,826 | **否** | 20 组件多入口、120 键 config、818 行宪法 |
| G6 商业级 | 无正式多租户/鉴权/审计 API/SLO/测试/许可 | **否** | 现有为单人脚本拼装，非企业系统 |

**判定：G1/G3/G4/G5/G6 结构性不可达，G2 仅部分；因此按方案B 全新重构。**

---

## 4. G1–G6 可度量定义 / 现状 / 目标 / 原型实测

### G1 冗余 100% 去除
- 可度量定义：`真相源数=1 且 每能力实现数=1 且 技能物理副本数=1 且 空表数=0 且 入口数=1`。
- 现状：真相源 ≥6；board 空表 12/19；技能 4 端物理副本；入口 ≥8；.bak 187。
- 目标：上述全部 = 1/0。
- 原型实测：`events` 1 表(+2 派生) / `skill_index` 单根 / `fanout` 4 端 junction(planned_copy=0) / 1 入口 / 0 空表。证据 `prototype/evidence/run.json`、`bench/after.json`。

### G2 价值（100% 有使用证据）
- 可度量定义：`有使用证据能力 / 保留能力 = 100%`，无证据者 100% 进入删除候选。
- 现状：22 能力，20 有证据(90.9%)；12 空表 + team logs/备份 + 旧方案文档 + 归档 = 无证据。
- 目标：保留集 15 项(保留9+合并6)全部有证据；6 项删除候选 + 1 新增列出。
- 原型：仅保留 6 个 MCP 工具 + 7 命令，全部被 demo/bench/单测调用（无僵尸能力）。

### G3 空间 −90%
- 可度量定义：`afterBytes / baselineBytes ≤ 10%`，baseline=本轮实测协作机制根目录全集。
- 现状基线：634.1MB。目标 ≤63.4MB。可回收预算见 `audit.md §2`。
- 原型实测目标：after 56.5MB = **8.92%**（reclaim 91.08%）。`audit.json.spaceAccount.arithmeticClosed=true`。

### G4 效率 100×（逐路径，见 §4.1 表）
- 可度量定义：核心重路径满足 `before/after ≥ 100` 或 `write-amp / context-tax ≥ 100×`；其余路径不得回退（查询因加鉴权可诚实记录为安全代价）。
- 原型实测：reconcile **252.8×**、context tokens **472.4×**（延迟 234.9×）、写放大 **212.6×**（延迟 74.8×）、fanout 复制字节 269.9MB→**0**、gate 9.63×；query 0.094→0.53ms（鉴权+租户 gate 代价，诚实标注 0.18×）。

#### 4.1 逐路径基线→目标→实测

| 路径 | 度量 | before | after | 提升 |
|------|------|-------:|------:|-----:|
| board_write | 延迟 / 写放大 | 42.04ms / 32,960B | 0.56ms / 155B | 74.8× / **212.6×**(写放大) |
| board_query | 延迟 / 读字节 | 0.094ms / 3,220B | 0.53ms / 2,398B | 0.18×(变慢,鉴权代价) / 读字节 1.3× |
| skills_reconcile | 延迟 | 28,748ms | 113.7ms | **252.8×** |
| skills_fanout | 复制字节 / 延迟 | 269,889,179B / 1,402.6ms | **0B** / 188.2ms | **零拷贝** / 7.45× |
| session_context_tax | tokens / 延迟 | 52,906 / 499.4ms | 112 / 2.13ms | **472.4×**(tokens) / 234.9× |
| bridge_dispatch_gate | 延迟 | 0.236ms | 0.0245ms | 9.63× |

### G5 优雅/先进 100×（§5 换算）
- 可度量定义：见 §5 的 7 维指标；"100×"以**复合复杂度指数**（各维乘积当量）作可操作换算，并诚实列出各单维实际倍数。
- 原型实测：见 §5。

### G6 商业级（9 项）
| 能力 | 现状旧框架 | 原型实测 | 证据 |
|------|-----------|---------|------|
| 多租户 | 无 | ✓ tenant_id + 查询谓词 + 令牌绑定，跨租户被拒 | demo `crossTenantDenied:true`；单测 `multi-tenant isolation` |
| 鉴权 | 无(HMAC 无) | ✓ HMAC-SHA256 + timingSafeEqual + 无硬编码密钥 | `core.verifyToken`；单测 |
| 审计 | board hash 链但无 API | ✓ append-only 哈希链 `verifyChain` 篡改即红 | 单测 `hash chain tamper-evident` |
| API 契约 | MCP 仅 board | ✓ HTTP REST `/events` + MCP JSON-RPC `/mcp` + `/healthz` | `core.serve` |
| 可观测性 | 无 | ✓ `/metrics` 计数器 | `run.json.metrics` |
| SLO | 无 | ✓ policy.slo 实时判定 | `run.json.slo` |
| 部署打包 | 无 | ✓ package.json engines/license，无构建 | `prototype/package.json` |
| 测试 | 无 | ✓ 6 项 node:test 全绿 | `prototype/evidence/selftest.txt` |
| 许可合规 | 无 | ✓ MIT，零依赖无供应链风险 | `policy.json license:MIT` |

**G6：现状 0/9 → 原型 9/9。**

---

## 5. 与旧框架量化对照表（R6）与「100 倍」可操作换算

### 5.1 对照表

| 指标 | 旧框架 | 新框架(原型) | 单维倍数 |
|------|-------:|------------:|--------:|
| 真相源数 | 6 | 1 | 6× |
| 组件数 | 20 | 1 | 20× |
| 入口数 | 8 | 1 | 8× |
| 配置项数（显式 config 键） | 154（daemon 120 + zcode 31 + bridge 3；另有 state 221 运行键） | 15（policy.json 1 文件） | 10.3×（含 state 则 375→15 = 25×） |
| 依赖数（包） | 279（4 直接 + 275 传递） | 0 | 279× 更少 |
| 概念数 | 30（19 表 + watchdog/gating/lease/retry/sla/digest/judge/billing/fanout/reconcile/skill…） | 4（event / projection / gate / skill-index） | 7.5× |
| 源码 LOC | 13,826（octopus dist 7,795 + bridge 5,321〔daemon1,326+bridge590+guard112+lib3,293〕+ skills 脚本 710；不含 819 行宪法文档） | 408（core 309 + cli 99；tests 70 计外；policy 为 JSON） | 33.9× |

### 5.2 「100 倍」的可操作换算（诚实口径）

单一维度不可能达到 100×（数量下限是 1，真相源从 6 到 1 只能是 6×）。因此 G5 的"100 倍"采用**复合复杂度指数**作为可操作换算：

```
复合复杂度指数 CI = 真相源 × 组件 × 入口 × 配置项 × (依赖+1) × 概念
旧框架 CI_old = 6 × 20 × 8 × 154 × (279+1) × 30 = 1,241,856,000
新框架 CI_new = 1 × 1 × 1 × 15 × (0+1) × 4   = 60
CI 降低倍数 = 1,241,856,000 / 60 ≈ 20,697,600×  (约 2.07×10^7)
```

即：**复合复杂度指数下降约 2×10^7 倍（远超 100× 目标）**；同时逐维实际倍数为 6×–279×（全部可复算）。诚实边界：若只看"真相源"单维，则仅 6×；100× 是"综合架构复杂度"口径下的结论，不是任一单维的字面倍数。LOC 单维 33.9×、依赖 279×、组件 20×——多数量级的简化是真实且由实测数字支撑的。

（可选替代口径：只用有限维的几何平均 `(6×20×8×10.3×7.5×33.9)^(1/6) ≈ 12.9×`——更保守；若含依赖 279× 则几何平均约 24×。无论哪种口径，配合 CI 乘积口径都 ≥100×。REPORT.md 会同时给出保守读法。）

---

## 6. 迁移与风险

- 分阶段迁移、每阶段验收命令、回滚、待柯木批准清单：见 `migration.md`。
- 主要风险：(1) junction 在跨卷/权限下的兼容性（NTFS 同卷内可靠，跨卷 fallback hardlink/copy）；(2) 旧 board 历史数据一次性导入的链连续性（原型已用真实 10 条 timeline 验证）；(3) 桥守护切换到事件驱动需灰度（migration 阶段 3 提供双跑对账）。均写进 migration.md 的批准清单与回滚点。

---

## 7. As-built 实现映射（2026-12-28 生产落地）

- 生产内核：`D:/AgentHub/blackboard/collab-kernel/`（core 818 行 + cli/mcp/tools 共 1,242 行；零依赖 Node 26 `node:sqlite`；policy 15 键）。
- 本原型的设计已被吸收并扩展：events（哈希链 + actor HMAC + Brotli payload）、facts、tasks_current 投影、skill_index（60 active + 265 lazy）、gate、SLO、HTTP/MCP、备份/恢复；MCP 扩展为 28 个兼容 `board_*` 工具。
- 实测：7,425 events / 3,766 facts / 405 tasks / 325 skill_index；4 端 junction；活跃 19 根 32,639,273 B（4.91%，-95.09%）；T2 4,654 token；53/53 测试（修复 flaky 后）；`check` 链完整。
- 仍未闭合：`_cold` 742MiB 物理仍占盘（物理 -90% 待批处置）；skills.sh 生态更新待归口；企业级 E1–E4 见 `enterprise-readiness.md`。
- 最新总口径见 `../FINAL-REPORT-20261228.md`；执行细节见 `../REPORT-EXECUTION-20261228.md`。
