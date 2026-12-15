// A leaf is a stable component ID. Branches only describe a split, never
// application state. Removing a leaf promotes its sibling to fill the gap.
// A repeatable source can occupy several independent leaves. Bare IDs keep
// existing workspaces valid. The suffix is outside the registry ID grammar.
export const areaSource=id=>id?.replace(/~[1-9]\d{0,4}$/,"");
export const isEmptyArea=id=>areaSource(id)==="empty";
export const isChartArea=id=>id==="quote" || /^(chart|series|tv):/.test(id);
export const repeatable=id=>isEmptyArea(id) || /^(widget|chart|series|tv):/.test(id);
export function nextArea(tree,id) {
  const base=areaSource(id),used=new Set(leaves(tree));
  if(!repeatable(base) || !used.has(base)) return base;
  let n=2;
  while(used.has(base+"~"+n)) n++;
  return base+"~"+n;
}
const maxDepth=32;
export function fitsLayout(tree,depth=0) {
  return depth<=maxDepth && (typeof tree==="string" ||
    !!tree && fitsLayout(tree.a,depth+1) && fitsLayout(tree.b,depth+1));
}

export const presets=[
  ["overview","Markets + chat"],["trader","Trader desk"],["solana","Solana"],["bitcoin","BTC and sentiment"],
  ["crypto","Crypto charts"],["single","Single chart"],["krw","Bitcoin in KRW"],
  ["dominance","BTC dominance · online"],["us","US funds · online"],["macro","Commodities · online"],
  ["swap","Swap desk"]
];
export const edges=["left","right","top","bottom"];
export const split=(axis,a,b,ratio)=>({axis,a,b,ratio});
export const initialTree=mode=>mode==="desktop"
  ?split("x",split("y","quote","market"),"room")
  :split(mode==="landscape"?"x":"y","quote","market");
export function marketDesk(mode,kind="overview") {
  if(kind==="solana") return initialTree(mode);
  const crypto=split(mode==="landscape"?"x":"y","series:BTC","series:FNG",mode==="desktop"?undefined:.63);
  if(mode!=="desktop") return crypto;
  if(kind==="single") return "series:BTC";
  if(kind==="swap") return split("x","widget:gmgn:chart",split("y","widget:jupiter:swap","widget:raydium:swap"),.65);
  if(kind==="trader") {
    const tools=split("y","widget:example.solana-watchlist",
      split("y","widget:example.market-pulse","widget:example.world-clock",.48),.37);
    return split("x",split("x",crypto,tools,.62),"room");
  }
  if(kind==="bitcoin") return split("x",crypto,"room");
  if(kind==="krw") return split("x",split("x",crypto,split("y","series:KRW-BTC","series:USDKRW")),"room");
  if(kind==="us") return split("x",split("x","tv:AMEX:SPY","tv:NASDAQ:QQQ"),"room");
  if(kind==="macro") return split("x",split("x","tv:OANDA:XAUUSD",split("y","tv:TVC:USOIL","series:USDKRW",.65)),"room");
  if(kind==="dominance") return split("x",split("x",crypto,"tv:CRYPTOCAP:BTC.D"),"room");
  const alongside=kind==="crypto"?split("y","series:ETH","series:SOL",.55):split("y","quote","market");
  return split("x",split("x",crypto,alongside),"room");
}
export const leaves=tree=>!tree?[]:typeof tree==="string"?[tree]:[...leaves(tree.a),...leaves(tree.b)];
const combine=(parent,a,b)=>!a?b:!b?a:a===parent.a && b===parent.b?parent:{...parent,a,b};

export function readTree(raw,allowed) {
  const seen=new Set();
  function read(node,depth) {
    if(depth>maxDepth) throw Error("Invalid layout depth");
    if(typeof node==="string") {
      const id=node==="telegram"?"room":node;
      if(!allowed.has(id)||seen.has(id)) return null;
      seen.add(id);
      return id;
    }
    if(!node || !["x","y"].includes(node.axis)) throw Error("Invalid split");
    const a=read(node.a,depth+1),b=read(node.b,depth+1);
    const ratio=Number.isFinite(node.ratio) && node.ratio>0 && node.ratio<1?node.ratio:undefined;
    return a && b?split(node.axis,a,b,ratio):a||b;
  }
  try {return read(raw,0);} catch {return null;}
}

function replace(tree,visit) {
  if(!tree) return null;
  return typeof tree==="string"?visit(tree):combine(tree,replace(tree.a,visit),replace(tree.b,visit));
}
export const removeArea=(tree,id)=>replace(tree,key=>key===id?null:key);
export function placeArea(tree,target,id,edge) {
  if(id===target || !leaves(tree).includes(target)) return tree;
  // Dropping on the center exchanges two existing views, or replaces a
  // single one if it wasn't already on the desk.
  if(!edge) return replace(tree,key=>key===id?target:key===target?id:key);
  if(!edges.includes(edge)) return tree;
  const rest=removeArea(tree,id);
  const axis=["left","right"].includes(edge)?"x":"y";
  const before=["left","top"].includes(edge);
  return replace(rest,key=>key===target?
    split(axis,before?id:target,before?target:id,.5):key);
}

const clamp=(n,min,max)=>Math.max(min,Math.min(max,Math.round(n)));

// Minimum sizes propagate outwards. A crowded workspace scrolls within its
// viewport instead of squeezing an input to zero or discarding a panel.
export function arrange(tree,frame,gap,minimum,automatic) {
  const bounds=new Map(),panes=new Map(),bars=[];
  if(!tree) return {panes,bars};
  function measure(node) {
    let box;
    if(typeof node==="string") box=minimum(node);
    else {
      const a=measure(node.a),b=measure(node.b);
      box=node.axis==="x"?{w:a.w+b.w+gap,h:Math.max(a.h,b.h)}:
        {w:Math.max(a.w,b.w),h:a.h+b.h+gap};
    }
    bounds.set(node,box);
    return box;
  }
  function layout(node,x,y,w,h) {
    if(typeof node==="string") {
      panes.set(node,{x,y,w,h});
      return;
    }
    const vertical=node.axis==="x",dim=vertical?"w":"h";
    const size=(vertical?w:h)-gap;
    const min=bounds.get(node.a)[dim],max=size-bounds.get(node.b)[dim];
    const value=clamp(node.ratio?node.ratio*size:automatic(node,size),min,max);
    const rect=vertical?{x:x+value,y,w:gap,h}:{x,y:y+value,w,h:gap};
    bars.push({node,rect,vertical,size,value,min,max});
    if(vertical) {
      layout(node.a,x,y,value,h);
      layout(node.b,x+value+gap,y,size-value,h);
    } else {
      layout(node.a,x,y,w,value);
      layout(node.b,x,y+value+gap,w,size-value);
    }
  }
  const {w,h}=measure(tree);
  layout(tree,0,0,Math.max(frame.w,w),Math.max(frame.h,h));
  return {panes,bars};
}

export function hitTest(panes,x,y,center=false) {
  let target,distance=Infinity;
  for(const [id,box] of panes) {
    const dx=x-box.x,dy=y-box.y;
    const d=Math.hypot(Math.max(-dx,dx-box.w,0),Math.max(-dy,dy-box.h,0));
    if(d>=distance) continue;
    const margins=[dx,box.w-dx,dy,box.h-dy];
    const middle=center && Math.min(dx,box.w-dx)>box.w*.25 && Math.min(dy,box.h-dy)>box.h*.25;
    const edge=middle?null:edges[margins.indexOf(Math.min(...margins))];
    target={id,edge};
    distance=d;
  }
  return target;
}

