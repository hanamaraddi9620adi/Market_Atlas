import {$, esc, money, fmt, timeLabel, direction, pct} from './common.js';
import {readLocal} from './studies.js';

const startingCash = 100000;
const basis = 10000;

// A signal observed at a bar close can first fill at the following available bar open.
export function crossover(bars, fast, slow, costBps, slipBps) {
  const cost = costBps / basis, slip = slipBps / basis;
  let cash = startingCash, qty = 0, position, peak = cash, drawdown = 0;
  let fastSum = 0, slowSum = 0, previous, nextOrder;
  const trades = [], equity = [];
  for (let i=0; i<bars.length; i++) {
    const [ts, open,,,close] = bars[i];
    if (nextOrder === 'buy' && !qty) {
      const fill = open * (1 + slip);
      qty = Math.floor(cash / (fill * (1 + cost)));
      if (qty) { position = {ts, fill, cost:qty*fill*(1+cost)}; cash -= position.cost; }
    } else if (nextOrder === 'sell' && qty) {
      const fill = open * (1-slip), proceeds = qty*fill*(1-cost);
      trades.push({entry:position.ts, exit:ts, quantity:qty, buy:position.fill, sell:fill, pnl:proceeds-position.cost});
      cash += proceeds; qty = 0; position = null;
    }
    const nav = cash + qty*close;
    equity.push(nav); peak = Math.max(nav,peak); drawdown=Math.max(drawdown,100*(peak-nav)/peak);
    fastSum += close - (i>=fast ? bars[i-fast][4] : 0);
    slowSum += close - (i>=slow ? bars[i-slow][4] : 0);
    nextOrder = null;
    if (i+1>=slow) {
      const spread=fastSum/fast - slowSum/slow;
      if (previous != null && previous<=0 && spread>0 && !qty) nextOrder='buy';
      if (previous != null && previous>=0 && spread<0 && qty) nextOrder='sell';
      previous=spread;
    }
  }
  return {trades, equity, drawdown, nav:equity.at(-1)??startingCash, qty};
}

// Recompute the simulated account at the cursor, including same-time orders in creation order.
export function paperAccount(orders,bars,asOf) {
  let cash=startingCash, quantity=0;
  const rows=[];
  for (const order of [...orders].sort((a,b)=>a.at-b.at)) {
    if (order.at>asOf) continue;
    const bar=bars.find(b=>b[0]>=order.at && b[0]+60<=asOf);
    let status='Pending', fill;
    if (bar) {
      fill=bar[1];
      if (order.side==='buy' && cash<order.qty*fill) status='Insufficient cash';
      else if (order.side==='sell' && quantity<order.qty) status='Insufficient shares';
      else {
        status='Filled';
        const signed=order.side==='buy'?order.qty:-order.qty;
        cash-=signed*fill;quantity+=signed;
      }
    }
    rows.push({...order,status,fill:status==='Filled'?fill:null});
  }
  const mark=bars.at(-1)?.[4]??0;
  return {cash,quantity,nav:cash+quantity*mark,rows};
}

