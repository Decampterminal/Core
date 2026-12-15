import {test,expect} from "@playwright/test";
import {choose,stored,putStored,sqliteFile,login} from "./room-helpers.js";
import {roomFile as room} from "./global-helpers.js";
import {bucket} from "../previews/candles.js";
import {durations} from "../previews/series-data.js";
import {library} from "../previews/chart-catalog.js";

const btc="#area-series-BTC",fear="#area-series-FNG",libraryButton="#browse-charts",q="#symbol-search";
const dbFile=["afterbell-series","files","history.sqlite"];
const chart=id=>'[data-chart="'+id+'"]';
const open=async(page,search)=>{await page.locator(libraryButton).click();await page.locator(q).fill(search);};
const now=()=>Math.floor(Date.now()/1000);
function data(period) {
  const width=durations[period],end=bucket(now(),width);
  return Array.from({length:180},(_,i)=>{
    const start=(end-(179-i)*width)*1000;
    return [start,100+i,103+i,98+i,101+i,14,start+1000*width-1];
  });
}
async function fixture(page,size={width:1440,height:900}) {
  await page.setViewportSize(size);
  const f={streams:[],requests:[],errors:[],invalid:false};
  page.on("pageerror",e=>f.errors.push(e.message));
  await page.context().route(/^https:/,route=>{
    const url=new URL(route.request().url()),host=url.hostname;
    const headers={"Access-Control-Allow-Origin":"*"};
    const json=obj=>route.fulfill({json:obj,headers});
    if(host==="data-api.binance.vision") {
      f.requests.push(url.searchParams.get("symbol"));
      return json(f.invalid?[[0,0,0,0,0]]:data(url.searchParams.get("interval")));
    }
    if(host==="api.alternative.me") {
      const n=+url.searchParams.get("limit");
      return json({data:Array.from({length:n},(_,i)=>({timestamp:String(bucket(now(),86400)-i*86400),
        value:String((77+i)%100),value_classification:"Extreme Greed"}))});
    }
    if(host==="api.frankfurter.dev") {
      const day=new Date().toISOString().slice(0,10);
      return json({base:"USD",amount:1,rates:{[day]:{KRW:1444.5}}});
    }
    if(host==="s3.tradingview.com") {
      const body='let isolated=false;try {void parent.document.title;} catch {isolated=true;} document.body.dataset.isolated=String(isolated);document.body.dataset.options=document.currentScript.textContent;document.querySelector(".pending").textContent="Local iframe test"';
      return route.fulfill({contentType:"text/javascript",headers,body});
    }
    return route.abort();
  });
  await page.context().routeWebSocket(/^wss?:/,ws=>{
    if(ws.url().startsWith("wss://data-stream.binance.vision/")) {
      const conn={url:ws.url(),closed:false,send:j=>ws.send(JSON.stringify(j))};
      ws.onClose(()=>{conn.closed=true;});
      f.streams.push(conn);
    }
  });
  await page.goto(room);
  await page.evaluate(()=>document.fonts.ready);
  return f;
}
test("a fresh desktop starts with BTC, sentiment, Solana and chat, without third-party chart embeds",async({page})=>{
  const f=await fixture(page);
  await expect(page.locator("main>[data-area]:visible")).toHaveCount(5);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator(btc+" .series-value strong")).toHaveText("280.00");
  await expect(page.locator(fear+" .series-value strong")).toHaveText("77");
  await expect(page.locator(fear+" .series-value small")).toHaveText("Extreme Greed");
  await expect(page.locator(fear+" .series-state")).toHaveText("Daily");
  await expect(page.locator(fear+" .series-id a")).toHaveAccessibleName("Alternative.me");
  await expect(page.locator(".series-plot .tv-lightweight-charts")).toHaveCount(2);
  await expect(page.locator("#feed article")).toHaveCount(0);
  await expect(page.locator("#pair")).toHaveText("JUP / USDC");
  expect(f.requests).toEqual(["BTCUSDT"]);
  expect(f.errors).toEqual([]);
});
test("live candles replace the current bar and ignore a stale, regressing or foreign update",async({page})=>{
  const f=await fixture(page);
  await expect.poll(()=>f.streams.length).toBe(1);
  const ws=f.streams[0],time=bucket(now(),3600)*1000,E=Date.now();
  expect(ws.url).toMatch(/btcusdt@kline_1h$/);
  const k={s:"BTCUSDT",t:time,T:time+3599999,i:"1h",o:279,h:290,l:276,c:285,v:20};
  const first={e:"kline",E,s:k.s,k};
  ws.send(first);
  const price=page.locator(btc+" .series-value strong");
  await expect(price).toHaveText("285.00");await expect(page.locator(btc+" .series-state")).toHaveText("Live");
  ws.send({...first,E:E-500,k:{...k,c:281}});
  ws.send({...first,E:E+1,k:{...k,c:281,v:19}});
  ws.send({...first,E:E+2,s:"SOLUSDT",k:{...k,c:281,s:"SOLUSDT"}});
  await page.locator(btc+" .series-plot").press("End");
  await expect(page.locator(btc+" .series-read")).toContainText("C 285.00");
  await expect(price).toHaveText("285.00");
  await choose(page,btc+" .pair-period","4h");
  await expect.poll(()=>ws.closed).toBe(true);
  await expect.poll(()=>f.streams.at(-1).url).toMatch(/kline_4h$/);
  expect(f.errors).toEqual([]);
});
test("chart types, studies and interval survive a restart and keyboard readings include indicator values",async({page})=>{
  const f=await fixture(page);
  await choose(page,btc+" .pair-period","1w");
  await page.locator(btc+" [aria-label*='indicators']").click();
  for(const id of ["line","sma","ema","bands","rsi"]) await page.locator('[data-indicator="'+id+'"]').click();
  await page.locator("#series-settings .primary").click();
  await choose(page,fear+" .pair-period","1Y");
  await page.reload();
  await expect(page.locator(fear+" .pair-period")).toHaveText("1Y");
  await expect(page.locator(btc+" .series-plot")).toHaveAttribute("aria-label",/1w line chart/);
  await expect(page.locator(btc+" .series-legend")).toContainText("Bollinger");
  await expect(page.locator(btc+" .series-value strong")).toHaveText("280.00");
  await page.locator(btc+" .series-plot").press("End");
  await expect(page.locator(btc+" .series-read")).toContainText(/SMA 20 .*EMA 50 .*BB\+ .*RSI 14 100/);
  await page.locator(btc+" .series-plot").press("0");
  await expect(page.locator(btc+" .series-read")).toBeEmpty();
  expect(f.errors).toEqual([]);
});
test("SQLite resumes both market panels offline and recovers the last checked snapshot after damage",async({page})=>{
  const f=await fixture(page);
  await expect(page.locator(fear+" .series-state")).toHaveText("Daily");
  await expect(page.locator(btc+" .series-state")).toHaveText("Snapshot");
  const count=async()=>{
    if(!await stored(page,dbFile)) return 0;
    const db=await sqliteFile(page,dbFile);
    try{return db.exec("SELECT count(*) FROM series")[0].values[0][0];}finally{db.close();}
  };
  await expect.poll(count).toBe(2);
  await page.context().setOffline(true);await page.reload();
  for(const id of [btc,fear]) await expect(page.locator(id+" .series-state")).toHaveText("Cached");
  const backup=[...dbFile.slice(0,2),"history.previous.sqlite"];
  const fallback=await sqliteFile(page,backup);
  try {expect(fallback.exec("SELECT count(*) FROM series")[0].values[0][0]).toBe(2);} finally {fallback.close();}
  await putStored(page,dbFile,new Uint8Array([1,2,3,4]));
  await page.reload();
  await expect(page.locator(btc+" .series-value strong")).toHaveText("280.00");
  await expect(page.locator(fear+" .series-value strong")).toHaveText("77");
  expect(f.errors).toEqual([]);
});
test("malformed history leaves the last known positive price marked cached and never replaces SQLite",async({page})=>{
  const f=await fixture(page);
  await expect(page.locator(btc+" .series-state")).toHaveText("Snapshot");
  f.invalid=true;
  await page.locator(btc+" .series-state").click();
  await page.locator("#refresh-series").click();
  await expect(page.locator(btc+" .series-state")).toHaveText("Cached");
  await expect(page.locator(btc+" .series-value strong")).toHaveText("280.00");
  const db=await sqliteFile(page,dbFile);
  try {
    const value=db.exec("SELECT payload FROM series WHERE id LIKE 'Binance%'")[0].values[0][0];
    expect(JSON.parse(value).at(-1).close).toBe(280);
  }finally{db.close();}
  expect(f.errors).toEqual([]);
});
test("English search, keyboard shortcuts, external labels, categories and stars persist across desk restarts",async({page})=>{
  await fixture(page);
  await page.keyboard.press("Control+k");
  await expect(page.locator(q)).toBeFocused();
  expect(await page.evaluate(async()=>{
    const fonts=await document.fonts.load('400 14px "Roboto"',"Fear Index Bitcoin");
    return fonts.length===1 && fonts[0].status==="loaded" && document.documentElement.lang==="en" &&
      !Array.from(document.fonts).some(font=>font.family.includes("Noto Sans KR"));
  })).toBe(true);
  await expect(page.locator(".chart-entry")).toHaveCount(library.length);
  await page.locator(q).fill("fear index");
  await expect(page.locator(chart("series:FNG"))).toBeVisible();
  await expect(page.locator(chart("tv:CBOE:VIX"))).toHaveAttribute("href","https://www.tradingview.com/chart/?symbol=CBOE%3AVIX");
  await expect(page.locator(chart("tv:CBOE:VIX"))).toContainText("Open ↗");
  await page.locator(q).fill("nvda");
  await page.getByRole("button",{name:"Favorite NVDA"}).click();
  await page.keyboard.press("Escape");
  await page.reload();
  await open(page,"");await choose(page,"#chart-group","Favorites");
  await expect(page.locator(".chart-entry")).toHaveCount(1);
  await expect(page.locator(chart("tv:NASDAQ:NVDA"))).toBeVisible();
  await choose(page,"#chart-group","Crypto");
  await page.locator(q).fill("JUP");
  await page.locator(q).press("ArrowDown");
  await expect(page.locator(chart("chart:JUP"))).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#area-chart-JUP")).toBeVisible();
});
test("adding, replacing and exchanging chart positions preserves the desk and avoids duplicate streams",async({page})=>{
  const f=await fixture(page);
  await open(page,"ETH / USDT");
  await page.locator('[data-put="bottom"]').click();
  await page.locator(chart("series:ETH")).click();
  await expect(page.locator("#area-series-ETH")).toBeVisible();
  await expect(page.locator("#quote")).toBeVisible();
  await expect.poll(()=>f.streams.length).toBe(2);
  await open(page,"btc");await page.locator(chart("series:BTC")).click();
  await expect(page.locator(btc)).toBeVisible();
  await expect(page.locator("#quote")).toBeVisible();
  expect(f.streams).toHaveLength(2);
  await page.locator("#area-series-ETH .series-change").click();
  await page.locator(q).fill("usdkrw");await page.locator(q).press("Enter");
  const won="#area-series-USDKRW";
  await expect(page.locator(won+" .series-value strong")).toHaveText("1,444.50");
  await expect(page.locator("#area-series-ETH")).toHaveCount(0);
  await expect.poll(()=>f.streams.filter(s=>s.closed).length).toBe(1);
  await page.reload();
  await expect(page.locator(won)).toBeVisible();
  expect(f.errors).toEqual([]);
});
test("a newly typed symbol opens in a sandboxed, isolated widget which is removed while offline",async({page})=>{
  const f=await fixture(page);
  await open(page,"BINANCE:ALGOUSDT");
  await page.locator(q).press("Enter");
  const panel="#area-tv-BINANCE-ALGOUSDT",frame=page.locator(panel+" iframe");
  await expect(frame).toHaveAttribute("sandbox","allow-scripts allow-same-origin");
  await expect(frame).toHaveAttribute("referrerpolicy","no-referrer");
  const body=page.frameLocator(panel+" iframe").locator("body");
  await expect(body).toHaveAttribute("data-isolated","true");
  const config=JSON.parse(await body.getAttribute("data-options"));
  expect(config.symbol).toBe("BINANCE:ALGOUSDT");
  expect(config.interval).toBe("D");
  await choose(page,panel+" .pair-period","4h");
  await expect(body).toHaveAttribute("data-options",/"interval":"240"/);
  await page.reload();
  await expect(body).toHaveAttribute("data-options",/"interval":"240"/);
  await page.context().setOffline(true);
  await expect(frame).toHaveCount(0);
  await expect(page.locator(panel)).toContainText("Connect to view TradingView");
  await expect(page.locator(panel+" .series-tools a")).toHaveAttribute("href","https://www.tradingview.com/chart/?symbol=BINANCE%3AALGOUSDT");
  expect(f.errors).toEqual([]);
});
test("the edge context menu can pin a custom spot pair, favorite it and add its tag to the draft",async({page})=>{
  await fixture(page);
  const box=await page.locator("#quote").boundingBox();
  await page.mouse.click(box.x+box.width-2,box.y+11,{button:"right"});
  await page.locator('#area-menu [data-edge="right"]').click();
  await page.locator("#area-menu [data-library]").click();
  await expect(page.locator(".library-placement")).toBeHidden();
  await page.locator(q).fill("ALGOUSDT");
  await page.locator(".chart-entry .series-action").first().click();
  await page.locator(q).press("Enter");
  const algo="#area-series-ALGO";
  await expect(page.locator(algo)).toBeVisible();
  await expect(page.locator("#quote")).toBeVisible();
  await page.locator(algo+' [aria-label*="to chat"]').click();
  await expect(page.locator("#composer input")).toHaveValue("$ALGOUSDT");
  await expect(page.locator("#feed article")).toHaveCount(0);
  await page.reload();await expect(page.locator(algo)).toBeVisible();
});
for(const [width,height] of [[320,630],[390,844],[568,320],[1440,900]]) {
  test("the chart library and global position actions fit at "+width+"×"+height,async({page})=>{
    const f=await fixture(page,{width,height});
    const mobile=width<=850;
    const fits=async(selector)=>{
      const issues=await page.locator(selector).evaluateAll(nodes=>{
        const bad=[];
        for(const node of nodes) {
          const rect=node.getBoundingClientRect();
          if(rect.width<1 || rect.height<1) continue;
          if(node.scrollWidth>node.clientWidth+1 || rect.left<-.5 || rect.right>innerWidth+.5 ||
              (node.matches("button") && rect.height<43.95)) bad.push([node.id||node.className,rect.left,rect.width,rect.height,node.scrollWidth-node.clientWidth]);
        }
        if(document.documentElement.scrollWidth!==innerWidth) bad.push("page");
        return bad;
      });
      expect(issues).toEqual([]);
    };
    await login(page);await expect(page.locator("#modal")).toBeHidden();
    await fits("#room .room-tools,#room .room-tools>button,#composer");
    await page.locator("#insert-position").click();
    await fits("#position-editor,#position-editor button,#choices,#choices button");
    await page.keyboard.press("Escape");
    if(mobile) await page.locator('nav a[href="#markets"]').click();
    await fits("#quote .chart-tools,#browse-charts");
    await open(page,"BTC");
    await fits("#chart-library,.library-placement,.library-placement button,#chart-group,.library-search,.choose-market");
    await page.locator(chart("series:BTC")).click();
    await expect(page.locator(btc)).toBeVisible();
    await fits(btc+" .series-tools,"+btc+" .series-tools button,"+btc+" .bar");
    await page.locator(btc+' [aria-label*="indicators"]').click();
    await fits("#studies,#studies button,#series-settings .action-row");
    expect(f.errors).toEqual([]);
  });
}

