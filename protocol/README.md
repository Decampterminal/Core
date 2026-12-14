# Afterbell serverless chat protocol

This directory models a public room where one credit pays for one confirmed post. The ledger verifies signed messages, accounts for the WAL backing each credit and groups posts into batches of 1,000 for archival. The host app handles wallet access, signing, payments and proof verification. Widgets display selected prices and clocks. Installing or removing a widget cannot change chat history or payment permissions.

| Component | Scope |
| --- | --- |
| Desktop app | Free global chat, local signing keys, SQLite, direct peer sync, charts, quotes and widgets |
| Paid room model | Solana wallet sign-in, credit issuance, one-use tickets, a signing queue, safe retries, deletion before registration, SQLite recovery, batch settlement and history |
| [Chain integration](../contracts/README.md) | Development versions of the Solana program, Sui Move vault, bridge, ordering and Walrus archive workers |

**The local model moves no real funds.** The browser preview starts with 997 simulated posts and 128 credits. A paid room has its own ID and starts with zero posts and zero credits. The app never uploads private history to it automatically. Production use still requires independent checks of settlement, consensus, temporary storage, Walrus certification and vault spending.

## Credit issuance and spending

Run `npm run demo:credits` from the repository root with Node.js 24. It shows one wallet's ledger from a simulated deposit through the last credit spent. The demo uses temporary keys and removes its temporary SQLite file on exit. Production token prices and WAL allocations remain unset.

| Event | Change in confirmed balance | Effect on tickets |
| --- | ---: | --- |
| Quote or issuance preview | 0 | No ticket or WAL allocation |
| Unconfirmed deposit, fractional credit or insufficient WAL | 0 | Issuance rejected |
| First verified deposit, settlement and reserve lock | +quantity | Issue one ticket per whole unit of credit to the beneficiary |
| Same deposit and proof | 0 | Return the existing receipt and keep spent tickets spent |
| Reserve a draft or queue a signed post | 0 | Hold one ticket. Cancel before signing to release it. |
| Confirm a new post after signature, body, storage and ordering checks | −1 | Spend one unique ticket belonging to the author |
| Retry the same post request | 0 | Return the original message ID. Reject a changed body. |
| Author deletes a post before upload registration | 0 | Increment the deletion count. Keep the spend and issue no refund. |

`ledger.creditRules` exposes the unit price, WAL per credit, posting and deletion costs, and refunds. Amounts and counts use `bigint`. Token and WAL amounts use their respective base units.

- `ledger.quoteCredits(netTokens)` calculates `quantity` and `requiredWal`.
- `ledger.previewActivation(receiptProof, fundingProof)` checks the deposit and WAL proofs. It reports whether the deposit was already processed, the expected `delta` and the resulting `balanceAfter`. `activate` checks the proofs again at issuance.
- `ledger.creditStatus(wallet)` returns `balance = charged - used` and `available = balance - reserved - queued`. The local queue counts unsigned reservations in `reserved` and signed posts awaiting confirmation in `queued`. Check connectivity and other devices separately. `canPost` only reports ticket availability.

With SQLite, totals change only after the ledger successfully saves the issuance or post.

## Preventing duplicate payments

Run `npm run demo:payments` with Node.js 24. It submits the same top-up request ten times, repeats a batch registration, loses a response after a reward payment and restarts twice. It uses temporary SQLite storage and simulated deposits and receipts.

| Operation | Identity | Retry behavior |
| --- | --- | --- |
| Top-up | Network, payment program, `payer` and `requestId` | Return `pending` or `credited` without submitting again. Reject changes to beneficiary or amount. |
| Issuance | Verified transfer position, payment request, WAL settlement and lock IDs | Return the existing grant. A new transaction for the same request cannot create a second grant. |
| Storage fee | Room, batch number, digest and registration object ID | Return the existing registration while in progress. Reject certified batches and objects already used by another batch. |
| Keeper reward | Batch digest, registration object, verified keeper, amount and unique payment ID | Record the request first. If the outcome is uncertain, look up its receipt. Return the original result after settlement. |

### Top-up requests and issuance

`await ledger.payOnce({payer, requestId, wallet, netTokens}, submit)` persists the first request before calling `submit(payment)` once. Reuse the original request ID for every retry. A different ID starts a separate payment. `wallet` receives the credits and `netTokens` is a positive `bigint` in base units.

`ledger.paymentStatus({payer, requestId})` returns `null` for an unknown request, `pending` for a recorded request and `credited` after issuance. The return value of `submit` cannot authorize issuance. Once both proofs are available, call `ledger.activate(receiptProof, fundingProof)`. After a restart or lost response, check the same request ID and resume verification of the original deposit.

