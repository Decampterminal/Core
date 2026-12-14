import {hasModal,dismissControls} from "../frontend/ui.js";
import {hitTest} from "./area-tree.js";

const editable="input,textarea,[contenteditable=true]";
const header="[data-area]>.bar,[data-area]>.market-heading,.widget-card>.bar";
const interactive="a,button:not(#peer-button),select,[role=button],"+editable;

// The chat title also opens peer settings on click. A drag ending on the
// same element must not deliver that click after a move or a cancelled drop.
function consumeTitleClick(target) {
  const title=target.closest("#peer-button");
  if(!title) return;
  const stop=event=>{event.preventDefault();event.stopImmediatePropagation();};
  title.addEventListener("click",stop,{capture:true,once:true});
  setTimeout(()=>title.removeEventListener("click",stop,true),0);
}

// The detached heading and its listeners travel with the room. Captured
// pointer coordinates continue past the child window's client bounds.
function returnChat({heading,chat,canDrag,target,preview,action}) {
  heading.addEventListener("pointerdown",e=>{
    if(!chat.detached || !canDrag() || !e.isPrimary || e.button!==0 ||
      hasModal() || e.target.closest(interactive)) return;
    const doc=heading.ownerDocument,child=doc.defaultView;
    if(hasModal(doc)) return;
    const controller=new AbortController(),{signal}=controller;
    const pointer=e.pointerId,origin=e.target;
    origin.setPointerCapture(pointer);
    if(!origin.closest("#peer-button")) e.preventDefault();
    function project(event) {
      const {clientX,clientY,screenX,screenY}=event;
      if(clientX>=0 && clientY>=0 && clientX<child.innerWidth && clientY<child.innerHeight) return;
      const frame=Math.max(0,(window.outerWidth-window.innerWidth)/2);
      const x=screenX-window.screenX-frame;
      const y=screenY-window.screenY-Math.max(0,window.outerHeight-window.innerHeight-frame);
      if(x<0 || y<0 || x>=innerWidth || y>=innerHeight || !canDrag() || hasModal()) return;
      return target(x,y,false);
    }
    function cancel() {
      controller.abort();
      if(origin.hasPointerCapture(pointer)) origin.releasePointerCapture(pointer);
      heading.classList.remove("returning");
      preview();
    }
    heading.addEventListener("pointermove",event=>{
      if(event.pointerId!==pointer) return;
      if(Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<6) return;
      heading.classList.add("returning");
      const hit=project(event);
      preview(hit?.id,hit?.edge);
    },{signal});
    heading.addEventListener("pointerup",event=>{
      if(event.pointerId!==pointer) return;
      const hit=project(event);
      if(heading.classList.contains("returning")) consumeTitleClick(origin);
      cancel();
      if(hit) action("place",hit.id,"room",hit.edge);
    },{signal});
    for(const name of ["lostpointercapture","pointercancel"]) heading.addEventListener(name,cancel,{signal});
    for(const name of ["pagehide","blur"]) child.addEventListener(name,cancel,{signal});
    doc.addEventListener("keydown",event=>{if(event.key==="Escape") cancel();},{signal});
  });
}

