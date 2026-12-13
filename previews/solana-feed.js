import {decodeSwaps,tokens} from "./candles.js";

const publicNode="wss://solana-rpc.publicnode.com/";
const solana="wss://api.mainnet-beta.solana.com/";
const browserPreference="afterbell-public-rpc";

export function publicSettings(mode) {
  const valid=value=>["auto","public","solana"].includes(value);
  let storage="device";
  try {
    if(mode===undefined) mode=localStorage.getItem(browserPreference);
    else if(mode==="auto") localStorage.removeItem(browserPreference);
    else if(valid(mode)) localStorage.setItem(browserPreference,mode);
  } catch {storage="session";}
  return {ok:true,mode:valid(mode)?mode:"auto",storage};
}
const now=()=>Math.floor(Date.now()/1000);
const validSlot=n=>Number.isSafeInteger(n) && n>0;
const validSignature=s=>typeof s==="string" && s.length>0 && s.length<=128;
const validTime=time=>Number.isSafeInteger(time) && time>0 && time<=now()+5;
const recent=time=>validTime(time) && time>=now()-180;
const pollDelay=12000;

// One socket for all pools. Poll only the selected pool on startup, after a
// gap or when the socket is silent. Both paths pass through the same decoder.
export function solanaFeed(onSwap,repaint) {
  const native=location.protocol==="afterbell:";
  let rpc,endpoints;
  function setPublic(mode) {
    rpc=(mode==="solana"?solana:publicNode).replace(/^wss:/,"https:");
    endpoints=mode==="solana" || mode==="auto" && location.protocol==="file:"?[solana,publicNode]:[publicNode];
  }
  setPublic(native?"auto":publicSettings().mode);
  let unsubscribe,nativeHost;
  const seen=new Set(), clocks=new Map(), lastSocket=new Map(), lastPoll=new Map();
  let active=tokens[0],controller,ws,retry,watchdog,timer,pending;
  let provider=0,backoff=1000,requestId=0,blockedUntil=0,started=0;
  let serial=0,connection=0,catchUp;
  const gaps=new Set();
  const key=(token,signature)=>token.pool+":"+signature;
  function remember(id) {
    seen.add(id);
    if (seen.size>4096) seen.delete(seen.values().next().value);
  }

  async function call(method,params,signal) {
    if (Date.now()<blockedUntil) throw Error("RPC cooling down");
    if(native) {
      signal.throwIfAborted();
      const reply=await window.afterbellRpc(method,params[0]);
      signal.throwIfAborted();
      if(reply.status===429) blockedUntil=Date.now()+30000;
      if(reply.status!==200) throw Error("RPC unavailable");
      return reply;
    }
    const id=++requestId;
    const response=await fetch(rpc,{
      method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id,jsonrpc:"2.0",method,params}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])
    });
    if (response.status===429) blockedUntil=Date.now()+30000;
    if (!response.ok) throw Error("RPC unavailable");
    const json=await response.json();
    if (json.id!==id || json.error) throw Error("RPC request failed");
    return {result:json.result,host:new URL(rpc).host};
  }

  // Notifications carry the slot but no timestamp. Share one lookup among
  // swaps in the same block, including swaps across different pools.
  function blockTime(slot,signal) {
    if (!clocks.has(slot)) {
      const task=call("getBlockTime",[slot],signal).then(({result:time})=>{
        if (!recent(time)) throw Error("Block time unavailable");
        return time;
      }).catch(error=>{
        if (clocks.get(slot)===task) clocks.delete(slot);
        throw error;
      });
      clocks.set(slot,task);
      if (clocks.size>128) clocks.delete(clocks.keys().next().value);
    }
    return clocks.get(slot);
  }

  function deliver(token,signature,slot,time,swaps,source,index,host) {
    const id=key(token,signature);
    if (!validTime(time) || (source!=="history" && !recent(time)) || !swaps.length || seen.has(id)) return;
    remember(id);
    onSwap(token,{signature,slot,time,swaps,source,index,host});
  }
  async function notify(token,result,signal) {
    const value=result?.value,slot=result?.context?.slot;
    if (!validSlot(slot) || !validSignature(value?.signature) || seen.has(key(token,value.signature))) return;
    const swaps=decodeSwaps(token,value);
    if (!swaps.length) return;
    const index=++serial,receivedOn=connection,host=native?nativeHost:new URL(endpoints[provider]).host;
    try {
      const time=await blockTime(slot,signal);
      if (signal.aborted) return;
      // A block-time lookup may finish after this socket has closed.
      if (receivedOn===connection) lastSocket.set(token,Date.now());
      deliver(token,value.signature,slot,time,swaps,"socket",index,host);
    } catch {
      // A newly confirmed slot may not be available on this RPC yet.
      // Leave the signature eligible for recovery from getTransaction.
      if (!signal.aborted) {
        gaps.add(token);
        if (active===token) recover();
      }
    }
  }

  async function recover(force=false) {
    if (!controller) return;
    const token=active;
    if (force) gaps.add(token);
    if (pending || Date.now()<blockedUntil) return;
    const last=lastPoll.get(token)??0;
    const wait=last+(force?3000:pollDelay)-Date.now();
    if (wait>0) {
      if (force) scheduleRecovery(wait);
      return;
    }
    if (!gaps.has(token) && Date.now()-(lastSocket.get(token)??0)<pollDelay) return;
    clearTimeout(catchUp);
    gaps.delete(token);
    lastPoll.set(token,Date.now());
    pending=new AbortController();
    const {signal}=pending;
    try {
      const {result:rows}=await call("getSignaturesForAddress",[token.pool,{limit:64,commitment:"confirmed"}],signal);
      if (!Array.isArray(rows) || signal.aborted) return;
      // Bound work during busy blocks. Older gaps are repaired by OHLCV history.
      const candidates=rows.filter(row=>row?.err===null && validSlot(row.slot) &&
        validSignature(row.signature) && validTime(row.blockTime) && !seen.has(key(token,row.signature)) &&
        ["confirmed","finalized"].includes(row.confirmationStatus));
      const backlog=candidates.filter(row=>row.blockTime>=started && recent(row.blockTime));
      const fresh=backlog.slice(0,6);
      if (backlog.length>fresh.length) gaps.add(token);
      // A quiet pool may have no recent swap. Seed its trade list once
      // without replaying old volume into a live candle.
      const seed=!last && !fresh.length;
      if (seed) fresh.push(...candidates.slice(0,2));
      for (const row of fresh.reverse()) {
        if (signal.aborted || active!==token) return;
        if (seen.has(key(token,row.signature))) continue;
        const {result:tx,host}=await call("getTransaction",[row.signature,{commitment:"confirmed",
          encoding:"json",maxSupportedTransactionVersion:1}],signal);
        if (signal.aborted) return;
        if (!tx) {gaps.add(token);continue;}
        if (tx.slot!==row.slot ||
            tx.transaction?.signatures?.[0]!==row.signature || !tx.meta) continue;
        const swaps=decodeSwaps(token,{err:tx.meta.err,logs:tx.meta.logMessages});
        if (!swaps.length) {remember(key(token,row.signature));continue;}
        const time=tx.blockTime??row.blockTime;
        deliver(token,row.signature,row.slot,time,swaps,seed && !recent(time)?"history":"rpc",
          Number.isSafeInteger(tx.transactionIndex) && tx.transactionIndex>=0?tx.transactionIndex:++serial,host);
      }
    } catch {
      if (!signal.aborted) gaps.add(token);
    } finally {
      if (pending?.signal===signal) pending=null;
    }
  }

  function scheduleRecovery(ms) {
    clearTimeout(catchUp);
    catchUp=setTimeout(()=>recover(true),ms);
  }
  function socketLost() {
    connection++;
    lastSocket.clear();
    gaps.add(active);
    repaint();
    // Include transactions from the gap even if the replacement socket
    // starts delivering new swaps before the next regular poll.
    scheduleRecovery(3000);
  }
  function disconnected() {
    clearTimeout(watchdog);
    ws=null;
    socketLost();
    provider=(provider+1)%endpoints.length;
    retry=setTimeout(connect,backoff);
    backoff=Math.min(30000,backoff*2);
  }
  function connect() {
    if (!controller || ws) return;
    const signal=controller.signal;
    if (native) {
      unsubscribe??=window.afterbellMarket?.(({host,index,result,offline})=>{
        if (signal.aborted) return;
        nativeHost=host;
        if (offline) {socketLost();return;}
        if (!result && connection) recover(true);
        if (tokens[index] && result) notify(tokens[index],result,signal);
        else repaint();
      });
      return;
    }
    let socket;
    try {socket=ws=new WebSocket(endpoints[provider]);}
    catch {disconnected();return;}
    const subscriptions=new Map();
    function timeout(ms) {
      clearTimeout(watchdog);
      watchdog=setTimeout(()=>socket.close(),ms);
    }
    timeout(12000);
    socket.onopen=()=>{
      if(socket!==ws) return;
      tokens.forEach(({pool},i)=>socket.send(JSON.stringify({jsonrpc:"2.0",id:i+1,
        method:"logsSubscribe",params:[{mentions:[pool]},{commitment:"confirmed"}]})));
    };
    socket.onmessage=({data})=>{
      if (socket!==ws) return;
      let msg;
      try {msg=JSON.parse(data);} catch {return;}
      if (!msg || msg.jsonrpc!=="2.0") return;
      if (msg.error) {socket.close();return;}
      if (msg.id) {
        const token=tokens[msg.id-1];
        if (token && Number.isSafeInteger(msg.result)) subscriptions.set(msg.result,token);
        if (subscriptions.size===tokens.length) {
          timeout(90000);
          if (connection) recover(true);
        }
        return;
      }
      if (msg.method!=="logsNotification") return;
      const token=subscriptions.get(msg.params?.subscription);
      if (!token) return;
      if (subscriptions.size===tokens.length) {timeout(90000);backoff=1000;}
      notify(token,msg.params.result,signal);
    };
    socket.onclose=()=>{if (socket===ws) disconnected();};
  }
  const api={
    restore(fills) {
      for (const {token,signature,index} of fills) {
        remember(key(token,signature));
        serial=Math.max(serial,index);
      }
    },
    start(){
      if (controller) return;
      started ||= now();
      controller=new AbortController();
      connect();
      recover(true);
      timer=setInterval(recover,pollDelay);
    },
    stop(){
      controller?.abort();
      pending?.abort();
      controller=pending=null;
      clearTimeout(catchUp);
      clearTimeout(retry);
      clearTimeout(watchdog);
      clearInterval(timer);
      unsubscribe?.();
      unsubscribe=null;
      ws?.close();
      ws=null;
      clocks.clear();
      lastSocket.clear();
    },
    reconfigure(info) {
      const running=Boolean(controller);
      api.stop();
      if(native) nativeHost=info.provider;
      else setPublic(info.mode);
      connection++;
      provider=blockedUntil=0;
      backoff=1000;
      lastPoll.clear();
      gaps.clear();
      gaps.add(active);
      if(running) api.start();
    },
    select(token) {
      if (token===active) return;
      // A slow RPC for the old pool must not block the newly selected one.
      pending?.abort();
      pending=null;
      clearTimeout(catchUp);
      active=token;
      recover(true);
    },
    retry(){recover(true);connect();},
    connected(token){return lastSocket.has(token);},
    get provider(){return native?nativeHost??"solana-rpc.publicnode.com":new URL(endpoints[provider]).host;}
  };
  return api;
}
