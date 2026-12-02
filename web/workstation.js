import {$, esc, direction, fmt, money, pct, timeLabel} from './common.js';
import {defaults, intervals, styles} from './studies.js';

const paths = {
  cursor:'M12 3v6m0 6v6M3 12h6m6 0h6',
  trend:'M4 18 20 6M3 17h3v3H3zM18 4h3v3h-3z',
  horizontal:'M2 12h20M9 10h4v4H9z', vertical:'M12 2v20M10 9h4v4h-4z',
  rectangle:'M4 5h16v14H4zM3 4h3v3H3zM18 17h3v3h-3z',
  fib:'M3 5h18M3 10h14M3 14h18M3 19h14M4 19 19 5',
  measure:'m3 16 13-13 5 5L8 21zM13 6l3 3m-7 1 3 3m-7 1 3 3',
  undo:'M9 5 3 10l6 4M4 10h10a6 6 0 0 1 0 12',redo:'m15 5 6 5-6 4m5-4H10a6 6 0 0 0 0 12',
  studies:'m3 17 5-6 4 3 7-9M15 5h5v5',
  compare:'M12 2a10 10 0 1 0 .01 0M12 7v10m-5-5h10', search:'M16 16l5 5M10 3a7 7 0 1 0 .01 0',
  bell:'M4 17h16l-2-3v-3a6 6 0 0 0-12 0v3zM10 20h4',
  camera:'M3 7h4l2-3h6l2 3h4v13H3zM12 9a4 4 0 1 0 .01 0',
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
};
const svg = name => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
const tools = {cursor:'Crosshair and pan',trend:'Trend line',horizontal:'Horizontal line',vertical:'Vertical line',rectangle:'Rectangle',fib:'Fibonacci retracement',measure:'Measure price and time'};
const studyNames = {volume:['Volume','Traded shares per bar'],vwap:['Session VWAP','Volume-weighted typical price'],zones:['Order blocks','Confirmed five-minute zones'],sma:['SMA 20','Simple moving average'],ema:['EMA 9','Exponential moving average'],bands:['Bollinger bands','20 bars · 2 standard deviations'],rsi:['RSI 14','Wilder relative strength index']};
const colors = {volume:'#58b9ae', vwap:'#e7b861',zones:'#4baf82',sma:'#78a7fb',ema:'#de90bf',bands:'#9893ea',rsi:'#b494e2'};

