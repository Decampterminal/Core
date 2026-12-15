import {createModal,createSelect,confirmAction,message} from "../frontend/ui.js";
import {areaSource,isChartArea,isEmptyArea,marketDesk,presets,repeatable} from "./area-tree.js";
import {icon as areaIcon} from "./area-menu.js";
import {icon} from "./series-library.js";
import {widgetLogo} from "./widget-logo.js";

const $=id=>document.getElementById(id);
const storage="afterbell-saved-desks-v1";
const defaults=presets.map(([id,name])=>({id,name,tree:marketDesk("desktop",id)}));
const placements=[["right","Split right"],["bottom","Split below"],["left","Split left"],["top","Split above"],["replace","Replace"]];
const captions={
  widget:"Add widget",right:"Split right",bottom:"Split below",
  undo:"Undo layout change · ⌘Z / Ctrl+Z",settings:"Settings"
};
const symbols={
  widget:icon("plus"),right:areaIcon("right"),bottom:areaIcon("bottom"),
  undo:areaIcon("undo"),settings:icon("tune")
};
function span(text) {
  const el=document.createElement("span");
  el.textContent=text;
  return el;
}
function thumbnail(tree) {
  const el=document.createElement("i");
  el.setAttribute("aria-hidden","true");
  if(typeof tree==="string") {
    el.className=tree==="room"?"mini-chat":"mini-area";
    return el;
  }
  const a=thumbnail(tree.a),b=thumbnail(tree.b);
  const ratio=tree.ratio??(tree.b==="room" ? .68 : .5);
  el.style.flexDirection=tree.axis==="x"?"row":"column";
  a.style.flex=String(ratio);
  b.style.flex=String(1-ratio);
  el.append(a,b);
  return el;
}
const titles={room:"Global chat",trades:"Recent trades"};
export function deskBar({command,restore,validTree,insert,install,charts}) {
  const header=$("desk-bar"),selected=$("desk-selected"),layouts=$("desk-layouts");
  const gallery=createModal($("desk-gallery")),add=createModal($("desk-add"));
  const target=$("desk-target"),direction=$("desk-direction"),filter=$("desk-filter");
  const targets=createSelect(target,[["","Area"]],"");
  const directions=createSelect(direction,placements,"right");
  let snapshot,saved=[],entries=[],options;
  try {
    const list=JSON.parse(localStorage.getItem(storage));
    if(Array.isArray(list)) for(const item of list.slice(0,30)) {
      if(!item || typeof item.name!=="string" || !item.name.trim() || item.name.length>36) continue;
      const tree=validTree(item.tree);
      if(tree) saved.push({name:item.name,tree});
    }
  } catch { /* Start with the standard layouts if browser storage is unavailable. */ }
  const matching=(item,tree)=>JSON.stringify(item.tree)===JSON.stringify(tree);
  function update({active,title,tree,canUndo}) {
    const changed=JSON.stringify(snapshot)!==JSON.stringify(tree);
    if(changed) {
      snapshot=structuredClone(tree);
      const match=[...saved,...defaults].find(item=>matching(item,snapshot));
      layouts.replaceChildren(span(match?.name??"Custom layout"));
      layouts.insertAdjacentHTML("afterbegin",areaIcon("layout"));
      layouts.insertAdjacentHTML("beforeend",icon("more"));
    }
    if(active!==selected.dataset.target || title!==selected.textContent) {
      selected.replaceChildren(span(title));
      selected.insertAdjacentHTML("beforeend",icon("more"));
      selected.dataset.target=active;
      selected.setAttribute("aria-label","Area options for "+title);
    }
    header.querySelector('[data-desk="undo"]').disabled=!canUndo;
  }
  function persist(list) {
    try {localStorage.setItem(storage,JSON.stringify(list));}
    catch {message($("desk-save-status"),"Could not save layouts on this device.");return false;}
    saved=list;
    snapshot=undefined;
    command("refresh");
    return true;
  }
  function drawGallery() {
    const group=$("desk-gallery-items");
    group.replaceChildren();
    for(const entry of [...saved,...defaults]) {
      const row=document.createElement("div"),button=document.createElement("button");
      row.className="action-row";
      const mini=thumbnail(entry.tree);
      mini.classList.add("desk-mini");
      button.append(mini,span(entry.name));
      button.dataset.layout=entry.id??"saved";
      if(matching(entry,snapshot)) button.setAttribute("aria-current","true");
      button.onclick=()=>{
        const tree=validTree(entry.tree);
        if(!tree) return message($("desk-save-status"),"Install the missing widgets to open this layout.");
        gallery.close();
        restore(tree);
      };
      row.append(button);
      if(!entry.id) {
        const remove=document.createElement("button");
        remove.setAttribute("aria-label","Delete layout "+entry.name);
        remove.innerHTML=areaIcon("close");
        remove.onclick=async()=>{
          if(await confirmAction("Delete layout?",entry.name,"Delete") &&
            persist(saved.filter(item=>item!==entry))) drawGallery();
        };
        row.append(remove);
      }
      group.append(row);
    }
  }
  $("save-layout").onsubmit=e=>{
    e.preventDefault();
    const name=$("layout-name").value.trim(),status=$("desk-save-status");
    if(!name) return message(status,"Enter a layout name.");
    if([...saved,...defaults].some(item=>item.name.toLowerCase()===name.toLowerCase()))
      return message(status,"This name is already in use.");
    if(saved.length>=30) return message(status,"Delete a saved layout to make room for another.");
    if(persist([{name,tree:snapshot},...saved])) gallery.close();
  };
  layouts.onclick=()=>{
    message($("desk-save-status"),"");
    $("layout-name").value="";
    drawGallery();
    gallery.present();
  };
  for(const button of header.querySelectorAll("[data-desk]")) {
    const key=button.dataset.desk;
    button.innerHTML=symbols[key];
    button.dataset.tip=captions[key];
    if(key==="widget") button.append(span(captions[key]));
    button.onclick=()=>command(key,button);
  }
  selected.onclick=()=>command("area",selected);
  window.afterbellDesk?.onCommand?.(key=>command(key));

  function pick(callback) {
    const id=target.value,edge=direction.value==="replace"?null:direction.value;
    const ratio=id===options.id && edge===options.edge?options.ratio:undefined;
    add.close();
    callback(id,edge,ratio);
  }
  $("desk-import").onclick=()=>pick(install);
  function drawEntries() {
    const list=$("desk-items"),query=filter.value.trim().toLowerCase();
    list.replaceChildren();
    if("chart".includes(query)) {
      const button=document.createElement("button");
      button.type="button";
      button.dataset.add="chart";
      button.setAttribute("aria-haspopup","dialog");
      button.innerHTML=icon("candles");
      const note=document.createElement("small");
      note.textContent="Choose market";
      button.append(span("Chart"),note);
      button.onclick=()=>pick(charts);
      list.append(button);
    }
    for(const [id,title] of entries) {
      if(!title.toLowerCase().includes(query) && !id.toLowerCase().includes(query)) continue;
      const same=id===target.value,copy=repeatable(id);
      const used=options.ids.some(key=>key===id || copy && areaSource(key)===id);
      const replacing=direction.value==="replace";
      const button=document.createElement("button");
      button.type="button";
      button.dataset.add=id;
      button.disabled=same && (!copy || replacing);
      const logo=widgetLogo(id);
      if(logo) button.append(logo);
      else button.innerHTML=id.startsWith("widget:")?areaIcon("layout"):id==="room"?areaIcon("pop"):icon("trend");
      const note=document.createElement("small");
      note.textContent=button.disabled?"Selected":!used?"Add":copy && (!replacing || isEmptyArea(target.value))?"Copy":replacing?"Swap":"Move";
      button.append(span(title),note);
      button.onclick=()=>pick((target,edge,ratio)=>insert(target,id,edge,ratio));
      list.append(button);
    }
    if(!list.childElementCount) list.append(span("No matching widgets"));
  }
  direction.onchange=filter.oninput=drawEntries;
  target.onchange=()=>{
    if(isEmptyArea(target.value)) directions.setValue("replace");
    drawEntries();
  };
  filter.onkeydown=e=>{
    if(e.key==="Enter") $("desk-items").querySelector("button:enabled")?.click();
  };
  function showWidgets(state) {
    options=state;
    const {id,edge,ids,catalog}=state;
    const filling=isEmptyArea(id) && !edge;
    $("desk-add-title").textContent=filling?"Choose widget":"Add widget";
    $("desk-add").querySelector(".desk-placement").hidden=filling;
    targets.setOptions(ids.map(key=>[key,catalog.get(key)]),id);
    directions.setValue(edge??"replace");
    const available=[...catalog].filter(([key])=>areaSource(key)===key && key!=="widgets" && !isEmptyArea(key) && !isChartArea(key));
    const rank=key=>key.startsWith("widget:")?0:1;
    entries=available.sort(([a],[b])=>rank(a)-rank(b)).map(([key,name])=>[key,titles[key]??name]);
    filter.value="";
    drawEntries();
    $("desk-items").scrollTop=0;
    add.present();
  }
  return {update,showWidgets};
}
