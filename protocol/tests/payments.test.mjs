import test from "node:test";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {createRoom,hash} from "../room.mjs";
import {depositKeys} from "../deposits.mjs";
import {fixture} from "./fixture.mjs";
import {disk} from "./disk.mjs";

const unexpected=()=>assert.fail("payment must not be dispatched");
const intent=({payer,requestId,wallet,netTokens})=>({payer,requestId,wallet,netTokens});
function batch(model,count=1) {
  model.pay("a",500n*BigInt(count));
  model.pay("b",500n*BigInt(count));
  model.fill(1000*count);
  return model.vault.register(1);
}

test("concurrent clicks and nested retries dispatch a wallet payment once and never create credit",async()=>{
  const {ledger,payment,policy}=fixture();
  const [r,f]=payment("a",2n);
  const input=intent(r);
  assert.equal(ledger.paymentStatus(input),null);
  const gate=Promise.withResolvers();
  let sends=0;
  const submit=async request=>{
    sends++;
    assert.ok(Object.isFrozen(request));
    assert.equal(request.requestKey,depositKeys(r,policy).requestKey);
    assert.equal(request.state,"pending");
    assert.equal(request.quantity,2n);
    assert.equal(request.requiredWal,20n);
    assert.equal(ledger.paymentStatus(input),request);
    assert.equal(await ledger.payOnce(input,unexpected),request);
    await gate.promise;
  };
  const first=ledger.payOnce(input,submit);
  const retries=await Promise.all(Array.from({length:20},()=>ledger.payOnce(input,submit)));
  assert.equal(sends,1);
  assert.ok(retries.every(r=>r.state==="pending"));
  assert.equal(ledger.balance("a"),0n);
  for (const change of [{wallet:"b"},{netTokens:5n}]) {
    await assert.rejects(ledger.payOnce({...input,...change},unexpected),/conflict/);
    assert.throws(()=>ledger.activate({...r,...change},f),/payment request conflict/);
  }
  gate.resolve();
  assert.equal((await first).state,"pending");
  const grant=ledger.activate(r,f);
  assert.equal(ledger.activate(r,f),grant);
  const after=await ledger.payOnce(input,unexpected);
  assert.equal(after.state,"credited");
  assert.equal(after.depositId,grant.depositId);
  assert.equal(ledger.balance("a"),2n);
  await assert.rejects(ledger.payOnce({...input,wallet:"b"},unexpected),/conflict/);
  ledger.close();
});

test("a lost response, WAL shortfall and restart keep a single transfer pending until verified funding",async t=>{
  const {open,sql}=disk(t);
  const a=open(),[r,f]=a.payment("a",2n);
  const input=intent(r);
  let sends=0;
  await assert.rejects(a.ledger.payOnce({...input,secretKey:"not persisted"},()=>{
    sends++;
    throw Error("response lost");
  }),/response lost/);
  const head=a.ledger.journalHead;
  assert.ok(!sql(db=>db.prepare("SELECT command FROM room_log").get().command).includes("not persisted"));
  a.ledger.close();
  const b=open(head);
  assert.throws(()=>b.ledger.activate(r,{...f,amount:19n}),/unfunded/);
  assert.equal((await b.ledger.payOnce(input,unexpected)).state,"pending");
  assert.equal(b.ledger.journalHead,head);
  assert.equal(b.ledger.balance("a"),0n);
  const receipt=b.ledger.activate(r,f);
  const c=open(b.ledger.journalHead);
  assert.equal((await c.ledger.payOnce(input,unexpected)).depositId,receipt.depositId);
  assert.equal(c.ledger.walletStats("a").topUps,1n);
  assert.equal(sends,1);
});

