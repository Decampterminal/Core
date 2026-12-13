import test from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdtemp,rm,readFile,writeFile,readdir,stat} from "node:fs/promises";
import {randomBytes,createCipheriv,createDecipheriv} from "node:crypto";
import {cleanSettings,createConnections,probe} from "./connection.cjs";
import {connectionStore} from "./connection-store.cjs";
import {checkSocket} from "./market.cjs";
import {providers} from "./rpc.cjs";
import network from "./network.json" with {type:"json"};
import pools from "./pools.json" with {type:"json"};

const key="test_only_70q4QmR";
const helius={mode:"helius",key};
const custom={mode:"custom",http:"https://private.example/v1/{key}",ws:"wss://private.example/live/{key}",key};
const signal=()=>new AbortController().signal;
const green=async()=>({fallback:false});
const sample={slot:42,signature:"A".repeat(86),blockTime:1732111200,confirmationStatus:"confirmed",err:null};
function json({id},result,status=200) {
  return {ok:status===200,status,json:async()=>({jsonrpc:"2.0",id,result})};
}
function networkStub() {
  const sockets=[],calls=[];
  const request=async(url,options)=>{
    const packet=JSON.parse(options.body);
    calls.push({url,packet,options});
    const result={getGenesisHash:network.genesisHash,getSignaturesForAddress:[sample],getBlockTime:sample.blockTime};
    return json(packet,result[packet.method]);
  };
  const open=url=>{
    const socket={url,packets:[],closed:false,close(){this.closed=true;},
      send(row){
        const packet=JSON.parse(row);
        this.packets.push(packet);
        queueMicrotask(()=>this.onmessage({data:JSON.stringify({jsonrpc:"2.0",id:packet.id,result:packet.id+50})}));
      }};
    sockets.push(socket);
    queueMicrotask(()=>socket.onopen());
    return socket;
  };
  return {request,open,calls,sockets};
}
async function profile(t) {
  const dir=await mkdtemp(join(tmpdir(),"afterbell-profile-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return {dir,file:join(dir,"market-connection.json")};
}
// A per-test encrypted fixture implementing Electron's asynchronous API.
// The packaged-app smoke test separately exercises the system key store.
function keyStore(backend="gnome_libsecret") {
  const master=randomBytes(32);
  return {
    isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=>backend,
    async encryptStringAsync(value) {
      const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",master,iv);
      return Buffer.concat([iv,cipher.update(value),cipher.final(),cipher.getAuthTag()]);
    },
    async decryptStringAsync(bytes) {
      const decipher=createDecipheriv("aes-256-gcm",master,bytes.subarray(0,12));
      decipher.setAuthTag(bytes.subarray(-16));
      return {result:Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString()};
    }
  };
}
function memory(initial={mode:"auto"}) {
  return {saved:[],available:async()=>true,load:async()=>initial,
    async save(value) {
      this.saved.push(value);
      return ["helius","custom"].includes(value.mode)?"encrypted":value.mode==="auto"?"default":"device";
    }};
}

test("a connection draft accepts only the typed provider fields",()=>{
  for(const input of [null,[],{},Object.create(helius),{mode:"bad"},{mode:"public",key},
    {mode:"solana",method:"getTransaction"},{mode:"custom",http:1},{mode:"helius",key:"x"},
    {mode:"helius",key:"a".repeat(2049)},{mode:"helius",key:"secret/123"}]) {
    assert.throws(()=>cleanSettings(input));
  }
  assert.deepEqual(cleanSettings({mode:"helius",key:" "+key+" "}),helius);
  assert.deepEqual(cleanSettings({mode:"helius",key:""},helius),helius);
  assert.throws(()=>cleanSettings({mode:"helius",key:""},custom),/^Error: key$/);
});

test("custom RPC accepts secure public DNS names only and confines key substitution",()=>{
  for(const http of ["https://","http://rpc.example/","https://localhost/","https://10.0.0.1",
    "https://[::1]","https://0x7f000001","https://name:pass@rpc.example/","https://private.local",
    "https://example.test/path#key","https://{key}.example.com","https://api.example.com\\@other.com",
    "https://example.test/\nfoo","https://rpc.example:0/"]) {
    assert.throws(()=>cleanSettings({mode:"custom",http}),undefined,http);
  }
  assert.throws(()=>cleanSettings({...custom,ws:"ws://private.example/live"}),/wss/);
  assert.throws(()=>cleanSettings({...custom,ws:"wss://other.example/stream?token={key}"}),/host/);
  assert.throws(()=>cleanSettings({...custom,ws:"wss://private.example:8443/{key}"}),/host/);
  assert.throws(()=>cleanSettings({mode:"custom",http:"https://example.com",key}),/template/);
  assert.throws(()=>cleanSettings({...custom,key:".."}),/template/);
  assert.deepEqual(cleanSettings({...custom,ws:"wss://other.example/stream"}).key,key);
});

test("blank fields preserve a saved credential but never send it to a new address",()=>{
  assert.deepEqual(cleanSettings({mode:"custom"},custom),custom);
  assert.deepEqual(cleanSettings({mode:"custom",key:"new_value"},custom),{...custom,key:"new_value"});
  const next=cleanSettings({mode:"custom",http:"https://new.example/"},custom);
  assert.deepEqual(next,{mode:"custom",http:"https://new.example/",ws:"",key:""});
  assert.throws(()=>cleanSettings({mode:"custom",http:"https://new.example/{key}"},custom),/customKey/);
  assert.throws(()=>cleanSettings({mode:"custom",ws:"wss://new.example/"},custom),/https/);
});

test("private settings round-trip sealed, public choice replaces the envelope and reset removes it",async t=>{
  const {dir,file}=await profile(t);
  const store=connectionStore(dir,keyStore(),"linux");
  assert.deepEqual(await store.load(),{mode:"auto"});
  assert.equal(await store.save(custom,signal()),"encrypted");
  const raw=await readFile(file,"utf8");
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(),["sealed","version"]);
  assert.ok(!raw.includes(key) && !raw.includes("private.example"));
  if(process.platform!=="win32") assert.equal((await stat(file)).mode&0o077,0);
  assert.deepEqual(await store.load(),custom);
  assert.equal(await store.save({mode:"public"},signal()),"device");
  assert.deepEqual(JSON.parse(await readFile(file)),{version:1,mode:"public"});
  assert.equal(await store.save({mode:"auto"},signal()),"default");
  assert.deepEqual(await readdir(dir),[]);
});

test("unavailable or weak key stores never write a plaintext private profile",async t=>{
  const {dir}=await profile(t);
  for(const safe of [null,keyStore("basic_text"),keyStore("unknown"),
      {isAsyncEncryptionAvailable:async()=>false},{isAsyncEncryptionAvailable:()=>{throw Error();}}]) {
    const store=connectionStore(dir,safe,"linux");
    assert.equal(await store.available(),false);
    assert.equal(await store.save(helius,signal()),"session");
    assert.deepEqual(await readdir(dir),[]);
  }
});

test("session-only mode never persists private input even if encryption later becomes available",async()=>{
  const store=memory({mode:"solana"});
  const connection=await createConnections({store,check:green});
  const result=await connection.configure("once",helius);
  assert.equal(result.storage,"session");
  assert.equal(result.provider,network.primary);
  assert.deepEqual(store.saved,[]);
  assert.equal((await connection.configure("once",{mode:"solana"})).error,"invalid");
  assert.equal((await (await createConnections({store})).configure("info")).mode,"solana");
});

test("a broken or locked profile survives failed edits and needs an explicit reset",async t=>{
  const {dir,file}=await profile(t);
  await connectionStore(dir,keyStore()).save(custom,signal());
  const store=connectionStore(dir,keyStore());
  for(const data of [await readFile(file,"utf8"),"{",JSON.stringify({version:2,mode:"public"})]) {
    await writeFile(file,data);
    const c=await createConnections({store,check:green});
    assert.equal((await c.configure("info")).locked,true);
    assert.equal((await c.configure("apply",helius)).error,"locked");
    assert.equal(await readFile(file,"utf8"),data);
    assert.equal((await c.configure("apply",{mode:"auto"})).locked,false);
    assert.deepEqual(await readdir(dir),[]);
  }
});

test("failed or cancelled encryption leaves the previous complete profile and no temporary file",async t=>{
  const {dir,file}=await profile(t);
  const safe=keyStore(),store=connectionStore(dir,safe);
  await store.save(custom,signal());
  const initial=await readFile(file);
  const cancel=new AbortController();
  for(const action of [()=>{throw Error("storage");},()=>{cancel.abort();return Buffer.of(1);}]) {
    safe.encryptStringAsync=action;
    await assert.rejects(()=>store.save(helius,cancel.signal));
    assert.deepEqual(await readFile(file),initial);
    assert.deepEqual(await readdir(dir),["market-connection.json"]);
  }
});

test("Test checks mainnet, reads a pool and waits for three subscription receipts without saving",async()=>{
  const net=networkStub(),store=memory();
  const c=await createConnections({store,...net});
  assert.deepEqual(await c.configure("check",custom),{ok:true,fallback:false});
  assert.deepEqual(net.calls.map(c=>c.packet.method),["getGenesisHash","getSignaturesForAddress"]);
  assert.equal(net.calls[1].packet.params[0],pools[0]);
  for(const {url,options} of net.calls) {
    assert.equal(url,"https://private.example/v1/"+key);
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
  }
  assert.equal(net.sockets.length,1);
  assert.equal(net.sockets[0].url,"wss://private.example/live/"+key);
  assert.equal(net.sockets[0].closed,true);
  assert.deepEqual(net.sockets[0].packets.map(p=>p.params[0].mentions[0]),pools);
  assert.deepEqual(store.saved,[]);
  assert.equal((await c.configure("info")).mode,"auto");
});

test("a different chain, rejected key, throttling, empty results or failed WSS cannot pass via backup",async()=>{
  for(const error of ["chain","http","limited","read","socket"]) {
    const net=networkStub(),store=memory(),hosts=[];
    const c=await createConnections({store,request:async(url,o)=>{
      hosts.push(new URL(url).hostname);
      const packet=JSON.parse(o.body);
      if(error==="chain") return json(packet,"not-mainnet");
      if(error==="http") throw Error(key);
      if(error==="limited") return json(packet,null,429);
      if(error==="read" && packet.method!=="getGenesisHash") return json(packet,[]);
      return net.request(url,o);
    },open:url=>{hosts.push(new URL(url).hostname);throw Error(key);}});
    assert.deepEqual(await c.configure("apply",custom),{ok:false,error});
    assert.ok(hosts.length && hosts.every(host=>host==="private.example"));
    assert.deepEqual(store.saved,[]);
    assert.equal((await c.configure("info")).mode,"auto");
  }
});

test("only the built-in public preset can validate on a backup socket",async()=>{
  const net=networkStub(),urls=[];
  const result=await probe(providers()[0],signal(),{request:net.request,open:url=>{
    urls.push(url);
    if(urls.length===1) throw Error();
    return net.open(url);
  }});
  assert.equal(result.fallback,true);
  assert.deepEqual(urls,["wss://"+network.fallback+"/","wss://"+network.publicSocket+"/"]);
});

test("duplicate, negative or partial subscription receipts and cancellation close the probe socket",async()=>{
  for(const replies of [[[1,9],[1,8]],[[1,9],[2,9],[3,7]],[[1,-2]],[[1,3],[2,6]]]) {
    const abort=new AbortController();
    const socket={send(){},close(){this.closed=true;}};
    const promise=checkSocket("wss://private.example",()=>socket,abort.signal);
    socket.onopen();
    for(const [id,result] of replies) socket.onmessage({data:JSON.stringify({jsonrpc:"2.0",id,result})});
    if(replies.at(-1)[1]===6) abort.abort();
    await assert.rejects(promise,/subscriptions failed/);
    assert.ok(socket.closed);
  }
});

test("a cancelled check suppresses a concurrent apply and cannot commit a late result",async()=>{
  const store=memory();
  const pending=Promise.withResolvers();
  const c=await createConnections({store,check:()=>pending.promise});
  const attempt=c.configure("apply",helius);
  assert.equal((await c.configure("apply",custom)).error,"busy");
  await c.configure("cancel");
  pending.resolve({});
  assert.deepEqual(await attempt,{ok:false,error:"cancelled"});
  assert.deepEqual(store.saved,[]);
  assert.equal((await c.configure("apply",{mode:"public"})).ok,true);
});

test("storage failure leaves the previous stream and provider active",async()=>{
  const net=networkStub(),store=memory(helius);
  store.save=()=>{throw Error(key);};
  const c=await createConnections({store,check:green,...net});
  try {
    c.watch(()=>{});
    assert.deepEqual(await c.configure("apply",custom),{ok:false,error:"storage"});
    assert.equal((await c.configure("info")).provider,network.primary);
    assert.equal(net.sockets[0].closed,false);
    store.available=async()=>false;
    assert.equal((await c.configure("apply",custom)).error,"locked");
    assert.equal((await c.configure("once",custom)).error,"locked");
  } finally {c.stop();}
});

test("switching providers aborts stale reads and streams and redacts authenticated custom hosts",async()=>{
  const net=networkStub(),events=[],store=memory();
  let old;
  const c=await createConnections({store,environmentKey:key,check:green,open:net.open,request:(url,options)=>{
    if(!old) {
      old=options.signal;
      return new Promise((_,reject)=>old.addEventListener("abort",()=>reject(Error("closed"))));
    }
    return net.request(url,options);
  }});
  try {
    c.watch(value=>events.push(value));
    c.watch(()=>assert.fail("unexpected second watch"));
    const pending=c.read("getBlockTime",12);
    const result=await c.configure("apply",{...custom,http:"https://hidden-id.example/path/{key}",ws:"",key:"a+/?&%#b"});
    assert.equal(old.aborted,true);
    assert.deepEqual(await pending,{status:503});
    assert.equal(net.sockets[0].closed,true);
    assert.equal(result.provider,"Custom RPC");
    c.watch(value=>events.push(value));
    const read=await c.read("getBlockTime",12);
    assert.equal(read.host,"Custom RPC");
    assert.equal(net.calls.length,1);
    assert.equal(net.calls[0].url,"https://hidden-id.example/path/a%2B%2F%3F%26%25%23b");
    assert.equal(net.sockets[1].url,"wss://hidden-id.example/path/a%2B%2F%3F%26%25%23b");
    assert.equal(events.at(-1).host,"Custom RPC");
    const visible=JSON.stringify([result,read,events,await c.configure("info")]);
    assert.ok(!visible.includes(key) && !visible.includes("hidden-id") && !visible.includes("a%2B"));
    const reset=await c.configure("apply",{mode:"auto"});
    assert.equal(reset.provider,network.primary);
    assert.equal(reset.envKey,true);
  } finally {c.stop();}
});

test("private HTTP failover uses a credential-free public address",async()=>{
  const net=networkStub(),urls=[];
  const c=await createConnections({store:memory(custom),request:(url,options)=>{
    urls.push(url);
    if(urls.length===1) throw Error(key);
    return net.request(url,options);
  }});
  assert.equal((await c.read("getBlockTime",4)).host,network.fallback);
  assert.deepEqual(urls,["https://private.example/v1/"+key,"https://"+network.fallback+"/"]);
  assert.deepEqual(await c.read("getBalance",4),{status:400});
  assert.deepEqual(await c.configure("read",custom),{ok:false,error:"invalid"});
});
