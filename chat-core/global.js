import {channel,verifyPublic,historySeconds,publicLimit} from "./public-events.js";
import {bytesToHex,randomBytes} from "@noble/hashes/utils.js";

export const relays=Object.freeze(["wss://relay.primal.net","wss://nos.lol"]);
const initialLimit=75,liveLimit=90,liveWindow=30;
const now=()=>Math.floor(Date.now()/1000);

// One shared Nostr topic. The private WebRTC sync API is deliberately absent.
// The transport only accepts fresh public envelopes created by a signed-in user.
export function globalRoom({change,received,lateConfirmation,connect=url=>new WebSocket(url),timeout=12000,verify=verifyPublic}) {
  const channels=relays.map(url=>({url,retries:0}));
  const outstanding=new Map(),seen=new Set();
  let open=false,paused=false,generation=0,busy=false,retry,bad=0;
  const ready=()=>channels.filter(c=>c.ready && c.socket?.readyState===1);
  function report() {
    change({enabled:open,paused,ready:ready().length,bad,catchingUp:channels.some(route=>route.refresh!=null)});
  }
  function remember(note) {
    if(retry?.note.id===note.id && !retry.delivered) {
      retry.delivered=true;
      // A verified echo can also arrive from a newly connected relay.
      outstanding.get(note.id)?.finish(true);
      if(retry.unconfirmed) lateConfirmation?.(note,retry.revision);
    }
    if(seen.has(note.id)) return;
    seen.add(note.id);
    if(seen.size>2000) seen.delete(seen.values().next().value);
    received(note);
  }
  function settle(id,route,ok) {
    const job=outstanding.get(id);
    if(!job) {
      // A delayed OK is meaningful only on a socket we published this ID to.
      if(ok && retry?.note.id===id && retry.sent.has(route.subscription)) remember(retry.note);
      return;
    }
    if(!job.routes.delete(route)) return;
    if(ok) job.finish(true);
    else if(!job.routes.size) job.finish(false);
  }
  function end(route) {
    clearTimeout(route.watchdog);
    clearTimeout(route.retry);
    clearTimeout(route.refresh);
    route.refresh=null;
    route.ready=false;
    route.subscription=null;
    const old=route.socket;
    route.socket=null;
    for(const id of outstanding.keys()) settle(id,route,false);
    try {old?.close();} catch { /* Already closed. */ }
  }
  function reopen(route) {
    end(route);
    if(!open || paused) return;
    report();
    const delay=Math.min(60000,1500*2**Math.min(6,route.retries++));
    route.retry=setTimeout(()=>start(route),delay+Math.random()*300);
  }
  function start(route) {
    if(!open || paused || route.socket) return;
    const sub=bytesToHex(randomBytes(12));
    route.subscription=sub;
    let socket;
    try {socket=route.socket=connect(route.url);}
    catch {reopen(route);return;}
    const valid=()=>open && route.subscription===sub && route.socket===socket;
    route.watchdog=setTimeout(()=>{if(valid())reopen(route);},15000);
    // History is independent per relay. A newer message elsewhere must never
    // advance this relay's cutoff. A full first page expands the same subscription.
    let limit=route.synced?publicLimit:initialLimit,remaining=limit,catchingUp=true;
    function subscribe() {
      const since=now()-historySeconds;
      try {socket.send(JSON.stringify(["REQ",sub,{kinds:[1],"#t":[channel],since,limit}]));}
      catch {reopen(route);}
    }
    socket.onopen=()=>{if(valid()) subscribe();};
    // Bound the work per connection, including when both copies arrive at once.
    const queue=[];
    let running=false,startSecond=now(),budget=liveLimit;
    async function drain() {
      running=true;
      let count=0;
      while(valid() && queue.length) {
        const event=queue.shift();
        if(seen.has(event.id)) continue;
        let note;
        try {note=await verify(event);}
        catch {
          if(valid()) {bad++;report();}
        }
        if(!valid()) break;
        if(note) remember(note);
        if(++count%8===0) await new Promise(resolve=>setTimeout(resolve,0));
      }
      running=false;
    }
    // If a burst exceeds our verification budget, request the latest window
    // again once traffic has cooled down. Never republish a draft on recovery.
    function catchUpLater() {
      if(route.refresh!=null) return;
      route.refresh=setTimeout(()=>{
        if(!valid()) return;
        route.refresh=null;
        startSecond=now();
        budget=liveLimit;
        remaining=limit=publicLimit;
        catchingUp=true;
        subscribe();
        report();
      },liveWindow*1000);
      report();
    }
    socket.onmessage=({data})=>{
      if(!valid() || typeof data!=="string" || data.length>12288) return;
      let packet;
      try {packet=JSON.parse(data);} catch {return;}
      if(!Array.isArray(packet)) return;
      const [type,id,payload]=packet;
      if(type==="OK" && typeof payload==="boolean") return settle(id,route,payload);
      if(id!==sub) return;
      if(type==="CLOSED") return reopen(route);
      if(type==="EOSE") {
        if(!catchingUp) return;
        clearTimeout(route.watchdog);
        route.ready=route.synced=true;
        route.retries=0;
        report();
        if(!remaining && limit<publicLimit) {
          remaining=limit=publicLimit;
          subscribe();
        } else catchingUp=false;
      } else if(type==="EVENT") {
        if(catchingUp && remaining) remaining--;
        else {
          if(now()-startSecond>=liveWindow) {budget=liveLimit;startSecond=now();}
          if(--budget<0) return catchUpLater();
        }
        if(!Number.isSafeInteger(payload?.created_at) || payload.created_at<now()-historySeconds ||
          typeof payload.id!=="string" || payload.id.length!==64 || seen.has(payload.id)) return;
        if(queue.length>=initialLimit+publicLimit+liveLimit) return catchUpLater();
        queue.push(payload);
        if(!running) void drain();
      }
    };
    socket.onerror=socket.onclose=()=>{if(valid())reopen(route);};
  }
  return {
    join(offline=false) {
      if(open) return;
      open=true;
      paused=offline;
      for(const route of channels) start(route);
      report();
    },
    suspend() {
      if(!open || paused) return;
      paused=true;
      generation++;
      for(const route of channels) end(route);
      report();
    },
    reconnect() {
      if(!open) return;
      paused=false;
      for(const route of channels) if(!route.ready) {end(route);start(route);}
      report();
    },
    leave() {
      open=false;
      paused=false;
      generation++;
      for(const route of channels) end(route);
      seen.clear();
      for(const route of channels) route.synced=false;
      retry=undefined;
      bad=0;
      report();
    },
    async post(session,text,revision) {
      if(busy || !open || !ready().length) throw Error("offline");
      busy=true;
      const turn=generation;
      try {
        // Keep just one verified, immutable envelope in memory. Reconnect and
        // cache reads never send it. Editing a draft means new signing intent.
        const same=retry && retry.session===session && retry.revision===revision && retry.note.text===text;
        const note=same?retry.note:await verifyPublic((await session.signPublic(text)).event);
        const routes=new Set(ready());
        if(!open || turn!==generation || !routes.size) throw Error("offline");
        if(session.canPublish===false || note.address!==session.address || note.text!==text) throw Error("invalid");
        if(same && retry.delivered) {retry=undefined;return note;}
        if(Math.abs(now()-note.at/1000)>120) throw Error(same?"expired":"invalid");
        retry={session,revision,note,delivered:false,sent:new Set()};
        const raw=JSON.stringify(["EVENT",note.event]);
        const ok=await new Promise(resolve=>{
          const timer=setTimeout(()=>finish(false),timeout);
          function finish(status) {
            clearTimeout(timer);
            outstanding.delete(note.id);
            resolve(status);
          }
          outstanding.set(note.id,{routes,finish});
          for(const route of routes) {
            retry.sent.add(route.subscription);
            try {route.socket.send(raw);}
            catch {settle(note.id,route,false);}
          }
        });
        if(!open || generation!==turn || !ok) {
          if(retry?.note.id===note.id) retry.unconfirmed=true;
          throw Error("unconfirmed");
        }
        retry=undefined;
        remember(note);
        return note;
      } finally {busy=false;}
    }
  };
}
