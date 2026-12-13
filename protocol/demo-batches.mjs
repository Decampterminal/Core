// Local test vectors only. The fixture simulates the blob encoder. Persist
// public keys only, and require the trusted digest separately on import.
import assert from "node:assert/strict";
import {createPublicKey} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {verifyBatchChain} from "./room.mjs";
import {fixture} from "./tests/fixture.mjs";

function verify({publicKeys,batches},digest) {
  const keys=Object.create(null);
  for (const name of ["a","b"]) {
    const x=publicKeys[name];
    assert.match(x,/^[A-Za-z0-9_-]{43}$/);
    keys[name]={publicKey:createPublicKey({format:"jwk",key:{kty:"OKP",crv:"Ed25519",x}})};
  }
  const model=fixture(undefined,keys);
  try {return verifyBatchChain(batches,digest,model.ports);}
  finally {model.ledger.close();}
}

function generate(path) {
  const {ledger,keys,pay,make,submit,fill}=fixture();
  try {
    pay("a",501n);pay("b",500n);
    fill(999);
    assert.equal(ledger.batch(1),undefined);
    console.log("999건에서 묶음 생성 대기");
    const last=make("b",499,"Afterbell 로컬 검증 1,000");
    assert.equal(submit(last),submit(last));
    const draft=ledger.batch(1);
    assert.equal(ledger.verifyBatch(1,draft).rows.length,1000);
    const id=submit(make("a",0,"global 0"));
    submit(make("a",0,id,"delete"));
    assert.equal(ledger.batchStatus().needed,1);
    submit(make("a",500,"다음 메시지"));
    const page=ledger.batch(1);
    assert.throws(()=>ledger.verifyBatch(1,draft),/untrusted header/);
    assert.throws(()=>ledger.verifyBatch(1,{...page,bytes:page.bytes.replace("global 1","global 2")}),/blob mismatch/);
    console.log("등록 전 삭제 후 재구성 완료. 이전 묶음과 변조된 본문 거절");
    const publicKeys=Object.fromEntries(Object.entries(keys).map(([name,key])=>
      [name,key.publicKey.export({format:"jwk"}).x]));
    const text=JSON.stringify({publicKeys,batches:[page]});
    const result=verify(JSON.parse(text),page.header.digest);
    if (path) writeFileSync(path,text,{flag:"wx",mode:0o600});
    return result;
  } finally {ledger.close();}
}

const [mode="generate",path,digest]=process.argv.slice(2);
let summary;
if (mode==="generate" && !digest) summary=generate(path);
else if (mode==="verify" && path && digest) summary=verify(JSON.parse(readFileSync(path,"utf8")),digest);
else throw Error("Use generate [new-file] or verify <file> <trusted-digest>");
console.log(`${summary.batches}개 묶음, ${summary.messages}건 검증 통과\n${summary.digest}`);
