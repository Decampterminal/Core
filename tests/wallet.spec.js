import {test,expect} from "@playwright/test";
import {generateKeyPairSync,sign} from "node:crypto";
import bs58 from "bs58";
import {choose,send,stored,chatStore,sqliteFile} from "./room-helpers.js";
import {invite,approve} from "./peer-helpers.js";
import {openLocal,join} from "./global-helpers.js";
import {verifyPublic} from "../chat-core/public-events.js";

// Only bytes to sign and a detached signature cross the wallet boundary.
async function installWallet(page) {
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const raw=publicKey.export({type:"spki",format:"der"}).subarray(-32);
  const address=bs58.encode(raw);
  const prompts=[];
  await page.exposeFunction("walletPrompt",input=>{
    const bytes=Buffer.from(input);
    prompts.push(bytes.toString());
    return Array.from(sign(null,bytes,privateKey));
  });
  await page.addInitScript(({address,raw})=>{
    const account={address,publicKey:Uint8Array.from(raw),chains:["solana:mainnet"],features:["solana:signMessage"]};
    const listeners=new Set();
    const wallet={name:"Proof wallet",accounts:[account],features:{
      "standard:connect":{connect:async()=>({accounts:wallet.accounts})},
      "standard:events":{on:(_,listener)=>{listeners.add(listener);return ()=>listeners.delete(listener);}},
      "solana:signMessage":{signMessage:async({message})=>{
        const signature=Uint8Array.from(await window.walletPrompt(Array.from(message)));
        if (window.stallWallet) await new Promise(resolve=>{window.resumeWallet=resolve;});
        if (window.badProof) signature[0]^=1;
        return [{signature,signedMessage:message}];
      }}
    }};
    window.reconnect=()=>{
      for (const accounts of [[],[account]]) {
        wallet.accounts=accounts;
        for (const listener of listeners) listener({accounts});
      }
    };
    window.addEventListener("wallet-standard:app-ready",e=>e.detail.register(wallet));
  },{address,raw:Array.from(raw)});
  return {address,prompts};
}

async function loginWithWallet(page) {
  await page.locator("#login").click();
  await choose(page,"#method","Connect Proof wallet");
  await expect(page.locator("#password")).toBeHidden();
  await page.locator("#submit-login").click();
  await expect(page.locator("#modal")).toBeHidden();
}

test("desktop wallet messages, peer approvals and deletions verify on a second desk without saving a private key",async({page,browser})=>{
  test.setTimeout(75000);
  const other=await browser.newPage();
  try {
    const a=await installWallet(page),b=await installWallet(other);
    for (const desk of [page,other]) {
      await openLocal(desk);
      await loginWithWallet(desk);
      expect(await stored(desk,[...chatStore,"profile"])).toBeUndefined();
    }
    await invite(page,other);
    await approve(page,other);
    const text="새 메시지 · $SOL";
    await send(page,text);
    await expect(other.locator("#feed article p")).toHaveText(text);
    await other.locator("#feed .byline button").click();
    await expect(other.locator("#info .address")).toHaveText(a.address);
    await expect(other.locator("#message-verification")).toContainText("Verified · Ed25519");
    await other.locator("#done").click();
    await page.locator("#feed .remove").click();
    await expect(other.locator("#feed article")).toHaveCount(0);
    const db=await sqliteFile(other,[...chatStore,"chat:peer:"+b.address+":"+a.address+".sqlite"]);
    try {
      expect(db.exec("SELECT kind,body FROM events ORDER BY seq")[0].values).toEqual([["message",null],["delete",null]]);
    } finally {db.close();}
    expect(JSON.parse(a.prompts.at(-2))[4]).toEqual("message");
    expect(JSON.parse(a.prompts.at(-1))[4]).toEqual("delete");
    expect(a.prompts).toHaveLength(5);
    expect(b.prompts).toHaveLength(3);
  } finally {await other.close();}
});

test("global posts carry the signed-in Solana address and a rejected signature stays off both relays",async({page,browser})=>{
  const other=await browser.newPage();
  try {
    const {address}=await installWallet(page);
    const sender=await openLocal(page),receiver=await openLocal(other);
    await loginWithWallet(page);
    await join(page);await join(other);
    await page.evaluate(()=>{window.badProof=true;});
    const text="Watching $SOL";
    await page.locator("#composer input").fill(text);
    await page.locator("#composer button").click();
    await expect(page.locator("#notice")).toContainText("not signed");
    expect(sender.sent).toHaveLength(0);
    await expect(page.locator("#composer input")).toHaveValue(text);
    await page.evaluate(()=>{window.badProof=false;});
    await send(page,text);
    await expect.poll(()=>sender.sent.length).toBe(2);
    const note=sender.sent[0];
    expect((await verifyPublic(note)).address).toEqual(address);
    for (const link of receiver.links) link.deliver(note);
    await expect(other.locator("#feed article p")).toHaveText(text);
    await other.locator("#feed .byline button").click();
    await expect(other.locator("#info .address")).toHaveText(address);
    await expect(other.locator("#message-verification")).toContainText("Ed25519 + Schnorr");
  } finally {await other.close();}
});

test("a wallet reconnect during signing logs out and a late approval cannot publish",async({page})=>{
  await installWallet(page);
  const sender=await openLocal(page);
  await loginWithWallet(page);
  await join(page);
  await page.evaluate(()=>{window.stallWallet=true;});
  await page.locator("#composer input").fill("never publish");
  await page.locator("#composer button").click();
  await page.waitForFunction(()=>typeof window.resumeWallet==="function");
  await page.evaluate(()=>window.reconnect());
  await expect(page.locator("#login")).toHaveText("Sign in");
  await expect(page.locator("#notice")).toContainText("Wallet changed");
  await page.evaluate(()=>{window.stallWallet=false;window.resumeWallet();});
  await loginWithWallet(page);
  await expect(page.getByText("never publish")).toHaveCount(0);
  expect(sender.sent).toHaveLength(0);
});

test("a public retry asks the wallet once and a late confirmation cannot erase an edited draft",async({page})=>{
  const {prompts}=await installWallet(page);
  const mock=await openLocal(page);
  await loginWithWallet(page);await join(page);
  const field=page.locator("#composer input"),sendButton=page.locator("#composer button");
  const reject=async text=>{
    mock.accept=false;
    await field.fill(text);
    await sendButton.click();
    await expect(page.locator("#notice")).toContainText("No relay confirmed");
  };
  await reject("Same public post");
  mock.accept=true;
  await sendButton.click();
  await expect(field).toHaveValue("");
  await expect.poll(()=>mock.sent.length).toBe(4);
  expect(prompts).toHaveLength(2); // Login, then one public signature.
  expect(mock.sent[0]).toEqual(mock.sent[3]);
  await reject("Late post");
  mock.links[1].deliver(mock.sent[4]);
  await expect(page.locator("#notice")).toHaveText("Public post confirmed.");
  await expect(field).toHaveValue("");
  await reject("Another delayed post");
  await field.fill("my new draft");
  mock.links[0].deliver(mock.sent[6]);
  await expect(page.locator("#feed article")).toHaveCount(3);
  await expect(field).toHaveValue("my new draft");
  expect(mock.sent).toHaveLength(8);
  expect(prompts).toHaveLength(4);
});
