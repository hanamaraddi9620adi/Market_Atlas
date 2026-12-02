import {dateLabel, dayNow, direction, esc, fmt, integer, money, pct, timeLabel} from './common.js';

export const titles = {
  studio: 'Trading studio',
  chart: 'Chart workspace', scanner: 'Market scanner', replay: 'Session replay', watchlist: 'Watchlist', options: 'Options chain',
  alerts: 'Alerts', journal: 'Trade journal', assistant: 'DeepSeek assistant', notes: 'Desk notes',
  learn: 'Learning desk', settings: 'Connections',
};

const subtitles = {
  watchlist: 'Keep selected symbols in view when rankings change.',
  options: 'Read-only option chain from Upstox.',
  alerts: 'Review price crossings and rank changes from fresh, closed candles.',
  journal: 'Record trades and return to the market context you saved.',
  assistant: 'Ask about scanner methodology or attach a synthetic example.',
  notes: 'Keep a private, threaded log of your research and observations.',
  learn: 'Short guides for using the terminal and interpreting its data.',
  settings: 'Manage the local data feed, NVIDIA access, and historical sessions.',
};

const statusTag = (state, text) => ' <span class="status-pill ' + state + '"><i></i><span>' + esc(text) + '</span></span>';
const empty = message => '<p class="empty">' + esc(message) + '</p>';
const symInput = (s, fallback = '') => '<input name="symbol" type="text" required maxlength="25" list="known-symbols" value="' + esc(s || fallback) + '" autocomplete="off">';
const num = (name, label, value = '', required = false, step = '0.01') => `<label>${label}<input type="number" name="${name}" step="${step}" min="${name === 'fees' ? '0' : step}" value="${esc(value)}" ${required ? 'required' : ''}></label>`;
const remove = (kind, id) => `<button type="button" class="button subtle" data-action="remove" data-kind="${kind}" data-id="${esc(id)}">Remove</button>`;
const open = symbol => `<button type="button" class="button" data-symbol="${esc(symbol)}">Open chart</button>`;
const lesson = {
  board: ['Reading the ranked board', 'The score is the signed percentage move from the session open divided by the median historical daily true-range percentage. Directional efficiency compares the net move to the total path traveled. Open a symbol’s details to see its rank, score, eligibility, and any missing candle data.'],
  zones: ['How a zone forms', 'A five-minute candle must close beyond the prior ten-candle price range and pass the displacement filter. The most recent opposite candle in the preceding six bars provides the zone boundaries. A later close beyond the far boundary invalidates the zone. These are price-derived levels.'],
  replay: ['Replay and data freshness', 'Live recording captures each saved board revision. Reconstructed historical minutes use the locally available candles and carry a reconstruction label. The demo is synthetic. Use the timeline to move minute by minute and compare changes to a pinned chart.'],
  journal: ['Connecting notes and trades to a session', 'A journal entry can retain the session and minute currently open in the scanner. Add a tag, use an exit date and price when the trade closes, and review the net result after fees on the monthly calendar.'],
};

function watchlist(s) {
  const items = s.desk.watchlist.map(({symbol}) => {
    const row = s.board?.rows.find(x => x.symbol === symbol);
    return `<li><div><strong>${esc(symbol)}</strong><small>${esc(row?.name || 'Saved symbol')}</small></div>
      <span class="numeric ${direction(row?.change)}">${pct(row?.change)}</span><div class="push">${open(symbol)}${remove('watchlist', symbol)}</div></li>`;
  });
  return `<div class="panel content-card"><h2>Pinned symbols</h2><form id="watch-form" class="form-grid"><label>Symbol${symInput('', s.symbol)}</label><button class="button primary" type="submit">Add to watchlist</button></form>
    ${items.length ? '<ul class="list">' + items.join('') + '</ul>' : empty('Pin a symbol from the chart or enter its trading symbol above.')}</div>`;
}

