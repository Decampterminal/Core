import {installMarkets} from "./markets.js";
import {tokens} from "./candles.js";
import {installLayout} from "./layout.js";
import {roomQuery as $} from "./chat-window.js";
import {createActionPicker, createModal, createSelect, confirmAction, filePicker, message, validate, tickerImage} from "../frontend/ui.js";
import {examples,installDemo} from "./room-demo.js";
import {signIn,savedProfile,importPrivateKey,wallets,short,Conflict,RecoveryAvailable,BackupRequired,canDelete} from "../chat-core/index.js";
import {maxBackup} from "../chat-core/backup.js";
import {installPeerUI} from "./peer-ui.js";
import {installGlobalChat} from "./global-chat.js";
import {verifyPublic} from "../chat-core/public-events.js";
import {lookup,mention,chartURL,tagFor} from "./chart-catalog.js";
import {badge,icon} from "./series-library.js";
import {installPosition} from "./position.js";
import {contracts} from "./dex-data.js";
import {widgetLogo} from "./widget-logo.js";

if (/^https?:$/.test(location.protocol) && location.pathname.endsWith("/room.html") &&
    "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./room-sw.js",{scope:"./room.html"}).catch(()=>{
    // Directly opened files and browsers without workers still use local data.
  });
}
const methods=createSelect($('#method'));
const formats=createSelect($('#history-format'),[['history','History only (.abchat)'],['move','Move to a new device']]);
const updateFile=filePicker($('#key-file'),$('#choose-key'));
const updateMoveFile=filePicker($('#move-file'),$('#move-choose'));
// A narrow desktop window can be tiled next to a detached chat.
const native=__DESKTOP__ && location.protocol==="afterbell:";
document.body.classList.toggle("desktop-app",native);
const mobile=matchMedia(native?"not all":"(max-width:850px)");
let session=null, writing=false;
const demo=__DESKTOP__?null:installDemo({session:()=>session,show,choice,close:()=>modal.close(),write,$});
const {ticker,...markets}=installMarkets(mobile);
const peerUI=installPeerUI(()=>session,login);
const globalChat=installGlobalChat({show,choice,refresh,renderFeed,user:()=>session,close:()=>modal.close()});
function refresh() {
  $('#login').textContent=session?short(session.address):'Sign in';
  $('#history').hidden=!session || globalChat.enabled;
  $('#history').disabled=writing;
  if (!__DESKTOP__ && !globalChat.enabled) demo.refresh();
  $('#global-chat').disabled=writing;
  $('#composer button').setAttribute("aria-label",globalChat.enabled?"Send publicly":"Send");
  $('#composer button').disabled=writing;
}
function post(address,text,index,time,entry) {
  const article=document.createElement('article');
  if (entry?.mine) article.classList.add('mine');
  article.innerHTML='<span class="avatar" aria-hidden="true"></span><div><div class="byline"><button type="button"></button><small>You</small><time></time></div><p></p></div>';
  article.querySelector('.avatar').textContent=address.slice(0,2);
  const byline=article.querySelector('.byline button');
  byline.textContent=short(address);
  byline.dataset.tip=address;
  byline.setAttribute('aria-label','View address '+address);
  byline.onclick=()=>showAddress(address,!!entry?.mine,entry,article.querySelector('p').textContent);
  article.querySelector('.byline small').textContent=!__DESKTOP__ && !entry?'Demo':entry.mine?'You':entry.public?'Public':'Peer';
  article.querySelector('time').textContent=time;
  article.querySelector('p').textContent=text;
  const content=article.lastElementChild;
  const row=document.createElement('div');
  row.className='action-row';
  if(tokens[index]) {
    const b=document.createElement('button');b.className='symbol';b.innerHTML=tickerImage(tokens[index].sym);
    b.append('$'+tokens[index].sym+' ↗');
    ticker(b,index);row.append(b);
  }
  if(entry) for(const item of mention(text)) {
    const b=document.createElement(item.external?'a':'button');
    b.className='symbol chart-tag';
    b.textContent=tagFor(item)+' ↗';
    b.dataset.symbol=item.id;
    if(item.external) {
      b.href=chartURL(item.tv);b.target='_blank';b.rel='noopener noreferrer';
      // Detached chat has no window-opening privileges. Forward only a
      // deliberate click on the validated provider link to the owning desk.
      b.onclick=e=>{
        if(b.ownerDocument===document) return;
        e.preventDefault();window.open(chartURL(item.tv),"_blank","noopener,noreferrer");
      };
    }
    else {
      b.type='button';
      b.onclick=()=>document.dispatchEvent(new CustomEvent("afterbell:symbol",{detail:item.id}));
    }
    row.append(b);
  }
  if(entry) for(const address of contracts(text)) {
    const button=document.createElement('button');
    button.type='button';
    button.className='symbol chart-tag';
    button.append(widgetLogo("widget:gmgn:chart"),'GMGN · '+short(address)+' ↗');
    button.dataset.tip=address;
    button.onclick=()=>{
      const open=chain=>{
        modal.close();
        document.dispatchEvent(new CustomEvent("afterbell:gmgn",{detail:{chain,address}}));
      };
      if(!address.startsWith("0x")) return open("sol");
      show("Open GMGN chart","Choose the network for "+short(address)+".");
      choice("Ethereum",()=>open("eth"));
      choice("BSC",()=>open("bsc"));
      choice("Cancel",()=>modal.close());
    };
    row.append(button);
  }
  if(entry?.mine && !entry.public && canDelete(entry,session.state)) {
    const b=document.createElement('button');b.className='remove';b.textContent='Delete';
    b.onclick=()=>write('delete',entry);
    row.append(b);
  }
  if(row.childElementCount)content.append(row);
  $('#feed').append(article);
}
let pendingScroll=false;
function showLatest() {
  const feed=$('#feed');
  pendingScroll=!feed.clientHeight;
  if(pendingScroll)return;
  feed.scrollTop=feed.scrollHeight;
  feed.classList.toggle('scrolled',feed.scrollTop>0);
}
let windowSize=100;
function renderFeed(preserve=false) {
  const feed=$('#feed'),previousHeight=feed.scrollHeight,previousTop=feed.scrollTop;
  const messages=globalChat.enabled?globalChat.messages:session?.messages??[];
  feed.replaceChildren();
  if (globalChat.enabled && !messages.length) {
    const empty=document.createElement('div');
    empty.className="room-empty";
    empty.innerHTML="<h3>Global chat</h3><p></p>";
    empty.querySelector("p").textContent=globalChat.ready?
      "One public conversation. Share a ticker or post a position from your desk.":"Connecting to public relays. You can read cached messages while offline.";
    feed.append(empty);
  } else if (__DESKTOP__ && !messages.length) {
    const empty=document.createElement('div');
    empty.className='room-empty';
    empty.innerHTML='<h3></h3><p></p><button type="button"></button>';
    empty.querySelector('h3').textContent=session?'Start a conversation':'Your trading room';
    empty.querySelector('p').textContent=session?
      'Join the public room or use the connection menu to share directly with peers.':
      'Read global chat or sign in to keep notes on this device.';
    const button=empty.querySelector('button');
    button.textContent='Join global chat';
    button.onclick=globalChat.settings;
    feed.append(empty);
  }
  if ((__DESKTOP__ || globalChat.enabled) && messages.length>windowSize) {
    const older=document.createElement('button');
    older.id='earlier';
    older.textContent='Load earlier messages';
    older.onclick=()=>{windowSize+=100;renderFeed(true);};
    feed.append(older);
  }
  if (!__DESKTOP__ && !globalChat.enabled) for (const example of examples) post(...example);
  (__DESKTOP__ || globalChat.enabled?messages.slice(-windowSize):messages).forEach(o=>post(o.address,o.text,tokens.findIndex(t=>new RegExp("\\$"+t.sym+"(?![A-Z0-9_])","i").test(o.text)),
    new Date(o.at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}),o));
  if (preserve) feed.scrollTop=previousTop+feed.scrollHeight-previousHeight;
  else showLatest();
}
const refreshLayout=installLayout(markets,()=>{if(pendingScroll)showLatest();});
function updatePage() {
  const page=location.hash==='#markets'?'markets':'chat';
  $('main').dataset.page=page;
  for(const link of document.querySelectorAll('nav a')) {
    if(link.hash==='#'+page)link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  refreshLayout();
  if(pendingScroll)showLatest();
}
window.addEventListener('hashchange',updatePage);
mobile.addEventListener('change',updatePage);
document.fonts.ready.then(showLatest);
$('#feed').addEventListener('scroll',event=>event.target.classList.toggle('scrolled',event.target.scrollTop>0));
refresh();updatePage();renderFeed();

let attempt=0,pendingPrivateKey;
function clearPrivateKey() {
  pendingPrivateKey=undefined;
  const field=$('#private-key');
  field.value='';
  field.required=true;
}
const updateHistoryFile=filePicker($('#history-file'),$('#history-choose'));
const updateRecoveryFile=filePicker($('#recovery-file'),$('#recovery-choose'));
const modal=createModal($('#modal'), {onClose(){
  attempt++;
  $('#signin').reset();
  clearPrivateKey();
  $('#history-form').reset();
  $('#history-form').onsubmit=null;
  updateHistoryFile();
  updateRecoveryFile();
  updateFile();
  updateMoveFile();
  $('#method').disabled=false;
  $('#submit-login').disabled=false;
  $('#signin').querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
}});
function show(title,description) {
  $('#title').textContent=title;
  $('#signin').hidden=true;
  $('#history-form').hidden=true;
  $('#choices').replaceChildren();
  const p=document.createElement('p');
  p.textContent=description;
  $('#info').replaceChildren(p);
  message($('#error'),'');
  modal.present();
}
function choice(label,action) {
  const button=document.createElement('button');
  if (!$('#choices').childElementCount)button.className='primary';
  button.textContent=label;
  button.onclick=action;
  $('#choices').append(button);
}
async function inspectPost(entry,text) {
  const active=session;
  const proof=document.createElement('div');
  proof.id='message-verification';
  proof.dataset.id=entry.id;
  proof.setAttribute('role','status');
  proof.textContent='Checking signature…';
  $('#info').append(proof);
  try {
    const event=entry.public?await verifyPublic({...entry.event,content:text}):await active.inspect({...entry,text});
    if (active!==session || !proof.isConnected || !modal.open) return;
    proof.dataset.state='verified';
    proof.textContent=entry.public?'Verified · Ed25519 + Schnorr':'Verified · Ed25519 · #'+event.seq;
    const values=document.createElement('dl');
    const fields=entry.public?[['Public note',event.id],['Signature',event.signature]]:
      [['Message ID',event.id],['Body SHA-256',event.value],['Signature',event.sig]];
    for (const [label,value] of fields) {
      const term=document.createElement('dt'),description=document.createElement('dd');
      term.textContent=label;
      description.textContent=value;
      values.append(term,description);
    }
    proof.append(values);
  } catch {
    proof.dataset.state='unverified';
    proof.textContent='Verification failed. Reopen the room to check local history.';
  }
}
function showAddress(address,mine,entry,text) {
  show(mine?'Your address':entry?.public?'Public author':__DESKTOP__ || entry?'Peer address':'Demo address',mine
    ?session.profile?'Local chat key. Keep an encrypted backup. Do not send funds to this address.':'Connected Solana wallet. Each chat action needs a message signature.'
    :entry?.public?'The signature identifies a chat key. Positions and trade details are self-reported.':
      __DESKTOP__ || entry?'The signature identifies the author’s key. Confirm who owns it with your peer.':'This sample author is part of the local preview.');
  const full=document.createElement('p');
  full.className='address';
  full.textContent=address;
  $('#info').prepend(full);
  if (entry) inspectPost(entry,text);
  choice('Copy',async e=>{
    const button=e.currentTarget;
    try { await navigator.clipboard.writeText(address);button.textContent='Copied'; }
    catch {full.ownerDocument.getSelection().selectAllChildren(full);message($('#error'),'Copy the selected address.');}
  });
  if (!mine) {
    if(entry?.public) choice('Mute',()=>globalChat.mute(address));
    return;
  }
  if(session.profile)choice('Back up',()=>{
    const link=document.createElement('a');
    link.href='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(session.profile));
    link.download='decapm-chat-'+address.slice(0,8)+'.json';
    document.body.append(link);
    link.click();
    link.remove();
    message($('#error'),'Encrypted key only. The file needs your passphrase and excludes chat history.');
  });
  choice('Sign out',()=>logout());
}
function logout(note='') {
  windowSize=100;
  globalChat.leave(true);
  const last=session;
  session=null;
  last?.close();
  peerUI.reset();
  $('#composer input').value='';
  modal.close();
  message($('#notice'),note);
  refresh();
  renderFeed();
}
let saved,providers=[],opening=false,repair=false;
function recoveryFields(visible) {
  for (const selector of ['#recovery-source','#recovery-field']) {
    const field=$(selector);
    field.hidden=!visible;
    const input=field.querySelector('input');
    input.disabled=!visible;
    if (!visible) input.value='';
  }
  updateRecoveryFile();
}
async function login() {
  if (session) return showAddress(session.address,true);
  if (!crypto.subtle) return show('Secure context needed','Open decapm on localhost or HTTPS to use a chat key.');
  if (opening) return;
  opening=true;
  try {saved=await savedProfile();}
  catch {return show('Storage unavailable','Allow local storage to open your chat profile.');}
  finally {opening=false;}
  if(modal.open)return;
  providers=wallets();
  show('Sign in','');
  const options=[['create','Create a chat key'],['import','Import a key backup'],['move','Move from another device']];
  if (native) options.splice(1,0,['private-key','Import a Solana private key']);
  if (saved) options.unshift(['unlock','Unlock '+short(saved.address)]);
  providers.forEach((w,i)=>options.push([String(i),'Connect '+w.name]));
  if (!providers.length && !__DESKTOP__)options.push(['missing','Connect Solana wallet']);
  methods.setOptions(options);
  $('#signin').hidden=false;
  $('#method').onchange();
}

$('#method').onchange=()=>{
  repair=false;
  clearPrivateKey();
  $('#title').textContent='Sign in';
  recoveryFields(false);
  $('#signin').querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
  const mode=$('#method').value;
  const moving=mode==='move';
  const importingPrivateKey=native && mode==='private-key';
  const newPassphrase=mode==='create' || importingPrivateKey;
  const local=importingPrivateKey || ['create','unlock','import','move'].includes(mode);
  const field=(selector,visible)=>{
    const el=$(selector);
    el.hidden=!visible;
    el.querySelector('input').disabled=!visible;
  };
  field('#password-field',local);
  field('#confirm-field',newPassphrase);
  field('#file-field',mode==='import');
  field('#private-key-options',importingPrivateKey);
  field('#move-source',moving);
  field('#transfer-field',moving);
  $('#password-field').firstChild.textContent=moving?'Original chat key passphrase':'Passphrase';
  for (const input of $('#signin').querySelectorAll('input')) input.value='';
  updateMoveFile();
  updateFile();
  $('#password').autocomplete=newPassphrase?'new-password':'current-password';
  $('#submit-login').hidden=mode==='missing';
  $('#submit-login').textContent=({create:'Create chat key',unlock:'Unlock',import:'Import key','private-key':'Import private key',move:'Review transfer'})[mode]||'Connect and sign';
  $('#info p').textContent=({
    create:'Create a local chat key with at least 12 characters. Save your encrypted key and passphrase separately. There is no password recovery.',
    unlock:'Enter the passphrase for your local chat key.',
    import:'Use an encrypted decapm chat key file. This restores your address only. Never enter a wallet seed phrase.',
    'private-key':'Paste a 64-byte Solana keypair in Base58 or JSON format. Choose a passphrase to encrypt it on this device.',
    move:'Choose the .abmove file from your old device. Both passphrases stay on this device. Review the address before importing.',
    missing:'No compatible Solana wallet detected. Open this page on localhost or HTTPS in a wallet-enabled browser, or create a local chat key.'
  })[mode]||'Sign a one-time chat login message with your Solana wallet. No transfer or network fee.';
  message($('#error'),'');
};
function replaceKey() {
  return confirmAction('Replace your chat key?', 'This replaces '+short(saved.address)+' on this device. You’ll need its encrypted backup and passphrase to use it again.', 'Replace key',modal.panel.ownerDocument);
}
function confirmTransfer({address,createdAt,authors,messages}) {
  const replace=saved && saved.address!==address;
  const date=new Date(createdAt).toISOString().slice(0,16).replace('T',' ')+' UTC';
  const details=messages+(messages===1?' message':' messages')+' · '+authors+(authors===1?' author':' authors');
  return confirmAction('Import this chat?',[
    'Check this address against your old device.',address,'',details,'Exported '+date,'',
    replace?'This replaces the saved key for '+short(saved.address)+'. Back it up first to keep access.':
      'After import, send messages only from this device to avoid conflicting histories.'
  ].join('\n'),replace?'Replace key':'Import chat',modal.panel.ownerDocument);
}
$('#signin').onsubmit=async e=>{
  e.preventDefault();
  if ($('#submit-login').disabled || $('#submit-login').hidden || !validate(e.target,$('#error'))) return;
  const id=++attempt;
  const mode=$('#method').value;
  const password=$('#password').value;
  const valid=()=>id===attempt && modal.open;
  message($('#error'),'');
  $('#submit-login').disabled=true;
  $('#method').disabled=true;
  let stage='login';
  let recovery;
  try {
    let imported,transfer;
    if (mode==='create') {
      if(password!==$('#confirm').value)return message($('#error'),'Passphrases do not match.');
      if(saved && !(await replaceKey()))return;
    } else if(mode==='import') {
      const file=$('#key-file').files[0];
      if(!file || file.size>4096)return message($('#error'),'Choose an encrypted decapm key file.');
      imported=JSON.parse(await file.text());
      if(saved && saved.address!==imported.address && !(await replaceKey()))return;
    } else if(mode==='private-key') {
      if (!native) return;
      if (password!==$('#confirm').value) return message($('#error'),'Passphrases do not match.');
      const field=$('#private-key');
      if (field.value) {
        const preparation=importPrivateKey(field.value,password);
        clearPrivateKey();
        const profile=await preparation;
        if (!valid()) return;
        pendingPrivateKey=profile;
        field.required=false;
      }
      imported=pendingPrivateKey;
      if (!imported) return message($('#error'),'Enter a Solana private key.');
      if (saved && saved.address!==imported.address && !(await replaceKey())) {
        clearPrivateKey();
        return;
      }
    } else if(mode==='move') {
      const file=$('#move-file').files[0];
      if (!file || file.size>maxBackup) return message($('#error'),'Choose a transfer file up to 32 MiB.');
      transfer={file,password:$('#transfer-password').value};
    }
    if (!valid()) return;
    if (!$('#recovery-source').hidden) {
      const file=$('#recovery-file').files[0];
      if (!file || file.size>maxBackup) return message($('#error'),'Choose a history file up to 32 MiB.');
      recovery={file,password:$('#recovery-password').value};
    }
    const method=mode==='private-key'?'import':mode;
    const active=await signIn({method,password,saved,imported,wallet:providers[Number(mode)],repair,recovery,transfer},{
      valid,confirmTransfer,checking:()=>{stage='history';},onLogout:logout,onConnection:peerUI.render,
      onReceived:()=>{
        if (session!==active || globalChat.enabled) return;
        const proof=$('#message-verification');
        if (proof && !session.messages.some(m=>m.id===proof.dataset.id)) modal.close();
        renderFeed();
      }
    });
    if (!valid()) {active.close();return;}
    session=active;
    modal.close();
    refresh();
    renderFeed();
    message($('#notice'),mode==='move'?'Chat imported. Send only from this device to avoid conflicting histories.':
      repair || recovery?'History verified and restored on this device.':
      mode==='create' || mode==='private-key'?'Open your address to back up your chat key.':'');
  } catch (error) {
    if (valid() && mode==='move') {
      $('#password').value=$('#transfer-password').value='';
      if (error.name==='AbortError' && error.message==='Transfer cancelled') {
        modal.close();
        return message($('#notice'),'Transfer cancelled. No changes saved.');
      }
      return message($('#error'),error.name==='QuotaExceededError'?'Storage is full. Free space and try again. No changes saved.':
        'Cannot verify transfer. Check the file, both passphrases and the latest history. No changes saved.');
    }
    if (valid() && error instanceof RecoveryAvailable) {
      repair=error.token;
      $('#title').textContent='Recover chat';
      $('#info p').textContent=error.count>1?error.count+' histories need repair. They will be restored together.':
        error.count?'The original will be saved separately on this device.':'The peer list can be rebuilt from verified records.';
      $('#submit-login').textContent='Restore verified copy';
      return message($('#error'),'Cannot verify local history. The recovery copy matches the saved checkpoint.');
    }
    if (valid() && !recovery && error instanceof BackupRequired) {
      repair=false;
      recoveryFields(true);
      $('#title').textContent='Recover from backup';
      $('#info p').textContent='Choose the latest encrypted history for this address. Damaged records will be kept separately.';
      $('#submit-login').textContent='Verify and restore';
      return message($('#error'),'Cannot verify local history. A matching .abchat file is required.');
    }
    if (valid() && stage==='history' && (recovery || repair)) {
      if (error.name==='QuotaExceededError') return message($('#error'),'Storage is full. Free space and try again. Original files are unchanged.');
      if (recovery) return message($('#error'),'Cannot verify this backup. Check the passphrase, address and latest history. No records were replaced.');
    }
    if (valid() && mode==='private-key' && stage==='login') clearPrivateKey();
    if(valid())message($('#error'),error instanceof Conflict?'Local data changed. Reopen sign-in and try again.':stage==='history'?'Cannot verify local history. No changes saved.':
      mode==='private-key'?'Check the Solana keypair and passphrase.':
      mode==='import'||mode==='unlock'?'Check the key file and passphrase.':
      mode==='create'?'Could not create a key. Use a browser with Ed25519 support.':'Wallet signature was cancelled, expired or invalid.');
  } finally {
    if (id===attempt) {
      $('#submit-login').disabled=false;
      $('#method').disabled=false;
      if(modal.panel.ownerDocument.activeElement===modal.panel)$('#submit-login').focus({preventScroll:true});
    }
  }
};
async function write(kind,data) {
  if (!session) {await login();return false;}
  if (writing) return false;
  const active=session;
  writing=true;
  const publishing=globalChat.enabled;
  refresh();
  message($('#notice'),'');
  try {
    if(publishing) {
      if(kind!=="message" && kind!=="post") return false;
      await globalChat.send(active,data);
    } else await active.append(kind,data);
    if(active!==session || publishing!==globalChat.enabled)return false;
    renderFeed();
    return true;
  } catch (error) {
    if (active===session && publishing===globalChat.enabled)message($('#notice'),publishing?
      (error.message==="offline"?"Waiting for a public relay. Your draft is here.":
        error.message==="unconfirmed"?"No relay confirmed this post. Send again to retry the same post.":
        error.message==="expired"?"Check global chat first. Edit the draft to sign a new post.":"Public post not signed. Check the message or sign in again."):
      error instanceof Conflict?'Change not saved. Sign in again to refresh this tab.':'Change not saved. Check your signature or sign in again.');
    return false;
  } finally {writing=false;refresh();}
}
const draftLimit='No room to insert. Shorten the message first.';
$('#composer input').addEventListener('input',()=>{
  if ($('#notice').textContent===draftLimit) message($('#notice'),'');
});
function insertIntoDraft(value) {
  const input=$('#composer input');
  let {selectionStart:start,selectionEnd:end}=input;
  if (value.startsWith('$')) {
    if (input.value[start-1]==='$') start--;
    if (/[\p{L}\p{N}_]$/u.test(input.value.slice(0,start))) value=' '+value;
    if (/^[\p{L}\p{N}_$]/u.test(input.value.slice(end))) value+=' ';
  }
  input.focus({preventScroll:true});
  const notice=$('#notice');
  if (input.value.length-(end-start)+value.length>input.maxLength) {
    message(notice,draftLimit);
    return;
  }
  input.setRangeText(value,start,end,'end');
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
for(const emoji of ['😀','😂','😎','😮','😍','😅','😢','😭','😈','❤️']) {
  const item=document.createElement('button');
  item.type='button';
  item.textContent=item.value=emoji;
  $('#emoji-panel').append(item);
}
for(const token of tokens) {
  const item=document.createElement('button');
  item.type='button';
  item.value='$'+token.sym;
  item.innerHTML=tickerImage(token.sym);
  const name=document.createElement('small');
  name.textContent=token.name;
  item.append(item.value,name);
  $('#ticker-panel').append(item);
}
for(const id of ["BTC","ETH","SOL","FNG"]) {
  const c=lookup("series:"+id);
  const b=document.createElement("button");
  b.type="button";b.value=tagFor(c);
  b.innerHTML=badge(c);
  b.append(b.value);
  $('#ticker-panel').append(b);
}
installPosition({insertIntoDraft,show,choice,close:()=>modal.close()});
document.addEventListener("afterbell:insert",e=>{
  if(typeof e.detail==="string" && e.detail.length<68) insertIntoDraft(e.detail);
});
createActionPicker($('#insert-emoji'),insertIntoDraft);
const browseTicker=document.createElement("button");
browseTicker.type="button";
browseTicker.id="browse-tickers";
browseTicker.value="browse";
browseTicker.innerHTML=icon("search")+"Search";
$('#ticker-panel').append(browseTicker);
createActionPicker($('#insert-ticker'),value=>{
  if(value!=="browse") return insertIntoDraft(value);
  document.dispatchEvent(new CustomEvent("afterbell:browse-tickers"));
});

$('#composer').onsubmit=async e=>{
  e.preventDefault();
  const field=$('#composer input'),text=field.value.trim();
  if (!text){field.focus();return;}
  if (!__DESKTOP__ && !globalChat.enabled && !demo.canSend()) return;
  if (await write(__DESKTOP__?'message':'post',text) && field.value.trim()===text)field.value='';
};
$('#login').onclick=login;
$('#history').onclick=historyOptions;
if (__DESKTOP__) $('#archive').onclick=historyOptions;

function historyOptions() {
  if (!session) return login();
  const n=session.messages.length;
  show('Chat backup',n+' verified '+(n===1?'message':'messages')+' on this device. '+(session.profile?
    'To include your encrypted chat key, choose Export history → Move to a new device.':
    'To restore on another device, sign in with the same wallet first. The file contains no wallet keys.'));
  choice('Export history',()=>historyForm(false));
  choice('Restore history',()=>historyForm(true));
}
function historyForm(restore) {
  const active=session,id=++attempt;
  const form=$('#history-form'),password=$('#history-password'),repeat=$('#history-repeat');
  const submit=$('#history-submit'),feedback=$('#error');
  const format=$('#history-format');
  show(restore?'Restore history':'Export history','');
  form.hidden=false;
  form.reset();
  form.querySelectorAll('[aria-invalid]').forEach(e=>e.removeAttribute('aria-invalid'));
  updateHistoryFile();
  $('#history-source').hidden=!restore;
  repeat.parentElement.hidden=repeat.disabled=restore;
  submit.disabled=false;
  $('#history-format-field').hidden=restore || !active.profile;
  format.disabled=false;
  formats.setValue('history');
  format.onchange=()=>{
    const move=format.value==='move';
    $('#info p').textContent=restore?
      'Select a backup for this address. Verified messages are merged without replacing newer records. Restoring disconnects your peer and locks the room.':
      move?'Save your encrypted chat key and messages together. Use a new passphrase of at least 12 characters. Keep your original key passphrase too. Stop posting here after export.':
      'Includes your signed history and received peer messages. Choose at least 12 characters. Save the passphrase separately. The file contains no key.';
    password.parentElement.firstChild.textContent=move?'Transfer passphrase':'Backup passphrase';
    password.value=repeat.value='';
    submit.textContent=restore?'Restore and lock':move?'Save transfer file':'Save encrypted file';
    message(feedback,'');
  };
  format.onchange();
  const valid=()=>active===session && id===attempt && modal.open;
  form.onsubmit=async event=>{
    event.preventDefault();
    if (!valid() || submit.disabled || writing) return;
    const file=$('#history-file').files[0];
    if (restore && (!file || file.size>maxBackup)) return message(feedback,'Choose a history file up to 32 MiB.');
    if (!validate(form,feedback)) return;
    if (!restore && password.value!==repeat.value) return message(feedback,'Passphrases do not match.');
    message(feedback,'');
    const move=format.value==='move',label=submit.textContent;
    submit.disabled=format.disabled=true;
    submit.textContent=restore?'Verifying…':'Encrypting…';
    try {
      if (restore) {
        const changed=await active.restoreHistory(file,password.value,valid);
        if (!changed && valid()) message(feedback,'These records are already on this device.');
      } else {
        const data=await (move?active.exportTransfer(password.value):active.exportHistory(password.value));
        if (!valid()) return;
        const link=document.createElement('a');
        const date=new Date().toISOString().slice(0,10);
        link.download=move?'decapm-transfer-'+date+'.abmove':'decapm-history-'+active.address.slice(0,8)+'-'+date+'.abchat';
        link.href=URL.createObjectURL(data);
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);
        modal.close();
        message($('#notice'),move?'On your new device, choose Sign in → Move from another device.':'Check your downloads for the encrypted history file.');
      }
    } catch(error) {
      if (valid()) message(feedback,error instanceof Conflict?'History is older or conflicts with this device. No records were replaced.':
        restore?'Cannot verify this backup. Check the file, address and passphrase.':
        'Export failed. Reopen the latest history and check that it fits in 32 MiB.');
    } finally {
      if (valid()) {submit.disabled=format.disabled=false;submit.textContent=label;}
    }
  };
}
