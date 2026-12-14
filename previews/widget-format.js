// A manifest is data only. Its fields never name code, DOM nodes, URLs or storage keys.
export const format="afterbell.widget/v1";
export const maxBytes=16*1024;
export const maxBlocks=6;
export const symbols=["active","JUP","BONK","PYTH"];
const plain=(s,n)=>typeof s==="string" && s.length<=n && s.trim() && !/[\ud800-\udfff]/u.test(s) &&
  !/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s);
const single=(s,n)=>plain(s,n) && !s.includes("\n");
const object=(o,keys)=>o && typeof o==="object" && !Array.isArray(o) &&
  Object.keys(o).every(key=>keys.includes(key));
function requireValue(valid,error) {
  if (!valid) throw new Error(error);
}
export function validateWidget(data) {
  requireValue(object(data,["format","id","name","version","description","blocks"]) && data.format===format,
    "Expected a decapm v1 widget.json with supported fields only.");
  requireValue(single(data.id,64) && /^[a-z0-9][a-z0-9._-]*$/.test(data.id),"Check the widget ID.");
  requireValue(single(data.version,20) && /^(0|[1-9]\d{0,5})(\.(0|[1-9]\d{0,5})){2}$/.test(data.version),
    "Use a version like 1.0.0.");
  requireValue(single(data.name,48),"Enter a name of up to 48 characters.");
  if (data.description!==undefined) requireValue(plain(data.description,180),"Check the widget description.");
  requireValue(Array.isArray(data.blocks) && data.blocks.length>=1 && data.blocks.length<=maxBlocks,"Include 1 to "+maxBlocks+" blocks.");
  for (const b of data.blocks) {
    switch (b?.type) {
      case "quote":
        requireValue(object(b,["type","symbol","trend"]) && symbols.includes(b.symbol) &&
          (b.trend===undefined || typeof b.trend==="boolean"),"Check the quote symbol and trend.");
        break;
      case "stats":
        requireValue(object(b,["type","symbol","fields"]) && symbols.includes(b.symbol) &&
          Array.isArray(b.fields) && b.fields.length>=1 && b.fields.length<=3 &&
          b.fields.every(key=>["open","high","low","volume"].includes(key)) &&
          new Set(b.fields).size===b.fields.length,"Choose up to three distinct market stats.");
        break;
      case "clock":
        requireValue(object(b,["type","zone","label"]) && single(b.zone,64) && single(b.label,32),
          "Check the clock label and time zone.");
        try { new Intl.DateTimeFormat("en",{timeZone:b.zone}); }
        catch { throw new Error("Use a time zone like Asia/Seoul or UTC."); }
        break;
      case "text":
        requireValue(object(b,["type","text"]) && plain(b.text,400),"Enter 1 to 400 characters of plain text.");
        break;
      default: throw new Error("Unsupported block. Use quote, stats, clock or text.");
    }
  }
  requireValue(new TextEncoder().encode(JSON.stringify(data,null,2)).length<=maxBytes,"Widget exceeds 16 KB.");
  return data;
}

export function newer(version,installed) {
  const parts=installed.split(".").map(Number);
  for (const [index,current] of version.split(".").map(Number).entries()) {
    if (current!==parts[index]) return current>parts[index];
  }
  return false;
}

const badURL="Enter owner/repo or a public GitHub link to a JSON file.";
export function githubURL(input) {
  requireValue(typeof input==="string" && input.length<=512,badURL);
  let value=input.trim();
  if (/^[\w.-]+\/[\w.-]+\/?$/.test(value)) value="https://github.com/"+value;
  else if (/^(?:www\.)?github\.com\//i.test(value)) value="https://"+value;
  requireValue(/^https:\/\//i.test(value) && !/[%\\\s]/.test(value) && !/(^|\/)\.{1,2}(\/|$)/.test(value),badURL);
  let url;
  try {url=new URL(value);} catch {throw new Error(badURL);}
  const raw=url.hostname==="raw.githubusercontent.com";
  requireValue((raw || ["github.com","www.github.com"].includes(url.hostname)) &&
    !url.username && !url.password && !url.port && (!url.search || ["?raw=true","?raw=1","?plain=1"].includes(url.search)) &&
    (!url.hash || /^#L\d+(-L\d+)?$/.test(url.hash)),badURL);
  const [owner,project,...path]=url.pathname.slice(1).replace(/\/$/,"").split("/");
  const repo=project?.replace(/\.git$/i,"");
  requireValue(owner && repo && [owner,repo,...path].every(p=>/^[\w.-]+$/.test(p) && !/^\.+$/.test(p)),badURL);
  if (!raw) {
    if (!path.length) path.push("HEAD","widget.json");
    else {
      const type=path.shift();
      requireValue(["blob","tree","raw"].includes(type),badURL);
      if (type==="tree") path.push("widget.json");
    }
  }
  requireValue(path.length>=2 && /\.json$/i.test(path.at(-1)),badURL);
  const resolved="https://raw.githubusercontent.com/"+[owner,repo,...path].join("/");
  requireValue(resolved.length<=512,badURL);
  return resolved;
}

export function parseWidget(text) {
  requireValue(typeof text==="string" && new TextEncoder().encode(text).length<=maxBytes,"Widget exceeds 16 KB.");
  let data;
  try {data=JSON.parse(text);} catch {throw new Error("Choose a valid widget.json file.");}
  return validateWidget(data);
}

export function decodeWidget(bytes) {
  requireValue(bytes.byteLength<=maxBytes,"Widget exceeds 16 KB.");
  let text;
  try {text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}
  catch {throw new Error("Choose a UTF-8 widget.json file.");}
  return parseWidget(text);
}

export async function fetchWidget(source,signal) {
  const url=githubURL(source);
  let response;
  try {
    response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",
      cache:"no-store",signal});
  } catch {throw new Error("Could not reach GitHub. Check the link or open a JSON file.");}
  requireValue(response.ok && response.body,"Widget unavailable. Check the public repository, branch and file path.");
  // Raw GitHub serves JSON as text/plain. Bound the decoded bytes even without Content-Length.
  const reader=response.body.getReader();
  const buffer=new Uint8Array(maxBytes);
  let size=0;
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>maxBytes) {
        await reader.cancel();
        throw new Error("Widget exceeds 16 KB.");
      }
      buffer.set(value,size-value.length);
    }
  } finally {reader.releaseLock();}
  return decodeWidget(buffer.subarray(0,size));
}
