import {createAtelier} from './atelier.js';
import {researchDesk} from './research.js';
import {workstation} from './workstation.js';
import {groupBars, readLayout} from './studies.js';
import {$, dateLabel, dayNow, direction, esc, fmt, get, money, pct, send, timeLabel} from './common.js';
import {makeChart, drawBreadth} from './chart.js';
import {renderDesk, titles} from './desk.js?v=studio-1';

const emptyDesk = {watchlist: [], alerts: [], alert_history: [], journal: [], notes: [], lessons: []};
const state = {
  view: Object.hasOwn(titles, location.hash.slice(1)) ? location.hash.slice(1) : 'studio',
  choice: localStorage.getItem('atlas-source') || 'demo',
  symbol: localStorage.getItem('atlas-symbol') || 'RELIANCE',
  side: 'bullish', ...readLayout(), compare: '', month: dayNow().slice(0, 7),
  status: null, sessions: [], desk: emptyDesk, board: null, chart: null, follow: true, playing: false,
};
const chart = makeChart($('price-chart'), $('chart-tooltip'), showToast);
const market = new Set(['chart', 'scanner', 'replay']);
let boardGeneration = 0;
let chartGeneration = 0;
let toastTimer;
let playTimer;
let sliderTimer;

const research = researchDesk(state, showToast);
const atelier = createAtelier(go, state);
let searchMode = 'symbol';
let cacheIdentity = '';
let seriesCache = new Map();
const studio = workstation(state, chart, {
  render: renderSelected, interval: refreshChart, search: showSearch, notify: showToast, go, closeMenu,
  uncompare() { state.compare = ''; chart.compare([], ''); renderSelected(); refreshChart(); },
});

function applyTheme(theme) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const label = light ? 'Use dark theme' : 'Use light theme';
  $('theme-toggle').textContent = light ? '☾' : '☼';
  $('theme-toggle').title = label;
  $('theme-toggle').setAttribute('aria-label', label);
  chart.draw();
  drawBreadth($('breadth-chart'), state.board?.rows ?? []);
}

applyTheme(localStorage.getItem('atlas-theme'));
$('theme-toggle').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem('atlas-theme', theme);
  applyTheme(theme);
});

function showToast(message) {
  $('toast').textContent = message;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 4200);
}

function dataNotice(message = '') {
  $('data-notice').textContent = message;
  $('data-notice').classList.toggle('hidden', !message);
}

function modal(title, text) {
  $('detail-title').textContent = title;
  const paragraphs = text.map(p => '<p>' + esc(p) + '</p>');
  $('detail-body').innerHTML = paragraphs.join('');
  if (!$('detail-dialog').open) $('detail-dialog').showModal();
}

function updateMarketStatus() {
  const f = state.status?.feed;
  let [style, label] = ['demo', 'Demo replay'];
  let notice = '';
  if (state.choice === 'live') {
    const statusNames = {
      live: 'Upstox live', delayed: 'Feed delayed', partial: 'Partial feed', waiting: 'Waiting for candles',
      syncing: 'Syncing Upstox', preopen: 'Pre-market', closed: 'Market closed', unconfigured: 'Upstox token required',
    };
    style = f?.state ?? 'waiting';
    label = statusNames[style] ?? 'Upstox';
    if (!state.follow && state.board?.source === 'upstox') [style, label] = ['archive', 'Upstox replay'];
    if (f && ['unconfigured', 'delayed', 'partial', 'syncing', 'waiting'].includes(f.state)) notice = f.message;
    if (state.follow && state.board?.source === 'upstox' && state.status?.live_session?.id !== state.board.session) notice = f?.message || '';
  } else if (state.choice !== 'demo') {
    [style, label] = ['archive', state.board?.source === 'import' ? 'Imported replay' : 'Saved session'];
  }
  $('status-pill').className = 'status-pill ' + style;
  $('status-pill').querySelector('span').textContent = label;
  $('at-feed').textContent = label;
  if (state.view === 'studio') atelier.readout();
  if (!(state.board || state.choice === 'demo') && state.choice === 'live' && !notice) notice = 'The first Upstox session will appear after the initial sync.';
  dataNotice(notice);
}

