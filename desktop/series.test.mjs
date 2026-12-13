import test from "node:test";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {catalog,library,lookup,libraryChart,findCharts,tagFor,mention,groups,validSymbol} from "../previews/chart-catalog.js";
import {parseSeries,historyURL,durations,choicesFor,defaultPeriod,decodeTick,combineTick,average,bands,rsi} from "../previews/series-data.js";
import {bucket} from "../previews/candles.js";
import {chartURL,wrapperURL,widgetDocument} from "./chart-frame.cjs";
import {documentResponse,externalLink} from "./policy.cjs";

const day=86400,hour=3600,mon=Date.UTC(2026,0,5)/1000;
const series=key=>lookup("series:"+key);
const btc=series("BTC"),usd=series("USD-BTC"),krw=series("KRW-BTC"),fear=series("FNG"),fx=series("USDKRW");
const kline=(time,width=hour)=>[time*1000,"100","105","95","102","24.5",(time+width)*1000-1];
const last={time:mon,open:100,high:105,low:95,close:102,volume:24.5};
const message=(at=mon+600)=>({e:"kline",E:at*1000,s:"BTCUSDT",k:{
  t:mon*1000,T:(mon+hour)*1000-1,s:"BTCUSDT",i:"1h",o:"100",h:"105",l:"95",c:"102",v:"24.5"}});