### Storage fees and keeper rewards

`ledger.vault.payment(number)` returns `null` before registration. After registration it reports the state, registration `fee`, planned `reward`, verified `paymentId` and total confirmed `paidWal` for the batch.

- `registered` means the ledger has confirmed the fee. `certify(number, proof)` checks the object, retention period and keeper before recording the payout request.
- `pending` means the payout needs confirmation. A repeated `certify` calls `rewardReceipt(digest)` to look up the existing payment. Submit a receipt you already have with `confirmReward(number, receipt)`.
- `settled` means the manifest and reward are final. Reopening the ledger preserves the keeper and amount. A zero reward skips the payout call.
- `unverified` marks legacy registrations without reward history. Check the original certification and payment evidence. The ledger never pays these again automatically.

**These guarantees apply to one ledger.** Reopen the same SQLite file after a restart or a competing write. Even a crash between recording a request and sending it leaves the request pending until evidence resolves it. Across devices and chains, the payment program and vault contract must enforce uniqueness independently.

## WAL vault settlement

Run `npm run demo:vault` with Node.js 24 to follow two wallets through top-ups, a deletion, registration of 1,000 posts, a lost payout response and SQLite recovery. The demo uses simulated proofs and moves no tokens or WAL.

`ledger.vault.summary()` reports local vault totals. `ledger.vault.settlement(number)` returns `null` before registration. For a registered batch it returns the budget, spending, fee and reward payment IDs, and `allocations` by wallet, grant and lock ID. Each ticket must match a confirmed, ordered and undeleted post that spent it.

| Field | Calculation |
| --- | --- |
| `pledgedWal` | Cumulative backing allocated to issued credits, equal to `lockedWal - excessLockedWal` at issuance |
| `allocatedWal` | Registered batches × 1,000 × WAL per ticket |
| `paidWal` | Verified storage fees (`storagePaidWal`) plus keeper rewards (`rewardPaidWal`) |
| `rewardReservedWal` | Rewards reserved from registration through confirmation, including uncertain payouts in `rewardPendingWal` |
| `balanceWal` | Pledged backing less confirmed spending. This must equal `unusedWal + awaitingUploadWal + deletedWal + rewardReservedWal + retainedWal`. |

Excess locks and reserves for deleted posts stay out of subsequent batches. Unspent batch funds cannot raise another batch's spending limit or trigger an automatic refund. These amounts are `bigint` values in base units. The ledger balance includes unresolved payouts, so check the on-chain balance separately.

The vault reads cumulative backing from `pledgedWal()` before requesting a quote, immediately before registration, when recording registration evidence and before requesting a new reward. `verifiedRegistration` must verify `finalized`, `digest`, `objectId`, `fee`, `minEpochs`, `chainId`, `vaultId`, `coinType` and `paymentId`. Fee and reward IDs must be distinct. When replaying a legacy record without a payment ID, keep `storagePaymentId` at `null` and restore the original fee once.

## Building and verifying batches

The room groups confirmed, undeleted messages from all wallets in order. Each must pass signature, ticket, storage and ordering checks. Drafts, unsigned reservations, deletion events and retries do not count. The first batch waits at 999 posts, becomes ready at 1,000 and leaves post 1,001 for the next batch.

| Call | Result |
| --- | --- |
| `ledger.batchStatus()` | Batch size (`pageSize`), fixed batches (`locked`), complete unregistered batches (`ready`), first candidate (`next`), remaining posts (`waiting`) and posts needed (`needed`) |
| `ledger.batch(number)` | Read-only `{header, bytes}` for a one-based batch number, or `undefined` until complete |
| `ledger.verifyBatch(number, candidate)` | Checks the candidate against the same position in the local ledger. Rejects stale batches, reordered bodies and inconsistent recomputed headers. |
| `readPage(header, bytes, expectedDigest, ports)` | Checks a trusted digest and all 1,000 rows. Returns read-only `rows` and the previous digest (`previous`). |
| `verifyBatchChain(batches, expectedDigest, ports)` | Accepts a chronological array starting at the first batch and verifies backward from the final digest. Rejects gaps, reordering, reused tickets or requests, and grants that change wallets. Returns batch count, message count and final digest. |

Obtain `expectedDigest` independently from a trusted ledger or verified manifest. A party that controls the header, body and reference digest can replace all three. An external batch alone cannot prove the original deposit or ticket issuance.

Each batch encodes its room ID, number, previous digest and rows as UTF-8 JSON. The first previous digest is `genesis`. The verifier accepts a string or `Uint8Array` and checks byte length, SHA-256, storage ID, JSON structure and every author signature. It checks again immediately before registration. A single failure prevents the batch from being returned, paid for or locked. A deletion before registration rebuilds the affected and subsequent candidates while preserving usage.

