# Montra launch rehearsal

This package reads Elysium state and simulates a token launch with a fixed dummy identity. It contains no signer, private key, user address, upload or broadcast step. Run it separately from the settlement worker.

```sh
npm ci --ignore-scripts
npm test
npm run simulate
```

The dependency overrides update `ws` for ethers and `tmp` for solc. The compiler stays at 0.8.30 to match [Probe.sol](Probe.sol).

Use Node.js 24. The six local tests run offline once dependencies are installed. The simulation reads the public Elysium RPC and pins state calls to a single block. It prints a JSON report to stdout and writes diagnostics to stderr. Gas price is a current quote, separate from the pinned simulation state.

- Check chain 99901, resolve the factory from the registry and compare it with the pinned factory. Verify the terms book points back to the factory.
- Read the native HYPE menu and select the fixed 1% tier without an early-buy window. Stop if the offer is unavailable or the platform launch fee has changed from zero.
- Preview the seed for 1 billion requested tokens at 18 decimals, predict the address and compare it to the address returned by `launchWith`. The caller is synthetic, first buy is zero and fee routing uses the creator default. Metadata and logo URIs are placeholders.
- Require the old launch call, a fractional supply and a wrong epoch to fail with their respective errors. RPC failures do not count as expected reverts.
- Compile [Probe.sol](Probe.sol) locally and run its constructor in a second destinationless `eth_call`. This temporary caller can inspect the token before simulated state is discarded. The two callers have distinct addresses. No contract is deployed.
- Recompute the one-sided HYPE pool deposit from the preview ticks and liquidity, and reconcile the residual burn, creator, factory and pool manager balances. Fail on any discrepancy.

If any check fails, review the current [migration guide](https://montramarkets.xyz/docs/launch-with), [factory interface](https://montramarkets.xyz/docs/abis/LaunchFactory.json), [terms interface](https://montramarkets.xyz/docs/abis/LaunchTerms.json) and [contract reference](https://montramarkets.xyz/docs/reference). The independent rounding check covers native HYPE as currency zero with a single position, following the [amount-one calculation](https://github.com/Uniswap/v4-core/blob/main/src/libraries/SqrtPriceMath.sol). It does not generalize to other quote assets.

This exercise is a test of the Montra factory. It neither credits a room nor validates a live Elysium-to-Sui settlement path. A final wallet, real metadata and current terms require a separate simulation before launch.
