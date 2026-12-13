import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fixture} from '../../protocol/tests/fixture.mjs'
import {walrus} from '../runtime/walrus.mjs'
import {openArchive, rs2} from '../runtime/archive.mjs'

test('RS2 metadata agrees with the WASM test vector', () => {
  assert.equal(rs2(10)('abc'), 'J0-cFCl8gpG-D-d6mz1jNGfls47wpAlwXsYeFgbC2e8')
  assert.throws(() => rs2(0), /shard/)
})

test('registered pages only, independent certification, read-only recovery and renewal', async t => {
  const model = fixture()
  const {ledger, ports, pay, fill, vault, calls} = model
  ports.encodeBlobId = rs2(10)
  pay('a',500n)
  pay('b',500n)
  fill(1000)
  const page = ledger.batch(1)
  const {blobId} = page.header
  let puts = 0, epoch = 10, type = 'deletable', bytes
  const server = createServer(async (req,res) => {
    if (req.method === 'PUT') {
      puts++
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      bytes = Buffer.concat(chunks)
      assert.equal(bytes.toString(), page.bytes)
      return res.end(JSON.stringify({alreadyCertified: {blobId,endEpoch:epoch+5}}))
    }
    assert.equal(req.url, '/v1/blobs/'+blobId)
    res.end(bytes)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const storage = walrus({publisher:base,aggregator:base,epochs:5})
  const dir = mkdtempSync(join(tmpdir(),'walrus-'))
  const database = join(dir,'jobs.sqlite')
  const client = {
    reset(){},
    async stakingState(){ return {epoch,n_shards:10} },
    async getVerifiedBlobStatus(query){
      assert.equal(query.blobId,blobId)
      return {type,isCertified:true,initialCertifiedEpoch:10,endEpoch:epoch+5}
    }
  }
  const open = () => openArchive({ledger,storage,client,database,network:'local',minEpochs:3})
  let archive = open()
  t.after(() => {
    server.close()
    archive.close()
    ledger.close()
    rmSync(dir,{recursive:true})
  })
  await assert.rejects(archive.store(1), /not been registered/)
  assert.equal(puts,0)
  vault.register(1)
  await assert.rejects(archive.store(1), /Pending permanent/)
  assert.equal(puts,1)
  assert.equal(archive.receipt(1),null)
  archive.close()
  archive = open()
  type='permanent'
  assert.equal((await archive.store(1)).endEpoch,15)
  assert.equal(puts,1)
  assert.equal(calls.payments,0)
  model.certify(1)
  assert.equal(calls.payments,1)
  epoch=13
  assert.deepEqual(await archive.sweep(),[])
  assert.equal(puts,1)
  epoch=14
  assert.equal((await archive.sweep())[0].receipt.endEpoch,19)
  assert.equal(archive.receipt(1).blobId,blobId)
  assert.equal(puts,2)
  assert.equal(calls.payments,1)
  assert.equal(calls.writes,1)
  const controller = new AbortController()
  client.stakingState = async () => { throw Error('epoch unavailable') }
  let notified = false
  await archive.run({signal:controller.signal, intervalMs:1000, onError(error){
    assert.match(error.message,/epoch unavailable/)
    notified = true
    controller.abort()
  }})
  assert.ok(notified)
  assert.equal(puts,2)
})
