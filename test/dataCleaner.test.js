import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanUsageData, loadCleanedDataset } from '../src/dataCleaner.js';
import { computeKpis, detectInsights, filterUsageRows } from '../src/analytics.js';

test('cleanUsageData handles duplicates, negative costs, null p95, casing, and ordering', () => {
  const sample = [
    {
      date: '2026-10-02',
      service: 'Auth-API',
      region: 'AP-SOUTH-1',
      requests: 1000,
      errors: 10,
      p95_ms: null,
      cost_usd: -12.5
    },
    {
      date: '2026-10-01',
      service: 'auth-api',
      region: 'ap-south-1',
      requests: 2000,
      errors: 20,
      p95_ms: 100,
      cost_usd: 25
    },
    {
      date: '2026-10-01',
      service: 'auth-api',
      region: 'ap-south-1',
      requests: 2000,
      errors: 20,
      p95_ms: 100,
      cost_usd: 25
    }
  ];

  const { rows, anomalies, stats } = cleanUsageData(sample);

  assert.equal(stats.rawCount, 3);
  assert.equal(stats.cleanCount, 2);
  assert.equal(stats.duplicatesRemoved, 1);
  assert.equal(stats.negativeCostsFixed, 1);
  assert.equal(stats.nullLatencyCount, 1);
  assert.equal(stats.outOfOrderFixed, true);

  // Sorted chronologically: 2026-10-01 first, 2026-10-02 second
  assert.equal(rows[0].date, '2026-10-01');
  assert.equal(rows[1].date, '2026-10-02');

  // Casing normalized, negative cost fixed, null p95 preserved (not coerced to 0)
  assert.equal(rows[1].service, 'auth-api');
  assert.equal(rows[1].region, 'ap-south-1');
  assert.equal(rows[1].cost_usd, 12.5);
  assert.equal(rows[1].p95_ms, null);
  assert.ok(anomalies.length >= 4);

  // KPI avgP95Ms must ignore null rather than averaging (100 + 0) / 2 = 50
  const kpis = computeKpis(rows);
  assert.equal(kpis.avgP95Ms, 100);
  assert.equal(kpis.p95ValidCount, 1);
  assert.equal(kpis.p95TotalCount, 2);
  assert.equal(kpis.totalCostUsd, 37.5);
});

test('loadCleanedDataset resolves all real dataset rough edges cleanly', () => {
  const { rows, stats } = loadCleanedDataset();

  assert.equal(stats.rawCount, 241);
  assert.equal(stats.cleanCount, 240);
  assert.equal(stats.duplicatesRemoved, 1);
  assert.equal(stats.negativeCostsFixed, 1);
  assert.equal(stats.nullLatencyCount, 2);
  assert.equal(stats.serviceNamesFixed, 1);
  assert.equal(stats.outOfOrderFixed, true);

  // Every service should have exactly 30 daily entries after repair
  const countsByService = new Map();
  for (const row of rows) {
    assert.ok(row.cost_usd >= 0, `Negative cost remained on ${row.date} ${row.service}`);
    countsByService.set(row.service, (countsByService.get(row.service) ?? 0) + 1);
  }
  assert.equal(countsByService.size, 8);
  for (const [svc, count] of countsByService.entries()) {
    assert.equal(count, 30, `Expected 30 rows for ${svc}, got ${count}`);
  }
});

test('filterUsageRows and detectInsights surface degrading search service', () => {
  const { rows, anomalies } = loadCleanedDataset();

  const searchRows = filterUsageRows(rows, {
    service: 'search',
    startDate: '2026-10-21',
    endDate: '2026-10-30'
  });
  assert.equal(searchRows.length, 10);

  const insights = detectInsights(rows, anomalies);
  const searchAlert = insights.find((i) => i.service === 'search' && i.severity === 'critical');
  assert.ok(searchAlert, 'Expected automated insight flagging search as degrading');
});
