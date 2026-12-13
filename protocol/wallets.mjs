import {creditChange} from "./credits.mjs";

// Private to a paid room. Only the room reducer can commit a verified change.
// All token, WAL and credit amounts stay in integer base units.
const empty=()=>({topUps:0n,netTokens:0n,pledgedWal:0n,charged:0n,used:0n,deleted:0n});
const balanceOf=totals=>totals.charged-totals.used;
export const validId=s=>typeof s==="string" && s.length>0 && s.length<=256 &&
  s.isWellFormed() && s.trim()===s && !s.includes("\0");
function validKey(key) {
  if (!validId(key)) throw Error("invalid wallet or grant");
  return key;
}

export function walletIndex() {
  const accounts=new Map(),grants=new Map(),funds=new Set(),locks=new Set();
  // Global to this room, independent of the receiving wallet and grant ID.
  const deposits=new Set(),requests=new Map();
  function walletStats(wallet) {
    const totals=accounts.get(validKey(wallet))?.totals??empty();
    return Object.freeze({wallet,...totals,balance:balanceOf(totals)});
  }
  function ownedGrant(wallet,grant) {
    validKey(wallet);
    const entry=grants.get(validKey(grant));
    return entry?.receipt.wallet===wallet?entry:null;
  }
  const walReserve=(wallet,grant)=>ownedGrant(wallet,grant)?.reserve??null;
  function grantStats(wallet,grant) {
    const entry=ownedGrant(wallet,grant);
    if (!entry) return null;
    const used=BigInt(entry.spent.size);
    return Object.freeze({...entry.receipt,used,deleted:entry.deleted,balance:entry.receipt.quantity-used});
  }
  function walletHistory(wallet,{limit=50,before}={}) {
    const log=accounts.get(validKey(wallet))?.log??[];
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100 ||
        (before!==undefined && (!Number.isSafeInteger(before) || before<1))) throw Error("invalid history cursor or limit");
    const end=before===undefined?log.length:Math.min(log.length,before-1);
    const start=Math.max(0,end-limit);
    const entries=Object.freeze(log.slice(start,end).reverse());
    return Object.freeze({entries,nextBefore:start?start+1:null});
  }
  function record({log,totals},item,{charged,used,deleted,delta,balanceAfter}) {
    Object.assign(totals,{charged,used,deleted});
    log.push(Object.freeze({sequence:log.length+1,...item,delta,balanceAfter}));
  }
  function nextTicket(wallet,skipHeld) {
    const account=accounts.get(validKey(wallet));
    if (!account) return null;
    for (const entry of account.available) {
      const {grant,quantity}=entry.receipt;
      let slot=entry.next;
      while (BigInt(slot)<quantity) {
        if (skipHeld) slot=skipHeld(grant,slot);
        if (BigInt(slot)>=quantity) break;
        if (!entry.spent.has(slot)) return Object.freeze({wallet,grant,slot});
        slot++;
      }
    }
    return null;
  }

  // Check conflicts before the durable commit. Retrying a receipt never refreshes its slots.
  function existing({grant,wallet,quantity,depositId,requestKey}) {
    const entry=grants.get(grant);
    if (entry) {
      const old=entry.receipt;
      if (old.wallet!==wallet || old.quantity!==quantity || old.depositId!==depositId || entry.requestKey!==requestKey)
        throw Error("grant conflict");
      return old;
    }
    if (deposits.has(depositId)) throw Error("deposit already used");
    if (requests.has(requestKey)) throw Error("charge request already used");
    return null;
  }
  function checkFunding({funding,lockId}) {
    if (funds.has(funding)) throw Error("funding already used");
    if (locks.has(lockId)) throw Error("WAL reserve already used");
  }
  function planCharge(receipt,requestKey,reserve,netTokens) {
    const {wallet,grant,quantity,funding}=receipt;
    const {requiredWal:pledgedWal}=reserve;
    const account=accounts.get(wallet)??{totals:empty(),log:[],available:new Set(),posts:new Map(),messages:new Map()};
    const entry={receipt,requestKey,reserve,spent:new Map(),next:0,deleted:0n};
    const change=creditChange(account.totals,"charge",quantity);
    return ()=>{
      deposits.add(receipt.depositId);
      requests.set(requestKey,receipt);
      grants.set(grant,entry);
      funds.add(funding);
      locks.add(reserve.lockId);
      accounts.set(wallet,account);
      account.available.add(entry);
      const {totals}=account;
      totals.topUps++;
      totals.netTokens+=netTokens;
      totals.pledgedWal+=pledgedWal;
      record(account,{wallet,grant,kind:"charge",funding,netTokens,pledgedWal,depositId:receipt.depositId},change);
    };
  }
  function ticket({wallet,grant,slot}) {
    const entry=grants.get(grant);
    if (entry?.receipt.wallet!==wallet || BigInt(slot)>=entry.receipt.quantity) throw Error("invalid ticket");
    return entry.spent.get(slot);
  }
  function message(wallet,messageId) {
    return accounts.get(validKey(wallet))?.messages.get(messageId);
  }
  function posted(wallet,retryKey) {
    return accounts.get(wallet)?.posts.get(retryKey);
  }
  function planEvent({wallet,grant,slot,kind,retryKey,value},messageId,position) {
    const account=accounts.get(wallet),entry=grants.get(grant);
    const change=creditChange(account.totals,kind);
    return journalRow=>{
      if (kind==="post") {
        const record={id:messageId,position,deleted:false,journalRow,grant,slot,value};
        entry.spent.set(slot,record);
        account.messages.set(messageId,record);
        if (retryKey!==undefined) account.posts.set(retryKey,record);
        // Each spent slot is passed at most once, including out-of-order sends.
        while (entry.spent.has(entry.next)) entry.next++;
        if (BigInt(entry.next)===entry.receipt.quantity) account.available.delete(entry);
      } else {
        const original=entry.spent.get(slot);
        original.deleted=true;
        original.deletedAt=position;
        entry.deleted++;
      }
      record(account,{wallet,grant,kind,messageId,slot,position},change);
    };
  }
  function ticketReceipt({wallet,grant,slot}={}) {
    if (!Number.isSafeInteger(slot) || slot<0 || Object.is(slot,-0)) throw Error("invalid ticket");
    const record=ownedGrant(wallet,grant)?.spent.get(slot);
    if (!record) return null;
    return Object.freeze({wallet,grant,slot,messageId:record.id,position:record.position,
      deletedAt:record.deletedAt??null});
  }
  return {existing,grantForRequest:key=>requests.get(key),checkFunding,planCharge,ticket,message,posted,planEvent,walletStats,grantStats,walReserve,walletHistory,nextTicket,ticketReceipt};
}