function resolveSession() {
  return state.choice === 'live' ? state.status?.live_session?.id : state.choice;
}

function renderSessions() {
  const select = $('session-select');
  const options = [
    '<option value="demo">Demo · 27 Nov 2026</option>',
    '<option value="live">Upstox · latest session</option>',
    ...state.sessions.filter(s => s.id !== 'demo').map(s =>
      `<option value="${esc(s.id)}">${s.source === 'import' ? 'CSV' : 'Saved'} · ${dateLabel(s.day)}</option>`),
  ];
  select.innerHTML = options.join('');
  select.value = state.choice;
}

function renderBoard() {
  const data = state.board;
  const focusedSymbol = $('board-rows').contains(document.activeElement) ? document.activeElement.dataset.symbol : null;
  for (const button of document.querySelectorAll('[data-side]')) {
    button.setAttribute('aria-pressed', String(button.dataset.side === state.side));
  }
  const ranked = (data?.rows ?? []).filter(row => state.side === 'all' || row.side === state.side).slice(0, state.side === 'all' ? 500 : 20);
  $('board-rows').innerHTML = ranked.map(row => {
    const delta = row.rank_delta;
    const trend = delta > 0 ? '↑' + delta : delta < 0 ? '↓' + -delta : '';
    return `<tr class="${row.symbol === state.symbol ? 'selected' : ''}" data-row-symbol="${esc(row.symbol)}">
      <td class="rank numeric" ${trend ? 'data-diff="' + trend + '"' : ''}>${row.rank ?? '—'}</td>
      <td><button class="symbol-text" type="button" data-symbol="${esc(row.symbol)}">${esc(row.symbol)}</button><small>${esc(row.sector)}${row.pick ? ' <span class="gold" title="Shortlisted">◆</span>' : ''}</small></td>
      <td class="numeric move align-right ${direction(row.change)}">${pct(row.change)}</td>
      <td class="numeric score align-right">${row.score == null ? '—' : fmt.format(row.score) + '×'}</td></tr>`;
  }).join('') || `<tr><td class="empty-row" colspan="4">${data ? 'No ranked stocks on this side.' : 'No session loaded.'}</td></tr>`;
  $('board-count').textContent = data ? ranked.length + ' shown' : '—';
  $('board-time').textContent = timeLabel(data?.as_of) + ' IST';
  if (focusedSymbol) [...$('board-rows').querySelectorAll('button')].find(b => b.dataset.symbol === focusedSymbol)?.focus({preventScroll: true});
}

function renderMetrics() {
  const data = state.board;
  const breadth = data?.breadth;
  const total = breadth?.total ?? 0;
  const sectors = data?.sectors ?? [];
  $('breadth-up').textContent = breadth?.up ?? '—';
  $('breadth-down').textContent = breadth?.down ?? '—';
  $('breadth-green').style.width = (total ? breadth.up / total * 100 : 0) + '%';
  $('breadth-red').style.width = (total ? breadth.down / total * 100 : 0) + '%';
  $('sector-high-name').textContent = sectors[0]?.name ?? '—';
  $('sector-high-value').textContent = pct(sectors[0]?.change);
  $('sector-high-value').className = direction(sectors[0]?.change);
  $('sector-low-name').textContent = sectors.at(-1)?.name ?? '—';
  $('sector-low-value').textContent = pct(sectors.at(-1)?.change);
  $('sector-low-value').className = direction(sectors.at(-1)?.change);
  $('coverage-value').textContent = total ? breadth.fresh + ' / ' + total : '—';
  $('coverage-caption').textContent = data?.timeline === 'recorded' ? 'Recorded minute coverage' :
    data?.timeline === 'reconstructed' ? 'Reconstructed session' : 'Demo minute coverage';
  const max = Math.max(.001, ...sectors.map(s => Math.abs(s.change)));
  $('sector-list').innerHTML = sectors.slice(0, 12).map(s => `<div class="sector-row"><span>${esc(s.name)} <small>(${s.count})</small></span><span class="sector-meter"><i class="${direction(s.change)}" style="width:${Math.abs(s.change) / max * 100}%"></i></span><strong class="${direction(s.change)}">${pct(s.change)}</strong></div>`).join('') || '<p class="muted">No sector data at this minute.</p>';
  drawBreadth($('breadth-chart'), data?.rows ?? []);
}

