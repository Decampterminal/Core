// Isolated fixture. No RPC, production price, wallet connection or token transfer.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fixture} from "./tests/fixture.mjs";

const dir=mkdtempSync(join(tmpdir(),"afterbell-payment-demo-"));
const database=join(dir,"room.sqlite");
let model,walletCalls=0,writes=0,rewards=0;
function restart() {
  const {ledger,keys,calls}=model;
  writes+=calls.writes;
  rewards+=calls.payments;
  const expectedHead=ledger.journalHead;
  ledger.close();
  model=fixture({database,expectedHead},keys);
}
function show(step) {
  const {vault,calls}=model;
  console.log(`| ${step} | ${walletCalls} | ${writes+calls.writes} | ${rewards+calls.payments} | ${vault.paidWal} |`);
}
try {
  model=fixture({database});
  const [deposit,funding]=model.payment("a",1000n);
  const {payer,requestId,wallet,netTokens}=deposit;
  const input={payer,requestId,wallet,netTokens};
  const send=()=>{walletCalls++;};
  console.log("각 횟수는 예제 시작 후 누적 호출 수입니다. WAL은 테스트용 최소 단위이며 영수증으로 확인한 금액만 합산합니다.\n");
  console.log("| 단계 | 지갑 결제 | 저장비 결제 | 실행자 보상 | 확정 WAL |");
  console.log("| --- | ---: | ---: | ---: | ---: |");
  await Promise.all(Array.from({length:10},()=>model.ledger.payOnce(input,send)));
  assert.equal(walletCalls,1);
  assert.equal(model.ledger.balance(wallet),0n);
  show("동일한 충전 요청 10건 동시 제출");
  model.ledger.activate(deposit,funding);
  model.ledger.activate(deposit,funding);
  assert.equal(model.ledger.balance(wallet),1000n);
  show("같은 입금 두 번 처리");
  for (let i=0;i<1000;i++) model.submit(model.make(wallet,i));
  const job=model.vault.register(1);
  assert.equal(model.vault.register(1),job);
  show("1,000건 묶음 두 번 등록");
  const pay=model.ports.rewardOnce;
  model.ports.rewardOnce=(...args)=>{pay(...args);throw Error("lost response");};
  assert.throws(()=>model.certify(1),/lost response/);
  assert.equal(model.vault.payment(1).state,"pending");
  const receipt=model.ports.rewardReceipt(job.header.digest);
  show("보상 지급 직후 응답 유실");
  restart();
  assert.equal((await model.ledger.payOnce(input,send)).state,"credited");
  assert.throws(()=>model.certify(1),/reward pending/);
  show("재시작 후 충전과 인증 재시도");
  model.vault.confirmReward(1,receipt);
  show("기존 보상 영수증 확인");
  restart();
  assert.equal(model.certify(1),model.vault.manifest(1));
  assert.equal(model.ledger.balance(wallet),0n);
  assert.equal(model.vault.payment(1).state,"settled");
  assert.equal(model.vault.paidWal,5000n);
  assert.deepEqual([walletCalls,writes+model.calls.writes,rewards+model.calls.payments],[1,1,1]);
  show("두 번째 재시작 후 인증 재시도");
} finally {
  model?.ledger.close();
  rmSync(dir,{recursive:true,force:true});
}