test("the built-in browser groups are populated and use one stable ID per market",()=>{
  assert(library.length>=110);
  assert.equal(new Set(library.map(c=>c.id)).size,library.length);
  for(const g of groups.filter(g=>!["All","Favorites"].includes(g))) assert(findCharts("",g).length>0);
  for(const chart of library) {
    assert.equal(libraryChart(chart.id),chart);
    if(chart.kind==="pool") continue;
    assert.equal(lookup(chart.id),chart);
    assert.equal(mention(tagFor(chart))[0]?.id,chart.id);
    assert(choicesFor(chart).includes(defaultPeriod(chart)));
    if(chart.tv) assert(externalLink(chartURL(chart.tv)));
    if(chart.kind==="widget") assert.equal(typeof chart.external,"boolean");
  }
});
test("English searches distinguish public sentiment, VIX, VIXY and local currencies",()=>{
  for(const [term,id] of [["sentiment","series:FNG"],["fear index","series:FNG"],["VIX","tv:CBOE:VIX"],
    ["bitcoin","series:BTC"],["btc/usd","series:USD-BTC"],["BTC KRW","series:KRW-BTC"],
    ["usdkrw","series:USDKRW"],["nasdaq 100","tv:NASDAQ:NDX"],["apple","tv:NASDAQ:AAPL"],["JUP","chart:JUP"]]) {
    assert.equal(findCharts(term)[0]?.id,id,term);
  }
  assert(library.every(chart=>!/[\uac00-\ud7a3]/u.test(chart.search)));
  assert.deepEqual(findCharts("\ube44\ud2b8\ucf54\uc778"),[]);
  assert(lookup("tv:CBOE:VIX").external);
  assert(!lookup("tv:AMEX:VIXY").external);
  assert.equal(findCharts("btc","Stocks").length,0);
  assert.deepEqual(findCharts("","Favorites",["broken",btc.id,"chart:JUP"]).map(c=>c.id),[btc.id,"chart:JUP"]);
});
test("custom tickers survive reload and mentions retain the provider and continuous futures suffix",()=>{
  for(const term of ["CME_MINI:ES1!","NYSE:BRK.B","OANDA:AUDCAD","HOODUSDT"]) {
    const chart=findCharts(term)[0];
    assert.deepEqual(lookup(chart.id),chart);
    assert.equal(mention("Open "+tagFor(chart)+".")[0].id,chart.id);
  }
  assert.deepEqual(mention("오늘 $btc! $BTC $AAPL $KRW-BTC $ETH $NVDA").map(c=>c.id),
    ["series:BTC","tv:NASDAQ:AAPL","series:KRW-BTC","series:ETH"]);
  assert.equal(mention("price $40,000, my$BTC and $ABCXYZ").length,0);
});
test("untrusted chart URLs, markup and malformed names never become a symbol or frame",()=>{
  for(const invalid of ["https://example.org/","A:B\n","ABC:","A:</script>","X:../Y","X:Y?z","A:BRK..B",
    "TV:BRK B","x:a","A:BRK.B#","A:X%2f","A:AB'","A:.abc","X:Y"+("X".repeat(44))]) {
    assert(!validSymbol(invalid),invalid);
    assert(!lookup("tv:"+invalid));
    assert.throws(()=>widgetDocument(invalid,"1d"));
    assert.throws(()=>chartURL(invalid));
  }
  assert.throws(()=>wrapperURL("NASDAQ:AAPL","constructor"));
  assert.throws(()=>widgetDocument("NASDAQ:AAPL","1h/.."));
});
test("only an exact GET for the chart wrapper gets the remote loader and it has no app connect policy",async()=>{
  const respond=documentResponse("<script>0</script>");
  const url=wrapperURL("NASDAQ:AAPL","4h");
  const result=respond(new Request(url));
  assert.equal(result.status,200);
  const csp=result.headers.get("Content-Security-Policy");
  assert.match(csp,/frame-ancestors afterbell:\/\/room/);
  assert.match(csp,/script-src .*s3\.tradingview\.com\/external-embedding\/embed-widget-advanced-chart\.js/);
  assert.doesNotMatch(csp,/connect-src|wasm-unsafe-eval|unsafe-eval|script-src 'unsafe-inline'/);
  assert.equal(result.headers.get("Referrer-Policy"),"no-referrer");
  const html=await result.text();
  const signal=html.match(/<script>(.*?)<\/script>/)[1];
  assert(csp.includes("'sha256-"+createHash("sha256").update(signal).digest("base64")+"'"));
  assert.match(html,/"symbol":"NASDAQ:AAPL","interval":"240"/);
  assert.doesNotMatch(html,/afterbellRpc|afterbellConnection|privateKey|localhost/);
  for(const bad of [url+"?k=1",url+"/suffix",url.replace("4h","__proto__"),url.replace("chart/","wrong/")])
    assert.equal(respond(new Request(bad)).status,404);
  assert.equal(respond(new Request(url,{method:"POST"})).status,404);
  assert(!externalLink(chartURL("NASDAQ:AAPL")+"&url=https://example.org/"));
  assert(!externalLink(url));
});
test("provider routes have fixed origins, correct buckets and a separate Korean won market",()=>{
  for(const c of catalog.values()) {
    if(c.kind==="widget") {assert.throws(()=>historyURL(c,"1h",mon));continue;}
    for(const p of choicesFor(c)) {
      const url=new URL(historyURL(c,p,mon));
      assert.equal(url.protocol,"https:");
      assert(["api.upbit.com","api.exchange.coinbase.com","api.frankfurter.dev","api.alternative.me",
        "data-api.binance.vision"].includes(url.hostname));
      assert(!url.username && !url.password);
    }
  }
  assert.match(historyURL(krw,"4h",mon),/minutes\/240\?market=KRW-BTC/);
  assert.match(historyURL(usd,"1w",mon),/granularity=86400$/);
  assert.match(historyURL(fear,"1Y",mon),/limit=365$/);
  assert.match(historyURL(fx,"1M",mon),/base=USD&symbols=KRW/);
  assert.throws(()=>historyURL(fear,"1h",mon));
});
test("binance klines are sorted, aligned and validated for all supported periods",()=>{
  for(const [period,width] of Object.entries(durations)) {
    assert.equal(bucket(mon,width),mon);
    const data=[kline(mon,width),kline(mon-width,width)];
    const rows=parseSeries(btc,period,data,mon+1);
    assert.equal(rows[0].time,mon-width);assert.deepEqual(rows.at(-1),last);
  }
  for(const [which,value] of [[0,mon*1000+1],[1,-1],[2,"99"],[3,"103"],[4,null],[5,-1],[6,999]]) {
    const bad=kline(mon);bad[which]=value;
    assert.throws(()=>parseSeries(btc,"1h",[bad],mon));
  }
  for(const data of [[],[kline(mon+hour)],[kline(mon),kline(mon)],Array(801).fill(kline(mon))])
    assert.throws(()=>parseSeries(btc,"1h",data,mon));
});
test("coinbase 4h and Monday-based weekly aggregation preserve all OHLCV fields and skip holes",()=>{
  for(const [period,size,count] of [["4h",hour,4],["1w",day,7]]) {
    const raw=Array.from({length:count},(_,i)=>[mon+i*size,95-i,105+i,100+i,102+i,10+i]);
    const now=mon+count*size;
    assert.deepEqual(parseSeries(usd,period,[...raw].reverse(),now),[
      {time:mon,low:96-count,high:104+count,open:100,close:101+count,volume:count*10+(count-1)*count/2}]);
    for(const index of [0,1,count-1]) assert.throws(()=>parseSeries(usd,period,raw.filter((_,i)=>i!==index),now));
    assert.equal(parseSeries(usd,period,raw.slice(0,2),mon+size+30)[0].close,103);
  }
});
test("upbit candles require the selected pair, UTC time and interval",()=>{
  const row={market:"KRW-BTC",candle_date_time_utc:"2026-01-05T00:00:00",unit:60,
    opening_price:100,high_price:105,low_price:95,trade_price:102,candle_acc_trade_volume:24.5};
  assert.deepEqual(parseSeries(krw,"1h",[row],mon),[last]);
  for(const edit of [{market:"KRW-ETH"},{unit:240},{candle_date_time_utc:"2025-02-30T00:00:00"}])
    assert.throws(()=>parseSeries(krw,"1h",[{...row,...edit}],mon));
});
test("sentiment is a bounded daily observation with whitelisted labels including exact zero and 100",()=>{
  const one=(value,stamp=mon)=>({timestamp:String(stamp),value,value_classification:"Extreme Fear"});
  const rows=parseSeries(fear,"3M",{data:[one("0"),{...one("100",mon-day),value_classification:"<b>"}]},mon);
  assert.deepEqual(rows.map(b=>[b.close,b.classification]),[[100,""],[0,"Extreme Fear"]]);
  for(const invalid of [-1,"101",1.2,{},null,"",Infinity]) assert.throws(()=>parseSeries(fear,"1M",{data:[one(invalid)]},mon));
  assert.throws(()=>parseSeries(fear,"1M",{metadata:{error:"error"},data:[one(10)]},mon));
  assert.throws(()=>parseSeries(fear,"1M",{data:[one("40",mon+1)]},mon));
});
test("FX rates preserve market holidays, enforce base and quote, and never invent weekend values",()=>{
  const data={base:"USD",amount:1,rates:{"2026-01-05":{KRW:1470},"2026-01-02":{KRW:1460}}};
  assert.deepEqual(parseSeries(fx,"1M",data,mon),[{time:mon-3*day,close:1460},{time:mon,close:1470}]);
  for(const edit of [{amount:2},{base:"EUR"},{rates:{"2026-01-05":{JPY:55}}},{rates:{"2025-02-30":{KRW:7}}}])
    assert.throws(()=>parseSeries(fx,"1M",{...data,...edit},mon));
});
test("market stream ignores stale, mismatched or regressing ticks and requests a snapshot across gaps",()=>{
  const now=mon+600;
  assert.deepEqual(decodeTick(btc,"1h",message(),now),last);
  for(const edit of [{i:"1d"},{h:"80"},{s:"ETHUSDT"},{T:123}]) {
    const bad=message();Object.assign(bad.k,edit);
    assert.equal(decodeTick(btc,"1h",bad,now),undefined);
  }
  assert.equal(decodeTick(btc,"1h",message(now-91),now),undefined);
  const rows=[last];
  for(const edit of [{time:mon-hour},{volume:12},{low:96},{open:102},{high:104}])
    assert.equal(combineTick(rows,{...last,...edit},"1h"),rows);
  assert.equal(combineTick(rows,{...last,time:mon+hour*2},"1h"),null);
  assert.equal(combineTick(rows,{...last,time:mon+hour},"1h").length,2);
  assert.equal(combineTick(rows,{...last,close:104},"1h").at(-1).close,104);
});
test("moving averages and two standard deviation bands use actual closes only",()=>{
  const rows=[1,2,3,8].map((close,time)=>({time,close}));
  assert.deepEqual(average(rows,3),[{time:2,value:2},{time:3,value:13/3}]);
  assert.equal(average(rows,3,"ema").at(-1).value,5);
  const [hi,lo]=bands(rows,3);
  assert.equal(hi[0].value,2+2*Math.sqrt(2/3));assert.equal(lo[0].value,2-2*Math.sqrt(2/3));
  assert.equal(average(rows,20).length,0);
});
test("Wilder RSI has a 14-change warmup and handles rising, falling and flat prices",()=>{
  for(const [sign,target] of [[1,100],[-1,0],[0,50]]) {
    const rows=Array.from({length:35},(_,time)=>({time,close:50+time*sign}));
    const points=rsi(rows);
    assert.equal(points.length,21);assert.equal(points[0].time,14);
    assert(points.every(b=>b.value===target));
  }
});
