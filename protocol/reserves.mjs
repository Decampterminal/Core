// The bridge settlement and the vault's exclusive allocation are separate facts.
// Both adapters verify finalized evidence. Neither performs a payment on replay.
import {createHash} from "node:crypto";
import {validId} from "./wallets.mjs";
import {requiredReserve} from "./credits.mjs";

const check=(ok,message)=>{if (!ok) throw Error(message);};
const amount=n=>typeof n==="bigint" && n>=0n && n<=0xffffffffffffffffn;
const objectId=s=>typeof s==="string" && /^0x(?!0{64}$)[0-9a-f]{64}$/.test(s);
const walType="::wal::WAL";

export function coversBatch({maxWrite,reward,walPerCredit},size) {
  return amount(maxWrite) && maxWrite>0n && amount(reward) && amount(walPerCredit) &&
    maxWrite+reward<=walPerCredit*BigInt(size);
}

export function reservePolicy(policy,size) {
  const {walChainId:chainId,walVaultId:vaultId,walCoinType:coinType}=policy;
  check(coversBatch(policy,size) && validId(chainId) && objectId(vaultId) && validId(coinType) &&
    coinType.endsWith(walType) && objectId(coinType.slice(0,-walType.length)),"unsafe WAL policy");
  return Object.freeze({chainId,vaultId,coinType});
}

export function reserveRequirement(destination,receipt,depositId,quantity,walPerCredit) {
  const {room,version,wallet,grant}=receipt;
  const requiredWal=requiredReserve(quantity,walPerCredit);
  return Object.freeze({...destination,room,version,wallet,grant,depositId,quantity,requiredWal});
}

export function verifyReserve(ports,fundingProof,requirement,prior) {
  const {chainId,vaultId,coinType,room,version,wallet,grant,depositId,requiredWal}=requirement;
  check(fundingProof!=null && typeof ports.settledWal==="function","unfunded: missing WAL settlement");
  const f={...ports.settledWal(fundingProof)};
  check(f.final===true && validId(f.id) && f.grant===grant && f.wallet===wallet &&
    f.depositId===depositId && amount(f.amount) && f.amount>=requiredWal,"unfunded");
  if (prior) check(prior.funding===f.id && prior.settledWal===f.amount,"funding conflict");
  check(f.reserveProof!=null && typeof ports.verifiedWalReserve==="function","unfunded: missing WAL reserve proof");
  const lock={...ports.verifiedWalReserve(f.reserveProof)};
  check(lock.finalized===true && lock.state==="locked" && lock.irrevocable===true &&
    objectId(lock.id) && lock.id!==vaultId && lock.chainId===chainId && lock.vaultId===vaultId &&
    lock.coinType===coinType &&
    lock.room===room && lock.version===version && lock.wallet===wallet && lock.grant===grant &&
    lock.depositId===depositId && lock.fundingId===f.id,"unfunded: invalid WAL reserve");
  check(amount(lock.lockedWal) && requiredWal<=lock.lockedWal && lock.lockedWal<=f.amount,
    "unfunded: insufficient or inconsistent WAL reserve");
  const reserve=Object.freeze({...requirement,funding:f.id,settledWal:f.amount,lockId:lock.id,lockedWal:lock.lockedWal});
  if (prior) check(prior.lockId===reserve.lockId && prior.lockedWal===reserve.lockedWal,"WAL reserve conflict");
  return reserve;
}

// Bind the adapter's normalized result even if the journal only stores an opaque proof handle.
export function reserveDigest(reserve) {
  const {chainId,vaultId,coinType,room,version,wallet,grant,depositId,quantity,requiredWal,
    funding,settledWal,lockId,lockedWal}=reserve;
  const fields=["afterbell/wal-reserve/v1",chainId,vaultId,coinType,room,version,wallet,grant,depositId,
    String(quantity),String(requiredWal),funding,String(settledWal),lockId,String(lockedWal)];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}
