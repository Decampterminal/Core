import {createModal,createSelect,createToast,confirmAction,message} from "../frontend/ui.js";
import {providers,settingsControl} from "../frontend/connection-control.js";
import {publicSettings} from "./solana-feed.js";

const errors={
  key:"Enter a valid Helius API key.",
  https:"Enter an HTTPS address with a public hostname. Omit usernames, passwords and fragments.",
  wss:"Enter a secure WSS address or leave it blank.",
  template:"Include {key} in a URL path or query to use the API key field.",
  customKey:"Enter a new API key for the {key} placeholder.",
  host:"To reuse {key}, use the same host and port for HTTPS and WSS.",
  chain:"This provider is on a different network. Use Solana mainnet.",
  http:"Couldn’t reach Solana mainnet. Check your address and API key.",
  read:"Couldn’t read the pool’s confirmed trades. Check your RPC permissions.",
  socket:"Couldn’t subscribe to all three pools. Check the WSS address and key.",
  limited:"The provider is rate limiting requests. Try again in a moment.",
  busy:"Another connection check is finishing. Try again.",
  locked:"Saved settings are locked. Unlock your device’s key store or reset the connection.",
  storage:"Couldn’t save these settings. Your previous connection is still active.",
  cancelled:"Connection check cancelled."
};
const privateMode=mode=>mode==="helius" || mode==="custom";

function secretField(id,label) {
  // Static field definitions only. Existing credentials are never inserted.
  return `<div class="ui-field" id="rpc-${id}-field" hidden>
    <label for="rpc-${id}">${label}</label>
    <div class="rpc-entry">
      <input type="password" id="rpc-${id}" spellcheck="false" autocorrect="off" autocapitalize="none"
        autocomplete="new-password" maxlength="${id==="key"?512:2048}" aria-describedby="rpc-hint rpc-status">
      <button type="button" data-reveal="${id}" aria-label="Show ${label}" aria-pressed="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12Q12-3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.2"/><path d="m4 4 16 16"/></svg>
      </button>
    </div>
  </div>`;
}

