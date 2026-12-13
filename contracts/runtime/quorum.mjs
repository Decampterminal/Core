import {createPublicKey,sign,verify} from 'node:crypto'
import {room} from '../../protocol/messages.mjs'

function id(key) {
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') throw Error('Expected Ed25519 public key')
  return key.export({format:'jwk'}).x
}
const bytes = (domain,fields) => Buffer.from(JSON.stringify([room,'quorum/v1',domain,fields]))

export function vote(privateKey,domain,fields) {
  return {key:id(createPublicKey(privateKey)),
    signature:sign(null,bytes(domain,fields),privateKey).toString('base64url')}
}

export function committee(publicKeys) {
  const keys = new Map(publicKeys.map(k=>[id(k),k]))
  if (keys.size < 4 || keys.size !== publicKeys.length) throw Error('Need at least four distinct validators')
  const threshold = Math.floor(keys.size*2/3)+1
  function check(domain,fields,votes,min) {
    if (!Array.isArray(votes) || votes.length<min || votes.length>keys.size) return false
    const seen = new Set(), payload = bytes(domain,fields)
    for (const v of votes) {
      const key = keys.get(v?.key)
      if (!key || seen.has(v.key) || typeof v.signature!=='string' || v.signature.length!==86) return false
      const sig=Buffer.from(v.signature,'base64url')
      if (sig.toString('base64url')!==v.signature || !verify(null,payload,key,sig)) return false
      seen.add(v.key)
    }
    return true
  }
  return Object.freeze({threshold,
    verify:(domain,fields,votes)=>check(domain,fields,votes,threshold),
    verifyVote:(domain,fields,v)=>check(domain,fields,[v],1)})
}

