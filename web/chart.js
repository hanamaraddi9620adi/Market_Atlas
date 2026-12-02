import {defaults, readLocal, studies, heikinAshi} from './studies.js';
const font = '11px "Cascadia Mono", Consolas, monospace';
const clock = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit'});
const rupee = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 2});

function palette() {
  const style = getComputedStyle(document.documentElement);
  const css = name => style.getPropertyValue(name).trim();
  return {green: css('--green'), red: css('--red'), gold: css('--gold'),
    muted: css('--chart-muted'), grid: css('--chart-grid'), border: css('--border'),
    light: document.documentElement.dataset.theme === 'light'};
}

function surface(canvas) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return null;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = font;
  return {ctx, width, height};
}

function segment(ctx, x1, y1, x2, y2, color, dash = []) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.setLineDash([]);
}

export function makeChart(canvas, tooltip, notify) {
  let model = {bars: [], zones: [], levels: [], vwap: []};
  let options = {...defaults}, computed = studies([]), transformed = [];
  let range = {count: null, offset: 0}, frame, cursor, drag, pending, drawingKey;
  let annotations = [], undone = [], tool = 'cursor', queued = false;
  let comparison = new Map(), comparedSymbol = '';
  const price = value => rupee.format(value);
  const paletteLines = {sma: '#78a7fb', ema: '#de90bf', upper: '#9893ea', lower: '#9893ea', rsi: '#b494e2', compare: '#5995f5'};
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const dateAt = ts => clock.format(ts * 1000);
  const pointCount = {horizontal: 1, vertical: 1, trend: 2, rectangle: 2, fib: 2, measure: 2};

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }
  function setTool(name) {
    tool = name;
    pending = cursor = null;
    canvas.dataset.tool = name;
    document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
    canvas.setAttribute('aria-label', tool === 'cursor' ? 'Interactive price chart. Drag to pan or scroll to zoom.' : 'Price chart drawing tool: ' + tool);
    schedule();
  }
  function store() {
    if (drawingKey) localStorage.setItem(drawingKey, JSON.stringify(annotations));
    syncHistory();
  }
  function syncHistory() {
    document.getElementById('undo-drawing').disabled = !annotations.length;
    document.getElementById('redo-drawing').disabled = !undone.length;
  }
  function undo() {
    if (!annotations.length) return;
    undone.push(annotations.pop()); pending = null; store(); schedule();
  }
  function redo() {
    if (!undone.length) return;
    annotations.push(undone.pop()); store(); schedule();
  }
  function reset() {
    range = {count: null, offset: 0}; cursor = pending = drag = null; schedule();
  }
  function zoom(factor, fraction = .5) {
    if (!frame) return;
    const old = frame.bars.length, length = model.bars.length;
    const count = clamp(Math.round(old * factor), Math.min(length, 6), length);
    const right = clamp(Math.round(frame.first + old * fraction + count * (1 - fraction)), count, length);
    range = {count, offset: length - right}; schedule();
  }

  function draw() {
    const size = surface(canvas);
    if (!size) return;
    const {ctx, width, height} = size;
    const {green, red, gold, muted, grid, border, light} = palette();
    ctx.fillStyle = getComputedStyle(canvas).getPropertyValue('--plot').trim();
    ctx.fillRect(0, 0, width, height);
    frame = null;
    tooltip.classList.add('hidden');
    const source = model.bars;
    const readout = document.getElementById('ohlc-readout');
    if (!source.length) { readout.textContent = 'Awaiting closed candles'; return; }
    const left = 8, right = width - (width < 475 ? 60 : 73), top = 12;
    const axisY = height - 24, rsiH = options.rsi ? Math.min(83, height * .22) : 0;
    const volH = options.volume ? Math.min(67, height * .14) : 0;
    const priceBottom = axisY - rsiH - volH - 7;
    const count = Math.min(source.length, range.count ?? Math.max(32, Math.floor((right - left) / 8.3)));
    range.offset = clamp(range.offset, 0, source.length - count);
    const end = source.length - range.offset, first = end - count;
    const bars = source.slice(first, end);
    const drawn = options.style === 'Heikin Ashi' ? transformed.slice(first, end) : bars;
    const step = (right - left) / (bars.length + 1.8);
    const x = i => left + (i + .65) * step;
    const timestampX = ts => {
      // Chart time compresses missing bars. Interpolate between neighbouring real timestamps.
      if (ts <= bars[0][0]) return x((ts - bars[0][0]) / (options.interval * 60));
      const i = bars.findIndex(b => b[0] >= ts);
      if (i < 0) return x(count - 1 + (ts - bars.at(-1)[0]) / (options.interval * 60));
      return x(i - 1 + (ts - bars[i - 1][0]) / (bars[i][0] - bars[i - 1][0]));
    };
    const lines = [];
    if (options.vwap) lines.push([model.vwap.slice(first, end), gold]);
    for (const key of ['sma', 'ema', 'upper', 'lower']) {
      if (options[key] || (options.bands && ['upper','lower'].includes(key))) lines.push([computed[key].slice(first,end), paletteLines[key]]);
    }
    const shared = bars.find(bar => comparison.has(bar[0]));
    if (shared) {
      const scale = shared[4] / comparison.get(shared[0]);
      lines.push([bars.map(b => comparison.has(b[0]) ? comparison.get(b[0]) * scale : null), paletteLines.compare]);
    }
    const values = [...drawn.flatMap(b => [b[2], b[3]]), ...lines.flatMap(([series]) => series.filter(Number.isFinite))];
    const min = Math.min(...values), max = Math.max(...values);
    const pad = Math.max((max - min) * .085, Math.abs(max) * .0002, .01);
    const hi = max + pad, lo = min - pad;
    const y = v => top + (hi - v) / (hi - lo) * (priceBottom - top);
    const priceAt = py => hi - (py - top) / (priceBottom - top) * (hi - lo);
    const stroke = (x1,y1,x2,y2,color,dash) => segment(ctx,x1,y1,x2,y2,color,dash);
    function series(nums, color, axis = y, fill = false) {
      ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 1.45;
      let active = false;
      nums.forEach((v, i) => {
        if (!Number.isFinite(v)) { active = false; return; }
        if (active) ctx.lineTo(x(i), axis(v)); else ctx.moveTo(x(i), axis(v));
        active = true;
      });
      ctx.stroke(); ctx.lineWidth = 1;
      if (fill && nums.length) {
        ctx.lineTo(x(nums.length - 1), priceBottom); ctx.lineTo(x(0), priceBottom); ctx.closePath();
        const fade = ctx.createLinearGradient(0, top, 0, priceBottom);
        fade.addColorStop(0, color + '55'); fade.addColorStop(1, color + '05'); ctx.fillStyle = fade; ctx.fill();
      }
    }
    ctx.textBaseline = 'middle';
    const ticks = Math.max(3, Math.floor((priceBottom - top) / 47));
    for (let i = 0; i <= ticks; i++) {
      const yy = top + (priceBottom - top) * i / ticks;
      stroke(left, yy, right, yy, grid);
      ctx.fillStyle = muted; ctx.fillText(price(priceAt(yy)), right + 6, yy);
    }
    const labels = Math.min(count, Math.max(2, Math.floor((right - left) / 89)));
    for (let i = 0; i < labels; i++) {
      const index = Math.round((count - 1) * i / (labels - 1 || 1));
      stroke(x(index), top, x(index), axisY, grid);
      ctx.fillStyle = muted; ctx.fillText(dateAt(bars[index][0]), clamp(x(index)-15, 3, right-30), height-10);
    }
    stroke(right, 0, right, axisY, border); stroke(left, axisY, right, axisY, border);
    ctx.save(); ctx.beginPath(); ctx.rect(left,top,right-left,priceBottom-top); ctx.clip();
    if (options.zones) {
      for (const z of model.zones) {
        // A zone becomes actionable at the close of its formation bar on any display interval.
        const x1 = Math.max(left, timestampX(z.formed_at)), x2 = z.invalidated_at ? Math.min(right, timestampX(z.invalidated_at)) : right;
        if (x1 >= x2) continue;
        const color = z.side === 'bullish' ? green : red;
        ctx.fillStyle = color + '13'; ctx.fillRect(x1,y(z.high),x2-x1,y(z.low)-y(z.high));
        stroke(x1,y(z.high),x2,y(z.high),color+'75'); stroke(x1,y(z.low),x2,y(z.low),color+'55');
      }
      for (const level of model.levels.filter(l=>l.kind==='reference')) stroke(x(Math.floor(count/2)),y(level.price),right,y(level.price),gold+'88',[2,4]);
    }
    const body = Math.max(1, Math.min(18,step*.68));
    if (['Line','Area'].includes(options.style)) series(bars.map(b=>b[4]),'#568ff1',y,options.style==='Area');
    else drawn.forEach(([,o,h,l,c],i) => {
      const color = c >= o ? green : red;
      stroke(x(i),y(h),x(i),y(l),color);
      if (options.style === 'Bars') { stroke(x(i)-body/2,y(o),x(i),y(o),color); stroke(x(i),y(c),x(i)+body/2,y(c),color); }
      else { ctx.fillStyle=color; ctx.fillRect(x(i)-body/2,Math.min(y(o),y(c)),body,Math.max(1.2,Math.abs(y(o)-y(c)))); }
    });
    lines.forEach(([nums,color])=>series(nums,color));
    function paintAnnotation(a, b, type, preview = false) {
      const ax = timestampX(a.t), ay = y(a.p), bx = b ? timestampX(b.t) : ax, by = b ? y(b.p) : ay;
      const color = light ? '#315fc6' : '#79a5ff', dash = preview ? [4,3] : [];
      if (type === 'horizontal') stroke(left,ay,right,ay,color,dash);
      if (type === 'vertical') stroke(ax,top,ax,priceBottom,color,dash);
      if (!b) return;
      if (type === 'trend') stroke(ax,ay,bx,by,color,dash);
      if (type === 'rectangle' || type === 'measure') {
        ctx.fillStyle = color+'22'; ctx.fillRect(ax,ay,bx-ax,by-ay); ctx.strokeStyle = color; ctx.strokeRect(ax,ay,bx-ax,by-ay);
        if (type === 'measure') { ctx.fillStyle = color; ctx.fillText(price(b.p-a.p)+'  '+((b.p/a.p-1)*100).toFixed(2)+'%  ·  '+Math.round(Math.abs(b.t-a.t)/60)+'m',Math.max(left+2,Math.min(ax,bx)+3),clamp(Math.min(ay,by)-9,top+9,priceBottom-9)); }
      }
      if (type === 'fib') for (const ratio of [0,.236,.382,.5,.618,.786,1]) {
        const val = b.p+(a.p-b.p)*ratio, yy=y(val);
        stroke(ax,yy,bx,yy,color+'aa',dash);
        ctx.fillStyle=color; ctx.fillText(String(ratio),Math.min(ax,bx)+3,yy-6);
      }
    }
    for (const a of annotations) if (a.a.t <= source.at(-1)[0] && (!a.b || a.b.t <= source.at(-1)[0])) paintAnnotation(a.a,a.b,a.type);
    const index = cursor ? clamp(Math.round((cursor.x-left)/step-.65),0,count-1) : count-1;
    const bar = bars[index];
    if (pending && cursor) paintAnnotation(pending,{t:bar[0],p:priceAt(cursor.y)},tool,true);
    const current = source.at(-1), lastY = y(current[4]), lastColor = current[4]>=current[1]?green:red;
    stroke(left,lastY,right,lastY,lastColor+'99',[2,4]);
    ctx.restore();
    if (lastY >= top && lastY <= priceBottom) {
      ctx.fillStyle=lastColor; ctx.fillRect(right,lastY-9,width-right,18); ctx.fillStyle=light?'#fff':'#0a1417';ctx.fillText(price(current[4]),right+5,lastY);
    }
    if (options.volume) {
      const base = axisY-rsiH-2, peak = Math.max(1,...bars.map(b=>b[5]));
      bars.forEach((b,i)=>{ const h=b[5]/peak*(volH-6);ctx.fillStyle=(b[4]>=b[1]?green:red)+'7a'; ctx.fillRect(x(i)-body/2,base-h,body,h); });
      ctx.fillStyle=muted;ctx.fillText('Vol',right+6,base-volH/2);
    }
    if (options.rsi) {
      const base = axisY-rsiH, ry = v=>axisY-6-v/100*(rsiH-12);
      stroke(left,base,right,base,border);
      for (const v of [30,70]) {stroke(left,ry(v),right,ry(v),grid,[3,3]);ctx.fillStyle=muted;ctx.fillText(String(v),right+6,ry(v));}
      series(computed.rsi.slice(first,end),paletteLines.rsi,ry);
      ctx.fillStyle=paletteLines.rsi;ctx.fillText('RSI 14',left+3,base+9);
    }
    if (cursor && cursor.x >= left && cursor.x <= right && cursor.y >= top && cursor.y <= axisY) {
      stroke(x(index),top,x(index),axisY,muted,[3,4]); stroke(left,cursor.y,right,cursor.y,muted,[3,4]);
      if (cursor.y <= priceBottom) { ctx.fillStyle=light?'#394963':'#3e4b64';ctx.fillRect(right,cursor.y-9,width-right,18);ctx.fillStyle='#fff';ctx.fillText(price(priceAt(cursor.y)),right+5,cursor.y); }
      ctx.fillStyle=light?'#394963':'#3e4b64';ctx.fillRect(clamp(x(index)-20,0,right-42),axisY,43,20);ctx.fillStyle='#fff';ctx.fillText(dateAt(bar[0]),clamp(x(index)-16,4,right-38),axisY+10);
    }
    const display = options.style === 'Heikin Ashi' ? drawn[index] : bar;
    readout.textContent = [dateAt(bar[0])+' IST', ...(options.style==='Heikin Ashi'?['HA']:[]), ...['O','H','L','C'].map((label,i)=>label+' '+price(display[i+1])), 'Vol '+rupee.format(bar[5])].join('   ');
    readout.className = display[4]>=display[1]?'up':'down';
    frame = {bars,first,left,right,step,top,priceBottom,priceAt};
  }

  function position(event) {
    const box=canvas.getBoundingClientRect();
    return {x:event.clientX-box.left,y:event.clientY-box.top};
  }
  canvas.addEventListener('pointerdown', event=>{
    if (event.button!==0 || !frame) return;
    cursor=position(event);
    if (cursor.x<frame.left || cursor.x>frame.right) return;
    if (tool !== 'cursor') {
      if (cursor.y<frame.top || cursor.y>frame.priceBottom) return;
      const idx=clamp(Math.round((cursor.x-frame.left)/frame.step-.65),0,frame.bars.length-1);
      const point={t:frame.bars[idx][0],p:frame.priceAt(cursor.y)};
      if (pointCount[tool]===2 && !pending) {pending=point; notify('Select the second point.');}
      else {
        annotations.push({type:tool,a:pending??point,b:pending?point:null});
        undone=[]; store();setTool('cursor');
      }
    } else {drag={x:event.clientX,offset:range.offset};canvas.setPointerCapture(event.pointerId);}
    schedule();
  });
  canvas.addEventListener('pointermove',event=>{
    if (!frame) return;
    cursor=position(event);
    if (drag) range.offset=clamp(drag.offset+Math.round((event.clientX-drag.x)/frame.step),0,model.bars.length-frame.bars.length);
    schedule();
  });
  canvas.addEventListener('pointerleave',()=>{if(!drag) cursor=null;schedule();});
  for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event,()=>{drag=null;});
  canvas.addEventListener('wheel',event=>{
    if(!frame) return;
    event.preventDefault();zoom(event.deltaY>0?1.18:.84,clamp((position(event).x-frame.left)/(frame.right-frame.left),0,1));
  },{passive:false});
  canvas.addEventListener('dblclick',reset);
  new ResizeObserver(schedule).observe(canvas);
  return {
    update(next, settings) {
      const key = 'atlas-draw-v1:'+JSON.stringify([settings.board?.session??'',settings.symbol]);
      if (key!==drawingKey) { drawingKey=key; annotations=readLocal(key,[]); undone=[]; reset(); syncHistory(); }
      if (options.interval!==settings.interval) reset();
      if (next.bars!==model.bars) { computed=studies(next.bars);transformed=heikinAshi(next.bars); }
      model=next; options={...settings}; schedule();
    },
    compare(bars, symbol) { comparison=new Map(bars.map(b=>[b[0],b[4]]));comparedSymbol=symbol;schedule(); },
    reset,draw:schedule,zoom,setTool,undo,redo,
    snapshot() {
      draw();
      const anchor=document.createElement('a'), copy=document.createElement('canvas');
      copy.width=canvas.width;copy.height=canvas.height+52;
      const ctx=copy.getContext('2d');ctx.fillStyle=getComputedStyle(canvas).getPropertyValue('--plot').trim();ctx.fillRect(0,0,copy.width,copy.height);
      ctx.fillStyle=palette().muted;ctx.font='16px system-ui';ctx.fillText([options.symbol,options.interval+'m',options.style,options.board?.day,options.board?.source,comparedSymbol?'vs '+comparedSymbol:''].filter(Boolean).join('  ·  '),10,29);
      ctx.drawImage(canvas,0,52);anchor.href=copy.toDataURL('image/png');anchor.download=(options.symbol||'atlas')+'-'+options.interval+'m.png';anchor.click();
    },
  };
}

