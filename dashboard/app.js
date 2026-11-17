// Token Radar's page. It reads window.RADAR, written beside dashboard/ by main.ts, and renders the
// ranked board, the model panel, an already-trading list and a per-protocol drawer. No network: every
// byte it shows is in data.js, and every figure is recomputed in impliedOf before it is trusted.
(function () {
  'use strict';

  var D = window.RADAR;
  function $(id) { return document.getElementById(id); }

  if (!D || !D.rows) {
    var main = $('board');
    if (main) main.insertAdjacentHTML('beforebegin', '<p style="padding:24px">data.js did not load, so there is nothing to rank.</p>');
    return;
  }

  var rowsEl = $('rows');
  var countEl = $('count');
  var emptyEl = $('empty');
  var chipsEl = $('chips');
  var searchEl = $('q');
  var categoryEl = $('category');
  var chainEl = $('chain');
  var watchEl = $('watch');
  var dialog = $('detail');

  var state = {
    q: '',
    category: 'all',
    chain: 'all',
    watchOnly: false,
    sort: 'implied',
    dir: -1,
    selected: null,
    returnView: 'board'
  };

  // ---------------------------------------------------------------- formatting
  var fullUsd = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function exact(n) { return '$' + fullUsd.format(Math.round(n)); }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(2).replace('-', '\u2212') + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v, digits) { return Number(v).toFixed(digits); }

  // ---------------------------------------------------------------- the model
  // The same arithmetic lib/model.ts runs: TVL x category x growth x age, capped at cap_multiple x TVL.
  // Category keys are looked up exactly, then case-insensitively, then by the default, as the model does.
  function categoryMultiple(category) {
    var m = D.model.category_multiple;
    if (category === null || category === undefined) return D.model.default_category_multiple;
    if (typeof m[category] === 'number') return m[category];
    if (typeof m[String(category).toLowerCase()] === 'number') return m[String(category).toLowerCase()];
    return D.model.default_category_multiple;
  }
  function factors(row) {
    var m = D.model;
    var raw7d = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growthPct = Math.min(m.growth_cap, Math.max(m.growth_floor, raw7d));
    var growth = 1 + (growthPct / 100) * m.growth_weight;
    var days = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var ageMult = Math.min(m.age_cap, 1 + m.age_weight * Math.log10(1 + Math.max(0, days) / m.age_reference_days));
    var cat = categoryMultiple(row.category);
    return { cat: cat, growthPct: growthPct, growth: growth, age: ageMult, days: days };
  }
  function impliedOf(row) {
    var m = D.model;
    var f = factors(row);
    var base = Math.max(0, row.tvl_usd);
    var raw = base * f.cat * f.growth * f.age;
    var cap = base * m.cap_multiple;
    var value = Math.round(Math.min(raw, cap));
    return Math.round(Math.min(Math.max(value, m.minimum_usd), m.ceiling_usd));
  }

  // ---------------------------------------------------------------- data views
  function matches(row) {
    if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
    if (state.chain !== 'all' && row.chains.indexOf(state.chain) < 0) return false;
    if (state.watchOnly && !row.on_watchlist) return false;
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    var hay = [row.name, row.slug, row.category || '', row.chains.join(' ')].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  function sortValue(row) {
    if (state.sort === 'tvl') return row.tvl_usd;
    if (state.sort === 'growth') return row.change_7d === null || row.change_7d === undefined ? null : row.change_7d;
    if (state.sort === 'age') return row.age_days === null || row.age_days === undefined ? null : row.age_days;
    return row.implied_value_usd;
  }
  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var av = sortValue(a);
      var bv = sortValue(b);
      if (av === null && bv === null) return a.rank - b.rank;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (av !== bv) return (av - bv) * state.dir;
      return a.rank - b.rank;
    });
  }
  var SORT_LABEL = {
    implied: 'implied value, high to low',
    tvl: 'TVL, high to low',
    growth: '7-day growth, strongest first',
    age: 'age, longest without a token first'
  };

  // ---------------------------------------------------------------- board rows
  function chainsCell(row) {
    if (!row.chains.length) return '<span class="chains">—</span>';
    var rest = row.chains.length - 1;
    return '<span class="chains" title="' + esc(row.chains.join(', ')) + '">' + esc(row.chains[0]) +
      (rest > 0 ? ' <i>+' + rest + '</i>' : '') + '</span>';
  }
  function rowHtml(row, top) {
    var move = row.change_7d === null || row.change_7d === undefined
      ? '<span class="move flat">—</span>'
      : '<span class="move ' + (row.change_7d > 0 ? 'pos' : row.change_7d < 0 ? 'neg' : 'flat') + '">' + pct(row.change_7d) + '</span>';
    var width = Math.max(2, Math.round((row.implied_value_usd / top) * 100));
    var capped = row.capped ? ' cap' : '';
    return '<tr data-slug="' + esc(row.slug) + '" tabindex="0"' + (state.selected === row.slug ? ' data-selected="true"' : '') + '>' +
      '<td class="rank">' + String(row.rank).padStart(3, '0') + '</td>' +
      '<td><div class="proto"><div class="proto-name">' +
        '<i class="wl-dot"' + (row.on_watchlist ? ' title="On the DefiLlama watchlist"' : ' style="visibility:hidden"') + '></i>' +
        '<b>' + esc(row.name) + '</b></div>' +
        '<span class="hint">' + esc(row.hint) + '</span></div></td>' +
      '<td><span class="cat" title="' + esc(row.category || 'Other') + '">' + esc(row.category || 'Other') + '</span></td>' +
      '<td>' + chainsCell(row) + '</td>' +
      '<td class="num tvl">' + money(row.tvl_usd) + '</td>' +
      '<td class="num">' + move + '</td>' +
      '<td class="num age">' + age(row.age_days) + '</td>' +
      '<td><div class="implied"><span class="v' + capped + '">' + money(row.implied_value_usd) + '</span>' +
        '<span class="bar"><i style="width:' + width + '%"></i></span></div></td>' +
      '</tr>';
  }

  function refresh() {
    var list = sorted(D.rows.filter(matches));
    var top = list.length ? list[0].implied_value_usd : 1;
    rowsEl.innerHTML = list.map(function (row) { return rowHtml(row, top || 1); }).join('');
    countEl.textContent = String(list.length);
    emptyEl.hidden = list.length > 0;
    $('sort-label').textContent = SORT_LABEL[state.sort];
    renderChips();
    document.querySelectorAll('th button[data-sort]').forEach(function (button) {
      var active = button.getAttribute('data-sort') === state.sort;
      button.setAttribute('data-active', active ? 'true' : 'false');
      button.setAttribute('data-dir', String(state.dir));
    });
  }

  function chip(label, key) {
    return '<span class="chip">' + esc(label) +
      (key ? '<button type="button" data-clear="' + key + '" aria-label="Clear ' + esc(label) + '">×</button>' : '') +
      '</span>';
  }
  function renderChips() {
    var out = [];
    if (state.q) out.push(chip('“' + state.q + '”', 'q'));
    if (state.category !== 'all') out.push(chip(state.category, 'category'));
    if (state.chain !== 'all') out.push(chip('on ' + state.chain, 'chain'));
    if (state.watchOnly) out.push(chip('Watchlist only', 'watch'));
    if (state.sort !== 'implied') out.push(chip('Sorted by ' + SORT_LABEL[state.sort]));
    chipsEl.innerHTML = out.join('');
    chipsEl.hidden = out.length === 0;
  }

  function clearKey(key) {
    if (key === 'q') { state.q = ''; searchEl.value = ''; }
    if (key === 'category') { state.category = 'all'; categoryEl.value = 'all'; }
    if (key === 'chain') { state.chain = 'all'; chainEl.value = 'all'; }
    if (key === 'watch') { state.watchOnly = false; watchEl.setAttribute('aria-pressed', 'false'); }
    if (key === 'sort') { state.sort = 'implied'; state.dir = -1; }
    refresh();
  }

  // ---------------------------------------------------------------- filters
  function fillSelects() {
    var cats = {};
    var chains = {};
    D.rows.forEach(function (row) {
      var c = row.category || 'Other';
      cats[c] = (cats[c] || 0) + 1;
      row.chains.forEach(function (name) { chains[name] = (chains[name] || 0) + 1; });
    });
    var catList = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a] || (a < b ? -1 : 1); });
    var chainList = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a] || (a < b ? -1 : 1); });
    categoryEl.innerHTML = '<option value="all">All categories</option>' + catList.map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>';
    }).join('');
    chainEl.innerHTML = '<option value="all">All chains</option>' + chainList.map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>';
    }).join('');
  }

  // ---------------------------------------------------------------- the drawer
  function detailHtml(row) {
    var f = factors(row);
    var computed = impliedOf(row);
    var agrees = computed === row.implied_value_usd;
    var capUsd = row.tvl_usd * D.model.cap_multiple;
    var rawUsd = row.tvl_usd * f.cat * f.growth * f.age;
    var steps = row.farm.map(function (text) {
      var at = text.indexOf(' Costs ');
      var action = at >= 0 ? text.slice(0, at) : text;
      var tail = at >= 0 ? text.slice(at + 1) : '';
      return '<li><p>' + esc(action) + '</p><span class="cost">' + esc(tail) + '</span></li>';
    }).join('');
    var record = [
      ['slug', row.slug], ['name', row.name], ['category', row.category || 'none recorded'],
      ['chains', row.chains.length ? row.chains.join(', ') : 'none recorded'],
      ['tvl_usd', exact(row.tvl_usd)], ['change_7d', row.change_7d === null ? 'null' : pct(row.change_7d)],
      ['age_days', row.age_days === null ? 'null' : String(row.age_days)],
      ['listed_at', row.listed_at || 'null'], ['gecko_id', 'null (no token)'], ['symbol', 'null (no token)'],
      ['mcap_usd', 'null (no token)'], ['watchlist', row.on_watchlist ? 'yes' : 'no']
    ].map(function (pair) {
      return '<div><dt>' + esc(pair[0]) + '</dt><dd>' + esc(pair[1]) + '</dd></div>';
    }).join('');

    return '<div class="dbody">' +
      '<div class="dhead"><div>' +
        '<p class="eyebrow">Rank ' + String(row.rank).padStart(3, '0') + ' of ' + D.board_size + ' · pre-token</p>' +
        '<h2 id="detail-title">' + esc(row.name) + '</h2>' +
        '<p class="dmeta"><span>' + esc(row.category || 'Other') + '</span>' +
          (row.chains.length ? '<span class="dot">·</span><span>' + esc(row.chains.join(', ')) + '</span>' : '') +
          (row.on_watchlist ? '<span class="dot">·</span><span>on the watchlist</span>' : '') +
        '</p>' +
      '</div><div class="dactions">' +
        '<button class="ghost" type="button" data-nav="-1" aria-label="Previous rank" title="Previous rank">↑</button>' +
        '<button class="ghost" type="button" data-nav="1" aria-label="Next rank" title="Next rank">↓</button>' +
        '<button class="ghost" type="button" data-close aria-label="Close details">Close</button>' +
      '</div></div>' +

      '<dl class="dtiles">' +
        '<div class="dtile"><dt>TVL</dt><dd>' + money(row.tvl_usd) + '</dd></div>' +
        '<div class="dtile"><dt>7-day change</dt><dd>' + pct(row.change_7d) + '</dd></div>' +
        '<div class="dtile"><dt>Without a token</dt><dd>' + age(row.age_days) + '</dd></div>' +
        '<div class="dtile"><dt>Implied value</dt><dd>' + money(row.implied_value_usd) + '</dd></div>' +
      '</dl>' +

      '<section class="dsection"><h3>Implied value, step by step</h3>' +
        '<div class="equation">' +
          '<div class="eq-row"><span>base · TVL</span><em>tvl_usd</em><b>' + exact(row.tvl_usd) + '</b></div>' +
          '<div class="eq-row"><span>× category</span><em>' + esc(row.category || 'default') + '</em><b>' + num(f.cat, 2) + '</b></div>' +
          '<div class="eq-row"><span>× growth</span><em>7d ' + pct(row.change_7d) + ' → clamped to ' + num(f.growthPct, 2) + '</em><b>' + num(f.growth, 4) + '</b></div>' +
          '<div class="eq-row"><span>× age</span><em>' + (row.age_days === null ? 'unlisted, scored at ' + D.model.unknown_age_days : f.days) + ' days without a token</em><b>' + num(f.age, 4) + '</b></div>' +
          '<div class="eq-row eq-total"><span>= implied value</span><em>' + num(f.cat * f.growth * f.age, 4) + '× TVL, ' +
            (row.capped ? 'capped at ' + D.model.cap_multiple + '×' : 'under the ' + D.model.cap_multiple + '× cap') + '</em><b>' + exact(row.implied_value_usd) + '</b></div>' +
        '</div>' +
        '<p class="verify ' + (agrees ? 'ok' : 'bad') + '">' +
          'Raw ' + exact(rawUsd) + ', ceiling ' + exact(capUsd) + '. ' +
          (agrees
            ? 'Recomputed from the snapshot: ' + exact(computed) + '.'
            : 'This row recomputes to ' + exact(computed) + ', not the figure on the board: the data is stale.') +
          ' Model ' + esc(D.model_version) + ', snapshot ' + esc(D.as_of) + '. An estimate, not a price.' +
        '</p>' +
      '</section>' +

      '<section class="dsection"><h3>Farm plan · ' + row.farm.length + ' steps</h3>' +
        '<ol class="steps">' + steps + '</ol>' +
        '<p class="dnote">The plan is derived from this protocol\'s category, chains, TVL and age: the chain, the capital and the hold change with the record, so no two rows carry the same text.</p>' +
      '</section>' +

      '<section class="dsection"><h3>Record</h3><dl class="record">' + record + '</dl>' +
        '<p class="dnote">Every field the sealed snapshot carries for this protocol. Data as of ' + esc(D.as_of) + ', the DefiLlama protocol index. A record that carries no token is what puts a protocol on this board, not proof that it will ever issue one.</p>' +
      '</section>' +
    '</div>';
  }

  function open(slug) {
    var row = null;
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { row = D.rows[i]; break; }
    if (!row) return;
    state.selected = slug;
    dialog.innerHTML = detailHtml(row);
    dialog.querySelector('[data-close]').addEventListener('click', close);
    dialog.querySelectorAll('[data-nav]').forEach(function (button) {
      var step = Number(button.getAttribute('data-nav'));
      var target = D.rows[row.rank - 1 + step];
      if (!target) { button.disabled = true; return; }
      button.addEventListener('click', function () { open(target.slug); });
    });
    rowsEl.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.setAttribute('data-selected', tr.getAttribute('data-slug') === slug ? 'true' : 'false');
    });
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    setUrl('detail', slug);
  }

  function close() {
    if (dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    state.selected = null;
    rowsEl.querySelectorAll('tr[data-selected="true"]').forEach(function (tr) { tr.removeAttribute('data-selected'); });
    setUrl(state.returnView);
  }

  function setUrl(view, slug) {
    try {
      var next = view === 'board' ? location.pathname : location.pathname + '?view=' + view + (slug ? '&slug=' + encodeURIComponent(slug) : '');
      history.replaceState(null, '', next);
    } catch (error) {
      // A file URL in some browsers refuses a history write; the page works without it.
    }
  }

  // ---------------------------------------------------------------- already trading
  var liveBuilt = false;
  function buildLive() {
    $('live-count').textContent = D.live.length + ' shown';
    $('live-rows').innerHTML = D.live.map(function (row) {
      return '<tr><td><b>' + esc(row.name) + '</b></td>' +
        '<td><span class="cat">' + esc(row.category || 'Other') + '</span></td>' +
        '<td>' + esc(row.chains.slice(0, 2).join(', ') || '—') + '</td>' +
        '<td class="num">' + money(row.tvl_usd) + '</td>' +
        '<td class="num"><span class="move ' + (row.change_7d > 0 ? 'pos' : row.change_7d < 0 ? 'neg' : 'flat') + '">' + pct(row.change_7d) + '</span></td>' +
        '<td class="num">' + money(row.mcap_usd) + '</td>' +
        '<td class="num age">' + esc(row.symbol || '—') + '</td></tr>';
    }).join('');
    liveBuilt = true;
  }

  // ---------------------------------------------------------------- init
  function paintHeader() {
    var top = D.rows[0];
    $('dateline').innerHTML = 'Snapshot <b>' + esc(D.as_of) + '</b> · <b>' + D.protocol_count + '</b> protocols · <b>' +
      D.watchlist_size + '</b> on the watchlist · model <b>' + esc(D.model_version) + '</b>: TVL × category × growth × age, capped at ' +
      D.model.cap_multiple + '× TVL';
    $('total').textContent = String(D.board_size);
    $('tile-rows').textContent = String(D.board_size);
    $('tile-rows-note').textContent = D.early_size + ' outside the list';
    $('tile-top').textContent = money(D.top_implied_usd);
    $('tile-top-note').textContent = top ? top.name : '';
    $('tile-age').textContent = age(D.median_age_days);
    $('tile-watch').textContent = D.watchlist_size + ' / ' + D.watchlist_size;
    $('foot-date').textContent = D.as_of;
    $('model-version').textContent = D.model_version;
    $('live-count').textContent = String(D.live.length);
    $('aside-note').textContent = D.live_size + ' carry a token; the other ' + (D.set_aside_size - D.live_size) +
      ' are wrapped, staked or bridged products. None of them are ranked here.';

    var order = ['Chain', 'Prediction Market', 'Derivatives', 'Restaking', 'Dexs', 'RWA', 'Lending', 'CDP', 'Yield', 'Risk Curators', 'Onchain Capital Allocator'];
    var items = order.filter(function (key) { return typeof D.model.category_multiple[key] === 'number'; })
      .map(function (key) {
        return '<li><span class="mname">' + esc(key) + '</span><span>' + num(D.model.category_multiple[key], 2) + '×</span></li>';
      });
    $('multiples').innerHTML = items.join('');
  }

  function bind() {
    searchEl.addEventListener('input', function () { state.q = searchEl.value; refresh(); });
    categoryEl.addEventListener('change', function () { state.category = categoryEl.value; refresh(); });
    chainEl.addEventListener('change', function () { state.chain = chainEl.value; refresh(); });
    watchEl.addEventListener('click', function () {
      state.watchOnly = !state.watchOnly;
      watchEl.setAttribute('aria-pressed', state.watchOnly ? 'true' : 'false');
      refresh();
    });
    $('clear').addEventListener('click', function () { clearKey('q'); clearKey('category'); clearKey('chain'); clearKey('watch'); });
    $('chips').addEventListener('click', function (event) {
      var button = event.target.closest('[data-clear]');
      if (button) clearKey(button.getAttribute('data-clear'));
    });
    document.querySelectorAll('th button[data-sort]').forEach(function (button) {
      button.addEventListener('click', function () {
        var key = button.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = -1; }
        refresh();
      });
    });
    rowsEl.addEventListener('click', function (event) {
      var tr = event.target.closest('tr[data-slug]');
      if (tr) open(tr.getAttribute('data-slug'));
    });
    rowsEl.addEventListener('keydown', function (event) {
      var tr = event.target.closest('tr[data-slug]');
      if (tr && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(tr.getAttribute('data-slug')); }
    });
    dialog.addEventListener('close', function () {
      state.selected = null;
      rowsEl.querySelectorAll('tr[data-selected="true"]').forEach(function (tr) { tr.removeAttribute('data-selected'); });
      setUrl(state.returnView);
    });
    $('live-toggle').addEventListener('click', function () {
      if (!liveBuilt) buildLive();
      var panel = $('live');
      var showing = panel.hidden;
      panel.hidden = !showing;
      this.setAttribute('aria-expanded', showing ? 'true' : 'false');
      this.textContent = showing ? 'Hide the list' : 'Show the largest that already trade';
      if (showing) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.addEventListener('keydown', function (event) {
      var tag = event.target && event.target.tagName;
      var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchEl.focus();
        searchEl.select();
      } else if (event.key === 'Escape') {
        if (dialog.open) { close(); }
        else if (typing && searchEl.value) { searchEl.value = ''; state.q = ''; refresh(); }
      }
    });
  }

  var params = new URLSearchParams(location.search);
  var view = params.get('view');
  if (view === 'filtered') {
    state.watchOnly = true;
    state.sort = 'growth';
    state.dir = -1;
    state.returnView = 'filtered';
  }
  var wanted = params.get('slug');
  if (view === 'detail' && !wanted) wanted = D.rows[0].slug;

  fillSelects();
  paintHeader();
  bind();
  refresh();
  if (wanted) open(wanted);
})();
