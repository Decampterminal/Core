import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {checkDomain,checkRpc,selectProvider} from "./probes.mjs";
import {createReader,providers} from "../desktop/rpc.cjs";
import {documentResponse,home} from "../desktop/policy.cjs";
import {marketSocket,socketEndpoints} from "../desktop/market.cjs";
import pools from "../desktop/pools.json" with {type:"json"};
import network from "../desktop/network.json" with {type:"json"};
import release from "../landing/releases.json" with {type:"json"};

const secret="example_test_key_123456";
const [primary,backup]=providers(secret);
const signature="5".repeat(88);
const slot=420,blockTime=1797125878;
const row={slot,blockTime,signature,err:null,confirmationStatus:"confirmed"};
const tx={slot,blockTime,transaction:{signatures:[signature],message:"not needed"},
  meta:{logMessages:["Program log: x"],err:null,postBalances:[12]}};

function fakeHttp(results={}) {
  return async (url,options)=>{
    const {id,method}=JSON.parse(options.body);
    const values={getGenesisHash:network.genesisHash,getSignaturesForAddress:[row],getBlockTime:blockTime,getTransaction:tx,...results};
    return Response.json({jsonrpc:"2.0",id,result:values[method]});
  };
}
function openSocket(url) {
  const socket={
    send(raw) {
      const {method,id,params}=JSON.parse(raw);
      assert.equal(method,"logsSubscribe");
      assert.deepEqual(params,[{mentions:[pools[id-1]]},{commitment:"confirmed"}]);
      queueMicrotask(()=>socket.onmessage({data:JSON.stringify({id,jsonrpc:"2.0",result:1000+id})}));
    },
    close(){}
  };
  queueMicrotask(()=>socket.onopen());
  return socket;
}

test("one private Helius key configures both transports and never travels to the backup",()=>{
  assert.equal(primary.http,"https://mainnet.helius-rpc.com/?api-key="+secret);
  assert.equal(primary.ws,"wss://mainnet.helius-rpc.com/?api-key="+secret);
  assert.deepEqual(providers(),[backup]);
  assert.deepEqual(selectProvider(true,secret),backup);
  assert.throws(()=>selectProvider(false,""),/missing/);
  assert.throws(()=>providers(secret+"&to=another-host"),/Invalid/);
  assert.ok(!JSON.stringify(backup).includes(secret));
  assert.deepEqual(socketEndpoints(primary.ws),[primary.ws,backup.ws,"wss://api.mainnet-beta.solana.com/"]);
  assert.deepEqual(socketEndpoints(backup.ws),[backup.ws,"wss://api.mainnet-beta.solana.com/"]);
});

test("the RPC command reports fallback or failure and exits even when a socket stays open",()=>{
  const values={getGenesisHash:network.genesisHash,getSignaturesForAddress:[row],getBlockTime:blockTime,getTransaction:tx};
  for(const recovered of [true,false]) {
    const fixture=`
      const values=${JSON.stringify(values)};
      globalThis.fetch=async (url,options)=>{
        const {id,method}=JSON.parse(options.body);
        return Response.json({jsonrpc:"2.0",id,result:values[method]});
      };
      globalThis.WebSocket=class {
        constructor(url) {
          const ok=${recovered} && new URL(url).hostname===${JSON.stringify(network.publicSocket)};
          queueMicrotask(()=>ok?this.onopen():this.onerror());
        }
        send(raw) {
          const {id}=JSON.parse(raw);
          queueMicrotask(()=>this.onmessage({data:JSON.stringify({jsonrpc:"2.0",id,result:500+id})}));
        }
        // The peer never completes its side of the close handshake.
        close(){setInterval(()=>{},60000);}
      };
    `;
    const run=spawnSync(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(fixture),
      fileURLToPath(new URL("./check.mjs",import.meta.url)),"--public"],{encoding:"utf8",timeout:5000});
    assert.ifError(run.error);
    assert.equal(run.status,recovered?0:1,run.stderr);
    if(recovered) {
      assert.match(run.stdout,/DEGRADED/);
      assert.ok(run.stdout.includes(network.publicSocket));
      assert.match(run.stdout,/subscriptions: 3/);
    } else assert.match(run.stderr,/FAIL .*Pool subscriptions failed/);
  }
});

