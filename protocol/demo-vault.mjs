// End-to-end example using a temporary journal, simulated receipts and WAL units.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fixture} from "./tests/fixture.mjs";

const dir=mkdtempSync(join(tmpdir(),"afterbell-wal-vault-"));
const database=join(dir,"vault.sqlite");
let c;
function display(step) {
  const s=c.vault.summary();
  assert.equal(s.pledgedWal,s.paidWal+s.balanceWal);
  assert.equal(s.balanceWal,s.unusedWal+s.awaitingUploadWal+s.deletedWal+s.retainedWal+s.rewardReservedWal);
  console.log(`| ${step} | ${s.pledgedWal} | ${s.storagePaidWal} | ${s.rewardReservedWal} | ${s.rewardPaidWal} | ${s.balanceWal} |`);
}
try {
  c=fixture({database});
  c.pay("a",501n,{},{amount:5060n},{lockedWal:5040n});
  c.pay("b",500n);
  console.log("로컬 예제에서 사용하는 WAL 최소 단위입니다. 보상 예약액은 잔액에 포함됩니다.\n");
  console.log("| 단계 | 누적 배정 | 저장비 | 보상 예약 | 보상 지급 | 잔액 |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
  display("두 지갑 충전");
  c.fill(1001);
  const id=c.submit(c.make("a",0,"global 0"));
  c.submit(c.make("a",0,id,"delete"));
  display("1건 삭제 후 1,000건 준비");
  const job=c.vault.register(1);
  display("저장비 확정");
  const send=c.ports.rewardOnce;
  c.ports.rewardOnce=(...args)=>{send(...args);throw Error("response lost");};
  assert.throws(()=>c.certify(1),/response lost/);
  display("지급 응답 유실");
  const receipt=c.ports.rewardReceipt(job.header.digest);
  const {keys,ledger,calls}=c;
  const expectedHead=ledger.journalHead;
  ledger.close();
  c=fixture({database,expectedHead},keys);
  assert.equal(c.vault.summary().rewardPendingWal,1000n);
  display("SQLite 복구");
  c.vault.confirmReward(1,receipt);
  assert.equal(c.certify(1),c.vault.manifest(1));
  display("기존 영수증 확인 및 재시도");
  const result=c.vault.summary();
  assert.deepEqual([result.excessLockedWal,result.deletedWal,result.retainedWal,result.balanceWal],[30n,10n,5000n,5010n]);
  assert.deepEqual(calls,{writes:1,payments:1});
  assert.deepEqual(c.calls,{writes:0,payments:0});
  console.log("\n잔액 5,010 중 5,000은 묶음 잔여 예산, 10은 삭제한 글의 준비금입니다. 초과 잠금액 30은 제외했습니다.");
} finally {
  c?.ledger.close();
  rmSync(dir,{recursive:true,force:true});
}
