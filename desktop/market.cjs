// One read-only market subscription per app. Only pool indexes and public
// transaction logs cross the bridge. The settings controller owns URLs.
const pools=require("./pools.json");
const network=require("./network.json");
const publicSocket="wss://"+network.publicSocket+"/";
const backup="wss://"+network.fallback+"/";

function endpoint(value) {
  const url=new URL(value || publicSocket);
  if (url.protocol!=="wss:" || url.username || url.password || url.hash) throw Error("Expected a secure market socket.");
  return url.href;
}
function socketEndpoints(url) {
  return [...new Set([endpoint(url),backup,publicSocket])];
}
function marketSocket(push,{create=url=>new WebSocket(url),url=process.env.AFTERBELL_SOLANA_WS,alias}={}) {
  const providers=socketEndpoints(url);
  let stopped=false,socket,retry,watchdog,provider=0,delay=1000;
  function connect() {
    if (stopped) return;
    const source=providers[provider];
    const host=provider===0 && alias ? alias : new URL(source).host;
    const subscriptions=new Map();
    let current;
    function reset() {
      if (stopped || socket!==current) return;
      clearTimeout(watchdog);
      socket=null;
      current?.close();
      push({host,offline:true});
      provider=(provider+1)%providers.length;
      retry=setTimeout(connect,delay);
      delay=Math.min(delay*2,30000);
    }
    function timeout(ms) {
      clearTimeout(watchdog);
      watchdog=setTimeout(reset,ms);
    }
    try {socket=current=create(source);}
    catch {socket=undefined;reset();return;}
    timeout(12000);
    current.onerror=current.onclose=reset;
    current.onopen=()=>{
      if (stopped || socket!==current) return;
      push({host});
      try {
        for (const [i,pool] of pools.entries()) {
          current.send(JSON.stringify({jsonrpc:"2.0",id:i+1,method:"logsSubscribe",
            params:[{mentions:[pool]},{commitment:"confirmed"}]}));
        }
      } catch {reset();}
    };
    current.onmessage=({data})=>{
      if (stopped || socket!==current || typeof data!=="string" || data.length>65536) return;
      let packet;
      try {packet=JSON.parse(data);} catch {return;}
      if (packet?.jsonrpc!=="2.0") return;
      if (packet.error) return reset();
      const {id,result,params}=packet;
      if (Number.isInteger(id) && id>0 && id<=pools.length && Number.isSafeInteger(result) && result>=0) {
        if(subscriptions.has(result) || [...subscriptions.values()].includes(id-1)) return reset();
        subscriptions.set(result,id-1);
        if (subscriptions.size===pools.length) timeout(90000);
        return;
      }
      if (packet.method!=="logsNotification" || !subscriptions.has(params?.subscription)) return;
      const slot=params.result?.context?.slot,value=params.result?.value;
      if (!Number.isSafeInteger(slot) || slot<=0 || value?.err!==null ||
          !Array.isArray(value.logs) || typeof value.signature!=="string" ||
          !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value.signature)) return;
      if (subscriptions.size===pools.length) {timeout(90000);delay=1000;}
      push({host,index:subscriptions.get(params.subscription),result:{context:{slot},
        value:{err:null,signature:value.signature,logs:value.logs}}});
    };
  }
  connect();
  return ()=>{
    stopped=true;
    clearTimeout(watchdog);
    clearTimeout(retry);
    socket?.close();
  };
}

// Only a complete set of distinct subscription receipts counts as success.
function checkSocket(url,open=url=>new WebSocket(url),signal) {
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const socket=open(url);
    const receipts=new Map();
    const timer=setTimeout(()=>finish(false),12000);
    let done=false;
    const cancel=()=>finish(false);
    signal?.addEventListener("abort",cancel,{once:true});
    function finish(ok) {
      if(done) return;
      done=true;
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
      try {socket.close();} catch {}
      if(ok) resolve(receipts.size);
      else reject(Error("Pool subscriptions failed"));
    }
    socket.onerror=socket.onclose=()=>finish(false);
    socket.onopen=()=>{
      if(done) return;
      try {
        for(const [index,pool] of pools.entries()) {
          socket.send(JSON.stringify({id:index+1,jsonrpc:"2.0",method:"logsSubscribe",
            params:[{mentions:[pool]},{commitment:"confirmed"}]}));
        }
      } catch {finish(false);}
    };
    socket.onmessage=({data})=>{
      if(done) return;
      if(typeof data!=="string" || data.length>65536) return finish(false);
      let packet;
      try {packet=JSON.parse(data);} catch {return finish(false);}
      if(packet?.jsonrpc!=="2.0" || packet.error) return finish(false);
      if(packet.method==="logsNotification") return;
      if(!Number.isInteger(packet.id)||packet.id<1||packet.id>pools.length||
          !Number.isSafeInteger(packet.result)||packet.result<0||receipts.has(packet.id)) return finish(false);
      receipts.set(packet.id,packet.result);
      if(receipts.size===pools.length) finish(new Set(receipts.values()).size===pools.length);
    };
  });
}

module.exports={marketSocket,endpoint,socketEndpoints,checkSocket};
