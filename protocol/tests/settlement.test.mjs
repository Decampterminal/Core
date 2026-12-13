import test from "node:test";
import assert from "node:assert/strict";
import {archivedHistory,history,messageId,readPage} from "../room.mjs";
import {fixture} from "./fixture.mjs";

test("confirmed mint, exact payment, sufficient destination WAL and unique grant and funding IDs",()=>{
  const {pay,ledger}=fixture();
  for(const source of [{finalized:false},{mint:"wrong"},{netTokens:7n},{version:"old"},{room:"wrong"}])
    assert.throws(()=>pay("a",2n,source),/invalid deposit/);
  for(const funding of [{final:false},{amount:19n},{grant:"other"},{wallet:"b"}])
    assert.throws(()=>pay("a",2n,{},funding),/unfunded/);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(pay("a",2n),pay("a",2n));
  assert.throws(()=>pay("b",1n,{},{id:"fund-a"}),/already used/);
  assert.throws(()=>pay("a",3n),/conflict/);
  assert.throws(()=>pay("a",2n,{},{amount:21n}),/conflict/);
  assert.equal(ledger.balance("a"),2n);
  assert.equal(ledger.pledgedWal,20n);
  assert.equal(ledger.walletStats("a").topUps,1n);
  assert.equal(ledger.walletHistory("a").entries.length,1);
  assert.equal(ledger.walletStats("b").charged,0n);
});

test("wallet totals isolate each grant and preserve integer precision beyond the safe number range",()=>{
  const {pay,ledger,make,submit}=fixture();
  const large=BigInt(Number.MAX_SAFE_INTEGER),total=large+4n;
  pay("a",large);pay("b",2n);
  const second=pay("a",4n,{grant:"second",instructionIndex:1,requestId:"request-2"},{id:"fund-2",amount:45n});
  assert.throws(()=>submit(make("b",0,"foreign","post","second")),/ticket/);
  submit(make("a",0));
  const id=submit(make("a",0,"another","post","second"));
  submit(make("a",0,id,"delete","second"));
  const stats=ledger.walletStats("a"),grant=ledger.grantStats("a","second");
  assert.ok(Object.isFrozen(stats) && Object.isFrozen(grant));
  assert.deepEqual(stats,{wallet:"a",topUps:2n,netTokens:total*5n,pledgedWal:total*10n,
    charged:total,used:2n,deleted:1n,balance:total-2n});
  assert.deepEqual(grant,{wallet:"a",grant:"second",funding:"fund-2",depositId:second.depositId,quantity:4n,used:1n,deleted:1n,balance:3n});
  assert.equal(ledger.grantStats("a","tx-ix-a").balance,large-1n);
  assert.equal(ledger.grantStats("b","second"),null);
  assert.equal(ledger.grantStats("a","missing"),null);
  assert.equal(ledger.balance("a"),stats.balance);
  assert.equal(ledger.balance("b"),2n);
  assert.equal(ledger.pledgedWal,stats.pledgedWal+ledger.walletStats("b").pledgedWal);
  assert.deepEqual(ledger.walletStats("A"),{wallet:"A",topUps:0n,netTokens:0n,pledgedWal:0n,
    charged:0n,used:0n,deleted:0n,balance:0n});
});

test("next ticket skips out-of-order spends and moves to the next grant without recycling deletes",()=>{
  const {pay,ledger,make,submit}=fixture();
  assert.equal(ledger.nextTicket("a"),null);
  pay("a",2n);pay("a",1n,{grant:"next",instructionIndex:1,requestId:"request-2"},{id:"fund-next"});pay("b",1n);
  const id=submit(make("a",1));
  const first=ledger.nextTicket("a");
  assert.ok(Object.isFrozen(first));
  assert.deepEqual(first,{wallet:"a",grant:"tx-ix-a",slot:0});
  submit(make("a",0));
  submit(make("a",1,id,"delete"));
  pay("a",2n);
  assert.deepEqual(ledger.nextTicket("a"),{wallet:"a",grant:"next",slot:0});
  submit(make("a",0,"last","post","next"));
  assert.equal(ledger.nextTicket("a"),null);
  assert.equal(ledger.balance("a"),0n);
  assert.deepEqual(ledger.nextTicket("b"),{wallet:"b",grant:"tx-ix-b",slot:0});
});