export function drawBreadth(canvas, rows) {
  const sizing = surface(canvas);
  if (!sizing) return;
  const {ctx, width, height} = sizing;
  const {green, red, gold, muted, border} = palette();
  const fresh = rows.filter(row => row.fresh && row.change != null);
  const max = Math.max(1, ...fresh.map(row => Math.abs(row.change)));
  const mark = Math.ceil(max);
  const mid = width / 2;
  const baseline = height - 29;
  const bins = new Map();
  segment(ctx, 24, baseline, width - 24, baseline, border);
  segment(ctx, mid, 15, mid, baseline, muted, [3, 5]);
  ctx.fillStyle = muted;
  ctx.textAlign = 'center';
  ctx.fillText('−' + mark + '%', 25, height - 9);
  ctx.fillText('0%', mid, height - 9);
  ctx.fillText('+' + mark + '%', width - 25, height - 9);
  const plot = width - 54;
  for (const row of fresh.sort((a, b) => a.change - b.change)) {
    const x = mid + row.change / mark * (plot / 2);
    const bucket = Math.round(x / 8);
    const level = bins.get(bucket) ?? 0;
    bins.set(bucket, level + 1);
    ctx.beginPath();
    ctx.globalAlpha = row.pick ? .98 : .67;
    ctx.fillStyle = row.change > 0 ? green : row.change < 0 ? red : gold;
    ctx.arc(x, Math.max(11, baseline - 11 - level * 9), 3.1, 0, Math.PI * 2);
    ctx.fill();
    if (row.pick) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#d4e0e4';
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'start';
}
