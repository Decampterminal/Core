import {areaSource} from "./area-tree.js";
import dexScreener from "./widget-logos/dexscreener.png";
import geckoTerminal from "./widget-logos/geckoterminal.svg";
import pumpFun from "./widget-logos/pumpfun.png";
import gmgn from "./widget-logos/gmgn.png";
import jupiter from "./widget-logos/jupiter.png";
import raydium from "./widget-logos/raydium.png";

const logos=new Map([
  ["widget:dexscreener:trending",dexScreener],
  ["widget:geckoterminal:trending",geckoTerminal],
  ["widget:pumpfun:launches",pumpFun],
  ["widget:gmgn:chart",gmgn],
  ["widget:jupiter:swap",jupiter],
  ["widget:raydium:swap",raydium]
]);

export function widgetLogo(id) {
  const src=logos.get(areaSource(id));
  if(!src) return null;
  const img=document.createElement("img");
  img.className="widget-logo";
  img.width=img.height=20;
  img.alt="";
  img.src=src;
  return img;
}
