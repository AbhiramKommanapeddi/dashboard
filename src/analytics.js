/**
 * Filter cleaned rows by service, date range, and free-text search query.
 *
 * @param {Array<Record<string, any>>} rows
 * @param {{ service?: string, startDate?: string, endDate?: string, q?: string }} filters
 */
export function filterUsageRows(rows, filters = {}) {
  const service = filters.service && filters.service !== 'all' ? filters.service.trim().toLowerCase() : '';
  const startDate = filters.startDate ? filters.startDate.trim() : '';
  const endDate = filters.endDate ? filters.endDate.trim() : '';
  const q = filters.q ? filters.q.trim().toLowerCase() : '';

  return rows.filter((row) => {
    if (service && row.service !== service) return false;
    if (startDate && row.date < startDate) return false;
    if (endDate && row.date > endDate) return false;
    if (q) {
      const haystack = `${row.date} ${row.service} ${row.region} ${row.data_flags.join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Compute top-line decision KPIs for a set of usage rows.
 * @param {Array<Record<string, any>>} rows
 */
export function computeKpis(rows) {
  let totalRequests = 0;
  let totalErrors = 0;
  let totalCostUsd = 0;
  let p95Sum = 0;
  let p95Count = 0;
  let maxP95Ms = null;

  for (const row of rows) {
    totalRequests += row.requests;
    totalErrors += row.errors;
    totalCostUsd += row.cost_usd;
    if (row.p95_ms !== null && row.p95_ms !== undefined) {
      p95Sum += row.p95_ms;
      p95Count++;
      if (maxP95Ms === null || row.p95_ms > maxP95Ms) {
        maxP95Ms = row.p95_ms;
      }
    }
  }

  const errorRatePct = totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(3)) : 0;
  const costPerMillionRequests =
    totalRequests > 0 ? Number(((totalCostUsd / totalRequests) * 1_000_000).toFixed(2)) : 0;
  const avgP95Ms = p95Count > 0 ? Math.round(p95Sum / p95Count) : null;

  return {
    rowCount: rows.length,
    totalRequests,
    totalErrors,
    errorRatePct,
    totalCostUsd: Number(totalCostUsd.toFixed(2)),
    costPerMillionRequests,
    avgP95Ms,
    maxP95Ms,
    p95ValidCount: p95Count,
    p95TotalCount: rows.length
  };
}

/**
 * Compute per-service summaries with recent-window trend comparison (last 7 days vs prior days).
 * @param {Array<Record<string, any>>} rows
 */
export function computeServiceSummaries(rows) {
  const byService = new Map();
  for (const row of rows) {
    if (!byService.has(row.service)) byService.set(row.service, []);
    byService.get(row.service).push(row);
  }

  const summaries = [];
  for (const [service, items] of byService.entries()) {
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
    const kpi = computeKpis(sorted);

    // Compare recent 7 days (or latter half if fewer than 10 days) against earlier baseline.
    const splitIdx = sorted.length >= 10 ? sorted.length - 7 : Math.floor(sorted.length / 2);
    const baseline = sorted.slice(0, splitIdx);
    const recent = sorted.slice(splitIdx);

    const baseKpi = computeKpis(baseline);
    const recentKpi = computeKpis(recent);

    const errorRateRatio =
      baseline.length > 0 && baseKpi.errorRatePct > 0
        ? recentKpi.errorRatePct / baseKpi.errorRatePct
        : 1;
    const errorRateDeltaPct =
      baseline.length > 0
        ? Number((recentKpi.errorRatePct - baseKpi.errorRatePct).toFixed(3))
        : 0;

    const p95DeltaPct =
      baseline.length > 0 && baseKpi.avgP95Ms && recentKpi.avgP95Ms
        ? Number((((recentKpi.avgP95Ms - baseKpi.avgP95Ms) / baseKpi.avgP95Ms) * 100).toFixed(1))
        : 0;

    let status = 'healthy';
    let statusReason = 'Error rate and latency within normal range';
    if (
      kpi.errorRatePct >= 2.0 ||
      recentKpi.errorRatePct >= 2.0 ||
      (recentKpi.errorRatePct >= 1.5 && errorRateRatio >= 1.8) ||
      (p95DeltaPct >= 80 && (recentKpi.avgP95Ms ?? 0) >= 400)
    ) {
      status = 'critical';
      statusReason = `Degrading: error rate ${baseKpi.errorRatePct.toFixed(2)}% -> ${recentKpi.errorRatePct.toFixed(2)}%, p95 ${p95DeltaPct >= 0 ? '+' : ''}${p95DeltaPct}%`;
    } else if ((kpi.avgP95Ms ?? 0) >= 750 || kpi.errorRatePct >= 1.0) {
      status = 'watch';
      statusReason =
        (kpi.avgP95Ms ?? 0) >= 750
          ? `High baseline p95 latency (${kpi.avgP95Ms}ms)`
          : `Elevated error rate (${kpi.errorRatePct.toFixed(2)}%)`;
    }

    const latest = sorted[sorted.length - 1];

    summaries.push({
      service,
      region: latest?.region ?? 'unknown',
      days: sorted.length,
      status,
      statusReason,
      totalRequests: kpi.totalRequests,
      totalErrors: kpi.totalErrors,
      errorRatePct: kpi.errorRatePct,
      recentErrorRatePct: recentKpi.errorRatePct,
      baselineErrorRatePct: baseKpi.errorRatePct,
      errorRateDeltaPct,
      avgP95Ms: kpi.avgP95Ms,
      recentAvgP95Ms: recentKpi.avgP95Ms,
      baselineAvgP95Ms: baseKpi.avgP95Ms,
      p95DeltaPct,
      latestP95Ms: latest?.p95_ms ?? null,
      latestErrorRatePct: latest?.error_rate_pct ?? 0,
      totalCostUsd: kpi.totalCostUsd,
      costPer1kRequests:
        kpi.totalRequests > 0 ? Number(((kpi.totalCostUsd / kpi.totalRequests) * 1000).toFixed(4)) : 0
    });
  }

  const rank = { critical: 0, watch: 1, healthy: 2 };
  return summaries.sort(
    (a, b) => rank[a.status] - rank[b.status] || b.totalCostUsd - a.totalCostUsd
  );
}

/**
 * Aggregate daily trend series for the active filtered rows.
 * @param {Array<Record<string, any>>} rows
 */
export function computeDailySeries(rows) {
  const byDate = new Map();
  for (const row of rows) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }

  const dates = [...byDate.keys()].sort();
  return dates.map((date) => {
    const items = byDate.get(date);
    const kpi = computeKpis(items);
    return {
      date,
      requests: kpi.totalRequests,
      errors: kpi.totalErrors,
      errorRatePct: kpi.errorRatePct,
      avgP95Ms: kpi.avgP95Ms,
      maxP95Ms: kpi.maxP95Ms,
      costUsd: kpi.totalCostUsd,
      servicesCount: items.length
    };
  });
}

/**
 * Automatically surface actionable morning-briefing insights from the dataset.
 * @param {Array<Record<string, any>>} rows
 * @param {Array<Record<string, any>>} anomalies
 */
export function detectInsights(rows, anomalies = []) {
  const insights = [];
  const summaries = computeServiceSummaries(rows);
  const totalCost = summaries.reduce((acc, s) => acc + s.totalCostUsd, 0);

  for (const svc of summaries) {
    if (svc.status === 'critical') {
      insights.push({
        id: `degrading-${svc.service}`,
        severity: 'critical',
        service: svc.service,
        title: `${svc.service} is actively degrading`,
        detail: `Last 7 days vs prior baseline: error rate jumped from ${svc.baselineErrorRatePct.toFixed(2)}% to ${svc.recentErrorRatePct.toFixed(2)}% (latest day ${svc.latestErrorRatePct.toFixed(2)}%), and p95 latency rose ${svc.p95DeltaPct >= 0 ? '+' : ''}${svc.p95DeltaPct}% (${svc.baselineAvgP95Ms}ms -> ${svc.recentAvgP95Ms}ms, latest ${svc.latestP95Ms ?? 'N/A'}ms).`,
        action: `Filter to ${svc.service} and inspect recent deployments or capacity in ${svc.region}.`
      });
    } else if (svc.status === 'watch') {
      insights.push({
        id: `watch-${svc.service}`,
        severity: 'warning',
        service: svc.service,
        title: `${svc.service} has high baseline latency`,
        detail: `Averaging ${svc.avgP95Ms}ms p95 across ${svc.days} days ($${svc.costPer1kRequests.toFixed(2)} per 1k requests) in ${svc.region}. Stable trend, not spiking, but near 1s p95.`,
        action: `Review query batching or async offload opportunities for ${svc.service}.`
      });
    }
  }

  // Highlight top cost concentration.
  const sortedByCost = [...summaries].sort((a, b) => b.totalCostUsd - a.totalCostUsd);
  if (sortedByCost.length >= 2 && totalCost > 0) {
    const topTwo = sortedByCost.slice(0, 2);
    const sharePct = (((topTwo[0].totalCostUsd + topTwo[1].totalCostUsd) / totalCost) * 100).toFixed(1);
    insights.push({
      id: 'cost-concentration',
      severity: 'info',
      service: topTwo[0].service,
      title: `${topTwo[0].service} & ${topTwo[1].service} drive ${sharePct}% of total spend`,
      detail: `${topTwo[0].service} ($${topTwo[0].totalCostUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}) and ${topTwo[1].service} ($${topTwo[1].totalCostUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}) account for $${(topTwo[0].totalCostUsd + topTwo[1].totalCostUsd).toFixed(2)} of $${totalCost.toFixed(2)}.`,
      action: `Focus FinOps optimization on these two services first.`
    });
  }

  if (anomalies.length > 0) {
    insights.push({
      id: 'data-hygiene',
      severity: 'info',
      service: null,
      title: `${anomalies.length} telemetry rough edges detected & handled`,
      detail: `Cleaned duplicates, negative cost, missing p95 values, misattributed service casing, and out-of-order timestamps before aggregation.`,
      action: `Open the Data Hygiene panel to inspect each raw-to-clean repair.`
    });
  }

  return insights;
}
