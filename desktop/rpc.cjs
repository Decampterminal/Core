// Only the main process constructs authenticated URLs. Never put these in a
// manifest, renderer, exception, or diagnostic message.
const network=require("./network.json");
const pools=require("./pools.json");
const signature=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const positive=value=>Number.isSafeInteger(value)&&value>0;

function providers(key) {
  const fallback={host:network.fallback,http:"https://"+network.fallback+"/",ws:"wss://"+network.fallback+"/"};
  if(!key) return [fallback];
  if(typeof key!=="string" || !/^[a-zA-Z0-9_-]{8,160}$/.test(key)) throw Error("Invalid Helius key format.");
  const endpoint=network.primary+"/?api-key="+encodeURIComponent(key);
  return [{host:network.primary,http:"https://"+endpoint,ws:"wss://"+endpoint},fallback];
}

function paramsFor(method,value) {
  if(method==="getBlockTime" && positive(value)) return [value];
  if(method==="getSignaturesForAddress" && pools.includes(value)) return [value,{commitment:"confirmed",limit:64}];
  if(method==="getTransaction" && typeof value==="string" && signature.test(value))
    return [value,{commitment:"confirmed",encoding:"json",maxSupportedTransactionVersion:1}];
  throw Error("Unsupported market request.");
}

// Return only the public fields the swap decoder uses.
function project(method,result) {
  if(method==="getBlockTime" && (result===null||positive(result))) return result;
  if(method==="getSignaturesForAddress" && Array.isArray(result) && result.length<=64) {
    return result.filter(row=>row?.err===null && positive(row.slot) && typeof row.signature==="string" &&
      signature.test(row.signature) && ["confirmed","finalized"].includes(row.confirmationStatus) && positive(row.blockTime))
      .map(({slot,signature,blockTime,confirmationStatus})=>({slot,signature,blockTime,confirmationStatus,err:null}));
  }
  if(method==="getTransaction") {
    if(result===null) return null;
    const {slot,blockTime,transactionIndex,transaction,meta}=result;
    if(positive(slot) && typeof transaction?.signatures?.[0]==="string" && signature.test(transaction.signatures[0]) &&
        (blockTime===null||positive(blockTime)) && meta && Array.isArray(meta.logMessages) &&
        meta.logMessages.every(log=>typeof log==="string")) {
      return {slot,blockTime,transactionIndex:Number.isSafeInteger(transactionIndex)?transactionIndex:null,
        transaction:{signatures:[transaction.signatures[0]]},meta:{err:meta.err===null?null:true,logMessages:meta.logMessages}};
    }
  }
  throw Error("Unexpected market data.");
}

function createReader(endpoints,{request=fetch,now=Date.now,signal}={}) {
  const retry=new Map();
  let serial=0,inFlight=0;
  return async function read(method,value) {
    let params;
    try {params=paramsFor(method,value);} catch {return {status:400};}
    if(inFlight>=8) return {status:429};
    inFlight++;
    try {
      const id=++serial;
      let busy=false;
      for(const {host,http} of endpoints) {
        if(signal?.aborted) return {status:503};
        if(retry.get(host)>now()) {busy=true;continue;}
        try {
          const timeout=AbortSignal.timeout(5000);
          const response=await request(http,{method:"POST",redirect:"error",credentials:"omit",
            headers:{"Content-Type":"application/json"},signal:signal?AbortSignal.any([signal,timeout]):timeout,
            body:JSON.stringify({id,jsonrpc:"2.0",method,params})});
          if(response.status===429) busy=true;
          if(!response.ok) throw Error();
          const packet=await response.json();
          if(signal?.aborted || packet.jsonrpc!=="2.0" || packet.id!==id || packet.error) throw Error();
          return {status:200,host,result:project(method,packet.result)};
        } catch {
          retry.set(host,now()+30000);
        }
      }
      return {status:busy?429:503};
    } finally {inFlight--;}
  };
}
module.exports={providers,createReader,paramsFor};
