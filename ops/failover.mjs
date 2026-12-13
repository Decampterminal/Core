// Test-only faults. This module is not included in the desktop runtime.
import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:net";
import {providers,createReader} from "../desktop/rpc.cjs";
import network from "../desktop/network.json" with {type:"json"};
import {tokens,decodeSwaps} from "../previews/candles.js";

// Exercise the packaged WSS client using its existing first-socket override.
// Only this temporary app process uses the loopback listener.
export async function interruptPrimary() {
  const attempts=[];
  const server=createServer(socket=>{
    socket.on("error",()=>socket.destroy());
    socket.setTimeout(3000,()=>socket.destroy());
    socket.once("data",chunk=>{
      // Drop the TLS handshake, without issuing a certificate or reading credentials.
      if(chunk[0]===0x16) attempts.push(new Date().toISOString());
      socket.destroy();
    });
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const env={...process.env,AFTERBELL_SOLANA_WS:"wss://127.0.0.1:"+server.address().port+"/"};
  delete env.AFTERBELL_HELIUS_API_KEY;
  return {
    env,
    close:()=>server.close(),
    verify(observed) {
      assert.ok(attempts.length,"The app never reached the failing primary");
      assert.equal(observed.state,"Live");
      const host=observed.rpc.replace(/^Solana RPC · /,"");
      assert.ok([network.fallback,network.publicSocket].includes(host),"Expected a public socket");
      const elapsed=Date.parse(observed.receivedAt)-Date.parse(attempts[0]);
      assert.ok(elapsed>=0,"Live quote preceded the test fault");
      return {fault:"local TLS disconnect",attempts:[...attempts],liveHost:host,msUntilObservedTrade:elapsed};
    }
  };
}

// Use the same HTTP reader as the main process. Intercept only the primary
// request locally. Never send the test credential to any external host.
export async function verifyHttpFailover(receipt) {
  const [primary,backup]=providers("local_failure_probe");
  const attempts=[];
  let initialBody;
  const read=createReader([primary,backup],{request:async(url,options)=>{
    const method=JSON.parse(options.body).method;
    if(url===primary.http) {
      initialBody=options.body;
      attempts.push({host:primary.host,method,status:429,simulated:true});
      return new Response(null,{status:429});
    }
    if(url!=="https://"+network.fallback+"/" || options.body.includes("local_failure_probe"))
      throw Error("Unexpected fallback request");
    if(!initialBody || (method==="getTransaction" && options.body!==initialBody))
      throw Error("Transaction replay differs from the original request");
    const response=await fetch(url,options);
    attempts.push({host:backup.host,method,status:response.status,simulated:false});
    return response;
  }});
  const trade=await read("getTransaction",receipt.signature);
  const time=await read("getBlockTime",receipt.slot);
  assert.deepEqual(attempts.map(item=>[item.host,item.method,item.status]),[
    [primary.host,"getTransaction",429],[backup.host,"getTransaction",200],[backup.host,"getBlockTime",200]
  ]);
  assert.equal(trade.host,network.fallback);
  assert.equal(time.host,network.fallback);
  assert.equal(trade.result.transaction.signatures[0],receipt.signature);
  assert.equal(trade.result.slot,receipt.slot);
  assert.equal(trade.result.blockTime,time.result);
  assert.equal(new Date(time.result*1000).toISOString(),receipt.blockTime);
  const token=tokens.find(t=>t.pool===receipt.pool);
  assert.deepEqual(decodeSwaps(token,{err:trade.result.meta.err,logs:trade.result.meta.logMessages}),receipt.swaps);
  return {attempts,slot:receipt.slot,signature:receipt.signature};
}