function alerts(s) {
  const condition = {above: 'Crosses above', below: 'Crosses below', rank: 'Enters top rank'};
  const items = s.desk.alerts.map(x => `<li><div><strong>${esc(x.symbol)}</strong><small>${condition[x.condition]} ${esc(x.threshold)}</small></div><div class="push">${remove('alerts', x.id)}</div></li>`);
  const history = s.desk.alert_history.map(x => `<li><div><strong>${esc(x.symbol)} <span class="muted">${condition[x.condition]} ${esc(x.threshold)}</span></strong><small>${timeLabel(x.as_of)} IST · board revision ${esc(x.revision)}</small></div><span class="numeric push">${money(x.price)}</span></li>`);
  return `<div class="card-grid"><section class="panel content-card"><h2>Create an alert</h2><p>Alerts are recorded while the app receives Upstox candles.</p>
      <form id="alert-form" class="form-grid"><label>Symbol${symInput('', s.symbol)}</label><label>Condition<select name="condition"><option value="above">Price crosses above</option><option value="below">Price crosses below</option><option value="rank">Symbol enters top rank</option></select></label>
      ${num('threshold', 'Price or rank', '', true)}<button class="button primary" type="submit">Save alert</button></form>
    </section><section class="panel content-card"><h2>Active alerts</h2>${items.length ? '<ul class="list">' + items.join('') + '</ul>' : empty('Your saved alerts will appear here.')}</section>
    <section class="panel content-card full"><h2>Trigger history</h2>${history.length ? '<ul class="list">' + history.join('') + '</ul>' : empty('No triggers recorded yet.')}</section></div>`;
}

function calendar(entries, month) {
  const [year, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, m - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const byDay = new Map();
  for (const e of entries) {
    if (e.closed?.startsWith(month) && e.pnl != null) byDay.set(e.closed, (byDay.get(e.closed) ?? 0) + e.pnl);
  }
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => '<span class="label">' + d + '</span>');
  for (let i = 0; i < offset; i++) days.push('<span class="label" aria-hidden="true"></span>');
  for (let n = 1; n <= total; n++) {
    const day = month + '-' + String(n).padStart(2, '0');
    const val = byDay.get(day);
    days.push(`<span class="${direction(val)}" title="${val == null ? 'Day ' + n : 'Day ' + n + ' · ' + money(val)}">${n}</span>`);
  }
  const label = new Intl.DateTimeFormat('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'}).format(first);
  return `<div class="record-header"><h2>${label}</h2><div class="row-actions"><button class="button subtle icon" type="button" data-action="month" data-delta="-1" aria-label="Previous month">‹</button><button class="button subtle icon" type="button" data-action="month" data-delta="1" aria-label="Next month">›</button></div></div>
      <div class="calendar-grid" aria-label="Realized profit and loss by date">${days.join('')}</div>
      <p><span class="up">Positive P&amp;L</span> <span class="muted">·</span> <span class="down">Negative P&amp;L</span></p>`;
}

