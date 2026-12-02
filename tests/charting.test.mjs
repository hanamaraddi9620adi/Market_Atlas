import test from 'node:test';
import assert from 'node:assert/strict';
import {groupBars, studies, heikinAshi} from '../web/studies.js';
import {crossover, paperAccount} from '../web/research.js';
const start=19566;
const bars=Array.from({length:65},(_,i)=>[start+i*60,100+i,104+i,98+i,102+i,10+i]);
const data={bars,vwap:bars.map((_,i)=>100+i*.5),zones:[],levels:[]};
test('intervals align to the open and omit unfinished bars',()=>{
 for(const interval of [1,3,5,15,30,60]) {
  const r=groupBars(data,interval,start);
  assert.equal(r.bars.length,Math.floor(65/interval));
  const group=bars.slice(0,interval);
  assert.deepEqual(r.bars[0],[start,100,group.at(-1)[2],98,group.at(-1)[4],group.reduce((sum,b)=>sum+b[5],0)]);
  assert.equal(r.vwap[0],data.vwap[interval-1]);
 }
});
test('a missing one-minute candle omits only the affected aggregate',()=>{
 const trimmed={...data,bars:bars.filter((_,i)=>i!==6),vwap:data.vwap.filter((_,i)=>i!==6)};
 assert.deepEqual(groupBars(trimmed,5,start).bars.slice(0,2).map(b=>b[0]),[start,start+600]);
});
test('moving averages, Bollinger bands and Wilder RSI honour warm-up and known values',()=>{
 const s=studies(bars);
 assert.equal(s.sma[18],null);assert.equal(s.sma[19],111.5);assert.equal(s.ema[7],null);
 assert.equal(s.ema[8],106);assert.equal(s.ema[9],107);
 assert.ok(Math.abs(s.upper[19]-(111.5+2*Math.sqrt(33.25)))<1e-10);
 assert.equal(s.rsi[13],null);assert.equal(s.rsi[14],100);
 assert.equal(studies(bars.map(b=>[b[0],1,1,1,1,2])).rsi[20],50);
});
test('Heikin Ashi recurs from the previous synthetic bar',()=>{
 const h=heikinAshi(bars);assert.equal(h[0][1],101);assert.equal(h[0][4],101);
 assert.equal(h[1][1],101);assert.equal(h[1][4],102);assert.deepEqual(bars[1],[start+60,101,105,99,103,11]);
});
test('the crossover enters and exits only on later opens',()=>{
 const input=[10,10,9,12,11,6,7].map((c,i)=>[start+i*60,10,14,4,c,100]);
 const partial=crossover(input.slice(0,4),2,3,0,0);
 assert.equal(partial.qty,0);
 const r=crossover(input,2,3,0,0);
 assert.equal(r.trades.length,1);assert.equal(r.trades[0].entry,input[4][0]);assert.equal(r.trades[0].exit,input[6][0]);
 assert.equal(r.nav,100000); assert.ok(r.drawdown>0);
 assert.ok(crossover(input,2,3,2,1).nav<r.nav);
});
test('paper orders observe available time, same-minute order, balances and funds',()=>{
 const t=start+60;
 const buys=[{at:t,side:'buy',qty:2},{at:t,side:'sell',qty:1},{at:t,side:'sell',qty:99},{at:t,side:'buy',qty:100000}];
 assert.equal(paperAccount(buys,bars.slice(0,1),t-1).rows.length,0);
 assert.equal(paperAccount(buys,bars.slice(0,1),t).rows[0].status,'Pending');
 const a=paperAccount(buys,bars.slice(0,2),t+60);
 assert.deepEqual(a.rows.map(r=>r.status),['Filled','Filled','Insufficient shares','Insufficient cash']);
 assert.equal(a.rows[0].fill,101);assert.equal(a.quantity,1);assert.equal(a.nav,100002);
});

