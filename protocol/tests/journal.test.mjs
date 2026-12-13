import test from "node:test";
import assert from "node:assert/strict";
import {createRoom,hash} from "../room.mjs";
import {disk} from "./disk.mjs";

test("reopen reconstructs credits, original slots, deletes and pending posts without restoring deleted text",t=>{
  const {open,sql}=disk(t);
  const {pay,make,submit,ledger}=open();
  const large=BigInt(Number.MAX_SAFE_INTEGER);
  pay("a",large);pay("a",3n,{grant:"t2",instructionIndex:1,requestId:"request-2"},{id:"f2"});pay("b",1n);
  const post=make("a",0,"removed text"),id=submit(post);
  const del=make("a",0,id,"delete");
  submit(del);
  submit(make("b",0,"remaining text"));
  const head=ledger.journalHead;
  ledger.close();
  assert.throws(()=>pay("b",1n),/closed/);
  const rows=sql(db=>db.prepare("SELECT command,body FROM room_log ORDER BY seq").all());
  assert.equal(rows.length,6);
  assert.equal(rows[3].body,null);
  assert.ok(!JSON.stringify(rows).includes("removed text"));
  const again=open(head),current=again.ledger;
  for (const wallet of ["a","b"]) {
    assert.deepEqual(current.walletStats(wallet),ledger.walletStats(wallet));
    assert.deepEqual(current.walletHistory(wallet),ledger.walletHistory(wallet));
    assert.deepEqual(current.nextTicket(wallet),ledger.nextTicket(wallet));
  }
  assert.equal(current.balance("a"),large+2n);
  assert.equal(current.pledgedWal,(large+4n)*10n);
  assert.equal(current.grantStats("a","tx-ix-a").deleted,1n);
  assert.deepEqual(current.snapshot().tail.map(row=>row[3]),["remaining text"]);
  again.pay("a",large);
  assert.equal(again.submit(post),id);
  again.submit(del);
  assert.throws(()=>again.submit(make("a",0,"new post")),/spent/);
  assert.equal(current.journalHead,head);
  assert.equal(current.position,3);
  again.submit(make("a",1));
  assert.equal(current.balance("a"),large+1n);
  assert.equal(current.position,4);
  assert.notEqual(current.journalHead,head);
});

test("reopening on both sides of the 1000-post cut preserves the seal, per-wallet counts and next slot",t=>{
  const {open}=disk(t);
  const first=open();
  first.pay("a",501n);first.pay("b",501n);
  first.fill(999);
  first.ledger.close();
  const next=open(first.ledger.journalHead);
  assert.equal(next.ledger.waiting,999);
  next.fill(2,999);
  next.vault.register(1);
  next.ledger.close();
  const {ledger,submit,make}=open(next.ledger.journalHead);
  assert.equal(ledger.waiting,1);
  assert.equal(ledger.latest,1);
  assert.deepEqual(ledger.batch(1),next.ledger.batch(1));
  assert.equal(ledger.walletStats("a").used,501n);
  assert.equal(ledger.nextTicket("a"),null);
  assert.equal(ledger.walletStats("b").used,500n);
  assert.equal(ledger.nextTicket("b").slot,500);
  const original=submit(make("a",0,"global 0"));
  assert.throws(()=>submit(make("a",0,original,"delete")),/sealed/);
  assert.equal(ledger.journalHead,next.ledger.journalHead);
});

test("replay requires the original pricing policy, independently pinned head and verified proofs",t=>{
  const {database,open}=disk(t);
  const {ledger,pay,make,submit,policy,ports}=open();
  pay("a",1n);
  const previous=ledger.journalHead;
  submit(make("a",0));
  ledger.close();
  assert.throws(()=>open(previous),/unexpected journal head/);
  assert.throws(()=>createRoom({...policy,unitPrice:1n},ports,{database}),/policy mismatch/);
  for (const [name,reason] of [["finalizedDeposit",/deposit/],["settledWal",/unfunded/],
    ["verifySignature",/signature/],["verifyOrder",/order/]]) {
    assert.throws(()=>createRoom(policy,{...ports,[name]:()=>false},{database}),reason);
  }
  assert.equal(open(ledger.journalHead).ledger.balance("a"),0n);
});

