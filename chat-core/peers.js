import {check} from "./events.js";
import {peerLink} from "./peer.js";

// Pair one address at a time without interrupting other approved channels.
// Every link gets only this author's outbox and its own inbound journal.
export function roomPeers({identity,local,openRemote,valid,changed,received},connect=peerLink) {
  const peers=new Map();
  let pending,problem;
  function publish() {
    if (!valid()) return;
    const roster=Array.from(peers,([address,{state}])=>({address,status:state.status}));
    const status=roster.length ? roster.every(p=>p.status==="synced")?"synced":"syncing" :
      problem?"failed":"local";
    changed({status,...pending?.state,peers:roster,problem});
  }
  function update(entry,state) {
    if (!valid() || (entry!==pending && peers.get(state.peer)!==entry)) return;
    if (state.status==="failed") {
      if (entry===pending) pending=null;
      else peers.delete(state.peer);
      problem={address:state.peer,reason:state.reason};
    } else {
      if (entry.state.status===state.status && entry.state.peer===state.peer) return;
      entry.state=state;
      if (entry===pending && ["syncing","synced"].includes(state.status)) {
        check(state.peer && !peers.has(state.peer));
        peers.set(state.peer,entry);
        pending=null;
      }
    }
    publish();
  }
  function closeAll() {
    pending?.link.close();
    pending=null;
    for (const entry of peers.values()) entry.link.close();
    peers.clear();
    problem=null;
  }
  return {
    pair(code) {
      check(valid() && !pending);
      problem=null;
      const entry={state:{}};
      pending=entry;
      entry.link=connect({identity,local,openRemote,valid,received,
        available:peer=>!peers.has(peer),changed:state=>update(entry,state)});
      return entry.link.begin(code);
    },
    accept:code=>pending?.link.accept(code),
    share:()=>pending?.link.approve(),
    cancel() {
      pending?.link.close();
      pending=null;
      problem=null;
      publish();
    },
    disconnect(address) {
      if (address===undefined) closeAll();
      else {
        peers.get(address)?.link.close();
        peers.delete(address);
        problem=null;
      }
      publish();
    },
    announce() {
      for (const entry of peers.values()) entry.link.announce();
    },
    close:closeAll
  };
}
