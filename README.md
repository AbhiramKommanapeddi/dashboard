# Morning Operations Briefing — Service Usage Dashboard

A lightweight, zero-dependency Node.js API and interactive operations dashboard built for an operations lead who has ten minutes each morning to assess 30 days of telemetry across 8 services.

## Run with One Command

Requires **Node.js >= 18** (verified on Node v24.14.0). No `npm install` needed.

```bash
npm start
```

Then open [http://localhost:3000](http://localhost:3000). (Set `PORT=4000 npm start` to use a different port.)

## Run Tests

```bash
npm test
```

Runs unit tests for data cleaning/anomaly repair and integration tests for the HTTP API (`node --test test/*.test.js`).

## Rough Edges Found & How They Were Handled

Inspecting [`data/service-usage.json`](data/service-usage.json) (241 raw rows spanning `2026-10-01` to `2026-10-30`) uncovered six data quality issues, all handled deterministically in [`src/dataCleaner.js`](src/dataCleaner.js) and surfaced in the UI's **Data Hygiene** drawer (`/api/quality`):

1. **Exact duplicate row (`2026-10-12`, `payments-api`)**: Appeared twice identically (`92,895` requests, `$92.04`). Deduplicated to prevent double-counting traffic, errors, and spend (`241 -> 240` rows).
2. **Mislabeled service casing collision (`2026-10-19`, `"Payments-API"`)**: Simply lowercasing `"Payments-API"` would create two conflicting `payments-api` rows on `2026-10-19` while leaving `web-gateway` missing for that day. Because the row sits in `ap-south-1` with `588,035` requests and `46 ms` p95 (matching `web-gateway`'s ~600k / ~45 ms profile rather than `payments-api`'s ~90k / ~180 ms profile), the cleaner detects the collision + missing service in the same region and attributes it to `web-gateway`, logging the repair.
3. **Negative cost (`2026-10-09`, `search`, `cost_usd: -130.28`)**: With `273,809` requests on that day, `130.28` matches `search`'s ~$0.48 per 1k requests cost rate. Normalized via `Math.abs` and flagged as `negative_cost_repaired`.
4. **Missing latency values (`p95_ms: null` on `2026-10-05` `media-resize` and `2026-10-15` `auth-api`)**: Preserved as `null` rather than coerced to `0` (which would artificially depress latency averages), excluded from `avgP95Ms` calculations, and displayed with explicit valid-reading counts (`238/240`).
5. **Out-of-order timestamps (`2026-10-25` `ledger` appearing after `2026-10-26` rows)**: Sorted chronologically by `(date, service)` before computing rolling windows or rendering time series.

## What the Page Highlights

- **Needs Attention (Automated Insights)**: Flags `search` as **Degrading** (error rate climbed from `~0.58%` baseline to `2.73%` over the last 7 days, peaking at `3.59%`, while p95 latency jumped `+315%` to `1,389 ms` on `2026-10-30`). Also flags `reports` (`~929 ms` avg p95) and top cost concentration (`web-gateway` + `search`).
- **Decision KPIs**: Overall error rate (with failed request count), average & peak p95 latency (with valid reading coverage), total spend & cost per 1M requests, and daily request volume.
- **Filters & Drill-Down**: Filter by service (dropdown or by clicking a service row), custom date range or quick `7d / 14d / 30d` windows, and free-text search across service, region, date, and hygiene flags.

## API Endpoints

- `GET /api/health` — Dataset readiness, date bounds, and service list
- `GET /api/dashboard?service=all&startDate=...&endDate=...&q=...` — Aggregated KPIs, insights, service summaries, daily chart series, and filtered rows
- `GET /api/usage` — Filtered cleaned telemetry rows
- `GET /api/services` — Per-service health & spend summaries
- `GET /api/quality` — Data hygiene stats and repair log

## One Thing I'd Change Next

Right now, health classification uses shared global thresholds (e.g., `2.0%` error rate or `+80%` p95 increase) across all 8 services. In production, a batch service like `reports` (`~929 ms` normal p95) and an edge gateway like `web-gateway` (`~45 ms` normal p95) have very different SLOs. I would replace the shared thresholds with **per-service SLO baselines** (and z-score/EWMA anomaly detection) backed by a lightweight persistent store (e.g., SQLite) so the dashboard scales past a single 30-day JSON file and preserves incident acknowledgment state across mornings.
