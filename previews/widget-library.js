import {githubURL,newer,validateWidget} from "./widget-format.js";

const key="afterbell-widgets-v1";
const limit=12;

export function openLibrary() {
  const items=[];
  let stored,data,temporary=false;
  try {stored=localStorage.getItem(key);} catch {temporary=true;}
  try {data=JSON.parse(stored);} catch { /* A broken list must not break the room. */ }
  if (Array.isArray(data?.items)) {
    for (const row of data.items.slice(0,limit)) {
      try {
        const manifest=validateWidget(row.manifest);
        const source=row.source===null?null:githubURL(row.source);
        if (items.some(item=>item.manifest.id===manifest.id || (source && source===item.source))) continue;
        const item={manifest,source,wide:row.wide===true};
        items.push(item);
        // A corrupt undo copy must not hide the installed widget.
        if (row.previous && row.previous.id===manifest.id) {
          const previous=validateWidget(row.previous);
          if (newer(manifest.version,previous.version)) item.previous=previous;
        }
      } catch { /* Skip invalid data from a previous session. */ }
    }
  }
  const state={items,visible:items.length>0 && data?.visible===true};
  return {
    state,
    get temporary(){return temporary;},
    save(next,visible) {
      const value=JSON.stringify({items:next,visible});
      if (!temporary) {
        let current;
        try {current=localStorage.getItem(key);}
        catch {throw Error("Storage is unavailable. Reopen the room before saving.");}
        if (current!==stored) throw Error("Widgets changed in another window. Reopen the room before saving.");
        try {localStorage.setItem(key,value);stored=value;}
        catch {
          if (stored!==null) throw Error("Could not save. Free some space and try again. Your widgets are unchanged.");
          temporary=true;
        }
      }
      state.items=next;
      state.visible=visible;
    }
  };
}

// An explicit upload may upgrade a local file. A freshly edited copy may
// never take the ID of another card, even if its version is higher.
export function checkInstall(items,manifest,source,selected,{creating=false}={}) {
  const old=items.find(row=>row.manifest.id===manifest.id);
  if ((selected && selected!==old) || (source && items.some(row=>row.source===source && row!==old))) {
    throw new Error("The widget ID has changed. The original is still installed.");
  }
  if (old) {
    if (creating) throw new Error("This ID is installed. Choose a unique ID in Details.");
    if (source!==old.source) throw new Error("This ID belongs to another source. Remove that widget first.");
    if (!newer(manifest.version,old.manifest.version)) throw new Error("Already installed. No newer version found.");
  } else if (items.length>=limit) throw new Error("You can keep up to 12 widgets. Remove one first.");
  return old;
}

function describe(block) {
  const symbol=block.symbol==="active"?"chart":block.symbol;
  switch(block.type) {
    case "quote": return "Ticker · "+symbol+(block.trend?" with trend":"");
    case "stats": return "Stats · "+symbol+" · "+block.fields.join(", ");
    case "clock": return "Clock · "+block.label+" · "+block.zone;
    case "text": return "Note";
  }
}

export function changes(old,next) {
  const lines=[];
  if (old.name!==next.name) lines.push("Name changed from “"+old.name+"”");
  if (old.description!==next.description) lines.push(next.description?"Description changed":"Description removed");
  for (let i=0;i<Math.max(old.blocks.length,next.blocks.length);i++) {
    const a=old.blocks[i],b=next.blocks[i];
    const prefix=`Block ${i+1} · `;
    if (!a) lines.push(prefix+"Added "+describe(b));
    else if (!b) lines.push(prefix+"Removed "+describe(a));
    else if (a.type==="text" && b.type==="text") {
      if (a.text!==b.text) lines.push(prefix+"Note changed");
    } else if (describe(a)!==describe(b)) lines.push(prefix+describe(a)+" → "+describe(b));
  }
  return lines.length?lines:["Version change only"];
}
