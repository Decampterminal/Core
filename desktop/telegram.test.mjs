import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {telegram} from "./telegram.cjs";

function fixture() {
  const client=new EventEmitter(),queries=[];
  const auth=name=>client.emit("update",{_:"updateAuthorizationState",authorization_state:{_:"authorizationState"+name}});
  client.close=async()=>client.emit("close");
  client.invoke=async query=>{
    queries.push(query._);
    switch(query._) {
      case "getChats":return {chat_ids:[42]};
      case "getChat":return {id:42,title:"Test",unread_count:1};
      case "getUser":return {first_name:"Sender"};
      case "getChatHistory":return {messages:[2,1].map(id=>({id,date:id,sender_id:{user_id:7},content:{text:{text:"Text"}}}))};
      case "checkAuthenticationCode":throw Error("private code");
      default:return {};
    }
  };
  let changes=0;
  const service=telegram(()=>client,()=>changes++);
  return {service,client,auth,queries,changes:()=>changes};
}
test("Only the active sign-in step can submit credentials and errors stay private",async()=>{
  const {service:{handle},auth,queries}=fixture();
  assert.equal((await handle("connect")).stage,"starting");
  auth("WaitPhoneNumber");
  assert.equal((await handle("history",42)).error,"failed");
  await handle("phone","+1234");
  auth("WaitCode");
  assert.deepEqual(await handle("code","1234"),{stage:"code",error:"failed"});
  auth("WaitPassword");
  await handle("password","test");
  assert.deepEqual(queries,["setAuthenticationPhoneNumber","checkAuthenticationCode","checkAuthenticationPassword"]);
});
test("Reads only listed chats in order, refreshes and drops access on disconnect",async()=>{
  const {service:{handle},client,auth,queries,changes}=fixture();
  await handle("connect");
  auth("Ready");
  assert.equal((await handle("history",42)).error,"failed");
  assert.equal((await handle("list")).chats[0].unread,1);
  assert.equal((await handle("history",43)).error,"failed");
  const rows=(await handle("history",42)).messages;
  assert.deepEqual(rows.map(row=>row.id),[1,2]);
  assert.equal(rows[0].author,"Sender");
  assert.equal(queries.filter(q=>q==="getUser").length,1);
  const before=changes();
  client.emit("update",{_:"updateNewMessage"});
  assert.equal(changes(),before+1);
  assert.equal((await handle("sendMessage")).error,"failed");
  assert.equal((await handle("disconnect")).stage,"idle");
  assert.equal((await handle("history",42)).error,"failed");
});
test("A closed client cannot return an outstanding chat list",async()=>{
  const {service,client,auth}=fixture();
  await service.handle("connect");
  auth("Ready");
  let finish;
  client.invoke=()=>new Promise(resolve=>{finish=resolve;});
  const pending=service.handle("list");
  await service.close();
  finish({chat_ids:[42]});
  assert.deepEqual(await pending,{stage:"idle",error:"failed"});
});
