// Each input bar is [opening timestamp, open, high, low, close, volume].
export const intervals = [1, 3, 5, 15, 30, 60];
export const styles = ['Candles', 'Bars', 'Line', 'Area', 'Heikin Ashi'];
export const defaults = {interval: 5, style: 'Candles', volume: true, vwap: true, zones: true, sma: false, ema: false, bands: false, rsi: false};

export function groupBars(source, interval, start) {
  if (interval === 1) return source;
  const bars = [], vwap = [];
  let batch = [], bucket;
  source.bars.forEach((bar, index) => {
    const base = start + Math.floor((bar[0] - start) / (interval * 60)) * interval * 60;
    if (base !== bucket) { batch = []; bucket = base; }
    batch.push(bar);
    if (batch.length !== interval || !batch.every((row, i) => row[0] === base + i * 60)) return;
    bars.push([base, batch[0][1], Math.max(...batch.map(row => row[2])),
      Math.min(...batch.map(row => row[3])), bar[4], batch.reduce((sum, row) => sum + row[5], 0)]);
    vwap.push(source.vwap[index]);
  });
  return {...source, bars, vwap};
}

export function heikinAshi(bars) {
  let prior;
  return bars.map(([ts, o, h, l, c, v]) => {
    const close = (o + h + l + c) / 4;
    const open = prior ? (prior[1] + prior[4]) / 2 : (o + c) / 2;
    prior = [ts, open, Math.max(h, open, close), Math.min(l, open, close), close, v];
    return prior;
  });
}

export function studies(bars) {
  const sma = [], ema = [], upper = [], lower = [], rsi = [];
  let average, gain = 0, loss = 0;
  bars.forEach((row, i) => {
    const close = row[4];
    const window = bars.slice(Math.max(0, i - 19), i + 1).map(b => b[4]);
    const mean = window.reduce((n, c) => n + c, 0) / window.length;
    const dev = Math.sqrt(window.reduce((n, c) => n + (c - mean) ** 2, 0) / window.length);
    sma.push(i >= 19 ? mean : null);
    upper.push(i >= 19 ? mean + 2 * dev : null);
    lower.push(i >= 19 ? mean - 2 * dev : null);
    if (i === 8) average = window.reduce((n, c) => n + c, 0) / 9;
    if (i > 8) average += .2 * (close - average);
    ema.push(average ?? null);
    if (i) {
      const change = close - bars[i - 1][4];
      const up = Math.max(change, 0), down = Math.max(-change, 0);
      if (i <= 14) { gain += up / 14; loss += down / 14; }
      else { gain = (13 * gain + up) / 14; loss = (13 * loss + down) / 14; }
    }
    rsi.push(i < 14 ? null : loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  });
  return {sma, ema, upper, lower, rsi};
}

export function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
export function readLayout() {
  const stored = readLocal('atlas-chart-layout-v1', {});
  const layout = {...defaults};
  for (const key of Object.keys(defaults)) if (typeof defaults[key] === 'boolean' && typeof stored[key] === 'boolean') layout[key] = stored[key];
  if (styles.includes(stored.style)) layout.style = stored.style;
  if (intervals.includes(stored.interval)) layout.interval = stored.interval;
  return layout;
}
