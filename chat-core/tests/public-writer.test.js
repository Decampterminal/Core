import test from "node:test";
import assert from "node:assert/strict";
import {publicWriter} from "../public-writer.js";
import {publicLimit} from "../public-events.js";

const item=i=>({id:i.toString(16).padStart(64,"0"),at:10});
test("an unsuccessful local write is retained and automatically retried without another incoming message",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const states=[],writes=[];
  const writer=publicWriter(async batch=>{
    writes.push(batch);
    if(writes.length===1) throw Error("full");
  },ok=>states.push(ok));
  const note=item(1);
  assert.equal(await writer.add(note),false);
  assert.equal(writer.size,1);
  t.mock.timers.tick(999);
  assert.equal(writes.length,1);
  t.mock.timers.tick(1);
  assert.equal(await writer.settled,true);
  assert.deepEqual(writes,[[note],[note]]);
  assert.deepEqual(states,[false,true]);
  assert.equal(writer.size,0);
});

test("arrivals while a write is in progress coalesce into one follow-up without overlapping commits",async()=>{
  const held=Promise.withResolvers(),batches=[];
  const writer=publicWriter(async batch=>{
    batches.push(batch);
    if(batches.length===1) await held.promise;
  },()=>{});
  const first=writer.add(item(1));
  await Promise.resolve();
  const next=writer.add(item(2));
  const last=writer.add(item(3));
  assert.equal(next,last);
  assert.equal(batches.length,1);
  held.resolve();
  assert.deepEqual(await Promise.all([first,next,last]),[true,true,true]);
  assert.deepEqual(batches,[[item(1)],[item(2),item(3)]]);
  assert.equal(writer.size,0);
});

test("a failed transaction keeps later arrivals and manual retry replaces the pending timer",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const held=Promise.withResolvers(),batches=[];
  const writer=publicWriter(async batch=>{
    batches.push(batch);
    if(batches.length===1) await held.promise;
  },()=>{});
  const first=writer.add(item(1));
  await Promise.resolve();
  const next=writer.add(item(2));
  held.reject(Error("full"));
  assert.deepEqual(await Promise.all([first,next]),[false,false]);
  assert.equal(writer.size,2);
  assert.equal(await writer.flush(),true);
  t.mock.timers.tick(60000);
  assert.deepEqual(batches,[[item(1)],[item(1),item(2)]]);
  assert.equal(writer.size,0);
});

test("a prolonged storage outage caps the retry buffer at the most recent 200 distinct signed IDs",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let blocked=true;
  const saved=[];
  const writer=publicWriter(async batch=>{
    if(blocked) throw Error("offline storage unavailable");
    saved.push(...batch);
  },()=>{});
  await writer.add(item(0));
  for(let i=0;i<publicLimit+10;i++) await writer.add(item(i));
  await writer.add(item(7));
  await writer.add(item(200));
  assert.equal(writer.size,publicLimit);
  blocked=false;
  await writer.flush();
  assert.deepEqual(saved.map(n=>n.id),Array.from({length:publicLimit},(_,i)=>item(i+10).id));
  assert.equal(writer.size,0);
});
