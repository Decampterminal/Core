import {PublicKey,TransactionInstruction,SystemProgram} from '@solana/web3.js'
import bs58 from 'bs58'
import {quoteCredits} from '../../protocol/credits.mjs'
import {depositId} from '../../protocol/deposits.mjs'
import {room} from '../../protocol/messages.mjs'

const spl=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const key=x=>new PublicKey(x)
const requireOk=(ok,msg)=>{if (!ok) throw Error(msg)}

export function chargeInstruction(policy,{payer,source,requestId,wallet,netTokens}) {
  quoteCredits(policy,netTokens)
  requireOk(typeof requestId==='string' && /^[a-f0-9]{64}$/.test(requestId) && BigInt('0x'+requestId)>0n,'Invalid request ID')
  requireOk(!key(wallet).equals(PublicKey.default) && !key(source).equals(key(policy.solanaVault)),'Invalid accounts')
  const data=Buffer.alloc(81)
  data[0]=1
  Buffer.from(requestId,'hex').copy(data,1)
  key(wallet).toBuffer().copy(data,33)
  data.writeBigUInt64LE(netTokens,65)
  data.writeBigUInt64LE(netTokens,73)
  const programId=key(policy.programId)
  const [receipt]=PublicKey.findProgramAddressSync([Buffer.from('charge'),key(payer).toBuffer(),data.subarray(1,33)],programId)
  const keys=[payer,source,policy.mint,policy.solanaVault,receipt,spl,SystemProgram.programId]
    .map((address,i)=>({pubkey:key(address),isSigner:i===0,isWritable:[0,1,3,4].includes(i)}))
  return new TransactionInstruction({programId,keys,data})
}

// Each observer reads its own trusted finalized RPC. Never accept a caller's finalized flag.
export async function observeCharge(connection,policy,txSignature,instructionIndex) {
  const identity={chainId:policy.chainId,programId:policy.programId,txSignature,instructionIndex,innerInstructionIndex:null}
  const grant=depositId(identity)
  requireOk(await connection.getGenesisHash()===policy.chainId,'Wrong Solana chain')
  const tx=await connection.getParsedTransaction(txSignature,{commitment:'finalized',maxSupportedTransactionVersion:0})
  requireOk(tx?.meta?.err===null && tx.transaction.signatures[0]===txSignature,'Unconfirmed deposit')
  const message=tx.transaction.message, ix=message.instructions[instructionIndex]
  requireOk(ix?.programId.equals(key(policy.programId)) && ix.accounts?.length===7,'Wrong charge instruction')
  const [payer,source,mint,vault,receipt]=ix.accounts
  requireOk(message.accountKeys.some(k=>k.signer && k.pubkey.equals(payer)),'Missing payer')
  const bytes=Buffer.from(bs58.decode(ix.data))
  requireOk(bytes.length===81,'Invalid charge bytes')
  const input={payer:payer.toBase58(),source:source.toBase58(),wallet:bs58.encode(bytes.subarray(33,65)),
    requestId:bytes.subarray(1,33).toString('hex'),netTokens:bytes.readBigUInt64LE(65)}
  const expected=chargeInstruction(policy,input)
  requireOk(expected.data.equals(bytes) && expected.keys.every((k,i)=>k.pubkey.equals(ix.accounts[i])),'Wrong mint, vault or receipt')
  const account=await connection.getAccountInfo(receipt,{commitment:'finalized',minContextSlot:tx.slot})
  requireOk(account?.owner.equals(expected.programId) && account.data.equals(Buffer.concat([
    bytes,payer.toBuffer(),mint.toBuffer(),vault.toBuffer()])),'Missing charge PDA')
  return Object.freeze({...identity,room,grant,version:policy.version,mint:policy.mint,
    payer:input.payer,wallet:input.wallet,requestId:input.requestId,netTokens:input.netTokens,finalized:true})
}
