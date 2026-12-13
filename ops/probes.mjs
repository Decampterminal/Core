import {lookup} from "node:dns/promises";
import {createReader,providers} from "../desktop/rpc.cjs";
import {socketEndpoints,checkSocket} from "../desktop/market.cjs";
import network from "../desktop/network.json" with {type:"json"};
import pools from "../desktop/pools.json" with {type:"json"};
import release from "../landing/releases.json" with {type:"json"};

export function selectProvider(publicOnly,key) {
  if(publicOnly) return providers()[0];
  if(!key) throw Error("AFTERBELL_HELIUS_API_KEY is missing");
  return providers(key)[0];
}

export {checkSocket};

export async function checkRpc(provider,{request=fetch,open}={}) {
  // The production check must never accept a receipt from a backup.
  let result;
  try {
    const response=await request(provider.http,{method:"POST",redirect:"error",signal:AbortSignal.timeout(7000),
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id:1,jsonrpc:"2.0",method:"getGenesisHash",params:[]})});
    if(!response.ok) throw Error();
    result=await response.json();
  } catch {throw Error("Mainnet authentication or connection failed");}
  if(result?.id!==1 || result.jsonrpc!=="2.0" || result.error || result.result!==network.genesisHash)
    throw Error("Solana mainnet identity mismatch");
  const read=createReader([provider],{request});
  const rows=await read("getSignaturesForAddress",pools[0]);
  const record=rows.result?.[0];
  if(!record) throw Error("Missing confirmed pool activity");
  const time=await read("getBlockTime",record.slot);
  const tx=await read("getTransaction",record.signature);
  if(time.result!==record.blockTime || tx.result?.slot!==record.slot || tx.result.meta.err!==null ||
     tx.result.transaction.signatures[0]!==record.signature) throw Error("Transaction and block time check failed");
  const sockets=provider.host===network.fallback?socketEndpoints(provider.ws):[provider.ws];
  const unavailable=[];
  for(const url of sockets) {
    const socketHost=new URL(url).host;
    try {
      const subscriptions=await checkSocket(url,open);
      return {host:provider.host,socketHost,cluster:network.cluster,slot:record.slot,subscriptions,unavailable};
    } catch {unavailable.push(socketHost);}
  }
  throw Error("Pool subscriptions failed");
}

export async function checkDomain({resolve=lookup,request=fetch}={}) {
  const site=new URL(network.origin);
  if(site.protocol!=="https:"||site.origin!==network.origin) throw Error("Invalid canonical origin");
  try {await resolve(site.hostname);}
  catch {throw Error("Domain does not resolve");}
  const get=async path=>{
    const response=await request(new URL(path,site),{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw Error("Site returned HTTP "+response.status);
    return response;
  };
  for(const path of ["/","/docs.html","/download.html","/widgets.html","/widget-guide.html"]) {
    const html=await (await get(path)).text();
    const href=new URL(path,site).href;
    if(!html.includes('<link rel="canonical" href="'+href+'">') ||
       !html.includes('<meta property="og:url" content="'+href+'">'))
      throw Error("Unexpected canonical site at "+path);
  }
  const live=await (await get("/releases.json")).json();
  if(live.version!==release.version || !Array.isArray(live.files) || live.files.length!==release.files.length ||
     !release.files.every(({target,size,sha256})=>live.files.some(file=>file.target===target &&
       file.file==="decapm-"+release.version+"-"+target && file.size===size && file.sha256===sha256)))
    throw Error("Deployment manifest mismatch");
  return {origin:site.origin,version:live.version,downloads:live.files.length};
}