function renderTimeline() {
  const data = state.board;
  const timeline = $('timeline');
  timeline.max = data?.max_minute ?? 1;
  timeline.value = data?.minute ?? 1;
  timeline.disabled = !data;
  $('time-cursor').textContent = timeLabel(data?.as_of) + ' IST';
  const meta = state.sessions.find(s => s.id === data?.session);
  $('time-begin').textContent = timeLabel(meta?.start);
  $('time-end').textContent = timeLabel(meta?.start ? meta.start + data.max_minute * 60 : null);
  $('step-back').disabled = !data || data.minute <= 1;
  $('step-forward').disabled = !data || data.minute >= data.max_minute;
  $('jump-end').disabled = !data;
  $('play').disabled = !data;
  $('play').textContent = state.playing ? 'Ⅱ' : '▷';
  $('play').setAttribute('aria-label', state.playing ? 'Pause replay' : 'Play replay');
}

function selectedRow() {
  return state.board?.rows.find(row => row.symbol === state.symbol);
}

function renderSelected() {
  studio.render();
  research.render();
  const row = selectedRow();
  const data = state.chart;
  const active = data?.active_zone;
  $('symbol-icon').textContent = (row?.symbol || state.symbol || '?')[0];
  $('chart-symbol').textContent = row?.symbol ?? state.symbol ?? 'Select a symbol';
  $('chart-name').textContent = row?.name ?? (state.board ? 'Awaiting data for this symbol' : 'Awaiting a market session');
  $('chart-price').textContent = money(row?.price);
  $('chart-change').textContent = pct(row?.change);
  $('chart-change').className = direction(row?.change);
  const star = $('pin-symbol');
  const pinned = state.desk.watchlist.some(x => x.symbol === state.symbol);
  star.textContent = pinned ? '★' : '☆';
  star.setAttribute('aria-pressed', String(pinned));
  star.setAttribute('aria-label', pinned ? 'Remove symbol from watchlist' : 'Add symbol to watchlist');
  star.title = pinned ? 'Remove symbol from watchlist' : 'Add symbol to watchlist';
  star.disabled = !state.symbol;
  $('plot-message').classList.toggle('hidden', Boolean(data?.bars?.length));
  chart.update(data ?? {bars: [], zones: [], levels: [], vwap: []}, state);
  const lastVwap = data?.vwap?.at(-1);
  const invalidation = data?.levels?.find(l => l.kind === 'invalidation');
  $('setup-content').innerHTML = `<div class="setup-items">
      <div><span>Directional efficiency</span><strong>${row ? Math.round(row.efficiency * 100) + '%' : '—'}</strong></div>
      <div><span>VWAP</span><strong>${money(lastVwap)}</strong></div>
      <div><span>${active?.side === 'bullish' ? 'Bullish zone' : active?.side === 'bearish' ? 'Bearish zone' : 'Active zone'}</span><strong class="${active?.side === 'bullish' ? 'up' : active ? 'down' : 'muted'}">${active ? fmt.format(active.low) + '–' + fmt.format(active.high) : 'None'}</strong></div>
      ${active ? '<div><span>Invalidation</span><strong>' + money(invalidation?.price) + '</strong></div>' : ''}
      <button type="button" class="button subtle" id="rank-reason">Rank &amp; zone details</button></div>`;
}

function refreshCounts() {
  $('watch-count').textContent = state.desk.watchlist.length || '';
  $('alerts-count').textContent = state.desk.alerts.length || '';
}

function viewDesk() {
  if (!market.has(state.view)) $('subview').innerHTML = renderDesk(state.view, state);
}

async function refreshDesk(rerender = true) {
  state.desk = await get('/v1/desk');
  refreshCounts();
  if (rerender) viewDesk();
  if (market.has(state.view)) renderSelected();
}