test("corrupt commands, missing live bodies and truncated history never yield a partial balance",t=>{
  const {open,sql}=disk(t);
  const {ledger,pay,make,submit}=open();
  pay("a",2n);
  const oldHead=ledger.journalHead;
  submit(make("a",0,"keep"));
  ledger.close();
  const update=statement=>sql(db=>db.exec(statement));
  update("UPDATE room_log SET body='corrupt' WHERE seq=2");
  assert.throws(()=>open(),/invalid body/);
  update("UPDATE room_log SET body=NULL WHERE seq=2");
  assert.throws(()=>open(),/missing journal body/);
  update("UPDATE room_log SET body='keep' WHERE seq=2");
  update(`UPDATE room_log SET command=replace(command,'"10"','"5"') WHERE seq=1`);
  assert.throws(()=>open(),/integrity failure/);
  update(`UPDATE room_log SET command=replace(command,'"5"','"10"') WHERE seq=1`);
  assert.throws(()=>update("DELETE FROM room_log WHERE seq=2"),/FOREIGN KEY/);
  update("DELETE FROM room_ticket_spends WHERE seq=2; DELETE FROM room_log WHERE seq=2");
  assert.throws(()=>open(),/journal head mismatch/);
  sql(db=>db.prepare("UPDATE room_metadata SET head=?").run(oldHead));
  assert.throws(()=>open(ledger.journalHead),/unexpected journal head/);
});

test("a stale writer cannot append or debit against an older balance",t=>{
  const {open}=disk(t);
  const writer=open();
  writer.pay("a",2n);
  const stale=open(),head=stale.ledger.journalHead;
  writer.submit(writer.make("a",0));
  assert.throws(()=>stale.submit(stale.make("a",0,"different")),/stale journal writer/);
  assert.throws(()=>stale.pay("b",1n),/stale journal writer/);
  assert.equal(stale.ledger.journalHead,head);
  assert.equal(stale.ledger.position,0);
  assert.equal(stale.ledger.balance("a"),2n);
  assert.equal(stale.ledger.balance("b"),0n);
  const latest=open(writer.ledger.journalHead);
  assert.equal(latest.ledger.balance("a"),1n);
  assert.equal(latest.ledger.nextTicket("a").slot,1);
});

test("a failed delete rolls back the journal, counters and pending body before a safe retry",t=>{
  const {open,sql}=disk(t);
  const {ledger,pay,submit,make}=open();
  pay("a",1n);
  const del=make("a",0,submit(make("a",0)),"delete");
  const head=ledger.journalHead;
  sql(db=>db.exec(`CREATE TRIGGER fail_delete BEFORE UPDATE OF body ON room_log
    BEGIN SELECT RAISE(ABORT,'disk error'); END;`));
  assert.throws(()=>submit(del),/disk error/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.walletStats("a").deleted,0n);
  assert.equal(ledger.waiting,1);
  assert.equal(open(head).ledger.waiting,1);
  sql(db=>db.exec("DROP TRIGGER fail_delete"));
  submit(del);
  const restored=open(ledger.journalHead).ledger;
  assert.equal(restored.walletStats("a").deleted,1n);
  assert.equal(restored.waiting,0);
  assert.equal(restored.balance("a"),0n);
});

