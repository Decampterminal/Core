import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EventEmitter} from "node:events";
import {runInNewContext} from "node:vm";
import {home,documentResponse,externalLink,canOpenChat} from "./policy.cjs";
import {applicationMenu} from "./workspace-menu.cjs";
import {tokens} from "../previews/candles.js";
import {examples} from "../previews/room-demo.js";
import {checkDesktopRoom} from "./room-check.mjs";
import pkg from "./package.json" with {type:"json"};

function preload(href,isMainFrame=true) {
  const ipcRenderer=new EventEmitter(), exposed={};
  const contextBridge={exposeInMainWorld(name,value){exposed[name]=value;}};
  runInNewContext(readFileSync(new URL("./preload.cjs",import.meta.url),"utf8"),{
    require(name){assert.equal(name,"electron");return {ipcRenderer,contextBridge};},
    location:{href},process:{isMainFrame}
  });
  return {ipcRenderer,exposed};
}

test("native workspace commands reach only the current, loaded room and carry only a command name",()=>{
  const {ipcRenderer,exposed}=preload(home+"#markets");
  const received=[];
  const stop=exposed.afterbellDesk.onCommand((...args)=>received.push(args));
  let url=home+"#markets",loading=false,destroyed=false;
  const room={isDestroyed:()=>false,webContents:{
    getURL:()=>url,isDestroyed:()=>destroyed,isLoadingMainFrame:()=>loading,
    send:(channel,id)=>ipcRenderer.emit(channel,{sender:"private"},id)
  }};
  const ids=["widget","charts","right","bottom","close","undo","reset","layout","settings"];
  for(const mac of [true,false]) {
    let active=room;
    const menu=applicationMenu(mac,()=>active);
    assert.deepEqual(menu.map(item=>item.role||item.label),[mac?"appMenu":"fileMenu","editMenu","Workspace","View","windowMenu"]);
    const items=menu.find(item=>item.label==="Workspace").submenu.filter(item=>item.click);
    for(const item of items) item.click(item,room);
    assert.deepEqual(received.splice(0),ids.map(id=>[id]));
    const first=items[0];
    for(const target of [null,undefined,{},room.webContents]) first.click(first,target);
    for(const bad of ["about:blank",home+"?foreign",home+"/other","afterbell://chart/"]) {
      url=bad;first.click(first,room);
    }
    url=home;loading=true;first.click(first,room);
    loading=false;destroyed=true;first.click(first,room);
    destroyed=false;active=null;first.click(first,room);
    assert.deepEqual(received,[]);
  }
  for(const value of ["unknown",null,{id:"widget"},["widget"]]) ipcRenderer.emit("desk:command",{},value);
  stop();stop();
  ipcRenderer.emit("desk:command",{},"widget");
  assert.deepEqual(received,[]);
  assert.equal(ipcRenderer.listenerCount("desk:command"),0);
});

test("the menu bridge is absent from detached chat, foreign pages and subframes",()=>{
  for(const url of ["about:blank",home+"?a","afterbell://chart/", "https://example.org/"]) {
    assert.equal(preload(url).exposed.afterbellDesk,undefined);
  }
  assert.equal(preload(home,false).exposed.afterbellDesk,undefined);
  assert.deepEqual(Object.keys(preload(home).exposed.afterbellDesk),["onCommand"]);
});

test("desktop packaging rejects preview code and excludes every sample address and post",()=>{
  const html=readFileSync(new URL("./room.html",import.meta.url),"utf8");
  const web=readFileSync(new URL("../frontend/room.html",import.meta.url),"utf8");
  checkDesktopRoom(html,pkg.version);
  assert.throws(()=>checkDesktopRoom(web,pkg.version));
  assert.doesNotMatch(html,/\bDemo\b|\bcredits?\b|\bbalance\b/);
  for (const [address,body] of examples) {
    assert.ok(!html.includes(address) && !html.includes(body));
    assert.ok(web.includes(address) && web.includes(body.replaceAll("’","\\u2019")));
  }
  for (const marker of ['id="credits"','balance:128','waiting:997','Demo address','Backup preview']) {
    assert.throws(()=>checkDesktopRoom(html+marker,pkg.version),/Browser preview/);
  }
});

