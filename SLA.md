# collab-kernel SLA / Support (E4-05)

- Service: local single-node collaboration ledger (`collab-kernel`, HTTP :4321, MCP stdio, CLI).
- Availability target: **99.9%** monthly for the local HTTP endpoint (policy.slo.availability).
- Latency targets: write p95 ≤ 5ms, query p95 ≤ 10ms, gate p95 ≤ 1ms (policy.slo).
- Audit: every state change is an append-only, hash-chained event; `cli check` verifies chain + views + sqlite integrity.

## RPO / RTO
- RPO: ≤ 24h (daily gzip backup `ledger-YYYYMMDD.db.gz`, last 2 kept; `scripts/restore-drill.mjs` verifies restore + chain).
- RTO: < 5 min (gunzip backup → replace `data/ledger.db` + restore `keys/` → `cli check` → restart service).
- Restore drill: run `node scripts/restore-drill.mjs` (ok=true, lag reported); record in `restore-drill.last.json`.

## Support / escalation
- P0 (data loss / chain broken / service down): stop writes, run `cli check`, restore from latest verified gz backup, notify owner (kumu).
- P1 (MCP/CLI error, quota/rate limit, model gateway upstream failure): inspect `/metrics`, `slo-history.jsonl`, `maintenance.last.json`; restart service if needed.
- P2 (feature request / docs): open task on the ledger (`board_task_define` / `cli register`).
- Human red line: approvals for destructive/outward actions require an admin-role human (`kumu`); agents may only request (`approval-request`), never auto-approve.

## Weekly / daily operations
- Daily 09:05: `Collab-Kernel-Maintenance` (ecosystem update → reconcile → check → gzip backup → SLO daily record → backup retention keep 2).
- Weekly: run `node scripts/export-worm.mjs` (read-only audit export + manifest) and `node scripts/evidence-pack.mjs` (SOC2-style evidence pack).
- 7-day SLO verification: `slo-history.jsonl` must show 7 consecutive days with availability/chain/check true (started 2026-12-28; due 2027-01-03).
