import {createPublicKey} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {hash, messageId} from '../../protocol/messages.mjs'
import {committee, vote} from './quorum.mjs'

const domain = 'order-and-store/v1'
const fields = (scope,index,parent,id,signature) => [scope,index,parent,id,hash(signature)]
function clean({kind,wallet,grant,slot,value,signature,retryKey,body}) {
  return Object.freeze({kind,wallet,grant,slot,value,signature,retryKey,body})
}

export function orderCommittee(publicKeys,networkId) {
  if (typeof networkId !== 'string' || !networkId.trim()) throw Error('Missing network ID')
  const voters = committee(publicKeys)
  const ids = publicKeys.map(k=>k.export({format:'jwk'}).x).sort()
  const scope = hash(JSON.stringify([networkId,ids]))
  function verifyOrder(proof,index,id,parent,signature) {
    return typeof signature==='string' && proof?.index===index && proof.parent===parent &&
      proof.id===id && voters.verify(domain,fields(scope,index,parent,id,signature),proof.votes)
  }

  // Any peer may collect. A broken endpoint must not delay a valid supermajority.
  async function collect(ledger,input,peers,timeoutMs=5000) {
    const event = clean(input)
    const p = ledger.proposal(event)
    if (typeof p==='string') throw Error('Already committed')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs<1 || timeoutMs>2147483647 ||
        !Array.isArray(peers) || peers.length<voters.threshold) throw Error('Insufficient peers or bad timeout')
    const payload = fields(scope,p.index,p.parent,p.id,event.signature)
    const votes = new Map()
    const controller = new AbortController()
    let timer
    try {
      return await new Promise((resolve,reject)=>{
        let remaining = peers.length
        const unavailable = ()=>reject(Error('Order quorum unavailable'))
        timer = setTimeout(unavailable,timeoutMs)
        for (const peer of peers) {
          Promise.resolve().then(()=>peer.propose(event,controller.signal)).then(reply=>{
            const v = {key:reply.key,signature:reply.signature}
            if (voters.verifyVote(domain,payload,v)) votes.set(v.key,v)
            if (votes.size===voters.threshold) resolve({...p,votes:[...votes.values()]})
          }).catch(()=>{}).finally(()=>{
            if (votes.size + --remaining < voters.threshold) unavailable()
          })
        }
      })
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  }
  return Object.freeze({scope,verifyOrder,collect,threshold:voters.threshold,includes:key=>ids.includes(key)})
}

// Use a separate persistent database per validator and a matching paid-room journal.
// A vote lock remains even when a different, certified proposal wins the position.
export function openOrderNode({database,privateKey,ledger,group}) {
  const key = createPublicKey(privateKey).export({format:'jwk'}).x
  if (!group.includes(key) || !database || database===':memory:') throw Error('Invalid order node configuration')
  const db = new DatabaseSync(database)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function propose(input) {
    const event = clean(input)
    const p = ledger.proposal(event)
    if (typeof p==='string') throw Error('Already committed')
    const payload = fields(group.scope,p.index,p.parent,p.id,event.signature)
    const digest = hash(JSON.stringify(payload))
    transaction(()=>{
      if (db.prepare('SELECT 1 FROM ordered WHERE seq>=?').get(p.index)) throw Error('Stale order node')
      db.prepare('INSERT OR IGNORE INTO locks VALUES(?,?,?)').run(p.index,digest,JSON.stringify(event))
      const lock = db.prepare('SELECT digest FROM locks WHERE seq=?').get(p.index)
      if (lock.digest!==digest) throw Error('Conflicting order vote')
    })
    return vote(privateKey,domain,payload)
  }

  function finish(row) {
    const event = JSON.parse(row.event), proof = JSON.parse(row.proof)
    const expected = hash(JSON.stringify([proof.parent,proof.index,proof.id]))
    if (!group.verifyOrder(proof,row.seq,messageId(event),proof.parent,event.signature)) throw Error('Invalid certificate')
    if (ledger.position===row.seq-1 && ledger.orderHead===proof.parent) ledger.accept(event,proof)
    if (ledger.position!==row.seq || ledger.orderHead!==expected) throw Error('Ledger mismatch')
    transaction(()=>{
      if (event.kind==='delete') {
        const old = db.prepare('SELECT event FROM ordered WHERE id=?').get(event.value)
        if (old) db.prepare('UPDATE ordered SET event=? WHERE id=?')
          .run(JSON.stringify({...JSON.parse(old.event),body:null}),event.value)
      }
      db.prepare('UPDATE locks SET event=NULL WHERE seq=?').run(row.seq)
      db.prepare('UPDATE ordered SET done=1 WHERE seq=?').run(row.seq)
    })
    return proof.id
  }

  function commit(input,certificate) {
    const event = clean(input)
    const {index,parent,id,votes} = structuredClone(certificate) ?? {}
    const proof = {index,parent,id,votes:Array.isArray(votes) ? votes.map(v=>({key:v?.key,signature:v?.signature})) : []}
    const p = ledger.proposal(event)
    if (typeof p==='string') return p
    if (!group.verifyOrder(proof,p.index,p.id,p.parent,event.signature)) throw Error('Invalid certificate')
    // Persist before crossing the SQLite boundary into the room journal.
    const row = transaction(()=>{
      db.prepare('INSERT OR IGNORE INTO ordered VALUES(?,?,?,?,0)')
        .run(p.index,p.id,JSON.stringify(event),JSON.stringify(proof))
      const saved = db.prepare('SELECT * FROM ordered WHERE seq=?').get(p.index)
      if (saved.id!==p.id) throw Error('Conflicting commit')
      return saved
    })
    return finish(row)
  }

  try {
    db.exec(`PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), key TEXT, scope TEXT);
      CREATE TABLE IF NOT EXISTS locks(seq INTEGER PRIMARY KEY,digest TEXT NOT NULL,event TEXT);
      CREATE TABLE IF NOT EXISTS ordered(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,event TEXT,proof TEXT,done INTEGER);`)
    db.prepare('INSERT OR IGNORE INTO identity VALUES(1,?,?)').run(key,group.scope)
    const identity = db.prepare('SELECT * FROM identity').get()
    if (identity.key!==key || identity.scope!==group.scope) throw Error('Order identity mismatch')
    for (const row of db.prepare('SELECT * FROM ordered WHERE done=0 ORDER BY seq').all()) finish(row)
    const latest = db.prepare('SELECT * FROM ordered ORDER BY seq DESC LIMIT 1').get()
    if (latest && (ledger.position!==latest.seq ||
        ledger.orderHead!==hash(JSON.stringify([JSON.parse(latest.proof).parent,latest.seq,latest.id]))))
      throw Error('Stale order journal')
  } catch (error) {
    db.close()
    throw error
  }
  return Object.freeze({propose,commit,close:()=>db.close(),
    pending() {
      if (db.prepare('SELECT 1 FROM ordered WHERE done=0').get()) throw Error('Recovery required')
      const row = db.prepare('SELECT event FROM locks WHERE seq=?').get(ledger.position+1)
      return row?.event ? JSON.parse(row.event) : null
    },
    read(index) {
      if (db.prepare('SELECT 1 FROM ordered WHERE done=0').get()) throw Error('Recovery required')
      const row = db.prepare('SELECT * FROM ordered WHERE seq=?').get(index)
      return row ? {event:JSON.parse(row.event),proof:JSON.parse(row.proof)} : null
    }})
}
