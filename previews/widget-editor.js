import {createSelect} from "../frontend/ui.js";
import {format,maxBlocks,symbols,validateWidget} from "./widget-format.js";

const $=id=>document.getElementById("widget-"+id);
const types={quote:"Ticker",stats:"Stats",clock:"Clock",text:"Note"};
const names={quote:"Price tracker",stats:"Market stats",clock:"World clock",text:"Trading note"};
const newID=()=>"custom-"+Array.from(crypto.getRandomValues(new Uint8Array(10)),
  byte=>byte.toString(16).padStart(2,"0")).join("");
const city=zone=>zone.split("/").at(-1).replaceAll("_"," ");
function block(type) {
  if (type==="text") return {type,text:""};
  if (type==="clock") {
    const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
    return {type,zone,label:city(zone)};
  }
  if (type==="stats") return {type,symbol:"active",fields:["high","low","volume"]};
  return {type,symbol:"active",trend:true};
}

export function nextVersion(version) {
  const parts=version.split(".").map(Number);
  for (let i=2;i>=0;i--) {
    if (parts[i]<999999) {parts[i]++;return parts.join(".");}
    parts[i]=0;
  }
  return version;
}

export function pickClock(blocks,add) {
  const input=$("city"),list=$("zones");
  const used=new Set(blocks.map(b=>new Intl.DateTimeFormat("en",{timeZone:b.zone}).resolvedOptions().timeZone));
  const zones=["UTC",...Intl.supportedValuesOf("timeZone")].sort((a,b)=>city(a).localeCompare(city(b),"en"));
  $("clock-count").textContent=blocks.length+" of "+maxBlocks+" clocks · Applies to all copies";
  function draw() {
    const search=input.value.trim().toLowerCase().replaceAll(" ","_");
    const results=document.createDocumentFragment();
    for(const zone of zones) {
      if(!zone.toLowerCase().includes(search)) continue;
      const button=document.createElement("button"),name=document.createElement("span");
      const location=document.createElement("small"),action=document.createElement("span");
      const label=city(zone);
      button.type="button";
      button.disabled=used.has(zone);
      name.textContent=label;
      location.textContent=zone;
      name.append(location);
      action.textContent=button.disabled?"Added":"Add";
      button.append(name,action);
      button.onclick=()=>add({type:"clock",zone,label});
      results.append(button);
    }
    if(!results.childElementCount) {
      const empty=document.createElement("p");
      empty.textContent="No matching time zones";
      results.append(empty);
    }
    list.replaceChildren(results);
    list.scrollTop=0;
  }
  input.value="";
  input.oninput=draw;
  input.onkeydown=e=>{
    if(e.isComposing || !input.value.trim()) return;
    if(e.key==="Enter") list.querySelector("button:enabled")?.click();
  };
  draw();
  input.focus();
}

// Keep the mutable draft separate from installed versions, including nested
// stats arrays. The board changes only when the user explicitly saves.
export function createWidgetEditor(changed) {
  const token=createSelect($("token"),symbols.map(sym=>[sym,sym==="active"?"Follow chart":sym]));
  const picker=createSelect($("block"));
  const stats=[...$("fields").querySelectorAll("[data-stat]")];
  const insert=[...$("block-add").querySelectorAll("[data-insert]")];
  let blocks=[],index=0;

  function update() {
    const description=$("about").value.trim();
    const manifest={format,id:$("id").value.trim(),name:$("name").value.trim(),version:$("version").value.trim(),
      ...(description?{description}:{}),blocks};
    try {validateWidget(manifest);}
    catch(error) {
      const blank=blocks[index].type==="text" && !blocks[index].text;
      changed(null,blank && error.message.startsWith("Enter 1 to 400")?"":error.message);
      return;
    }
    changed(manifest);
  }
  function markStats() {
    const {fields}=blocks[index];
    for (const button of stats) {
      const selected=fields.includes(button.dataset.stat);
      button.setAttribute("aria-pressed",String(selected));
      button.disabled=selected?fields.length===1:fields.length===3;
    }
  }
  function showBlock(position) {
    index=position;
    const current=blocks[index],type=current.type;
    picker.setOptions(blocks.map((b,i)=>[String(i),`${i+1} · ${types[b.type]}`]),String(index));
    $("up").disabled=!index;
    $("down").disabled=index===blocks.length-1;
    $("drop").disabled=blocks.length===1;
    $("count").textContent=`Add block · ${blocks.length} of ${maxBlocks}`;
    for (const button of insert) button.disabled=blocks.length===maxBlocks;
    $("zone-field").hidden=type!=="clock";
    $("text-field").hidden=type!=="text";
    $("token-field").hidden=type!=="quote" && type!=="stats";
    $("trend").hidden=type!=="quote";
    $("fields").hidden=type!=="stats";
    if (type==="clock") {
      $("zone").value=current.zone;
      $("label").value=current.label;
    } else if (type==="text") $("text").value=current.text;
    else {
      token.setValue(current.symbol);
      if (type==="quote") $("trend").setAttribute("aria-pressed",String(!!current.trend));
      else markStats();
    }
    update();
  }
  function move(delta) {
    const target=index+delta;
    if (target<0 || target>=blocks.length) return;
    [blocks[target],blocks[index]]=[blocks[index],blocks[target]];
    showBlock(target);
    $("block").focus();
  }
  $("block").onchange=()=>showBlock(Number($("block").value));
  $("up").onclick=()=>move(-1);
  $("down").onclick=()=>move(1);
  $("drop").onclick=()=>{
    if (blocks.length===1) return;
    blocks.splice(index,1);
    showBlock(Math.min(index,blocks.length-1));
    $("block").focus();
  };
  for (const button of insert) button.onclick=()=>{
    if (blocks.length>=maxBlocks) return;
    blocks.push(block(button.dataset.insert));
    showBlock(blocks.length-1);
    (button.dataset.insert==="text"?$("text"):$("block")).focus();
  };
  $("token").onchange=()=>{
    blocks[index].symbol=$("token").value;
    update();
  };
  $("trend").onclick=()=>{
    const current=blocks[index];
    current.trend=!current.trend;
    $("trend").setAttribute("aria-pressed",String(current.trend));
    update();
  };
  for (const button of stats) button.onclick=()=>{
    const fields=blocks[index].fields;
    const i=fields.indexOf(button.dataset.stat);
    if (i<0) fields.push(button.dataset.stat);
    else fields.splice(i,1);
    markStats();
    update();
  };
  $("zone").oninput=()=>{
    const b=blocks[index],zone=$("zone").value.trim();
    if (!b.label || b.label===city(b.zone)) $("label").value=b.label=city(zone);
    b.zone=zone;
    update();
  };
  $("label").oninput=()=>{blocks[index].label=$("label").value.trim();update();};
  $("text").oninput=()=>{blocks[index].text=$("text").value;update();};
  for (const field of ["name","id","version","about"]) $(field).oninput=update;
  function details(open) {
    $("metadata").hidden=!open;
    $("details").setAttribute("aria-expanded",String(open));
  }
  $("details").onclick=()=>details($("metadata").hidden);
  return function start({type,manifest,copy=false}) {
    const edit=manifest && !copy;
    blocks=manifest?structuredClone(manifest.blocks):[block(type)];
    $("name").value=copy?manifest.name.slice(0,43).replace(/[\ud800-\udbff]$/,"")+" copy":manifest?.name??names[type];
    $("id").value=edit?manifest.id:newID();
    $("id").readOnly=!!edit;
    $("version").value=edit?nextVersion(manifest.version):"1.0.0";
    $("about").value=manifest?.description??"";
    details(false);
    showBlock(0);
  };
}
