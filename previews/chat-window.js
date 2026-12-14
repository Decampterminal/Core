import {bindControls,dismissControls} from "../frontend/ui.js";

const room=document.getElementById("room");

// The original document still owns the signer, SQLite writer, live peers and
// every event handler. Only the live DOM moves between same-origin windows.
export const roomQuery=selector=>document.querySelector(selector) ??
  (room.ownerDocument===document?null:room.ownerDocument.querySelector(selector));

const icon=back=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 5H4v15h15v-6"/>'+
  (back?'<path d="M10 8v6h6M10 14 20 4"/>':'<path d="M13 4h7v7M20 4 10 14"/>')+'</svg>';

export function chatWindow({change,notify}) {
  const toggle=document.getElementById("pop-chat");
  const main=room.parentNode,feed=document.getElementById("feed"),input=room.querySelector("#composer input");
  let popup,watch,layers,anchor;
  function label(back) {
    toggle.innerHTML=icon(back);
    toggle.dataset.tip=back?"Dock chat":"Pop out chat";
    toggle.setAttribute("aria-label",toggle.dataset.tip);
  }
  function remember() {
    const latest=feed.scrollHeight-feed.clientHeight-feed.scrollTop<3;
    const y=feed.scrollTop,start=input.selectionStart,end=input.selectionEnd;
    return ()=>{
      feed.scrollTop=latest?feed.scrollHeight:y;
      input.setSelectionRange(start,end);
      input.focus({preventScroll:true});
    };
  }
  function dock(close=true) {
    if(!popup) return;
    const old=popup,doc=room.ownerDocument;
    popup=null;
    clearInterval(watch);
    dismissControls(doc,true);
    const restore=remember();
    for(const layer of layers) document.body.append(layer);
    main.insertBefore(room,anchor?.parentNode===main?anchor:null);
    room.style.removeProperty("--chat-text");
    label(false);
    if(close && !old.closed) old.close();
    change(false);
    restore();
  }
  function open(position) {
    if(popup) {popup.focus();return;}
    const rect=room.getBoundingClientRect();
    const w=Math.min(720,Math.max(360,Math.round(rect.width||430)));
    const h=Math.min(1000,Math.max(440,Math.round(rect.height||680)));
    const x=Math.round(position?.x??window.screenX+Math.max(20,innerWidth-w-24));
    const y=Math.round(position?.y??window.screenY+38);
    const name="afterbell-chat-"+Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
    let next;
    try {
      next=window.open("about:blank",name,
        `popup=yes,resizable=yes,width=${w},height=${h},left=${x},top=${y}`);
      if(!next || next.closed) throw Error();
      const doc=next.document;
      // The opener keeps a reference to this document. The child does not
      // need a route back to the opener's desktop bridge.
      next.opener=null;
      doc.title="decapm · Chat";
      doc.documentElement.lang=document.documentElement.lang;
      for(const node of document.head.querySelectorAll("style,link[rel=stylesheet],link[rel=icon],meta[name=viewport]")) {
        doc.head.append(node.cloneNode(true));
      }
      doc.body.className="floating-chat";
      bindControls(doc);
      dismissControls();
      const restore=remember();
      anchor=room.nextSibling;
      layers=["modal","peer-panel"].map(id=>document.getElementById(id).closest(".ui-layer"));
      popup=next;
      doc.body.append(room,...layers);
      room.hidden=false;
      label(true);
      next.addEventListener("pagehide",()=>{if(popup===next)dock(false);},{once:true});
      doc.addEventListener("contextmenu",e=>{
        if(e.target.closest("input,textarea,[contenteditable=true]") || !room.contains(e.target)) return;
        e.preventDefault();
        toggle.focus();
        const back=doc.createElement("button");
        back.type="button";
        back.className="dock-menu ui-popover";
        back.textContent="Dock chat";
        back.onclick=()=>{back.remove();dock();};
        back.onblur=()=>back.remove();
        back.onkeydown=key=>{if(key.key==="Escape") toggle.focus();};
        doc.body.append(back);
        back.style.left=Math.max(6,Math.min(e.clientX,next.innerWidth-back.offsetWidth-6))+"px";
        back.style.top=Math.max(6,Math.min(e.clientY,next.innerHeight-back.offsetHeight-6))+"px";
        back.focus();
      });
      // pagehide need not run when the native window is destroyed directly.
      watch=setInterval(()=>{if(next.closed) dock(false);},300);
      change(true);
      restore();
      next.focus();
    } catch {
      if(popup) dock();
      else if(next && !next.closed) next.close();
      notify("Couldn’t open the chat window. Allow pop-ups and try again.");
    }
  }
  window.addEventListener("pagehide",()=>{if(popup)dock();});
  toggle.onclick=()=>popup?dock():open();
  label(false);
  return {open,dock,get detached(){return Boolean(popup);}};
}

