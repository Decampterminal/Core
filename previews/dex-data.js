import {tokens,parseCandles} from "./candles.js";
import {isKey} from "../chat-core/crypto.js";

export const gmgn="widget:gmgn:chart",jupiter="widget:jupiter:swap",raydium="widget:raydium:swap";
export const dexAreas=new Map([[gmgn,"GMGN chart"],[jupiter,"Jupiter swap"],[raydium,"Raydium swap"]]);
export const sol="So11111111111111111111111111111111111111112";
export const usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const coins=[{sym:"SOL",mint:sol,decimals:9},{sym:"USDC",mint:usdc,decimals:6},...tokens];
export const periods=new Map([["1m","1"],["5m","5"],["15m","15"],["1h","60"],["4h","240"],["1d","1D"]]);
export const chains=new Map([["sol","Solana"],["eth","Ethereum"],["bsc","BSC"]]);
export const validCA=(chain,value)=>typeof value==="string" && chains.has(chain) &&
  (chain==="sol"?isKey(value):/^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value));

export function contracts(text) {
  const found=new Set();
  for(const [value] of text.matchAll(/\b(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})\b/g)) {
    if(validCA("sol",value) || validCA("eth",value)) found.add(value);
    if(found.size===4) break;
  }
  return [...found];
}

export function chartSource(chain,address,period) {
  if(!validCA(chain,address) || !periods.has(period)) throw Error("Invalid chart");
  return "https://www.gmgn.cc/kline/"+chain+"/"+address+"?theme=dark&interval="+periods.get(period);
}

export function swapLink(provider,from,to) {
  if(!isKey(from) || !isKey(to) || from===to) return;
  if(provider===jupiter) return "https://jup.ag/swap/"+from+"-"+to;
  const rayMint=mint=>mint===sol?"sol":mint;
  if(provider===raydium) return "https://raydium.io/swap/?inputMint="+rayMint(from)+"&outputMint="+rayMint(to);
}

async function get(url,signal) {
  const response=await fetch(url,{signal,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
    cache:url.startsWith("https://api.geckoterminal.com/")?"default":"no-store"});
  if(response.status===429) throw Error("Rate limited. Try again later.");
  if(!response.ok) throw Error("Unavailable");
  return response.json();
}

// Never infer a mint's decimals from a chat message, ticker or a display name.
async function coin(mint,signal) {
  const known=coins.find(item=>item.mint===mint);
  if(known) return known;
  const list=await get("https://api.jup.ag/tokens/v2/search?query="+mint,signal);
  const token=list.find(item=>item.id===mint);
  if(!Number.isInteger(token?.decimals) || token.decimals<0 || token.decimals>18)
    throw Error("Unknown mint. Check the token address.");
  return {mint,decimals:token.decimals};
}

const max=18446744073709551615n;
export function atomic(text,decimals) {
  if(!/^\d{1,20}(?:\.\d{1,18})?$/.test(text)) throw Error("Enter a positive amount.");
  const [whole,part=""]=text.split(".");
  if(part.length>decimals) throw Error("Use up to "+decimals+" decimal places.");
  const units=BigInt(whole+part.padEnd(decimals,"0"));
  if(units<1n || units>max) throw Error("Amount out of range.");
  return String(units);
}

export function decimal(units,decimals) {
  if(typeof units!=="string" || !/^[1-9]\d{0,19}$/.test(units) || BigInt(units)>max) throw Error("Invalid amount");
  if(!decimals) return units;
  const digits=units.padStart(decimals+1,"0");
  return (digits.slice(0,-decimals)+"."+digits.slice(-decimals)).replace(/\.?0+$/,"");
}

export async function quote(provider,from,to,text,signal) {
  if(!swapLink(provider,from,to)) throw Error("Check the pair.");
  const [input,output]=await Promise.all([coin(from,signal),coin(to,signal)]);
  const amount=atomic(text,input.decimals);
  const args="?inputMint="+from+"&outputMint="+to+"&amount="+amount;
  // Omitting taker requests a quote only. No wallet or transaction is used.
  const jup=provider===jupiter;
  const result=await get(jup?"https://api.jup.ag/swap/v2/order"+args:
    "https://transaction-v1.raydium.io/compute/swap-base-in"+args+"&slippageBps=50&txVersion=V0",signal);
  const data=jup?result:result?.data;
  if(data?.inputMint!==from || data.outputMint!==to ||
    (jup?(data.swapMode!=="ExactIn" || data.inAmount!==amount):
      (result.success!==true || data.swapType!=="BaseIn" || data.inputAmount!==amount))) throw Error("Invalid quote");
  return decimal(jup?data.outAmount:data.outputAmount,output.decimals);
}

// The fallback must match both the selected network and token, even if the
// provider returns a different pool or puts the selected token on the quote side.
export async function poolCandles(chain,address,period,signal) {
  if(!validCA(chain,address) || !periods.has(period)) throw Error("Invalid chart");
  const network=chain==="sol"?"solana":chain;
  const token=chain==="sol"?address:address.toLowerCase();
  const api="https://api.geckoterminal.com/api/v2/networks/"+network;
  const match=value=>typeof value==="string" && (chain==="sol"?value:value.toLowerCase())===token;
  const side=row=>["base","quote"].find(key=>{
    const id=row?.relationships?.[key+"_token"]?.data?.id;
    return id?.startsWith(network+"_") && match(id.slice(network.length+1));
  });
  let pool=chain==="sol" && tokens.find(item=>item.mint===token)?.pool,ref="base";
  if(!pool) {
    const pools=await get(api+"/tokens/"+token+"/pools?page=1",signal);
    const row=pools.data.find(item=>validCA(chain,item?.attributes?.address) && side(item));
    if(!row) throw Error("No pool");
    pool=row.attributes.address;
    ref=side(row);
  }
  const frame={m:"minute",h:"hour",d:"day"}[period.at(-1)];
  const aggregate=Number(period.slice(0,-1)),seconds=aggregate*({minute:60,hour:3600,day:86400}[frame]);
  const result=await get(api+"/pools/"+pool+"/ohlcv/"+frame+
    "?aggregate="+aggregate+"&limit=120&currency=usd&token="+ref,signal);
  const list=result.data?.attributes?.ohlcv_list;
  if(!match(result.meta?.[ref]?.address) || !Array.isArray(list) || !list.length || list.length>120 ||
     !list.every(Array.isArray)) throw Error("Invalid candles");
  return parseCandles(list,{seconds,count:120},Date.now()/1000);
}
