// Durable input journal for one paid room + pricing policy. Balances are derived,
// never loaded from a numeric cache. Public proofs must round-trip without coercion.
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {openOutbox} from "./outbox.mjs";

const check=(condition,error)=>{if (!condition) throw Error(error);};
const decode=text=>JSON.parse(text,(_,value)=>{
  if (value && typeof value==="object" && Object.hasOwn(value,"$bigint")) {
    check(Object.keys(value).length===1 && typeof value.$bigint==="string" &&
      /^-?(0|[1-9]\d*)$/.test(value.$bigint),"invalid journal integer");
    return BigInt(value.$bigint);
  }
  return value;
});
// Public proofs are the adapter's responsibility. Fail closed on accidental inclusion
// of a chat event or wallet key material in a proof envelope.
const privateFields=new Set(["body","privateKey","secretKey","mnemonic","seedPhrase"]);
function encode(command) {
  const text=JSON.stringify(command,(key,value)=>{
    check(!privateFields.has(key),"private field in journal proof");
    return typeof value==="bigint"?{$bigint:String(value)}:value;
  });
  check(isDeepStrictEqual(decode(text),command),"unsupported journal proof");
  return text;
}

export function openJournal(path,seed,expectedHead) {
  const db=new DatabaseSync(path);
  let head=seed,sequence=0,replayRow=null;

  function transaction(operation) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result=operation();
      db.exec("COMMIT");
      return result;
    } catch(error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  try {
    // A concurrent committer normally finishes in milliseconds. Let it finish
    // before comparing heads so a losing writer can reopen the latest ledger.
    db.exec("PRAGMA busy_timeout=1500; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;");
    db.exec("PRAGMA secure_delete=ON; PRAGMA synchronous=FULL;");
    transaction(()=>{
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get()) {
        db.exec(`CREATE TABLE room_metadata(id INTEGER PRIMARY KEY CHECK(id=1),seed TEXT NOT NULL,head TEXT NOT NULL) STRICT;
          CREATE TABLE room_log(seq INTEGER PRIMARY KEY,command TEXT NOT NULL,body TEXT,digest TEXT NOT NULL) STRICT;`);
        db.prepare("INSERT INTO room_metadata VALUES(1,?,?)").run(seed,seed);
      }
      const meta=db.prepare("SELECT seed,head FROM room_metadata WHERE id=1").get();
      check(meta?.seed===seed,"journal policy mismatch");
      check(expectedHead===undefined || expectedHead===meta.head,"unexpected journal head");
    });
    const insert=db.prepare("INSERT INTO room_log(seq,command,body,digest) VALUES(?,?,?,?)");
    const redact=db.prepare("UPDATE room_log SET body=NULL WHERE seq=? AND body IS NOT NULL");
    const advance=db.prepare("UPDATE room_metadata SET head=? WHERE id=1 AND head=?");
    const current=db.prepare("SELECT head FROM room_metadata WHERE id=1");
    const assertCurrent=()=>check(current.get()?.head===head,"stale journal writer");
    const hasTable=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    let claim,allocate,spend,outbox,rebuilding,rebuildingReserves,rebuildingTickets;
    const local=operation=>transaction(()=>{
      assertCurrent();
      return operation();
    });
    function recordTicket(seq,{wallet,grant,slot,messageId,retryKey}) {
      check(spend.run(seq,wallet,grant,slot,messageId,retryKey??null).changes===1,"missing ticket spend");
    }
    function recordDeposit(seq,keys) {
      check(claim.run(seq,keys.depositId,keys.requestKey).changes===1,"missing deposit index");
    }
    function recordReserve(seq,{funding,lockId,digest}) {
      check(allocate.run(seq,funding,lockId,digest).changes===1,"missing WAL reserve index");
    }
    function replay(apply,validateTail) {
      // Creating indexes and re-verifying existing receipts are one transaction.
      // A legacy journal with unresolved proofs remains untouched.
      transaction(()=>{
        rebuilding=!hasTable.get("room_deposits");
        rebuildingReserves=!hasTable.get("room_wal_reserves");
        rebuildingTickets=!hasTable.get("room_ticket_spends");
        outbox=openOutbox(db);
        if (rebuildingTickets) db.exec(`CREATE TABLE room_ticket_spends(
          seq INTEGER PRIMARY KEY REFERENCES room_log(seq),
          wallet TEXT NOT NULL, grant_id TEXT NOT NULL,
          slot INTEGER NOT NULL CHECK(slot>=0), message_id TEXT NOT NULL UNIQUE, retry_key TEXT,
          UNIQUE(grant_id,slot)
        ) STRICT;`);
        if (!db.prepare("PRAGMA table_info(room_ticket_spends)").all().some(c=>c.name==="retry_key"))
          db.exec("ALTER TABLE room_ticket_spends ADD COLUMN retry_key TEXT");
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS room_spent_request ON room_ticket_spends(wallet,retry_key)");
        if (rebuilding) db.exec(`CREATE TABLE room_deposits(
          seq INTEGER PRIMARY KEY REFERENCES room_log(seq),
          deposit_id TEXT NOT NULL UNIQUE,
          request_key TEXT NOT NULL UNIQUE
        ) STRICT;`);
        if (rebuildingReserves) db.exec(`CREATE TABLE room_wal_reserves(
          seq INTEGER PRIMARY KEY REFERENCES room_log(seq),
          funding_id TEXT NOT NULL UNIQUE,
          lock_id TEXT NOT NULL UNIQUE,
          reserve_digest TEXT NOT NULL
        ) STRICT;`);
        claim=db.prepare("INSERT INTO room_deposits(seq,deposit_id,request_key) VALUES(?,?,?)");
        allocate=db.prepare("INSERT INTO room_wal_reserves(seq,funding_id,lock_id,reserve_digest) VALUES(?,?,?,?)");
        spend=db.prepare("INSERT INTO room_ticket_spends(seq,wallet,grant_id,slot,message_id,retry_key) VALUES(?,?,?,?,?,?)");
        const rows=db.prepare(`SELECT seq,command,body,digest,deposit_id,request_key,
            funding_id,lock_id,reserve_digest,wallet,grant_id,slot,message_id,retry_key FROM room_log
          LEFT JOIN room_deposits USING(seq)
          LEFT JOIN room_wal_reserves USING(seq)
          LEFT JOIN room_ticket_spends USING(seq) ORDER BY room_log.seq`);
        for (const row of rows.iterate()) {
          replayRow=row;
          apply(decode(row.command),row.body);
          check(replayRow===null,"duplicate journal operation");
        }
        validateTail(outbox);
        check(!db.prepare("PRAGMA foreign_key_check(room_ticket_spends)").get(),"orphan ticket spend");
        check(!db.prepare("PRAGMA foreign_key_check(room_deposits)").get(),"orphan deposit index");
        check(!db.prepare("PRAGMA foreign_key_check(room_wal_reserves)").get(),"orphan WAL reserve index");
        check(head===current.get()?.head && (expectedHead===undefined || head===expectedHead),"journal head mismatch");
      });
    }

    function append(command,result,{body=null,redactSeq,keys,reserve,ticket}={}) {
      check(Boolean(keys)===Boolean(reserve),"missing deposit or WAL reserve");
      const next=sequence+1;
      const text=encode(command);
      // The signature binds the body hash, so a deletion may remove the plaintext
      // without changing earlier commitments. The result also binds resolved proof IDs.
      const digest=createHash("sha256").update(JSON.stringify([head,next,text,result])).digest("hex");
      if (replayRow) {
        check(next===replayRow.seq && text===replayRow.command && digest===replayRow.digest,"journal integrity failure");
        if (rebuilding && keys) {
          recordDeposit(next,keys);
        } else {
          check(replayRow.deposit_id===(keys?.depositId??null) && replayRow.request_key===(keys?.requestKey??null),
            "deposit index mismatch");
        }
        if (rebuildingReserves && reserve) {
          recordReserve(next,reserve);
        } else {
          check(replayRow.funding_id===(reserve?.funding??null) && replayRow.lock_id===(reserve?.lockId??null) &&
            replayRow.reserve_digest===(reserve?.digest??null),"WAL reserve index mismatch");
        }
        if (rebuildingTickets && ticket) {
          recordTicket(next,ticket);
        } else {
          check(replayRow.wallet===(ticket?.wallet??null) && replayRow.grant_id===(ticket?.grant??null) &&
            replayRow.slot===(ticket?.slot??null) && replayRow.message_id===(ticket?.messageId??null) &&
            replayRow.retry_key===(ticket?.retryKey??null),
            "ticket spend mismatch");
        }
        replayRow=null;
      } else {
        transaction(()=>{
          check(advance.run(digest,head).changes===1,"stale journal writer");
          check(insert.run(next,text,body,digest).changes===1,"missing journal operation");
          if (keys) {
            recordDeposit(next,keys);
            recordReserve(next,reserve);
          }
          if (ticket) {
            recordTicket(next,ticket);
            outbox.retire(ticket);
          }
          if (redactSeq!==undefined) check(redact.run(redactSeq).changes===1,"missing journal post");
        });
      }
      head=digest;
      sequence=next;
      return sequence;
    }
    return {replay,append,assertCurrent,local,get head(){return head;},close:()=>db.close()};
  } catch(error) {
    db.close();
    throw error;
  }
}
