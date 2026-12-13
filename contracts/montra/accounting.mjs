import assert from 'node:assert/strict'

// HYPE is the native asset (currency0). The new ERC-20 is currency1.
// Independently price the initial one-sided position, without floating point.
function sqrtX96(tick){
  assert(tick >= -887272n && tick <= 887272n)
  const scale = 1n<<384n
  let multiplier = tick < 0n ? scale*10000n/10001n : scale*10001n/10000n
  let t = tick < 0n ? -tick : tick
  let r = scale
  while (t>0n) {
    if (t%2n) r = r*multiplier/scale
    multiplier = multiplier*multiplier/scale
    t >>= 1n
  }
  const squared = r >> 192n
  let x = 1n << 160n
  while (true) {
    const y = (x+squared/x)/2n
    if (y>=x) return x*x===squared ? x : x+1n
    x=y
  }
}

export function seedAccounting(seed, requested) {
  const {tickLower,tickUpper,liquidity} = seed
  assert(tickLower < tickUpper && liquidity > 0n && requested > 0n)
  const q96 = 1n<<96n
  const width = sqrtX96(tickUpper)-sqrtX96(tickLower)
  assert.equal(liquidity,requested*q96/width,'Unexpected quoted seed liquidity')
  const deposited = (liquidity*width + q96-1n)/q96
  assert(deposited>0n && deposited<=requested)
  return {deposited,burned:requested-deposited}
}
