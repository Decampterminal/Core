import {validSymbol,chartURL} from "../desktop/chart-frame.cjs";
import {tokens} from "./candles.js";
export {validSymbol,chartURL};

// The catalog is part of the app. Remote symbols are just identifiers, never
// URLs, executable widget manifests, or a way to read the user's RPC settings.
export const groups=["All","Favorites","Crypto","Indices","Stocks","Funds","FX","Commodities","Rates"];
export const catalog=new Map();
function add(chart) {
  chart.search=[chart.symbol,chart.name,chart.provider,chart.tags,chart.tv,chart.id.slice(chart.id.indexOf(":")+1)]
    .filter(Boolean).join(" ").toUpperCase();
  return Object.freeze(chart);
}
function register(chart){catalog.set(chart.id,add(chart));}
const crypto=[
  ["BTC","Bitcoin",2,"XBT"],["ETH","Ethereum",2],
  ["SOL","Solana",3],["XRP","XRP",5,"Ripple"],["BNB","BNB",2],
  ["DOGE","Dogecoin",6],["ADA","Cardano",5],["TRX","TRON",5],
  ["AVAX","Avalanche",3],["SUI","Sui",5],["LINK","Chainlink",3],
  ["LTC","Litecoin",2],["BCH","Bitcoin Cash",2],["AAVE","Aave",2],["UNI","Uniswap",4],
  ["NEAR","NEAR Protocol",4],["DOT","Polkadot",4],["ONDO","Ondo",5],["APT","Aptos",4],
  ["SHIB","Shiba Inu",8],["PEPE","Pepe",8],["WIF","dogwifhat",5],["TRUMP","Official Trump",4],
  ["PAXG","PAX Gold",2],["ARB","Arbitrum",5],["OP","Optimism",5],["TON","Toncoin",4]
];
function spot(sym,name,precision,tags,quote="USDT") {
  const provider=quote==="USDT"?"Binance":quote==="KRW"?"Upbit":"Coinbase";
  return {id:"series:"+(quote==="USDT"?"":quote+"-")+sym,group:"Crypto",sym,quote,
    symbol:sym+" / "+quote,name,provider,precision,tags,kind:"candles",
    tv:provider.toUpperCase()+":"+sym+quote};
}
register(spot(...crypto[0]));
register({id:"series:FNG",symbol:"Fear & Greed",sym:"FNG",name:"Crypto Fear & Greed Index",provider:"Alternative.me",
  kind:"sentiment",group:"Indices",precision:0,tags:"FEAR INDEX SENTIMENT F&G BTC"});
for(const item of crypto.slice(1)) register(spot(...item));
for(const [sym,name,precision,tags] of crypto.slice(0,4)) {
  register(spot(sym,name,precision,tags,"USD"));
  register(spot(sym,name,["BTC","ETH","SOL"].includes(sym)?0:1,(tags??"")+" WON","KRW"));
}
for(const [pair,precision,tags] of [
  ["USDKRW",2,"WON DOLLAR"],["EURUSD",5,"EURO"],["USDJPY",3,"YEN"],["GBPUSD",5],
  ["AUDUSD",5],["USDCAD",5],["USDCHF",5],["USDCNY",4],["EURKRW",2],["JPYKRW",4],["EURJPY",3]
]) {
  const sym=pair.slice(0,3),quote=pair.slice(3);
  register({id:"series:"+pair,sym,quote,symbol:sym+" / "+quote,name:"Daily reference rate",provider:"Frankfurter",
    group:"FX",kind:"fx",precision,tags,tv:"FX:"+pair});
}

