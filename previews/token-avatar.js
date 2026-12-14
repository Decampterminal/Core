// Token data is untrusted. Only allow provider thumbnails and immutable IPFS
// identifiers. No link supplied by a token is ever fetched as-is.
const dexCDN="https://cdn.dexscreener.com/cms/images/";
export function dexLogo(value) {
  if(typeof value!=="string" || value.length>512) return;
  const id=value.startsWith(dexCDN)?value.slice(dexCDN.length).split("?")[0]:value;
  if(/^[\w-]{8,96}$/.test(id)) return dexCDN+id+"?width=64&height=64&quality=85&format=auto";
}
export function geckoLogo(value) {
  if(typeof value!=="string" || value.length>512) return;
  if(/^https:\/\/assets\.geckoterminal\.com\/[\w-]+(?:\.\w+)?$/.test(value) ||
     /^https:\/\/coin-images\.coingecko\.com\/coins\/images\/\d+\/[\w-]+\/[\w.%()+-]+(?:\?\d+)?$/.test(value))
    return value;
}

export function ipfsId(value) {
  if(typeof value!=="string" || value.length>256) return;
  return /^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/(?:ipfs\.io|gateway\.pinata\.cloud|ipfs\.filebase\.io)\/ipfs\/)(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58})$/.exec(value)?.[1];
}

const gateways=["https://ipfs.filebase.io/ipfs/","https://gateway.pinata.cloud/ipfs/"];
async function ipfsFile(cid,limit) {
  for(const gateway of gateways) {
    try {
      const response=await fetch(gateway+cid,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
        signal:AbortSignal.timeout(6500)});
      if(!response.ok || Number(response.headers.get("Content-Length"))>limit) {
        await response.body?.cancel();
        if(response.ok) return;
        continue;
      }
      const parts=[];
      let length=0;
      const reader=response.body.getReader();
      for(;;) {
        const {value,done}=await reader.read();
        if(done) return new Blob(parts,{type:response.headers.get("Content-Type")||""});
        length+=value.length;
        if(length>limit) {await reader.cancel();return;}
        parts.push(value);
      }
    } catch { /* Try the other gateway if this one is unavailable. */ }
  }
}

async function pumpLogo(cid) {
  const meta=await ipfsFile(cid,32768);
  if(!meta) return;
  const image=ipfsId(JSON.parse(await meta.text())?.image);
  if(!image) return;
  const file=await ipfsFile(image,4*1024*1024);
  if(!file || !/^image\/(png|jpeg|webp|gif|avif)(;|$)/i.test(file.type)) return;
  // Freeze animation, discard metadata, and retain a small thumbnail only.
  const bitmap=await createImageBitmap(file,{resizeWidth:64,resizeHeight:64,resizeQuality:"high"});
  try {
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=64;
    canvas.getContext("2d").drawImage(bitmap,0,0);
    return canvas.toDataURL("image/webp",.9);
  } finally {bitmap.close();}
}

// Duplicate panes and the chart share in-flight requests and recent thumbnails.
const recent=new Map(),queue=[];
let active=0;
function drain() {
  while(active<4 && queue.length) {
    const cid=queue.shift();
    const entry=recent.get(cid);
    if(!entry || !entry.targets.some(el=>el.isConnected)) {recent.delete(cid);continue;}
    active++;
    pumpLogo(cid).catch(()=>undefined).then(src=>{
      entry.src=src;
      entry.expires=Date.now()+(src?3600000:30000);
      if(src) for(const el of entry.targets) if(el.isConnected) show(el,src);
      entry.targets=null;
      active--;
      drain();
    });
  }
}
function onVisible(entries,observer) {
  for(const {isIntersecting,target} of entries) {
    if(!isIntersecting) continue;
    observer.unobserve(target);
    const cid=target.dataset.cid;
    const old=recent.get(cid);
    if(old?.targets) old.targets.push(target);
    else if(old?.expires>Date.now()) {
      if(old.src) show(target,old.src);
    } else {
      if(recent.size>=96) {
        for(const [key,item] of recent) if(!item.targets) {recent.delete(key);break;}
        if(recent.size>=96) continue;
      }
      recent.set(cid,{targets:[target]});
      queue.push(cid);
    }
  }
  drain();
}

function show(target,url) {
  const img=new Image(64,64);
  img.alt="";
  img.referrerPolicy="no-referrer";
  img.decoding="async";
  img.loading="lazy";
  img.onload=()=>target.classList.add("loaded");
  img.onerror=()=>img.remove();
  target.replaceChildren(img);
  img.src=url;
}

export function tokenAvatar(host,{symbol,logo,uri,emoji}) {
  const old=host.querySelector(".token-avatar");
  const initial=emoji||Array.from(symbol||"")[0]?.toUpperCase()||"";
  if(!initial) {
    host.classList.remove("with-avatar");
    old?.remove();
    return;
  }
  const cid=ipfsId(uri);
  const key=logo||cid||"";
  if(old?.dataset.key===key) {old.dataset.initial=initial;return;}
  old?.remove();
  const el=document.createElement("span");
  el.className="token-avatar";
  el.setAttribute("aria-hidden","true");
  el.dataset.initial=initial;
  el.dataset.key=key;
  host.classList.add("with-avatar");
  host.append(el);
  if(logo) show(el,logo);
  else if(cid) {
    el.dataset.cid=cid;
    // Keep the observer scoped to the element so removing a pane also frees
    // waiting off-screen rows, even if they never intersected.
    new IntersectionObserver(onVisible,{rootMargin:"72px"}).observe(el);
  }
}
