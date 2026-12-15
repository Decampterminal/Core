# Experimental payments and public chat storage

**For development and testing only. Do not send real funds.** The current [Move vault](sui/sources/vault.move) freezes every `Reserve` object. It has no way to withdraw those funds or spend them on storage.

The payment worker runs separately from the free desktop app, private chat history and widgets. Paid chat is disabled in the desktop release.

## Run the local checks

Use Node.js 24 from the repository root.

```sh
npm ci
npm --prefix contracts ci --ignore-scripts
npm run check:contracts
npm run check:protocol
```

The lockfile uses a scoped `jayson` override for Solana web3.js and a patched `ws` for ethers. [The offline RPC test](tests/rpc-client.test.mjs) checks request IDs and both success and error responses. Recheck these overrides when updating the SDKs.

Run `cargo test` in [solana](solana) and `sui move test` in [sui](sui) with the Sui CLI. Before deployment, build the Solana program for SBF, run it on a test ledger and review all authorities.

## Follow a payment

1. **Open the ledger.** Call `openPaidRoom({policy, validators, shards, database, ports})` in [runtime/payments.mjs](runtime/payments.mjs). Extend the [protocol policy](../protocol/README.md) with `solanaVault` and `walPackage`. Set `chainId` to the Solana genesis hash and `walChainId` to the Sui chain identifier. Configure the operator, vault addresses, mint, package, WAL coin type and unit price from a trusted source.
2. **Submit the top-up.** Pass `pay({ledger, policy, connection, input, submit})` the payer, source SPL account, beneficiary wallet, a 32-byte `requestId` encoded as lowercase hex and a `bigint` amount in base units (`netTokens`). Save the request ID before submission and reuse it on retries. After wallet review, `submit` signs and sends the charge instruction and returns `txSignature` and `instructionIndex`.
3. **Settle the transfer.** Create a `paymentWorker` with the [bridge settings](BRIDGE.md), `ledger`, `validators` and `observers`. Call `await worker.run({txSignature, instructionIndex})`. The worker stops at the configured attempt limit. If a response is lost, resume with the same database and identifiers. Query the existing transfer before taking any further action.
4. **Verify the reserve.** Each validator calls `attest({connection, sui, policy, privateKey}, target)` through its own RPC endpoints. The `observers` array contains functions that relay these calls. Each validator keeps its private key on its own node. Validators check the Solana signer, instruction and program-derived address, then verify the immutable Sui object's type, vault, deposit digest, beneficiary, quantity and balance. The committee needs at least four registered Ed25519 keys and signatures from more than two thirds of them. This design trusts the validators and provides no light-client proof.
5. **Archive an ordered batch.** Connect the [ordering service](ORDER.md) and [public archive worker](STORAGE.md). Supply separate registration and payout proof adapters to [the vault model](../protocol/vault.mjs). Start archival only after verifying registration.

## Verification limits

The original local checks passed 250 existing tests, 13 additional Node.js tests, one Rust input validation test and four Move tests. They used local substitutes for external chain responses. Live transfers, operator wallet policies, bridge settlement lookups, networked consensus, production storage, renewals and rewards still need independent verification.
