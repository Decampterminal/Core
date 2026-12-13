import {DatabaseSync} from "node:sqlite";

// The same queue works with an ephemeral in-memory room and a durable journal.
// The latter passes its connection so a spend and removal of the local body commit together.
export function openOutbox(connection) {
  const db=connection??new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE IF NOT EXISTS room_outbox(
    wallet TEXT NOT NULL, request_id TEXT NOT NULL, grant_id TEXT NOT NULL,
    slot INTEGER NOT NULL CHECK(slot>=0), message_id TEXT NOT NULL UNIQUE, retry_key TEXT,
    body TEXT, signature TEXT, CHECK(body IS NOT NULL OR signature IS NULL),
    PRIMARY KEY(wallet,request_id), UNIQUE(grant_id,slot)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS room_outbox_pending ON room_outbox(wallet) WHERE body IS NOT NULL;`);
  // Legacy queued envelopes must retain their original signature and message ID.
  if (!db.prepare("PRAGMA table_info(room_outbox)").all().some(c=>c.name==="retry_key"))
    db.exec("ALTER TABLE room_outbox ADD COLUMN retry_key TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS room_outbox_retry ON room_outbox(wallet,retry_key)");
  const select=`SELECT wallet,request_id AS requestId,grant_id AS "grant",slot,
    message_id AS messageId,retry_key AS retryKey,body,signature FROM room_outbox`;
  const all=db.prepare(select);
  const get=db.prepare(select+" WHERE wallet=? AND request_id=?");
  const pending=db.prepare(select+" WHERE wallet=? AND body IS NOT NULL ORDER BY rowid");
  const counts=db.prepare(`SELECT COUNT(*)-COUNT(signature) AS reserved,COUNT(signature) AS queued
    FROM room_outbox WHERE wallet=? AND body IS NOT NULL`);
  counts.setReadBigInts(true);
  const held=db.prepare("SELECT 1 FROM room_outbox WHERE grant_id=? AND slot=? AND body IS NOT NULL");
  const version=db.prepare("PRAGMA data_version");
  const cursors=new Map();
  let lastVersion,closedHolds;
  // Positions before the cursor are either spent or held. A cancelled draft
  // or another connection releasing a hold invalidates that shortcut.
  function skipHeld(grant,slot) {
    if (closedHolds) {
      while (closedHolds.has(JSON.stringify([grant,slot]))) slot++;
      return slot;
    }
    const current=version.get().data_version;
    if (lastVersion!==current) {
      cursors.clear();
      lastVersion=current;
    }
    slot=Math.max(slot,cursors.get(grant)??0);
    while (held.get(grant,slot)) slot++;
    cursors.set(grant,slot);
    return slot;
  }
  const add=db.prepare(`INSERT INTO room_outbox(wallet,request_id,grant_id,slot,message_id,retry_key,body)
    VALUES(?,?,?,?,?,?,?)`);
  const reserved=" WHERE wallet=? AND request_id=? AND message_id=? AND body IS NOT NULL AND signature IS NULL";
  const sign=db.prepare("UPDATE room_outbox SET signature=?"+reserved);
  const cancel=db.prepare("DELETE FROM room_outbox"+reserved);
  const retire=db.prepare("UPDATE room_outbox SET body=NULL,signature=NULL WHERE grant_id=? AND slot=?");
  const superseded=db.prepare(`DELETE FROM room_outbox WHERE wallet=? AND retry_key=?
    AND (grant_id<>? OR slot<>?) RETURNING grant_id`);
  function one(result) {
    if (result.changes!==1) throw Error("outbox write failed");
  }
  return {
    get:(wallet,requestId)=>get.get(wallet,requestId),
    rows:()=>all.iterate(),
    pending:wallet=>pending.all(wallet),
    counts:wallet=>counts.get(wallet),
    skipHeld,
    reserve:row=>one(add.run(row.wallet,row.requestId,row.grant,row.slot,row.messageId,row.retryKey,row.body)),
    sign:(row,signature)=>one(sign.run(signature,row.wallet,row.requestId,row.messageId)),
    cancel(row) {
      one(cancel.run(row.wallet,row.requestId,row.messageId));
      cursors.delete(row.grant);
    },
    retire({wallet,grant,slot,retryKey}) {
      if (held.get(grant,slot)) one(retire.run(grant,slot));
      // A peer may have confirmed this request with a different ticket.
      // The signed ledger now answers retries. Release the unused local hold.
      if (retryKey!==undefined) {
        const row=superseded.get(wallet,retryKey,grant,slot);
        if (row) cursors.delete(row.grant_id);
      }
    },
    close(){
      // Preserve read-only ticket previews after close, without retaining drafts.
      closedHolds=new Set();
      for (const row of db.prepare("SELECT grant_id,slot FROM room_outbox WHERE body IS NOT NULL").iterate())
        closedHolds.add(JSON.stringify([row.grant_id,row.slot]));
      if (!connection) db.close();
    }
  };
}
