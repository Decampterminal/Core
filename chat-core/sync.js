import {check,checkEnvelope,start} from "./events.js";
import {isKey} from "./crypto.js";

const pageSize=6;
const same=(a,b)=>a.seq===b.seq && a.head===b.head;
const at=(journal,n)=>n===0?start:journal.rows[n-1]?.id;
function validTip(tip) {
  return Number.isSafeInteger(tip?.seq) && tip.seq>=0 && Object.keys(tip).length===2 &&
    (tip.seq===0?tip.head===start:isKey(tip.head));
}

// The verified log is the durable send queue. The receiver asks for one page
// at a time, resuming from its own committed tip, never from the sender's ACK.
export function replication({local,remote,send,active,onChange,onCommit}) {
  let target,ack,staged=[],gapCount=0;
  const checkpoints=new Map();
  const advertise=()=>send({op:"head",tip:local.tip});
  const status=()=>onChange(!!target && same(remote.tip,target) && !!ack && same(ack,local.tip));
  function request() {
    const after=remote.rows.length+staged.length;
    send({op:"want",tip:target,after,previous:staged.at(-1)?.id??remote.tip.head});
  }
  function acknowledge() {
    check(active());
    send({op:"ack",tip:remote.tip});
    status();
  }
  async function input(frame) {
    const {op,tip}=frame;
    check(active() && validTip(tip));
    local.assertCurrent();
    remote.assertCurrent();
    if (op==="ack") {
      check(at(local,tip.seq)===tip.head);
      if (!ack || ack.seq<tip.seq) ack=tip;
      status();
      return;
    }
    if (op==="want") {
      const {after,previous}=frame;
      check(Number.isSafeInteger(after) && after>=0 && after<tip.seq &&
        at(local,after)===previous && at(local,tip.seq)===tip.head);
      // Redactions can change the body of an older page. Serve one current
      // snapshot and restart the request if its tip has since advanced.
      if (!same(tip,local.tip)) return advertise();
      send({op:"page",tip,after,rows:local.rows.slice(after,after+pageSize)});
      return;
    }
    if (op==="head") {
      check(tip.seq>=remote.tip.seq && tip.seq-remote.tip.seq<=50000);
      if (target) check(tip.seq>target.seq || same(tip,target));
      // Keep the staged prefix in progress when another post arrives.
      // Earlier advertised heads must still be on the resulting chain.
      if (tip.seq>remote.tip.seq) checkpoints.set(tip.seq,tip.head);
      target=tip;
      if (tip.seq===remote.tip.seq) {
        check(same(tip,remote.tip));
        return acknowledge();
      }
      status();
      request();
      return;
    }
    check(op==="page" && target);
    if (tip.seq<target.seq) return; // Superseded while in flight.
    check(same(target,tip));
    if (same(remote.tip,tip)) return acknowledge();
    const {after,rows}=frame;
    check(Number.isSafeInteger(after) && after>=0 && after<tip.seq &&
      Array.isArray(rows) && rows.length>0 && rows.length<=pageSize && after+rows.length<=tip.seq);
    const cursor=remote.rows.length+staged.length;
    if (after!==cursor) {
      // A duplicate must never advance the cursor. A missing page is requested again.
      if (after>cursor) {check(++gapCount<=3);request();}
      return;
    }
    for (const row of rows) {
      checkEnvelope(row);
      check(row?.seq===remote.rows.length+staged.length+1 &&
        row.previous===(staged.at(-1)?.id??remote.tip.head) && isKey(row.id));
      if (checkpoints.has(row.seq)) check(checkpoints.get(row.seq)===row.id);
      staged.push(row);
    }
    if (remote.rows.length+staged.length<target.seq) return request();
    check(staged.at(-1).id===target.head);
    // No partial history, displayed text or acknowledgement before all
    // signatures, body digests, deletes and the durable commit have passed.
    await remote.receive(staged,active);
    check(active() && same(remote.tip,target));
    staged=[];gapCount=0;checkpoints.clear();
    onCommit();
    acknowledge();
  }
  return {input,announce(){check(active());local.assertCurrent();status();advertise();}};
}
