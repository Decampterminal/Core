import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { walrus } from '../runtime/walrus.mjs'

const payload = Buffer.from([0, 1, 255])
const blobId = 'M4hsZGQ1oCktdzegB6HnI6Mi28S2nqOPHxK-W7_4BUk'
async function setup(t) {
  const state = { puts: 0, data: payload, result: { newlyCreated: { blobObject: {
    blobId, size: 3, certifiedEpoch: 10, storage: { endEpoch: 15 }, deletable: false
  } } } }
  const server = createServer(async (req, res) => {
    if (req.method === 'PUT') {
      state.puts++
      assert.equal(req.url, '/v1/blobs?permanent=true&epochs=5')
      assert.equal(req.headers.authorization, 'Bearer test')
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      assert.deepEqual(Buffer.concat(chunks), payload)
      res.writeHead(state.status ?? 200).end(JSON.stringify(state.result))
    } else {
      assert.equal(req.url, '/v1/blobs/' + blobId)
      assert.equal(req.headers.authorization, undefined)
      res.end(state.data)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  return { state, ...walrus({ publisher: url, aggregator: url, token: 'test', epochs: 5 }) }
}

test('new upload, early skip, renewal and replay', async t => {
  const { upload, renew, state } = await setup(t)
  const saved = await upload(payload, 10)
  assert.equal(saved.blobId, blobId)
  assert.equal(await renew(saved, 13), saved)
  assert.equal(state.puts, 1)
  state.result = { alreadyCertified: { blobId, endEpoch: 19 } }
  const updated = await renew(saved, 14)
  assert.equal(updated.endEpoch, 19)
  assert.equal(await renew(updated, 14), updated)
  assert.equal(state.puts, 2)
})

test('reject corrupt read and backup before renewal', async t => {
  const { upload, renew, state } = await setup(t)
  const saved = await upload(payload, 10)
  state.data = Buffer.from('bad')
  await assert.rejects(renew(saved, 14), /Content mismatch/)
  await assert.rejects(renew(saved, 15, state.data), /Backup mismatch/)
  assert.equal(state.puts, 1)
})

test('reject unverified or insufficient storage', async t => {
  const { upload, state } = await setup(t)
  state.result.newlyCreated.blobObject.deletable = true
  await assert.rejects(upload(payload, 10), /Invalid certification/)
  state.result = { alreadyCertified: { blobId, endEpoch: 14 } }
  await assert.rejects(upload(payload, 10), /Short retention/)
  state.status = 503
  await assert.rejects(upload(payload, 10), /HTTP 503/)
  assert.equal(state.puts, 3)
})

