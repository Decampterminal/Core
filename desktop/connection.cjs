// User-entered credentials never become part of the data supplied to widgets.
const {isIP}=require("node:net");
const {providers,createReader}=require("./rpc.cjs");
const {marketSocket,endpoint,checkSocket,socketEndpoints}=require("./market.cjs");
const network=require("./network.json");
const pools=require("./pools.json");

class Problem extends Error {}
function fail(code) {throw new Problem(code);}
const secretMode=mode=>mode==="helius" || mode==="custom";

function address(raw,scheme,key) {
  const bad=scheme==="https"?"https":"wss";
  if(!raw.startsWith(scheme+"://") || /[\u0000-\u0020\\#\x7f]/.test(raw)) fail(bad);
  const authority=raw.slice(scheme.length+3).split(/[/?]/)[0];
  if(!authority || /[{}@%]/.test(authority)) fail(bad);
  let url;
  try {url=new URL(raw.replaceAll("{key}",encodeURIComponent(key)));}
  catch {fail(bad);}
  const host=url.hostname;
  if(url.protocol!==scheme+":" || url.username || url.password || url.port==="0" ||
    isIP(host) || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(host) ||
    /\.(?:local|localhost|internal|lan|home|arpa)$/i.test(host)) fail(bad);
  return url;
}

function cleanSettings(input,current={}) {
  if(!input || typeof input!=="object" || !Object.hasOwn(input,"mode") ||
    ![Object.prototype,null].includes(Object.getPrototypeOf(input))) fail("invalid");
  const {mode}=input;
  if(!["auto","public","solana","helius","custom"].includes(mode)) fail("invalid");
  const allowed=["mode",...(secretMode(mode)?["key"]:[]),...(mode==="custom"?["http","ws"]:[])];
  if(Object.keys(input).some(k=>!allowed.includes(k) || typeof input[k]!=="string" || input[k].length>2048)) fail("invalid");
  const key=(input.key??"").trim();
  if(mode==="helius") {
    const value=key || (current.mode===mode && current.key);
    if(!value || !/^[a-zA-Z0-9_-]{8,160}$/.test(value)) fail("key");
    return {mode,key:value};
  }
  if(mode!=="custom") return {mode};
  const http=(input.http??"").trim(),ws=(input.ws??"").trim();
  // An endpoint replacement starts with an empty key. Never forward a
  // previously stored key to a newly supplied hostname, path or socket.
  const reuse=!http && !ws && current.mode===mode;
  const next={mode,http:reuse?current.http:http,ws:reuse?current.ws:ws,key:key || (reuse?current.key:"")};
  if(!next.http) fail("https");
  const placeholder=next.http.includes("{key}") || next.ws.includes("{key}");
  if(next.key && (!placeholder || !/^[!-~]{1,512}$/.test(next.key) || /^\.{1,2}$/.test(next.key))) fail("template");
  if(placeholder && !next.key) fail("customKey");
  const a=address(next.http,"https",next.key);
  if(next.ws) {
    const b=address(next.ws,"wss",next.key);
    if(next.ws.includes("{key}") && a.host!==b.host) fail("host");
  }
  return next;
}

function sources(settings,defaults) {
  const [fallback]=providers();
  switch(settings.mode) {
    case "auto": return defaults;
    case "public": return [fallback];
    case "solana": {
      const host=network.publicSocket;
      return [{host,http:"https://"+host+"/",ws:"wss://"+host+"/"},fallback];
    }
    case "helius": return providers(settings.key);
    case "custom": {
      const http=address(settings.http,"https",settings.key).href;
      const ws=settings.ws?address(settings.ws,"wss",settings.key).href:http.replace(/^https:/,"wss:");
      // A custom hostname may itself contain a token. Report only an alias.
      return [{host:"Custom RPC",http,ws},fallback];
    }
  }
  fail("invalid");
}

async function probe(provider,signal,{request=fetch,open}={}) {
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
  let reply;
  try {
    const response=await request(provider.http,{method:"POST",credentials:"omit",redirect:"error",signal:timeout,
      headers:{"Content-Type":"application/json"},body:JSON.stringify({id:1,jsonrpc:"2.0",method:"getGenesisHash",params:[]})});
    if(!response.ok) fail(response.status===429?"limited":"http");
    reply=await response.json();
  } catch(error) {fail(error instanceof Problem?error.message:"http");}
  if(reply?.id!==1 || reply?.jsonrpc!=="2.0" || reply.error) fail("http");
  if(reply.result!==network.genesisHash) fail("chain");
  const read=createReader([provider],{request,signal:timeout});
  const list=await read("getSignaturesForAddress",pools[0]);
  if(list.status!==200 || !list.result.length) fail(list.status===429?"limited":"read");
  // A backup cannot validate a user's private connection. Only PublicNode's
  // built-in public profile can use Solana's public subscription service.
  const sockets=provider.host===network.fallback?socketEndpoints(provider.ws):[provider.ws];
  for(const url of sockets) {
    signal.throwIfAborted();
    try {
      await checkSocket(url,open,signal);
      return {fallback:url!==provider.ws};
    } catch { /* An endpoint failure must never return the URL or a key. */ }
  }
  fail("socket");
}

async function createConnections({store,environmentKey,override,request,open,check=probe}) {
  let defaults;
  try {defaults=providers(environmentKey);}
  catch {defaults=providers();}
  const envKey=defaults[0].host===network.primary;
  let invalidOverride=false;
  if(override) {
    try {defaults[0]={...defaults[0],ws:endpoint(override)};}
    catch {invalidOverride=true;}
  }
  let state={mode:"auto"},storage="default",locked=false,job;
  try {
    state=cleanSettings(await store.load());
    if(state.mode!=="auto") storage=secretMode(state.mode)?"encrypted":"device";
  } catch {locked=true;}
  let active=sources(state,defaults);
  let session=new AbortController();
  let reader=createReader(active,{request,signal:session.signal});
  let stopWatch;
  function stop() {stopWatch?.();stopWatch=null;}
  function watch(push) {
    if(stopWatch || (state.mode==="auto" && invalidOverride)) return;
    const custom=state.mode==="custom" || state.mode==="auto" && override;
    stopWatch=marketSocket(push,{url:active[0].ws,create:open,alias:custom?"Custom RPC":undefined});
  }
  async function read(method,value) {
    const current=reader;
    const response=await current(method,value);
    return reader===current?response:{status:503};
  }
  function info() {
    return {mode:state.mode,storage,locked,envKey,hasKey:Boolean(state.key),
      separateSocket:Boolean(state.ws),provider:active[0].host};
  }
  function cancel() {job?.abort();}
  async function configure(action,input) {
    if(action==="info") return {ok:true,...info(),secure:await store.available()};
    if(action==="cancel") {cancel();return {ok:true};}
    if(!["check","apply","once"].includes(action)) return {ok:false,error:"invalid"};
    if(job) return {ok:false,error:"busy"};
    job=new AbortController();
    const {signal}=job;
    try {
      const draft=cleanSettings(input,state);
      const proposed=sources(draft,defaults);
      const checking=action==="check";
      if(action==="once" && !secretMode(draft.mode)) fail("invalid");
      if(action==="once" && storage==="encrypted") fail("locked");
      if(locked && !checking && draft.mode!=="auto") fail("locked");
      let result={};
      if(checking || secretMode(draft.mode)) {
        if(draft.mode==="auto" && invalidOverride) fail("wss");
        result=await check(proposed[0],signal,{request,open});
        signal.throwIfAborted();
      }
      if(checking) return {ok:true,...result};
      if(secretMode(draft.mode) && storage==="encrypted" && !await store.available()) fail("locked");
      signal.throwIfAborted();
      const saved=action==="once"?"session":await store.save(draft,signal);
      if(saved==="session") signal.throwIfAborted();
      if(saved==="session" && storage==="encrypted") fail("locked");
      stop();
      session.abort();
      session=new AbortController();
      state=draft;
      storage=saved;
      locked=false;
      active=proposed;
      reader=createReader(active,{request,signal:session.signal});
      return {ok:true,...info(),...result};
    } catch(error) {
      return {ok:false,error:signal.aborted?"cancelled":error instanceof Problem?error.message:"storage"};
    } finally {job=null;}
  }
  return {configure,watch,stop,read,cancel};
}
module.exports={createConnections,cleanSettings,probe};