// Provider-only instruments have a direct link, not a substitute series.
// An ETF or CFD with similar exposure is labeled as a different product.
const online={
  Crypto:[
    ["CRYPTOCAP:BTC.D","Bitcoin dominance","BTC.D"],["CRYPTOCAP:ETH.D","Ethereum dominance"],
    ["CRYPTOCAP:USDT.D","Tether dominance"],["CRYPTOCAP:TOTAL","Total crypto market cap","CAPITALIZATION"],
    ["CRYPTOCAP:TOTAL2","Market cap excluding BTC"],["CRYPTOCAP:TOTAL3","Market cap excluding BTC and ETH"],
    ["BINANCE:BTCUSDT.P","Bitcoin perpetual","FUTURES"],["BINANCE:ETHUSDT.P","Ether perpetual"],
    ["BINANCE:SOLUSDT.P","Solana perpetual"],["BITSTAMP:BTCUSD","Bitcoin spot"],["BINANCE:ETHBTC","Ether / Bitcoin"]
  ],
  Indices:[
    ["CBOE:VIX","Cboe Volatility Index","FEAR INDEX",true],
    ["SP:SPX","S&P 500","SP500 US",true],["NASDAQ:NDX","Nasdaq 100","NASDAQ",true],
    ["TVC:DXY","US Dollar Index","USD INDEX",true],["TVC:KOSPI","KOSPI","KOREA",true],
    ["FOREXCOM:SPXUSD","S&P 500 CFD","SP500"],["FOREXCOM:NSXUSD","Nasdaq 100 CFD","NASDAQ"],
    ["FOREXCOM:DJI","Dow 30 CFD","DOW"],["OANDA:JP225USD","Japan 225 CFD","NIKKEI"],
    ["OANDA:DE30EUR","Germany 40 CFD","DAX"],["OANDA:HK33HKD","Hong Kong 33 CFD","HANG SENG"]
  ],
  Stocks:[
    ["NASDAQ:AAPL","Apple"],["NASDAQ:MSFT","Microsoft"],
    ["NASDAQ:NVDA","NVIDIA"],["NASDAQ:TSLA","Tesla"],
    ["NASDAQ:GOOGL","Alphabet","GOOGLE"],["NASDAQ:AMZN","Amazon"],["NASDAQ:META","Meta Platforms"],
    ["NASDAQ:MSTR","Strategy","MICROSTRATEGY"],["NASDAQ:COIN","Coinbase"],["NASDAQ:AMD","AMD"],
    ["NYSE:TSM","Taiwan Semiconductor ADR","TSMC"],["NASDAQ:PLTR","Palantir"],
    ["NASDAQ:NFLX","Netflix"],["NYSE:BRK.B","Berkshire Hathaway"],["NYSE:JPM","JPMorgan Chase"],
    ["KRX:005930","Samsung Electronics","KOREA",true],["KRX:000660","SK hynix","KOREA",true]
  ],
  Funds:[
    ["AMEX:SPY","SPDR S&P 500 ETF","SPX S&P500"],["NASDAQ:QQQ","Invesco QQQ ETF","NASDAQ 100"],
    ["AMEX:VIXY","VIX short-term futures ETF","VIX VOLATILITY"],["AMEX:UUP","Dollar bullish fund","DXY"],
    ["NASDAQ:IBIT","iShares Bitcoin Trust ETF","BTC"],["NASDAQ:ETHA","iShares Ethereum Trust ETF","ETH"],
    ["AMEX:GLD","SPDR Gold Shares"],["AMEX:SLV","iShares Silver Trust"],["AMEX:IWM","Russell 2000 ETF"],
    ["AMEX:EWY","iShares MSCI South Korea ETF","KOSPI"],["NASDAQ:TLT","20+ year Treasury bond ETF","TREASURY"]
  ],
  FX:[
    ["OANDA:EURUSD","Euro / US Dollar"],["OANDA:USDJPY","Dollar / Japanese Yen"],["OANDA:GBPUSD","Pound / Dollar"],
    ["OANDA:AUDUSD","Australian Dollar / Dollar"],["OANDA:EURJPY","Euro / Japanese Yen"]
  ],
  Commodities:[
    ["OANDA:XAUUSD","Gold / US Dollar"],["OANDA:XAGUSD","Silver / US Dollar"],
    ["TVC:USOIL","WTI crude oil","OIL"],["TVC:UKOIL","Brent crude oil"],["OANDA:NATGASUSD","Natural gas CFD"],
    ["OANDA:XCUUSD","Copper CFD"]
  ],
  Rates:[
    ["TVC:US10Y","US 10-year yield","TREASURY RATES",true],["TVC:US02Y","US 2-year yield","TREASURY RATES",true],
    ["TVC:US30Y","US 30-year yield","TREASURY RATES",true],["TVC:JP10Y","Japan 10-year yield","JAPAN",true],
    ["TVC:DE10Y","Germany 10-year yield","GERMANY",true]
  ]
};
function tv(symbol,name,group="TradingView",tags,external=false) {
  return {id:"tv:"+symbol,symbol:symbol.split(":")[1],sym:symbol.split(":")[1],name:name||symbol,provider:"TradingView",
    group,kind:"widget",tv:symbol,tags,external};
}
for(const [group,items] of Object.entries(online)) for(const [symbol,name,tags,external] of items)
  register(tv(symbol,name,group,tags,external));