test("a spot chart switches to the full TradingView panel and back without losing its saved studies",async({page})=>{
  const f=await fixture(page);
  await expect(page.locator(btc+" .series-state")).toHaveText("Snapshot");
  await page.locator(btc+" .series-state").click();
  await page.locator('[data-indicator="sma"]').click();
  await page.locator("#view-online").click();
  const wrapper="#area-tv-BINANCE-BTCUSDT";
  await expect(page.locator(wrapper+" iframe")).toBeVisible();
  await expect(page.locator(btc)).toHaveCount(0);
  await page.locator(wrapper+" .local-return").click();
  await expect(page.locator(btc+" .series-legend")).toContainText("SMA 20");
  await expect(page.locator(wrapper)).toHaveCount(0);
  expect(f.errors).toEqual([]);
});

test("preset layouts install their market widgets and keep the active chat draft intact",async({page})=>{
  const f=await fixture(page);
  await page.locator("#composer input").fill("keep this local draft");
  await page.locator("#room .layout-button").click();
  for(const [name,ids] of [
    ["Bitcoin in KRW",["series:KRW-BTC","series:USDKRW","series:FNG","series:BTC"]],
    ["BTC dominance · online",["series:BTC","series:FNG","tv:CRYPTOCAP:BTC.D"]],
    ["US funds · online",["tv:AMEX:SPY","tv:NASDAQ:QQQ"]],
    ["Commodities · online",["tv:TVC:USOIL","tv:OANDA:XAUUSD","series:USDKRW"]],
    ["Crypto charts",["series:BTC","series:ETH","series:SOL","series:FNG"]],
    ["BTC and sentiment",["series:BTC","series:FNG"]]
  ]) {
    await choose(page,"#desk-preset",name);
    const panes=page.locator("main>[data-area]:visible");
    await expect(panes).toHaveCount(ids.length+1);
    expect(await panes.evaluateAll(nodes=>nodes.map(el=>el.dataset.area).sort())).toEqual([...ids,"room"].sort());
  }
  await page.locator("#desk-charts").click();
  await expect(page.locator("#chart-library")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#composer input")).toHaveValue("keep this local draft");
  expect(f.errors).toEqual([]);
});

test("a blocked TradingView loader offers retry and the public link, without reporting a live chart",async({page})=>{
  const f=await fixture(page);
  await page.route("https://s3.tradingview.com/**",route=>route.abort());
  await open(page,"apple");
  await page.locator(q).press("Enter");
  const panel=page.locator("#area-tv-NASDAQ-AAPL");
  await expect(panel.locator(".series-tools small")).toHaveText("Unavailable");
  await expect(panel.getByRole("button",{name:"Retry"})).toBeVisible();
  await expect(panel.locator(".series-tools a")).toHaveAttribute("href","https://www.tradingview.com/chart/?symbol=NASDAQ%3AAAPL");
  await page.unroute("https://s3.tradingview.com/**");
  await panel.getByRole("button",{name:"Retry"}).click();
  await expect(panel.frameLocator("iframe").locator("body")).toHaveAttribute("data-isolated","true");
  expect(f.errors).toEqual([]);
});

test("a phone inserts a ticker in chat from the full catalog without changing its market panels",async({page})=>{
  const f=await fixture(page,{width:320,height:600});
  await page.locator("#composer input").fill("한글");
  await page.locator("#insert-ticker").click();
  await page.locator("#browse-tickers").click();
  await expect(page.locator("#library-title")).toHaveText("Insert ticker");
  await page.locator(q).fill("VIX");
  const pick=page.locator(chart("tv:CBOE:VIX"));
  await expect(pick).toHaveText(/Insert/);
  await pick.click();
  await expect(page.locator("#composer input")).toHaveValue("한글 $CBOE:VIX");
  await expect(page.locator("#feed article")).toHaveCount(0);
  await page.locator('nav a[href="#markets"]').click();
  await expect(page.locator("#quote")).toBeVisible();
  expect(f.errors).toEqual([]);
});

test("two BTC panels share one subscription until their periods diverge",async({page})=>{
  const f=await fixture(page);
  await expect.poll(()=>f.streams.length).toBe(1);
  await page.locator('[data-desk="right"]').click();
  await page.locator("#area-menu [data-library]").click();
  await page.locator(chart("series:BTC")).click();
  const copy='main>[data-area="series:BTC~2"]';
  await expect(page.locator(copy+' .series-value strong')).toHaveText(await page.locator(btc+" .series-value strong").innerText());
  await expect(page.locator(copy+' .pair-period')).toHaveText("1h");
  expect(f.streams).toHaveLength(1);
  const active=()=>f.streams.filter(s=>!s.closed).length;
  await choose(page,copy+' .pair-period',"4h");
  await expect.poll(active).toBe(2);
  await choose(page,copy+' .pair-period',"1h");
  await expect.poll(active).toBe(1);
  expect(f.streams).toHaveLength(2);
  expect(f.streams[0].closed).toBe(false);
  expect(f.errors).toEqual([]);
});
