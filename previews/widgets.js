import {createModal,confirmAction,message} from "../frontend/ui.js";
import {maxBytes,maxBlocks,githubURL,fetchWidget,decodeWidget,validateWidget} from "./widget-format.js";
import {openLibrary,checkInstall,changes} from "./widget-library.js";
import {createWidgetEditor,nextVersion,pickClock} from "./widget-editor.js";
import {renderCard} from "./widget-view.js";
import {widgetTickers} from "./widget-tickers.js";
import {areaSource} from "./area-tree.js";
import pulse from "../widget-starter/widget.json";
import watchlist from "../widget-starter/examples/watchlist.json";
import clocks from "../widget-starter/examples/clocks.json";
import prompt from "../widget-starter/prompt.txt";

const starters={pulse,watchlist,clocks};

const $=id=>document.getElementById("widget-"+id);
function download(manifest) {
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(manifest,null,2)],{type:"application/json"}));
  link.download="widget.json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}

export function installWidgets(getMarket,settings,series) {
  const library=openLibrary(),{state}=library;
  const tickers=widgetTickers(series,getMarket,refresh);
  const notify=text=>message($("message"),text);
  let selected,draft,request,views=[],sample,timer,mode,copyOf,batch,reviewing,rollback;
  let board=null,placed=new Map(),onLibraryChange,insertIntoDesk,onNeedArea;
  // A manifest is installed once, but each area owns its own rendered view.
  // The board only lists the widget when its last standalone view closes.
  function placedView(id) {
    for(const entry of placed.values()) if(entry.manifest.id===id) return entry;
  }
  const isPlaced=item=>Boolean(item && placedView(item.manifest.id));
  const modal=createModal($("dialog"),{onClose(){
    if(mode==="clocks") {
      $("zones").replaceChildren();
      $("city").oninput=$("city").onkeydown=null;
    }
    insertIntoDesk=null;
    request?.abort();
    request=null;
    setBusy(false);
    sample=selected=draft=copyOf=batch=reviewing=null;
    schedule();
  }});

  function activeViews() {
    const current=views.filter(({card})=>!card.closest("[hidden]")).map(({view})=>view);
    for(const entry of placed.values()) if(!entry.root.hidden) current.push(entry.view);
    if (sample) current.push(sample);
    return current;
  }
  function refresh() {
    const cache=new Map();
    const get=sym=>{
      if (!cache.has(sym)) cache.set(sym,tickers.get(sym));
      return cache.get(sym);
    };
    for (const view of activeViews()) for (const update of view.markets) update(get);
    tickers.releaseUnused(cache);
  }
  function schedule() {
    clearInterval(timer);
    const clocks=activeViews().flatMap(view=>view.clocks);
    if (!clocks.length || document.hidden) return;
    const tick=()=>{
      const now=new Date();
      for (const clock of clocks) clock(now);
    };
    tick();
    timer=setInterval(tick,1000);
  }
  document.addEventListener("visibilitychange",schedule);
  function save(items,visible,removed) {
    try {
      library.save(items,visible);
      $("storage").hidden=!library.temporary;
      if(onLibraryChange) queueMicrotask(()=>onLibraryChange(removed));
      return true;
    } catch (error) {
      if (modal.open) notify(error.message);
      else message($("storage"),error.message);
      return false;
    }
  }

  function drawBoard() {
    const {items}=state,open=Boolean(board)||state.visible;
    const inline=open && !board;
    const market=document.getElementById("market");
    market.classList.toggle("show-widgets",inline);
    if(!market.classList.contains("show-trades")) {
      document.getElementById("market-heading").textContent=inline?"Widgets":"Markets";
      for (const id of ["market-labels","rows"]) document.getElementById(id).hidden=inline;
    }
    $("grid").hidden=$("add").hidden=!open;
    $("switch").hidden=Boolean(board);
    $("check-all").hidden=!open || !items.some(item=>item.source);
    const label=inline?"Markets":"Widgets";
    $("switch").querySelector("span").textContent=label;
    $("switch").setAttribute("aria-label",label);
    $("switch").dataset.tip=label;
    $("grid").replaceChildren();
    views=open?items.map(item=>{
      const card=document.createElement("div");
      card.className="widget-card"+(item.wide?" wide":"");
      card.dataset.widgetId=item.manifest.id;
      card.hidden=isPlaced(item);
      $("grid").append(card);
      const view=renderCard(card,item.manifest,()=>{
        const current=state.items.find(row=>row.manifest.id===item.manifest.id);
        if(current) manage(current);
      },settings,clockAction(item.manifest,item),tickers.bind("widget:"+item.manifest.id,item.manifest));
      return {card,view};
    }):[];
    emptyBoard();
    refresh();
    schedule();
  }
  function showMarkets() {
    if (!state.visible || board) return;
    if (!save(state.items,false)) state.visible=false;
    drawBoard();
  }
  function openBoard(item) {
    drawBoard();
    const card=placedView(item?.manifest.id)?.root??$("grid").children[state.items.indexOf(item)];
    const button=card?.querySelector(".widget-more")??$("switch");
    button.focus({preventScroll:true});
    button.scrollIntoView({block:"nearest"});
  }

  function screen(next,title) {
    mode=next;
    $("title").textContent=title;
    $("import").hidden=mode!=="add";
    $("updates").hidden=mode!=="updates";
    $("clocks").hidden=mode!=="clocks";
    $("review").hidden=mode==="add" || mode==="updates" || mode==="clocks";
    $("editor").hidden=mode!=="edit";
    $("manage").hidden=mode!=="manage";
    $("permissions").hidden=mode!=="review";
    $("confirm").hidden=mode==="manage";
    $("draft-export").hidden=mode!=="edit";
    $("changes").hidden=true;
    sample=null;
    notify("");
    modal.present();
    schedule();
  }

  function add() {
    selected=draft=copyOf=reviewing=null;
    $("url").value="";
    $("instructions").hidden=true;
    $("help").textContent="Copy the prompt to your AI, then paste its JSON above.";
    screen("add","Add widget");
  }
  function addToDesk(callback) {
    if(modal.open) return;
    insertIntoDesk=callback;
    add();
  }

  // Keep the bundled clock read-only until a city is chosen. Its first
  // customization becomes a local version, just like an edited starter.
  function clockAction(manifest,installed) {
    if(manifest.id!==clocks.id || installed?.source || manifest.blocks.length>=maxBlocks ||
        !manifest.blocks.every(block=>block.type==="clock")) return;
    return event=>{
      const origin=event.currentTarget.closest(".widget-card");
      const item=state.items.find(row=>row.manifest===manifest);
      screen("clocks","Add clock");
      pickClock(manifest.blocks,block=>{
        let next;
        try {
          next=validateWidget({...manifest,version:nextVersion(manifest.version),blocks:[...manifest.blocks,block]});
          checkInstall(state.items,next,null,item,{creating:!item});
        } catch(error) {return notify(error.message);}
        const items=state.items.slice();
        const updated={...item,manifest:next,source:null,previous:manifest};
        if(item) items[items.indexOf(item)]=updated;
        else items.push(updated);
        if(!save(items,state.visible)) return;
        modal.close();
        drawBoard();
        // The library refresh rebuilds standalone cards in a microtask.
        queueMicrotask(()=>{
          const card=origin.isConnected?origin:$("grid").children[items.indexOf(updated)];
          card?.querySelector(".widget-controls button:last-child")?.focus({preventScroll:true});
          card?.lastElementChild?.scrollIntoView({block:"nearest",inline:"nearest"});
        });
      });
    };
  }

  function preview() {
    const {manifest,source}=draft;
    $("sample").hidden=false;
    sample=renderCard($("sample"),manifest);
    message($("description"),manifest.description||"");
    const version=selected && selected.manifest.version!==manifest.version?
      "v"+selected.manifest.version+" → v"+manifest.version:"v"+manifest.version;
    const origin=source?source.replace("https://raw.githubusercontent.com/","GitHub · "):"Local widget";
    $("source").textContent=origin+" · "+version+"\n"+manifest.id;
    $("save").disabled=$("draft-export").disabled=false;
    if (mode==="review" && selected) {
      $("changes").hidden=false;
      $("changes").replaceChildren(...changes(selected.manifest,manifest).map(text=>{
        const li=document.createElement("li");
        li.textContent=text;
        return li;
      }));
    }
    refresh();
    schedule();
  }

  function positionControls() {
    const index=state.items.indexOf(selected);
    $("prev").disabled=index===0;
    $("next").disabled=index===state.items.length-1;
    $("wide").setAttribute("aria-pressed",String(selected.wide));
  }
  function manage(item) {
    selected=draft=item;
    copyOf=reviewing=null;
    screen("manage","Manage widget");
    $("copy").hidden=$("update").hidden=!item.source;
    $("edit").hidden=!!item.source;
    $("previous").hidden=!item.previous;
    $("previous").querySelector("span").textContent=item.previous?"Previous · v"+item.previous.version:"";
    positionControls();
    preview();
  }
  function reposition(delta) {
    const items=state.items.slice(),index=items.indexOf(selected);
    const moved=delta?selected:{...selected,wide:!selected.wide};
    items.splice(index,1);
    items.splice(index+delta,0,moved);
    if (!save(items,state.visible)) return;
    selected=draft=moved;
    positionControls();
    // Move the existing node to keep the modal's return focus target.
    const grid=$("grid"),card=grid.children[index];
    card?.classList.toggle("wide",selected.wide);
    if (delta && card) grid.insertBefore(card,grid.children[index+(delta>0?2:-1)]??null);
    notify("Position "+(items.indexOf(selected)+1)+" of "+items.length+(selected.wide?" · Full width":""));
  }
  $("prev").onclick=()=>reposition(-1);
  $("next").onclick=()=>reposition(1);
  $("wide").onclick=()=>reposition(0);
  $("export").onclick=()=>download(selected.manifest);
  $("draft-export").onclick=()=>download(draft.manifest);
  $("copy").onclick=async()=>{
    const item=selected;
    try {
      await navigator.clipboard.writeText(item.source);
      if (selected===item) notify("GitHub link copied.");
    } catch {
      if (selected!==item) return;
      $("source").textContent=item.source;
      window.getSelection().selectAllChildren($("source"));
      notify("Copy the selected GitHub link.");
    }
  };
  $("remove").onclick=async()=>{
    if (!await confirmAction("Remove widget?","This removes "+selected.manifest.name+" and its saved versions from this device.","Remove")) return;
    const items=state.items.slice(),i=items.indexOf(selected);
    items.splice(i,1);
    if (!save(items,state.visible && items.length>0,"widget:"+selected.manifest.id)) return;
    tickers.forget("widget:"+selected.manifest.id);
    modal.close();
    openBoard(items[i]??items.at(-1));
  };

  function review(manifest,source,undo=false) {
    rollback=undo;
    draft={manifest,source,wide:selected?.wide??false};
    screen("review",undo?"Review rollback":selected?"Review update":"Preview widget");
    $("save").textContent=undo?"Roll back":selected?"Update widget":"Add widget";
    preview();
  }
  $("revert").onclick=()=>review(selected.previous,selected.source,true);
  function setBusy(busy) {
    for (const el of $("dialog").querySelectorAll("#widget-import button,#widget-manage button,#widget-retry")) {
      el.disabled=busy;
    }
    if (!busy && mode==="manage" && selected) positionControls();
  }
  async function run(operation) {
    if (request) return;
    const controller=request=new AbortController();
    setBusy(true);
    try {await operation(controller.signal);}
    catch (error) {
      if (!controller.signal.aborted) notify(error.message);
    } finally {
      if (request===controller) {
        request=null;
        setBusy(false);
      }
    }
  }
  async function remote(url,signal) {
    const timeout=AbortSignal.timeout(10000);
    try {return await fetchWidget(url,AbortSignal.any([signal,timeout]));}
    catch(error) {
      if (timeout.aborted) throw Error("GitHub timed out. Try again or open a file.");
      throw error;
    }
  }
  function load(source,file) {
    return run(async signal=>{
      notify("Loading widget…");
      if (file && file.size>maxBytes) throw new Error("Widget exceeds 16 KB.");
      const url=file?null:githubURL(source);
      const manifest=file?decodeWidget(await file.arrayBuffer()):await remote(url,signal);
      signal.throwIfAborted();
      selected=checkInstall(state.items,manifest,url,selected);
      review(manifest,url);
    });
  }

  // Checking a group is opt-in. Each source is fetched once and its exact
  // validated candidate is kept for review, even if the branch changes later.
  function showUpdates() {
    const rows=batch.map(entry=>{
      const row=document.createElement("li");
      const label=document.createElement("div"),status=document.createElement("span");
      label.textContent=entry.item.manifest.name;
      status.textContent=entry.status;
      label.append(status);
      row.append(label);
      if (entry.candidate) {
        const button=document.createElement("button");
        button.type="button";
        button.textContent="Review";
        button.setAttribute("aria-label","Review "+entry.item.manifest.name);
        button.onclick=()=>{
          reviewing=entry;
          selected=entry.item;
          review(entry.candidate,selected.source);
        };
        row.append(button);
      }
      return row;
    });
    $("results").replaceChildren(...rows);
    const pending=batch.filter(entry=>!entry.status).length;
    const count=batch.filter(entry=>entry.candidate).length;
    $("progress").textContent=pending?"Checking GitHub…":
      count+" available · "+batch.length+" checked";
  }
  function updates() {
    if (request) return;
    selected=draft=reviewing=null;
    batch=state.items.filter(item=>item.source).map(item=>({item,status:""}));
    screen("updates","Widget updates");
    showUpdates();
    return run(async signal=>{
      const queue=batch.slice();
      async function worker() {
        while (queue.length && !signal.aborted) {
          const entry=queue.shift(),{manifest,source}=entry.item;
          try {
            const next=await remote(source,signal);
            checkInstall(state.items,next,source,entry.item);
            entry.candidate=next;
            entry.status="v"+manifest.version+" → v"+next.version;
          } catch(error) {entry.status=error.message;}
        }
      }
      await Promise.all(Array.from({length:Math.min(3,queue.length)},worker));
      if (!signal.aborted) showUpdates();
    });
  }
  $("retry").onclick=$("check-all").onclick=updates;

  const edit=createWidgetEditor((manifest,error)=>{
    if (!manifest) {
      draft=sample=null;
      $("save").disabled=$("draft-export").disabled=$("sample").hidden=true;
      $("source").textContent=$("description").textContent="";
      notify(error);
      schedule();
      return;
    }
    draft={manifest,source:null,wide:selected?.wide??false};
    preview();
    notify("");
    try {checkInstall(state.items,manifest,null,selected,{creating:!selected});}
    catch (error) {
      $("save").disabled=true;
      notify(error.message);
    }
  });
  function startEditor(type,copy=false) {
    copyOf=copy?selected:null;
    if (copy) selected=null;
    screen("edit",copy?"Edit a copy":selected?"Edit widget":"Create widget");
    $("save").textContent=selected?"Save changes":"Add widget";
    edit({type,manifest:(selected??copyOf)?.manifest,copy});
  }
  $("edit").onclick=()=>startEditor();
  $("fork").onclick=()=>startEditor(undefined,true);
  $("save").onclick=()=>{
    if (!draft || request) return;
    const undo=mode==="review" && rollback;
    if (!undo) {
      try {checkInstall(state.items,draft.manifest,draft.source,selected,{creating:mode==="edit" && !selected});}
      catch (error) {return notify(error.message);}
    } else if (draft.manifest!==selected.previous) return;
    const items=state.items.slice();
    const item=selected && !undo?{...draft,previous:selected.manifest}:draft;
    if (selected) items[items.indexOf(selected)]=item;
    else items.push(item);
    const existing=isPlaced(item);
    const host=board||document.getElementById("market");
    const insert=insertIntoDesk||(!existing && host.hidden && !reviewing?onNeedArea:null);
    if (!save(items,insert||existing?state.visible:true)) return;
    if (reviewing) {
      Object.assign(reviewing,{item,candidate:null,status:"Updated · v"+item.manifest.version});
      drawBoard();
      return backToUpdates();
    }
    modal.close();
    if(insert) {
      // save() queues the catalog refresh first. Place the view only after
      // that refresh, without switching the Markets pane to the board.
      drawBoard();
      queueMicrotask(()=>insert("widget:"+item.manifest.id));
    } else openBoard(item);
  };
  function backToUpdates() {
    reviewing=selected=draft=null;
    screen("updates","Widget updates");
    showUpdates();
  }
  $("back").onclick=()=>reviewing?backToUpdates():selected||copyOf?manage(selected??copyOf):add();
  $("form").onsubmit=e=>{
    e.preventDefault();
    const text=$("url").value;
    if (text.trimStart().startsWith("{")) return load(null,new Blob([text]));
    load(text);
  };
  $("url").onkeydown=e=>{
    if (e.key==="Enter" && !e.shiftKey && !e.isComposing && !$("url").value.trimStart().startsWith("{")) {
      e.preventDefault();
      $("form").requestSubmit();
    }
  };
  $("prompt").onclick=async()=>{
    try {
      await navigator.clipboard.writeText(prompt);
      $("help").textContent="Prompt copied. Ask your AI for a widget, then paste its JSON above.";
    } catch {
      $("instructions").value=prompt;
      $("instructions").hidden=false;
      $("instructions").select();
      $("help").textContent="Copy the selected prompt to your AI.";
    }
  };
  for (const button of $("import").querySelectorAll("[data-starter]")) {
    button.onclick=()=>load(null,new Blob([JSON.stringify(starters[button.dataset.starter])]));
  }
  $("choose").onclick=()=>$("file").click();
  $("file").onchange=()=>{
    const file=$("file").files[0];
    $("file").value="";
    if (file) load(null,file);
  };
  $("update").onclick=()=>load(selected.source);
  for (const button of $("import").querySelectorAll("[data-build]")) {
    button.onclick=()=>startEditor(button.dataset.build);
  }
  $("switch").onclick=()=>{
    if (state.visible) showMarkets();
    else if (state.items.length) {
      if (!save(state.items,true)) state.visible=true;
      openBoard(state.items[0]);
    }
    else add();
  };
  $("add").onclick=add;
  function emptyBoard() {
    const allPlaced=state.items.every(isPlaced);
    $("grid").classList.toggle("no-cards",allPlaced);
    const empty=$("grid").querySelector(".empty-widgets");
    if(!allPlaced) empty?.remove();
    else if(!empty && !$("grid").hidden) {
      const button=document.createElement("button");
      button.type="button";
      button.className="empty-widgets";
      button.textContent="Add a widget";
      button.onclick=add;
      $("grid").append(button);
    }
  }
  function catalog() {
    const list=new Map();
    for(const manifest of Object.values(starters)) list.set("widget:"+manifest.id,{manifest});
    for(const item of state.items) list.set("widget:"+item.manifest.id,{manifest:item.manifest,item});
    return list;
  }
  function dock(host,targets) {
    const entries=catalog(),next=new Map();
    let changed=false;
    for(const [key,root] of targets) {
      const {manifest,item}=entries.get(areaSource(key));
      let entry=placed.get(key);
      if(entry?.root!==root || entry.manifest!==manifest || entry.item!==item) {
        const manageWidget=item?()=>manage(item):undefined;
        entry={root,manifest,item,view:renderCard(root,manifest,manageWidget,settings,clockAction(manifest,item),tickers.bind(key,manifest))};
        changed=true;
      }
      next.set(key,entry);
    }
    changed||=placed.size!==next.size;
    placed=next;
    if(board!==host) {
      board=host;
      const actions=(board||document.getElementById("market")).querySelector(".widget-actions");
      if(board) actions.append($("check-all"),$("add"));
      else $("switch").before($("check-all"),$("add"));
      (board||document.getElementById("market")).append($("storage"),$("grid"));
      drawBoard();
    } else {
      if(changed) {
        for(const card of $("grid").querySelectorAll("[data-widget-id]")) {
          card.hidden=Boolean(placedView(card.dataset.widgetId));
        }
        emptyBoard();
      }
      // Maximizing a neighboring pane can hide an unchanged widget.
      refresh();
      schedule();
    }
  }
  drawBoard();
  return {refresh,showMarkets,catalog,dock,add,addToDesk,
    onNeedArea(callback){onNeedArea=callback;},
    onChange(callback){onLibraryChange=callback;}};
}