### Local example

Run these commands from the repository root with Node.js 24. The `generate` command writes two test public keys and a batch of 1,000 posts to a new file. It refuses to overwrite an existing file. Save the digest printed on the last line and substitute it for `TRUSTED_DIGEST` when verifying.

```sh
npm run demo:batches
npm run demo:batches -- generate example.json
npm run demo:batches -- verify example.json TRUSTED_DIGEST
```

The example uses temporary Ed25519 keys, synthetic messages and test storage identifiers. It never connects to a wallet or uploads to Walrus.

## End-to-end flow

```text
Fund the room with the launch token
  → Confirm the Solana deposit and settle the swap across chains
  → Verify the deposit's dedicated WAL reserve in the Sui vault
  → Issue unique posting tickets to the wallet
  → Reserve a ticket, sign the post, save it to SQLite and publish it to peers
  → Verify temporary storage and agreed ordering, then spend one ticket
  → Collect 1,000 undeleted posts across the room and rebuild after any deletion
  → Register the batch, pay the storage fee and lock the contents
  → Upload to Walrus, verify certification and settle the keeper reward
  → Read the latest 1,000 posts and page backward through earlier batches
```

### 1. Credit a deposit once

1. The Solana wallet reviews the token amount, chat address, ticket count, minimum swap output, fee cap, expiration and unique request ID before signing. The production Pump.fun token mint, Token Program and price remain undecided. Never identify a token by its name or ticker alone. Chat keys and widgets have no spending authority.
2. The charge program and verifier must check the room, version, allowed mint, decimals, owner, destination vault, net amount received and execution outcome. See [Solana token transfers](https://solana.com/developers/docs/tokens/basics/transfer-tokens) and [transactions](https://solana.com/developers/docs/core/transactions). Keep the payment pending until it is final.
3. Compute `depositId` from the verified transfer position. Changing the grant ID (`grant`) or chat address cannot credit the same deposit twice. Bind the signed request ID to the payer so that a new transaction signature for the same request cannot trigger another issuance.
4. The proposed flow swaps the launch token, moves value across chains and obtains WAL on Sui. The [development bridge](../contracts/BRIDGE.md) uses Mayan. Production routes and liquidity still need verification. Reject expired quotes and quotes outside the user's limits. Require evidence of both the source transfer and the corresponding WAL reserve. A single operator's API response or a transaction hash supplied by the client is insufficient.
5. Use integer base units. `quantity = netTokens / unitPrice` must be a positive integer, and settled WAL must cover `quantity × walPerCredit`. Block uneven deposits before submission. Consume each deposit and funding ID at most once.
6. Resume delayed settlement with the original deposit. Finalize a refund only after a verifiable cancellation permanently prevents issuance on the other chain. A timeout alone cannot authorize a refund. Production refund and bridge verification are still required.

#### Deposit deduplication

**Credit each finalized transfer once.** Multiple transfers in one transaction require separate request IDs and proofs. Replaying the same transfer through another RPC cannot restore used credits or tickets for deleted posts.

Pin the target network and program in `policy.chainId` and `policy.programId`. Program and payer addresses encode 32 bytes in Base58. The `ports.finalizedDeposit` adapter verifies chain evidence and returns `finalized: true`, `room`, `version`, `mint`, `wallet`, `grant` and `netTokens` together with the identifiers below. Reject failed, unconfirmed or ambiguous transfers.

| Verified fields | Meaning |
| --- | --- |
| `chainId`, `programId` | Network and program fixed by policy |
| `txSignature` | Base58 encoding of the [first Solana transaction signature](https://solana.com/developers/docs/core/transactions/transaction-structure) |
| `instructionIndex`, `innerInstructionIndex` | Zero-based outer instruction index and position in the [complete list of its inner instructions](https://solana.com/developers/docs/rpc/json-structures). Use explicit `null` for a direct outer transfer. Never omit the field or renumber a filtered list. |
| `payer`, `requestId` | Wallet that authorized the top-up and the unique string it signed. The beneficiary `wallet` can differ from the payer. |

[deposits.mjs](deposits.mjs) computes two room-wide unique keys by hashing UTF-8 JSON with SHA-256.

- Deposit ID — `["afterbell/solana-deposit/v1",chainId,programId,txSignature,instructionIndex,innerInstructionIndex]`
- Request key — `["afterbell/charge-request/v1",chainId,programId,payer,requestId]`

Settlement and vault allocation proofs must refer to the same deposit ID. Keep every verification adapter free of payment effects because recovery and retries call them again.

- `ledger.depositReceipt(receiptProof)` returns the existing issuance receipt or `null` for a new verified deposit. Conflicting or unverifiable deposits raise an error. This lookup does not reserve the deposit.
- `ledger.activate(receiptProof, fundingProof)` returns the original receipt for the same verified result. It rejects conflicts in transfer position, request, grant, beneficiary, quantity or funding. Retry the same deposit if backing is still pending or insufficient, or if persistence fails.
- SQLite commits the unique deposit and request keys in `room_deposits` together with the journal entry and head digest. If another writer wins, reopen the ledger and check its receipt. A legacy migration builds new indexes only after rechecking every transfer position, request and WAL link from the original proofs. Missing or conflicting data stops migration and preserves the original ledger.

These protections cover one ledger. Across independent devices and chains, the payment program and settlement contracts must check and record the same identifiers.

#### WAL reserve requirements

**Issue credits only when a verified allocation covers the full top-up.** The required amount is `quantity × walPerCredit`. Require `requiredWal ≤ lockedWal ≤ settledWal`. If two tickets need 20 units, a settlement of 30 with only 19 locked issues nothing. Locking 25 issues two tickets and adds 20 to pledged backing. The extra five units cannot back another deposit.

1. Pin the Sui network, vault and full WAL coin type in `policy.walChainId`, `policy.walVaultId` and `policy.walCoinType`. The model represents addresses and object IDs as `0x` followed by 64 lowercase hex digits. Use the full `<package>::wal::WAL` type and express WAL in FROST as a `bigint`. See the [Walrus client guide](https://docs.wal.app/docs/walrus-client/walrus-cli). Opening a room also checks `maxWrite + reward ≤ 1,000 × walPerCredit`.
2. `ledger.walRequirement(receiptProof)` verifies the deposit and returns `quantity`, `requiredWal`, the deposit ID and the target vault. The query allocates no funds and leaves the balance unchanged.
3. `ports.settledWal(fundingProof)` returns `{id, final: true, wallet, grant, depositId, amount, reserveProof}`. The separate `ports.verifiedWalReserve(reserveProof)` adapter checks the dedicated vault allocation. Both adapters are synchronous. A completion flag or the vault's total balance alone cannot establish the allocation.
4. `ledger.activate` compares the fields below and enforces uniqueness for the deposit, request, settlement and allocation IDs. Retry with the original deposit and corrected proofs if verification fails. `ledger.walReserve(wallet, grant)` reports `settledWal`, `lockedWal`, the required amount and the reserve object ID at issuance. It returns `null` for an unknown grant or different wallet.

| Reserve fields | Requirements |
| --- | --- |
| `finalized`, `state`, `irrevocable` | `true`, `"locked"` and `true` respectively. The allocation must be final and protected from arbitrary withdrawal. |
| `id`, `chainId`, `vaultId`, `coinType` | A unique allocation object on the configured chain, in the configured vault, with the expected coin type |
| `room`, `version`, `wallet`, `grant`, `depositId`, `fundingId` | Exact match for the room, quote version, beneficiary, grant, deposit and settlement |
| `lockedWal` | Amount dedicated to this top-up. Required, settled and locked amounts must all fit in positive unsigned 64-bit integers. |

SQLite enforces separate uniqueness constraints on the settlement and reserve object IDs in `room_wal_reserves`. It commits the journal, deposit index, allocation proof hash and head digest together. Recovery rechecks the original proof at issuance. A later vault balance cannot reconstruct an earlier allocation. If any legacy proof cannot be recovered, migration stops and preserves existing records.

The test vault and its proofs are local fixtures. Production requires independently verifiable Sui allocations, a contract limiting spending to authorized purposes and cross-chain proof verification.

### 2. Order posts and track balances

- Sign each new post as the JSON array `[room, kind, wallet, grant, slot, value, retryKey]`. Deletions and legacy posts omit the final field. For a post, `value` is the SHA-256 digest of its UTF-8 body. For a deletion, it is the original post ID. Hash the signing array with SHA-256 to obtain the post ID. Replaying an identical post on its ticket returns the same result. Reusing the ticket for different content fails.
- A wallet's balance is the total of its activated grants less the number of distinct spent `(grant, slot)` pairs. Track top-ups, credits issued, credits used, deletions and balance separately.
- Save the signed post locally and publish it to peers. Confirmation requires both a body storage receipt and proof of an agreed position. The model passes both to `verifyOrder`. A live consensus network remains outside the model.
- The proposed committee uses independent participants with economic collateral and a verifiable rotation history. For `3f + 1` validators, require `2f + 1` signatures on the same position, previous state, spend set and next state. Honest validators must never sign conflicting finalizations. Independent storage receipts include the message ID, body digest and retention deadline. Defer confirmation if participation falls below quorum. Membership, rotation, recovery and collateral rules remain open.
- Authors may delete posts until the vault registers their batch. A deletion keeps the ticket spent. Before registration, recovery depends on at least one surviving device or temporary replica.

#### Wallet sign-in and message signing

The [Solana wallet adapter](solana-wallet.mjs) uses the same Wallet Standard sign-in flow as the chat app. Run `npm ci` in the repository root and use Node.js 24. The host supplies the wallet and verified deposit, reserve and ordering proofs. The adapter never creates an external wallet when none is detected.

```js
import {createSolanaRoom} from "./solana-wallet.mjs";

const app = createSolanaRoom(policy, ports, {database: "wallet-room.sqlite"});
try {
  const session = await app.signIn(wallet, {publishAndWaitForProof});
  // Activate only with verified top-up proofs.
  app.ledger.activate(receiptProof, fundingProof);
  const requestId = crypto.randomUUID();
  const sent = await session.sendPost({requestId, body});
  // Delete only when the author explicitly requests it.
  if (deleteRequested) await session.deletePost({messageId: sent.messageId});
} finally {
  app.close();
}
```

- The login challenge binds `afterbell/public-room/paid/v2`, the wallet address, origin, a 32-byte nonce, issue time and expiration. Approve it within two minutes. Sessions expire after 30 minutes. Read the full address from `session.address` and sign out with `session.close()`.
- `session.sendPost` and `session.deletePost` use the signed-in address. A post signature covers the body digest, ticket and request key. A deletion signature covers the original post ID and ticket. The adapter checks the account before and after each request and verifies the exact signed bytes and Ed25519 signature. The session exposes no arbitrary text or transaction signing.
- A disconnect during signing stops publication. Sign in again with the same wallet and call `session.sendPost({requestId})` to resume. A saved signed event can be sent again after transport failure. Check the ledger for confirmation if the event was already published.
- Public keys and signatures use Base58. `app.history()`, `app.archivedHistory()` and SQLite replay verify each post independently. The in-memory cache holds up to 256 verified public keys. It never caches signature verification results.
- `npm run check:chat` tests this adapter with real Ed25519 signatures from test wallets and simulated deposit, WAL and ordering proofs. The desktop chat remains free.

#### Posting tickets

**Assign one `(grant, slot)` pair to each post.** The grant identifies a top-up backed by WAL. Slots start at zero within each grant. Two different grants may use the same slot number.

#### Retrying posts without double charges

**Create a new `requestId` only when composing a new post. Save it for retries.** If the same wallet signs the same request with another ticket, the ledger returns the first confirmed post ID without changing the balance, spend history, order or batch count. Reusing a request ID with a different body fails. Two separately composed posts with identical text each count once.

```js
const requestId = crypto.randomUUID();
const hooks = {signText, publishAndWaitForProof};
const receipt = await ledger.sendPost({wallet, requestId, body}, hooks);
```

- Within one ledger instance, concurrent calls to `sendPost` for the same request share a single signing and publication attempt. `signText` receives the text to sign. `publishAndWaitForProof` receives the signed event and returns confirmation evidence. Both hooks may be asynchronous.
- Find unfinished requests with `ledger.pendingPosts(wallet)`. After a timeout or restart, resume with `await ledger.sendPost({wallet, requestId}, hooks)`. The ledger reuses a saved signature or returns a confirmed result without republishing. Deleted posts stay `deleted`. To resume on another device, transfer the original request ID to that device.
- The raw request ID stays local. `postRequestKey(wallet, requestId)` computes the public `retryKey` as SHA-256 over the UTF-8 JSON bytes of `[room, "post-request/v1", wallet, requestId]`. The signature binds the ticket and key together. Re-signing can change the candidate ID, so use the final response's `messageId`.
- SQLite prevents duplicate spends for `(wallet, retry_key)`. When another ticket confirms first, the same transaction releases the remaining local reservation. Replay checks the key and spend history against the signed journal. A confirmed result survives loss of the queue. Isolated ledgers still need consensus to agree on a final order.
- Opening an older database migrates it while preserving signatures and post IDs. A legacy post without a retry key can be matched to an exact replay on its original ticket. A new signature on a different ticket cannot be linked to it. Every reader of the new signature and archive formats must use the updated verifier.

#### Separate signing and publication

To control when a post is signed and when it goes out to peers, call the individual steps of `sendPost`.

```js
import {signable} from "./room.mjs";

// Reuse the request ID saved when the author composed the post.
let job = ledger.preparePost({wallet, requestId, body});
if (job.state === "reserved") {
  const signature = await signText(signable(job.event));
  job = ledger.queuePost({wallet, requestId, body, signature});
}
if (job.state === "queued") {
  const orderProof = await publishAndWaitForProof(job.event);
  const id = ledger.accept(job.event, orderProof);
}
```

Supply the signing and publishing hooks in the host. Publish only after `queuePost` has verified and saved the signature. After a disconnect, use `ledger.pendingPosts(wallet)` or repeat `preparePost` with the original request ID.

| `ledger.postStatus(wallet, requestId)` | Ticket behavior |
| --- | --- |
| `reserved` | The ticket waits for a signature and is unavailable to other posts. Release an unsigned reservation with `ledger.cancelPost({wallet, requestId})`. |
| `queued` | The signed message is saved. Resend the same `event` if storage or ordering evidence is delayed. Keep the ticket reserved until the request resolves. |
| `confirmed` | Signature, body, storage and ordering checks passed. One credit was spent. A retry returns the original post ID. |
| `deleted` | The original ticket authorized deletion. No extra charge or refund applies. |
| `conflict` | Another device confirmed a different signed post on this ticket first. Stop local publication without spending a second ticket. |

Unknown requests return `null`. For a spent ticket, `ledger.ticketReceipt({wallet, grant, slot})` returns the original post ID, confirmation order (`position`) and deletion order (`deletedAt`). Unspent tickets and wallet mismatches return `null`.

A local reservation leaves the confirmed balance and public journal head unchanged. A wallet with two credits and two reservations still has a balance of two, with no tickets available for new posts.

Processes opening the same database share `room_outbox`. At confirmation SQLite writes the ticket and original post ID once to `room_ticket_spends` and clears the queued body and signature in the same transaction. If persistence fails, retry without a charge. Deletion preserves the spend record.

**The queue stores unconfirmed bodies in plain text.** Keep secrets out of posts. Devices with independent databases cannot see each other's reservations. An external adapter must verify the consensus proof that determines the final spend order.

#### Deletion before registration

Authors can delete a post until upload registration succeeds. Deletion costs nothing, works at a zero balance and leaves the original credit spent. The original wallet signs the ticket and post ID together. Confirmation requires valid signature, storage and ordering proofs.

```js
// Use the original message ID returned at confirmation.
const target = {wallet, messageId};
const status = ledger.prepareDelete(target);
if (status.state === "deletable") {
  const result = await ledger.deletePost(target, {signText, publishAndWaitForProof});
  // For a deleted post, result.deletedAt is the confirmed deletion position.
}
```

| State | Behavior |
| --- | --- |
| `deletable` | Registration has not completed. The batch may still register while a signature is pending. |
| `deleted` | Retrying the post or deletion leaves the post deleted and both usage counts unchanged. |
| `locked` | The batch is registered. Deletion is closed even while upload or certification is pending. Previously closed legacy batches stay locked. |

- **If deletion confirms first**, remove the post from the pending batch and clear the SQLite body. Reject the old registration candidate. Removing one of 1,000 posts leaves 999 waiting for the next post. Removing one of 1,001 posts leaves a complete batch in the original order. Recompute subsequent digests.
- **If registration confirms first**, lock just that batch. Reject even previously signed deletion requests for those rows. An excessive quote or failed registration leaves the posts deletable. If registration succeeded but its response was lost, recover the existing receipt.
- `ledger.awaitingUpload` counts all unregistered posts. `ledger.waiting` counts the remainder below a full batch. `ledger.latest` is the last complete batch number, including unregistered candidates. An unregistered `ledger.batch(n)` may change. Check `ledger.vault.register(certificate)` and upload only the batch matching the receipt header.
- The signature, body digest, spent ticket receipt and deletion record survive deletion. The ticket cannot be reused. The deletion entry in `walletHistory` records `delta: 0n`. Other people's copies cannot be recalled. Refresh the `snapshot` if a previous read containing a deleted row is rejected.
- Use `deletePost` for confirmed posts and `cancelPost` for unsigned drafts. Resolve a signed, queued post's confirmation status first.

#### Wallet credit queries

`activate` issues tickets after both the deposit and WAL allocation pass verification. `accept` spends one ticket after checking the post's signature, body, order and temporary storage receipt. For example, top up 10 credits and then five more. Post four messages and delete one. The totals are **15 issued, four spent, one deleted and 11 remaining**. Three posts remain eligible for archival.

| Call | Result |
| --- | --- |
| `ledger.walletStats(wallet)` | Number of payments (`topUps`), `netTokens`, cumulative `pledgedWal`, `charged`, `used`, `deleted` and `balance` |
| `ledger.creditStatus(wallet)` | Wallet totals plus `reserved`, `queued`, `available` and `canPost` |
| `ledger.balance(wallet)` | Current balance. Totals and balances are available without scanning the full history. |
| `ledger.grantStats(wallet, grant)` | WAL allocation ID and issued, spent, deleted and remaining counts for a top-up. Returns `null` for missing grants or another wallet's grant. |
| `ledger.nextTicket(wallet)` | Preview the next unreserved, unspent ticket, or `null` if none is available. Call `preparePost` to reserve it. |
| `ledger.walletHistory(wallet, {limit, before})` | Payments, posts and deletions, newest first, including `delta` and `balanceAfter`. The default page has 50 entries and the maximum is 100. Pass `nextBefore` as `before` until it is `null`. |

Use full, case-sensitive addresses. A valid address with no history returns zero totals and an empty list. Amounts and aggregate counts use `bigint`. Tokens and WAL use base units. Cumulative pledged backing excludes excess deposits. Check the current vault balance separately.

Payment history includes `depositId`, `grant` and `funding`. Post and deletion records include the original post ID and ticket. The history query omits message bodies and signatures.

#### SQLite recovery

`createRoom(policy, ports)` runs in memory by default. Supply a dedicated SQLite path per room and pricing policy to persist top-ups, posts and deletions. This example assumes that the caller has supplied verification adapters and public proofs.

```js
import {createRoom} from "./room.mjs";

const ledger = createRoom(policy, ports, {database: "paid-v2.sqlite", expectedHead});
try {
  const receipt = ledger.depositReceipt(receiptProof) ?? ledger.activate(receiptProof, fundingProof);
  const reserve = ledger.walReserve(wallet, receipt.grant);
  const pending = ledger.pendingPosts(wallet);
  const totals = ledger.walletStats(wallet);
  const recent = ledger.walletHistory(wallet, {limit: 20});
  // Resume unsigned reservations and signed queued posts separately.
} finally {
  ledger.close();
}
```

- Omit `expectedHead` when creating the file. If a separate trusted location holds `ledger.journalHead` from the latest commit, supply that value as `expectedHead` when reopening. **The database alone cannot detect a rollback of the entire file to an earlier consistent state.** This model omits an external consensus service to store and distribute checkpoints.
- On open, replay the journal from the first entry. Check deposits, reserves, signatures, ordering evidence and the hash chain while rebuilding totals. A failure prevents partial balances from being returned. Reopen a stale writer after a competing commit.
- SQLite keeps plain-text bodies in a separate column. Deletion clears the body and writes the deletion record atomically. Keep raw messages, private keys, credentials and other secrets out of public proofs. Proofs may contain JSON values that survive serialization and `bigint` values. The storage format reserves the key `$bigint`.
- All verification adapters are synchronous and must be able to recheck the original evidence after a restart. `verifySignature` and `verifyOrder` return `true` only on success. The latest 1,000 chat posts cannot reconstruct earlier deposits or tickets spent on deleted posts.

### 3. Register a batch and settle the reward

A [Sui transaction](https://docs.sui.io/develop/transactions/txn-overview) changes state through a signed call. The design lets an app or independent keeper submit that call once 1,000 posts are ready. It aims to allow any participant to do this without a company signing key. If everyone is offline, settlement waits for the next call.

| Stage | Checks and effects | Failure or retry |
| --- | --- | --- |
| `Funded` | Bind a deposit and Sui reserve to one grant. | Defer issuance for pending deposits, wrong assets or duplicate allocations. |
| `Ready` | Compute the room ID, batch number, previous header digest, count, byte length, SHA-256 digest and expected Walrus blob ID. | Rebuild the candidate after any confirmed deletion before registration. |
| `Registered` via `register` | Check the current batch, sequence, seal, budget and quote. Reserve storage with WAL, register the object and lock the batch on success. | Return the existing object on retry. Request a new quote if the price exceeds the cap. Resume uploads against the registered object. |
| `Pending` via `certify` | Verify the registered object's certification, retention period and keeper. Persist the pending payout in SQLite before dispatch. | Look up the existing receipt after a lost response. |
| `Certified` via `certify` or `confirmReward` | Verify the payout receipt and commit the manifest and amount together. | Reject a changed recipient, amount or object and any reused payment ID. Return the original result for a settled batch. |
| `Renewal` | Check authority and a separate budget, extend retention before expiration and verify the same bytes again. | The ledger does not implement renewal. Approval and funding must be in place to keep reporting availability after the original term. |

#### Registration and rewards

`reserveAndRegister(header, fee, minEpochs, record)` runs synchronously in the model. It must supply the registration proof to `record` exactly once and abort registration if persistence fails. `verifiedRegistration` checks the registered digest, object ID, fee and term. SQLite recovery rechecks the proof without requesting a new registration. A deployed system must establish the order of registrations and deletions across devices and look up registrations made while a client was offline.

`rewardOnce(digest, keeper, amount, objectId)` runs synchronously for the first payout request only. If its outcome is uncertain, `rewardReceipt(digest)` performs a read-only lookup. `verifiedReward(proof)` must return `finalized: true`, a unique `paymentId` and verified `chainId`, `vaultId`, `coinType`, `digest`, `objectId`, `keeper` and `amount`. Recovery checks the original certification time and verified result without dispatching another payment. `ledger.vault.paidWal` reports confirmed fees and rewards.

#### Storage checks

- [Walrus storage costs](https://docs.wal.app/docs/system-overview/storage-costs) depend on encoded size and retention time. Account for the registration fee separately from the later keeper reward. Require `maxWrite + reward ≤ 1,000 × walPerCredit`. Budget separately for SUI gas, swap and bridge fees, temporary replication and renewals. Test values are illustrative.
- [Verify Walrus certification](https://docs.wal.app/docs/walrus-client/verifying-availability) by checking the expected object ID, blob ID, size, certification status, protection against early deletion and minimum remaining term. Move code should use the public accessors of the pinned Walrus package. An HTTP success response alone cannot authorize a payout.
- To verify message order and payment eligibility, validators must recompute the actual Walrus blob ID and hashes from the same bytes and attest to the cumulative ticket spends and deletions. The model delegates this to `sealedHeader`. The local tests simulate verification and payments.
- Missing the certification deadline after registration can require a new object. Before spending again, require proof of expiration, closure of the previous job and a separate retry budget. Do not assume the original registration fee is recoverable.

### 4. Read recent and archived history

1. On a new device, open `archivedHistory` from the latest manifest verified on Sui. On an existing device, capture the manifest and locally retained, uncertified posts in one `snapshot`. Fold later arrivals into the next refresh.
2. Start with the latest unarchived posts and fill the page from earlier batches. The [Walrus object read endpoint](https://docs.wal.app/docs/http-api/reading-blobs) is `GET /v1/blobs/by-object-id/<OBJECT_ID>`. A production adapter must first recheck certification and expiration on Sui.
3. Check each header digest, previous link, length, byte hash, Walrus blob ID, row count and author signature. Reject any repeated ticket or wallet-scoped request key within or across pages. The body is a UTF-8 JSON array `[room, number, previous, rows]`. New rows contain `[wallet, grant, slot, body, signature, retryKey]`. Legacy rows omit the final field. Discard a failed page and retry at the same position through another source.
4. With three unarchived posts and two full batches, the pages contain the latest 1,000 posts, the previous 1,000 and then the earliest three. Keep registered but uncertified posts on the original device. A new device needs an online replica that can provide verifiable evidence for the unarchived portion.

## Run the tests

With Node.js 24, run the core ledger tests from this directory without installing external packages.

```sh
node --test tests/*.test.mjs
```

From the repository root, use `npm run check:protocol`. The optional wallet adapter tests require the root dependencies.

| Module | Responsibility |
| --- | --- |
| [payments.mjs](payments.mjs) | Top-up requests and retries |
| [credits.mjs](credits.mjs) | Issuance, required backing, balance changes and available credits |
| [room.mjs](room.mjs) | Proof verification and ledger commits |
| [batches.mjs](batches.mjs) | Pending rows, batch construction, signatures and digest chains |
| [reserves.mjs](reserves.mjs) | Reserve checks and issuance requirements |
| [vault.mjs](vault.mjs) | Registration, certification and settlement |
| [wallets.mjs](wallets.mjs) | Wallet totals and history |
| [messages.mjs](messages.mjs) and [outbox.mjs](outbox.mjs) | Signatures, ticket reservations and retries |
| [journal.mjs](journal.mjs) | SQLite persistence and recovery |

[tests/fixture.mjs](tests/fixture.mjs) generates two Ed25519 test accounts. Consensus, bridging, chain queries, Walrus encoding and payments use test doubles. These JavaScript modules cannot be deployed as on-chain contracts.

**Before accepting real payments**, verify the production mint and quote policy, independently verifiable transfer and refund proofs, validator and storage node membership, recovery of unarchived posts, actual Walrus fees and expiration behavior, and on-chain protection against duplicate payouts. Obtain an independent contract security review.