async function refreshChart() {
  const data = state.board;
  const id = ++chartGeneration;
  if (state.chartContext?.board !== data || state.chartContext?.symbol !== state.symbol) state.minutes = null;
  if (!data || !state.symbol) {
    state.chart = null;
    renderSelected();
    return;
  }
  const key = JSON.stringify([data.session, data.minute, data.revision]);
  if (key !== cacheIdentity) { cacheIdentity = key; seriesCache = new Map(); }
  const cache = seriesCache;
  const params = new URLSearchParams({session: data.session, minute: data.minute, interval: 1});
  if (data.revision != null) params.set('revision', data.revision);
  function candles(symbol) {
    if (!cache.has(symbol)) {
      const request = get('/v1/chart/' + encodeURIComponent(symbol) + '?' + params)
        .catch(error => { cache.delete(symbol); throw error; });
      cache.set(symbol, request);
    }
    return cache.get(symbol);
  }
  const start = data.as_of - data.minute * 60;
  const compare = state.compare;
  try {
    const [primary, secondary] = await Promise.all([candles(state.symbol), compare ? candles(compare).catch(() => null) : null]);
    if (id !== chartGeneration) return;
    state.minutes = primary;
    state.chartContext = {symbol:state.symbol, board:data};
    state.chart = groupBars(primary, state.interval, start);
    const other = secondary ? groupBars(secondary, state.interval, start).bars : [];
    const otherTimes = new Set(other.map(b => b[0]));
    state.compareUnavailable = Boolean(compare && !state.chart.bars.some(b => otherTimes.has(b[0])));
    chart.compare(other, compare);
    renderSelected();
  } catch (error) {
    if (id !== chartGeneration) return;
    state.chart = null;
    renderSelected();
    if (selectedRow()) showToast(error.message);
  }
}

async function refreshBoard(minute = null, latest = false, revision = null) {
  const requestId = ++boardGeneration;
  ++chartGeneration;
  const session = resolveSession();
  if (!session) {
    state.board = state.chart = null;
    updateMarketStatus();
    renderMetrics();
    renderBoard();
    renderTimeline();
    renderSelected();
    return;
  }
  const query = new URLSearchParams({session});
  if (minute != null) query.set('minute', minute);
  if (revision != null) query.set('revision', revision);
  if (latest) query.set('latest', 'true');
  try {
    const result = await get('/v1/board?' + query);
    if (requestId !== boardGeneration) return;
    const changedSession = !state.board || state.board.session !== result.session;
    state.board = result;
    if (changedSession && !selectedRow() && result.rows[0]) {
      state.symbol = result.rows[0].symbol;
      chart.reset();
    }
    if (market.has(state.view)) {
      updateMarketStatus();
      renderMetrics();
      renderBoard();
      renderTimeline();
      await refreshChart();
    } else {
      updateMarketStatus();
    }
  } catch (error) {
    if (requestId === boardGeneration) dataNotice(error.message);
  }
}

function chooseSource(choice, minute = null, revision = null) {
  state.choice = choice;
  state.follow = choice === 'live' && minute == null;
  localStorage.setItem('atlas-source', choice);
  state.chart = null;
  stopPlayback();
  chart.reset();
  renderSessions();
  $('study-result').textContent = '';
  return refreshBoard(minute, choice === 'live' && state.follow, revision);
}

function chooseSymbol(symbol, navigate = false) {
  if (!symbol) return;
  if (state.symbol !== symbol) {
    state.symbol = symbol;
    state.chart = null;
    localStorage.setItem('atlas-symbol', symbol);
    chart.reset();
  }
  if (state.compare === symbol) { state.compare = ''; chart.compare([], ''); }
  if (navigate && !market.has(state.view)) go('chart');
  else if (market.has(state.view)) {
    renderBoard();
    renderSelected();
    refreshChart();
  }
}

function closeMenu() {
  $('sidebar').classList.remove('open');
  $('menu-toggle').setAttribute('aria-expanded', 'false');
}