test("wallet history keeps a stable exclusive cursor and exposes only frozen accounting metadata",()=>{
  const {pay,ledger,make,submit}=fixture();
  const receipt=pay("a",2n);pay("b",1n);
  submit(make("b",0));
  const id=submit(make("a",0,"deleted text"));
  submit(make("a",0,id,"delete"));
  const page=ledger.walletHistory("a",{limit:2});
  assert.ok(Object.isFrozen(page) && Object.isFrozen(page.entries) && page.entries.every(Object.isFrozen));
  submit(make("a",1));
  const common={wallet:"a",grant:"tx-ix-a"};
  assert.deepEqual(page,{entries:[
    {...common,sequence:3,kind:"delete",messageId:id,slot:0,position:3,delta:0n,balanceAfter:1n},
    {...common,sequence:2,kind:"post",messageId:id,slot:0,position:2,delta:-1n,balanceAfter:1n}
  ],nextBefore:2});
  assert.deepEqual(ledger.walletHistory("a",{before:page.nextBefore}),{entries:[
    {...common,sequence:1,kind:"charge",funding:"fund-a",depositId:receipt.depositId,netTokens:10n,pledgedWal:20n,delta:2n,balanceAfter:2n}
  ],nextBefore:null});
  assert.deepEqual(ledger.walletHistory("a",{before:1}),{entries:[],nextBefore:null});
  assert.deepEqual(ledger.walletHistory("A"),{entries:[],nextBefore:null});
});

test("wallet queries reject invalid identifiers and page bounds",()=>{
  const {ledger}=fixture();
  assert.deepEqual(ledger.walletHistory("a",{limit:100}),{entries:[],nextBefore:null});
  for(const wallet of [""," \t"," a","a\0b",null,undefined,3,{}]) {
    assert.throws(()=>ledger.walletStats(wallet));
    assert.throws(()=>ledger.walletHistory(wallet));
    assert.throws(()=>ledger.grantStats(wallet,"grant"));
    assert.throws(()=>ledger.grantStats("a",wallet));
  }
  for(const limit of [0,-1,1.5,101,"1"]) assert.throws(()=>ledger.walletHistory("a",{limit}));
  for(const before of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1,"1"]) assert.throws(()=>ledger.walletHistory("a",{before}));
});

test("async proof results never authorize a charge or a spend in the synchronous reducer",()=>{
  for(const name of ["finalizedDeposit","settledWal","verifySignature","verifyOrder"]) {
    const {ledger,pay,make,submit,ports}=fixture();
    const charge=name==="finalizedDeposit" || name==="settledWal";
    if(!charge) pay("a",1n);
    const before=ledger.walletHistory("a");
    ports[name]=async()=>false;
    assert.throws(()=>charge?pay("a",1n):submit(make("a",0)));
    assert.deepEqual(ledger.walletHistory("a"),before);
    assert.equal(ledger.balance("a"),charge?0n:1n);
    assert.equal(ledger.position,0);
  }
});

test("only ordered, stored and signed posts spend a ticket. Retries and deletes do not spend twice",()=>{
  const {pay,ledger,make,submit}=fixture();
  pay("a",2n);pay("b",1n);
  const e=make("a",0);
  for (const proof of [{index:2},{stored:false},{quorum:false}]) assert.throws(()=>submit(e,proof),/order/);
  assert.throws(()=>submit({...e,signature:make("b",0).signature}),/signature/);
  assert.throws(()=>submit({...e,body:"fake"}),/body/);
  assert.throws(()=>submit(make("a",2)),/ticket/);
  assert.throws(()=>submit({...e,kind:"demo-top-up"}),/event/);
  assert.equal(ledger.balance("a"),2n);
  const id=submit(e);
  assert.equal(submit(e),id);
  assert.throws(()=>submit(make("a",0,"fork")),/spent/);
  assert.throws(()=>submit(make("b",0,id,"delete")),/target/);
  const del=make("a",0,id,"delete");
  assert.equal(submit(del),submit(del));
  submit(e);
  assert.equal(ledger.position,2);
  assert.equal(ledger.waiting,0);
  assert.equal(ledger.balance("a"),1n);
  assert.equal(ledger.balance("b"),1n);
  assert.deepEqual(ledger.walletHistory("a").entries.map(e=>e.kind),["delete","post","charge"]);
  assert.equal(ledger.walletStats("a").deleted,1n);
  assert.equal(ledger.walletStats("b").used,0n);
});

