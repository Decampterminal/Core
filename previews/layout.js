import {createModal,createSelect,createSplitter,createToast,hasModal,setSlider,message} from "../frontend/ui.js";
import {settingsControl} from "../frontend/connection-control.js";
import {areaMenu} from "./area-menu.js";
import {deskBar} from "./desk-bar.js";
import {areaSource,arrange,fitsLayout,initialTree,isEmptyArea,marketDesk,leaves,nextArea,placeArea,presets as layouts,readTree,removeArea,repeatable,split} from "./area-tree.js";
import {pumpArea,pumpTitle,pumpLaunches} from "./pump-launches.js";
import {pumpChart} from "./pump-chart.js";
import {trendingAreas,trendingWidgets} from "./trending.js";
import {dexAreas,gmgn,validCA} from "./dex-data.js";
import {dexWidgets} from "./dex-widgets.js";
import {lookup,tagFor} from "./chart-catalog.js";
import {icon} from "./series-library.js";
import {chatWindow} from "./chat-window.js";
import {enableDocking} from "./docking.js";
import {widgetLogo} from "./widget-logo.js";

const $=id=>document.getElementById(id);
const key="afterbell-areas-v1";
const modes=["desktop","portrait","landscape"];
const titles=new Map([["quote","Chart"],["market","Markets"],["room","Chat"],["trades","Trades"],["widgets","Widget library"],["empty","Empty area"]]);
const initialDesk=mode=>mode==="desktop" && innerWidth>=1120?marketDesk(mode):initialTree(mode);
const instrument=id=>lookup(areaSource(id));
const quick=["series:BTC","series:FNG","series:ETH"];

