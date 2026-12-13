// Optional read-only network check. No wallet, local profile or publication.
import assert from "node:assert/strict";
import test from "node:test";
import {globalRoom,relays} from "../chat-core/global.js";
import {channel,publicLimit} from "../chat-core/public-events.js";

test("global chat receives a subscription response from each configured relay",{timeout:25000},async t=>{
  const ready=Promise.withResolvers(),responses=new Set();
  let requests=0;
  const room=globalRoom({
    connect(url) {
      assert(relays.includes(url));
      const socket=new WebSocket(url);
      const send=socket.send.bind(socket);
      let subscription;
      socket.send=raw=>{
        try {
          const [type,id,filter]=JSON.parse(raw);
          assert.equal(type,"REQ");
          assert.deepEqual(filter["#t"],[channel]);
          assert.deepEqual(filter.kinds,[1]);
          assert(filter.limit>0 && filter.limit<=publicLimit);
          subscription=id;
          requests++;
          send(raw);
        } catch(error) {ready.reject(error);}
      };
      socket.addEventListener("message",({data})=>{
        if(typeof data!=="string" || data.length>12288) return;
        let packet;
        try {packet=JSON.parse(data);} catch {return;}
        if(subscription && packet?.[0]==="EOSE" && packet[1]===subscription) responses.add(url);
      });
      return socket;
    },
    change(state){if(state.ready===relays.length && responses.size===relays.length) ready.resolve();},
    received(){} // Do not print or save public content.
  });
  const timeout=setTimeout(()=>ready.reject(Error("Missing subscription response from "+
    relays.filter(url=>!responses.has(url)).join(", "))),21000);
  try {
    room.join();
    await ready.promise;
    t.diagnostic("EOSE from "+[...responses].sort().join(", ")+" · "+requests+" read requests");
  } finally {clearTimeout(timeout);room.leave();}
});