function journal(s) {
  const edit = s.desk.journal.find(x => x.id === s.editJournal) || {};
  const realized = s.desk.journal.filter(x => x.pnl != null);
  const net = realized.reduce((sum, e) => sum + e.pnl, 0);
  const rows = s.desk.journal.map(x => `<tr><td><strong>${esc(x.symbol)}</strong><div class="muted">${esc(x.side)} · ${esc(x.tag || 'Untagged')}</div></td>
      <td class="numeric">${money(x.entry)}</td><td class="numeric">${money(x.exit)}</td><td class="numeric">${integer.format(x.quantity)}</td>
      <td class="numeric ${direction(x.pnl)}">${x.pnl == null ? 'Open' : money(x.pnl)}</td><td>${dateLabel(x.opened)}</td>
      <td><div class="row-actions">${x.session && x.minute ? `<button type="button" class="button" data-action="journal-context" data-id="${esc(x.id)}">Replay</button>` : ''}
      <button type="button" class="button subtle" data-action="edit-journal" data-id="${esc(x.id)}">Edit</button>${remove('journal', x.id)}</div></td></tr>`);
  return `<div class="card-grid"><section class="panel content-card"><h2>${edit.id ? 'Edit trade' : 'Log a trade'}</h2>
    <form class="form-grid" id="journal-form" data-edit="${esc(edit.id)}">
    <label>Symbol${symInput(edit.symbol, s.symbol)}</label><label>Side<select name="side"><option value="long">Long</option><option value="short" ${edit.side === 'short' ? 'selected' : ''}>Short</option></select></label>
    ${num('entry', 'Entry price', edit.entry, true)}${num('exit', 'Exit price', edit.exit ?? '')}
    ${num('quantity', 'Quantity', edit.quantity, true, '1')}${num('fees', 'Total fees', edit.fees ?? 0)}
    <label>Opened<input type="date" name="opened" required value="${edit.opened || dayNow()}"></label><label>Closed<input type="date" name="closed" value="${edit.closed || ''}"></label>
    <label class="wide">Setup tag<input type="text" name="tag" maxlength="80" value="${esc(edit.tag)}" placeholder="For example, first retest"></label>
    <label class="wide">Trade notes<textarea name="note" maxlength="2500" placeholder="Why you took the trade, and what you learned">${esc(edit.note)}</textarea></label>
    <label class="wide check"><input type="checkbox" name="context" ${edit.id && !edit.session ? '' : 'checked'}>Attach the ${edit.session ? 'saved' : 'current'} board and replay minute</label>
    <div class="wide form-actions"><button class="button primary" type="submit">Save trade</button>${edit.id ? '<button class="button" type="button" data-action="cancel-edit">Cancel</button>' : ''}</div></form></section>
    <section class="panel content-card"><h2>Journal summary</h2><div class="journal-stats"><div><span>Realized net P&amp;L</span><strong class="${direction(net)}">${money(net)}</strong></div><div><span>Closed trades</span><strong>${realized.length}</strong></div><div><span>Win rate</span><strong>${realized.length ? Math.round(realized.filter(x => x.pnl > 0).length / realized.length * 100) + '%' : '—'}</strong></div></div>
      ${calendar(s.desk.journal, s.month)}</section>
    <section class="panel content-card full"><h2>Trade history</h2>${rows.length ? '<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Entry</th><th>Exit</th><th>Qty</th><th>Net P&amp;L</th><th>Opened</th><th>Actions</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : empty('Log your first trade to start the journal.')}</section></div>`;
}

function notes(s) {
  const cards = [...s.desk.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.created_at - a.created_at).map(x => `<article class="note-card"><div class="record-header"><div><h3>${esc(x.title)}</h3><small class="muted">${x.pinned ? 'Pinned · ' : ''}${timeLabel(x.created_at)} IST · ${dateLabel(new Date(x.created_at * 1000).toLocaleDateString('sv-SE', {timeZone: 'Asia/Kolkata'}))}</small></div><div class="row-actions"><button class="button subtle" type="button" data-action="pin-note" data-id="${esc(x.id)}">${x.pinned ? 'Unpin' : 'Pin'}</button>${remove('notes', x.id)}</div></div>
      <p>${esc(x.body)}</p>${x.replies.length ? '<div class="reply-list">' + x.replies.map(r => '<p>' + esc(r.body) + '</p>').join('') + '</div>' : ''}
      <form class="reply-form" data-reply="${esc(x.id)}"><input type="text" name="body" maxlength="1200" required aria-label="Add a follow-up" placeholder="Add a follow-up"><button type="submit" class="button">Reply</button></form></article>`);
  return `<div class="card-grid"><section class="panel content-card"><h2>New note</h2><form id="note-form" class="form-grid"><label class="wide">Title<input type="text" name="title" maxlength="100" minlength="2" required></label><label class="wide">Observation<textarea name="body" maxlength="2500" minlength="2" required></textarea></label><button type="submit" class="button primary">Save note</button></form></section>
    <section class="panel content-card"><h2>Research log</h2>${cards.length ? cards.join('') : empty('Start a note to document your observations.')}</section></div>`;
}