test("nested proof writes and lossy proof serialization leave no partial credit",t=>{
  const {open}=disk(t);
  const {ledger,pay,ports}=open();
  const head=ledger.journalHead;
  const settle=ports.settledWal;
  ports.settledWal=()=>pay("b",1n);
  assert.throws(()=>pay("a",1n),/busy/);
  ports.settledWal=settle;
  assert.throws(()=>pay("a",1n,{extra:new Set()}),/unsupported journal proof/);
  assert.throws(()=>pay("a",1n,{signer:{privateKey:"must not be written"}}),/private field/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.pledgedWal,0n);
  assert.deepEqual(ledger.walletHistory("a").entries,[]);
  pay("a",1n);
  const {make,submit}=open(ledger.journalHead);
  assert.throws(()=>submit(make("a",0),{body:"must not be written"}),/private field/);
  assert.equal(open(ledger.journalHead).ledger.balance("a"),1n);
});

test("a competing deposit writer must reload and then gets the same receipt without another charge",t=>{
  const {open,sql}=disk(t);
  const first=open(),second=open();
  const [r,f]=first.payment("a",2n);
  const grant=first.ledger.activate(r,f);
  const head=first.ledger.journalHead;
  assert.throws(()=>second.ledger.depositReceipt(r),/stale journal writer/);
  assert.throws(()=>second.ledger.activate(r,f),/stale journal writer/);
  assert.equal(second.ledger.balance("a"),0n);
  assert.equal(second.ledger.pledgedWal,0n);
  first.ledger.close();
  second.ledger.close();

  const {ledger,payment}=open(head);
  assert.deepEqual(ledger.depositReceipt(r),grant);
  assert.deepEqual(ledger.activate({...r,relay:"another"},f),grant);
  const [b,g]=payment("b",2n);
  assert.throws(()=>ledger.activate({...b,txSignature:r.txSignature},g),/deposit already used/);
  assert.throws(()=>ledger.activate({...b,payer:r.payer},g),/request already used/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.walletStats("a").topUps,1n);
  assert.equal(ledger.pledgedWal,20n);
  assert.equal(ledger.balance("b"),0n);
  for (const table of ["room_log","room_deposits"])
    assert.equal(sql(db=>db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n),1);
});

test("a failed deposit index write rolls back head, receipt, request, WAL and wallet together",t=>{
  const {open,sql}=disk(t);
  const {ledger,payment}=open(),head=ledger.journalHead;
  const [r,f]=payment("a",3n);
  sql(db=>db.exec(`CREATE TRIGGER fail_charge AFTER INSERT ON room_deposits
    BEGIN SELECT RAISE(ABORT,'disk error'); END;`));
  assert.throws(()=>ledger.activate(r,f),/disk error/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.depositReceipt(r),null);
  assert.equal(ledger.balance("a"),0n);
  assert.equal(ledger.pledgedWal,0n);
  assert.equal(open(head).ledger.walletStats("a").topUps,0n);
  sql(db=>db.exec("DROP TRIGGER fail_charge"));
  const result=ledger.activate(r,f);
  assert.equal(ledger.activate(r,f),result);
  assert.equal(open(ledger.journalHead).ledger.balance("a"),3n);
});

test("SQLite enforces both unique keys and refuses a mismatched or missing deposit index row",t=>{
  const {open,sql}=disk(t);
  const {ledger,pay,make,submit}=open();
  pay("a",1n);
  submit(make("a",0));
  ledger.close();
  sql(db=>{
    const {deposit_id,request_key}=db.prepare("SELECT * FROM room_deposits WHERE seq=1").get();
    const insert=db.prepare("INSERT INTO room_deposits VALUES(2,?,?)");
    assert.throws(()=>insert.run(deposit_id,"other"),/UNIQUE/);
    assert.throws(()=>insert.run("other",request_key),/UNIQUE/);
    db.exec("UPDATE room_deposits SET deposit_id='wrong'");
  });
  assert.throws(()=>open(ledger.journalHead),/deposit index mismatch/);
  sql(db=>db.exec("DELETE FROM room_deposits"));
  assert.throws(()=>open(ledger.journalHead),/deposit index mismatch/);
});

