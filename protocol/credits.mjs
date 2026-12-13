// Local paid-room arithmetic. Callers cannot set a message's cost, refund
// or resulting balance. Only committed ledger operations change totals.
const check=(ok,label)=>{if(!ok) throw Error(label);};
export const positiveAmount=n=>typeof n==="bigint" && n>0n && n<=0xffffffffffffffffn;
const postCost=1n,deleteCost=0n,deleteRefund=0n;

export function creditRules({mint,version,unitPrice,walPerCredit}) {
  check(positiveAmount(unitPrice) && positiveAmount(walPerCredit),"bad policy");
  return Object.freeze({mint,version,unitPrice,walPerCredit,postCost,deleteCost,deleteRefund});
}

export function creditQuantity(unitPrice,netTokens) {
  check(positiveAmount(unitPrice) && positiveAmount(netTokens) && netTokens%unitPrice===0n,"invalid deposit amount");
  const quantity=netTokens/unitPrice;
  // Amounts are bigint but each slot has a safe JS integer index.
  check(quantity<=BigInt(Number.MAX_SAFE_INTEGER),"grant too large");
  return quantity;
}

export function requiredReserve(quantity,walPerCredit) {
  check(positiveAmount(quantity) && positiveAmount(walPerCredit),"WAL requirement out of range");
  const requiredWal=quantity*walPerCredit;
  check(positiveAmount(requiredWal),"WAL requirement out of range");
  return requiredWal;
}

export function quoteCredits({mint,version,unitPrice,walPerCredit},netTokens) {
  const quantity=creditQuantity(unitPrice,netTokens);
  const requiredWal=requiredReserve(quantity,walPerCredit);
  return Object.freeze({mint,version,netTokens,quantity,requiredWal});
}

// Compute before touching SQLite. Apply only once the durable append succeeds.
export function creditChange({charged,used,deleted},kind,quantity) {
  const before=charged-used;
  if(kind==="charge") {
    check(positiveAmount(quantity),"invalid credit grant");
    charged+=quantity;
  } else if(kind==="post") {
    check(before>=postCost,"insufficient credit");
    used+=postCost;
  } else if(kind==="delete") {
    check(deleted<used,"invalid deletion count");
    deleted++;
    used+=deleteCost-deleteRefund;
  } else throw Error("invalid credit operation");
  const balanceAfter=charged-used;
  check(balanceAfter>=0n && deleted<=used,"inconsistent credit balance");
  return {charged,used,deleted,delta:balanceAfter-before,balanceAfter};
}

export function creditStatus(totals,{reserved,queued}={reserved:0n,queued:0n}) {
  const available=totals.balance-reserved-queued;
  check(reserved>=0n && queued>=0n && available>=0n,"inconsistent credit holds");
  return Object.freeze({...totals,reserved,queued,available,canPost:available>=postCost});
}