test("one global cut at 1000 live posts excludes deleted text and resumes a failed seal",()=>{
  const {pay,ledger,make,submit,fill,ports}=fixture();
  pay("a",505n); pay("b",505n);
  fill(999);
  assert.equal(ledger.latest,0);
  const id=submit(make("a",0,"global 0"));
  submit(make("a",0,id,"delete"));
  fill(1,999);
  assert.equal(ledger.waiting,999);
  const encode=ports.encodeBlobId;
  const before=ledger.walletHistory("a");
  ports.encodeBlobId=()=>{throw Error("offline");};
  assert.throws(()=>fill(1,1000),/offline/);
  assert.equal(ledger.waiting,999);
  assert.equal(ledger.balance("a"),5n);
  assert.deepEqual(ledger.walletHistory("a"),before);
  ports.encodeBlobId=encode;
  fill(2,1000);
  assert.equal(ledger.latest,1);
  assert.equal(ledger.waiting,1);
  assert.equal(ledger.batch(1).bytes.includes('"global 0"'),false);
  ledger.vault.register(1);
  assert.throws(()=>submit(make("a",1,messageId(make("a",1,"global 2")),"delete")),/sealed/);
  assert.equal(ledger.walletStats("a").used,501n);
  assert.equal(ledger.grantStats("a","tx-ix-a").balance,4n);
  const {entries,nextBefore}=ledger.walletHistory("a");
  assert.equal(entries.length,50);
  assert.equal(entries[0].sequence,503);
  assert.equal(nextBefore,454);
});

test("Walrus registration is capped and resumable. Only the certified object can settle once",()=>{
  const {pay,vault,ports,calls,fill,certify}=fixture();
  pay("a",500n);pay("b",500n);
  assert.throws(()=>vault.register(1),/seal/);
  fill(1000);
  ports.quoteWal=()=>9001n;
  assert.throws(()=>vault.register(1),/price/);
  assert.equal(calls.writes,0);
  ports.quoteWal=()=>4100n;
  assert.equal(vault.register(1),vault.register(1));
  assert.equal(vault.paidWal,4100n);
  for(const field of [{deletable:true},{size:1},{certifiedEpoch:null},{endEpoch:14},
      {objectId:"other"},{blobId:"other"},{certifiedEpoch:13}])
    assert.throws(()=>certify(1,field),/not certified/);
  assert.equal(vault.latest,0);
  assert.equal(calls.payments,0);
  assert.equal(certify(1),certify(1));
  assert.deepEqual(calls,{payments:1,writes:1});
  assert.equal(vault.paidWal,5100n);
  assert.throws(()=>vault.register(1),/seal/);
});

test("newest 1000 across a local tail and two certified pages, with atomic retry after corrupt bytes",async()=>{
  const {pay,ledger,vault,ports,fill,certify}=fixture();
  pay("a",1100n);pay("b",1100n);
  fill(2003);
  assert.throws(()=>vault.register(2),/seal/);
  for(const n of [1,2]) {vault.register(n);certify(n);}
  assert.throws(()=>history({head:vault.manifest(2),tail:[]},ports),/unverified tail/);
  const next=history(ledger.snapshot(vault.latest),ports);
  const read=ports.readObject;
  ports.readObject=id=>read(id).replace("global 1999","global 1989");
  await assert.rejects(next(),/blob mismatch/);
  ports.readObject=read;
  const recent=await next(),older=await next(),first=await next();
  assert.deepEqual([recent.length,older.length,first.length,(await next()).length],[1000,1000,3,0]);
  const all=[...recent,...older,...first];
  assert.ok(all.every((row,i)=>row[3]==="global "+(2002-i)));
  const {bytes,header}=ledger.batch(1);
  const fresh=await archivedHistory({...ports,finalizedHead:()=>vault.manifest(vault.latest)});
  assert.equal((await fresh())[0][3],"global 1999");
  assert.equal((await fresh())[0][3],"global 999");
  assert.deepEqual(await fresh(),[]);
  assert.throws(()=>readPage(header,bytes,vault.manifest(2).digest,ports),/untrusted/);
  assert.throws(()=>readPage(header,bytes,header.digest,{...ports,verifySignature:()=>false}),/author/);
});

test("unpublished batches remain readable without Walrus and live arrivals never move an open cursor",async()=>{
  const {pay,ledger,ports,fill}=fixture();
  pay("a",510n);pay("b",510n);
  fill(1001);
  const next=history(ledger.snapshot(),{...ports,readObject:()=>{throw Error("offline");}});
  fill(1,1001);
  assert.equal((await next())[0][3],"global 1000");
  assert.deepEqual((await next()).map(row=>row[3]),["global 0"]);
  assert.equal((await history(ledger.snapshot(),ports)())[0][3],"global 1001");
});