function go(view, fromHistory = false) {
  if (!Object.hasOwn(titles, view)) return;
  const previous = state.view;
  state.view = view;
  document.body.dataset.view = view;
  atelier.show(view === 'studio');
  if (previous !== view) studio.expanded(false);
  if (view !== 'replay') stopPlayback();
  if (!fromHistory && previous !== view && location.hash !== '#' + view) {
    history.pushState(null, '', view === 'studio' ? location.pathname + location.search : '#' + view);
  }
  closeMenu();
  document.querySelectorAll('.nav-item, .tabs button').forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('crumb-page').textContent = titles[view];
  $('market-view').classList.toggle('hidden', !market.has(view));
  $('subview').classList.toggle('hidden', market.has(view) || view === 'studio');
  if (market.has(view)) {
    $('market-title').textContent = titles[view];
    $('market-subtitle').textContent = view === 'replay' ? 'Review the board minute by minute' : 'NSE cash equities · F&O universe';
    $('switch-replay').innerHTML = view === 'replay' ? 'Open scanner' : '<span aria-hidden="true">▷</span> Replay session';
    $('replay-study').classList.toggle('hidden', view !== 'replay');
    if (state.board) {
      updateMarketStatus();
      renderMetrics();
      renderBoard();
      renderTimeline();
      renderSelected();
      if (!market.has(previous) || !state.chart) refreshChart();
    }
  } else if (view !== 'studio') {
    viewDesk();
  }
  if (previous !== view) $('content').focus({preventScroll: true});
}

function scrub(minute) {
  const data = state.board;
  if (!data) return Promise.resolve();
  state.follow = false;
  return refreshBoard(Math.min(data.max_minute, Math.max(1, minute)));
}

function stopPlayback() {
  state.playing = false;
  clearTimeout(playTimer);
  renderTimeline();
}

async function playTick() {
  if (!state.playing || !state.board) return;
  if (state.board.minute >= state.board.max_minute) {
    stopPlayback();
    return;
  }
  const step = Number($('play-speed').value);
  await scrub(state.board.minute + step);
  if (state.playing) playTimer = setTimeout(playTick, 480);
}

function enablePlayback() {
  if (state.playing) { stopPlayback(); return; }
  if (!state.board) return;
  if (!['replay','chart'].includes(state.view)) go('replay');
  state.playing = true;
  renderTimeline();
  if (state.board.minute === state.board.max_minute) {
    scrub(1).then(playTick);
  } else {
    playTick();
  }
}

function showSearch(mode = 'symbol') {
  searchMode = mode === 'compare' ? 'compare' : 'symbol';
  $('symbol-search').placeholder = searchMode === 'compare' ? 'Compare against another symbol' : 'Search symbol, company, or sector';
  if (!$('search-dialog').open) $('search-dialog').showModal();
  $('symbol-search').value = '';
  renderSearch();
  $('symbol-search').focus();
}

function renderSearch() {
  const q = $('symbol-search').value.trim().toLowerCase();
  const rows = (state.board?.rows ?? []).filter(row => (searchMode !== 'compare' || row.symbol !== state.symbol) && (row.symbol + ' ' + row.name + ' ' + row.sector).toLowerCase().includes(q)).slice(0, 18);
  $('search-results').innerHTML = rows.map(row => `<button class="search-result" type="button" data-symbol="${esc(row.symbol)}"><span><strong>${esc(row.symbol)}</strong><small class="muted">${esc(row.name)} · ${esc(row.sector)}</small></span><span class="numeric ${direction(row.change)}">${pct(row.change)}</span></button>`).join('') || '<p>No symbols match this search.</p>';
}

function showRankReason() {
  const row = selectedRow();
  const zone = state.chart?.active_zone;
  const historical = state.chart?.zones?.length ?? 0;
  const level = state.chart?.levels?.find(l => l.kind === 'reference');
  const lines = [
    row ? (row.rank ? '#' + row.rank + ' ' + row.side + ' · ' : '') + row.reason + '.' : 'No ranked row is available at this minute.',
    row?.baseline ? 'Historical baseline ' + fmt.format(row.baseline) + '% · Directional efficiency ' + Math.round(row.efficiency * 100) + '%.' : 'A completed historical baseline enables strength ranking.',
    zone ? 'Active ' + zone.side + ' zone formed at ' + timeLabel(zone.formed_at) + ' IST · ' + zone.state + '.' : 'No active five-minute zone has formed for the selected minute.',
    historical + ' zone' + (historical === 1 ? '' : 's') + ' recorded through this minute.',
  ];
  if (level) lines.push('Price-derived reference ' + money(level.price) + (level.geometry == null ? '.' : ' · zone-to-reference geometry ' + fmt.format(level.geometry) + '×.'));
  modal(state.symbol + ' details', lines);
}

