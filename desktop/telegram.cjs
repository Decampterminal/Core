const {join}=require("node:path");
const {readFileSync,writeFileSync,mkdirSync}=require("node:fs");
const {randomBytes}=require("node:crypto");

function openClient(app,storage,apiId,apiHash) {
  if(!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.()==="basic_text")
    throw Error("storage");
  const root=join(app.getPath("userData"),"telegram");
  mkdirSync(root,{recursive:true,mode:0o700});
  const file=join(root,"database.key");
  let key;
  try { key=storage.decryptString(readFileSync(file)); }
  catch(error) {
    if(error.code!=="ENOENT") throw error;
    key=randomBytes(32).toString("base64");
    writeFileSync(file,storage.encryptString(key),{flag:"wx",mode:0o600});
  }
  const runtime=join(process.resourcesPath,"telegram");
  const tdl=app.isPackaged?require(join(runtime,"client.cjs")):require("tdl");
  if(!configured) {
    const lib={win32:"tdjson.dll",darwin:"libtdjson.dylib",linux:"libtdjson.so"}[process.platform];
    tdl.configure({tdjson:app.isPackaged?join(runtime,lib):require("prebuilt-tdlib").getTdjson(),verbosityLevel:0});
    configured=true;
  }
  return tdl.createClient({apiId,apiHash,databaseDirectory:join(root,"db"),filesDirectory:join(root,"files"),
    databaseEncryptionKey:key,tdlibParameters:{use_secret_chats:false,use_message_database:true,
      system_language_code:"en",device_model:"Desktop",application_version:app.getVersion()}});
}
let configured=false;
const steps={
  WaitPhoneNumber:"phone",WaitCode:"code",WaitPassword:"password",
  WaitEmailAddress:"email",WaitEmailCode:"emailCode",Ready:"ready",Closed:"idle",
  WaitTdlibParameters:"starting",LoggingOut:"closing",Closing:"closing"
};
function telegram(create,changed) {
  let client,stage="idle",allowed=new Set(),busy=false;
  const status=()=>({stage});
  function reset() {
    client=null;
    allowed.clear();
    stage="idle";
    changed();
  }
  function start() {
    const current=create();
    client=current;
    stage="starting";
    current.on("error",()=>{if(current===client){stage="error";changed();}});
    current.on("close",()=>{if(current===client) reset();});
    current.on("update",update=>{
      if(current!==client) return;
      if(update._==="updateAuthorizationState") {
        stage=steps[update.authorization_state._.replace(/^authorizationState/,"")]??"unsupported";
        if(stage!=="ready") allowed.clear();
        changed();
      } else if(stage==="ready" && ["updateNewMessage","updateMessageContent","updateDeleteMessages",
          "updateChatTitle","updateChatLastMessage"].includes(update._)) changed();
    });
  }
  async function request(action,value) {
    if(action==="status") return status();
    if(action==="connect" && !client) {start();return status();}
    const active=client;
    if(!active) throw Error();
    const call=async query=>{
      const result=await active.invoke(query);
      if(active!==client) throw Error();
      return result;
    };
    if(stage!=="ready") {
      if(action!==stage || typeof value!=="string" || !value || value.length>512) throw Error();
      const query={
        phone:{_:"setAuthenticationPhoneNumber",phone_number:value},
        code:{_:"checkAuthenticationCode",code:value},
        password:{_:"checkAuthenticationPassword",password:value},
        email:{_:"setAuthenticationEmailAddress",email_address:value},
        emailCode:{_:"checkAuthenticationEmailCode",code:{_:"emailAddressAuthenticationCode",code:value}}
      }[stage];
      if(!query?._) throw Error();
      await call(query);
      return status();
    }
    if(action==="logout") {await active.invoke({_:"logOut"});return status();}
    if(action==="list") {
      const {chat_ids}=await call({_:"getChats",chat_list:{_:"chatListMain"},limit:50});
      const chats=await Promise.all(chat_ids.map(chat_id=>call({_:"getChat",chat_id})));
      if(stage!=="ready" || active!==client) throw Error();
      allowed=new Set(chat_ids);
      return {stage,chats:chats.map(({id,title,unread_count})=>({id,title,unread:unread_count}))};
    }
    if(action==="history" && allowed.has(value)) {
      // A cold local cache can return only the latest message on the first request.
      const messages=[];
      for(let page=0;page<4 && messages.length<40;page++) {
        const cursor=messages.at(-1)?.id??0;
        const batch=await call({_:"getChatHistory",chat_id:value,from_message_id:cursor,
          offset:0,limit:40-messages.length,only_local:false});
        const older=batch.messages.filter(m=>!cursor || m.id<cursor);
        if(!older.length) break;
        messages.push(...older);
      }
      if(stage!=="ready") throw Error();
      const names=new Map();
      for(const {sender_id:s} of messages) {
        const id=s.user_id??s.chat_id;
        if(!names.has(id)) names.set(id,call(s.user_id?{_:"getUser",user_id:id}:{_:"getChat",chat_id:id})
          .then(row=>row.title||[row.first_name,row.last_name].filter(Boolean).join(" ")).catch(()=>""));
      }
      const rows=await Promise.all(messages.reverse().map(async m=>({
        id:m.id,date:m.date,author:m.is_outgoing?"You":await names.get(m.sender_id.user_id??m.sender_id.chat_id),
        text:m.content.text?.text||m.content.caption?.text||"[Media or service message]"
      })));
      if(active!==client || stage!=="ready") throw Error();
      return {stage,messages:rows};
    }
    throw Error();
  }
  return {
    async handle(action,value) {
      if(action==="disconnect") {
        const old=client;
        if(old) {
          stage="closing";
          allowed.clear();
          await old.close().catch(()=>{if(client===old) reset();});
        }
        return status();
      }
      if(busy && action!=="status") return {...status(),error:"busy"};
      if(action==="status") return status();
      busy=true;
      try {return await request(action,value);}
      catch(error) {return {...status(),error:["setup","storage"].includes(error.message)?error.message:"failed"};}
      finally {busy=false;}
    },
    async close(){const old=client;reset();await old?.close().catch(()=>{});}
  };
}
module.exports={telegram,openClient};
