import {expect} from "@playwright/test";
import {relays} from "../chat-core/global.js";

export const roomFile=new URL("../desktop/room.html",import.meta.url).href;
export const publicFile=["afterbell-global","files","recent.sqlite"];
// Playwright handles every WS locally. No route connects to a real server.
export function relayHub() {
  return new Map(relays.map(url=>[url,{events:new Map(),members:new Set()}]));
}
export async function mockPublic(context,hub) {
  const links=[],sent=[];
  const network={links,sent,accept:true};
  await context.routeWebSocket(/^wss?:/,socket=>{
    const url=new URL(socket.url()).origin;
    if(!relays.includes(url)) return;
    const relay=hub?.get(url);
    const link={socket,closed:false,deliver:e=>socket.send(JSON.stringify(["EVENT",link.id,e]))};
    links.push(link);
    socket.onClose(()=>{link.closed=true;relay?.members.delete(link);});
    link.matches=event=>link.filter.kinds.includes(event.kind) && event.created_at>=link.filter.since &&
      event.tags.some(([key,value])=>key==="t" && link.filter["#t"].includes(value));
    socket.onMessage(data=>{
      const [name,payload,filter]=JSON.parse(data);
      if(name==="REQ") {
        link.id=payload;link.filter=filter;
        if(relay) {
          relay.members.add(link);
          const history=[...relay.events.values()].filter(link.matches).sort((a,b)=>b.created_at-a.created_at);
          for(const event of history.slice(0,filter.limit)) link.deliver(event);
        }
        socket.send(JSON.stringify(["EOSE",link.id]));
      } else if(name==="EVENT") {
        sent.push(payload);
        if(relay && network.accept) {
          relay.events.set(payload.id,payload);
          for(const peer of relay.members) if(peer!==link && peer.matches(payload)) peer.deliver(payload);
        }
        if(network.accept!==null) socket.send(JSON.stringify(["OK",payload.id,network.accept,""]));
      } else throw Error("Unexpected public packet");
    });
  });
  return network;
}
export async function openLocal(page,hub) {
  await page.context().route(/^https:/,route=>route.abort());
  const mock=await mockPublic(page.context(),hub);
  await page.goto(roomFile);
  await expect(page.locator("#global-chat")).toBeVisible();
  return mock;
}
export async function join(page,offline=false) {
  await page.locator("#global-chat").click();
  await expect(page.locator("#title")).toHaveText("Join global chat?");
  await page.getByRole("button",{name:"Join global",exact:true}).click();
  await expect(page.locator("#global-status")).toHaveText(offline?"Public · Offline":"Public · 2/2");
  await expect(page.locator("#composer button")).toHaveAccessibleName("Send publicly");
}
export async function leave(page) {
  await page.locator("#global-chat").click();
  await page.getByRole("button",{name:"Leave global",exact:true}).click();
  await expect(page.locator("#global-chat")).toHaveAttribute("aria-pressed","false");
  await expect(page.locator("#composer button")).toHaveAccessibleName("Send");
}
