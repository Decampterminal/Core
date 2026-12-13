import {bucket,validBar} from "./candles.js";

const day=86400;
export const durations={"1m":60,"5m":300,"15m":900,"1h":3600,"4h":14400,"1d":day,"1w":7*day};
export const ranges={"1M":30,"3M":90,"1Y":365};
export const choicesFor=c=>Object.keys(c.kind==="candles" || c.kind==="widget"?durations:ranges);
export const defaultPeriod=c=>c.kind==="candles"?"1h":c.kind==="widget"?"1d":"3M";
const date=seconds=>new Date(seconds*1000).toISOString().slice(0,10);
function dayStamp(key) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const time=Date.parse(key+"T00:00:00Z")/1000;
  return Number.isFinite(time) && date(time)===key?time:NaN;
}
const number=value=>typeof value==="number" || (typeof value==="string" && /^\d+(\.\d+)?$/.test(value))?Number(value):NaN;

export function historyURL(c,period,now) {
  if(!choicesFor(c).includes(period)) throw Error("Unsupported time frame");
  if(c.kind==="sentiment") return "https://api.alternative.me/fng/?limit="+ranges[period];
  if(c.kind==="fx") return "https://api.frankfurter.dev/v1/"+date(now-(ranges[period]-1)*day)+
    "..?base="+c.sym+"&symbols="+c.quote;
  const seconds=durations[period];
  if(c.provider==="Upbit") {
    const unit=seconds<day?"minutes/"+seconds/60:period==="1d"?"days":"weeks";
    return "https://api.upbit.com/v1/candles/"+unit+"?market=KRW-"+c.sym+"&count=180";
  }
  if(c.provider==="Coinbase") return "https://api.exchange.coinbase.com/products/"+c.sym+
    "-USD/candles?granularity="+(period==="4h"?3600:period==="1w"?day:seconds);
  if(c.provider==="Binance") return "https://data-api.binance.vision/api/v3/klines?symbol="+c.sym+"USDT&interval="+period+"&limit=180";
  throw Error("Unknown provider");
}
export function validSample(c,period,b,now) {
  if(!b || !Number.isSafeInteger(b.time) || b.time<=0 || b.time>now || !Number.isFinite(b.close)) return false;
  if(c.kind==="candles") return validBar(b,durations[period],now);
  return b.time%day===0 && (c.kind==="sentiment"?Number.isInteger(b.close) && b.close>=0 && b.close<=100:b.close>0);
}
// Coinbase has native 1h and daily candles. Fold only consecutive, correctly
// aligned buckets. Neither the high/low nor the volume is inferred from closes.
function resample(source,small,big,now) {
  const grouped=new Map();
  for(const row of source) {
    const key=bucket(row.time,big);
    if(!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(row);
  }
  const bars=[];
  for(const [time,list] of grouped) {
    const last=list.at(-1);
    if(!list.every((b,i)=>b.time===time+i*small) || last.time+small<Math.min(time+big,now)) continue;
    bars.push({time,open:list[0].open,close:last.close,low:Math.min(...list.map(b=>b.low)),
      high:Math.max(...list.map(b=>b.high)),volume:list.reduce((n,b)=>n+b.volume,0)});
  }
  return bars;
}
function ordered(rows,valid) {
  if(!Array.isArray(rows) || !rows.length || rows.length>800) throw Error("Missing history");
  const sorted=rows.sort((a,b)=>a.time-b.time);
  if(!sorted.every((b,i)=>valid(b) && (!i || sorted[i-1].time<b.time))) throw Error("Invalid history");
  return sorted;
}
export function parseSeries(c,period,data,now) {
  if(!choicesFor(c).includes(period) || !["sentiment","fx","candles"].includes(c.kind)) throw Error("Unknown time frame");
  const valid=b=>validSample(c,period,b,now);
  if(c.kind==="sentiment") {
    if(data.metadata?.error || !Array.isArray(data.data)) throw Error("Missing sentiment");
    return ordered(data.data.map(d=>({time:number(d.timestamp),close:number(d.value),
      classification:["Extreme Fear","Fear","Neutral","Greed","Extreme Greed"].includes(d.value_classification)?
        d.value_classification:""})),valid).slice(-ranges[period]);
  }
  if(c.kind==="fx") {
    if(data.base!==c.sym || data.amount!==1 || !data.rates) throw Error("Wrong currency");
    return ordered(Object.entries(data.rates).map(([key,rate])=>({time:dayStamp(key),close:number(rate[c.quote])})),valid)
      .filter(b=>b.time>=bucket(now,day)-(ranges[period]-1)*day);
  }
  if(!Array.isArray(data) || data.length>800) throw Error("Missing candles");
  const seconds=durations[period];
  const mapped=data.map(row=>{
    if(c.provider==="Upbit") {
      if(row.market!=="KRW-"+c.sym || (row.unit!=null && row.unit*60!==seconds) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(row.candle_date_time_utc))
        throw Error("Unexpected pair");
      const time=Date.parse(row.candle_date_time_utc+"Z")/1000;
      if(!Number.isFinite(time) || new Date(time*1000).toISOString().slice(0,19)!==row.candle_date_time_utc) throw Error("Invalid UTC date");
      return {time,open:number(row.opening_price),
        high:number(row.high_price),low:number(row.low_price),close:number(row.trade_price),volume:number(row.candle_acc_trade_volume)};
    }
    if(!Array.isArray(row) || row.length<6) throw Error("Missing volume");
    if(c.provider==="Coinbase") {
      const [time,low,high,open,close,volume]=row.map(number);
      return {time,open,high,low,close,volume};
    }
    const [ms,open,high,low,close,volume,end]=row.map(number);
    if(end!==ms+seconds*1000-1) throw Error("Mismatched interval");
    return {time:ms/1000,open,high,low,close,volume};
  });
  if(c.provider==="Coinbase" && (period==="4h" || period==="1w")) {
    const small=period==="4h"?3600:day;
    return ordered(resample(ordered(mapped,b=>validBar(b,small,now)),small,seconds,now),valid);
  }
  return ordered(mapped,valid).slice(-180);
}
export function decodeTick(c,period,packet,now) {
  const k=packet?.k;
  if(c.provider!=="Binance" || packet?.e!=="kline" || packet.s!==c.sym+"USDT" ||
    !k || k.s!==packet.s || k.i!==period || !Number.isSafeInteger(packet.E) ||
    Math.abs(now-packet.E/1000)>90 || k.T!==k.t+durations[period]*1000-1) return;
  const bar={time:k.t/1000,open:number(k.o),high:number(k.h),low:number(k.l),close:number(k.c),volume:number(k.v)};
  if(validSample(c,period,bar,now) && bar.time+durations[period]>=now-5) return bar;
}
export function combineTick(rows,bar,period) {
  const previous=rows.at(-1);
  if(!previous || previous.time<bar.time-durations[period]) return null;
  if(previous.time>bar.time) return rows;
  if(previous.time===bar.time) {
    if(previous.open!==bar.open || previous.volume>bar.volume || previous.high>bar.high || previous.low<bar.low) return rows;
    return [...rows.slice(0,-1),bar];
  }
  return [...rows.slice(-179),bar];
}
export function average(rows,count,type="sma") {
  const values=[];
  let total=0,ema;
  for(let i=0;i<rows.length;i++) {
    total+=rows[i].close;
    if(i>=count) total-=rows[i-count].close;
    if(i<count-1) continue;
    ema=ema==null?total/count:ema+(rows[i].close-ema)*2/(count+1);
    values.push({time:rows[i].time,value:type==="ema"?ema:total/count});
  }
  return values;
}
export function bands(rows,period=20) {
  const upper=[],lower=[];
  for(const [i,mid] of average(rows,period).entries()) {
    const sd=Math.sqrt(rows.slice(i,i+period).reduce((sum,b)=>sum+(b.close-mid.value)**2,0)/period);
    upper.push({time:mid.time,value:mid.value+2*sd});
    lower.push({time:mid.time,value:mid.value-2*sd});
  }
  return [upper,lower];
}
export function rsi(rows,length=14) {
  const items=[];
  let up=0,down=0;
  for(let i=1;i<rows.length;i++) {
    const delta=rows[i].close-rows[i-1].close;
    const gain=Math.max(0,delta),loss=Math.max(0,-delta);
    if(i<=length) {up+=gain/length;down+=loss/length;}
    else {up=(up*(length-1)+gain)/length;down=(down*(length-1)+loss)/length;}
    if(i>=length) items.push({time:rows[i].time,value:up+down===0?50:100*up/(up+down)});
  }
  return items;
}

