// Exercise the standalone browser module with two isolated profiles.
// The only HTTP requests load in-memory test assets. No signalling endpoint.
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright";
import {createProfile} from "../chat-core/identity.js";
import {createEvent,start} from "../chat-core/events.js";
import {sealHistory} from "../chat-core/backup.js";

const origin="https://chat.test/";
const modulePath=new URL("../chat-core/dist/afterbell-chat.js",import.meta.url);
const password="Disposable test profile only";
async function fixture() {
  // Build an encrypted export with the app's actual key and event format.
  globalThis.location=new URL(origin);
  const identity=await createProfile(password);
  const rows=[];
  for(let i=0;i<1000;i++) {
    const head=rows.at(-1)?.id??start;
    rows.push(await createEvent(identity,{rows,head},"message","Message "+(i+1)));
  }
  const file=await sealHistory(identity,new Map([[identity.address,rows]]),password);
  return {profile:identity.profile,ids:rows.map(r=>r.id),backup:Buffer.from(await file.arrayBuffer()).toString("base64")};
}

async function launch(page,module) {
  await page.route("**/*",route=>{
    if (route.request().url()===origin) return route.fulfill({contentType:"text/html",body:"<!doctype html>"});
    if (route.request().url()===origin+"chat.js") return route.fulfill({contentType:"text/javascript",body:module});
    return route.abort();
  });
  await page.goto(origin);
}
async function open(page,profile) {
  await page.evaluate(async({profile,password})=>{
    const {signIn,savedProfile}=await import("./chat.js");
    const saved=await savedProfile();
    window.commits=[];
    window.state={};
    window.session=await signIn({method:profile?"import":saved?"unlock":"create",password,saved,imported:profile},{
      valid:()=>true,checking(){},onLogout(){},
      onConnection(next){window.state=next;},
      onReceived(){window.commits.push(session.messages.length);}
    });
  },{profile,password});
}
const wait=(page,status)=>page.waitForFunction(status=>state.status===status,status,{timeout:45000});
async function pair(a,b) {
  const offer=await a.evaluate(async()=>{await session.pair();return state.code;});
  const answer=await b.evaluate(async code=>{await session.pair(code);return state.code;},offer);
  await a.evaluate(code=>session.accept(code),answer);
  await Promise.all([a,b].map(async page=>{
    await wait(page,"confirm");
    await page.evaluate(()=>session.share());
  }));
}

async function seed(a,profile,backup) {
  await open(a,profile);
  const initial=await a.evaluate(async()=>{
    const rejected=[];
    for (const [kind,data] of [["post","sample"],["demo-top-up","100"]]) {
      try {await session.append(kind,data);} catch {rejected.push(kind);}
    }
    return {rejected,state:session.state,messages:session.messages};
  });
  assert.deepEqual(initial,{rejected:["post","demo-top-up"],state:{own:[]},messages:[]});
  assert.equal(await a.evaluate(({backup,password})=>{
    const bytes=Uint8Array.from(atob(backup),c=>c.charCodeAt(0));
    return session.restoreHistory(new Blob([bytes]),password,()=>true);
  },{backup,password}),true);
  await open(a);
}

test("interrupted 1,000-message transfer is atomic, resumes and survives a restart", {timeout:150000},async()=>{
  const {profile,ids,backup}=await fixture();
  const module=await readFile(modulePath);
  const browser=await chromium.launch();
  try {
    const a=await browser.newPage(),b=await browser.newPage();
    await launch(a,module);await launch(b,module);
    await seed(a,profile,backup);await open(b);
    await a.evaluate(()=>{
      const send=RTCDataChannel.prototype.send;
      window.pages=0;
      RTCDataChannel.prototype.send=function(data) {
        if (JSON.parse(data).op==="page" && ++window.pages===11) {
          RTCDataChannel.prototype.send=send;
          this.close();
          return;
        }
        return send.call(this,data);
      };
    });
    await pair(a,b);
    for (const page of [a,b]) await wait(page,"failed");
    assert.equal(await a.evaluate(()=>window.pages),11);
    assert.deepEqual(await b.evaluate(()=>[commits,session.messages.length]),[[],0]);
    await b.reload();await open(b);
    assert.equal(await b.evaluate(()=>session.messages.length),0);
    await pair(a,b);
    for (const page of [a,b]) await wait(page,"synced");
    assert.deepEqual(await b.evaluate(()=>commits),[1000]);
    assert.deepEqual(await b.evaluate(()=>session.messages.map(m=>m.id)),ids);
    await a.evaluate(()=>session.append("delete",session.messages[499]).then(()=>{}));
    await b.waitForFunction(()=>session.messages.length===999);
    await b.reload();await open(b);
    ids.splice(499,1);
    assert.deepEqual(await b.evaluate(()=>session.messages.map(m=>m.id)),ids);
    assert.equal(await b.evaluate(async()=> (await session.inspect(session.messages.at(-1))).text),"Message 1000");
  } finally {await browser.close();}
});