// Existing Solana charts use the Solana pool feed and their own dock adapter.
const pools=new Map(tokens.map(({sym,name})=>{
  const id="chart:"+sym;
  return [id,add({id,sym,symbol:sym+" / USDC",name,provider:"Orca",group:"Crypto",kind:"pool",tags:"Solana"})];
}));
export const libraryChart=id=>pools.get(id)??lookup(id);
export const widgetMarket=c=>c?.kind==="pool" || (c?.kind==="candles" && c.group==="Crypto");
export const library=[...catalog.values(),...pools.values()];
export function lookup(id) {
  if(catalog.has(id)) return catalog.get(id);
  if(typeof id!=="string") return;
  if(id.startsWith("tv:") && validSymbol(id.slice(3))) return add(tv(id.slice(3)));
  // A typed USDT spot market can be restored without storing remote metadata.
  if(/^series:[A-Z0-9]{2,14}$/.test(id)) return add(spot(id.slice(7),id.slice(7),8));
}
export function findCharts(input,group="All",favorites=[]) {
  const term=input.toUpperCase().trim().replace(/^\$/,"");
  const normalize=text=>text.replace(/[\s/&-]/g,"");
  const match=normalize(term);
  const list=group==="Favorites"?favorites.map(libraryChart).filter(Boolean):
    library.filter(c=>group==="All" || group===c.group);
  const hits=list.filter(c=>!term || normalize(c.search).includes(match) || term===c.tv);
  if(group==="All" && validSymbol(term)) {
    const item=lookup("tv:"+term);
    return [item,...hits.filter(c=>c.id!==item.id)];
  }
  if(group==="All" && /^[A-Z0-9]{2,14}USDT$/.test(match)) {
    const item=lookup("series:"+match.slice(0,-4));
    if(item?.quote==="USDT" && !hits.includes(item)) hits.push(item);
  }
  return hits.sort((a,b)=>{
    const rank=c=>match && (match===normalize(c.symbol)||match===c.sym)?0:favorites.includes(c.id)?1:2;
    return rank(a)-rank(b);
  });
}
export function mention(text) {
  const found=[];
  for(const [,value] of text.matchAll(/(?:^|[^\p{L}\p{N}_$])\$([A-Za-z0-9_][A-Za-z0-9_:.!-]{0,62})/gu)) {
    const token=value.toUpperCase().replace(/[.-]+$/,"");
    const tag=/:\w+\d!$/.test(token)?token:token.replace(/!+$/,"");
    const item=validSymbol(tag)?lookup("tv:"+tag):
      catalog.get("series:"+tag)??[...catalog.values()].find(c=>c.sym===tag || (c.quote && c.sym+c.quote===tag))??
        (/^[A-Z0-9]{2,14}USDT$/.test(tag)?lookup("series:"+tag.slice(0,-4)):null);
    if(item && !found.includes(item.id)) found.push(item.id);
    if(found.length===4) break;
  }
  return found.map(lookup);
}
export const tagFor=c=>"$"+(c.kind==="widget"?c.tv:c.kind==="pool"?c.sym:
  !catalog.has(c.id) && c.quote==="USDT"?c.sym+c.quote:c.id.slice(7));