async function runStudy() {
  if (!state.board) return;
  const s = state.board.session;
  $('study-result').textContent = 'Calculating zone events for this session…';
  try {
    const result = await get('/v1/study?session=' + encodeURIComponent(s));
    if (state.board?.session !== s) return;
    $('study-result').innerHTML = '<div class="table-wrap"><table><thead><tr><th>Direction</th><th>Formed</th><th>First touch</th><th>Invalidated</th><th>Open at end</th></tr></thead><tbody>' +
      Object.entries(result.counts).map(([side, x]) => `<tr><td>${esc(side)}</td><td>${x.formed}</td><td>${x.first_touch}</td><td>${x.invalidated}</td><td>${x.open_at_end}</td></tr>`).join('') + '</tbody></table></div>';
  } catch (error) {
    $('study-result').textContent = error.message;
  }
}

async function action(button) {
  const {action: name, kind, id, source, delta} = button.dataset;
  switch (name) {
    case 'remove':
      if (['journal', 'notes'].includes(kind) && !window.confirm('Remove this local item?')) return;
      await send('/v1/desk/' + kind + '/' + encodeURIComponent(id), 'DELETE');
      if (state.editJournal === id) state.editJournal = null;
      await refreshDesk();
      showToast('Item removed.');
      break;
    case 'edit-journal':
      state.editJournal = id; viewDesk(); $('journal-form').scrollIntoView({block: 'nearest'}); break;
    case 'cancel-edit':
      state.editJournal = null; viewDesk(); break;
    case 'journal-context': {
      const item = state.desk.journal.find(row => row.id === id);
      if (!item?.session || !item.minute) return;
      go('replay');
      state.symbol = item.symbol;
      await chooseSource(item.session, item.minute, item.revision);
      break;
    }
    case 'month': {
      const [yr, mon] = state.month.split('-').map(Number);
      state.month = new Date(Date.UTC(yr, mon - 1 + Number(delta), 1)).toISOString().slice(0, 7);
      viewDesk();
      break;
    }
    case 'pin-note':
      await send('/v1/notes/' + encodeURIComponent(id) + '/pin', 'PUT');
      await refreshDesk();
      break;
    case 'finish-lesson':
      await send('/v1/lessons/' + encodeURIComponent(id), 'PUT');
      await refreshDesk();
      showToast('Lesson marked complete.');
      break;
    case 'use-source':
      go('scanner');
      await chooseSource(source);
      break;
  }
}

