import {createModal,message} from "../frontend/ui.js";
import {roomQuery} from "./chat-window.js";

const $=key=>roomQuery("#peer-"+key);
const descriptions={
  local:["Local · Connect","Chat connections","Exchange codes privately within five minutes. Direct connections work best on the same network."],
  adding:["","Add a peer","Existing peers stay connected. Exchange codes privately with the next person."],
  preparing:["Connecting…","Preparing a code","Keep the room open. Approve the connection signature if your wallet asks."],
  invite:["Waiting · Open","Invite a peer","Send your invite privately, then paste their reply. Codes include connection details and your public address."],
  reply:["Waiting · Open","Reply to invite","Return this code to the person who invited you. Keep this window open until they connect."],
  pairing:["Connecting…","Connecting","Waiting for the other device to connect directly."],
  confirm:["Review peer","Share your history?","Check this address with your peer. Signing shares all your past posts, deletions and "+
    (__DESKTOP__?"signed activity from earlier versions":"any demo credit events")+
    ", plus new posts until you disconnect. They can keep a copy. Other authors’ posts stay here."],
  waiting:["Waiting · Open","Waiting for approval","Both of you must sign to share history. Approve the message in your wallet if prompted."],
  syncing:["Syncing…","Syncing","Each peer checks your signed history and confirms receipt after saving it."],
  synced:["Synced","Connected peers","Your posts sync directly with everyone listed here. Connect each pair to see everyone’s posts. Messages from others are never forwarded."],
  failed:["Local · Retry","Sync stopped","Your saved messages remain on this device. Exchange new codes to continue from the last verified record."]
};
const reasons={
  code:"Could not verify the code or establish a direct route. Both devices need fresh invitations from compatible versions.",
  expired:"The pairing window expired. Create a fresh invite.",
  duplicate:"This address is already connected.",
  approval:"Could not sign the approval or open verified local history.",
  verification:"A signature, record or storage check failed. Sync with this peer stopped.",
  closed:"The direct connection closed."
};
export function installPeerUI(getSession,login) {
  const dialog=createModal($("panel"));
  let view,adding=false,current;
  const action=(id,label,handler)=>{
    const b=document.createElement("button");
    b.type="button";b.textContent=label;b.id="peer-"+id;
    if (!$("actions").childElementCount) b.className="primary";
    b.onclick=handler;
    $("actions").append(b);
  };
  function roster(peers) {
    const list=$("roster");
    list.hidden=!peers.length;
    const keep=new Set(peers.map(p=>p.address));
    for (const row of [...list.children]) if (!keep.has(row.dataset.address)) row.remove();
    for (const {address,status} of peers) {
      let row=[...list.children].find(el=>el.dataset.address===address);
      if (!row) {
        row=document.createElement("li");
        row.dataset.address=address;
        row.innerHTML='<div><strong></strong><span></span></div><button type="button">Disconnect</button>';
        row.querySelector("span").textContent=address;
        const button=row.querySelector("button");
        button.setAttribute("aria-label","Disconnect "+address);
        button.onclick=()=>getSession()?.disconnect(address);
        list.append(row);
      }
      row.querySelector("strong").textContent=status==="synced"?"Synced":"Syncing…";
      const button=row.querySelector("button");
      if (peers.length===1) button.id="peer-disconnect";
      else button.removeAttribute("id");
    }
  }
  function render(state) {
    current=state;
    const {status,code="",peer,peers=[],problem}=state;
    const connected=status==="syncing" || status==="synced";
    if (!connected) adding=false;
    const screen=adding?"adding":status;
    const count=peers.length+" "+(peers.length===1?"peer":"peers");
    $("status").textContent=descriptions[status][0]+(connected?" · "+count:"");
    $("status").dataset.state=status;
    roster(peers);
    message($("problem"),problem?[(problem.address?"Peer · "+problem.address:""),reasons[problem.reason]].filter(Boolean).join(" "):"");
    // A heartbeat or another peer's acknowledgement must not reset a draft code.
    const key=[screen,peer,code].join("/");
    if (key===view) return;
    view=key;
    const [,title,note]=descriptions[screen];
    $("title").textContent=title;
    $("note").textContent=note;
    message($("address"),peer?"Peer · "+peer:"");
    message($("info"),"");
    $("output-field").hidden=!code;
    $("output-field").querySelector("span").textContent=screen==="invite"?"Your invite":"Your reply";
    $("output").value=code;
    $("input-field").hidden=!["local","failed","adding","invite"].includes(screen);
    $("input-field").querySelector("span").textContent=screen==="invite"?"Reply code":"Have an invite? Paste it here";
    $("input").value="";
    $("actions").replaceChildren();
    const paste=callback=>{
      const value=$("input").value.trim();
      if (!value) {$("input").focus();return message($("info"),"Paste the code first.");}
      callback(value);
    };
    if (["local","failed","adding"].includes(screen)) {
      action("create","Create invite",()=>getSession()?.pair());
      action("join","Join",()=>paste(value=>getSession()?.pair(value)));
      if (adding) action("cancel","Cancel",()=>{adding=false;render(current);});
      return;
    }
    if (connected) {
      action("done","Done",()=>dialog.close());
      action("add","Add peer",()=>{adding=true;render(current);});
      return;
    }
    if (screen==="invite") action("accept","Connect",()=>paste(value=>getSession()?.accept(value)));
    if (screen==="confirm") action("share","Share history",()=>getSession()?.share());
    if (code) action("copy","Copy code",async()=>{
      try {await navigator.clipboard.writeText(code);message($("info"),"Code copied.");}
      catch {$("output").select();message($("info"),"Copy the selected code.");}
    });
    action("cancel","Cancel",()=>getSession()?.cancelPair());
  }
  $("button").onclick=()=>getSession()?dialog.present():login();
  render({status:"local"});
  return {render,reset(){dialog.close();view=null;render({status:"local"});}};
}
