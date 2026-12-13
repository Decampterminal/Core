import {pageSize} from "./batches.mjs";
import {hash,messageId} from "./messages.mjs";

const check=(ok,message)=>{if (!ok) throw Error(message);};

// The batch order and signatures have already been verified. Trace each
// included ticket to its original lock, excluding any excess on that lock.
export function batchAllocations(rows,wallets,walPerCredit) {
  check(rows.length===pageSize,"incomplete WAL allocation");
  const sources=new Map();
  let last=0;
  for (const [wallet,grant,slot,body,,retryKey] of rows) {
    const ticket=wallets.ticketReceipt({wallet,grant,slot});
    const reserve=wallets.walReserve(wallet,grant);
    const id=messageId({kind:"post",wallet,grant,slot,retryKey,value:hash(body)});
    check(reserve && ticket?.messageId===id && ticket.deletedAt===null && ticket.position>last,
      "unfunded or out-of-order batch ticket");
    last=ticket.position;
    let source=sources.get(grant);
    if (!source) {
      source={wallet,grant,lockId:reserve.lockId,credits:0n,wal:0n};
      sources.set(grant,source);
    }
    source.credits++;
    source.wal+=walPerCredit;
    check(source.wal<=reserve.requiredWal,"WAL allocation exceeded");
  }
  return Object.freeze(Array.from(sources.values(),Object.freeze));
}

// Only verified receipts count as paid. Keep a full reward reserved until
// settlement, including when a submission has an unknown outcome.
export function walStatement(budgetWal,storagePaidWal,rewardPaidWal,rewardReservedWal) {
  const paidWal=storagePaidWal+rewardPaidWal;
  const balanceWal=budgetWal-paidWal;
  const retainedWal=balanceWal-rewardReservedWal;
  check(retainedWal>=0n,"WAL budget exceeded");
  return {storagePaidWal,rewardPaidWal,rewardReservedWal,paidWal,balanceWal,retainedWal};
}

export function vaultSummary({pledgedWal,lockedWal,posted,deleted},walPerCredit,reward,
    registeredBatches,settledBatches,storagePaidWal,pending) {
  const batchBudgetWal=BigInt(pageSize)*walPerCredit;
  const allocatedWal=BigInt(registeredBatches)*batchBudgetWal;
  const unusedWal=pledgedWal-posted*walPerCredit;
  const deletedWal=deleted*walPerCredit;
  const awaitingUploadWal=(posted-deleted)*walPerCredit-allocatedWal;
  const rewardPaidWal=BigInt(settledBatches)*reward;
  const rewardReservedWal=BigInt(registeredBatches-settledBatches)*reward;
  const rewardPendingWal=pending?reward:0n;
  const {paidWal,retainedWal}=walStatement(allocatedWal,storagePaidWal,rewardPaidWal,rewardReservedWal);
  const balanceWal=pledgedWal-paidWal;
  check(lockedWal>=pledgedWal && unusedWal>=0n && awaitingUploadWal>=0n &&
    rewardReservedWal>=rewardPendingWal &&
    balanceWal===unusedWal+deletedWal+awaitingUploadWal+rewardReservedWal+retainedWal,
    "inconsistent WAL settlement");
  return Object.freeze({registeredBatches,settledBatches,batchBudgetWal,allocatedWal,
    lockedWal,excessLockedWal:lockedWal-pledgedWal,pledgedWal,unusedWal,deletedWal,awaitingUploadWal,
    storagePaidWal,rewardPaidWal,rewardReservedWal,rewardPendingWal,paidWal,retainedWal,balanceWal});
}
