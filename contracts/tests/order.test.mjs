import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createRoom,messageId} from '../../protocol/room.mjs'
import {fixture} from '../../protocol/tests/fixture.mjs'
import {openOrderNode,orderCommittee} from '../runtime/order.mjs'

function network(t) {
  const root = mkdtempSync(join(tmpdir(),'order-'))
  const members = Array.from({length:4},()=>generateKeyPairSync('ed25519'))
  const keys = members.map(k=>k.publicKey)
  const group = orderCommittee(keys,'test')
  const source = fixture()
  const peers = [], rooms = []
  function start(i) {
    const ledger = createRoom(source.policy,{...source.ports,verifyOrder:group.verifyOrder},
      {database:join(root,'ledger-'+i+'.sqlite')})
    ledger.activate(...source.payment('a',3n))
    rooms[i] = ledger
    peers[i] = openOrderNode({database:join(root,'votes-'+i+'.sqlite'),
      privateKey:members[i].privateKey,ledger,group})
  }
  function stop(i) { peers[i].close(); rooms[i].close() }
  members.forEach((_,i)=>start(i))
  t.after(()=>{
    members.forEach((_,i)=>stop(i))
    source.ledger.close()
    rmSync(root,{recursive:true,force:true})
  })
  return {peers,rooms,group,keys,make:source.make,restart(i){stop(i); start(i)}}
}

test('three nodes finalize despite a hung fourth, replay the journal and redact a deletion', async t=>{
  const {peers,rooms,group,make,restart} = network(t)
  const event = make('a',0)
  const proof = await group.collect(rooms[0],event,[...peers.slice(0,3),{propose:()=>new Promise(()=>{})}])
  assert.equal(proof.votes.length,3)
  for (const peer of peers) assert.equal(peer.commit(event,proof),messageId(event))
  restart(3)
  assert.equal(peers[3].read(1).event.body,event.body)
  const del = make('a',0,messageId(event),'delete')
  const next = await group.collect(rooms[0],del,peers)
  for (const peer of peers) peer.commit(del,next)
  restart(0)
  for (const [i,peer] of peers.entries()) {
    assert.equal(peer.read(1).event.body,null)
    assert.equal(peer.read(2).event.kind,'delete')
    assert.equal(rooms[i].position,2)
    assert.equal(rooms[i].balance('a'),2n)
  }
})

test('durable lock rejects a split vote and permits catching up to another certified result', async t=>{
  const {peers,rooms,group,make,restart} = network(t)
  const a = make('a',0), b = make('a',1)
  const vote = peers[0].propose(a)
  restart(0)
  assert.deepEqual(peers[0].propose(a),vote)
  assert.throws(()=>peers[0].propose(b),/Conflicting order vote/)
  assert.equal(peers[0].read(1),null)
  const proof = await group.collect(rooms[0],b,peers)
  peers[0].commit(b,proof)
  assert.equal(peers[0].read(1).event.body,b.body)
})

test('no fake storage flags, repeated votes, invalid authors or cross-network replay', async t=>{
  const {peers,rooms,group,keys,make} = network(t)
  const event = make('a',0)
  assert.throws(()=>peers[0].propose({...event,body:'wrong'}),/invalid body/)
  await assert.rejects(group.collect(rooms[0],event,[peers[0],peers[0],peers[1],{propose:()=>({})}]),/quorum/)
  const proof = await group.collect(rooms[0],event,peers)
  const args = [1,messageId(event),rooms[0].orderHead,event.signature]
  assert.equal(group.verifyOrder(proof,...args),true)
  assert.equal(orderCommittee(keys,'other').verifyOrder(proof,...args),false)
  assert.equal(group.verifyOrder(proof,1,args[1],args[2],'changed'),false)
  assert.throws(()=>rooms[0].accept(event,{...proof,votes:[proof.votes[0],...proof.votes.slice(0,2)]}),/missing order/)
  assert.throws(()=>peers[0].commit(event,{...proof,parent:'fake',stored:true,quorum:true}),/Invalid certificate/)
  assert.equal(rooms[0].balance('a'),3n)
})

test('prepared commit survives interruption before journal append', async t=>{
  const {peers,rooms,group,make,restart} = network(t)
  const event = make('a',0)
  const proof = await group.collect(rooms[0],event,peers)
  assert.equal(peers[0].pending().body,event.body)
  rooms[0].accept = ()=>{throw Error('simulated crash')}
  assert.throws(()=>peers[0].commit(event,proof),/simulated crash/)
  assert.throws(()=>peers[0].read(1),/Recovery required/)
  restart(0)
  assert.equal(peers[0].pending(),null)
  assert.equal(peers[0].read(1).event.body,event.body)
  assert.equal(rooms[0].balance('a'),2n)
})
