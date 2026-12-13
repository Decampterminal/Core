import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ZeroAddress } from 'ethers'
import { abi, fixture, guard, selectTerms, supply } from './config.mjs'
import { seedAccounting } from './accounting.mjs'

const menu = {plain:true,m:{exists:true,shapeId:0n,supplyMinCoins:1n,supplyMaxCoins:10n**12n},
  q:{openTick:166400n},tierIds:[3n,0n],offeredTiers:[
    {totalFeePips:20000n,totalFeeMinPips:20000n,exists:true},
    {totalFeePips:10000n,totalFeeMinPips:10000n,exists:true}]}
test('current choice encodes the correct selector and reads tier IDs from the menu',()=>{
  const terms = selectTerms(menu,0n)
  const encoded = abi.encodeFunctionData('launchWith',[fixture(),terms])
  assert.equal(encoded.slice(0,10),'0x668119a3')
  const [p,c] = abi.decodeFunctionData('launchWith',encoded)
  assert.equal(c.tier,0n)
  assert.equal(c.quote,ZeroAddress)
  assert.equal(c.window,0n)
  assert.equal(c.openTick,menu.q.openTick)
  assert.equal(p.firstBuyAmount,0n)
  assert.equal(p.configId,0n)
  assert.equal(p.supply,10n**27n)
  assert.equal(p.feeRecipients.length+p.feeShares.length,0)
})
test('no silent fallback if the exact fee tier or plain window disappears',()=>{
  assert.throws(()=>selectTerms({...menu,plain:false},0n))
  assert.throws(()=>selectTerms({...menu,offeredTiers:menu.offeredTiers.slice(0,1)},0n))
})
test('the supply must fit the current offer',()=>{
  assert.throws(()=>selectTerms({...menu,m:{...menu.m,supplyMaxCoins:999999999n}},0n))
})
test('RPC allowlist rejects write, signature and unknown methods',()=>{
  for(const name of ['eth_sendTransaction','eth_sendRawTransaction','eth_sign','personal_sign','debug_traceCall','other']) assert.throws(()=>guard(name))
  assert.doesNotThrow(()=>guard('eth_call'))
})
const seed = {tickLower:-887200n,tickUpper:166400n,liquidity:243697214427893426913638n}
test('HYPE seed and burn at Elysium block 23965346 reconcile to the last base unit',()=>{
  const {deposited,burned} = seedAccounting(seed,supply)
  assert.equal(deposited,999999999999999999999999548n)
  assert.equal(burned,452n)
  assert.equal(deposited+burned,supply)
})
test('mismatched seed and invalid tick ranges are rejected',()=>{
  assert.throws(()=>seedAccounting({...seed,liquidity:seed.liquidity-1n},supply))
  assert.throws(()=>seedAccounting({...seed,tickUpper:seed.tickLower},supply))
  assert.throws(()=>seedAccounting({...seed,tickUpper:887273n},supply))
})
