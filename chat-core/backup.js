import {isKey,verify,hash} from "./crypto.js";
import {check,empty,extend} from "./events.js";

const encode=value=>new TextEncoder().encode(value);
const decode=data=>new TextDecoder("utf-8",{fatal:true}).decode(data);
const history="Afterbell history v1",transfer="Afterbell device transfer v1";
const random=n=>crypto.getRandomValues(new Uint8Array(n));
export const maxBackup=32*1024*1024;
const signatureInput=async (domain,owner,body)=>JSON.stringify([domain,owner,await hash(body)]);
const algorithm=(domain,owner,iv)=>({name:"AES-GCM",iv,additionalData:encode(domain+"|"+owner)});
async function derive(password,salt) {
  check(typeof password==="string" && password.length>=12 && password.length<=256 &&
    !/[\uD800-\uDFFF]/u.test(password));
  const raw=await crypto.subtle.importKey("raw",encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,hash:"SHA-256",iterations:600000},
    raw,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}

// Keep the original .abchat byte layout and signature domain. A transfer
// authenticates the owner inside its ciphertext, before the new device has a key.
async function seal(domain,{address,sign},body,password) {
  const magic=encode(domain+"\n");
  check(isKey(address) && body.length<=maxBackup);
  const input=await signatureInput(domain,address,body);
  const signature=await sign(input);
  await verify(address,input,signature);
  const clear=encode(JSON.stringify({body,signature}));
  check(clear.length+magic.length+16+12+16<=maxBackup);
  const salt=random(16),iv=random(12);
  const cipher=await crypto.subtle.encrypt(algorithm(domain,domain===history?address:"",iv),
    await derive(password,salt),clear);
  return new Blob([magic,salt,iv,cipher],{type:"application/octet-stream"});
}

async function unseal(domain,owner,file,password,active) {
  const magic=encode(domain+"\n"),headerSize=magic.length+16+12;
  check(file instanceof Blob && file.size>headerSize+16 && file.size<=maxBackup && active());
  const data=new Uint8Array(await file.arrayBuffer());
  check(active() && data.length===file.size && magic.every((v,i)=>data[i]===v));
  const salt=data.slice(magic.length,magic.length+16),iv=data.slice(headerSize-12,headerSize);
  const key=await derive(password,salt);
  check(active());
  const clear=await crypto.subtle.decrypt(algorithm(domain,owner,iv),key,data.subarray(headerSize));
  const {signature,body}=JSON.parse(decode(clear));
  check(typeof body==="string" && typeof signature==="string" && active());
  return {body,signature};
}

async function verifiedLogs(owner,logs,active) {
  const chains=new Map();
  check(Array.isArray(logs) && logs[0]?.[0]===owner);
  for (const pair of logs) {
    check(active() && Array.isArray(pair) && pair.length===2);
    const [address,rows]=pair;
    check(isKey(address) && !chains.has(address) && Array.isArray(rows));
    const chain=await extend(address,empty(),rows,{active});
    check(rows.every((row,i)=>row.text===chain.rows[i].text));
    chains.set(address,chain);
  }
  return chains;
}

// History files never contain the signing key or wallet.
export async function sealHistory(identity,logs,password) {
  check(logs.has(identity.address));
  return seal(history,identity,JSON.stringify([...logs]),password);
}

export async function openHistory(owner,file,password,active=()=>true) {
  check(isKey(owner));
  const {body,signature}=await unseal(history,owner,file,password,active);
  await verify(owner,await signatureInput(history,owner,body),signature);
  return verifiedLogs(owner,JSON.parse(body),active);
}

// Only the existing wrapped app key is portable. Do not serialize the
// identity object, an external wallet or the live signing function.
export async function sealTransfer(identity,logs,password) {
  check(!identity.wallet && identity.profile && identity.address===identity.profile.address &&
    logs.keys().next().value===identity.address);
  const {format,address,salt,iv,wrapped}=identity.profile;
  const body=JSON.stringify([Date.now(),{format,address,salt,iv,wrapped},[...logs]]);
  return seal(transfer,identity,body,password);
}

export async function openTransfer(file,password,active=()=>true) {
  const {body,signature}=await unseal(transfer,"",file,password,active);
  const fields=JSON.parse(body);
  check(Array.isArray(fields) && fields.length===3);
  const [createdAt,profile,logs]=fields;
  const owner=profile?.address;
  check(isKey(owner) && Number.isSafeInteger(createdAt) && createdAt>=0 && createdAt<=8640000000000000);
  await verify(owner,await signatureInput(transfer,owner,body),signature);
  const chains=await verifiedLogs(owner,logs,active);
  let messages=0;
  for (const chain of chains.values()) messages+=chain.state.own.length;
  const summary=Object.freeze({address:owner,createdAt,authors:chains.size,messages});
  return {profile,chains,summary};
}
