const labels={phone:"Phone number with country code",code:"Telegram login code",
  password:"Two-step verification password",email:"Email address",emailCode:"Email code"};
const errors={setup:"Set TELEGRAM_API_ID and TELEGRAM_API_HASH, then restart the desktop app.",
  storage:"Unlock your system key store and try again.",failed:"Could not complete the request. Check your details and connection.",
  busy:"Another request is in progress. Try again shortly."};

function element(tag,text) {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
function button(label,action) {
  const node=element("button",label);
  node.type="button";
  node.onclick=action;
  return node;
}

export function mountTelegram(host,api) {
  const panel=element("section",""),bar=element("div",""),notice=element("p",""),body=element("div","");
  panel.className="telegram-panel";
  bar.className="action-row";
  notice.setAttribute("role","status");
  body.className="telegram-feed";
  panel.append(bar,notice,body);
  host.append(panel);
  let selected,stage,closed=false,pending=false,dirty=false,timer,previous;
  function schedule() {
    if(closed) return;
    dirty=true;
    if(!pending && !timer) timer=setTimeout(()=>{timer=null;void run();},500);
  }
  const unwatch=api.watch(schedule);
  function render(next) {
    if(stage===next) return;
    stage=next;
    previous=null;
    bar.replaceChildren();
    body.replaceChildren();
    if(stage==="ready") {
      bar.append(button("Refresh",()=>run()),button("Log out",()=>run("logout")));
      return;
    }
    selected=null;
    if(stage==="idle") {
      body.append(element("p","Read your recent Telegram chats here. Messages stay separate from Global chat."),
        button("Connect Telegram",()=>run("connect")));
      return;
    }
    bar.append(button("Disconnect",()=>run("disconnect")));
    if(!Object.hasOwn(labels,stage)) {
      body.append(element("p",({starting:"Connecting…",closing:"Disconnecting…",
        unsupported:"This sign-in method is unavailable. Try an existing account with phone sign-in.",
        error:"Telegram could not start. Check your app credentials and reconnect."})[stage]||"Waiting for Telegram…"));
      return;
    }
    const form=element("form",""),field=element("input",""),label=element("label",labels[stage]);
    field.type=({phone:"tel",email:"email",password:"password"})[stage]||"text";
    field.autocomplete="off";
    field.required=true;
    field.maxLength=512;
    label.append(field);
    form.append(label,element("button","Continue"));
    form.onsubmit=e=>{
      e.preventDefault();
      if(pending) return;
      const value=field.value;
      field.value="";
      void run(stage,value);
    };
    body.append(form);
  }
  function draw(data) {
    const snapshot=JSON.stringify([selected?.id,data]);
    if(snapshot===previous) return;
    const follow=!previous || body.scrollHeight-body.scrollTop-body.clientHeight<48;
    previous=snapshot;
    const top=body.scrollTop;
    body.replaceChildren();
    if(!selected) {
      for(const chat of data.chats) body.append(button(chat.title+(chat.unread?" · "+chat.unread:""),()=>{
        if(pending) return;
        selected=chat;
        previous=null;
        bar.prepend(button("Chats",()=>{
          if(pending) return;
          selected=null;
          stage=null;
          void run();
        }));
        body.replaceChildren();
        void run();
      }));
      if(!data.chats.length) body.append(element("p","No recent chats. Refresh to check again."));
    } else {
      body.append(element("h3",selected.title));
      for(const row of data.messages) {
        const article=element("article","");
        article.append(element("strong",row.author),element("time",new Date(row.date*1000).toLocaleString()),element("p",row.text));
        body.append(article);
      }
      if(!data.messages.length) body.append(element("p","No messages yet."));
    }
    body.scrollTop=selected && follow?body.scrollHeight:top;
  }
  async function run(action="status",value) {
    if(pending || closed) return;
    pending=true;
    dirty=false;
    try {
      const state=await api.request(action,value);
      if(closed) return;
      render(state.stage);
      if(state.error) {notice.textContent=errors[state.error]||errors.failed;return;}
      if(action!=="status" || stage==="ready") notice.textContent="";
      if(stage!=="ready") return;
      const result=await api.request(selected?"history":"list",selected?.id);
      if(closed) return;
      if(result.error) {notice.textContent=errors.failed;return;}
      draw(result);
    } catch {if(!closed) notice.textContent=errors.failed;}
    finally {pending=false;if(dirty) schedule();}
  }
  void run();
  return ()=>{closed=true;clearTimeout(timer);unwatch();panel.remove();void api.request("disconnect");};
}