test("desktop CSP allows neither direct RPC nor the reserved website origin",()=>{
  const csp=documentResponse("<script>0</script>")(new Request(home)).headers.get("Content-Security-Policy");
  for(const value of [primary.host,backup.host,network.origin]) assert.ok(!csp.includes(value));
});

test("the renderer cannot submit transactions, choose arbitrary pools or pass RPC options",async()=>{
  let calls=0;
  const read=createReader([primary],{request:()=>calls++});
  for(const [method,value] of [["sendTransaction","signed"],["getSignaturesForAddress","outside"],
    ["getTransaction",signature+"+"],["getTransaction",[signature]],["getBlockTime",-1],
    ["getBlockTime","https://another.invalid"],["getGenesisHash",null]]) {
    assert.equal((await read(method,value)).status,400);
  }
  assert.equal(calls,0);
});

test("HTTP responses are reduced to market data, with no private URLs",async()=>{
  const replies=[];
  const read=createReader([primary],{request:async(url,options)=>{
    assert.equal(url,primary.http);
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
    replies.push(JSON.parse(options.body));
    return fakeHttp()(url,options);
  }});
  const list=await read("getSignaturesForAddress",pools[1]);
  const result=await read("getTransaction",signature);
  assert.deepEqual(list.result,[row]);
  assert.deepEqual(replies[0].params,[pools[1],{limit:64,commitment:"confirmed"}]);
  assert.equal(result.host,primary.host);
  assert.deepEqual(result.result.meta,{err:null,logMessages:tx.meta.logMessages});
  assert.ok(!JSON.stringify([result,list]).includes(secret));
});

test("rate limits cool down only the affected host and Helius is retried",async()=>{
  const calls=[];
  let clock=1000;
  const read=createReader([primary,backup],{now:()=>clock,request:async(url,options)=>{
    calls.push(url);
    if(calls.length===1) return new Response(null,{status:429});
    return fakeHttp()(url,options);
  }});
  assert.equal((await read("getBlockTime",slot)).host,backup.host);
  clock+=29999;
  assert.equal((await read("getBlockTime",slot)).host,backup.host);
  clock++;
  assert.equal((await read("getBlockTime",slot)).host,primary.host);
  assert.deepEqual(calls,[primary.http,backup.http,backup.http,primary.http]);
});

test("authentication errors and upstream exceptions cannot expose a credential",async()=>{
  const fail=async url=>{throw Error("bad "+url);};
  const read=createReader([primary],{request:fail});
  assert.deepEqual(await read("getBlockTime",slot),{status:503});
  await assert.rejects(checkRpc(primary,{request:fail}),error=>!String(error).includes(secret));
  await assert.rejects(checkRpc(primary,{request:fakeHttp(),open:url=>{throw Error(url);}}),/subscriptions failed/);
});

test("transport, HTTP and JSON-RPC faults replay the same read on the anonymous backup",async()=>{
  for(const fault of [
    ()=>{throw new DOMException("Timed out","TimeoutError");},
    ()=>new Response(null,{status:503}),
    ()=>new Response("invalid JSON"),
    ()=>Response.json({jsonrpc:"2.0",id:1,error:{code:-32005}}),
    ()=>Response.json({jsonrpc:"2.0",id:2,result:tx})
  ]) {
    const calls=[];
    const read=createReader(providers(secret),{request:(url,options)=>{
      calls.push({url,body:options.body});
      return calls.length===1?fault():fakeHttp()(url,options);
    }});
    const result=await read("getTransaction",signature);
    assert.deepEqual(calls.map(c=>c.url),[primary.http,backup.http]);
    assert.equal(calls[0].body,calls[1].body);
    assert.ok(!JSON.stringify(calls[1]).includes(secret));
    assert.equal(result.host,backup.host);
    assert.equal(result.result.transaction.signatures[0],signature);
  }
});

