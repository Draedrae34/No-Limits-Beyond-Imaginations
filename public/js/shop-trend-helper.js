/* Shop + Trend Helper v1 — Lil Mystic, private workshop only.
 * Read-only. No live shop action happens here: no product is created,
 * repriced, published or synced from this panel. Drafts and publishing
 * still go through the Mass Products flow, which asks for confirmation.
 * Data lives in /data/shop-trend-helper.json (trend brief + design catalog).
 * Pricing rule: margin = (retail - cost) / retail. At 40% margin,
 * retail = cost / 0.60, rounded UP to the next whole dollar.
 */
(function () {
  'use strict';

  var DATA_URL = '/data/shop-trend-helper.json';

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function retailAtMargin(cost, marginPct) {
    var m = marginPct / 100;
    if (!isFinite(cost) || cost <= 0 || !isFinite(m) || m <= 0 || m >= 1) return null;
    return Math.ceil(cost / (1 - m));
  }

  function marginFor(cost, retail) {
    if (!isFinite(cost) || !isFinite(retail) || retail <= 0) return null;
    return ((retail - cost) / retail) * 100;
  }

  function renderTrends(data) {
    var host = el('shop-trend-list');
    if (!host) return;
    if (!data.trends_2026_11_30 || !data.trends_2026_11_30.length) {
      host.innerHTML = '<p class="panel-note">No trend brief loaded yet.</p>';
      return;
    }
    host.innerHTML = data.trends_2026_11_30.map(function (t) {
      var designs = (t.best_designs || []).join(', ');
      return '<div class="agent-shell" style="margin-bottom:1rem;">' +
        '<h3 style="margin-top:0;">' + esc(t.trend) + '</h3>' +
        '<p class="panel-note">' + esc(t.why_it_fits) + '</p>' +
        '<p class="panel-note">Best designs: <strong>' + esc(designs) + '</strong></p>' +
        '<p class="panel-note">Source: ' + esc(t.source) + '</p></div>';
    }).join('');
    var updated = el('shop-trend-updated');
    if (updated) updated.textContent = 'Trend brief checked ' + (data.updated || '—') + '. ' + (data.note || '');
  }

  function renderDesigns(data) {
    var host = el('shop-design-list');
    if (!host) return;
    var filter = (el('shop-design-filter') || {}).value || 'all';
    var list = (data.designs || []).filter(function (d) {
      return filter === 'all' || d.type === filter;
    });
    host.innerHTML = list.map(function (d) {
      return '<div class="agent-shell" style="margin-bottom:1rem;">' +
        '<h3 style="margin-top:0;">' + esc(d.id) + ' <span style="font-weight:normal;">(' + esc(d.type === 'aop' ? 'All-over print' : 'Front print') + ')</span></h3>' +
        '<p class="panel-note">' + esc(d.note || '') + '</p>' +
        '<p class="panel-note">Best on: <strong>' + esc((d.best_products || []).join(', ')) + '</strong></p>' +
        '<p class="panel-note">Spelling: ' + esc(d.spelling || '') + '</p>' +
        '<p class="panel-note">Print file: ' + esc(d.file || '') + '</p></div>';
    }).join('') || '<p class="panel-note">No designs match that filter.</p>';
  }

  function renderChecklist(data) {
    var host = el('shop-checklist');
    if (!host) return;
    host.innerHTML = (data.go_live_checklist || []).map(function (item) {
      return '<label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;">' +
        '<input type="checkbox" class="shop-check-item"> <span>' + esc(item) + '</span></label>';
    }).join('');
  }

  function renderPricing(data) {
    var host = el('shop-pricing-examples');
    if (!host) return;
    var p = data.pricing || {};
    var costs = p.example_costs_usd || {};
    var rows = Object.keys(costs).map(function (k) {
      var cost = costs[k];
      var retail = retailAtMargin(cost, 40);
      return '<tr><td>' + esc(k) + '</td><td>$' + cost.toFixed(2) + '</td><td>$' + retail + '.00</td></tr>';
    }).join('');
    host.innerHTML = '<p class="panel-note">' + esc(p.rule || '') + ' ' + esc(p.rounding || '') + '</p>' +
      '<p class="panel-note">' + esc(p.float_warning || '') + '</p>' +
      '<table style="width:100%;"><thead><tr><th>Product</th><th>Example cost</th><th>Retail at 40% margin</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function bindCalculator() {
    var costEl = el('shop-price-cost');
    var retailEl = el('shop-price-retail');
    var outEl = el('shop-price-result');
    if (!costEl || !retailEl || !outEl) return;
    function calc() {
      var cost = parseFloat(costEl.value);
      var retail = parseFloat(retailEl.value);
      if (!isFinite(cost) || cost <= 0) { outEl.textContent = 'Enter a production cost first.'; return; }
      var target = retailAtMargin(cost, 40);
      var line = 'At 40% margin, charge at least $' + target + '.00 for a $' + cost.toFixed(2) + ' cost.';
      if (isFinite(retail) && retail > 0) {
        var m = marginFor(cost, retail);
        line += ' Your $' + retail.toFixed(2) + ' price is ' + m.toFixed(1) + '% margin — ' +
          (m >= 40 ? 'good, at or above 40%.' : 'too low, under 40%. Raise it to $' + target + '.00.');
      }
      line += ' Remember about $15 per order goes out to Printify first.';
      outEl.textContent = line;
    }
    costEl.addEventListener('input', calc);
    retailEl.addEventListener('input', calc);
    calc();
  }

  function load() {
    var status = el('shop-helper-status');
    fetch(DATA_URL, { credentials: 'include' })
      .then(function (r) { if (!r.ok) throw new Error('Trend brief not found (' + r.status + ')'); return r.json(); })
      .then(function (data) {
        window.__shopTrendHelper = data;
        renderTrends(data);
        renderDesigns(data);
        renderChecklist(data);
        renderPricing(data);
        bindCalculator();
        if (status) status.textContent = 'Loaded: ' + (data.designs || []).length + ' print-ready designs, trend brief ' + (data.updated || '') + '. Read-only — nothing here creates, reprices or publishes a product.';
        var filter = el('shop-design-filter');
        if (filter) filter.addEventListener('change', function () { renderDesigns(window.__shopTrendHelper); });
      })
      .catch(function (err) {
        if (status) status.textContent = 'Shop helper could not load the trend brief: ' + err.message;
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }

  // Expose the pricing math for the workshop console / tests, no side effects.
  window.shopTrendPricing = { retailAtMargin: retailAtMargin, marginFor: marginFor };
})();
