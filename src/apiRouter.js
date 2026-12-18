import { cleanUsageData, loadCleanedDataset } from './dataCleaner.js';
import {
  computeDailySeries,
  computeKpis,
  computeServiceSummaries,
  detectInsights,
  filterUsageRows
} from './analytics.js';
import defaultRawRows from '../data/service-usage.json' with { type: 'json' };

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

/**
 * Create a shared request handler for `/api/*` endpoints used by both the local
 * Node server (`server.js`) and Vercel serverless functions (`api/index.js`).
 *
 * @param {{ dataPath?: string }} [options]
 */
export function createApiRouter(options = {}) {
  const dataset = options.dataPath
    ? loadCleanedDataset(options.dataPath)
    : cleanUsageData(defaultRawRows);
  const allDates = [...new Set(dataset.rows.map((r) => r.date))].sort();
  const minDate = allDates[0] ?? '';
  const maxDate = allDates[allDates.length - 1] ?? '';
  const allServices = [...new Set(dataset.rows.map((r) => r.service))].sort();
  const allRegions = [...new Set(dataset.rows.map((r) => r.region))].sort();

  /**
   * Handle an incoming `/api/*` HTTP request.
   * Returns `true` if the request targeted `/api/*` and a response was sent; `false` otherwise.
   */
  function handleApiRequest(req, res) {
    if (!req.url) {
      sendJson(res, 400, { error: 'Missing URL' });
      return true;
    }

    const url = new URL(req.url, 'http://localhost');
    const rewrittenRoute = url.searchParams.get('route');
    const pathname = rewrittenRoute ? `/api/${rewrittenRoute.replace(/^\/+/, '')}` : url.pathname;

    if (!pathname.startsWith('/api/')) {
      return false;
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }

    const filters = {
      service: url.searchParams.get('service') || 'all',
      startDate: url.searchParams.get('startDate') || minDate,
      endDate: url.searchParams.get('endDate') || maxDate,
      q: url.searchParams.get('q') || ''
    };

    if (pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        cleanRows: dataset.rows.length,
        minDate,
        maxDate,
        services: allServices
      });
      return true;
    }

    if (pathname === '/api/quality') {
      sendJson(res, 200, {
        stats: dataset.stats,
        anomalies: dataset.anomalies
      });
      return true;
    }

    if (pathname === '/api/usage') {
      const filteredRows = filterUsageRows(dataset.rows, filters);
      sendJson(res, 200, {
        filters,
        count: filteredRows.length,
        kpis: computeKpis(filteredRows),
        rows: filteredRows
      });
      return true;
    }

    if (pathname === '/api/services') {
      const dateFiltered = filterUsageRows(dataset.rows, {
        startDate: filters.startDate,
        endDate: filters.endDate,
        q: filters.q
      });
      sendJson(res, 200, {
        filters: { startDate: filters.startDate, endDate: filters.endDate, q: filters.q },
        services: computeServiceSummaries(dateFiltered)
      });
      return true;
    }

    if (pathname === '/api/dashboard') {
      const filteredRows = filterUsageRows(dataset.rows, filters);
      const fleetRows = filterUsageRows(dataset.rows, {
        startDate: filters.startDate,
        endDate: filters.endDate,
        q: filters.q
      });

      sendJson(res, 200, {
        meta: {
          minDate,
          maxDate,
          services: allServices,
          regions: allRegions,
          totalCleanRows: dataset.rows.length
        },
        filters,
        kpis: computeKpis(filteredRows),
        serviceSummaries: computeServiceSummaries(fleetRows),
        dailySeries: computeDailySeries(filteredRows),
        insights: detectInsights(fleetRows, dataset.anomalies),
        rows: [...filteredRows].sort(
          (a, b) => b.date.localeCompare(a.date) || a.service.localeCompare(b.service)
        ),
        dataQuality: {
          stats: dataset.stats,
          anomalies: dataset.anomalies
        }
      });
      return true;
    }

    sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
    return true;
  }

  return { dataset, handleApiRequest };
}