test("identical request IDs on distinct payers stay independent and legacy deposits suppress new dispatch",async t=>{
  const {open}=disk(t);
  const a=open();
  const [r,f]=a.payment("a",1n),[s,g]=a.payment("b",2n);
  assert.equal(r.requestId,s.requestId);
  a.ledger.activate(r,f);
  const b=open(a.ledger.journalHead);
  const paid=await b.ledger.payOnce(intent(r),unexpected);
  assert.equal(paid.state,"credited");
  assert.equal(b.ledger.paymentStatus(s),null);
  const other=await b.ledger.payOnce(intent(s),()=>b.ledger.activate(s,g));
  assert.notEqual(paid.requestKey,other.requestKey);
  assert.equal(other.state,"credited");
  const changed=b.payment("a",1n,{grant:"alias",txSignature:s.txSignature,instructionIndex:1},{id:"other-fund"});
  assert.throws(()=>b.ledger.activate(...changed),/charge request already used/);
  assert.equal(b.ledger.balance("a"),1n);
  assert.equal(b.ledger.balance("b"),2n);
});

test("invalid or unrecordable wallet payments never reach the sender and stale writers cannot pay",async t=>{
  const {open,sql}=disk(t);
  const a=open(),head=a.ledger.journalHead,b=open(head);
  const [r]=a.payment("a",1n),input=intent(r);
  for (const change of [{payer:"bad"},{requestId:""},{wallet:" "},{netTokens:0n},{netTokens:1n},{netTokens:5},
    {chainId:"other"},{programId:"other"},{mint:"different"},{version:"old"},{room:"other"}])
    await assert.rejects(a.ledger.payOnce({...input,...change},unexpected),/invalid/);
  await assert.rejects(a.ledger.payOnce(input),/invalid/);
  sql(db=>db.exec("CREATE TRIGGER stop_request AFTER INSERT ON room_log BEGIN SELECT RAISE(ABORT,'disk error'); END;"));
  await assert.rejects(a.ledger.payOnce(input,unexpected),/disk error/);
  assert.equal(a.ledger.journalHead,head);
  assert.equal(a.ledger.paymentStatus(input),null);
  sql(db=>db.exec("DROP TRIGGER stop_request"));
  let sends=0;
  await Promise.all([a.ledger.payOnce(input,()=>sends++),assert.rejects(b.ledger.payOnce(input,()=>sends++),/stale journal/)]);
  assert.throws(()=>b.ledger.paymentStatus(input),/stale journal/);
  assert.equal(sends,1);
  const reopened=open(a.ledger.journalHead);
  assert.equal((await reopened.ledger.payOnce(input,unexpected)).state,"pending");
  a.ledger.close();
  await assert.rejects(a.ledger.payOnce(input,unexpected),/closed/);
});

test("confirmed WAL costs, keeper and manifest recover without sending or rewarding a second time",t=>{
  const {open}=disk(t);
  const a=open();
  const job=batch(a);
  const head=a.ledger.journalHead;
  const b=open(head);
  assert.deepEqual(b.vault.current,job);
  assert.equal(b.vault.paidWal,4000n);
  assert.equal(b.vault.payment(1).state,"registered");
  assert.equal(b.vault.register(1),b.vault.current);
  const manifest=b.certify(1);
  assert.equal(b.vault.current,null);
  assert.throws(()=>a.certify(1),/stale journal/);
  const receipt=b.vault.payment(1);
  assert.ok(Object.isFrozen(receipt));
  assert.deepEqual(receipt,{number:1,objectId:job.objectId,digest:job.header.digest,keeper:"public-keeper",
    state:"settled",fee:4000n,reward:1000n,paidWal:5000n,paymentId:"reward-"+job.header.digest});
  const finalHead=b.ledger.journalHead;
  const c=open(finalHead);
  c.ports.rewardOnce=c.ports.reserveAndRegister=c.ports.epoch=unexpected;
  assert.equal(c.vault.latest,1);
  assert.equal(c.vault.current,null);
  assert.equal(c.vault.paidWal,5000n);
  assert.deepEqual(c.vault.payment(1),receipt);
  assert.deepEqual(c.vault.manifest(1),manifest);
  assert.equal(c.vault.certify(1,{keeper:"someone-else"}),c.vault.manifest(1));
  assert.equal(c.vault.confirmReward(1,null),c.vault.manifest(1));
  assert.throws(()=>c.vault.register(1),/seal/);
  assert.equal(c.ledger.journalHead,finalHead);
  assert.deepEqual([a,b,c].map(m=>[m.calls.writes,m.calls.payments]),[[1,0],[0,1],[0,0]]);
  c.ledger.close();
  assert.throws(()=>c.certify(1),/closed/);
});