test("only the built room is accessible via the app protocol",async()=>{
  const html=readFileSync(new URL("./room.html",import.meta.url),"utf8");
  assert.doesNotMatch(html,/997 simulated posts|Anyone watching Jupiter|Add 100 credits/);
  const handler=documentResponse(html);
  const response=handler(new Request(home+"#markets"));
  assert.equal(await response.text(),html);
  const csp=response.headers.get("content-security-policy");
  assert.match(csp,/script-src 'sha256-[^']+' 'wasm-unsafe-eval';/);
  assert.match(csp,/default-src 'none'/);
  assert.deepEqual(csp.split(/[;\s]+/).filter(url=>url.includes("pump")),["wss://pumpportal.fun/api/data"]);
  assert.deepEqual(csp.split(/[;\s]+/).filter(url=>url.includes("dexscreener")),[
    "https://cdn.dexscreener.com/cms/images/",
    "https://api.dexscreener.com/metas/trending/v1","https://api.dexscreener.com/metas/meta/v1/",
    "https://api.dexscreener.com/token-boosts/top/v1","https://api.dexscreener.com/tokens/v1/solana/"
  ]);
  assert.equal(csp.split("; ").find(d=>d.startsWith("img-src ")),
    "img-src data: https://cdn.dexscreener.com/cms/images/ https://assets.geckoterminal.com https://coin-images.coingecko.com/coins/images/");
  assert.match(csp,/connect-src [^;]+https:\/\/ipfs\.filebase\.io\/ipfs\/ https:\/\/gateway\.pinata\.cloud\/ipfs\//);
  for(const url of [home+"?file=a",home+"/../main.cjs","afterbell://other/index.html","file:///index.html"]) {
    assert.equal(handler(new Request(url)).status,404);
  }
  assert.equal(handler(new Request(home,{method:"POST"})).status,404);
  assert.throws(()=>documentResponse(html+"<script>test</script>"));
});
test("only one blank chat window with a fresh name may open from the trusted desk",()=>{
  const details={url:"about:blank",frameName:"afterbell-chat-"+"e".repeat(32)};
  assert.equal(canOpenChat(home+"#markets",details,false),true);
  assert.equal(canOpenChat(home,details,true),false);
  for(const opener of ["file:///a","about:blank",home+"?a",home+"/extra",null]) {
    assert.equal(canOpenChat(opener,details,false),false);
  }
  for(const extra of [{url:"https://www.tradingview.com/"},{url:"about:blank#anything"},
    {url:home},{postBody:{}},{frameName:"afterbell-chat"},{frameName:details.frameName+"0"},
    {frameName:details.frameName.slice(0,-1)+"g"},{frameName:"_blank"}]) {
    assert.equal(canOpenChat(home,{...details,...extra},false),false);
  }
});
test("only supported market links can open in the default browser",()=>{
  for(const token of tokens) assert.ok(externalLink("https://www.geckoterminal.com/solana/pools/"+token.pool));
  const dex="https://dexscreener.com/";
  assert.ok(externalLink(dex+"solana/"+tokens[0].pool));
  assert.ok(externalLink(dex+"metas/internet-animals"));
  for(const path of ["metas/../other","metas/x?to=other","metas/a/b","metas/%2e","solana/invalid",
    "solana/"+tokens[0].pool+"#fragment","ethereum/"+tokens[0].pool]) assert.equal(externalLink(dex+path),false);
  assert.ok(externalLink("https://www.tradingview.com/"));
  assert.ok(externalLink("https://explorer.solana.com/tx/"+"A".repeat(87)));
  const coin="https://pump.fun/coin/"+"A".repeat(44);
  assert.ok(externalLink(coin));
  for(const url of ["javascript:1","file:///test","https://www.tradingview.com.evil.test/",
    coin+"?trade=1",coin+"/trade",coin.replace("pump.fun","pump.fun.example.org"),"https://pump.fun/coin/bad",
    "https://explorer.solana.com/tx/a?url=external","https://raw.githubusercontent.com/user/repo/HEAD/widget.json"]) {
    assert.equal(externalLink(url),false);
  }
});

import {marketSocket,endpoint} from "./market.cjs";
test("market bridge only subscribes to the three fixed pools and drops unknown or malformed notifications",()=>{
  const sent=[],events=[];
  const source={send:msg=>sent.push(JSON.parse(msg)),close(){this.closed=true;}};
  const stop=marketSocket(packet=>events.push(packet),{url:"wss://feeds.example.test/secret?apiKey=test",create:()=>source});
  const packet=msg=>source.onmessage({data:JSON.stringify({jsonrpc:"2.0",...msg})});
  try {
    source.onopen();
    assert.deepEqual(sent,tokens.map((t,i)=>({jsonrpc:"2.0",id:i+1,method:"logsSubscribe",
      params:[{mentions:[t.pool]},{commitment:"confirmed"}]})));
    for(const i of [1,2,3]) packet({id:i,result:i+40});
    const notify=(subscription,signature)=>packet({method:"logsNotification",params:{subscription,
      result:{context:{slot:432},value:{err:null,signature,logs:["public data"]}}}});
    notify(999,"1".repeat(88));
    notify(42,"bad");
    assert.deepEqual(events,[{host:"feeds.example.test"}]);
    notify(42,"1".repeat(88));
    assert.equal(events.length,2);
    assert.equal(events[1].index,1);
    assert.equal(events[1].result.context.slot,432);
    assert.ok(!JSON.stringify(events).includes("secret"));
    stop();
    notify(42,"1".repeat(88));
    assert.equal(events.length,2);
    assert.ok(source.closed);
  } finally {stop();}
});
test("market transport configuration only accepts secure sockets",()=>{
  assert.equal(endpoint(""),"wss://api.mainnet-beta.solana.com/");
  for(const value of ["ws://example.test","http://example.test","file:///etc","wss://a:b@example.test"])
    assert.throws(()=>endpoint(value));
});
