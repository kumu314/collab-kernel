# 第二轮任务板（2026-12-28，柯木「同意，定下任务然后开工」）

> **执行状态（15:50）**：T1 ✅（物理 53.32MiB=8.41%，-91.59%）；T2 ✅（default-deny + dashboard 只读 + 4 authz 测试，60/60）；T3a ✅（密钥轮换 + 2 测试）；T3b ▶️ 第 1/7 天（`slo-history.jsonl`）；T3c ✅（私有仓 `kumu314/collab-kernel`，GitHub Actions run 52250641991 success，60/60）；T4 ✅（485 文件/489 chunks 导入，幂等，原文件保留）。证据：`execution-20261228/logs/round2-verification-20261228.txt`、`audit/evidence/acceptance-score.json`、`FINAL-REPORT-20261228.md`。E1/E2 进度见 `TASKS-20261228-ENTERPRISE.md`。

> 纪律：一项一项做；每项先立验收标准，验收通过才进下一项（[[per-item-acceptance-discipline]]）；破坏性动作按柯木本条授权执行并在 `COLD-DISPOSAL` / `ROLLBACK` 留痕。

## T1 物理 -90%（方案 C）
- **目标**：把「活跃 19 根 + `_cold`」总物理占用压到 ≤ 63.4MiB（基线 664,872,052 B 的 10%）。
- **动作**：
  1. `skills-archive` 剩余 226 个媒体文件（14.8MB：png/jpg/gif/webp）清理并留 sha256 清单；
  2. `upgrade-20261228` 整树删除（archive tgz 226.2MiB + backup 55MiB，含旧源备份）；删除前把说明文档移出到 `_cold/`；
  3. `kernel-backups` 改为 gzip 备份（详见 maintenance 修改），只留最新 `ledger-YYYYMMDD.db.gz`；
  4. 重测总占用；更新 `COLD-DISPOSAL-20261228.md`、`ROLLBACK.md`、FINAL-REPORT。
- **验收**：`active 19 roots + _cold ≤ 63.4MiB`；`check ok`、`skills 325/60/265`、`context` 可搜归档技能；备份 gz 可解压且 integrity ok。
- **回滚边界**：旧系统文件级回滚（旧四端副本/node_modules/旧 board 归档）就此不可恢复；仅内核账本当日 gz 备份可恢复。已在 ROLLBACK 注明。

## T2 企业鉴权硬化
- **目标**：`gate()` 默认拒绝未知 actor；dashboard token 只读；token actor 绑定；补测试。
- **验收**：未知 actor append/query 被拒；dashboard 只能 query；`zcode/codex/workbuddy/...` 实测 actor 可写；全量测试（原 53 + 新增）全绿；`check` ok。
- **备注**：token 仍由本地 signing.key 签发；per-actor 密钥轮换见 T3。

## T3 运维闭环
- **T3a 密钥轮换**：`keys/<actor>.key` 轮换支持历史 key 验旧事件 + 新事件用新 key；单测覆盖。
- **T3b SLO 7 天记录**：新增每日 SLO 探针（check/chain/healthz/延迟微基准），写 `slo-history.jsonl`；今日开始记第 1 天，7 天后才算 PASS。
- **T3c 远程 CI**：`gh` token 过期，无法补跑 GitHub Actions；在报告标注 blocked，需柯木恢复凭据后补。

## T4 文档层并入账本（可逆首步）
- **目标**：`D:/AgentHub/memory`（facts 15 / procedures 33 / lessons 82 等）、`team/AGENTS.md`、team inbox/tasks 作为事件/投影导入内核（只读导入，不删文件）。
- **验收**：导入计数与源文件一致；`query` 可按 kind 检索；原文件仍在（双跑），后续切换另批。
