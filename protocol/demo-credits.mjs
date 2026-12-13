// Run only from the CLI. All keys, amounts and proofs belong to this temporary model.
import assert from "node:assert/strict";
import {sign} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {signable} from "./room.mjs";
import {fixture} from "./tests/fixture.mjs";

const dir=mkdtempSync(join(tmpdir(),"afterbell-credit-demo-"));
const database=join(dir,"credits.sqlite");
let model;
const wallet="a",requestId="local-1";
function show(step,expectedBalance,expectedAvailable) {
  const {charged,reserved,queued,used,deleted,balance,available}=model.ledger.creditStatus(wallet);
  assert.equal(balance,charged-used);
  assert.equal(available,balance-reserved-queued);
  assert.equal(balance,expectedBalance);
  assert.equal(available,expectedAvailable);
  console.log(`| ${step} | ${charged} | ${reserved} | ${queued} | ${used} | ${deleted} | ${balance} | ${available} |`);
}
try {
  model=fixture({database});
  const {ledger,keys}=model;
  const [receipt,funding]=model.payment(wallet,2n);
  const {netTokens,quantity,requiredWal}=ledger.quoteCredits(receipt.netTokens);
  console.log(`로컬 예시에서는 순입금 ${netTokens}단위로 크레딧 ${quantity}개를 발급하려면 WAL 준비금 ${requiredWal}단위가 필요합니다. 모두 테스트용 최소 단위입니다.\n`);
  console.log("| 단계 | 누적 발급 | 예약 | 서명 후 대기 | 사용 | 삭제 | 잔액 | 즉시 사용 가능 |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const insufficient={...funding,reserveProof:{...funding.reserveProof,lockedWal:requiredWal-1n}};
  assert.throws(()=>ledger.activate(receipt,insufficient),/unfunded/);
  show("준비금 1단위 부족",0n,0n);
  assert.equal(ledger.previewActivation(receipt,funding).delta,2n);
  show("발급 미리보기",0n,0n);
  ledger.activate(receipt,funding);
  show("발급 확정",2n,2n);
  assert.equal(ledger.previewActivation(receipt,funding).delta,0n);
  ledger.activate(receipt,funding);
  show("같은 입금 재처리",2n,2n);

  const draft=ledger.preparePost({wallet,requestId,body:"Local example"});
  show("초안 예약",2n,1n);
  const signature=sign(null,Buffer.from(signable(draft.event)),keys.a.privateKey).toString("base64");
  const {event}=ledger.queuePost({wallet,requestId,signature});
  assert.throws(()=>model.submit(event,{stored:false}),/order/);
  show("서명 후 보관 증명 대기",2n,1n);
  const id=model.submit(event);
  show("첫 전송 확정",1n,1n);
  assert.equal(model.submit(event),id);
  show("같은 메시지 재전송",1n,1n);
  model.submit(model.make(wallet,event.slot,id,"delete",event.grant));
  show("업로드 전 삭제",1n,1n);

  const expectedHead=ledger.journalHead;
  ledger.close();
  model=fixture({database,expectedHead},keys);
  show("SQLite 재시작",1n,1n);
  model.submit(model.make(wallet,model.ledger.nextTicket(wallet).slot));
  assert.throws(()=>model.ledger.preparePost({wallet,requestId:"local-3",body:"Third"}),/no available ticket/);
  show("두 번째 전송 확정 후 추가 전송 차단",0n,0n);
  assert.deepEqual(model.ledger.walletHistory(wallet).entries.map(e=>e.delta),[-1n,0n,-1n,2n]);
} finally {
  model?.ledger.close();
  rmSync(dir,{recursive:true,force:true});
}
