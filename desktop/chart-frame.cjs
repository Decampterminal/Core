// Only these fields cross from the desk to the remote widget. The wrapper has
// a separate origin in Electron. Browser exports use a unique opaque origin.
const validSymbol=value=>typeof value==="string" && /^[A-Z0-9_]{1,24}:[A-Z0-9][A-Z0-9._!-]{0,38}$/.test(value) &&
  !value.includes("..") && !/[.-]$/.test(value);
const intervals={"1m":"1","5m":"5","15m":"15","1h":"60","4h":"240","1d":"D","1w":"W"};
const loader="https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
// The wrapper sends only readiness signals. Keep its fixed inline script
// pinned by digest, independently of the app's CSP and market credentials.
const statusScript='(()=>{const send=status=>parent.postMessage("afterbell-chart-"+status,"*");const ready=()=>{if(document.querySelector("iframe[src^=https]"))send("loaded")};document.addEventListener("load",e=>{if(e.target instanceof HTMLIFrameElement)ready()},true);addEventListener("load",ready);document.addEventListener("error",e=>{if(e.target instanceof HTMLScriptElement)send("failed")},true)})();';
const security=["default-src 'none'","script-src "+loader+" 'sha256-LHCBG/vY1/iBcnnMIyAkv9ff8YVfdit/1bqX87p+KBM='","style-src 'unsafe-inline'",
  "frame-src https://www.tradingview-widget.com","base-uri 'none'","form-action 'none'","object-src 'none'"].join("; ");
function widgetDocument(symbol,period) {
  if(!validSymbol(symbol) || !Object.hasOwn(intervals,period)) throw Error("Unknown chart.");
  const config={autosize:true,symbol,interval:intervals[period],timezone:"Etc/UTC",theme:"dark",style:"1",locale:"en",
    allow_symbol_change:true,save_image:false,backgroundColor:"#151515",gridColor:"rgba(255,255,255,0.04)",
    hide_side_toolbar:false,withdateranges:true,details:false,calendar:false,support_host:"https://www.tradingview.com"};
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'+
    '<meta http-equiv="Content-Security-Policy" content="'+security+'"><style>html,body{margin:0;height:100%;background:#151515;color:#ccc;font:13px system-ui,sans-serif;overflow:hidden}'+
    '.pending{height:100%;display:grid;place-items:center;text-align:center}.tradingview-widget-copyright{text-align:center}a{color:white}</style></head><body>'+
    '<div class="tradingview-widget-container" style="height:100%;width:100%">'+
    '<div class="tradingview-widget-container__widget" style="height:calc(100% - 32px);width:100%"><div class="pending">Waiting for TradingView…</div></div>'+
    '<div class="tradingview-widget-copyright"><a href="https://www.tradingview.com/" rel="noopener nofollow" target="_blank">'+
    '<span class="blue-text">Track all markets on TradingView</span></a></div>'+
    '<script>'+statusScript+'</script><script type="text/javascript" src="'+loader+'" async>'+JSON.stringify(config)+'</script></div></body></html>';
}
function chartURL(symbol) {
  if(!validSymbol(symbol)) throw Error("Invalid chart symbol");
  return "https://www.tradingview.com/chart/?symbol="+encodeURIComponent(symbol);
}
function wrapperURL(symbol,period) {
  if(!validSymbol(symbol) || !Object.hasOwn(intervals,period)) throw Error("Unknown chart.");
  return "afterbell://chart/"+encodeURIComponent(symbol)+"/"+period;
}
function frameResponse(request) {
  if(request.method!=="GET") return;
  try {
    const {pathname}=new URL(request.url);
    const [,key,period]=pathname.split("/");
    const symbol=decodeURIComponent(key);
    if(request.url!==wrapperURL(symbol,period)) return;
    return new Response(widgetDocument(symbol,period),{headers:{"Content-Type":"text/html; charset=utf-8",
      "Content-Security-Policy":security+"; frame-ancestors afterbell://room","Cache-Control":"no-store",
      "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
  } catch {return;}
}
module.exports={validSymbol,chartURL,widgetDocument,wrapperURL,frameResponse};
