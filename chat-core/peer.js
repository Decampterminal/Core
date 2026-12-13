import {check,roomId} from "./events.js";
import {hash,isKey,verify} from "./crypto.js";
import {replication} from "./sync.js";
import bs58 from "bs58";

const lifetime=5*60*1000;
const channelName="afterbell-room-v2";
const proof=(type,address,at,parent,sdpHash,nonce)=>JSON.stringify([
  "Afterbell direct connection v2",roomId,type,address,at,parent,sdpHash,nonce
]);
export async function makeCode(identity,{type,sdp},parent="") {
  const {address}=identity,at=Date.now();
  const nonce=bs58.encode(crypto.getRandomValues(new Uint8Array(32)));
  const body=proof(type,address,at,parent,await hash(sdp),nonce);
  const sig=await identity.sign(body);
  await verify(address,body,sig);
  check(Date.now()-at<=lifetime);
  return "AB2."+btoa(JSON.stringify({type,address,at,parent,sdp,nonce,sig}));
}
export async function readCode(code,type,parent="",now=Date.now()) {
  check(typeof code==="string" && code.length<24000 && code.startsWith("AB2."));
  const data=JSON.parse(atob(code.slice(4)));
  const {address,at,sdp,nonce,sig}=data;
  check(Object.keys(data).length===7 && data.type===type && data.parent===parent &&
    (type==="offer"?parent==="":type==="answer" && isKey(parent)) && isKey(address) && isKey(nonce) &&
    Number.isSafeInteger(at) && at<=now+30000 && now-at<=lifetime &&
    typeof sdp==="string" && sdp.length<15000 && /^v=0\r\n/.test(sdp) &&
    /^a=fingerprint:sha-256 /im.test(sdp) && /^m=application /m.test(sdp) &&
    !/^m=(?!application )/m.test(sdp));
  await verify(address,proof(type,address,at,parent,await hash(sdp),nonce),sig);
  return {address,description:{type,sdp}};
}

// Both approvals cover the same two fresh, signed descriptions in the
// same order. A receipt from another pairing cannot authorize a transfer.
export function approvalText(author,recipient,offer,answer) {
  check(isKey(author) && isKey(recipient) && author!==recipient && isKey(offer) && isKey(answer));
  return JSON.stringify(["Afterbell share my signed room history v2",roomId,author,recipient,offer,answer]);
}

async function gather(pc,description) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState==="complete") return;
  await new Promise((resolve,reject)=>{
    function finish() {
      if (pc.iceGatheringState!=="complete") return;
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange",finish);
      resolve();
    }
    const timer=setTimeout(()=>{
      pc.removeEventListener("icegatheringstatechange",finish);
      reject(Error("No direct route."));
    },12000);
    pc.addEventListener("icegatheringstatechange",finish);
    finish();
  });
}

// One user-approved, ordered, direct channel. Signed SDP binds the peer key
// to its DTLS fingerprint. An answer can be used only with its original invite.
export function peerLink({identity,local,openRemote,valid,changed,received,available}) {
  let pc,channel,peer,offer,answer,replica,approving=false,approved=false,ready=false,closed=false;
  let initializing;
  let queue=Promise.resolve(),backlog=0,heartbeat,lastSeen=Date.now();
  const active=()=>!closed && valid();
  const timeout=setTimeout(()=>fail("expired"),lifetime);
  function notify(status,code="") {
    if (active()) changed({status,code,peer});
  }
  function close() {
    closed=true;
    clearTimeout(timeout);
    clearInterval(heartbeat);
    channel?.close();
    pc?.close();
  }
  function fail(reason="closed") {
    if (!active()) return;
    close();
    changed({status:"failed",peer,reason});
  }
  function send(frame) {
    check(active() && channel.readyState==="open" && channel.bufferedAmount<256*1024);
    const text=JSON.stringify(frame);
    check(text.length<24000);
    channel.send(text);
  }
  function start() {
    if (!approved || !ready) return;
    return initializing??=initialize();
  }
  async function initialize() {
    // Don't write a contact or open their journal until both proofs pass.
    const remote=await openRemote(peer,active);
    check(active());
    clearTimeout(timeout);
    lastSeen=Date.now();
    replica=replication({local,remote,send,active,onCommit:received,
      onChange:done=>notify(done?"synced":"syncing")});
    replica.announce();
    heartbeat=setInterval(()=>{
      if (Date.now()-lastSeen>45000) return fail();
      try {replica.announce();} catch {fail();}
    },10000);
  }
  function attach(ch) {
    if (channel || ch.label!==channelName || !ch.ordered || ch.maxRetransmits!==null ||
        ch.maxPacketLifeTime!==null || !active()) {ch.close();return fail();}
    channel=ch;
    ch.onclose=ch.onerror=()=>fail();
    ch.onmessage=({data})=>{
      if (!active() || typeof data!=="string" || data.length>24000 || ++backlog>24) return fail();
      queue=queue.then(async()=>{
        check(active());
        lastSeen=Date.now();
        const frame=JSON.parse(data);
        if (frame?.op==="ready") {
          check(!ready && Object.keys(frame).length===2);
          await verify(peer,approvalText(peer,identity.address,offer,answer),frame.sig);
          check(active());
          ready=true;
          await start();
        } else {
          check(initializing);
          await initializing;
          check(active() && replica);
          await replica.input(frame);
        }
      }).catch(()=>fail("verification")).finally(()=>backlog--);
    };
    ch.onopen=()=>notify("confirm");
    if (ch.readyState==="open") notify("confirm");
  }
  async function guarded(action,reason="code") {
    try {check(active());await action();}
    catch {fail(reason);}
  }
  async function description(code,type,parent) {
    const other=await readCode(code,type,parent);
    check(active() && other.address!==identity.address);
    if (!available(other.address)) {fail("duplicate");throw Error("Already connected.");}
    peer=other.address;
    if (type==="offer") offer=await hash(code);
    else answer=await hash(code);
    check(active());
    await pc.setRemoteDescription(other.description);
  }
  return {
    begin(code) {
      return guarded(async()=>{
        check(!pc);
        notify("preparing");
        pc=new RTCPeerConnection({iceServers:[]});
        pc.onconnectionstatechange=()=>{
          if (["failed","closed"].includes(pc.connectionState)) fail();
          else if (pc.connectionState==="disconnected" && replica) notify("syncing");
        };
        if (code) {
          pc.ondatachannel=event=>attach(event.channel);
          await description(code,"offer","");
          await gather(pc,await pc.createAnswer());
          check(active());
          const reply=await makeCode(identity,pc.localDescription,offer);
          answer=await hash(reply);
          notify("reply",reply);
        } else {
          attach(pc.createDataChannel(channelName,{ordered:true}));
          await gather(pc,await pc.createOffer());
          check(active());
          const invite=await makeCode(identity,pc.localDescription);
          offer=await hash(invite);
          notify("invite",invite);
        }
      });
    },
    accept(code) {
      return guarded(async()=>{
        check(offer && !answer && code);
        notify("pairing");
        await description(code,"answer",offer);
      });
    },
    approve() {
      return guarded(async()=>{
        check(peer && !approving && channel?.readyState==="open");
        approving=true;
        notify("waiting");
        const consent=approvalText(identity.address,peer,offer,answer);
        const sig=await identity.sign(consent);
        await verify(identity.address,consent,sig);
        check(active());
        approved=true;
        send({op:"ready",sig});
        await start();
      },"approval");
    },
    announce(){if (replica) {try {replica.announce();} catch {fail();}}},
    close
  };
}
