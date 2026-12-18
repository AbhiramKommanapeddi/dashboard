import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.js';

test('HTTP API serves health, filtered dashboard data, quality report, and UI', async (t) => {
  const { server } = createAppServer();

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.cleanRows, 240);
  assert.equal(health.services.length, 8);

  const dashRes = await fetch(
    `${baseUrl}/api/dashboard?service=search&startDate=2026-10-24&endDate=2026-10-30`
  );
  assert.equal(dashRes.status, 200);
  const dash = await dashRes.json();
  assert.equal(dash.rows.length, 7);
  assert.equal(dash.dailySeries.length, 7);
  assert.ok(dash.kpis.errorRatePct > 2.0);
  assert.ok(dash.insights.some((i) => i.service === 'search' && i.severity === 'critical'));

  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /Morning Operations Briefing/);

  const rewrittenRes = await fetch(`${baseUrl}/api/index.js?route=health`);
  assert.equal(rewrittenRes.status, 200);
  const rewrittenHealth = await rewrittenRes.json();
  assert.equal(rewrittenHealth.ok, true);
  assert.equal(rewrittenHealth.cleanRows, 240);
});