test("a total HTTP outage returns no quote, suppresses retries and recovers on the primary",async()=>{
  let time=0;
  const calls=[];
  const read=createReader(providers(secret),{now:()=>time,request:(url,options)=>{
    calls.push(url);
    if(!time) throw Error("Disconnected");
    return fakeHttp()(url,options);
  }});
  assert.deepEqual(await read("getBlockTime",slot),{status:503});
  time=29999;
  assert.deepEqual(await read("getBlockTime",slot),{status:429});
  assert.deepEqual(calls,[primary.http,backup.http]);
  time++;
  assert.deepEqual(await read("getBlockTime",slot),{status:200,host:primary.host,result:blockTime});
  assert.deepEqual(calls,[primary.http,backup.http,primary.http]);
});

function connectionTest(t) {
  t.mock.timers.enable({apis:["setTimeout"]});
  const sockets=[],packets=[];
  const stop=marketSocket(packet=>packets.push(packet),{url:primary.ws,create:url=>{
    const socket={
      url,sent:[],closed:false,
      send(raw){this.sent.push(JSON.parse(raw));},
      close(){this.closed=true;},
      packet(message){this.onmessage({data:JSON.stringify({jsonrpc:"2.0",...message})});},
      ready(count=3) {
        this.onopen();
        assert.deepEqual(this.sent,pools.map((pool,index)=>({id:index+1,jsonrpc:"2.0",method:"logsSubscribe",
          params:[{mentions:[pool]},{commitment:"confirmed"}]})));
        for(let id=1;id<=count;id++) this.packet({id,result:id+10});
      },
      trade(id){this.packet({method:"logsNotification",params:{subscription:id+10,result:{
        context:{slot},value:{err:null,signature,logs:["public data"]}}}});}
    };
    sockets.push(socket);
    return socket;
  }});
  t.after(stop);
  return {sockets,packets,stop,tick:ms=>t.mock.timers.tick(ms)};
}

test("a dropped active socket resubscribes all pools once and rejects late primary messages",t=>{
  const {sockets,packets,tick,stop}=connectionTest(t);
  const original=sockets[0];
  original.ready();
  original.trade(1);
  original.onerror();
  original.onclose();
  assert.ok(original.closed);
  assert.deepEqual(packets.at(-1),{host:primary.host,offline:true});
  tick(999);
  assert.equal(sockets.length,1);
  tick(1);
  assert.deepEqual(sockets.map(s=>s.url),[primary.ws,backup.ws]);
  sockets[1].ready();
  original.trade(2);
  for(const id of [1,2,3]) sockets[1].trade(id);
  assert.deepEqual(packets.filter(p=>p.result).map(p=>[p.host,p.index]),[
    [primary.host,0],[backup.host,0],[backup.host,1],[backup.host,2]
  ]);
  assert.equal(packets.filter(p=>p.offline).length,1);
  assert.ok(!JSON.stringify(packets).includes(secret));
  sockets[1].onclose();
  stop();
  tick(120000);
  assert.equal(sockets.length,2);
});

test("partial subscriptions time out, the public socket takes over and silence cycles back",t=>{
  const {sockets,tick}=connectionTest(t);
  sockets[0].ready(2);
  tick(11999);
  sockets[0].trade(1);
  assert.equal(sockets[0].closed,false);
  tick(1);
  assert.ok(sockets[0].closed);
  tick(1000);
  sockets[1].ready(0);
  sockets[1].packet({id:1,error:{code:-32005}});
  tick(1999);
  assert.equal(sockets.length,2);
  tick(1);
  assert.deepEqual(sockets.map(s=>s.url),[primary.ws,backup.ws,"wss://"+network.publicSocket+"/"]);
  sockets[2].ready();
  sockets[2].trade(3);
  tick(89999);
  assert.equal(sockets[2].closed,false);
  tick(1);
  assert.ok(sockets[2].closed);
  tick(1000);
  assert.equal(sockets[3].url,primary.ws);
});