test("reentrant calls and a lost reward acknowledgment can only read back the original payout",()=>{
  const c=fixture(),{ports,vault,calls}=c;
  const register=ports.reserveAndRegister;
  ports.reserveAndRegister=(...args)=>{
    assert.throws(()=>vault.register(1),/busy/);
    return register(...args);
  };
  batch(c);
  const send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>{
    assert.throws(()=>c.certify(1),/busy/);
    send(...args);
    throw Error("ack lost");
  };
  assert.throws(()=>c.certify(1),/ack lost/);
  assert.equal(vault.payment(1).state,"pending");
  assert.equal(vault.paidWal,4000n);
  assert.equal(vault.latest,0);
  assert.equal(vault.register(1),vault.current);
  const manifest=vault.certify(1,{keeper:"second caller"});
  assert.equal(manifest.keeper,"public-keeper");
  assert.equal(vault.paidWal,5000n);
  assert.equal(vault.payment(1).state,"settled");
  assert.deepEqual(calls,{writes:1,payments:1});
  c.ledger.close();
});

test("SQLite rejects dispatch before claim commit and retains a pending payout after receipt commit failure",t=>{
  const {open,sql}=disk(t);
  const a=open(),job=batch(a),head=a.ledger.journalHead;
  const fail=type=>sql(db=>db.exec(`CREATE TRIGGER stop_reward AFTER INSERT ON room_log
    WHEN json_extract(NEW.command,'$[0]')='${type}' BEGIN SELECT RAISE(ABORT,'disk error'); END;`));
  const clear=()=>sql(db=>db.exec("DROP TRIGGER stop_reward"));
  fail("reward-request");
  assert.throws(()=>a.certify(1),/disk error/);
  assert.equal(a.ledger.journalHead,head);
  assert.equal(a.vault.payment(1).state,"registered");
  assert.equal(a.calls.payments,0);
  clear();
  fail("reward");
  assert.throws(()=>a.certify(1),/disk error/);
  assert.notEqual(a.ledger.journalHead,head);
  assert.equal(a.vault.payment(1).state,"pending");
  assert.equal(a.calls.payments,1);
  assert.equal(a.vault.latest,0);
  const receipt=a.ports.rewardReceipt(job.header.digest);
  clear();
  a.ledger.close();
  const b=open(a.ledger.journalHead);
  assert.throws(()=>b.certify(1),/reward pending/);
  assert.equal(b.vault.payment(1).state,"pending");
  assert.equal(b.vault.paidWal,4000n);
  assert.equal(b.calls.payments,0);
  const saved=b.vault.confirmReward(1,receipt);
  assert.equal(saved.keeper,receipt.keeper);
  assert.equal(b.vault.payment(1).paymentId,receipt.paymentId);
  assert.equal(b.vault.paidWal,5000n);
  assert.equal(b.calls.payments,0);
  const c=open(b.ledger.journalHead);
  assert.deepEqual(c.certify(1),saved);
  assert.equal(c.calls.payments,0);
});

test("a pending reward rejects unverified, redirected, malformed or repriced receipts",()=>{
  const c=fixture(),{ports,vault,calls}=c;
  const job=batch(c);
  const send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>{send(...args);return null;};
  assert.throws(()=>c.certify(1),/reward pending/);
  const receipt=ports.rewardReceipt(job.header.digest);
  ports.verifiedReward=proof=>proof;
  for (const change of [{finalized:false},{finalized:1},{paymentId:" "},{chainId:"other"},{vaultId:"other"},
    {coinType:"other"},{digest:"wrong"},{objectId:"other"},{keeper:"other"},{amount:1001n},{amount:1000}]) {
    assert.throws(()=>vault.confirmReward(1,{...receipt,...change}),/invalid reward receipt/);
    assert.equal(vault.payment(1).state,"pending");
    assert.equal(vault.manifest(1),undefined);
  }
  assert.throws(()=>vault.confirmReward(2,receipt),/no pending/);
  assert.equal(vault.confirmReward(1,receipt).keeper,receipt.keeper);
  assert.equal(vault.paidWal,5000n);
  assert.deepEqual(calls,{writes:1,payments:1});
  c.ledger.close();
});