export function installConnectionSettings(onChange) {
  const desktop=location.protocol==="afterbell:";
  const bridge=desktop && window.afterbellConnection;
  const panel=document.createElement("div");
  panel.id="rpc-dialog";
  panel.hidden=true;
  panel.setAttribute("aria-labelledby","rpc-title");
  panel.innerHTML=`<div class="bar"><h2 id="rpc-title">RPC settings</h2>
    <button type="button" data-close aria-label="Close RPC settings">×</button></div>
    <p class="rpc-description">One Solana connection for your chart, trades and market widgets.</p>
    <form class="dialog-form" autocomplete="off" novalidate hidden>
      <div class="ui-field"><span>Provider</span>
        <button type="button" id="rpc-provider" aria-label="Provider"></button>
      </div>
      <p id="rpc-hint"></p>
      ${desktop?secretField("http","HTTPS RPC URL")+secretField("ws","WSS URL (optional)")+secretField("key","API key"):""}
      <p id="rpc-storage" hidden></p>
      <div class="action-row">
        <button type="submit" class="primary" id="rpc-save">Save</button>
        <button type="button" id="rpc-check" hidden>Test</button>
        <button type="button" id="rpc-reset" hidden>Reset</button>
      </div>
    </form>
    <p id="rpc-status" role="status" hidden></p>`;
  const toast=document.createElement("div");
  toast.id="rpc-toast";
  toast.hidden=true;
  toast.setAttribute("role","status");
  document.body.append(panel,toast);
  const notify=createToast(toast);
  const $=id=>panel.querySelector("#rpc-"+id);
  const form=panel.querySelector("form"),status=$("status"),provider=$("provider");
  const picker=createSelect(provider,providers,"auto");
  const fields=[...form.querySelectorAll("input")];
  let info,busy=false,epoch=0;
  const modal=createModal(panel,{onClose(){
    epoch++;
    if(busy && bridge) bridge.cancel().catch(()=>{});
    clear();
    busy=false;
    form.hidden=true;
  }});

  function clear() {
    message(status,"");
    for(const input of fields) {
      input.value="";
      input.type="password";
      input.removeAttribute("aria-invalid");
      input.nextElementSibling.setAttribute("aria-pressed","false");
    }
  }
  function controls(wait) {
    busy=wait;
    const blocked=privateMode(provider.value) && !desktop;
    for(const element of form.elements) element.disabled=wait;
    $("save").disabled=wait || blocked || Boolean(info.locked);
    $("save").textContent=privateMode(provider.value) && desktop && !info.secure?"Use once":"Save";
    $("check").hidden=!desktop;
    $("reset").hidden=info.mode==="auto" && !info.locked;
    form.setAttribute("aria-busy",String(wait));
  }
  function render() {
    clear();
    const mode=provider.value,custom=mode==="custom",secret=privateMode(mode);
    const kept=mode===info.mode;
    const hints={
      auto:info.envKey?"Uses the configured Helius key with PublicNode as backup.":"Uses the default public connection. No API key needed.",
      public:"Uses PublicNode for public Solana data. No API key needed.",
      solana:"Uses Solana’s public endpoint with PublicNode as backup.",
      helius:"Enter your Helius mainnet key. The app sets up HTTPS and WSS for you.",
      custom:"Paste complete URLs or put {key} in a path or query. Blank WSS uses the HTTPS address."
    };
    if(desktop) {
      $("http-field").hidden=$("ws-field").hidden=!custom;
      $("key-field").hidden=!secret;
      if(custom && kept) hints.custom+=" To change either address, replace both together.";
      $("http").placeholder=kept?"Saved · leave blank to keep":"https://rpc.example.com/{key}";
      $("ws").placeholder=kept && info.separateSocket?"Saved · leave blank to keep":"Use HTTPS address";
      $("key").placeholder=kept && info.hasKey?"Saved · enter to replace":custom?"Optional unless using {key}":"Paste your API key";
    }
    message($("hint"),secret && !desktop?"Open the desktop app to set up a private provider. This preview only connects to public RPCs.":hints[mode]);
    let note="";
    if(info.locked) note=errors.locked;
    else if(secret && desktop) note=info.secure?"Tested before saving. Encrypted on this device.":"Device encryption unavailable. Private settings last until you quit.";
    else if(privateMode(info.mode)) note="Saving removes the private settings from this device.";
    message($("storage"),note);
    controls(false);
  }
  async function open() {
    if(modal.open) return;
    const current=++epoch;
    modal.present();
    message(status,"Loading connection…");
    try {
      const result=desktop?await bridge.info():publicSettings();
      if(current!==epoch) return;
      if(!result?.ok) throw Error();
      info=result;
      picker.setValue(info.mode);
      form.hidden=false;
      render();
    } catch {
      if(current===epoch) message(status,"Couldn’t open your connection settings. Reopen decapm and try again.");
    }
  }
  function draft() {
    const mode=provider.value;
    if(desktop && mode==="custom") return {mode,http:$("http").value,ws:$("ws").value,key:$("key").value};
    if(desktop && mode==="helius") return {mode,key:$("key").value};
    return {mode};
  }
  async function run(action,reset=false) {
    if(busy || form.hidden) return;
    const current=epoch;
    const next=reset?{mode:"auto"}:draft();
    if(!desktop && privateMode(next.mode)) return;
    if(action==="apply" && (reset || privateMode(info.mode) && !privateMode(next.mode))) {
      if(!await confirmAction(reset?"Reset RPC settings?":"Switch provider?",
        reset?"Remove saved RPC settings and restore the default connection for all market widgets?":
          "This removes the private connection and API key from this device.",reset?"Reset":"Switch")) return;
    }
    if(current!==epoch) return;
    controls(true);
    const testing=action==="check";
    message(status,testing || privateMode(next.mode)?"Checking mainnet and pool subscriptions…":"Applying connection…");
    let result;
    const method=!testing && privateMode(next.mode) && !info.secure?"once":action;
    try {result=desktop?await bridge[method](next):publicSettings(next.mode);}
    catch {result={ok:false};}
    if(result?.ok && !testing) {
      // A commit may have finished just before the window was dismissed.
      onChange(result);
      if(current===epoch) {busy=false;modal.close();}
      notify(result.storage==="session"?"Connection updated for this session":reset?"Default connection restored":"Market connection updated");
      return;
    }
    if(current!==epoch) return;
    controls(false);
    if(result?.ok) {
      message(status,result.fallback?"Mainnet confirmed. All three pools connected via the backup socket.":"Mainnet confirmed. All three pool subscriptions are working.");
      return;
    }
    const code=result?.error;
    message(status,errors[code] || "Couldn’t update the connection. Check your settings.");
    const id=({key:"key",customKey:"key",template:"key",https:"http",wss:"ws",host:"ws"})[code];
    const target=id && $(id);
    if(target && !target.closest("[hidden]")) {
      target.setAttribute("aria-invalid","true");
      target.focus();
    }
  }
  provider.onchange=render;
  for(const input of fields) {
    const reveal=input.nextElementSibling;
    reveal.onclick=()=>{
      input.type=input.type==="password"?"text":"password";
      reveal.setAttribute("aria-pressed",String(input.type==="text"));
    };
    input.oninput=()=>{
      for(const field of fields) field.removeAttribute("aria-invalid");
      message(status,"");
    };
  }
  form.onsubmit=event=>{event.preventDefault();run("apply");};
  $("check").onclick=()=>run("check");
  $("reset").onclick=()=>run("apply",true);
  const chart=settingsControl("Chart RPC settings",open);
  chart.id="chart-settings";
  document.querySelector("#quote .identity").append(chart);
  const list=settingsControl("Market RPC settings",open);
  list.id="market-settings";
  document.querySelector("#market .widget-actions").prepend(list);
  return open;
}
