import {globalRoom,relays} from "../chat-core/global.js";
import {publicLimit} from "../chat-core/public-events.js";
import {readPublic,savePublic} from "../chat-core/public-cache.js";
import {publicWriter,publicOrder} from "../chat-core/public-writer.js";
import {isKey} from "../chat-core/crypto.js";
import {roomQuery as $} from "./chat-window.js";
import {icon} from "./series-library.js";
import {message} from "../frontend/ui.js";

export function installGlobalChat({show,choice,close,refresh,renderFeed,user}) {
  const button=$("#global-chat"),title=$("#peer-button strong"),status=$("#global-status");
  const localTitle=title.textContent;
  button.innerHTML=icon("globe")+'<span>Global</span>';
  let state={enabled:false,ready:0},epoch=0,cacheAvailable=true;
  let localDraft="",publicDraft="",revision=0,timer;
  $("#composer input").addEventListener("input",()=>{if(state.enabled) revision++;});
  const notes=new Map();
  const writer=publicWriter(savePublic,cacheStatus);
  const pendingNotice="Offline copy pending. Retrying local storage.";
  const mutedKey="afterbell-muted-v1";
  let muted;
  try {muted=new Set(JSON.parse(localStorage.getItem(mutedKey)).filter(isKey).slice(0,200));}
  catch {muted=new Set();}
  function update() {
    const {enabled,ready}=state;
    const text=enabled?(ready?"Public · "+ready+"/"+relays.length:state.paused?"Public · Offline":"Connecting…"):"";
    status.hidden=!enabled;
    status.textContent=text;
    $("#peer-status").hidden=enabled;
    button.setAttribute("aria-pressed",String(enabled));
    button.dataset.tip=enabled?"Global chat settings":"Join global chat";
    title.textContent=enabled?"Global chat":localTitle;
    $("#room").classList.toggle("global-on",enabled);
    $("#peer-button").setAttribute("aria-label",enabled?"Global chat connection":"Chat connection");
    $("#peer-button").dataset.tip=enabled?"Global chat connection":"Chat connection";
    $("#composer input").placeholder=enabled?"Message everyone publicly":"Message the room";
    const info=$("#global-info");
    if(info) info.textContent=enabled?(ready?"Connected to "+ready+" of "+relays.length+" relays.":"Waiting for a relay. Public sending is paused.")+
      (state.catchingUp?" High traffic. Checking recent posts again shortly.":"")+
      (!cacheAvailable?(writer.size?" Offline copy pending. Free device storage or retry.":" Recent messages cannot be read."):"")+(state.bad?" Rejected "+state.bad+" unverified messages.":""):"";
  }
  function cacheStatus(available) {
    if(available && cacheAvailable) return;
    cacheAvailable=available;
    if(!state.enabled) return;
    const notice=$("#notice");
    if(!available && writer.size && !notice.textContent) message(notice,pendingNotice);
    if(available && notice.textContent===pendingNotice) message(notice,"");
    update();
  }
  function receive(note) {
    if(!state.enabled || notes.has(note.id) || muted.has(note.address)) return;
    notes.set(note.id,note);
    if(notes.size>publicLimit) notes.delete([...notes.values()].sort(publicOrder)[0].id);
    if(!timer) timer=setTimeout(()=>{
      timer=null;
      const feed=$("#feed");
      renderFeed(feed.scrollTop+feed.clientHeight<feed.scrollHeight-12);
    },70);
  }
  const transport=globalRoom({
    async received(note) {
      if(!state.enabled || muted.has(note.address)) return;
      const run=epoch;
      // Show received messages after the first local commit attempt. On failure
      // keep the confirmed post visible and retry only its offline copy.
      const saved=await writer.add(note);
      if(!saved && run===epoch) cacheStatus(false);
      if(run===epoch) receive(note);
    },
    lateConfirmation(note,sentRevision) {
      const input=$("#composer input");
      if(!state.enabled || revision!==sentRevision || user()?.address!==note.address || input.value.trim()!==note.text) return;
      input.value="";
      message($("#notice"),"Public post confirmed.");
    },
    change:next=>{
      const changed=state.enabled!==next.enabled || state.ready!==next.ready;
      state=next;
      update();
      if(changed) {
        refresh();
        if(!notes.size) renderFeed();
      }
    }
  });
  function draft(value) {
    const input=$("#composer input");
    input.value=value;
    message($("#notice"),"");
    input.focus({preventScroll:true});
  }
  function join() {
    close();
    if(state.enabled) return;
    const run=++epoch;
    localDraft=$("#composer input").value;
    transport.join(!navigator.onLine);
    draft(publicDraft);
    if(writer.size) void writer.flush();
    readPublic(receive,()=>run===epoch && state.enabled)
      .then(()=>{if(run===epoch && !writer.size) cacheStatus(true);})
      .catch(()=>{if(run===epoch) cacheStatus(false);});
  }
  function leave(clear=false) {
    epoch++;
    if(state.enabled) {
      publicDraft=$("#composer input").value;
      clearTimeout(timer);timer=null;
      if(writer.size) void writer.flush();
      notes.clear();
      transport.leave();
      draft(localDraft);
    }
    if(clear) {publicDraft="";localDraft="";}
  }
  function settings() {
    if(state.enabled) {
      show("Global chat","Everyone in this room can read signed posts. Leaving restores your local draft. Relays and readers can keep public copies.");
      const info=document.createElement("p");
      info.id="global-info";
      $("#info").append(info);
      update();
      choice("Leave global",()=>{close();leave();});
      if(!state.ready && !state.paused) choice("Retry",()=>{transport.reconnect();close();});
      if(!cacheAvailable && writer.size) choice("Retry save",()=>{close();void writer.flush();});
      if(muted.size) choice("Unmute all",()=>{
        muted.clear();persistMuted();close();
        const run=epoch;
        readPublic(receive,()=>state.enabled && run===epoch).catch(()=>{});
      });
      choice("Done",close);
      return;
    }
    show("Join global chat?","One public room for all decapm users. Joining connects to relay.primal.net and nos.lol. Anyone may read and retain the address and text of new public posts.");
    const info=document.createElement("p");
    info.textContent="Your local history and draft stay on this device. The latest 200 public messages can be cached for offline reading.";
    $("#info").append(info);
    choice("Join global",join);
    choice("Cancel",close);
  }
  function persistMuted() {
    try {localStorage.setItem(mutedKey,JSON.stringify([...muted]));} catch { /* Window only. */ }
  }
  button.onclick=settings;
  $("#peer-button").addEventListener("click",e=>{
    if(state.enabled){e.stopImmediatePropagation();settings();}
  },{capture:true});
  window.addEventListener("pagehide",()=>{if(state.enabled) leave(true);});
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && writer.size) void writer.flush();
  });
  window.addEventListener("offline",()=>transport.suspend());
  window.addEventListener("online",()=>transport.reconnect());
  return {
    get enabled(){return state.enabled;},
    get ready(){return !!state.ready;},
    get messages(){return [...notes.values()].sort(publicOrder).map(note=>({...note,mine:note.address===user()?.address}));},
    mute(address){
      if(!isKey(address))return;
      if(muted.size>=200) muted.delete(muted.values().next().value);
      muted.add(address);persistMuted();
      for(const [id,note] of notes) if(note.address===address) notes.delete(id);
      close();renderFeed();
    },
    settings,leave,
    async send(session,text) {
      const note=await transport.post(session,text,revision);
      await writer.settled;
      return note;
    }
  };
}