async function formAction(form) {
  const fields = new FormData(form);
  const raw = Object.fromEntries(fields);
  switch (form.id) {
    case 'watch-form':
      await send('/v1/watchlist', 'PUT', raw); await refreshDesk(); showToast('Symbol added to watchlist.'); break;
    case 'alert-form':
      await send('/v1/alerts', 'POST', {...raw, threshold: Number(raw.threshold)});
      await refreshDesk(); showToast('Alert saved. The live feed will evaluate closed candles.'); break;
    case 'journal-form': {
      const existing = state.desk.journal.find(row => row.id === form.dataset.edit);
      const put = Boolean(existing);
      const context = fields.has('context') ? {session: existing?.session ?? state.board?.session,
        minute: existing?.minute ?? state.board?.minute,
        revision: existing?.session ? existing.revision : state.board?.revision} : {};
      delete raw.context;
      await send('/v1/journal' + (put ? '/' + encodeURIComponent(existing.id) : ''), put ? 'PUT' : 'POST', {
        ...raw, ...context, entry: Number(raw.entry), exit: raw.exit ? Number(raw.exit) : null,
        quantity: Number(raw.quantity), fees: Number(raw.fees || 0), closed: raw.closed || null,
      });
      state.editJournal = null;
      await refreshDesk(); showToast('Trade saved.'); break;
    }
    case 'note-form':
      await send('/v1/notes', 'POST', raw); await refreshDesk(); showToast('Note saved.'); break;
    case 'ai-form': {
      state.aiQuestion = raw.question;
      state.aiNote = raw.note;
      const demo = fields.has('demo') && state.board?.session === 'demo';
      const output = $('ai-answer') || $('subview').querySelector('.answer');
      if (output) output.textContent = 'Waiting for NVIDIA DeepSeek…';
      try {
        state.ai = await send('/v1/assistant', 'POST', {question: raw.question, note: raw.note || null,
          symbol: demo ? state.symbol : null, demo_minute: demo ? state.board.minute : null});
        if (state.view === 'assistant') viewDesk();
      } catch (error) {
        if (output) output.textContent = error.message;
        throw error;
      }
      break;
    }
    case 'options-form': {
      const key = raw.symbol.trim().toUpperCase();
      const expiry = raw.period === 'date' ? raw.expiry : raw.period;
      if (!expiry) throw new Error('Choose a specific expiry date.');
      state.optionsSymbol = key;
      state.optionsPeriod = raw.period;
      state.optionsDate = raw.expiry;
      state.options = await get('/v1/options/' + encodeURIComponent(key) + '?expiry=' + encodeURIComponent(expiry));
      if (state.view === 'options') viewDesk();
      break;
    }
    case 'import-form': {
      const file = fields.get('file');
      if (!file?.size) throw new Error('Choose a CSV file.');
      const result = await get('/v1/import', {method: 'POST', headers: {'Content-Type': 'text/csv'}, body: file});
      state.sessions = await get('/v1/sessions');
      go('replay'); await chooseSource(result.id); showToast(result.symbols + ' symbols imported.'); break;
    }
    default:
      if (form.dataset.reply) {
        await send('/v1/notes/' + encodeURIComponent(form.dataset.reply) + '/replies', 'POST', raw);
        await refreshDesk();
      }
  }
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  const row = event.target.closest('[data-row-symbol]');
  if (!button && row) { chooseSymbol(row.dataset.rowSymbol); return; }
  if (!button) return;
  try {
    if (button.dataset.view) go(button.dataset.view);
    else if (button.dataset.side) { state.side = button.dataset.side; renderBoard(); }
    else if (button.dataset.symbol) {
      const comparing = $('search-dialog').open && searchMode === 'compare';
      if ($('search-dialog').open) $('search-dialog').close();
      if (comparing) {
        state.compare = button.dataset.symbol;
        await refreshChart();
      } else chooseSymbol(button.dataset.symbol, true);
    } else if (button.dataset.action) await action(button);
    else if (button.id === 'rank-reason') showRankReason();
  } catch (error) {
    showToast(error.message);
  }
});

$('subview').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.target.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try { await formAction(event.target); }
  catch (error) { showToast(error.message); }
  finally { if (button) button.disabled = false; }
});

$('subview').addEventListener('change', event => {
  if (event.target.name !== 'period' || event.target.form?.id !== 'options-form') return;
  const enabled = event.target.value === 'date';
  $('option-date').classList.toggle('hidden', !enabled);
  $('option-date').querySelector('input').required = enabled;
});

