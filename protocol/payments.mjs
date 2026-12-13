import {room} from "./messages.mjs";
import {paymentKey} from "./deposits.mjs";
import {quoteCredits} from "./credits.mjs";
import {validId} from "./wallets.mjs";

// A local payment can have an unknown outcome. Persist its identity before
// invoking the wallet. Only a verified, funded deposit can mark it credited.
export function paymentRequests(domain,rules,wallets,append) {
  const pending=new Map();
  function find({payer,requestId}={}) {
    const requestKey=paymentKey(domain,{payer,requestId});
    const grant=wallets.grantForRequest(requestKey);
    if (!grant) return pending.get(requestKey)??null;
    const {wallet,quantity,depositId}=grant;
    return Object.freeze({...domain,room,payer,requestId,requestKey,wallet,...quoteCredits(rules,quantity*rules.unitPrice),
      state:"credited",depositId,grant:grant.grant});
  }
  function checkTarget(payment,{wallet,netTokens}) {
    if (payment && (payment.wallet!==wallet || payment.netTokens!==netTokens))
      throw Error("payment request conflict");
  }
  function start(input={},submit,replay=false) {
    const {payer,requestId,wallet,netTokens}=input;
    for (const [key,value] of Object.entries({...domain,room,mint:rules.mint,version:rules.version})) {
      if (input[key]!==undefined && input[key]!==value) throw Error("invalid payment domain");
    }
    const previous=find({payer,requestId});
    if (previous) {
      checkTarget(previous,{wallet,netTokens});
      return {payment:previous,created:false};
    }
    if (!validId(wallet) || (!replay && typeof submit!=="function")) throw Error("invalid payment request");
    const requestKey=paymentKey(domain,{payer,requestId});
    const quote=quoteCredits(rules,netTokens);
    const payment=Object.freeze({...domain,room,payer,requestId,requestKey,wallet,...quote,state:"pending"});
    append(["payment",{payer,requestId,wallet,netTokens},null],[requestKey,wallet,String(netTokens)]);
    pending.set(requestKey,payment);
    return {payment,created:true};
  }
  return {find,start,
    validate:(key,receipt)=>checkTarget(pending.get(key),receipt),
    complete:key=>pending.delete(key)};
}
