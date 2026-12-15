const {validSymbol,chartURL,frameResponse}=require("./chart-frame.cjs");
const {createHash}=require("node:crypto");

const home="afterbell://room/index.html";
function documentResponse(html) {
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  if (scripts.length!==1) throw new Error("Expected one bundled room script.");
  const digest=createHash("sha256").update(scripts[0][1].replace(/\r\n?/g,"\n")).digest("base64");
  const policy=[
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'sha256-"+digest+"' 'wasm-unsafe-eval'",
    "style-src 'unsafe-inline'", "font-src data:",
    "img-src data: https://cdn.dexscreener.com/cms/images/ https://assets.geckoterminal.com https://coin-images.coingecko.com/coins/images/",
    "frame-src afterbell://chart https://www.gmgn.cc/kline/",
    "connect-src https://api.geckoterminal.com https://raw.githubusercontent.com "+
      "https://api.dexscreener.com/metas/trending/v1 https://api.dexscreener.com/metas/meta/v1/ "+
      "https://api.dexscreener.com/token-boosts/top/v1 https://api.dexscreener.com/tokens/v1/solana/ "+
      "https://data-api.binance.vision wss://data-stream.binance.vision https://api.exchange.coinbase.com "+
      "https://api.upbit.com https://api.frankfurter.dev https://api.alternative.me wss://relay.primal.net wss://nos.lol "+
      "https://api.jup.ag/swap/v2/order https://api.jup.ag/tokens/v2/search "+
      "https://transaction-v1.raydium.io/compute/swap-base-in "+
      "https://ipfs.filebase.io/ipfs/ https://gateway.pinata.cloud/ipfs/ wss://pumpportal.fun/api/data"
  ].join("; ");
  const headers={"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":policy,
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cache-Control":"no-store"};
  return request=>{
    const url=new URL(request.url);
    if(url.protocol==="afterbell:" && url.hostname==="chart") return frameResponse(request)??new Response(null,{status:404});
    url.hash="";
    if (request.method!=="GET" || url.href!==home) return new Response(null,{status:404});
    return new Response(html,{headers});
  };
}

function externalLink(value) {
  if(typeof value!=="string") return false;
  if(value.startsWith("https://www.tradingview.com/chart/?symbol=")) {
    const symbol=new URL(value).searchParams.get("symbol");
    return validSymbol(symbol) && value===chartURL(symbol);
  }
  return value==="https://www.tradingview.com/" || value==="https://alternative.me/crypto/fear-and-greed-index/" ||
    /^https:\/\/gmgn\.ai\/sol\/token\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ||
    /^https:\/\/gmgn\.ai\/(?:eth|bsc)\/token\/0x[0-9a-fA-F]{40}$/.test(value) ||
    /^https:\/\/jup\.ag\/swap\/[1-9A-HJ-NP-Za-km-z]{32,44}-[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ||
    /^https:\/\/raydium\.io\/swap\/\?inputMint=(?:sol|[1-9A-HJ-NP-Za-km-z]{32,44})&outputMint=(?:sol|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(value) ||
    /^https:\/\/pump\.fun\/coin\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ||
    /^https:\/\/dexscreener\.com\/solana\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ||
    /^https:\/\/dexscreener\.com\/metas\/[a-z0-9][a-z0-9-]{0,79}$/.test(value) ||
    /^https:\/\/www\.geckoterminal\.com\/solana\/pools\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) ||
    /^https:\/\/explorer\.solana\.com\/tx\/[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value);
}
// Only the bundled room can create a blank, single-purpose chat window.
// Its existing chat view is adopted into the new document by the opener.
function canOpenChat(opener,{url,frameName,postBody},exists) {
  return !exists && !postBody && typeof opener==="string" && opener.split("#")[0]===home &&
    url==="about:blank" && typeof frameName==="string" && /^afterbell-chat-[a-f0-9]{32}$/.test(frameName);
}
module.exports={home,documentResponse,externalLink,canOpenChat};
