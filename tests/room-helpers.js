import {expect} from "@playwright/test";
import initSqlJs from "sql.js";

export const phrase="Preview-test-only!473";

export async function choose(page, id, label) {
  const trigger = page.locator(id);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded","true");
  const options = page.locator(".ui-options");
  await options.getByRole("option",{name:label,exact:typeof label==="string"}).click();
  await expect(options).toHaveCount(0);
}

export async function login(page,mode="create",file) {
  await page.locator("#login").click();
  await choose(page,"#method",{create:"Create a chat key",import:"Import a key backup",unlock:/^Unlock /}[mode]);
  await page.locator("#password").fill(phrase);
  if(mode==="create")await page.locator("#confirm").fill(phrase);
  if(file)await page.locator("#key-file").setInputFiles(file);
  await page.locator("#submit-login").click();
}
export async function send(page,text){
  await expect(page.locator("#modal")).toBeHidden();
  await page.locator("#composer input").fill(text);
  await page.locator("#composer button").click();
  await expect(page.locator("#feed article").last().locator("p")).toHaveText(text);
}

export async function expectMessageSides(page,mine,theirs) {
  for (const [text,own] of [[mine,true],[theirs,false]]) {
    const message=page.locator("#feed article").getByText(text,{exact:true});
    const {left,right,overflow}=await message.evaluate(body=>{
      const feed=body.closest("#feed"),start=feed.getBoundingClientRect().left,box=body.getBoundingClientRect();
      return {left:box.left-start,right:start+feed.clientWidth-box.right,overflow:body.scrollWidth-body.clientWidth};
    });
    expect(overflow).toBe(0);
    if(own) {
      expect(right).toBeLessThanOrEqual(1);
      expect(left).toBeGreaterThan(right);
    } else expect(left).toBeLessThan(right);
  }
}

export const chatStore=["afterbell-room-v2","room"];
export const marketStore=["afterbell-markets","files"];
export const candleFile=[...marketStore,"candles.sqlite"];

export async function stored(page,[database,table,key]) {
  const {bytes,value}=await page.evaluate(async([database,table,key])=>{
    const db=await new Promise(resolve=>{
      const open=indexedDB.open(database);
      open.onsuccess=()=>resolve(open.result);
    });
    const data=await new Promise(resolve=>{
      const r=db.transaction(table).objectStore(table).get(key);
      r.onsuccess=()=>resolve(r.result);
    });
    db.close();
    if (!(data instanceof Uint8Array)) return {value:data};
    const file=new FileReader();
    const bytes=await new Promise(resolve=>{
      file.onload=()=>resolve(file.result.split(",")[1]);
      file.readAsDataURL(new Blob([data]));
    });
    return {bytes};
  },[database,table,key]);
  return bytes?Buffer.from(bytes,"base64"):value;
}

export async function putStored(page,[database,table,key],data) {
  await page.evaluate(([database,table,key,bytes,value])=>new Promise((resolve,reject)=>{
    const open=indexedDB.open(database);
    open.onsuccess=()=>{
      const tx=open.result.transaction(table,"readwrite"),store=tx.objectStore(table);
      if (bytes) store.put(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)),key);
      else if (value===undefined) store.delete(key);
      else store.put(value,key);
      tx.oncomplete=()=>{open.result.close();resolve();};
      tx.onabort=reject;
    };
  }),[database,table,key,...(data instanceof Uint8Array?[Buffer.from(data).toString("base64")]:[null,data])]);
}

export async function chatFile(page) {
  const {address}=await stored(page,[...chatStore,"profile"]);
  return [...chatStore,"chat:"+address+".sqlite"];
}
export async function sqliteFile(page,key) {
  const bytes=await stored(page,key);
  expect(bytes?.subarray(0,15).toString()).toBe("SQLite format 3");
  const SQL=await initSqlJs();
  const db=new SQL.Database(bytes);
  expect(db.exec("PRAGMA integrity_check")[0].values).toEqual([["ok"]]);
  return db;
}
