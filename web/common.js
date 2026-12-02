export const $ = id => document.getElementById(id);
export const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
export const fmt = new Intl.NumberFormat('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
export const integer = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 0});
export const clock = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit'});
const dateFmt = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric'});
export const dateLabel = date => dateFmt.format(new Date(date + 'T00:00:00Z'));
export const timeLabel = seconds => seconds ? clock.format(seconds * 1000) : '—';
export const money = n => n == null ? '—' : '₹' + fmt.format(n);
export const pct = n => n == null ? '—' : (n > 0 ? '+' : '') + fmt.format(n) + '%';
export const direction = n => n > 0 ? 'up' : n < 0 ? 'down' : 'muted';
export const dayNow = () => new Date().toLocaleDateString('sv-SE', {timeZone: 'Asia/Kolkata'});

export async function get(path, options) {
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) {
    const detail = value?.detail;
    if (Array.isArray(detail)) {
      throw new Error(detail.slice(0, 3).map(entry => (entry.loc?.at(-1) ? entry.loc.at(-1) + ' — ' : '') + entry.msg).join('. '));
    }
    throw new Error(detail || 'The local request failed.');
  }
  return value;
}

export const send = (path, method, body) => get(path, {method, headers: {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