export function workstation(state,chart,actions) {
  let list='market';
  let previousQuotes = {};
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=svg(el.dataset.icon));
  $('draw-rail').innerHTML=Object.entries(tools).map(([key,label])=>'<button class="rail-icon" data-tool="'+key+'" aria-pressed="'+(key==='cursor')+'" aria-label="'+label+'" title="'+label+'">'+svg(key)+'</button>').join('')+
    '<hr><button class="rail-icon" id="undo-drawing" title="Undo drawing" aria-label="Undo drawing" disabled>'+svg('undo')+'</button><button class="rail-icon" id="redo-drawing" title="Redo drawing" aria-label="Redo drawing" disabled>'+svg('redo')+'</button>';
  $('chart-interval').innerHTML=intervals.map(v=>'<option value="'+v+'">'+(v===60?'1h':v+'m')+'</option>').join('');
  $('chart-style').innerHTML=styles.map(v=>'<option>'+v+'</option>').join('');
  $('chart-interval').value=state.interval;$('chart-style').value=state.style;
  $('study-list').innerHTML=Object.entries(studyNames).map(([key,[name,info]])=>'<label class="study-option"><i style="background:'+colors[key]+'"></i><span><strong>'+name+'</strong><small>'+info+'</small></span><input type="checkbox" data-study="'+key+'" '+(state[key]?'checked':'')+'></label>').join('');
  function persist() {
    localStorage.setItem('atlas-chart-layout-v1', JSON.stringify(Object.fromEntries(Object.keys(defaults).map(key=>[key,state[key]]))));
  }
  function expanded(value) {
    document.body.classList.toggle('expanded-chart',value);
    $('chart-expand').setAttribute('aria-pressed',String(value));$('chart-expand').title=value?'Exit expanded chart':'Expand chart';
    $('chart-expand').setAttribute('aria-label',$('chart-expand').title);
  }
  $('draw-rail').addEventListener('click',e=>{
    const b=e.target.closest('[data-tool]');
    if (b) {chart.setTool(b.dataset.tool); if (b.dataset.tool!=='cursor') actions.notify(['horizontal','vertical'].includes(b.dataset.tool)?'Select a chart point.':'Select the first point.');}
  });
  $('undo-drawing').onclick=chart.undo;$('redo-drawing').onclick=chart.redo;
  $('chart-expand').onclick=()=>expanded(!document.body.classList.contains('expanded-chart'));
  $('zoom-in').onclick=()=>chart.zoom(.8);$('zoom-out').onclick=()=>chart.zoom(1.25);
  $('chart-save').onclick=()=>chart.snapshot();
  $('open-studies').onclick=()=>$('studies-dialog').showModal();
  $('chart-style').onchange=()=>{state.style=$('chart-style').value;persist();actions.render();};
  $('chart-interval').onchange=()=>{state.interval=Number($('chart-interval').value);persist();actions.interval();};
  $('study-list').onchange=e=>{state[e.target.dataset.study]=e.target.checked;persist();actions.render();};
  $('compare-symbol').onclick=()=>actions.search('compare');
  $('chart-find').onclick=$('rail-search').onclick=()=>actions.search();
  $('chart-alert').onclick=()=>{expanded(false);actions.go('alerts');const form=$('alert-form');if(form) {form.elements.symbol.value=state.symbol;form.elements.threshold.focus();}};
  $('close-nav').onclick=actions.closeMenu;
  document.addEventListener('click',e=>{
    if ($('sidebar').classList.contains('open') && !e.target.closest('#sidebar,#menu-toggle')) actions.closeMenu();
    const btn=e.target.closest('[data-list]');
    if(btn){list=btn.dataset.list;renderQuotes();}
    if(e.target.closest('#uncompare')) actions.uncompare();
  });
  document.addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable=true]')) return;
    if (e.key==='Escape'){expanded(false);actions.closeMenu();chart.setTool('cursor');return;}
    if(!['chart','scanner','replay'].includes(state.view))return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)chart.redo();else chart.undo();}
    if(e.altKey&&['h','v','t','f'].includes(e.key.toLowerCase())){e.preventDefault();chart.setTool(({h:'horizontal',v:'vertical',t:'trend',f:'fib'})[e.key.toLowerCase()]);}
    if(e.target.id==='price-chart') {
      if (['+','=','-','Home'].includes(e.key)) {e.preventDefault(); if(e.key==='Home')chart.reset();else chart.zoom(e.key==='-'?1.25:.8);}
    }
  });
  function renderQuotes() {
    if (previousQuotes.board === state.board && previousQuotes.watchlist === state.desk.watchlist &&
        previousQuotes.symbol === state.symbol && previousQuotes.list === list) return;
    const boardChanged = previousQuotes.board !== state.board;
    previousQuotes = {board: state.board, watchlist: state.desk.watchlist, symbol: state.symbol, list};
    const rows=state.board?.rows??[], bySymbol=new Map(rows.map(r=>[r.symbol,r]));
    const symbols=['RELIANCE','HDFCBANK','TCS','INFY','ICICIBANK','SBIN'];
    const tape=[...new Set([...symbols.filter(s=>bySymbol.has(s)),...rows.map(r=>r.symbol)])].slice(0,6);
    if (boardChanged) $('quote-tape').innerHTML=tape.map(s=>{const r=bySymbol.get(s);return '<button data-symbol="'+esc(s)+'"><strong>'+esc(s)+'</strong><span>'+fmt.format(r.price)+'</span><b class="'+direction(r.change)+'">'+pct(r.change)+'</b></button>';}).join('');
    const shown=list==='watch'?state.desk.watchlist.map(w=>bySymbol.get(w.symbol)??{symbol:w.symbol}):[...rows].sort((a,b)=>a.symbol.localeCompare(b.symbol));
    const focusedSymbol = $('quote-list').contains(document.activeElement) ? document.activeElement.dataset.symbol : null;
    $('quote-list').innerHTML=shown.map(r=>'<tr class="'+(r.symbol===state.symbol?'current':'')+'" data-row-symbol="'+esc(r.symbol)+'"><td><button data-symbol="'+esc(r.symbol)+'">'+esc(r.symbol)+'</button></td><td>'+(r.price==null?'—':fmt.format(r.price))+'</td><td class="'+direction(r.change)+'">'+pct(r.change)+'</td></tr>').join('')||'<tr><td colspan="3" class="empty-row">'+(list==='watch'?'Star a symbol to add it here.':'Waiting for session quotes.')+'</td></tr>';
    document.querySelectorAll('[data-list]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.list===list)));
    if (focusedSymbol) [...$('quote-list').querySelectorAll('button')].find(b=>b.dataset.symbol===focusedSymbol)?.focus({preventScroll:true});
    const row=bySymbol.get(state.symbol);
    $('quote-detail').innerHTML='<div class="detail-label">Instrument details</div><h3>'+esc(state.symbol)+'</h3><p>'+esc(row?.name??'')+'</p><dl>'+[['Exchange','NSE'],['Sector',row?.sector??'—'],['From open',pct(row?.change)],['As of',timeLabel(state.board?.as_of)+' IST']].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>';
  }
  function render() {
    $('tool-symbol').textContent=state.symbol;
    $('study-legend').innerHTML=Object.entries(studyNames).filter(([k])=>state[k]).map(([k,[name]])=>'<span><i style="background:'+colors[k]+'"></i>'+name+'</span>').join('')+
      (state.compare?'<button id="uncompare" title="Remove comparison">× '+esc(state.compare)+' · rebased'+(state.compareUnavailable?' · unavailable':'')+'</button>':'');
    $('chart-save').disabled=!state.chart?.bars.length;
    renderQuotes();
  }
  return {render,expanded};
}
