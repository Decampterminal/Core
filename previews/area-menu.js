import {dismissControls} from "../frontend/ui.js";
import {areaSource,edges,isChartArea,isEmptyArea,repeatable} from "./area-tree.js";
import {widgetLogo} from "./widget-logo.js";

const names={left:"Left",right:"Right",top:"Above",bottom:"Below"};
const symbols={
  left:'<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M11 4v16M7 9v6m-2-3h4"/>',
  top:'<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 12h18M12 5v5m-2.5-2.5h5"/>',
  change:'<path d="M3 7h17l-4-4m4 14H3l4 4"/>',
  focus:'<path d="M8 4H4v4m12-4h4v4M8 20H4v-4m12 4h4v-4"/>',
  pop:'<path d="M10 5H4v15h15v-6M13 4h7v7M20 4 10 14"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  layout:'<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M15 4v16M3 13h12"/>',
  undo:'<path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12h-4"/>',
  back:'<path d="M20 12H4l7-7m-7 7 7 7"/>',
  add:'<path d="M5 12h14M12 5v14"/>',
  insert:'<path d="m9 5 7 7-7 7"/>',
  chart:'<path d="M3 17V5m0 12h18M7 14l4-4 3 2 5-6"/>'
};
export function icon(key) {
  const flip=key==="right" || key==="bottom";
  return '<svg aria-hidden="true" viewBox="0 0 24 24"'+(flip?' style="transform:rotate(180deg)"':'')+'>'+
    symbols[key==="right"?"left":key==="bottom"?"top":key]+'</svg>';
}

// The menu is outside every scroll container, including the chart canvas.
export function areaMenu({preview,action}) {
  const menu=document.createElement("div");
  menu.id="area-menu";
  menu.setAttribute("role","menu");
  menu.setAttribute("aria-label","Area options");
  menu.hidden=true;
  document.body.append(menu);
  let state,choosing=false,side;
  function close(focus=false) {
    if(menu.hidden) return;
    const anchor=state.anchor;
    menu.hidden=true;
    menu.replaceChildren();
    preview();
    if(focus && anchor?.isConnected) anchor.focus({preventScroll:true});
  }
  function position() {
    const margin=6,limit=innerHeight-2*margin;
    menu.style.maxHeight=limit+"px";
    menu.style.left=Math.max(margin,Math.min(state.x,innerWidth-menu.offsetWidth-margin))+"px";
    menu.style.top=Math.max(margin,Math.min(state.y,innerHeight-menu.offsetHeight-margin))+"px";
    menu.scrollTop=0;
  }
  function button(text,key,click,note) {
    const b=document.createElement("button");
    b.setAttribute("role","menuitem");
    b.type="button";
    b.innerHTML=icon(key);
    const caption=document.createElement("span");
    caption.textContent=text;
    b.append(caption);
    if(note) {
      const detail=document.createElement("small");
      detail.textContent=note;
      b.append(detail);
    }
    b.onclick=click;
    return b;
  }
  function run(command,component) {
    const current=state;
    close();
    action(command,current.id,component,side,current.ratio);
  }
  function header(text) {
    const h=document.createElement("strong");
    h.textContent=text;
    menu.append(h);
  }
  function choices(edge) {
    choosing=true;
    side=edge;
    preview(state.id,edge,state.ratio);
    const back=button(edge?"Split "+names[edge].toLowerCase():"Change area","back",first);
    back.className="area-back";
    menu.replaceChildren(back);
    const browse=button("Chart…","chart",()=>run("browse"));
    browse.dataset.library="";
    browse.setAttribute("aria-haspopup","dialog");
    const filling=!edge && isEmptyArea(state.id);
    if(edge) menu.append(button("Empty area","layout",()=>run("insert","empty")));
    menu.append(browse,button(filling?"Choose widget…":"Add widget…","add",()=>run("widget")));
    for(const [id,label] of state.catalog) {
      if(areaSource(id)!==id || isEmptyArea(id) || isChartArea(id)) continue;
      const onDesk=[...state.visible].some(key=>areaSource(key)===id);
      const copy=(edge || filling) && repeatable(id) && onDesk;
      if(id===state.id && !copy) continue;
      const used=state.visible.has(id);
      const dock=id==="room" && state.detached;
      const item=button(label,dock?"pop":copy?"add":used?"change":"add",()=>run("insert",id),
        dock?"Dock":copy?"Copy":used?(edge?"Move":"Swap"):undefined);
      const logo=widgetLogo(id);
      if(logo) item.firstElementChild.replaceWith(logo);
      item.dataset.component=id;
      menu.append(item);
    }
    position();
    (back.nextElementSibling||back).focus({preventScroll:true});
  }
  function first() {
    choosing=false;
    state.ratio=undefined;
    side=state.edge;
    preview();
    menu.replaceChildren();
    header(state.catalog.get(state.id)??"Chat");
    if(state.split && !state.focused) {
      const directions=document.createElement("div");
      directions.className="area-split action-row";
      for(const edge of edges) {
        const b=button(names[edge],edge,()=>choices(edge));
        b.setAttribute("aria-label","Split "+names[edge].toLowerCase());
        b.dataset.edge=edge;
        if(edge===state.edge) b.dataset.nearest="";
        b.onpointerenter=b.onfocus=()=>preview(state.id,edge);
        b.onpointerleave=b.onblur=()=>{if(!choosing)preview();};
        directions.append(b);
      }
      menu.append(directions);
      if(repeatable(state.id)) menu.append(button("Duplicate area","add",()=>run("duplicate")));
      if(state.widget) menu.append(button("Place widget here","insert",()=>run("place",state.widget)));
    }
    if(state.split) menu.append(button("Change area","change",()=>choices(null)));
    if(state.multiple) menu.append(button(state.focused?"Restore areas":"Maximize area","focus",()=>run("focus")));
    if(state.pop) menu.append(button(state.detached?"Dock chat":"Pop out chat","pop",()=>run("pop")));
    if(state.canUndo) menu.append(button("Undo layout change","undo",()=>run("undo")));
    menu.append(button("Layout settings","layout",()=>run("layout")));
    if(state.multiple) menu.append(button("Close area","close",()=>run("remove")));
    position();
    menu.focus({preventScroll:true});
  }
  function open(next) {
    dismissControls();
    state=next;
    menu.hidden=false;
    menu.tabIndex=-1;
    if(next.pick) choices(next.edge);
    else first();
  }
  function outside(e) {if(!menu.hidden && !menu.contains(e.target)) close();}
  document.addEventListener("pointerdown",outside,true);
  document.addEventListener("focusin",outside);
  menu.oncontextmenu=e=>e.preventDefault();
  window.addEventListener("resize",()=>close());
  window.addEventListener("blur",()=>close());
  menu.onkeydown=e=>{
    const list=[...menu.querySelectorAll("button")],i=list.indexOf(e.target);
    if(e.key==="Escape" || e.key==="Tab") {e.preventDefault();return close(true);}
    if(choosing && (e.key==="ArrowLeft" || e.key==="Backspace")) {e.preventDefault();return first();}
    const jump={ArrowDown:(i+1)%list.length,ArrowUp:i<=0?list.length-1:i-1,
      ArrowLeft:Math.max(i-1,0),ArrowRight:Math.min(i+1,list.length-1),Home:0,End:list.length-1};
    if(Object.hasOwn(jump,e.key)) {
      e.preventDefault();
      list[jump[e.key]].focus();
    }
  };
  return {open,close,get visible(){return !menu.hidden;}};
}