test("one storage object and one reward payment ID cannot settle two different batches",()=>{
  const c=fixture(),{ports,vault,calls}=c;
  const first=batch(c,2);
  c.certify(1);
  const prior=vault.payment(1);
  const register=ports.reserveAndRegister;
  ports.reserveAndRegister=(header,fee,epochs,record)=>
    register(header,fee,epochs,proof=>record({...proof,objectId:first.objectId}));
  assert.throws(()=>vault.register(2),/registration failed/);
  assert.equal(calls.writes,1);
  assert.equal(vault.payment(2),null);
  assert.equal(vault.paidWal,5000n);
  ports.reserveAndRegister=register;
  vault.register(2);
  const send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>({...send(...args),paymentId:prior.paymentId});
  assert.throws(()=>c.certify(2),/invalid reward receipt/);
  assert.equal(vault.paidWal,9000n);
  assert.equal(vault.latest,1);
  assert.equal(vault.payment(2).state,"pending");
  c.certify(2);
  assert.equal(vault.latest,2);
  assert.equal(vault.paidWal,10000n);
  assert.deepEqual(vault.payment(1),prior);
  assert.notEqual(vault.payment(2).paymentId,prior.paymentId);
  assert.deepEqual(calls,{writes:2,payments:2});
  c.ledger.close();
});

test("a zero-reward policy never calls a payment port and still publishes the certified page",()=>{
  const c=fixture(undefined,undefined,{reward:0n});
  c.ports.rewardOnce=c.ports.rewardReceipt=unexpected;
  batch(c);
  assert.equal(c.certify(1),c.certify(1));
  assert.equal(c.vault.latest,1);
  assert.equal(c.vault.paidWal,4000n);
  assert.equal(c.vault.payment(1).paymentId,null);
  assert.equal(c.vault.payment(1).state,"settled");
  assert.deepEqual(c.calls,{writes:1,payments:0});
  c.ledger.close();
});

test("recovery re-verifies opaque payment IDs and original terms without querying a new price or time",t=>{
  const {database,open}=disk(t);
  const a=open(),{ledger,policy,ports}=a;
  const job=batch(a),send=ports.rewardOnce;
  ports.rewardOnce=(...args)=>{send(...args);return "proof-handle";};
  const verify=proof=>proof==="proof-handle"?ports.rewardReceipt(job.header.digest):null;
  ports.verifiedReward=verify;
  const saved=a.certify(1);
  const expectedHead=ledger.journalHead;
  ledger.close();
  const restore=(changes={},pricing=policy)=>createRoom(pricing,{...ports,rewardOnce:unexpected,
    reserveAndRegister:unexpected,epoch:unexpected,quoteWal:unexpected,...changes},{database,expectedHead});
  assert.throws(()=>restore({verifiedReward:()=>null}),/invalid reward receipt/);
  assert.throws(()=>restore({verifiedReward:p=>({...verify(p),paymentId:"changed"})}),/journal integrity/);
  assert.throws(()=>restore({certifier:()=>"changed"}),/journal integrity/);
  assert.throws(()=>restore({},{...policy,reward:999n}),/journal integrity/);
  const recovered=restore();
  assert.deepEqual(recovered.vault.manifest(1),saved);
  assert.equal(recovered.vault.paidWal,5000n);
  recovered.close();
});