test("replay binds opaque proof references to the exact verified transaction, transfer and payer request",t=>{
  const {database,open}=disk(t);
  const {ledger,policy,ports,payment}=open();
  let evidence=payment("a",2n);
  ports.finalizedDeposit=()=>evidence[0];
  ports.settledWal=()=>evidence[1];
  ledger.activate("source-reference","destination-reference");
  ledger.close();
  const [other]=payment("b",2n);
  for (const changed of [{txSignature:other.txSignature},{innerInstructionIndex:0},
    {instructionIndex:3},{requestId:"changed"},{payer:other.payer}]) {
    evidence=payment("a",2n,changed);
    assert.throws(()=>createRoom(policy,ports,{database,expectedHead:ledger.journalHead}),/integrity failure/);
  }
  evidence=payment("a",2n);
  const restored=createRoom(policy,ports,{database,expectedHead:ledger.journalHead});
  assert.equal(restored.balance("a"),2n);
  restored.close();
});

test("legacy grants migrate atomically only when their original transfers and WAL bindings can be verified",t=>{
  const {database,open,sql}=disk(t);
  const {ledger,policy,ports,payment}=open();
  let head=ledger.journalHead;
  ledger.close();
  const receipts=[payment("a",1n),payment("b",1n)];
  // Reproduce the original journal format, which committed proof handles and grant IDs.
  sql(db=>{
    db.exec("DROP TABLE room_wal_reserves; DROP TABLE room_deposits");
    const insert=db.prepare("INSERT INTO room_log VALUES(?,?,NULL,?)");
    for (const [i,[r,f]] of receipts.entries()) {
      const text=JSON.stringify(["charge",r.grant,f.id]);
      const result=[r.wallet,r.grant,String(r.netTokens),f.id,String(f.amount)];
      head=hash(JSON.stringify([head,i+1,text,result]));
      insert.run(i+1,text,head);
    }
    db.prepare("UPDATE room_metadata SET head=?").run(head);
  });
  const restore=()=>createRoom(policy,ports,{database,expectedHead:head});
  ports.finalizedDeposit=ref=>receipts.find(([r])=>r.grant===ref)?.[0];
  ports.settledWal=ref=>ref===receipts[0][1].id?receipts[0][1]:null;
  assert.throws(restore,/unfunded/);
  assert.equal(sql(db=>db.prepare("SELECT 1 FROM sqlite_schema WHERE name='room_deposits'").get()),undefined);
  ports.settledWal=ref=>receipts.find(([,f])=>f.id===ref)?.[1];
  const original=receipts[1][0].txSignature;
  receipts[1][0].txSignature=receipts[0][0].txSignature;
  assert.throws(restore,/deposit already used/);
  receipts[1][0].txSignature=original;
  const migrated=restore();
  assert.equal(migrated.journalHead,head);
  assert.equal(migrated.pledgedWal,20n);
  assert.equal(sql(db=>db.prepare("SELECT count(*) AS n FROM room_deposits").get().n),2);
  migrated.close();
  const again=restore();
  again.activate("tx-ix-a","fund-a");
  assert.equal(again.journalHead,head);
  assert.equal(again.balance("a"),1n);
  again.close();
});

test("an allocation cannot be shared by simultaneous deposit writers or claimed again after restart",t=>{
  const {open,sql}=disk(t);
  const first=open(),second=open();
  const [r,f]=first.payment("a",1n);
  const [s,g]=second.payment("b",1n,{},{},{id:f.reserveProof.id});
  const issued=first.ledger.activate(r,f);
  assert.throws(()=>second.ledger.activate(s,g),/stale journal writer/);
  assert.equal(second.ledger.balance("b"),0n);
  first.ledger.close();
  second.ledger.close();
  const {ledger}=open(first.ledger.journalHead);
  assert.throws(()=>ledger.activate(s,g),/reserve already used/);
  assert.deepEqual(ledger.activate(r,f),issued);
  assert.equal(ledger.walReserve("a",r.grant).lockId,f.reserveProof.id);
  assert.equal(ledger.pledgedWal,10n);
  assert.equal(ledger.balance("b"),0n);
  assert.equal(ledger.journalHead,first.ledger.journalHead);
  assert.equal(sql(db=>db.prepare("SELECT count(*) AS n FROM room_wal_reserves").get().n),1);
});

