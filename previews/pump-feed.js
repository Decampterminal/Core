import bs58 from "bs58";
import {ipfsId} from "./token-avatar.js";

const url="wss://pumpportal.fun/api/data",storage="afterbell-pump-launches-v1",limit=60;
const key=(s,bytes)=>typeof s==="string" && /^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(s) &&
  bs58.decodeUnsafe(s)?.length===bytes;
const quantity=n=>Number.isFinite(n) && n>=0 && n<=1e15?n:null;
function label(text,size,fallback) {
  if(typeof text!=="string") return fallback;
  const clean=text.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu," ").replace(/\s+/gu," ").trim();
  return Array.from(clean).slice(0,size).join("")||fallback;
}

// Store only the canonical metadata CID. PumpPortal has no block timestamp.
function record(event,seen) {
  if(!key(event?.mint,32) || !key(event.signature,64) ||
    !Number.isSafeInteger(seen) || seen<=0 || seen>Date.now()+5000) return;
  const cid=ipfsId(event.uri);
  return {mint:event.mint,signature:event.signature,seen,uri:cid?"ipfs://"+cid:undefined,
    symbol:label(event.symbol,24,"—"),name:label(event.name,80,"Unnamed token"),
    solAmount:quantity(event.solAmount),marketCapSol:quantity(event.marketCapSol)};
}
function cached() {
  const rows=[];
  try {
    const raw=localStorage.getItem(storage);
    if(!raw || raw.length>65536) return rows;
    const items=JSON.parse(raw);
    if(Array.isArray(items)) for(const item of items.slice(0,limit)) {
      const row=record(item,item?.seen);
      if(row && !rows.some(old=>old.mint===row.mint)) rows.push(row);
    }
  } catch { /* Local storage is optional. */ }
  return rows;
}

// One public subscription per desk, regardless of the number of visible copies.
export function pumpFeed(emit) {
  let rows,enabled=false,socket,retry,watchdog,delay=2000,status="Connecting";
  const active=()=>enabled && !document.hidden && navigator.onLine;
  function draw(next) {
    status=next;
    if(enabled) emit(status,rows);
  }
  function stop() {
    clearTimeout(retry);
    clearTimeout(watchdog);
    const old=socket;
    socket=null;
    old?.close();
  }
  function reconnect() {
    stop();
    if(!active()) return;
    draw("Reconnecting");
    retry=setTimeout(connect,delay);
    delay=Math.min(60000,delay*2);
  }
  function arm(ms) {
    clearTimeout(watchdog);
    watchdog=setTimeout(reconnect,ms);
  }
  function connect() {
    if(socket || !active()) return;
    let ws;
    try {ws=socket=new WebSocket(url);}
    catch {return reconnect();}
    arm(15000);
    ws.onopen=()=>{
      if(socket===ws) ws.send(JSON.stringify({method:"subscribeNewToken"}));
    };
    ws.onclose=()=>{if(socket===ws) reconnect();};
    ws.onmessage=({data})=>{
      if(socket!==ws || !active() || typeof data!=="string" || data.length>65536) return;
      let event;
      try {event=JSON.parse(data);} catch {return;}
      const ack=event?.message==="Successfully subscribed to token creation events.";
      const item=event?.txType==="create" && event.pool==="pump" && record(event,Date.now());
      if(!ack && !item) return;
      arm(120000);
      delay=2000;
      if(item && !rows.some(row=>row.mint===item.mint)) {
        rows=[item,...rows.slice(0,limit-1)];
        try {localStorage.setItem(storage,JSON.stringify(rows));} catch { /* Keep the live list in memory. */ }
      }
      draw("Live");
    };
  }
  function resume() {
    if(!active()) {
      stop();
      draw(navigator.onLine?"Paused":"Offline");
    } else if(!socket) {
      clearTimeout(retry);
      draw("Connecting");
      connect();
    }
  }
  for(const event of ["online","offline","pageshow"]) window.addEventListener(event,resume);
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pagehide",stop);
  return visible=>{
    if(visible) rows??=cached();
    if(enabled===visible) return draw(status);
    enabled=visible;
    resume();
  };
}
