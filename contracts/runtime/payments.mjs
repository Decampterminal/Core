import {setTimeout as delay} from 'node:timers/promises'
import {chargeInstruction,observeCharge} from './charge.mjs'
import {openBridge} from './bridge.mjs'
import {issuancePorts} from './issuance.mjs'
import {committee} from './quorum.mjs'
import {depositId} from '../../protocol/deposits.mjs'
import {createSolanaRoom} from '../../protocol/solana-wallet.mjs'
import {orderCommittee} from './order.mjs'
import {rs2} from './archive.mjs'

export function openPaidRoom({policy,validators,shards,ports={},database,expectedHead}) {
  const group=orderCommittee(validators,JSON.stringify([policy.chainId,policy.programId,policy.version,
    policy.walChainId,policy.walVaultId]))
  const app=createSolanaRoom(policy,{...ports,...issuancePorts(policy,validators),
    verifyOrder:group.verifyOrder,encodeBlobId:rs2(shards)},{database,expectedHead})
  return {...app,group}
}

// Pass the instruction to the payer's wallet. The returned signature is a lookup
// key only. Never derive credit from the wallet or the swap provider response.
export async function pay({ledger,policy,connection,input,submit}) {
  const ix=chargeInstruction(policy,input)
  if (await connection.getGenesisHash()!==policy.chainId) throw Error('Wrong Solana chain')
  let transaction
  const payment=await ledger.payOnce(input,async()=>{transaction=await submit(ix)})
  return {payment,transaction}
}

export function paymentWorker({ledger,validators,observers,...options}) {
  const {connection,policy}=options
  const verifyDeposit=({txSignature,instructionIndex})=>observeCharge(connection,policy,txSignature,instructionIndex)
  const bridge=openBridge({...options,verifyDeposit})
  const ports=issuancePorts(policy,validators)
  const {threshold}=committee(validators)
  async function advance(input) {
    const ref={txSignature:input.txSignature,instructionIndex:input.instructionIndex}
    const job=await bridge.advance(ref)
    if (job.phase!=='locked') return job
    const target=Object.freeze({...ref,reserveId:job.reserveId})
    const controller=new AbortController()
    const timeout=new Promise(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}))
    const timer=setTimeout(()=>controller.abort(),10000)
    const replies=await Promise.allSettled(observers.map(fn=>Promise.race([
      Promise.resolve().then(()=>fn(target,controller.signal)),timeout])))
    clearTimeout(timer)
    controller.abort()
    const groups=new Map()
    for(const {value} of replies) {
      if (!value?.claim || !value.vote) continue
      const {claim,vote}=value
      if (claim.txSignature!==ref.txSignature || claim.instructionIndex!==ref.instructionIndex ||
          claim.reserveId!==job.reserveId || claim.fundingId!==job.lockDigest) continue
      try {if(!ports.validVote(claim,vote)) continue} catch {continue}
      const k=JSON.stringify(claim,Object.keys(claim).sort())
      if(!groups.has(k)) groups.set(k,{claim,votes:[]})
      const proof=groups.get(k)
      if(!proof.votes.some(v=>v.key===vote.key)) proof.votes.push(vote)
    }
    for (const proof of groups.values()) {
      if (proof.votes.length<threshold) continue
      let receipt
      try {receipt=ports.finalizedDeposit(proof)} catch {continue}
      if(depositId(receipt)!==job.depositId) continue
      return {phase:'credited',grant:ledger.activate(proof,proof),proof}
    }
    throw Error('Issuance quorum unavailable')
  }
  async function run(input,{interval=5000,attempts=60,signal}={}) {
    if (!Number.isSafeInteger(attempts)||attempts<1||!Number.isSafeInteger(interval)||interval<100||interval>2147483647)
      throw Error('Invalid polling limits')
    for(let i=0;i<attempts;i++) {
      signal?.throwIfAborted()
      const job=await advance(input)
      if (['credited','refunded'].includes(job.phase)||i===attempts-1) return job
      await delay(interval,undefined,{signal})
    }
  }
  return Object.freeze({advance,run,status:bridge.status,close:bridge.close})
}

