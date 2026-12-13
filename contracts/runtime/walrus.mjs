import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

function epoch(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid epoch')
  return n
}

function endpoint(base, path) {
  const url = new URL(base)
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
    throw Error('Invalid endpoint')
  url.pathname = url.pathname.replace(/\/$/, '') + '/v1/blobs' + path
  return url
}

const maxBytes = 1000 * 8192

async function bounded(res, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > limit) throw Error('Oversized response')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

function digest(data) {
  return createHash('sha256').update(data).digest('hex')
}

function validate(record) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(record.blobId) ||
      !/^[0-9a-f]{64}$/.test(record.sha256) || !epoch(record.endEpoch))
    throw Error('Invalid receipt')
}

export function walrus({ publisher, aggregator, token, epochs, renewBefore = 1 }) {
  if (!epoch(renewBefore) || epoch(epochs) <= renewBefore)
    throw Error('Invalid renewal window')
  const target = endpoint(publisher, '')
  endpoint(aggregator, '')
  target.searchParams.set('permanent', 'true')
  target.searchParams.set('epochs', String(epochs))

  async function read(record) {
    validate(record)
    for (let i = 0; ; i++) {
      const res = await fetch(endpoint(aggregator, '/' + record.blobId), {
        redirect: 'error', signal: AbortSignal.timeout(30000)
      })
      if (res.status === 404 && i < 4) {
        await res.body?.cancel()
        await delay(300 * 2 ** i)
        continue
      }
      if (!res.ok) throw Error('Aggregator HTTP ' + res.status)
      const data = await bounded(res, maxBytes)
      if (digest(data) !== record.sha256) throw Error('Content mismatch')
      return data
    }
  }

  async function upload(bytes, currentEpoch) {
    const minimum = epoch(epoch(currentEpoch) + epochs)
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxBytes) throw Error('Expected nonempty bytes')
    const body = Buffer.from(bytes)
    const headers = { 'content-type': 'application/octet-stream' }
    if (token) headers.authorization = 'Bearer ' + token
    const res = await fetch(target, { method: 'PUT', headers, body,
      redirect: 'error', signal: AbortSignal.timeout(120000) })
    if (!res.ok) throw Error('Publisher HTTP ' + res.status)
    const result = JSON.parse((await bounded(res, 65536)).toString('utf8'))
    const obj = result.newlyCreated?.blobObject
    const old = result.alreadyCertified
    if (!!obj === !!old || (obj && (obj.deletable !== false ||
        obj.size !== body.length || epoch(obj.certifiedEpoch) >= obj.storage.endEpoch)))
      throw Error('Invalid certification')
    const record = { blobId: (obj ?? old).blobId,
      endEpoch: obj ? obj.storage.endEpoch : old.endEpoch, sha256: digest(body) }
    validate(record)
    if (obj?.id && /^0x[0-9a-f]{64}$/.test(obj.id)) record.objectId = obj.id
    if (record.endEpoch < minimum) throw Error('Short retention')
    await read(record)
    return record
  }

  async function renew(record, currentEpoch, backup) {
    validate(record)
    if (record.endEpoch - epoch(currentEpoch) > renewBefore) return record
    const bytes = backup == null ? await read(record) : Buffer.from(backup)
    if (digest(bytes) !== record.sha256) throw Error('Backup mismatch')
    const next = await upload(bytes, currentEpoch)
    if (next.blobId !== record.blobId) throw Error('Blob ID changed')
    return next
  }
  return Object.freeze({ upload, read, renew, epochs, renewBefore })
}
