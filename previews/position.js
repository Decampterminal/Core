import {roomQuery as $} from "./chat-window.js";
import {createSelect,message} from "../frontend/ui.js";
import {catalog,tagFor} from "./chart-catalog.js";
import {tokens} from "./candles.js";
import {icon} from "./series-library.js";

const prices=[["entry","Entry"],["target","Target"],["stop","Stop"]];
function number(input) {
  const raw=input.value.trim().replace(/^([0-9]{1,3}(?:,[0-9]{3})+)(\.\d+)?$/,v=>v.replaceAll(",",""));
  return /^\d{1,12}(?:\.\d{1,12})?$/.test(raw) && Number(raw)>0?raw:null;
}
// A position is a user's text draft. The app never inspects a trading account,
// transmits its size, or equates a signed author with a verified order.
export function installPosition({show,choice,close,insertIntoDraft}) {
  const button=$("#insert-position");
  button.innerHTML=icon("position");
  button.onclick=()=>{
    show("Share position","Add a self-reported position to your draft. You review it before posting.");
    const root=document.createElement("div");
    root.id="position-editor";
    root.className="dialog-form";
    root.innerHTML='<div class="action-row"><button type="button" aria-label="Position market"></button><button type="button" aria-label="Position side"></button></div>';
    $("#info").append(root);
    const [market,side]=root.querySelectorAll("button");
    market.id="position-market";side.id="position-side";
    const items=[...catalog.values()].filter(c=>c.kind!=="sentiment").map(c=>[tagFor(c),c.kind==="widget"?c.tv:c.symbol]);
    items.splice(1,0,...tokens.map(t=>["$"+t.sym,t.sym+" / USDC"]));
    createSelect(market,items,"$BTC");
    createSelect(side,[["Long","Long"],["Short","Short"]],"Long");
    for(const [id,label] of prices) {
      const row=document.createElement("label");
      row.textContent=label+(id==="entry"?"":" · optional");
      const input=document.createElement("input");
      input.id="position-"+id;input.type="text";input.inputMode="decimal";
      input.autocomplete="off";input.maxLength=28;
      row.append(input);root.append(row);
    }
    choice("Add to draft",()=>{
      const [entry,...extras]=prices.map(([id])=>root.querySelector("#position-"+id));
      const values=[];
      for(const input of [entry,...extras]) {
        if(input!==entry && !input.value.trim()) continue;
        const price=number(input);
        if(!price) {
          input.setAttribute("aria-invalid","true");
          input.focus();
          return message($("#error"),"Enter a positive price with up to 12 decimal places.");
        }
        values.push(prices.find(([id])=>"position-"+id===input.id)[1]+" "+price);
      }
      const text=market.value+" "+side.value+" · "+values.join(" · ");
      close();
      insertIntoDraft(text);
    });
    choice("Cancel",close);
  };
}