$('open-search').addEventListener('click', showSearch);
$('symbol-search').addEventListener('input', renderSearch);
$('symbol-search').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('search-results').querySelector('button')?.click();
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    $('search-results').querySelector('button')?.focus();
  }
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    if (document.querySelector('dialog[open]:not(#search-dialog)')) return;
    event.preventDefault(); showSearch();
  }
});
$('menu-toggle').addEventListener('click', () => {
  const open = $('sidebar').classList.toggle('open');
  $('menu-toggle').setAttribute('aria-expanded', String(open));
});
$('switch-replay').addEventListener('click', () => {
  if (state.view === 'replay') go('scanner');
  else { state.follow = false; go('replay'); }
});
$('session-select').addEventListener('change', () => chooseSource($('session-select').value));
$('step-back').addEventListener('click', () => { stopPlayback(); scrub(state.board.minute - 1); });
$('step-forward').addEventListener('click', () => { stopPlayback(); scrub(state.board.minute + 1); });
$('play').addEventListener('click', enablePlayback);
$('jump-end').addEventListener('click', () => {
  stopPlayback();
  state.follow = state.choice === 'live';
  refreshBoard(null, true);
});
$('timeline').addEventListener('input', () => {
  const input = Number($('timeline').value);
  if (state.playing) { state.playing = false; clearTimeout(playTimer); }
  if (state.board) {
    const newTime = state.board.as_of + (input - state.board.minute) * 60;
    $('time-cursor').textContent = timeLabel(newTime) + ' IST';
  }
  clearTimeout(sliderTimer);
  sliderTimer = setTimeout(() => scrub(input), 80);
});

$('board-help').addEventListener('click', () => modal('How rankings work', [
  'Strength divides the percentage move from the session open by the stock’s historical median daily true range. Bullish and bearish lists are ranked separately.',
  'Shortlist rows need sufficient directional efficiency, modest normalized movement, and sector diversity. A diamond marks eligible shortlist entries.',
  'Fresh means a closed candle for the current minute. A missing open or baseline leaves that symbol unranked.',
]));
$('chart-reset').addEventListener('click', chart.reset);
$('run-study').addEventListener('click', runStudy);

$('pin-symbol').addEventListener('click', async () => {
  const before = state.desk.watchlist.some(x => x.symbol === state.symbol);
  $('pin-symbol').disabled = true;
  try {
    if (before) await send('/v1/desk/watchlist/' + encodeURIComponent(state.symbol), 'DELETE');
    else await send('/v1/watchlist', 'PUT', {symbol: state.symbol});
    await refreshDesk(false);
    showToast(before ? 'Symbol removed from watchlist.' : 'Symbol pinned to watchlist.');
  } catch (error) {
    showToast(error.message);
  } finally {
    $('pin-symbol').disabled = false;
  }
});

const resize = new ResizeObserver(() => drawBreadth($('breadth-chart'), state.board?.rows ?? []));
resize.observe($('breadth-chart'));

async function init() {
  try {
    const [status, sessions, desk] = await Promise.all([get('/v1/status'), get('/v1/sessions'), get('/v1/desk')]);
    Object.assign(state, {status, sessions, desk});
    if (!localStorage.getItem('atlas-source') && status.upstox_configured) state.choice = 'live';
    if (!(state.choice === 'live' || sessions.some(x => x.id === state.choice))) state.choice = 'demo';
    renderSessions();
    refreshCounts();
    await refreshBoard();
    go(state.view);
    const updates = new EventSource('/v1/stream');
    updates.addEventListener('update', async event => {
      const incoming = JSON.parse(event.data);
      if (incoming.live_session?.id && !state.sessions.some(s => s.id === incoming.live_session.id)) {
        try { state.sessions = await get('/v1/sessions'); renderSessions(); } catch { /* refreshed by the next event */ }
      }
      const newAlert = incoming.alert_cursor > (state.status?.alert_cursor ?? 0);
      state.status = incoming;
      updateMarketStatus();
      if (state.choice === 'live' && state.follow) await refreshBoard();
      if (state.view === 'settings' && !document.activeElement?.closest('form')) viewDesk();
      if (newAlert || state.view === 'alerts') {
        try {
          await refreshDesk(false);
          if (state.view === 'alerts' && !document.activeElement?.closest('form')) viewDesk();
          if (newAlert) {
            const hit = state.desk.alert_history[0];
            if (hit) showToast('Alert · ' + hit.symbol + ' · ' + timeLabel(hit.as_of) + ' IST');
          }
        } catch (error) {
          showToast(error.message);
        }
      }
    });
  } catch (error) {
    dataNotice(error.message);
    showToast(error.message);
  }
}

window.addEventListener('hashchange', () => {
  const view = location.hash.slice(1);
  if (!view || Object.hasOwn(titles, view)) go(view || 'studio', true);
});
go(state.view, true);
init();