function assistant(s) {
  const output = s.ai ? `<span class="model-tag">${esc(s.ai.model)}</span><div class="answer">${esc(s.ai.answer)}</div>` : '<div class="answer muted" id="ai-answer">Your answer will appear here.</div>';
  return `<div class="card-grid"><section class="panel content-card"><h2>Ask DeepSeek</h2><p>Sending shares your question and any selected attachments with NVIDIA. Upstox feed data stays local.</p>
    <form id="ai-form" class="form-grid"><label class="wide">Question<textarea name="question" maxlength="1600" minlength="3" required placeholder="Why can a large move still have low directional efficiency?">${esc(s.aiQuestion)}</textarea></label>
    <label class="wide check"><input type="checkbox" name="demo" ${s.board?.session === 'demo' ? 'checked' : ''} ${s.board?.session === 'demo' ? '' : 'disabled'}>Include the selected demo symbol as a synthetic example</label>
    <label class="wide">Optional note to send<textarea name="note" maxlength="2500" placeholder="Share only text you are comfortable sending to NVIDIA">${esc(s.aiNote)}</textarea></label><div class="wide form-actions"><button class="button primary" type="submit" ${s.status?.ai_configured ? '' : 'disabled'}>Ask DeepSeek</button><button class="button subtle" type="button" data-view="settings">Connection settings</button></div></form></section>
    <section class="panel content-card"><h2>Response</h2>${s.status?.ai_configured ? statusTag('live', 'Key configured') : statusTag('demo', 'NVIDIA key required')}${output}</section></div>`;
}

function options(s) {
  const payload = s.options;
  const data = payload?.rows ?? [];
  const market = (obj, field) => obj?.market_data?.[field];
  const settled = value => value == null ? '—' : integer.format(value);
  const fields = ['iv', 'delta'];
  const greek = (side, field) => side?.option_greeks?.[field] == null ? '—' : fmt.format(side.option_greeks[field]);
  const rows = data.map(x => `<tr><td class="up">${money(market(x.call_options, 'ltp'))}</td><td>${settled(market(x.call_options, 'oi'))}</td>${fields.map(k => '<td>' + greek(x.call_options, k) + '</td>').join('')}<td><strong>${money(x.strike_price)}</strong></td>${[...fields].reverse().map(k => '<td>' + greek(x.put_options, k) + '</td>').join('')}<td>${settled(market(x.put_options, 'oi'))}</td><td class="down">${money(market(x.put_options, 'ltp'))}</td></tr>`);
  return `<div class="stack"><section class="panel content-card"><h2>Contract expiry</h2><p>Use NIFTY, BANKNIFTY, or a synced F&amp;O cash symbol.</p>
    <form id="options-form" class="form-grid"><label>Underlying${symInput(s.optionsSymbol || 'NIFTY')}</label><label>Expiry<select name="period">${['current_month', 'next_month', 'current_week', 'next_week', 'date'].map(v => `<option value="${v}" ${s.optionsPeriod === v ? 'selected' : ''}>${({current_month: 'Current month', next_month: 'Next month', current_week: 'Current week', next_week: 'Next week', date: 'Specific date'})[v]}</option>`).join('')}</select></label>
    <label class="wide ${s.optionsPeriod === 'date' ? '' : 'hidden'}" id="option-date">Specific expiry date<input type="date" name="expiry" value="${esc(s.optionsDate)}"></label>
    <button class="button primary" type="submit" ${s.status?.upstox_configured ? '' : 'disabled'}>Load chain</button></form>${s.status?.upstox_configured ? '' : '<p>Add the Upstox Analytics Token in Connections to fetch contracts.</p>'}</section>
    <section class="panel content-card"><h2>${payload ? esc(s.optionsSymbol) + ' option chain' : 'Calls and puts'}</h2>${payload ? `<p>${esc(data[0]?.expiry || '')} · Fetched ${timeLabel(payload.fetched_at)} IST · Upstox</p>` : ''}
    ${rows.length ? '<div class="table-wrap"><table class="option-table"><thead><tr><th>Call LTP</th><th>Call OI</th><th>Call IV</th><th>Call Δ</th><th>Strike</th><th>Put Δ</th><th>Put IV</th><th>Put OI</th><th>Put LTP</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : empty(payload ? 'Upstox returned no contracts for this selection.' : 'Choose an underlying and an expiry to load contracts.')}</section></div>`;
}