export function enableDocking({main,options,menu,action,chat,preview,geometry,canDrag,canUndo,splitCorner,maximize,undo,openDialog,restore}) {
  let drag,hover,cornerPanel;
  const coords=(x,y)=>{
    const rect=main.getBoundingClientRect();
    return [x-rect.x+main.scrollLeft,y-rect.y+main.scrollTop];
  };
  const target=(x,y,center)=>hitTest(geometry().panes,...coords(x,y),center);
  returnChat({heading:main.querySelector("#room>.bar"),chat,canDrag,target,preview,action});
  const point=el=>{
    const box=el.getBoundingClientRect();
    return {x:Math.max(6,box.left+Math.min(34,box.width/2)),y:Math.max(6,box.top+Math.min(24,box.height/2))};
  };
  const widgetId=e=>{
    const card=e.target.closest("[data-widget-id]");
    return card?"widget:"+card.dataset.widgetId:undefined;
  };
  document.addEventListener("contextmenu",e=>{
    if(e.target!==document.body && !main.contains(e.target)) return;
    if(e.target.closest(editable) || hasModal()) return;
    const {x,y}=e.clientX || e.clientY?{x:e.clientX,y:e.clientY}:point(e.target);
    const hit=target(x,y,false);
    if(!hit) return;
    e.preventDefault();
    cancel();
    options({...hit,x,y,widget:widgetId(e)});
  },true);
  main.addEventListener("scroll",()=>menu.close(),{passive:true});
  main.addEventListener("dblclick",e=>{
    const el=e.target.closest("[data-area]");
    if(!el || !e.target.closest(header) || e.target.closest("button,a,"+editable)) return;
    e.preventDefault();
    maximize(el.dataset.area);
  });
  document.addEventListener("keydown",e=>{
    if(e.defaultPrevented || e.isComposing || menu.visible) return;
    if((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==="z") {
      const typing=e.target.isContentEditable || e.target.closest("textarea,input:not([type=range])");
      if(!typing && canUndo(e.target)) {
        e.preventDefault();
        if(!e.repeat) undo();
      }
      return;
    }
    if(hasModal()) return;
    if(e.key==="Escape") {
      if(drag) cancel();
      else restore();
      return;
    }
    if(e.target.closest(editable)) return;
    const node=e.target.closest("[data-area],.ui-splitter")||hover;
    const hit=node?.ownerDocument===document && node.isConnected && !node.hidden?point(node):{x:20,y:20};
    const item=target(hit.x,hit.y,false);
    if(!item) return;
    if(e.key==="ContextMenu" || e.shiftKey && e.key==="F10") {
      e.preventDefault();
      options({...item,...hit,widget:widgetId(e)});
    } else if(e.ctrlKey && e.code==="Space") {
      e.preventDefault();
      maximize(item.id);
    } else if(e.altKey && e.code==="KeyL") {
      e.preventDefault();
      openDialog(item.id);
    } else if(e.altKey && e.code==="KeyZ") {
      e.preventDefault();
      undo();
    }
  });
  function corner(el,e) {
    const b=el.getBoundingClientRect();
    const dx=Math.min(Math.abs(e.clientX-b.left),Math.abs(b.right-e.clientX));
    const dy=Math.min(Math.abs(e.clientY-b.top),Math.abs(b.bottom-e.clientY));
    const reach=e.pointerType==="touch"?Math.min(44,b.width/2,b.height/2):14;
    if(dx<reach && dy<reach) return (e.clientY<b.top+b.height/2?"top":"bottom")+"-"+(e.clientX<b.left+b.width/2?"left":"right");
  }
  function clearCorner() {
    if(cornerPanel) delete cornerPanel.dataset.corner;
    cornerPanel=null;
  }
  main.addEventListener("pointerleave",clearCorner);
  main.addEventListener("scroll",clearCorner,{passive:true});
  main.addEventListener("pointerover",e=>{hover=e.target.closest("[data-area],.ui-splitter");});
  main.addEventListener("pointerdown",e=>{
    if(!e.isPrimary || e.button!==0 || hasModal() || !canDrag() || drag ||
      e.target.closest(interactive)) return;
    const panel=e.target.closest("[data-area]");
    if(!panel) return;
    clearCorner();
    const fromCorner=corner(panel,e);
    if(!fromCorner && !e.target.closest(header)) return;
    const id=fromCorner?panel.dataset.area:widgetId(e)||panel.dataset.area;
    drag={panel,id,x:e.clientX,y:e.clientY,fromCorner,pointer:e.pointerId};
    // Capture on the actual title. A click without movement can still
    // participate in a double-click on that title.
    drag.origin=e.target;
    drag.origin.setPointerCapture(e.pointerId);
    if(!e.target.closest("#peer-button")) e.preventDefault();
  });
  function project(e) {
    const {clientX:x,clientY:y}=e;
    if(x<0||y<0||x>=innerWidth||y>=innerHeight) {
      preview();
      if(!drag.fromCorner && drag.id==="room") return {pop:true};
      return;
    }
    if(drag.fromCorner) {
      // A corner only splits its own pane. Crossing a divider must not
      // move the original widget or swap it with a neighboring view.
      const r=geometry().panes.get(drag.id);
      const [px,py]=coords(x,y);
      if(!r || px<r.x || py<r.y || px>r.x+r.w || py>r.y+r.h) {preview();return;}
      const horizontal=Math.abs(x-drag.x)>Math.abs(y-drag.y);
      const [vertical,side]=drag.fromCorner.split("-");
      return splitCorner(drag.id,horizontal?side:vertical,horizontal?px-r.x:py-r.y);
    }
    const hit=target(x,y,true);
    if(!hit || hit.id===drag.id) {preview();return;}
    preview(hit.id,hit.edge);
    return hit;
  }
  main.addEventListener("pointermove",e=>{
    if(!drag && e.pointerType==="mouse" && !e.buttons) {
      const panel=e.target.closest("[data-area]");
      const at=panel && !e.target.closest(interactive) && !menu.visible && canDrag() && corner(panel,e);
      if(!at || panel!==cornerPanel) clearCorner();
      if(at && at!==panel.dataset.corner) {
        cornerPanel=panel;
        panel.dataset.corner=at;
      }
      return;
    }
    if(e.pointerId!==drag?.pointer) return;
    if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6) return;
    if(!drag.moved) {
      dismissControls();
      drag.moved=true;
      main.classList.add("moving-area");
    }
    project(e);
  });
  function cancel() {
    if(!drag) return;
    const {origin,pointer}=drag;
    drag=null;
    if(origin.hasPointerCapture(pointer)) origin.releasePointerCapture(pointer);
    main.classList.remove("moving-area");
    preview();
  }
  main.addEventListener("pointerup",e=>{
    if(e.pointerId!==drag?.pointer) return;
    const {moved,fromCorner,id,panel}=drag;
    const hit=moved?project(e):null;
    if(moved || fromCorner) consumeTitleClick(drag.origin);
    cancel();
    if(fromCorner) {
      if(!panel.isConnected || panel.hidden || (moved && !hit)) return;
      const {edge,ratio}=hit??splitCorner(id,fromCorner);
      return action("insert",id,"empty",edge,ratio);
    }
    if(hit?.pop) return chat.open({x:e.screenX-100,y:e.screenY-28});
    if(hit) return action("place",hit.id,id,hit.edge);
  });
  for(const name of ["lostpointercapture","pointercancel"]) {
    main.addEventListener(name,e=>{if(e.pointerId===drag?.pointer)cancel();});
  }
  window.addEventListener("blur",cancel);
  window.addEventListener("resize",cancel);
}

