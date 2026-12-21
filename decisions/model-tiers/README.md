---
title: "Model tiers"
type: decision-index
status: active
date: 2026-10-07
---

| # | Decision | Status |
|---|---|---|
| 001 | Benchmark pipeline integrity — partial coverage, pricing joins, cutoff, cache TTL | done |
| 002 | BenchLM as a second axis source — evaluated and rejected (different scale) | done |
| 003 | Benchmark-set integrity review — swe_ver dropped, TB4.0, DeepSWE added, AIME/Codeforces/GPQA demoted | done |
| 004 | Cost evaluation = monthly cap only; request-rate caps carry zero cost weight | done |
| 005 | Go allowance is shared + weighted — per-model figures are solo capacity, not buckets | done |
| 006 | Implementers run Hy4 Flash (`:high`); review seats stay on DeepSeek V4.1 Flash; different labs (owner 2026-12-12) | superseded in part (009) |
| 007 | Past the Go allowance both tiers bill OpenCode Zen credit; OpenRouter for Hy4 revisited after December (owner 2026-12-14) | active |
| 008 | review-code and review-tests run DeepSeek V4.1 Flash at `low` (owner 2026-12-18) | active |
| 009 | The strongest affordable reviewer gates; a different family adds coverage (owner 2026-12-19) | active |
| 010 | Go models implement; integrators run Sol; Astra reviews the fallback route (DeepSeek implements) and risky merges, and does design (owner 2026-12-20) | active |
| 011 | Global default thinking level is `low`; seats keep their stored level, orchestrators `high` (owner 2026-12-21) | active |