test("a reserve write failure leaves neither credit nor a consumed deposit, request or lock",t=>{
  const {open,sql}=disk(t);
  const {ledger,payment}=open(),head=ledger.journalHead;
  const [r,f]=payment("a",2n);
  sql(db=>db.exec(`CREATE TRIGGER fail_lock AFTER INSERT ON room_wal_reserves
    BEGIN SELECT RAISE(ABORT,'allocation write failed'); END;`));
  assert.throws(()=>ledger.activate(r,f),/allocation write failed/);
  assert.equal(ledger.journalHead,head);
  assert.equal(ledger.walReserve("a",r.grant),null);
  assert.equal(ledger.depositReceipt(r),null);
  assert.equal(ledger.pledgedWal,0n);
  assert.equal(ledger.balance("a"),0n);
  sql(db=>{
    for (const table of ["room_log","room_deposits","room_wal_reserves"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0);
    db.exec("DROP TRIGGER fail_lock");
  });
  const granted=ledger.activate(r,f);
  const again=open(ledger.journalHead);
  assert.deepEqual(again.ledger.activate(r,f),granted);
  assert.equal(again.ledger.balance("a"),2n);
});

test("replay rechecks the original lock for opaque proofs and binds the amount above the minimum",t=>{
  const {open,database}=disk(t);
  const {ledger,ports,policy,payment}=open();
  const [r,f]=payment("a",1n,{},{amount:30n},{lockedWal:20n});
  const lock=f.reserveProof;
  ports.settledWal=()=>({...f,reserveProof:"vault-checkpoint"});
  ports.verifiedWalReserve=key=>key==="vault-checkpoint"?lock:null;
  ledger.activate(r,"funding-handle");
  ledger.close();
  const restore=()=>createRoom(policy,ports,{database,expectedHead:ledger.journalHead});
  for (const change of [{id:"0x"+hash("substitute")},{lockedWal:19n}]) {
    ports.verifiedWalReserve=()=>({...lock,...change});
    assert.throws(restore,/journal integrity failure/);
  }
  for (const invalid of [null,{...lock,lockedWal:9n},{...lock,state:"released"}]) {
    ports.verifiedWalReserve=()=>invalid;
    assert.throws(restore,/unfunded/);
  }
  ports.verifiedWalReserve=()=>lock;
  const restored=restore();
  assert.equal(restored.walReserve("a",r.grant).lockedWal,20n);
  assert.equal(restored.pledgedWal,10n);
  restored.close();
});

test("SQLite enforces distinct WAL settlements and locks and detects a changed or missing binding",t=>{
  const {open,sql}=disk(t);
  const {ledger,pay,make,submit}=open();
  pay("a",1n);
  submit(make("a",0));
  ledger.close();
  sql(db=>{
    const {funding_id,lock_id}=db.prepare("SELECT * FROM room_wal_reserves WHERE seq=1").get();
    const insert=db.prepare("INSERT INTO room_wal_reserves VALUES(2,?,?,'unverified')");
    assert.throws(()=>insert.run(funding_id,"another"),/UNIQUE/);
    assert.throws(()=>insert.run("another",lock_id),/UNIQUE/);
    db.exec("UPDATE room_wal_reserves SET reserve_digest='wrong'");
  });
  assert.throws(()=>open(ledger.journalHead),/WAL reserve index mismatch/);
  sql(db=>db.exec("DELETE FROM room_wal_reserves"));
  assert.throws(()=>open(ledger.journalHead),/WAL reserve index mismatch/);
});