test("a mainnet check uses the chosen provider for HTTP and three distinct subscriptions",async()=>{
  const visited=[];
  const result=await checkRpc(primary,{request:(url,options)=>{
    visited.push(url);
    return fakeHttp()(url,options);
  },open:url=>{visited.push(url);return openSocket(url);}});
  assert.deepEqual(result,{host:primary.host,socketHost:primary.host,cluster:"mainnet-beta",slot,subscriptions:3,unavailable:[]});
  assert.deepEqual(visited,[primary.http,primary.http,primary.http,primary.http,primary.ws]);
});

test("only public diagnostics can fall back and must report the unavailable socket",async()=>{
  const result=await checkRpc(backup,{request:fakeHttp(),open:url=>{
    if(url===backup.ws) throw Error("Unavailable");
    return openSocket(url);
  }});
  assert.equal(result.host,backup.host);
  assert.equal(result.socketHost,network.publicSocket);
  assert.deepEqual(result.unavailable,[backup.host]);
});

test("wrong chain, unrelated transaction or duplicate receipts block production readiness",async()=>{
  await assert.rejects(checkRpc(primary,{request:fakeHttp({getGenesisHash:"another"}),open:openSocket}),/identity mismatch/);
  await assert.rejects(checkRpc(primary,{request:fakeHttp({getTransaction:{...tx,slot:slot+1}}),open:openSocket}),/block time/);
  await assert.rejects(checkRpc(primary,{request:fakeHttp(),open:url=>{
    const socket=openSocket(url);
    const send=socket.send;
    socket.send=()=>send(JSON.stringify({id:1,method:"logsSubscribe",params:[{mentions:[pools[0]]},{commitment:"confirmed"}]}));
    return socket;
  }}),/subscriptions failed/);
});

test("the WebSocket bridge uses three read-only subscriptions, disclosing only the host",()=>{
  let socket;
  const sent=[],packets=[];
  const stop=marketSocket(p=>packets.push(p),{url:primary.ws,create:url=>{
    assert.equal(url,primary.ws);
    return socket={send:value=>sent.push(JSON.parse(value)),close(){}};
  }});
  try {
    socket.onopen();
    assert.deepEqual(sent.map(s=>s.params[0].mentions[0]),pools);
    assert.ok(sent.every(s=>s.method==="logsSubscribe"));
    assert.deepEqual(packets,[{host:primary.host}]);
  } finally {stop();}
});

test("domain readiness requires DNS, HTTPS, canonical identity and the exact release",async()=>{
  const files=release.files.map(f=>({...f,file:"decapm-"+release.version+"-"+f.target}));
  const resolve=async host=>assert.equal(host,"afterbell.market");
  const request=async (url,options)=>{
    assert.equal(url.origin,network.origin);
    assert.equal(options.redirect,"error");
    return url.pathname==="/releases.json"?Response.json({version:release.version,files}):
      new Response('<link rel="canonical" href="'+url.href+'"><meta property="og:url" content="'+url.href+'">');
  };
  assert.equal((await checkDomain({resolve,request})).downloads,3);
  await assert.rejects(checkDomain({resolve,request:(url,options)=>
    request(url.pathname==="/download.html"?new URL(network.origin):url,options)}),/canonical site at \/download/);
  files[0].sha256="0".repeat(64);
  await assert.rejects(checkDomain({resolve,request}),/manifest mismatch/);
  await assert.rejects(checkDomain({resolve,request:async()=>new Response("parked domain")}),/canonical/);
  await assert.rejects(checkDomain({resolve:async()=>{throw Error();},request}),/does not resolve/);
});

test("public configuration contains no credentials and browser code cannot select the private endpoint",async()=>{
  assert.equal(new URL(network.origin).origin,network.origin);
  assert.deepEqual(Object.keys(network).sort(),["cluster","fallback","genesisHash","origin","primary","publicSocket"]);
  for(const filename of ["../desktop/preload.cjs","../previews/solana-feed.js","../landing/build.mjs"]) {
    const text=await readFile(new URL(filename,import.meta.url),"utf8");
    assert.doesNotMatch(text,/HELIUS_API_KEY|api-key=/);
  }
});
