import fs from 'node:fs';
import path from 'node:path';

/**
 * Compute median of a numeric array.
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Safely parse a finite number, returning null when missing/invalid.
 * Preserves null instead of coercing null -> 0.
 * @param {unknown} value
 * @returns {number | null}
 */
function toFiniteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Clean and normalize raw service usage telemetry rows.
 * Handles:
 *  - Whitespace/casing normalization on service & region names
 *  - Misattributed casing collisions (e.g. "Payments-API" sitting in a missing service's slot)
 *  - Exact duplicate records
 *  - Negative cost values (flipped sign)
 *  - Null/missing p95_ms latency values (kept null, never coerced to 0)
 *  - Out-of-order chronological records
 *
 * @param {Array<Record<string, unknown>>} rawRows
 * @returns {{
 *   rows: Array<{
 *     date: string,
 *     service: string,
 *     region: string,
 *     requests: number,
 *     errors: number,
 *     p95_ms: number | null,
 *     cost_usd: number,
 *     error_rate_pct: number,
 *     cost_per_1k_requests: number,
 *     data_flags: string[]
 *   }>,
 *   anomalies: Array<{
 *     type: string,
 *     severity: 'info' | 'warning',
 *     date?: string,
 *     service?: string,
 *     message: string,
 *     original?: unknown,
 *     repaired?: unknown
 *   }>,
 *   stats: {
 *     rawCount: number,
 *     cleanCount: number,
 *     duplicatesRemoved: number,
 *     nullLatencyCount: number,
 *     negativeCostsFixed: number,
 *     serviceNamesFixed: number,
 *     outOfOrderFixed: boolean
 *   }
 * }}
 */
export function cleanUsageData(rawRows) {
  if (!Array.isArray(rawRows)) {
    throw new TypeError('Expected service usage dataset to be an array');
  }

  const anomalies = [];
  let duplicatesRemoved = 0;
  let nullLatencyCount = 0;
  let negativeCostsFixed = 0;
  let serviceNamesFixed = 0;

  // Detect out-of-order input dates before sorting.
  let outOfOrderFixed = false;
  let prevDate = '';
  for (const row of rawRows) {
    if (row && typeof row.date === 'string') {
      if (prevDate && row.date < prevDate) {
        outOfOrderFixed = true;
        anomalies.push({
          type: 'out_of_order_date',
          severity: 'info',
          date: row.date,
          service: String(row.service ?? ''),
          message: `Record for ${row.date} (${row.service}) appeared after ${prevDate}; sorted chronologically.`
        });
      }
      prevDate = row.date;
    }
  }

  // First pass: sanitize fields and collect baseline service profiles for collision resolution.
  const staged = [];
  const exactSeen = new Set();

  for (let idx = 0; idx < rawRows.length; idx++) {
    const raw = rawRows[idx];
    if (!raw || typeof raw !== 'object') {
      anomalies.push({
        type: 'invalid_row',
        severity: 'warning',
        message: `Skipped malformed non-object entry at index ${idx}.`
      });
      continue;
    }

    const date = typeof raw.date === 'string' ? raw.date.trim() : '';
    const rawService = typeof raw.service === 'string' ? raw.service.trim() : '';
    const region = typeof raw.region === 'string' ? raw.region.trim().toLowerCase() : 'unknown';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !rawService) {
      anomalies.push({
        type: 'missing_required_fields',
        severity: 'warning',
        date: date || undefined,
        service: rawService || undefined,
        message: `Skipped row at index ${idx} with invalid date or missing service.`
      });
      continue;
    }

    const normalizedService = rawService.toLowerCase();
    const requests = Math.max(0, Math.round(toFiniteOrNull(raw.requests) ?? 0));
    const errors = Math.max(0, Math.round(toFiniteOrNull(raw.errors) ?? 0));
    const p95_ms = toFiniteOrNull(raw.p95_ms);
    let cost_usd = toFiniteOrNull(raw.cost_usd) ?? 0;

    const dedupKey = JSON.stringify([
      date,
      normalizedService,
      region,
      requests,
      errors,
      p95_ms,
      cost_usd
    ]);

    if (exactSeen.has(dedupKey)) {
      duplicatesRemoved++;
      anomalies.push({
        type: 'duplicate_row_removed',
        severity: 'warning',
        date,
        service: normalizedService,
        message: `Removed exact duplicate record for ${normalizedService} on ${date} (${requests.toLocaleString()} requests).`
      });
      continue;
    }
    exactSeen.add(dedupKey);

    const flags = [];

    if (cost_usd < 0) {
      const originalCost = cost_usd;
      cost_usd = Number(Math.abs(cost_usd).toFixed(2));
      negativeCostsFixed++;
      flags.push('negative_cost_repaired');
      anomalies.push({
        type: 'negative_cost_repaired',
        severity: 'warning',
        date,
        service: normalizedService,
        message: `Corrected negative cost (${originalCost}) to $${cost_usd.toFixed(2)} for ${normalizedService} on ${date}.`,
        original: originalCost,
        repaired: cost_usd
      });
    } else {
      cost_usd = Number(cost_usd.toFixed(2));
    }

    if (p95_ms === null) {
      nullLatencyCount++;
      flags.push('missing_p95');
      anomalies.push({
        type: 'missing_p95_latency',
        severity: 'info',
        date,
        service: normalizedService,
        message: `Missing p95 latency (null) for ${normalizedService} on ${date}; preserved as null and excluded from latency averages.`
      });
    }

    staged.push({
      date,
      rawService,
      service: normalizedService,
      region,
      requests,
      errors,
      p95_ms,
      cost_usd,
      flags
    });
  }

  // Build baseline medians per canonical (lowercase) service from unambiguous rows.
  const allServices = new Set(staged.map((r) => r.service));
  const byDateServices = new Map();
  const profileBuckets = new Map();

  for (const row of staged) {
    if (!byDateServices.has(row.date)) byDateServices.set(row.date, new Set());
    if (row.rawService === row.service) {
      byDateServices.get(row.date).add(row.service);
      if (!profileBuckets.has(row.service)) {
        profileBuckets.set(row.service, { requests: [], p95: [], regions: new Set() });
      }
      const bucket = profileBuckets.get(row.service);
      bucket.requests.push(row.requests);
      if (row.p95_ms !== null) bucket.p95.push(row.p95_ms);
      bucket.regions.add(row.region);
    }
  }

  // Second pass: resolve casing variants and misattributed collisions.
  const cleaned = staged.map((row) => {
    let resolvedService = row.service;

    if (row.rawService !== row.service) {
      serviceNamesFixed++;
      const presentOnDate = byDateServices.get(row.date) ?? new Set();
      const collidesWithCanonical = presentOnDate.has(row.service);
      const missingServices = [...allServices].filter((s) => !presentOnDate.has(s));

      // If normalizing casing collides with an existing row on the same date while
      // another service in the same region is missing, compare against baseline profile.
      if (collidesWithCanonical && missingServices.length > 0) {
        let bestCandidate = null;
        let bestDistance = Infinity;

        for (const candidate of missingServices) {
          const profile = profileBuckets.get(candidate);
          if (!profile) continue;
          if (profile.regions.size && !profile.regions.has(row.region)) continue;

          const medReq = median(profile.requests) || 1;
          const medP95 = median(profile.p95) || 1;
          const reqDiff = Math.abs(row.requests - medReq) / medReq;
          const p95Diff = row.p95_ms !== null ? Math.abs(row.p95_ms - medP95) / medP95 : 0;
          const distance = reqDiff + p95Diff;

          if (distance < bestDistance) {
            bestDistance = distance;
            bestCandidate = candidate;
          }
        }

        if (bestCandidate && bestDistance < 0.75) {
          resolvedService = bestCandidate;
          row.flags.push(`reassigned_from_${row.rawService}`);
          anomalies.push({
            type: 'misattributed_service_repaired',
            severity: 'warning',
            date: row.date,
            service: bestCandidate,
            message: `Row labeled "${row.rawService}" on ${row.date} collided with ${row.service} and matched ${bestCandidate}'s telemetry profile (${row.requests.toLocaleString()} reqs, ${row.p95_ms}ms p95); attributed to ${bestCandidate}.`,
            original: row.rawService,
            repaired: bestCandidate
          });
        } else {
          row.flags.push('service_casing_normalized');
          anomalies.push({
            type: 'service_casing_normalized',
            severity: 'info',
            date: row.date,
            service: resolvedService,
            message: `Normalized service name "${row.rawService}" to "${resolvedService}" on ${row.date}.`,
            original: row.rawService,
            repaired: resolvedService
          });
        }
      } else {
        row.flags.push('service_casing_normalized');
        anomalies.push({
          type: 'service_casing_normalized',
          severity: 'info',
          date: row.date,
          service: resolvedService,
          message: `Normalized service name "${row.rawService}" to "${resolvedService}" on ${row.date}.`,
          original: row.rawService,
          repaired: resolvedService
        });
      }
    }

    const error_rate_pct =
      row.requests > 0 ? Number(((row.errors / row.requests) * 100).toFixed(3)) : 0;
    const cost_per_1k_requests =
      row.requests > 0 ? Number(((row.cost_usd / row.requests) * 1000).toFixed(4)) : 0;

    return {
      date: row.date,
      service: resolvedService,
      region: row.region,
      requests: row.requests,
      errors: row.errors,
      p95_ms: row.p95_ms,
      cost_usd: row.cost_usd,
      error_rate_pct,
      cost_per_1k_requests,
      data_flags: row.flags
    };
  });

  // Sort chronologically, then by service name for deterministic output.
  cleaned.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));

  return {
    rows: cleaned,
    anomalies,
    stats: {
      rawCount: rawRows.length,
      cleanCount: cleaned.length,
      duplicatesRemoved,
      nullLatencyCount,
      negativeCostsFixed,
      serviceNamesFixed,
      outOfOrderFixed
    }
  };
}

/**
 * Load and clean dataset from disk.
 * @param {string} [filePath]
 */
export function loadCleanedDataset(filePath = path.resolve(process.cwd(), 'data', 'service-usage.json')) {
  const rawText = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(rawText);
  return cleanUsageData(parsed);
}