function settings(s) {
  const feed = s.status?.feed;
  return `<div class="card-grid"><section class="panel content-card"><h2>Market data</h2>${statusTag(feed?.state || 'demo', s.status?.upstox_configured ? (feed?.state || 'Configured') : 'Token required')}<p>${esc(feed?.message || 'Checking the local connection settings.')}</p>
    <p>Generate a free read-only Analytics Token in your Upstox Developer Apps dashboard. Put it in <code>UPSTOX_ANALYTICS_TOKEN</code> in <code>.env</code>, then restart.</p>
    <p><a href="https://account.upstox.com/developer/apps" target="_blank" rel="noreferrer">Upstox Developer Apps</a></p>
    <div class="form-actions alert-box"><button class="button" type="button" data-action="use-source" data-source="live">Open Upstox workspace</button><button class="button subtle" type="button" data-action="use-source" data-source="demo">Open demo</button></div></section>
    <section class="panel content-card"><h2>NVIDIA DeepSeek</h2>${statusTag(s.status?.ai_configured ? 'live' : 'demo', s.status?.ai_configured ? 'Key configured' : 'Key required')}
    <p>Set <code>NVIDIA_API_KEY</code> in <code>.env</code> and restart. Enter a DeepSeek model ID in <code>NVIDIA_MODEL</code> to override catalog discovery.</p>
    <p>${s.status?.ai_model ? 'Model override · ' + esc(s.status.ai_model) : 'DeepSeek model discovery is enabled.'} Hosted availability depends on your NVIDIA account.</p><p><a href="https://build.nvidia.com/explore/discover" rel="noreferrer" target="_blank">NVIDIA API catalog</a></p></section>
    <section class="panel content-card full"><h2>Import a replay session</h2><p>Import one IST trading date in UTF-8 CSV with timestamp, symbol, open, high, low, close, and volume columns. An optional baseline column enables scoring.</p>
    <form class="form-grid" id="import-form"><label>CSV file<input type="file" name="file" accept=".csv,text/csv" required></label><button type="submit" class="button primary">Import candles</button></form>
    <p>Demo and reconstructed sessions are labeled separately from recorded Upstox revisions. Data is stored in the local SQLite file.</p></section></div>`;
}

function learn(s) {
  const complete = new Set(s.desk.lessons.map(x => x.id));
  return `<section class="panel content-card"><h2>Terminal guides</h2><p>${complete.size} of ${Object.keys(lesson).length} complete</p>
      ${Object.entries(lesson).map(([id, [title, text]]) => `<details class="lesson"><summary>${esc(title)} ${complete.has(id) ? '<span class="up">✓</span>' : ''}</summary><p>${esc(text)}</p>${complete.has(id) ? '' : `<button class="button" type="button" data-action="finish-lesson" data-id="${id}">Mark complete</button>`}</details>`).join('')}</section>`;
}

export function renderDesk(view, s) {
  const render = {watchlist, alerts, journal, notes, assistant, learn, settings, options}[view];
  if (!render) return '';
  const known = new Set(['NIFTY', 'BANKNIFTY', ...(s.board?.rows.map(r => r.symbol) || [])]);
  return `<div class="page-heading"><div><h1>${titles[view]}</h1><p>${subtitles[view]}</p></div></div>
    <datalist id="known-symbols">${[...known].map(symbol => '<option value="' + esc(symbol) + '"></option>').join('')}</datalist>${render(s)}`;
}