test("an old journal with no reward history requires an existing receipt, never another payment",t=>{
  const {open,sql}=disk(t);
  const a=open();
  const {header,objectId,fee}=batch(a);
  const registration=a.ledger.journalHead;
  a.ledger.close();
  // Reproduce the old upload command and hash. A pre-upgrade caller may
  // already have paid the keeper without persisting the result.
  const legacyHead=sql(db=>{
    const [last,prev]=db.prepare("SELECT * FROM room_log ORDER BY seq DESC LIMIT 2").all();
    assert.equal(last.digest,registration);
    const [op,subject,proof]=JSON.parse(last.command);
    assert.equal(op,"upload");
    delete subject.reward;
    delete subject.storagePaymentId;
    for (const field of ["paymentId","chainId","vaultId","coinType"]) delete proof[field];
    const command=JSON.stringify([op,subject,proof]);
    const digest=hash(JSON.stringify([prev.digest,last.seq,command,[1,header.digest,objectId,String(fee),a.policy.minEpochs]]));
    db.prepare("UPDATE room_log SET command=?,digest=? WHERE seq=?").run(command,digest,last.seq);
    db.prepare("UPDATE room_metadata SET head=? WHERE id=1").run(digest);
    return digest;
  });
  const b=open(legacyHead);
  assert.equal(b.vault.payment(1).state,"unverified");
  b.ports.rewardOnce=unexpected;
  assert.throws(()=>b.certify(1),/reward pending/);
  assert.equal(b.vault.paidWal,fee);
  const {walChainId:chainId,walVaultId:vaultId,walCoinType:coinType,reward:amount}=b.policy;
  const receipt={finalized:true,paymentId:"prior-reward",digest:header.digest,objectId,keeper:"public-keeper",
    chainId,vaultId,coinType,amount};
  b.vault.confirmReward(1,receipt);
  const c=open(b.ledger.journalHead);
  assert.equal(c.vault.payment(1).paymentId,"prior-reward");
  assert.equal(c.vault.paidWal,fee+amount);
  assert.deepEqual(c.calls,{writes:0,payments:0});
});

test("a registration callback is single-use even during proof verification",()=>{
  const c=fixture(),{ports,vault}=c;
  const register=ports.reserveAndRegister,verify=ports.verifiedRegistration;
  let again;
  ports.reserveAndRegister=(header,fee,minEpochs,record)=>{
    again=record;
    register(header,fee,minEpochs,record);
  };
  ports.verifiedRegistration=proof=>{
    assert.throws(()=>again(proof),/invalid registration callback/);
    return verify(proof);
  };
  const job=batch(c);
  assert.equal(vault.current,job);
  assert.equal(vault.paidWal,4000n);
  assert.equal(vault.register(1),job);
  assert.equal(c.calls.writes,1);
  c.ledger.close();
});

test("process exit inside wallet and keeper adapters cannot authorize another dispatch",async t=>{
  const {database,open}=disk(t);
  // Exit inside the effect, without a returned receipt, a finally block or
  // a clean close. Only public test keys and a synthetic receipt leave the child.
  function crash(script) {
    const child=spawnSync(process.execPath,["--input-type=module","-e",`
      import {fixture} from "${new URL("./fixture.mjs",import.meta.url).href}";
      import {writeFileSync} from "node:fs";
      const database=process.argv[1],c=fixture({database});
      const [r,f]=c.payment("a",1000n);
      ${script}
    `,database],{encoding:"utf8",timeout:30000});
    assert.equal(child.status,87,child.stderr);
  }
  crash(`await c.ledger.payOnce(r,()=>process.exit(87));`);
  const reopened=open(),[r]=reopened.payment("a",1000n);
  assert.equal((await reopened.ledger.payOnce(r,unexpected)).state,"pending");
  reopened.ledger.close();
  crash(`
    c.ledger.activate(r,f);
    for (let i=0;i<1000;i++) c.submit(c.make("a",i));
    c.vault.register(1);
    const pay=c.ports.rewardOnce;
    c.ports.rewardOnce=(...args)=>{
      const receipt=pay(...args),head=c.ledger.journalHead;
      const key=c.keys.a.publicKey.export({format:"pem",type:"spki"});
      writeFileSync(database+".proof",JSON.stringify({key,head,receipt:{...receipt,amount:String(receipt.amount)}}));
      process.exit(87);
    };
    c.certify(1);
  `);
  const {key,head,receipt}=JSON.parse(readFileSync(database+".proof","utf8"));
  const c=fixture({database,expectedHead:head},{a:{publicKey:key}});
  try {
    assert.equal((await c.ledger.payOnce(r,unexpected)).state,"credited");
    assert.equal(c.vault.payment(1).state,"pending");
    assert.throws(()=>c.certify(1),/reward pending/);
    c.vault.confirmReward(1,{...receipt,amount:BigInt(receipt.amount)});
    assert.equal(c.vault.paidWal,5000n);
    assert.deepEqual(c.calls,{payments:0,writes:0});
  } finally {c.ledger.close();}
});