function stats(items) {
  return '<dl class="lab-stats">'+items.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
}
function table(headers, rows) {
  if (!rows.length) return '';
  return '<div class="lab-table table-wrap"><table><thead><tr>'+headers.map(t=>'<th>'+esc(t)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
export function researchDesk(s,notify) {
  let tab='summary', settings={fast:5,slow:15,cost:2,slip:1}, side='buy', size=1, currentKey='', orders=[], account;
  const key=()=> 'atlas-paper-v1:'+JSON.stringify([s.board?.session,s.symbol]);
  function render() {
    $('research-tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.lab===tab)));
    $('setup-content').classList.toggle('hidden',tab!=='summary');
    $('lab-content').classList.toggle('hidden',tab==='summary');
    $('strategy-controls').classList.toggle('hidden',tab!=='strategy');
    $('paper-controls').classList.toggle('hidden',tab!=='paper');
    if (tab==='summary') return;
    const output=$('lab-output');
    if (!s.chart || !s.board || !s.minutes) { $('paper-undo').disabled=true; output.textContent='Waiting for the selected chart.';return;}
    if (tab==='strategy') {
      const {fast,slow,cost,slip}=settings, bars=s.chart.bars;
      const result=crossover(bars,fast,slow,cost,slip);
      const wins=result.trades.filter(t=>t.pnl>0).length;
      output.innerHTML=stats([['Equity',money(result.nav)],['Return',pct(100*(result.nav/startingCash-1))],['Max drawdown',fmt.format(result.drawdown)+'%'],['Closed trades',String(result.trades.length)],['Win rate',result.trades.length?fmt.format(100*wins/result.trades.length)+'%':'—'],['Open shares',String(result.qty)]])+
       '<p>'+esc(s.symbol)+' · '+s.interval+'m · '+bars.length+' closed bars. '+(bars.length<slow+1?'More bars are needed for the selected periods. ':'')+'Signals use actual closes. Fills use the following bar’s open, adjusted for costs. Open positions are marked at the replay cursor.</p>'+
       table(['Entry IST','Exit IST','Shares','Entry ₹','Exit ₹','Net P&L'],result.trades.slice().reverse().map(t=>[timeLabel(t.entry),timeLabel(t.exit),t.quantity,fmt.format(t.buy),fmt.format(t.sell),money(t.pnl)]));
      return;
    }
    if (currentKey!==key()) {currentKey=key();orders=readLocal(currentKey,[]);}
    account=paperAccount(orders,s.minutes.bars,s.board.as_of);
    $('paper-undo').disabled=!orders.length || orders.at(-1).at>s.board.as_of;
    output.innerHTML=stats([['Simulated cash',money(account.cash)],['Shares held',String(account.quantity)],['Equity',money(account.nav)],['P&L',money(account.nav-startingCash)]])+
      '<p>'+esc(s.symbol)+' · ₹1,00,000 starting cash per symbol and session. Simulated orders fill at the next available one-minute open after placement once that candle closes. Zero fees and slippage.</p>'+
      table(['Placed IST','Side','Qty','Fill price','Status'],account.rows.slice().reverse().map(r=>[timeLabel(r.at),r.side,r.qty,r.fill==null?'—':money(r.fill),r.status]));
  }
  $('research-tabs').onclick=e=>{const b=e.target.closest('[data-lab]');if(b){tab=b.dataset.lab;render();}};
  $('strategy-controls').onsubmit=e=>{
    e.preventDefault();const f=new FormData(e.target);
    const next=Object.fromEntries(['fast','slow','cost','slip'].map(k=>[k,Number(f.get(k))]));
    if (next.fast>=next.slow) {notify('The fast period must be shorter than the slow period.');return;}
    settings=next;render();
  };
  $('paper-controls').onsubmit=e=>{
    e.preventDefault();
    if(!s.board||!s.chart||!s.minutes?.bars.length)return;
    side=e.submitter?.value;size=Number(new FormData(e.target).get('qty'));
    if(!['buy','sell'].includes(side)||!Number.isSafeInteger(size)||size<1||size>100000)return;
    if(s.board.minute>=s.board.max_minute && (s.board.session==='demo'||s.choice!=='live')) {
      notify('Move the replay earlier to leave a candle for the fill.');return;
    }
    orders=readLocal(key(),[]);
    orders.push({at:s.board.as_of,side,qty:size});
    localStorage.setItem(key(),JSON.stringify(orders));render();notify('Paper order queued for the next available minute.');
  };
  $('paper-undo').onclick=()=>{
    if (!s.minutes || !s.board || key()!==currentKey) return;
    orders=readLocal(currentKey,[]);
    if (!orders.length || orders.at(-1).at>s.board.as_of) return;
    orders.pop();
    localStorage.setItem(currentKey,JSON.stringify(orders));render();notify('Last simulated ticket removed.');
  };
  return {render};
}
