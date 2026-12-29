# 日常用法卡（collab-kernel · 3–5 条命令）

> 目的：让账本被高频用起来，而不是只在「建好了」时存在。所有命令在 `D:/AgentHub/blackboard/collab-kernel` 下执行（或写全路径）。

## 什么时候该记，什么时候不必记

**该记（一条 `register`，<0.2 秒）**：完成了一个有产出的任务、做了一个有依据的决定、修了一个会复发的坑、交付了文件/报告。
**不必记**：中间试探、闲聊、一次性的查询、还没落盘的想法。

## 5 条命令

```bash
cd D:/AgentHub/blackboard/collab-kernel

# 1) 开工/接续先看一眼：事件数、任务状态分布、开放任务（≤350 token）
node cli.mjs state --json

# 2) 有实质产出就一步登记：任务完成 + 证据路径 + 为什么（SDU）
node cli.mjs register --task <key> --project <项目> --title "<标题>" \
  --evidence D:/path/to/proof.txt --why "<依据/为什么算完成>" --json

# 3) 查历史 / 溯源：按类型或分类检索（例如文档层 memory.fact）
node cli.mjs query --kind doc.import --category memory.fact --limit 5 --json
node cli.mjs query --limit 20 --json

# 4) 自检（链、视图、schema、完整性）——异常时第一时间跑
node cli.mjs check --json

# 5) 看板与控制面（浏览器打开）
# http://127.0.0.1:4321/        事件/任务/链状态
# http://127.0.0.1:4321/control 用量、待审批、开放任务
```

## 自动收尾（2026-12-29 起已生效）

- **Codex Stop 钩子** `D:/AgentHub/scripts/codex-closeout-note.py`：会话结束且含协作痕迹时，自动写一条 `actor=codex` 的收尾 note 到新内核；闲聊不记、30 分钟节流。
- **ZCode Stop 钩子** `C:/Users/lenovo/.zcode/cli/hooks/why-candidates.js`：会话结束且含协作痕迹时，自动写一条 `[why-candidate]` note（保留用户原话，供之后转为 `register --why`）；闲聊不记、30 分钟节流。
- 所以「是否登记」不再完全靠提醒：**有实质协作痕迹的会话会自动留一条线索，但正式 `register`（task + evidence + why）仍建议你在有交付时手动/让 Agent 补一条，保证信号干净。**

## 常用补充

- **找技能不翻目录**：`node cli.mjs context "关键词" --k 3` 或 MCP `skill_search` / `skill_load`（60 活跃 + 265 懒加载，共 325）。
- **新装技能**：只写 `D:/AgentHub/sharedskills/skills/<name>/`，然后 `node cli.mjs reconcile`；**不要跑 `sync.ps1`**（已有退役闸 exit 2）。
- **破坏性动作**：agent 只能 `approval-request`；批准/驳回需柯木 `approval-decide --decision approved|rejected`（人工红线）。
- **日常维护自动跑**：每日 09:05 `Collab-Kernel-Maintenance`（生态更新→reconcile→check→gzip 备份→SLO），无需手动。
