import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { AbiCoder, encodeBytes32String, formatEther, ZeroAddress, ZeroHash } from 'ethers'
import {seedAccounting} from './accounting.mjs'
import solc from 'solc'
import {abi, guard, fixture, pinnedFactory, registry, sender, selectTerms, supply} from './config.mjs'

const url = 'https://rpc.elysium.kinetiq.xyz'
let nonce = 0
async function rpc(method, params=[]) {
  guard(method)
  const id = ++nonce
  for(let i=0; i<4; i++){
    await delay(i === 0 ? 320 : 2000*i)
    const response = await fetch(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id,method,params}),signal:AbortSignal.timeout(20000)})
    if(response.status === 429 || response.status === 503) continue
    if(!response.ok) throw Error('RPC HTTP '+response.status)
    const msg = await response.json()
    assert.equal(msg.id,id)
    if (msg.error) {
      if(msg.error.code===-32005 || /too many|rate limit/i.test(msg.error.message)) continue
      const data = msg.error.data
      const reason = typeof data==='string' && /^0x[0-9a-f]{8}/i.test(data) ? abi.parseError(data)?.name : undefined
      throw Object.assign(new Error(reason || JSON.stringify(msg.error).slice(0,300)), {reason})
    }
    assert.notEqual(msg.result,undefined)
    return msg.result
  }
  throw Error('RPC busy. Retry later.')
}

const chain = Number(await rpc('eth_chainId'))
assert.equal(chain,99901)
const block = await rpc('eth_blockNumber')
const code = to => rpc('eth_getCode',[to,block])
const call = tx => rpc('eth_call',[tx,block])
async function read(to, name, args=[]) {
  const data = abi.encodeFunctionData(name,args)
  const result = abi.decodeFunctionResult(name,await call({to,data}))
  return result.length===1 ? result[0] : result
}
const factory = await read(registry,'get',[encodeBytes32String('factory')])
assert.equal(factory,pinnedFactory,'Check Montra registry before continuing')
assert.notEqual(await code(factory),'0x')
const book = await read(factory,'terms')
assert.notEqual(book,ZeroAddress)
assert.equal(await read(book,'factory'),factory)
assert.equal(await read(factory,'launchEnabled'),true)
const fee = await read(factory,'launchFee')
assert.equal(fee,0n,'Review platform fee change')
const manager = await read(factory,'poolManager')
assert.notEqual(manager,ZeroAddress)
const epoch = await read(book,'EPOCH')
const menu = await read(book,'menuOf',[ZeroAddress])
const choice = selectTerms(menu,epoch)
const params = fixture()
const {cfg,seed} = await read(book,'preview',[choice,supply,sender,[]])
assert.equal(cfg.quote,ZeroAddress)
assert.equal(cfg.totalFeePips,10000n)
assert.equal(cfg.totalFeeMinPips,10000n)
assert.equal(cfg.earlyBuyFeeWindow,0n)
assert(seed.liquidity > 0n && seed.tickUpper>seed.tickLower)
const predicted = await read(book,'predictToken',[sender,params.salt,choice.shape])
assert.notEqual(predicted,ZeroAddress)
assert.equal(await code(predicted),'0x')
const tx = {from:sender,to:factory,value:'0x0',data:abi.encodeFunctionData('launchWith',[params,choice])}
assert.equal(tx.data.slice(0,10),'0x668119a3')
const [token,pool] = abi.decodeFunctionResult('launchWith',await call(tx))
assert.equal(token,predicted)
assert.notEqual(pool,ZeroHash)
assert.equal(await code(predicted),'0x')
console.error('launchWith and predicted address verified, block',Number(block))
const gas = BigInt(await rpc('eth_estimateGas',[tx,block]))
const gasPrice = BigInt(await rpc('eth_gasPrice'))
assert(gas > 0n && gasPrice > 0n)

const rejected=[]
async function expectRevert(data,reason) {
  await assert.rejects(call({...tx,data}),e=>e.reason===reason)
  rejected.push(reason)
}
await expectRevert(abi.encodeFunctionData('launch',[params]),'ConfigDisabled')
await expectRevert(abi.encodeFunctionData('launchWith',[{...params,supply:supply+1n},choice]),'SupplyNotWholeCoins')
await expectRevert(abi.encodeFunctionData('launchWith',[params,{...choice,epoch:(epoch+1n)%256n}]),'WrongEpoch')
console.error('expected reverts verified',rejected.join(', '))

const content = readFileSync(new URL('Probe.sol',import.meta.url),'utf8')
const input = {language:'Solidity',sources:{'Probe.sol':{content}},
  settings:{viaIR:true,evmVersion:'shanghai',optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['evm.bytecode.object']}}}}
const compiled = JSON.parse(solc.compile(JSON.stringify(input)))
assert(!compiled.errors?.some(e=>e.severity==='error'),compiled.errors?.[0].formattedMessage)
const coder = AbiCoder.defaultAbiCoder()
const args = coder.encode(['address','bytes','address'],[factory,tx.data,manager])
const init='0x'+compiled.contracts['Probe.sol'].Probe.evm.bytecode.object+args.slice(2)
const state = await call({from:sender,data:init,value:'0x0'})
const [tempToken,tempPool,name,symbol,total,decimals,creator,pooled,dead,zero,retained] = coder.decode(
  ['address','bytes32','string','string','uint256','uint8','uint256','uint256','uint256','uint256','uint256'],state)
assert.notEqual(tempToken,ZeroAddress)
assert.notEqual(tempPool,ZeroHash)
assert.equal(name,params.name)
assert.equal(symbol,params.symbol)
const {deposited,burned} = seedAccounting(seed,supply)
assert.equal(total,deposited)
assert.equal(total+burned,supply)
assert.equal(decimals,18n)
assert.equal(creator,0n)

assert.equal(pooled,total)
assert.equal(dead,0n)
assert.equal(zero+retained,0n)
assert.equal(await code(tempToken),'0x')

const report={checkedUtc:new Date().toISOString(),chain,block:Number(block),registry,factory,book,manager,
  method:'launchWith',selector:tx.data.slice(0,10),identity:'dry run fixture only',choice,firstBuyHype:'0',
  platformFeeHype:formatEther(fee),tradeFeePips:cfg.totalFeePips,earlyBuyFeeWindow:cfg.earlyBuyFeeWindow,
  predictedAddressMatched:true,poolReturned:true,preexistingCode:false,
  seed:{tickLower:seed.tickLower,tickUpper:seed.tickUpper,liquidity:seed.liquidity,expectedDeposited:deposited},
  constructorProbe:{name,symbol,initialSupply:supply,burned,totalSupply:total,decimals,creatorBalance:creator,poolManagerBalance:pooled,deadAddressBalance:dead,factoryBalance:retained},
  rejected,gasUnits:gas,gasPriceWei:gasPrice,illustrativeGasHype:formatEther(gas*gasPrice),
  signed:false,broadcast:false,publishedMetadata:false}
console.log(JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2))
