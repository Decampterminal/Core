// Public chat API. Only this layer holds the signer, session and live transport.
// UI adapters receive immutable projections, never the signing closure.
import {createProfile,unlock,connect,sessionLifetime} from "./identity.js";
import {openJournals,openInbox,read,restoreJournals,assertStored} from "./journal.js";
import {sealHistory,openHistory,sealTransfer,openTransfer} from "./backup.js";
import {check} from "./events.js";
import {roomPeers} from "./peers.js";
import {publicSigner} from "./public-events.js";

export {initial,canDelete} from "./events.js";
export {importPrivateKey,short,wallets} from "./identity.js";
export {RecoveryAvailable,BackupRequired,Conflict} from "./journal.js";
export const savedProfile=()=>read("profile");

export async function signIn({method,password,saved,imported,wallet,repair=false,recovery,transfer},
  {valid,checking,onLogout,onConnection,onReceived,confirmTransfer}) {
  const moving=method==="move";
  check(moving===!!transfer && (!moving || (!recovery && !repair && typeof confirmTransfer==="function")));
  const incoming=moving?await openTransfer(transfer.file,transfer.password,valid):null;
  check(valid());
  const identity=incoming?await unlock(incoming.profile,password):
    method==="create"?await createProfile(password):
    method==="import"?await unlock(imported,password):
    method==="unlock"?await unlock(saved,password):await connect(wallet,{valid});
  const {address,profile}=identity;
  const expires=identity.expiresAt??Date.now()+sessionLifetime;
  const inboxes=new Map();
  let opened=false,closed=false,links,timer,local,restoring=false;
  const active=()=>!closed && (opened || valid()) && (identity.wallet?identity.active():Date.now()<expires);
  const canPublish=()=>active() && opened && !restoring;
  const global=publicSigner(identity,canPublish);
  function close(reason) {
    if (closed) return;
    closed=true;
    global.clear();
    links?.close();
    clearTimeout(timer);
    try {identity.close?.();} finally {if (opened && reason) onLogout(reason);}
  }
  async function loadPeer(peer,connected) {
    const inbox=await openInbox(peer,address,connected);
    check(connected());
    inboxes.set(peer,inbox);
    return inbox;
  }
  try {
    check(active());
    identity.onEnd?.(close);
    checking();
    const backups=incoming?.chains??(recovery?await openHistory(address,recovery.file,recovery.password,active):undefined);
    const beforeCommit=incoming?async()=>{
      check(active());
      if (await confirmTransfer(incoming.summary)!==true) throw new DOMException("Transfer cancelled","AbortError");
      check(active());
    }:undefined;
    const journals=await openJournals(identity,active,{repair,saved,backups,beforeCommit});
    local=journals.get(address);
    for (const [peer,journal] of journals) if (peer!==address) inboxes.set(peer,journal);
    check(active());
    opened=true;
    if (!identity.wallet) timer=setTimeout(()=>close("Session expired. Sign in again."),Math.max(0,expires-Date.now()));
  } catch(error) {
    close();
    throw error;
  }
  const journals=()=>new Map([[address,local],...inboxes]);
  async function exportFile(seal,password) {
    check(active() && !restoring);
    const sources=journals(),logs=new Map();
    for (const [key,journal] of sources) {
      journal.assertCurrent();
      logs.set(key,journal.rows);
    }
    const file=await seal(identity,logs,password);
    await assertStored(address,sources);
    check(active() && !restoring && sources.size===inboxes.size+1);
    for (const [key,journal] of sources) {
      journal.assertCurrent();
      check(logs.get(key)===journal.rows);
    }
    return file;
  }
  links=roomPeers({identity,local,openRemote:loadPeer,valid:active,changed:onConnection,received:onReceived});
  return Object.freeze({
    address,profile,close,signPublic:global.note,
    get canPublish(){return canPublish();},
    get state(){return local.state;},
    get messages() {
      const messages=local.state.own.map(post=>({...post,address,mine:true}));
      for (const [peer,inbox] of inboxes) {
        for (const post of inbox.state.own) messages.push({...post,address:peer,mine:false});
      }
      return messages.sort((a,b)=>a.at-b.at || a.address.localeCompare(b.address) || a.position-b.position);
    },
    async append(kind,data) {
      check(!restoring);
      const next=await local.append(kind,data,active);
      if (active()) links.announce();
      return next;
    },
    async inspect(message) {
      check(active() && !restoring);
      const journal=journals().get(message.address);
      check(journal);
      return journal.inspect(message,active);
    },
    exportHistory:password=>exportFile(sealHistory,password),
    exportTransfer:password=>exportFile(sealTransfer,password),
    async restoreHistory(file,password,valid) {
      const allowed=()=>active() && valid();
      check(allowed() && !restoring);
      restoring=true;
      try {
        const chains=await openHistory(address,file,password,allowed);
        check(allowed());
        links.disconnect();
        const changed=await restoreJournals(address,journals(),chains,allowed);
        if (changed) close("History restored. Unlock your key to view it.");
        return changed;
      } finally {restoring=false;}
    },
    pair(code) {
      check(active() && !restoring);
      return links.pair(code);
    },
    accept:links.accept,
    share:links.share,
    cancelPair:links.cancel,
    disconnect:links.disconnect
  });
}
