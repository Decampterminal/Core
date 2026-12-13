import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { BlobEncoder } from '@mysten/walrus-wasm'
import { room } from '../../protocol/room.mjs'

const check = (ok, message) => { if (!ok) throw Error(message) }
const epoch = n => Number.isSafeInteger(n) && n >= 0

// Pin the shard count before opening or replaying the synchronous room journal.
export function rs2(numShards) {
  check(Number.isInteger(numShards) && numShards >= 4 && numShards <= 65535, 'Invalid shard count')
  return bytes => {
    const encoder = new BlobEncoder(numShards)
    try {
      const [id] = encoder.compute_metadata(Buffer.from(bytes))
      return Buffer.from(id).toString('base64url')
    } finally {
      encoder.free()
    }
  }
}

// This worker cannot register a draft, settle a reward or modify the room.
// Its receipts attest to storage of bytes, not ownership of a paid Sui object.
export function openArchive({ ledger, storage, client, database, network, minEpochs }) {
  check(typeof network === 'string' && network.length && epoch(minEpochs) && minEpochs > 0 &&
    minEpochs <= storage.epochs && storage.epochs > storage.renewBefore, 'Invalid archive policy')
  const db = new DatabaseSync(database)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS walrus_jobs (
      scope TEXT NOT NULL, number INTEGER NOT NULL, digest TEXT NOT NULL,
      pending_until INTEGER, end_epoch INTEGER, receipt TEXT,
      PRIMARY KEY(scope,number)
    ) STRICT;`)
  const scope = JSON.stringify([room, network])
  const row = number => db.prepare('SELECT * FROM walrus_jobs WHERE scope=? AND number=?').get(scope,number)
  function receipt(number) {
    const saved = row(number)
    return saved?.receipt ? JSON.parse(saved.receipt) : null
  }

  async function store(number) {
    client.reset()
    const { epoch: now, n_shards } = await client.stakingState()
    check(epoch(now) && epoch(now + storage.epochs), 'Invalid Walrus epoch')
    const anchor = ledger.vault.manifest(number) ?? ledger.vault.current?.header
    check(anchor && anchor.number === number && ledger.vault.payment(number)?.digest === anchor.digest,
      'Batch has not been registered')
    const saved = row(number)
    if (saved) {
      check(saved.digest === anchor.digest, 'Conflicting seal')
      if (saved.pending_until == null && saved.end_epoch - now > storage.renewBefore) return receipt(number)
    }

    // verifyBatch calls readPage with the room's own pinned digest and author keys.
    const page = ledger.batch(number)
    const { header } = ledger.verifyBatch(number, page)
    const { blobId, sha256, digest } = header
    check(digest === anchor.digest && rs2(n_shards)(page.bytes) === blobId, 'Unexpected RS2 batch')
    const bytes = Buffer.from(page.bytes)
    const minimum = saved?.pending_until ?? now + storage.epochs
    let uploaded
    if (saved?.pending_until == null) {
      // Compare-and-set before sending any bytes. An interrupted PUT has an
      // unknown cost. A restart may read its result but never silently repay.
      const changed = saved
        ? db.prepare(`UPDATE walrus_jobs SET pending_until=? WHERE scope=? AND number=?
            AND digest=? AND pending_until IS NULL AND end_epoch=?`)
          .run(minimum, scope, number, digest, saved.end_epoch)
        : db.prepare('INSERT OR IGNORE INTO walrus_jobs(scope,number,digest,pending_until) VALUES(?,?,?,?)')
          .run(scope, number, digest, minimum)
      check(changed.changes === 1, 'Archive already running')
      uploaded = saved
        ? await storage.renew(receipt(number), now, bytes)
        : await storage.upload(bytes, now)
      check(uploaded.blobId === blobId && uploaded.sha256 === sha256 && uploaded.endEpoch >= minimum,
        'Wrong publisher result')
    }

    // In particular, alreadyCertified alone does not prove non-deletability.
    const status = await client.getVerifiedBlobStatus({blobId, signal: AbortSignal.timeout(60000)})
    check(status.type === 'permanent' && status.isCertified === true &&
      epoch(status.initialCertifiedEpoch) && status.initialCertifiedEpoch <= now &&
      epoch(status.endEpoch) && status.endEpoch >= minimum && status.endEpoch >= now + minEpochs,
      'Pending permanent certification')
    const record = {number, digest, blobId, sha256, endEpoch: status.endEpoch,
      certifiedEpoch: status.initialCertifiedEpoch}
    if (uploaded?.objectId) record.objectId = uploaded.objectId
    if (!uploaded) check(bytes.equals(await storage.read(record)), 'Recovery byte mismatch')
    const done = db.prepare(`UPDATE walrus_jobs SET pending_until=NULL, end_epoch=?, receipt=?
      WHERE scope=? AND number=? AND digest=? AND pending_until=?`)
      .run(status.endEpoch, JSON.stringify(record), scope, number, digest, minimum)
    check(done.changes === 1, 'Archive state changed')
    return record
  }

  async function sweep() {
    client.reset()
    const {epoch: now} = await client.stakingState()
    check(epoch(now), 'Invalid Walrus epoch')
    const numbers = db.prepare('SELECT number FROM walrus_jobs WHERE scope=? AND (pending_until IS NOT NULL OR end_epoch<=?) ORDER BY end_epoch')
      .all(scope, now + storage.renewBefore).map(r => r.number)
    const next = ledger.vault.current?.header.number
    if (next && !numbers.includes(next)) numbers.push(next)
    const results = []
    for (const number of numbers) {
      try { results.push({number, receipt: await store(number)}) }
      catch (error) { results.push({number, error}) }
    }
    return results
  }

  // No overlapping sweeps. Shutdown waits for the currently dispatched write.
  async function run({signal, intervalMs, onError}) {
    check(signal instanceof AbortSignal && Number.isInteger(intervalMs) &&
      intervalMs >= 1000 && intervalMs <= 2147483647 && typeof onError === 'function',
      'Invalid worker options')
    while (!signal.aborted) {
      let outcomes
      try { outcomes = await sweep() }
      catch (error) { outcomes = [{error}] }
      for (const item of outcomes) if (item.error) await onError(item.error, item.number)
      try { await delay(intervalMs, undefined, {signal}) }
      catch (error) { if (!signal.aborted) throw error }
    }
  }

  return {store, sweep, run, receipt, close: () => db.close()}
}
