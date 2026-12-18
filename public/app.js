const state = {
  service: 'all',
  startDate: '',
  endDate: '',
  q: '',
  minDate: '',
  maxDate: '',
  initialized: false
};

const els = {
  datasetSubtitle: document.getElementById('dataset-subtitle'),
  hygienePillBtn: document.getElementById('toggle-hygiene-btn'),
  hygienePillText: document.getElementById('hygiene-pill-text'),
  hygieneDrawer: document.getElementById('hygiene-drawer'),
  closeHygieneBtn: document.getElementById('close-hygiene-btn'),
  hygieneSummary: document.getElementById('hygiene-summary'),
  hygieneList: document.getElementById('hygiene-list'),
  serviceFilter: document.getElementById('service-filter'),
  startDate: document.getElementById('start-date'),
  endDate: document.getElementById('end-date'),
  searchInput: document.getElementById('search-input'),
  resetBtn: document.getElementById('reset-filters-btn'),
  rangeButtons: [...document.querySelectorAll('.range-btn')],
  insightsGrid: document.getElementById('insights-grid'),
  kpiGrid: document.getElementById('kpi-grid'),
  reliabilityChart: document.getElementById('reliability-chart'),
  spendChart: document.getElementById('spend-chart'),
  reliabilitySubtitle: document.getElementById('reliability-chart-subtitle'),
  spendSubtitle: document.getElementById('spend-chart-subtitle'),
  serviceRollupScope: document.getElementById('service-rollup-scope'),
  serviceTbody: document.getElementById('service-tbody'),
  rowsCountLabel: document.getElementById('rows-count-label'),
  rowsTbody: document.getElementById('rows-tbody'),
  tooltip: document.getElementById('chart-tooltip')
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatCompact(num) {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString('en-US');
}

function formatUsd(num) {
  return `$${Number(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function fetchDashboard() {
  const params = new URLSearchParams();
  if (state.service) params.set('service', state.service);
  if (state.startDate) params.set('startDate', state.startDate);
  if (state.endDate) params.set('endDate', state.endDate);
  if (state.q) params.set('q', state.q);

  const res = await fetch(`/api/dashboard?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Dashboard request failed (${res.status})`);
  }
  return res.json();
}

function syncControls(data) {
  state.minDate = data.meta.minDate;
  state.maxDate = data.meta.maxDate;

  if (!state.initialized) {
    state.startDate = data.meta.minDate;
    state.endDate = data.meta.maxDate;

    els.serviceFilter.innerHTML = [
      `<option value="all">All Services (${data.meta.services.length})</option>`,
      ...data.meta.services.map(
        (svc) => `<option value="${escapeHtml(svc)}">${escapeHtml(svc)}</option>`
      )
    ].join('');

    els.startDate.min = data.meta.minDate;
    els.startDate.max = data.meta.maxDate;
    els.endDate.min = data.meta.minDate;
    els.endDate.max = data.meta.maxDate;
    state.initialized = true;
  }

  els.serviceFilter.value = state.service;
  els.startDate.value = state.startDate;
  els.endDate.value = state.endDate;
  els.searchInput.value = state.q;
}

function renderHeaderAndHygiene(data) {
  const { meta, dataQuality } = data;
  els.datasetSubtitle.textContent = `${meta.minDate} to ${meta.maxDate} · ${meta.services.length} services across ${meta.regions.length} regions · ${meta.totalCleanRows} clean daily records`;

  const issueCount = dataQuality.anomalies.length;
  els.hygienePillText.textContent = `Data Hygiene: ${issueCount} rough ${issueCount === 1 ? 'edge' : 'edges'} handled`;

  const s = dataQuality.stats;
  els.hygieneSummary.innerHTML = [
    `Raw rows: ${s.rawCount}`,
    `Clean rows: ${s.cleanCount}`,
    `Duplicates removed: ${s.duplicatesRemoved}`,
    `Negative costs fixed: ${s.negativeCostsFixed}`,
    `Null p95 kept null: ${s.nullLatencyCount}`,
    `Service labels repaired: ${s.serviceNamesFixed}`,
    `Sorted out-of-order: ${s.outOfOrderFixed ? 'Yes' : 'No'}`
  ]
    .map((txt) => `<span class="hygiene-stat">${escapeHtml(txt)}</span>`)
    .join('');

  els.hygieneList.innerHTML = dataQuality.anomalies
    .map((item) => `<li><strong>${escapeHtml(item.type)}</strong> — ${escapeHtml(item.message)}</li>`)
    .join('');
}

function renderInsights(data) {
  const { insights } = data;
  if (!insights.length) {
    els.insightsGrid.innerHTML = `<div class="empty-state">No automated alerts for this filter slice.</div>`;
    return;
  }

  els.insightsGrid.innerHTML = insights
    .map((item) => {
      const badgeLabel =
        item.severity === 'critical'
          ? 'Degrading'
          : item.severity === 'warning'
            ? 'Watch'
            : 'Briefing';
      const actionBtn = item.service
        ? `<button type="button" class="insight-action-btn" data-inspect-service="${escapeHtml(item.service)}">Inspect ${escapeHtml(item.service)}</button>`
        : `<button type="button" class="insight-action-btn" data-open-hygiene="true">View Hygiene Log</button>`;

      return `
        <article class="insight-card severity-${escapeHtml(item.severity)}">
          <div class="insight-head">
            <span class="badge badge-${escapeHtml(item.severity)}">${badgeLabel}</span>
            ${item.service ? `<span class="muted">${escapeHtml(item.service)}</span>` : ''}
          </div>
          <h3 class="insight-title">${escapeHtml(item.title)}</h3>
          <p class="insight-detail">${escapeHtml(item.detail)}</p>
          ${actionBtn}
        </article>
      `;
    })
    .join('');

  els.insightsGrid.querySelectorAll('[data-inspect-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const svc = btn.getAttribute('data-inspect-service');
      state.service = state.service === svc ? 'all' : svc;
      refresh();
    });
  });

  els.insightsGrid.querySelectorAll('[data-open-hygiene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.hygieneDrawer.classList.remove('hidden');
      els.hygienePillBtn.setAttribute('aria-expanded', 'true');
    });
  });
}

function renderKpis(data) {
  const { kpis } = data;
  const errAccent =
    kpis.errorRatePct >= 1.5 ? 'accent-critical' : kpis.errorRatePct >= 0.8 ? 'accent-warning' : '';
  const p95Accent =
    (kpis.avgP95Ms ?? 0) >= 600 ? 'accent-critical' : (kpis.avgP95Ms ?? 0) >= 350 ? 'accent-warning' : '';

  const p95Label = kpis.avgP95Ms !== null ? `${kpis.avgP95Ms} ms` : 'N/A';
  const p95Sub =
    kpis.avgP95Ms !== null
      ? `Peak ${kpis.maxP95Ms} ms · ${kpis.p95ValidCount}/${kpis.p95TotalCount} valid readings`
      : 'No latency readings in selection';

  const avgDailyReqs =
    data.dailySeries.length > 0 ? Math.round(kpis.totalRequests / data.dailySeries.length) : 0;

  els.kpiGrid.innerHTML = `
    <article class="kpi-card">
      <div class="kpi-label">Overall Error Rate</div>
      <div class="kpi-value ${errAccent}">${kpis.errorRatePct.toFixed(2)}%</div>
      <div class="kpi-sub">${kpis.totalErrors.toLocaleString('en-US')} failed of ${formatCompact(kpis.totalRequests)} reqs</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Avg P95 Latency</div>
      <div class="kpi-value ${p95Accent}">${p95Label}</div>
      <div class="kpi-sub">${escapeHtml(p95Sub)}</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Total Spend</div>
      <div class="kpi-value">${formatUsd(kpis.totalCostUsd)}</div>
      <div class="kpi-sub">${formatUsd(kpis.costPerMillionRequests)} per 1M requests</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Request Volume</div>
      <div class="kpi-value">${formatCompact(kpis.totalRequests)}</div>
      <div class="kpi-sub">Avg ${formatCompact(avgDailyReqs)} / day across ${data.dailySeries.length} days</div>
    </article>
  `;
}

function showTooltip(event, html) {
  els.tooltip.innerHTML = html;
  els.tooltip.classList.remove('hidden');
  const pad = 12;
  const x = Math.min(window.innerWidth - 230, event.clientX + pad);
  const y = Math.max(12, event.clientY - 40);
  els.tooltip.style.left = `${x}px`;
  els.tooltip.style.top = `${y}px`;
}

function hideTooltip() {
  els.tooltip.classList.add('hidden');
}

function renderReliabilityChart(series) {
  if (!series.length) {
    els.reliabilityChart.innerHTML = `<div class="empty-state">No data points for this filter.</div>`;
    return;
  }

  const W = 620;
  const H = 230;
  const m = { top: 18, right: 48, bottom: 30, left: 46 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  const maxErr = Math.max(1, ...series.map((d) => d.errorRatePct)) * 1.15;
  const validP95s = series.map((d) => d.avgP95Ms).filter((v) => v !== null);
  const maxP95 = Math.max(100, ...(validP95s.length ? validP95s : [100])) * 1.15;

  const xAt = (i) => m.left + (series.length === 1 ? iw / 2 : (i / (series.length - 1)) * iw);
  const yErr = (v) => m.top + ih - (v / maxErr) * ih;
  const yP95 = (v) => m.top + ih - (v / maxP95) * ih;

  const errPath = series
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yErr(d.errorRatePct).toFixed(1)}`)
    .join(' ');

  let p95Path = '';
  series.forEach((d, i) => {
    if (d.avgP95Ms === null) return;
    const prevValid = i > 0 && series[i - 1].avgP95Ms !== null;
    p95Path += `${prevValid ? 'L' : 'M'}${xAt(i).toFixed(1)},${yP95(d.avgP95Ms).toFixed(1)} `;
  });

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = m.top + ih - f * ih;
      const errTick = (maxErr * f).toFixed(1);
      const p95Tick = Math.round(maxP95 * f);
      return `
        <line x1="${m.left}" y1="${y.toFixed(1)}" x2="${W - m.right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <text x="${m.left - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#dc2626">${errTick}%</text>
        <text x="${W - m.right + 6}" y="${(y + 3).toFixed(1)}" text-anchor="start" font-size="10" fill="#7c3aed">${p95Tick}ms</text>
      `;
    })
    .join('');

  const labelStep = Math.max(1, Math.ceil(series.length / 6));
  const xLabels = series
    .map((d, i) => {
      if (i % labelStep !== 0 && i !== series.length - 1) return '';
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#64748b">${d.date.slice(5)}</text>`;
    })
    .join('');

  const hoverCols = series
    .map((d, i) => {
      const x = xAt(i);
      const colW = Math.max(10, iw / series.length);
      return `
        <circle cx="${x.toFixed(1)}" cy="${yErr(d.errorRatePct).toFixed(1)}" r="2.8" fill="#dc2626" />
        ${d.avgP95Ms !== null ? `<circle cx="${x.toFixed(1)}" cy="${yP95(d.avgP95Ms).toFixed(1)}" r="2.5" fill="#7c3aed" />` : ''}
        <rect class="chart-hit" data-idx="${i}" x="${(x - colW / 2).toFixed(1)}" y="${m.top}" width="${colW.toFixed(1)}" height="${ih}" fill="transparent" />
      `;
    })
    .join('');

  els.reliabilityChart.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily Error Rate and P95 Latency">
      ${gridLines}
      ${xLabels}
      <path d="${errPath}" fill="none" stroke="#dc2626" stroke-width="2.2" />
      <path d="${p95Path}" fill="none" stroke="#7c3aed" stroke-width="2" stroke-dasharray="5 3" />
      ${hoverCols}
    </svg>
  `;

  els.reliabilityChart.querySelectorAll('.chart-hit').forEach((rect) => {
    const d = series[Number(rect.getAttribute('data-idx'))];
    rect.addEventListener('mousemove', (e) => {
      showTooltip(
        e,
        `<strong>${escapeHtml(d.date)}</strong><br/>Error rate: ${d.errorRatePct.toFixed(2)}% (${d.errors.toLocaleString('en-US')} err)<br/>Avg P95: ${d.avgP95Ms !== null ? `${d.avgP95Ms} ms` : 'N/A (null)'}`
      );
    });
    rect.addEventListener('mouseleave', hideTooltip);
  });
}

function renderSpendChart(series) {
  if (!series.length) {
    els.spendChart.innerHTML = `<div class="empty-state">No data points for this filter.</div>`;
    return;
  }

  const W = 620;
  const H = 230;
  const m = { top: 18, right: 48, bottom: 30, left: 50 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  const maxCost = Math.max(10, ...series.map((d) => d.costUsd)) * 1.15;
  const maxReq = Math.max(100, ...series.map((d) => d.requests)) * 1.15;

  const barStep = iw / series.length;
  const barW = Math.max(4, Math.min(20, barStep * 0.65));
  const xAt = (i) => m.left + i * barStep + barStep / 2;
  const yCost = (v) => m.top + ih - (v / maxCost) * ih;
  const yReq = (v) => m.top + ih - (v / maxReq) * ih;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = m.top + ih - f * ih;
      return `
        <line x1="${m.left}" y1="${y.toFixed(1)}" x2="${W - m.right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <text x="${m.left - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#0284c7">$${Math.round(maxCost * f)}</text>
        <text x="${W - m.right + 6}" y="${(y + 3).toFixed(1)}" text-anchor="start" font-size="10" fill="#64748b">${formatCompact(Math.round(maxReq * f))}</text>
      `;
    })
    .join('');

  const bars = series
    .map((d, i) => {
      const x = xAt(i) - barW / 2;
      const y = yCost(d.costUsd);
      const h = m.top + ih - y;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2" fill="#0284c7" fill-opacity="0.78" />`;
    })
    .join('');

  const reqPath = series
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yReq(d.requests).toFixed(1)}`)
    .join(' ');

  const labelStep = Math.max(1, Math.ceil(series.length / 6));
  const xLabels = series
    .map((d, i) => {
      if (i % labelStep !== 0 && i !== series.length - 1) return '';
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#64748b">${d.date.slice(5)}</text>`;
    })
    .join('');

  const hoverCols = series
    .map((d, i) => {
      const x = xAt(i);
      return `<rect class="chart-hit" data-idx="${i}" x="${(x - barStep / 2).toFixed(1)}" y="${m.top}" width="${barStep.toFixed(1)}" height="${ih}" fill="transparent" />`;
    })
    .join('');

  els.spendChart.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily Spend and Request Volume">
      ${gridLines}
      ${bars}
      <path d="${reqPath}" fill="none" stroke="#475569" stroke-width="2" />
      ${xLabels}
      ${hoverCols}
    </svg>
  `;

  els.spendChart.querySelectorAll('.chart-hit').forEach((rect) => {
    const d = series[Number(rect.getAttribute('data-idx'))];
    rect.addEventListener('mousemove', (e) => {
      showTooltip(
        e,
        `<strong>${escapeHtml(d.date)}</strong><br/>Spend: ${formatUsd(d.costUsd)}<br/>Requests: ${d.requests.toLocaleString('en-US')}`
      );
    });
    rect.addEventListener('mouseleave', hideTooltip);
  });
}

function renderServiceTable(data) {
  const { serviceSummaries } = data;
  els.serviceRollupScope.textContent = `${state.startDate} to ${state.endDate}`;

  if (!serviceSummaries.length) {
    els.serviceTbody.innerHTML = `<tr><td colspan="10" class="empty-state">No services match the current search/date filters.</td></tr>`;
    return;
  }

  els.serviceTbody.innerHTML = serviceSummaries
    .map((svc) => {
      const selected = state.service === svc.service ? 'selected-row' : '';
      const errShiftClass =
        svc.errorRateDeltaPct >= 0.5
          ? 'delta-bad'
          : svc.errorRateDeltaPct <= -0.1
            ? 'delta-good'
            : '';
      const p95ShiftClass =
        svc.p95DeltaPct >= 40 ? 'delta-bad' : svc.p95DeltaPct <= -10 ? 'delta-good' : '';
      const errSign = svc.errorRateDeltaPct > 0 ? '+' : '';
      const p95Sign = svc.p95DeltaPct > 0 ? '+' : '';

      return `
        <tr class="${selected}" data-service="${escapeHtml(svc.service)}" title="${escapeHtml(svc.statusReason)}">
          <td class="svc-name">${escapeHtml(svc.service)}</td>
          <td><span class="badge badge-${escapeHtml(svc.status)}">${escapeHtml(svc.status)}</span></td>
          <td>${escapeHtml(svc.region)}</td>
          <td class="num">${formatCompact(svc.totalRequests)}</td>
          <td class="num">${svc.errorRatePct.toFixed(2)}%</td>
          <td class="num ${errShiftClass}">${errSign}${svc.errorRateDeltaPct.toFixed(2)} pts</td>
          <td class="num">${svc.avgP95Ms !== null ? `${svc.avgP95Ms} ms` : '—'}</td>
          <td class="num ${p95ShiftClass}">${p95Sign}${svc.p95DeltaPct.toFixed(1)}%</td>
          <td class="num">${formatUsd(svc.totalCostUsd)}</td>
          <td class="num">$${svc.costPer1kRequests.toFixed(3)}</td>
        </tr>
      `;
    })
    .join('');

  els.serviceTbody.querySelectorAll('tr[data-service]').forEach((tr) => {
    tr.addEventListener('click', () => {
      const svc = tr.getAttribute('data-service');
      state.service = state.service === svc ? 'all' : svc;
      refresh();
    });
  });
}

function renderRowsTable(data) {
  const { rows } = data;
  els.rowsCountLabel.textContent = `Showing ${rows.length} daily ${rows.length === 1 ? 'record' : 'records'} (${state.service === 'all' ? 'all services' : state.service})`;

  if (!rows.length) {
    els.rowsTbody.innerHTML = `<tr><td colspan="9" class="empty-state">No records match these filters.</td></tr>`;
    return;
  }

  els.rowsTbody.innerHTML = rows
    .map((r) => {
      const flagsHtml = r.data_flags.length
        ? r.data_flags.map((f) => `<span class="flag-chip">${escapeHtml(f)}</span>`).join('')
        : '<span class="muted">—</span>';

      return `
        <tr>
          <td>${escapeHtml(r.date)}</td>
          <td class="svc-name">${escapeHtml(r.service)}</td>
          <td>${escapeHtml(r.region)}</td>
          <td class="num">${r.requests.toLocaleString('en-US')}</td>
          <td class="num">${r.errors.toLocaleString('en-US')}</td>
          <td class="num ${r.error_rate_pct >= 2 ? 'delta-bad' : ''}">${r.error_rate_pct.toFixed(2)}%</td>
          <td class="num">${r.p95_ms !== null ? `${r.p95_ms} ms` : '<span class="flag-chip">null</span>'}</td>
          <td class="num">${formatUsd(r.cost_usd)}</td>
          <td>${flagsHtml}</td>
        </tr>
      `;
    })
    .join('');
}

function updateActiveRangeButton() {
  if (!state.maxDate || state.endDate !== state.maxDate) {
    els.rangeButtons.forEach((b) => b.classList.remove('active'));
    return;
  }
  const [y1, m1, d1] = state.startDate.split('-').map(Number);
  const [y2, m2, d2] = state.endDate.split('-').map(Number);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1;
  els.rangeButtons.forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.days) === days);
  });
}

async function refresh() {
  try {
    const data = await fetchDashboard();
    syncControls(data);
    updateActiveRangeButton();
    renderHeaderAndHygiene(data);
    renderInsights(data);
    renderKpis(data);
    const scopeText = state.service === 'all' ? 'all filtered services' : state.service;
    els.reliabilitySubtitle.textContent = `Daily error rate (%) and avg p95 latency (ms) · ${scopeText}`;
    els.spendSubtitle.textContent = `Daily cost (USD) and request volume · ${scopeText}`;
    renderReliabilityChart(data.dailySeries);
    renderSpendChart(data.dailySeries);
    renderServiceTable(data);
    renderRowsTable(data);
  } catch (err) {
    els.datasetSubtitle.textContent = `Failed to load dashboard: ${err.message}`;
  }
}

els.toggleHygieneBtn.addEventListener('click', () => {
  const isHidden = els.hygieneDrawer.classList.toggle('hidden');
  els.toggleHygieneBtn.setAttribute('aria-expanded', String(!isHidden));
});

els.closeHygieneBtn.addEventListener('click', () => {
  els.hygieneDrawer.classList.add('hidden');
  els.toggleHygieneBtn.setAttribute('aria-expanded', 'false');
});

els.serviceFilter.addEventListener('change', (e) => {
  state.service = e.target.value;
  refresh();
});

els.startDate.addEventListener('change', (e) => {
  state.startDate = e.target.value;
  if (state.endDate && state.startDate > state.endDate) {
    state.endDate = state.startDate;
  }
  refresh();
});

els.endDate.addEventListener('change', (e) => {
  state.endDate = e.target.value;
  if (state.startDate && state.endDate < state.startDate) {
    state.startDate = state.endDate;
  }
  refresh();
});

els.rangeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const days = Number(btn.dataset.days);
    if (!state.maxDate) return;
    const candidateStart = shiftIsoDate(state.maxDate, -(days - 1));
    state.startDate = candidateStart < state.minDate ? state.minDate : candidateStart;
    state.endDate = state.maxDate;
    refresh();
  });
});

let searchTimer = null;
els.searchInput.addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim();
    refresh();
  }, 160);
});

els.resetBtn.addEventListener('click', () => {
  state.service = 'all';
  state.startDate = state.minDate;
  state.endDate = state.maxDate;
  state.q = '';
  refresh();
});

refresh();