test("one encrypted file moves all 1,000 signed messages to an offline profile that can continue the chain", {timeout:150000},async()=>{
  const {profile,ids,backup}=await fixture();
  const module=await readFile(modulePath);
  const browser=await chromium.launch();
  try {
    const a=await browser.newPage({offline:true}),b=await browser.newPage({offline:true});
    await launch(a,module);await launch(b,module);
    await seed(a,profile,backup);
    const pass="A separate transfer password";
    const transfer=await a.evaluate(async pass=>{
      const file=await session.exportTransfer(pass);
      const bytes=new Uint8Array(await file.arrayBuffer());
      return bytes.toBase64();
    },pass);
    await a.close();
    const summary=await b.evaluate(async({transfer,password,pass})=>{
      const {signIn,savedProfile}=await import("./chat.js");
      const file=new Blob([Uint8Array.fromBase64(transfer)]);
      let review;
      window.session=await signIn({method:"move",password,transfer:{file,password:pass}},{
        valid:()=>true,checking(){},onLogout(){},onConnection(){},onReceived(){},
        async confirmTransfer(details) {
          if (await savedProfile()) throw Error("Saved before approval");
          review=details;
          return true;
        }
      });
      return review;
    },{transfer,password,pass});
    assert.equal(summary.address,profile.address);
    assert.equal(summary.messages,1000);
    assert.equal(summary.authors,1);
    assert.deepEqual(await b.evaluate(()=>session.messages.map(m=>m.id)),ids);
    await b.evaluate(()=>session.append("message","Message 1001").then(()=>{}));
    await b.reload();await open(b);
    assert.deepEqual(await b.evaluate(()=>session.messages.slice(0,1000).map(m=>m.id)),ids);
    assert.equal(await b.evaluate(async()=> (await session.inspect(session.messages.at(-1))).text),"Message 1001");
  } finally {await browser.close();}
});

test("standalone public SQLite rejects unsigned input and never overwrites a newer commit during repair",{timeout:60000},async()=>{
  const module=await readFile(modulePath);
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    await launch(page,module);await open(page);
    const result=await page.evaluate(async()=>{
      const {savePublic,readPublic,verifyPublic}=await import("./chat.js");
      const one=await session.signPublic("cached first");
      const two=await session.signPublic("concurrent post");
      await session.append("message","private journal");
      const bad=[{...one,text:"forged"},structuredClone(one),session.messages[0]];
      let rejected=0;
      for(const input of bad) {
        try {await savePublic([two,input]);}
        catch {rejected++;}
      }
      const empty=[];
      await readPublic(note=>empty.push(note.text));
      await savePublic([one,await verifyPublic(structuredClone(one.event))]);
      // Deleting one file forces a repair. Append right after verification,
      // before the repair's compare-and-swap transaction starts.
      await new Promise((resolve,reject)=>{
        const open=indexedDB.open("afterbell-global");
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction("files","readwrite");
          tx.objectStore("files").delete("recent.mirror.sqlite");
          tx.oncomplete=()=>{db.close();resolve();};
          tx.onabort=()=>reject(tx.error);
        };
        open.onerror=()=>reject(open.error);
      });
      let append;
      const first=[];
      await readPublic(note=>{first.push(note.text);append=savePublic([two]);});
      await append;
      session.close();
      return {rejected,empty,first};
    });
    assert.deepEqual(result,{rejected:3,empty:[],first:["cached first"]});
    await page.reload();
    const recovered=await page.evaluate(async()=>{
      const {readPublic}=await import("./chat.js");
      const texts=[];
      await readPublic(note=>texts.push(note.text));
      return texts.sort();
    });
    assert.deepEqual(recovered,["cached first","concurrent post"]);
  } finally {await browser.close();}
});
