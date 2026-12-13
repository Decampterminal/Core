import bs58 from 'bs58'
import {bcs} from '@mysten/sui/bcs'
import {normalizeStructTag} from '@mysten/sui/utils'
import {observeCharge} from './charge.mjs'
import {committee,vote} from './quorum.mjs'
import {room} from '../../protocol/messages.mjs'
import {depositId} from '../../protocol/deposits.mjs'
import {quoteCredits} from '../../protocol/credits.mjs'

const reserve=bcs.struct('Reserve',{id:bcs.Address,vault:bcs.Address,deposit:bcs.Address,
  wallet:bcs.Address,quantity:bcs.u64(),funds:bcs.u64()})
const domain='issuance/v1'
const check=ok=>{if(!ok) throw Error('Invalid issuance proof')}
const asAddress=s=>'0x'+Buffer.from(bs58.decode(s)).toString('hex')
function fields(p,c) {
  return [p.chainId,p.programId,p.mint,p.solanaVault,p.version,String(p.unitPrice),
    p.walChainId,p.walPackage,p.walVaultId,p.walCoinType,String(p.walPerCredit),
    c.txSignature,c.instructionIndex,c.payer,c.requestId,c.wallet,c.amount,c.reserveId,c.fundingId]
}

// Sign only after independent verification of both chains. Each reserve is
// immutable and includes the deposit digest, beneficiary and exact WAL balance.
export async function attest({connection,sui,policy:p,privateKey},{txSignature,instructionIndex,reserveId}) {
  const r=await observeCharge(connection,p,txSignature,instructionIndex)
  const {quantity,requiredWal}=quoteCredits(p,r.netTokens)
  check((await sui.core.getChainIdentifier()).chainIdentifier===p.walChainId)
  const {object:o}=await sui.core.getObject({objectId:reserveId,include:{content:true,previousTransaction:true}})
  check(o.owner.$kind==='Immutable' && o.objectId===reserveId && o.previousTransaction &&
    normalizeStructTag(o.type)===normalizeStructTag(p.walPackage+'::vault::Reserve<'+p.walCoinType+'>'))
  const lock=reserve.parse(o.content)
  check(lock.id===reserveId && lock.vault===p.walVaultId && lock.deposit==='0x'+r.grant &&
    lock.wallet===asAddress(r.wallet) && BigInt(lock.quantity)===quantity && BigInt(lock.funds)===requiredWal)
  const claim={txSignature,instructionIndex,payer:r.payer,requestId:r.requestId,wallet:r.wallet,
    amount:String(r.netTokens),reserveId,fundingId:o.previousTransaction}
  return {claim,vote:vote(privateKey,domain,fields(p,claim))}
}

export function issuancePorts(policy,publicKeys) {
  const p=Object.freeze({...policy}), group=committee(publicKeys)
  function decode(proof) {
    const {claim:c,votes}=structuredClone(proof)
    check(group.verify(domain,fields(p,c),votes) && typeof c.amount==='string' && /^[1-9]\d{0,19}$/.test(c.amount))
    const identity={chainId:p.chainId,programId:p.programId,txSignature:c.txSignature,
      instructionIndex:c.instructionIndex,innerInstructionIndex:null}
    const grant=depositId(identity),netTokens=BigInt(c.amount)
    const {requiredWal}=quoteCredits(p,netTokens)
    const shared={room,version:p.version,wallet:c.wallet,grant}
    const receipt={...shared,...identity,mint:p.mint,payer:c.payer,requestId:c.requestId,netTokens,finalized:true}
    const lock={...shared,depositId:grant,id:c.reserveId,chainId:p.walChainId,vaultId:p.walVaultId,
      coinType:p.walCoinType,fundingId:c.fundingId,lockedWal:requiredWal,finalized:true,state:'locked',irrevocable:true}
    const funding={id:c.fundingId,depositId:grant,grant,wallet:c.wallet,amount:requiredWal,final:true,reserveProof:proof}
    return {receipt,funding,lock}
  }
  return Object.freeze({validVote:(claim,v)=>group.verifyVote(domain,fields(p,claim),v),finalizedDeposit:proof=>decode(proof).receipt,settledWal:proof=>decode(proof).funding,
    verifiedWalReserve:proof=>decode(proof).lock})
}

