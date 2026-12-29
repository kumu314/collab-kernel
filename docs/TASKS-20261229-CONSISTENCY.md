# 协作机制一致性收口与后续排期（2026-12-29）

> 批准起点：柯木 2026-12-29「好的，那咱们就先这样做」。纪律：一项一项做，先立验收标准再动手，验收通过才进下一项。

## 技能可见性现状（已实测，先消除顾虑）

- 4 个端点没被「取消」，而是从物理副本变成 **NTFS junction → `D:\AgentHub\sharedskills\skills`**；每条 junction 链逐段验过：`agentskills`、`zcode-data/skills`、`trae-data/skills`、`.workbuddy/skills`、`C:\Users\lenovo\.agents\skills`、`.workbuddy/skills`、`.trae-cn/skills` 全部可读到同一份 **60 颗活跃技能**（含 `collab-kernel`）。
- `OpenCode` 配置 `skills: [agentskills, sharedskills/skills]`；Codex hooks 直接引用 `sharedskills/skills/...`；Qoder `~/.qoder/skills` 有 3 颗符号链接，其中 2 颗指向已归档技能（`awareness-stage-mapper`、`ecommerce-visual-copywriting`），是本次收口要修的坏链。
- 265 颗非活跃技能在 `_cold/skills-archive/skills`，通过 `skill_search` / `skill_load` 按需加载（MCP/CLI），不进会话上下文。

## 排期（按优先级与依赖排序）

| 批次 | 任务 | 验收标准 | 状态 |
|---|---|---|---|
| **P1 路标与告知** | 改 3 个 hooks（开工指针指向 `skill collab-kernel` + `policy.json`，宪法标为人类裁决判例按需读；扇出闸指向新流程：写共享源 + `cli reconcile`）；更新 `collab-kernel` 技能描述补 `/control` 与 60/265 数字 | 用 Official hooks 实测：开工信号注入新指针、扇出信号不再教跑 `sync.ps1`；技能描述无过期数字 | ✅ 已验收（实测两 hook 输出新指针；技能描述补 `/control`、OpenCode 接入） |
| **P2 Agent 接入** | OpenCode 补 `blackboard` MCP（指向 `collab-kernel/mcp.mjs`）；Qoder 补 MCP 或确认不接；修 Qoder 2 条坏链；旧桥 8788（仍 `pending:6`）与 `TeamWatchdog` 去留请柯木裁 | OpenCode 会话可调 `board_status`/`cli register`；Qoder 无断链；8788 状态有裁决 | ✅ 柯木裁「退役停用」：停 `bridge.js serve` PID 24128（8788 实测 000）、禁用 `TeamWatchdog` 与 `clayline-resume-watchdog`（均 Disabled，不删文件）；OpenCode MCP 实测 ok；Qoder 坏链已清、双配置补 `blackboard`（actor=qoder，实测 `board_status` ok）、插件闸门同步新流程；四家主力（ZCode/Codex/WorkBuddy/OpenCode）+ Qoder 全接上 |
| **P1b 动作级闸门** | `skill-fanout-pretool-gate.py` 的 CANON/DENY_REASON 同步改为 `collab-kernel` + `cli reconcile` | `py_compile` 通过；不再要求读旧正典 | ✅ 已改并编译通过 |
| **P3 宪法轻改** | 818 行 `team/AGENTS.md` 不重写：标注已机器化条目 → `policy.json`，更新过时命令/路径，保留人类裁决与判例 | 指针一致、`grep` 无旧路径命令；`wc -l` 仍在旧量级 | ✅ 顶部加机器策略升级说明 + §6.4 改为 junction/reconcile |
| **P4 Magpie 联动实测** | 真调一次 `gatewayChat`（上游 `127.0.0.1:3425/v1`、279 模型可用）→ `usage` 入账 → `/control` 可见；可选把 `swarm` 与账本连起来 | 至少 1 条真实 `usage` 事件（非 mock），链 `check ok`，`/control` 显示 token | ✅ 真调 `group/free-first` → usage 74 tokens 入账（event 7916），`/billing-report` 显示 74；发现需传 bare model id 而非 `magpie/...` |
| **P5 日常用法卡** | 3–5 条命令 + 何时该记/不必记 | 一页文档，柯木可直接照着用 | ✅ `DAILY-USE-CARD.md` |
| **P6 记忆/文件层写入切换** | memory/team 原文件只读双跑 → 收敛为内核唯一写入（需批准） | 写入全经账本、文件层不再增长 | ⏸ **柯木裁「保持双跑」**：不切写入，原文件继续由各工具写、账本按需导入 |
| **P7 7 天 SLO 复核** | `slo-history.jsonl` 连续 7 天 availability/chain/check 全 true | 2027-01-03 复核后 G6 由 9/10 → 10/10 | 到期自动（已记 day 1–3） |
| **P8 真实 OIDC IdP** | 验签层已就绪，接真实 IdP 需凭据 | — | ⏸ **柯木裁「暂不接」**：本机单用户生产级，等真要装企业应用再接 |
| **P9 自动收尾钩子** | Codex Stop `codex-closeout-note.py` 与 ZCode Stop `why-candidates.js` 从旧 board3/octopus 改为 collab-kernel；闲聊不记、30 分钟节流 | 实测含协作痕迹写入 note（codex seq 7917、zcode `[why-candidate]` seq 7919），闲聊与节流不写；`check ok` | ✅ 已验收 |

**其它协作机制是否也要重构？** 不整体推倒。账本、技能分发、维护任务已经重构；hooks、Agent 接入、宪法指针属于「一致性收口」；旧桥 8788 与 watchdog 属于「退役裁决」；memory/team 文件层属于「写入收敛」。不再开新的大架构战线。
