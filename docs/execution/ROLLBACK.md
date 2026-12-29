# 回滚手册 — 2026-12-28 黑板单内核迁移

> ⚠️ **2026-12-28 13:47 更新（T1 方案 C）**：`_cold/upgrade-20261228/`（archive tgz + backup tar + 旧端点/node_modules 等）已按柯木批准删除；本手册中引用它的旧系统文件级回滚路径**已不可用**。当前唯一可用回滚点是内核账本 gzip 备份 `D:/AgentHub/_cold/kernel-backups/ledger-20261228.db.gz`（解压后替换 `collab-kernel/data/ledger.db`）；索引可从 `sharedskills/skills` 与 `_cold/skills-archive` 重建。详见 `_cold/COLD-DISPOSAL-20261228.md`。

> 原则：本次没有删除任何数据，所有变化都是「移动到冷存」或「新建 junction/内核」。以下命令可逐步撤销。所有冷存根目录：`D:/AgentHub/_cold/upgrade-20261228/`。

## 0. 关键备份与清单

| 资产 | 路径 |
|---|---|
| 源目录整包备份（46MB） | `D:/AgentHub/_cold/upgrade-20261228/backup/collab-sources-backup-20261228.tar.gz` |
| 配置/账本小备份 | `D:/AgentHub/_cold/upgrade-20261228/backup/{zcode-config.json,codex-config.toml,board.db,board4-events.jsonl,facts.jsonl,...}` |
| 技能迁移清单 | `D:/ZCode/黑板/协作机制重构-20261227/execution-20261228/manifests/skills-migration.json` |
| 空间清理清单 | `.../manifests/space-migration.json` |
| 杂项清理清单 | `.../manifests/cleanup-migration.json` |
| 旧技能库 | `D:/AgentHub/_cold/skills-archive/skills/` |
| 旧黑板活库 | `D:/AgentHub/_cold/upgrade-20261228/archive/blackboard-v2-live/.octoboard/` |
| 旧 v4 事件库 | `D:/AgentHub/_cold/upgrade-20261228/archive/legacy-board4-final/` |

## 1. 停新内核、恢复旧 MCP 配置

```powershell
# 找到并停止 collab-kernel serve（按端口/命令行 PID）
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'collab-kernel[\\/]cli\.mjs.*serve' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Copy-Item 'D:/AgentHub/_cold/upgrade-20261228/backup/zcode-config.json' 'D:/AgentHub/zcode-data/cli/config.json' -Force
Copy-Item 'D:/AgentHub/_cold/upgrade-20261228/backup/codex-config.toml' 'D:/AgentHub/codex/config.toml' -Force
```

## 2. 恢复旧黑板活库

```powershell
New-Item -ItemType Directory -Force 'D:/AgentHub/blackboard/.octoboard' | Out-Null
Copy-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/blackboard-v2-live/.octoboard/*' 'D:/AgentHub/blackboard/.octoboard/' -Recurse -Force
# 旧 v4 事件库（可选）
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/legacy-board4-final' 'D:/AgentHub/temp/usn-monitor/board4-final' -Force
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/legacy-facts.jsonl' 'D:/AgentHub/temp/usn-monitor/facts.jsonl' -Force
```

## 3. 恢复四端技能目录（junction → 真实目录）

1. 先移除 junction（只删链接，不删目标）：

```powershell
foreach ($ep in 'D:/AgentHub/agentskills','D:/AgentHub/zcode-data/skills','D:/AgentHub/trae-data/skills','D:/WorkBuddyData/.workbuddy/skills') {
  cmd /c rmdir "$ep"    # 对 junction 只移除链接
}
```

2. 把冷存里的原端点目录搬回：

```powershell
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/endpoints/agentskills' 'D:/AgentHub/agentskills'
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/endpoints/zcode' 'D:/AgentHub/zcode-data/skills'
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/endpoints/trae' 'D:/AgentHub/trae-data/skills'
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/endpoints/workbuddy' 'D:/WorkBuddyData/.workbuddy/skills'
```

3. 把各端被收进懒加载归档的独有技能还原（若需完全字节一致）：按 `skills-migration.json` 的 `harvested_names` 从 `D:/AgentHub/_cold/skills-archive/skills/` 复制回对应端点目录。
4. 把 `D:/AgentHub/_cold/skills-archive/skills/` 中 224 颗技能移回 `D:/AgentHub/sharedskills/skills/`；归档目录里的 `collab-kernel` 可移除（移动回冷存）。

## 4. 恢复共享源与依赖

```powershell
# 旧 sharedskills/archive
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/sharedskills-archive-old' 'D:/AgentHub/sharedskills/archive'
# octopus 依赖
Move-Item 'D:/AgentHub/_cold/upgrade-20261228/archive/codex/mcp/octopus-blackboard/node_modules' 'D:/AgentHub/codex/mcp/octopus-blackboard/node_modules'
```

agent-bridge / team / swarm / v2 归档等按 `space-migration.json` 与 `cleanup-migration.json` 的 `src`/`dst` 反向 `Move-Item` 即可。

## 5. 恢复计划任务

```powershell
Enable-ScheduledTask -TaskName 'skills-auto-update'
Disable-ScheduledTask -TaskName 'Collab-Kernel-Maintenance'
```

## 6. 新内核自身回滚

- 内核目录 `D:/AgentHub/blackboard/collab-kernel` 是新增目录；不需要时整体移入冷存即可。
- 内核账本备份：`D:/AgentHub/_cold/kernel-backups/ledger-20261227.db`（VACUUM INTO，sha256 见 `execution-20261228/logs/maintenance-first.json`）。