function defaults() {
  let old,stored;
  try {
    stored=JSON.parse(localStorage.getItem(key));
    old=JSON.parse(localStorage.getItem("afterbell-layout-v1"));
  } catch { /* Storage may be unavailable. */ }
  const prefs={};
  for(const mode of modes) {
    const legacy=old?.[mode],saved=stored?.[mode];
    const tree=legacy || saved?initialTree(mode):initialDesk(mode);
    // Migrate existing fractional sizes without resetting profiles on upgrade.
    if(mode==="desktop" && legacy?.chat>0 && legacy.chat<1) tree.ratio=1-legacy.chat;
    if(legacy?.chart>0 && legacy.chart<1) (mode==="desktop"?tree.a:tree).ratio=Number(legacy.chart);
    const text=saved?saved.text:legacy?.text;
    prefs[mode]={tree:saved?.tree??tree,text:Number.isInteger(text)&&text>=12&&text<=20?text:undefined,
      adaptive:mode==="desktop" && ((!legacy && !saved) || saved?.adaptive===true)};
  }
  return prefs;
}
function position(el,{x,y,w,h}) {
  Object.assign(el.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
}
function widgetMinimum(pane) {
  const style=getComputedStyle(pane),header=pane.firstElementChild;
  const bar=getComputedStyle(header),title=getComputedStyle(header.firstElementChild);
  const actions=header.querySelector(".widget-controls");
  // The heading stays draggable and the buttons stay reachable. Widget
  // contents wrap or scroll inside the space given to them by the dividers.
  return {
    w:Math.ceil(parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+parseFloat(title.fontSize)+
      (actions?actions.offsetWidth+parseFloat(bar.columnGap):0)),
    h:Math.ceil(parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(bar.minHeight))
  };
}
function branch(tree,a,b) {
  if(typeof tree==="string") return;
  const left=leaves(tree.a);
  if(left.includes(a) && !left.includes(b)) return tree;
  return branch(left.includes(a)?tree.a:tree.b,a,b);
}

export function installLayout({widgets,trades,settings,charts,series},onVisible) {
  const main=document.querySelector("main"),room=$("room"),feed=$("feed");
  const dialog=createModal($("layout-dialog"));
  const prefs=defaults(),history=new Map();
  const panes=new Map([["quote",$("quote")],["market",$("market")],["room",room]]);
  const marker=document.createElement("div");
  marker.id="area-preview";
  marker.hidden=true;
  marker.setAttribute("aria-hidden","true");
  const toast=document.createElement("p");
  toast.id="area-status";
  toast.hidden=true;
  toast.setAttribute("role","status");
  main.append(marker);
  document.body.append(toast);
  const notify=createToast(toast);
  const dex=dexWidgets(openDex);
  const openTokenChart=pumpChart();
  const dockLaunches=pumpLaunches(notify,openTokenChart);
  const dockTrending=trendingWidgets(notify,openTokenChart);
  let mode,page,focused,geometry,available,rendered,dragStart,active;
  const chat=chatWindow({notify,change(){
    focused=null;
    menu.close();
    render();
  }});
  function catalog(which=mode,source=prefs[which].tree) {
    const result=new Map(titles);
    if(which!=="desktop") result.delete("room");
    for(const id of quick) result.set(id,lookup(id).symbol);
    for(const [id,{manifest}] of widgets.catalog()) result.set(id,manifest.name);
    result.set(pumpArea,pumpTitle);
    for(const [id,name] of trendingAreas) result.set(id,name);
    for(const [id,name] of dexAreas) result.set(id,name);
    for(const [id,name] of charts.catalog) result.set(id,name);
    readTree(source,{has:id=>{
      const base=areaSource(id),item=lookup(base);
      if(item && !item.external) result.set(base,item.symbol);
      if(base!==id && repeatable(base) && result.has(base)) result.set(id,result.get(base)+" · "+id.slice(base.length+1));
      return result.has(id);
    }});
    return result;
  }
  function validTree(raw) {
    return readTree(raw,catalog("desktop",raw));
  }
  function clean(removed) {
    for(const m of modes) {
      const valid=new Set(catalog(m).keys());
      // A user may have installed a modified version of a starter. Uninstall
      // closes that area even if the built-in version is available again.
      if(removed) for(const id of valid) if(areaSource(id)===removed) valid.delete(id);
      if(removed) for(const prior of history.get(m)??[]) {
        for(const id of leaves(prior.tree)) if(areaSource(id)===removed) prior.tree=removeArea(prior.tree,id);
        prior.tree??=initialDesk(m);
      }
      prefs[m].tree=readTree(prefs[m].tree,valid)??initialDesk(m);
    }
  }
  clean();
  function save() {
    try {
      localStorage.setItem(key,JSON.stringify(prefs));
      message($("layout-status"),"");
    } catch {
      const label="Layout changes apply to this window only.";
      message($("layout-status"),label);
      if(!dialog.open) notify(label);
    }
  }
  const tree=()=>prefs[mode].tree;
  // Popping out a single full-screen chat temporarily reveals the chart.
  // Docking it without other edits must restore the original single pane.
  const baseTree=()=>chat.detached && tree()==="room"?split("x","quote","room"):tree();
  function sizedTree() {
    // Retain the current geometry of unrelated branches when splitting a leaf.
    const copy=structuredClone(baseTree());
    for(const bar of geometry.bars) {
      const node=branch(copy,leaves(bar.node.a)[0],leaves(bar.node.b)[0]);
      if(node && !node.ratio) node.ratio=bar.value/bar.size;
    }
    return copy;
  }
  const shownTree=()=>page==="chat"?"room":
    chat.detached?removeArea(baseTree(),"room"):tree();
  function remember(state=structuredClone(prefs[mode])) {
    if(!history.has(mode)) history.set(mode,[]);
    const undo=history.get(mode);
    undo.push(state);
    if(undo.length>24) undo.shift();
  }
  function change(next,id) {
    if(!next) return;
    if(!fitsLayout(next)) return notify("Split a different area or close a nested area first.");
    remember();
    focused=null;
    active=id;
    prefs[mode].tree=next;
    prefs[mode].adaptive=false;
    save();
    render();
    reveal(id);
  }
  function undo() {
    const old=dragStart??history.get(mode)?.pop();
    if(!old) return;
    dragStart=null;
    prefs[mode]=old;
    clean();
    focused=null;
    if(chat.detached && mode==="desktop" && !leaves(tree()).includes("room")) {
      prefs[mode].tree=split("x",tree(),"room");
    }
    render();
    save();
  }
  function reveal(id) {
    const el=panes.get(id);
    if(!el || el.hidden) return;
    el.scrollIntoView({block:"nearest",inline:"nearest"});
    if(id==="room") el.querySelector("#composer input").focus({preventScroll:true});
    else if(isEmptyArea(id)) el.querySelector("button").focus({preventScroll:true});
    else el.focus({preventScroll:true});
  }
  function maximize(id) {
    if(leaves(shownTree()).length<2) return;
    focused=focused===id?null:id;
    render();
    reveal(id);
  }
  function preferredSide(id) {
    const box=geometry.panes.get(id);
    return box && box.w>box.h*1.25?"right":"bottom";
  }
  function addWidget(id,edge=isEmptyArea(id)?null:preferredSide(id),ratio) {
    desk.showWidgets({id,edge,ratio,ids:leaves(shownTree()),catalog:available});
  }
  function splitCorner(id,edge,offset) {
    if(offset===undefined) {
      const [vertical,horizontal]=edge.split("-");
      return {edge:mode!=="portrait" && preferredSide(id)==="right"?horizontal:vertical};
    }
    // The pointer tracks the divider's center. Preview the usable space on
    // the chosen side, respecting both panes' controls even on small desks.
    const {panes,gutter,minimum}=geometry,rect=panes.get(id);
    const dim=edge==="left" || edge==="right"?"w":"h";
    const before=edge==="left" || edge==="top";
    const first=minimum(before?"empty":id)[dim],second=minimum(before?id:"empty")[dim];
    const size=Math.max(first+second,rect[dim]-gutter);
    const at=Math.max(first,Math.min(size-second,Math.round(offset-gutter/2)));
    const extent=before?at:size-at;
    preview(id,edge,before?extent/rect[dim]:1-extent/rect[dim]);
    return {edge,ratio:at/size};
  }
  function insert(id,other,edge,ratio) {
    const ids=leaves(shownTree());
    if(!ids.includes(id)) id=active;
    if(!id || !ids.includes(id)) return;
    if((edge || isEmptyArea(id)) && repeatable(other)) {
      const source=areaSource(other),from=areaSource(id)===source?id:ids.find(key=>areaSource(key)===source);
      other=nextArea(baseTree(),source);
      if(from && instrument(from)) series.copyPreferences(from,other);
    }
    action("place",id,other,edge,ratio);
  }
  function action(cmd,id,other,edge,ratio) {
    if(cmd==="widget") return addWidget(id,edge,ratio);
    if(cmd==="duplicate") return insert(id,id,edge||preferredSide(id),ratio);
    if(cmd==="insert") return insert(id,other,edge,ratio);
    if(cmd==="browse") return browse(id,{edge,ratio});
    if(cmd==="undo") return undo();
    if(cmd==="pop") return chat.detached?chat.dock():chat.open();
    if(cmd==="layout") return openDialog(id);
    if(cmd==="focus") return maximize(id);
    if(cmd==="remove") {
      if(leaves(shownTree()).length<2) return;
      const next=removeArea(sizedTree(),id);
      return change(next,leaves(next).find(k=>k!=="room"||!chat.detached));
    }
    if(cmd==="place" && other!==id && (available.has(other) ||
      repeatable(other) && available.has(areaSource(other)) || (instrument(other) && !instrument(other).external))) {
      const start=sizedTree(),next=placeArea(start,id,other,edge);
      if(ratio && edge) {
        const parent=branch(next,...(["left","top"].includes(edge)?[other,id]:[id,other]));
        if(parent) parent.ratio=ratio;
      }
      if(other==="room" && chat.detached) chat.dock();
      if(next!==start) change(next,other);
    }
  }
  function openDex(source,token) {
    if(!dexAreas.has(source) || !validCA(token?.chain,token?.address) ||
       (source!==gmgn && token.chain!=="sol")) return;
    if(mode!=="desktop" && page==="chat") {
      location.hash="markets";main.dataset.page="markets";render();
    }
    const ids=leaves(shownTree()),existing=ids.find(id=>areaSource(id)===source);
    const id=existing??source;
    dex.target(id,token);
    if(existing) {
      if(focused && focused!==id) {focused=null;render();}
      reveal(id);
    } else {
      const target=ids.find(isEmptyArea)??ids.find(key=>instrument(key)||key==="quote")??ids[0];
      insert(target,source,isEmptyArea(target)?null:mode==="portrait"?"top":preferredSide(target));
    }
    window.focus();
  }
  document.addEventListener("afterbell:gmgn",e=>openDex(gmgn,e.detail));
  function showSeries(item,target,edge,direct=false) {
    const ids=leaves(shownTree());
    const existing=ids.find(id=>areaSource(id)===item.id);
    if(!direct && existing) {
      if(focused && focused!==existing) {focused=null;render();}
      reveal(existing);
      return;
    }
    if(!ids.includes(target)) target=ids.find(instrument)??ids.find(id=>id==="quote")??ids[0];
    if(isEmptyArea(target) && !edge) return insert(target,item.id,null);
    if(!direct && ["market","room","trades","widgets"].includes(target) && !edge)
      edge=mode==="portrait"?"top":"left";
    if(areaSource(target)===item.id) {
      if(edge) insert(target,item.id,edge);
      return;
    }
    action("place",target,existing??item.id,edge);
  }
  function browse(target,placement) {
    if(hasModal() || page==="chat") return;
    const ids=leaves(shownTree());
    target=target??focused??ids.find(instrument)??ids.find(id=>id==="quote")??ids[0];
    const name=target==="quote"?$("pair").textContent:available.get(target);
    const edge=placement?.edge;
    series.browse({name,target,mobile:mode==="portrait",active:new Set(ids),edge,
      placeChart:!!placement,
      label:placement?(edge?"Split "+name+" · "+edge:isEmptyArea(target)?"Fill empty area":"Replace "+name):"",
      choose(item,where) {
        if(placement && (!item || where)) return insert(target,item?.id??"quote",where,placement.ratio);
        showSeries(item,target,where,true);
      }});
  }
  function share(text) {
    if(mode!=="desktop") {
      location.hash="chat";
      main.dataset.page="chat";render();
    } else if(!chat.detached) {
      if(focused && focused!=="room") {focused=null;render();}
      if(!leaves(tree()).includes("room")) change(split("x",sizedTree(),"room"),"room");
    }
    room.ownerDocument.defaultView.focus();
    document.dispatchEvent(new CustomEvent("afterbell:insert",{detail:text}));
  }
  document.addEventListener("afterbell:browse-tickers",()=>{
    series.browse({insert:true,owner:room.ownerDocument,label:"Choose a ticker to add to your draft.",
      choose:item=>document.dispatchEvent(new CustomEvent("afterbell:insert",{detail:tagFor(item)}))});
  });
  $("browse-charts").innerHTML=icon("search")+"<span>Charts</span>";
  $("browse-charts").onclick=()=>browse("quote");
  $("desk-charts").onclick=()=>{dialog.close();browse();};
  document.addEventListener("keydown",e=>{
    if((e.metaKey || e.ctrlKey) && e.code==="KeyK" && !hasModal() && page!=="chat") {
      e.preventDefault();browse();
    }
  });
  document.addEventListener("afterbell:symbol",e=>{
    const item=lookup(e.detail);
    if(!item || item.external) return;
    if(mode!=="desktop") {location.hash="markets";main.dataset.page="markets";render();}
    showSeries(item);
    window.focus();
  });
  function preview(id,edge,ratio=.5) {
    const r=geometry?.panes.get(id);
    marker.hidden=!r;
    if(!r) return;
    const rect={...r};
    if(edge==="left" || edge==="right") {
      const at=Math.round(r.w*ratio);
      rect.w=edge==="left"?at:r.w-at;
      if(edge==="right") rect.x+=at;
    }
    if(edge==="top" || edge==="bottom") {
      const at=Math.round(r.h*ratio);
      rect.h=edge==="top"?at:r.h-at;
      if(edge==="bottom") rect.y+=at;
    }
    position(marker,rect);
  }
  const menu=areaMenu({preview,action});
  function options({id,edge,x,y,widget,pick,ratio}) {
    if(hasModal() || !geometry.panes.has(id)) return;
    const ids=leaves(shownTree());
    select(id);
    menu.open({id,edge,x,y,widget,ratio,pick,anchor:panes.get(id),catalog:available,
      pop:mode==="desktop" && (id==="room"||chat.detached),detached:chat.detached,
      split:page!=="chat",multiple:ids.length>1,focused:!!focused,
      visible:new Set(ids),canUndo:page!=="chat" && history.get(mode)?.length>0});
  }
  function syncBar() {
    if(mode!=="desktop" || !geometry) return;
    desk.update({active,title:available.get(active),tree:tree(),canUndo:!!history.get(mode)?.length});
  }
  function select(id) {
    if(geometry?.panes.has(id) && active!==id) {
      active=id;
      syncBar();
    }
  }
  for(const event of ["pointerdown","focusin"]) main.addEventListener(event,e=>{
    select(e.target.closest("[data-area]")?.dataset.area);
  },true);
  function command(key,anchor) {
    if(mode!=="desktop") return;
    if(key==="refresh") return syncBar();
    if(hasModal()) return;
    menu.close();
    if(key==="settings" || key==="layout") return openDialog(active,key==="settings");
    if(key==="widget") return addWidget(active);
    if(key==="charts") return browse(active);
    if(key==="undo") return undo();
    if(key==="reset") return reset();
    if(key==="close") return action("remove",active);
    if(["area","right","bottom"].includes(key)) {
      const where=(anchor??$("desk-selected")).getBoundingClientRect();
      options({id:active,x:where.left,y:where.bottom+4,edge:key==="area"?preferredSide(active):key,pick:key!=="area"});
    }
  }
  const desk=deskBar({command,restore,validTree,insert,charts:(id,edge,ratio)=>browse(id,{edge,ratio}),
    install:(id,edge,ratio)=>widgets.addToDesk(key=>insert(id,key,edge,ratio))});
  widgets.onNeedArea(key=>insert(active,key,isEmptyArea(active)?null:preferredSide(active)));
  $("desk-new").onclick=()=>{dialog.close();addWidget(active);};
  $("desk-rpc").onclick=()=>{dialog.close();settings();};
  function openDialog(id,general=false) {
    if(chat.detached && room.ownerDocument.hasFocus()) window.focus();
    select(id);
    $("layout-title").textContent=general?"Settings":"Layout";
    render();
    dialog.present();
  }
  for(const button of document.querySelectorAll(".layout-button")) {
    button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M15 4v16M3 14h12"/></svg>';
    button.onclick=()=>openDialog(button.closest("[data-area]")?.dataset.area);
  }
  function reset() {
    if(chat.detached && mode==="desktop") chat.dock();
    remember();
    prefs[mode]={tree:initialDesk(mode),adaptive:mode==="desktop"};
    showDefaultViews();
    render();
    save();
  }
  function showDefaultViews() {
    focused=null;
    active=undefined;
    main.scrollLeft=main.scrollTop=0;
    if(mode!=="desktop") return;
    widgets.showMarkets();
    if($("market").classList.contains("show-trades")) $("trades-toggle").click();
  }
  $("layout-reset").onclick=reset;
  function restore(next) {
    if(chat.detached) chat.dock();
    remember();
    prefs[mode].tree=next;
    prefs[mode].adaptive=false;
    showDefaultViews();
    save();
    render();
  }
  const preset=$("desk-preset");
  const presets=createSelect(preset,[["","Layouts"]],"");
  preset.onchange=()=>{
    if(!preset.value) return;
    const kind=preset.value;
    presets.setValue("");
    restore(marketDesk(mode,kind));
  };
  $("edit-areas").onclick=()=>{
    dialog.close();
    const box=panes.get(active).getBoundingClientRect();
    options({id:active,x:box.x+12,y:box.y+12,edge:"right"});
  };
  function resize(bar,value) {
    // When the chat is in another window, edit the corresponding branch of
    // the saved tree so that docking restores the surrounding layout.
    if(!dragStart) dragStart=structuredClone(prefs[mode]);
    const target=branch(tree(),leaves(bar.node.a)[0],leaves(bar.node.b)[0]);
    if(!target) return;
    prefs[mode].adaptive=false;
    target.ratio=bar.size?value/bar.size:.5;
    render();
  }
  function commit() {
    if(dragStart) remember(dragStart);
    dragStart=null;
    syncBar();
    save();
  }
  const handles=new Map();
  function handle(id) {
    if(handles.has(id)) return handles.get(id);
    let el=$(id);
    if(!el) {
      el=document.createElement("div");
      el.id=id;
      el.className="ui-splitter";
      el.setAttribute("role","separator");
      el.tabIndex=0;
      main.append(el);
    }
    const result={el};
    result.set=createSplitter(el,{resize:value=>resize(result.bar,value),commit,cancel(){
        if(!dragStart) return;
        prefs[mode]=dragStart;
        dragStart=null;
        render();
      },
      configure:()=>openDialog(leaves(result.bar.node.a)[0])});
    handles.set(id,result);
    return result;
  }
  function separators(bars) {
    const used=new Set();
    for(const [i,bar] of bars.entries()) {
      const left=leaves(bar.node.a),right=leaves(bar.node.b);
      const id=bar.node.a==="room" || bar.node.b==="room"?"chat-split":
        (left.includes("quote") && right.includes("market") || right.includes("quote") && left.includes("market"))?
          "list-split":"area-split-"+i;
      const current=handle(id),el=current.el;
      used.add(id);
      current.bar=bar;
      el.hidden=false;
      const first=available.get(left[0]),second=available.get(right[0]);
      el.setAttribute("aria-label","Resize "+first+" and "+second);
      el.setAttribute("aria-controls",[...left,...right].map(key=>panes.get(key).id).join(" "));
      current.set({...bar,description:bar.value+" px · "+(bar.size-bar.value)+" px"});
      position(el,bar.rect);
    }
    for(const [id,{el}] of handles) if(!used.has(id)) el.hidden=true;
  }
  handle("chat-split");
  handle("list-split");
  function slider(key,bar,id,label) {
    const field=$(key+"-size-field");
    field.hidden=!bar;
    if(!bar) return;
    const input=field.querySelector("input"),reverse=leaves(bar.node.b).includes(id);
    const from=n=>reverse?bar.size-n:n;
    const value=from(bar.value);
    const title=label+(bar.vertical?" width":" height");
    field.querySelector(".bar span").textContent=title;
    input.setAttribute("aria-label",title);
    setSlider(input,value,from(reverse?bar.max:bar.min),from(reverse?bar.min:bar.max));
    field.querySelector("output").textContent=value+" px";
    input.oninput=()=>resize(bar,from(input.valueAsNumber));
    input.onchange=commit;
  }
  const textInput=$("text-size-field").querySelector("input");
  textInput.oninput=()=>{prefs[mode].text=textInput.valueAsNumber;render();};
  textInput.onchange=save;
  function controls(bars,text) {
    const nearest=id=>bars.findLast(bar=>bar.node.a===id || bar.node.b===id);
    const chatBar=nearest("room"),chartBar=nearest("quote");
    const empty=isEmptyArea(active);
    const widgetBar=vertical=>(empty || active?.startsWith("widget:")) && bars.findLast(bar=>
      bar.vertical===vertical && leaves(bar.node).includes(active));
    slider("chat",chatBar,"room","Chat");
    slider("chart",chartBar===chatBar?null:chartBar,"quote","Chart");
    slider("widget-width",widgetBar(true),active,empty?"Area":"Widget");
    slider("widget-height",widgetBar(false),active,empty?"Area":"Widget");
    setSlider(textInput,text,12,20);
    $("text-size-field").querySelector("output").textContent=text+" px";
    $("edit-areas").hidden=page==="chat";
    $("desk-options").hidden=page==="chat";
    $("desk-tools").hidden=mode!=="desktop";
    if(preset.dataset.mode!==mode) {
      preset.dataset.mode=mode;
      presets.setOptions([["","Layouts"],...(mode==="desktop"?layouts:[["bitcoin","BTC and sentiment"],["solana","Solana"]])],"");
    }
    $("layout-guide").textContent=page==="chat"?"Open Markets to arrange chart and widget areas.":
      mode==="desktop"?"Click a corner or drag it inward to split an area. Choose a widget in the empty space when ready. Right-click an edge for area options.":
        "Tap a corner to create an empty area. Drag a divider to resize, then choose a widget.";
  }

  function makePane(id,title) {
    const el=document.createElement("section");
    if(isEmptyArea(id)) {
      el.className="empty-area";
      el.id="empty-area";
      el.innerHTML='<button type="button" aria-label="Choose widget" aria-haspopup="dialog">'+icon("plus")+'<span>Choose widget</span></button>';
      el.querySelector("button").onclick=()=>addWidget(id);
    } else if(instrument(id)) {
      el.className="series-panel";
      el.id="area-"+id.replaceAll(":","-");
    } else if(id.startsWith("chart:")) {
      el.className="pair-chart";
      el.id="area-chart-"+id.slice(6);
    } else if(id.startsWith("widget:")) {
      el.className="widget-card standalone";
      const source=areaSource(id);
      el.id=source===pumpArea?"area-pump-launches":trendingAreas.has(source)?
        "area-"+source.slice(7).replace(":","-"):"area-widget-"+id.slice(7);
    } else {
      el.id=id+"-area";
      el.className="aux-area";
      el.innerHTML='<div class="market-heading"><h2></h2><div class="widget-actions action-row"></div></div>';
      const heading=el.querySelector("h2"),logo=widgetLogo(id);
      if(logo) heading.append(logo," ");
      heading.append(title);
      if(id==="trades") el.querySelector(".widget-actions").append(settingsControl("Trades RPC settings",settings));
    }
    // Keep the entire source identifier. Even a widget ending in "-copy-2"
    // must remain distinct from another widget's second instance.
    if(id!==areaSource(id)) el.id="instance-"+id.split("~")[1]+"-"+el.id.split("~")[0];
    main.append(el);
    return el;
  }
  function display(ids,visible) {
    const panels=new Map(),pairs=new Map(),instruments=new Map(),launches=new Set();
    const rankings=new Map(),dexPanels=new Map();
    for(const id of ids) {
      if(!panes.has(id)) panes.set(id,makePane(id,available.get(id)));
      if(areaSource(id)===pumpArea) launches.add(panes.get(id));
      else if(trendingAreas.has(areaSource(id))) rankings.set(panes.get(id),id);
      else if(dexAreas.has(areaSource(id))) {
        if(visible.has(id)) dexPanels.set(id,panes.get(id));
      }
      else if(id.startsWith("widget:")) panels.set(id,panes.get(id));
      if(id.startsWith("chart:")) pairs.set(id,panes.get(id));
      if(instrument(id) && visible.has(id)) instruments.set(id,panes.get(id));
    }
    series.dock(instruments,browse,share,(id,item)=>{
      const suffix=id.slice(areaSource(id).length);
      if(suffix || ids.has(item.id)) {
        const dest=suffix && !ids.has(item.id+suffix)?item.id+suffix:nextArea(baseTree(),item.id);
        action("place",id,dest,null);
      } else showSeries(item,id,null,true);
    });
    charts.dock(pairs);
    for(const [id,el] of panes) {
      if(id==="room" && chat.detached) continue;
      if((id.includes(":") || isEmptyArea(id)) && !ids.has(id)) {el.remove();panes.delete(id);continue;}
      el.dataset.area=id;
      el.hidden=!visible.has(id);
      el.tabIndex=-1;
      if(!el.hasAttribute("aria-label") || id.startsWith("widget:")) el.setAttribute("aria-label",available.get(id)??titles.get(id));
    }
    const tradesHost=ids.has("trades")?panes.get("trades"):null;
    const widgetHost=ids.has("widgets")?panes.get("widgets"):null;
    trades.dock(tradesHost);
    if(!widgetHost && $("widget-switch").hidden && $("market").classList.contains("show-trades")) $("trades-toggle").click();
    widgets.dock(widgetHost,panels);
    dockLaunches(launches);
    dockTrending(rankings);
    dex.dock(dexPanels);
    main.classList.toggle("no-chat",mode==="desktop" && !visible.has("room"));
    $("nav-layout").hidden=page!=="markets" || visible.has("market");
  }
  function render() {
    const style=getComputedStyle(main);
    const px=name=>parseFloat(style.getPropertyValue("--"+name));
    const next=style.getPropertyValue("--layout").trim();
    const nextPage=next==="desktop"?"desk":main.dataset.page;
    if(next!==mode || nextPage!==page) {
      mode=next;page=nextPage;focused=null;dragStart=null;
      menu.close();
      main.scrollLeft=main.scrollTop=0;
      if(next!=="desktop" && chat.detached) return chat.dock();
    }
    if(prefs[mode].adaptive && !dragStart) {
      const wide=leaves(tree()).includes("series:BTC");
      if(wide!==(innerWidth>=1120)) {
        prefs[mode].tree=initialDesk(mode);
        focused=null;
        menu.close();
      }
    }
    $("desk-bar").hidden=mode!=="desktop";
    available=catalog();
    const text=prefs[mode].text??px("text-default");
    main.style.setProperty("--chat-text",text+"px");
    if(chat.detached) room.style.setProperty("--chat-text",(prefs.desktop.text??14)+"px");
    const pinned=feed.clientHeight>0 && feed.scrollHeight-feed.clientHeight-feed.scrollTop<2;
    const full=shownTree();
    if(!leaves(full).includes(focused)) focused=null;
    const layout=focused||full;
    const signature=JSON.stringify([mode,page,leaves(full),focused,chat.detached]);
    if(rendered!==signature) {
      rendered=signature;
      display(new Set(leaves(full)),new Set(leaves(layout)));
    }
    const width=main.clientWidth,height=main.clientHeight,side=mode==="landscape";
    const gutter=px("gutter");
    const emptySize={w:px("ui-touch")+2*px("pane-x"),h:px("ui-touch")+2*px("pane-y")};
    const mobile=mode!=="desktop";
    const minimum=id=>{
      if(isEmptyArea(id)) return emptySize;
      if(dexAreas.has(areaSource(id))) return {w:Math.min(width,292),h:areaSource(id)===gmgn?340:315};
      if(id.startsWith("widget:")) return widgetMinimum(panes.get(id));
      if(instrument(id)) return {w:mobile?Math.min(width,288):300,h:id.startsWith("tv:")?320:216};
      if(id.startsWith("chart:")) return {w:mobile?Math.min(width,292):308,h:230};
      const size={
        quote:[mobile?Math.min(width,side?250:284):300,mobile?(side?245:px("chart-min")):282],
        room:[mobile?width:308,mobile?height:322],market:[Math.min(width,258),side?157:178],
        trades:[Math.min(width,242),155],widgets:[Math.min(width,244),150]
      }[id];
      return {w:size[0],h:size[1]};
    };
    function automatic(node,size) {
      if(node.b==="room") return size-(size<990?335:Math.max(355,size/3.13));
      if(node.axis==="x" && node.a?.a==="series:BTC" && node.a?.b==="series:FNG") return width*.345;
      if((node.a==="series:BTC" && node.b==="series:FNG") ||
        (node.a==="series:KRW-BTC" && node.b==="series:USDKRW")) return size-px("list-default");
      if(node.a==="quote" && node.b==="market") return side?Math.min(size*1.2/2.2,size-266):size-px("list-default");
      return size/2;
    }
    geometry={...arrange(layout,{w:width,h:height},gutter,minimum,automatic),gutter,minimum};
    if(!geometry.panes.has(active)) active=geometry.panes.keys().next().value;
    syncBar();
    for(const [id,rect] of geometry.panes) position(panes.get(id),rect);
    separators(geometry.bars);
    controls(geometry.bars,text);
    main.classList.toggle("maximized",!!focused);
    if(pinned) feed.scrollTop=feed.scrollHeight;
    onVisible();
  }
  widgets.onChange(removed=>{
    const previous=JSON.stringify(prefs);
    clean(removed);
    if(JSON.stringify(prefs)!==previous) save();
    rendered=null;
    render();
  });
  document.addEventListener("afterbell:chart",()=>{
    if(focused && focused!=="quote") {focused=null;render();}
    if(!leaves(baseTree()).includes("quote")) {
      const ids=leaves(baseTree());
      const target=ids.find(id=>id==="market"||id==="trades")??ids[0];
      change(placeArea(sizedTree(),target,"quote","top"),"quote");
    }
    if(!panes.get("quote").hidden) panes.get("quote").scrollIntoView({block:"nearest",inline:"nearest"});
  });
  enableDocking({main,options,menu,action,chat,preview,geometry:()=>geometry,
    canDrag:()=>!focused && page!=="chat",splitCorner,maximize,undo,openDialog,
    canUndo:target=>page!=="chat" && (!hasModal() || $("layout-dialog").contains(target)),
    restore:()=>{if(focused) maximize(focused);}});
  new ResizeObserver(render).observe(main);
  window.addEventListener("resize",render);
  return render;
}

