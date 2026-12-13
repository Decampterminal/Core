import assert from 'node:assert/strict'
import { Interface, ZeroAddress, ZeroHash, getAddress, id } from 'ethers'

// Public interface subset from https://montramarkets.xyz/docs/abis/
// Pinned here so that changes to a web page cannot change the calls we make.
const choiceType = '(address quote,uint8 epoch,uint8 shape,uint8 tier,uint8 window,int24 openTick,uint24 slackTicks,bytes32 ext)'
const paramsType = '(string name,string symbol,string metadataURI,(string logo,string description,(string telegram,string twitter,string discord,string website,string extra) socials) profile,uint256 configId,uint256 supply,bytes32 salt,address[] feeRecipients,uint16[] feeShares,uint256 firstBuyAmount,uint256 firstBuyMinOut,(uint256 deadline,uint8 v,bytes32 r,bytes32 s) permit)'
export const abi = new Interface([
  'function get(bytes32) view returns(address)',
  'function launchEnabled() view returns(bool)',
  'function launchFee() view returns(uint256)',
  'function terms() view returns(address)',
  'function poolManager() view returns(address)',
  'function factory() view returns(address)',
  'function EPOCH() view returns(uint8)',
  'function predictToken(address sender,bytes32 salt,uint8 shapeId) view returns(address)',
  'function menuOf(address) view returns((uint16 menuId,int24 openTick,int24 centreTick,uint40 movedAt,uint8 status,uint8 railId,uint128 pushFloor) q,(uint8 shapeId,uint64 supplyMinCoins,uint64 supplyMaxCoins,uint32 tierMask,uint32 windowMask,bool exists) m,(address,bool,uint32,uint16,int24,uint32,uint24,uint24,bool) s,(uint24 totalFeePips,uint24 totalFeeMinPips,uint24 protocolFeePips,uint24 lpFeePips,bool exists)[] offeredTiers,uint8[] tierIds,(uint24,uint32,bool)[],uint8[],bool plain)',
  'function preview('+choiceType+',uint256,address,address[]) view returns((uint256 moduleSetId,address quote,uint256 baseSupply,int24 tickSpacing,int24 startTick,uint24 graduationTicks,uint24 lpLineTicks,uint24 totalFeePips,uint24 totalFeeMinPips,uint24 protocolFeePips,uint24 lpFeePips,uint24 earlyBuyFeeStartPips,uint32 earlyBuyFeeWindow,address liquidityPolicy,bool liquiditySealed,uint32 streamDuration,uint16 pushBountyBps,uint128 pushFloor,bool enabled,bool exists) cfg,int24 startTick,(int24 tickLower,int24 tickUpper,uint128 liquidity) seed)',
  'function launchWith('+paramsType+','+choiceType+') payable returns(address,bytes32)',
  'function launch('+paramsType+') payable returns(address,bytes32)',
  'error IncorrectValue()', 'error ConfigDisabled()', 'error ChoiceMismatch()',
  'error SupplyNotWholeCoins(uint256)', 'error SupplyOutOfRange(uint256)',
  'error OpeningMoved(int24)', 'error WrongEpoch(uint8)'
])
export const registry = getAddress('0xf1e2fa75422f889e565f3142bdbf60b28dce2aa7')
export const pinnedFactory = getAddress('0x38d3ef3a06d18fa3286fb5deafe611be725fcd15')
export const sender = getAddress('0x' + id('montra public read only dry run, no account').slice(-40))
export const supply = 10n ** 27n
export const permitted = new Set(['eth_chainId','eth_blockNumber','eth_getCode','eth_gasPrice','eth_call','eth_estimateGas'])
export function selectTerms(menu, epoch) {
  const i = menu.offeredTiers.findIndex(t => t.exists && t.totalFeePips === 10000n && t.totalFeeMinPips === 10000n)
  assert(menu.plain && menu.m.exists && i >= 0 && menu.tierIds[i] !== undefined, 'HYPE 1% without anti-snipe unavailable')
  assert(menu.m.supplyMinCoins <= supply / 10n**18n && menu.m.supplyMaxCoins >= supply / 10n**18n,'Supply outside terms')
  return {quote:ZeroAddress,epoch,shape:menu.m.shapeId,tier:menu.tierIds[i],window:0n,
    openTick:menu.q.openTick,slackTicks:200n,ext:ZeroHash}
}
export function fixture() {
  // Never send unpublished branding, user addresses or keys to public RPC services.
  const mock = 'ipfs://bafkrei' + 'a'.repeat(52)
  return {name:'Terminal Test',symbol:'DRYRUN',metadataURI:mock,
    profile:{logo:mock,description:'Read only simulation of a local desktop terminal with widgets and a global trading room.',
      socials:{telegram:'',twitter:'',discord:'',website:'',extra:''}},
    configId:0n,supply,salt:id('terminal integration rehearsal v1'),feeRecipients:[],feeShares:[],
    firstBuyAmount:0n,firstBuyMinOut:0n,permit:{deadline:0n,v:0,r:ZeroHash,s:ZeroHash}}
}
export function guard(method) {
  if (!permitted.has(method)) throw Error('Only read-only RPC methods are allowed')
}
