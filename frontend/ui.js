// Shared by the desk and the offline trading room. Only one picker can be active.
let picker;
// An undocked panel uses the same handlers, but dialogs, focus and inert
// siblings belong to the window currently displaying it.
const stacks=new WeakMap();
function stackFor(doc) {
  if(!stacks.has(doc)) stacks.set(doc,[]);
  return stacks.get(doc);
}
const focusable = 'button:enabled, input:enabled, a[href], [tabindex="0"]';
const visible = el => el.getClientRects().length > 0 && !el.closest("[inert]");
export const hasModal = (doc=document) => stackFor(doc).length > 0;

export function dismissControls(doc=document,dialogs=false) {
  if(picker?.button.ownerDocument===doc) picker.close();
  hideTip();
  if(dialogs) {
    const stack=stackFor(doc);
    while(stack.length) stack.at(-1).close();
  }
}

function listen(target, name, handler, signal, capture = false) {
  target?.addEventListener(name, handler, { signal, capture });
}

export function createModal(panel, { onClose, onEscape, alert = false } = {}) {
  const layer = document.createElement("div");
  layer.className = "ui-layer";
  layer.setAttribute("role", alert ? "alertdialog" : "dialog");
  layer.setAttribute("aria-modal", "true");
  layer.setAttribute("aria-labelledby", panel.getAttribute("aria-labelledby"));
  panel.classList.add("ui-panel");
  panel.tabIndex = -1;
  layer.hidden = true;
  panel.before(layer);
  layer.append(panel);
  panel.hidden = false;
  let opener, suspended, lifetime, outside, stack;
  const api = {
    get open() { return !layer.hidden; },
    present() {
      picker?.close();
      hideTip();
      if (!api.open) {
        const document=layer.ownerDocument,window=document.defaultView;
        stack=stackFor(document);
        opener = document.activeElement;
        suspended = [...document.body.children].filter(el => !el.inert && !el.hidden && !el.matches("script,template"));
        for (const el of suspended) el.inert = true;
        stack.push(api);
        layer.hidden = false;
        const fit = () => {
          const view = window.visualViewport;
          if (!view || view.scale !== 1) return;
          layer.style.height = view.height + "px";
          layer.style.top = view.offsetTop + "px";
          if (panel.contains(document.activeElement) && document.activeElement !== panel) {
            document.activeElement.scrollIntoView({block:"nearest"});
          }
        };
        lifetime = new AbortController();
        listen(document, "keydown", onKey, lifetime.signal);
        listen(window.visualViewport, "resize", fit, lifetime.signal);
        listen(window.visualViewport, "scroll", fit, lifetime.signal);
        fit();
      }
      panel.scrollTop = 0;
      (panel.querySelector("[autofocus]") || panel).focus({preventScroll:true});
    },
    close(result) {
      if (!api.open || stack.at(-1) !== api) return;
      picker?.close();
      hideTip();
      lifetime.abort();
      stack.pop();
      layer.hidden = true;
      for (const el of suspended) el.inert = false;
      if (opener && visible(opener) && !opener.disabled && opener !== layer.ownerDocument.body) opener.focus({preventScroll:true});
      else stack.at(-1)?.panel.focus({preventScroll:true});
      onClose?.(result);
    },
    panel
  };
  layer.addEventListener("pointerdown", e => { outside = e.target === layer; });
  layer.addEventListener("click", e => {
    if ((outside && e.target === layer) || e.target.closest("[data-close]")) api.close();
    outside = false;
  });
  function onKey(e) {
    if (stack.at(-1) !== api || e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!onEscape?.()) api.close();
    } else if (e.key === "Tab") {
      const controls = [...panel.querySelectorAll(focusable)].filter(visible);
      const first = controls[0] || panel, last = controls.at(-1) || panel;
      if (!panel.contains(e.target) || e.target === panel || e.target === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  }
  return api;
}

export function confirmAction(title, description, action, owner=document) {
  return new Promise(resolve => {
    const panel = document.createElement("div");
    panel.className = "ui-confirm";
    panel.setAttribute("aria-labelledby", "confirm-title");
    panel.innerHTML = '<h2 id="confirm-title"></h2><p></p><div class="action-row"><button type="button" class="primary"></button><button type="button" autofocus data-close>Cancel</button></div>';
    panel.querySelector("h2").textContent = title;
    panel.querySelector("p").textContent = description;
    panel.querySelector(".primary").textContent = action;
    owner.body.append(panel);
    const modal = createModal(panel, {alert:true, onClose(result) {
      panel.parentElement.remove();
      resolve(result === true);
    }});
    panel.querySelector(".primary").onclick = () => modal.close(true);
    modal.present();
  });
}

const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
function viewport(view=window) {
  const v = view.visualViewport;
  return {left:v?.offsetLeft || 0, top:v?.offsetTop || 0,
    width:v?.width || view.innerWidth, height:v?.height || view.innerHeight};
}

// Options are [value, label, optional ticker]. Optional named columns split
// equally sized sets of related choices without adding more toolbar controls.
export function createSelect(button, items = [], initial, columns = []) {
  const text = document.createElement("span");
  text.textContent = button.textContent;
  button.replaceChildren(text);
  button.classList.add("ui-select");
  button.setAttribute("role","combobox");
  button.setAttribute("aria-haspopup","listbox");
  button.setAttribute("aria-expanded","false");
  let choices, selected;
  function setValue(value) {
    const index = choices.findIndex(item => item[0] === value);
    selected = Math.max(0, index);
    button.value = choices[selected]?.[0] ?? "";
    if (choices.length) setLabel(text,choices[selected][1],choices[selected][2]);
  }
  function setOptions(options, value) {
    if (picker?.button === button) picker.close();
    choices = options;
    setValue(value);
  }
  function open() {
    if (!choices.length || button.disabled) return;
    const document=button.ownerDocument,window=document.defaultView;
    picker?.close();
    hideTip();
    button.focus({preventScroll:true});
    const abort = new AbortController();
    const list = document.createElement("div");
    list.id = button.id + "-options";
    list.className = "ui-options";
    list.setAttribute("role","listbox");
    list.setAttribute("aria-label",button.getAttribute("aria-label"));
    const groups=columns.map(label=>{
      const group=document.createElement("div");
      group.setAttribute("role","group");
      group.setAttribute("aria-label",label);
      const caption=document.createElement("small");
      caption.textContent=label;
      caption.setAttribute("aria-hidden","true");
      group.append(caption);
      list.append(group);
      return group;
    });
    const height=Math.ceil(choices.length/(groups.length||1));
    const rows=choices.map(([, label, symbol], index) => {
      const row = document.createElement("div");
      row.id = list.id + "-" + index;
      row.setAttribute("role","option");
      row.setAttribute("aria-selected",String(index === selected));
      const caption = document.createElement("span");
      setLabel(caption,label,symbol);
      row.append(caption);
      row.addEventListener("click", () => commit(index));
      (groups[Math.floor(index/height)]??list).append(row);
      return row;
    });
    (button.closest(".ui-layer") || document.body).append(list);
    button.setAttribute("aria-expanded","true");
    button.setAttribute("aria-controls",list.id);
    let active = selected, query = "", lastKey = 0;
    function position() {
      if (!visible(button)) return close();
      const v = viewport(window), b = button.getBoundingClientRect();
      const width = Math.min(Math.max(b.width, 164, 150*groups.length), v.width - 24);
      const bottom = v.top + v.height;
      list.style.width = width + "px";
      list.style.left = clamp(b.left,v.left + 12,v.left + v.width - width - 12) + "px";
      const below = bottom - b.bottom - 18, above = b.top - v.top - 18;
      const up = below < Math.min(list.scrollHeight, 300) && above > below;
      const available = Math.max(above,below);
      list.style.maxHeight = Math.min(300, v.height - 24, Math.max(128, available)) + "px";
      const top = up ? b.top - 6 - list.offsetHeight : b.bottom + 6;
      const offset = button.closest(".ui-layer")?.getBoundingClientRect().top || 0;
      list.style.top = clamp(top,v.top + 12,bottom - list.offsetHeight - 12) - offset + "px";
    }
    function highlight(index) {
      rows[active].removeAttribute("data-active");
      active = clamp(index,0,choices.length - 1);
      const row = rows[active];
      row.dataset.active = "";
      button.setAttribute("aria-activedescendant",row.id);
      if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
      else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }
    function close() {
      abort.abort();
      list.remove();
      button.setAttribute("aria-expanded","false");
      button.removeAttribute("aria-activedescendant");
      button.removeAttribute("aria-controls");
      picker = null;
    }
    function commit(index) {
      const changed = index !== selected;
      close();
      setValue(choices[index][0]);
      button.focus({preventScroll:true});
      if (changed) button.dispatchEvent(new Event("change",{bubbles:true}));
    }
    function key(e) {
      if (e.key === "Tab") return close();
      const start=Math.floor(active/height)*height;
      const end=Math.min(start+height,choices.length)-1;
      if (e.key === "Escape") close();
      else if (e.key === "Enter" || e.key === " ") commit(active);
      else if (e.key === "ArrowDown") highlight(Math.min(end,active+1));
      else if (e.key === "ArrowUp") highlight(Math.max(start,active-1));
      else if (e.key === "ArrowRight" && groups.length) highlight(start+height<choices.length?active+height:active);
      else if (e.key === "ArrowLeft" && groups.length) highlight(start?active-height:active);
      else if (e.key === "Home") highlight(start);
      else if (e.key === "End") highlight(end);
      else if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
        query = (e.timeStamp - lastKey > 650 ? "" : query) + e.key.toLowerCase();
        lastKey = e.timeStamp;
        const hit = choices.findIndex(([,label]) => label.toLowerCase().startsWith(query));
        if (hit >= 0) highlight(hit);
      } else return;
      e.preventDefault();
    }
    picker = {button, close, key};
    position();
    highlight(selected);
    const {signal} = abort;
    listen(list,"mousedown",e=>e.preventDefault(),signal);
    listen(document,"pointerdown",e=>{
      if (!button.contains(e.target) && !list.contains(e.target)) {
        if (e.target.classList.contains("ui-layer")) e.stopPropagation();
        close();
      }
    },signal,true);
    listen(document,"focusin",e=>{ if (e.target !== button) close(); },signal);
    listen(window,"resize",position,signal);
    listen(window.visualViewport,"resize",position,signal);
    listen(window.visualViewport,"scroll",position,signal);
    listen(window,"scroll",e=>{ if (e.target !== list) position(); },signal,true);
    listen(window,"hashchange",close,signal);
  }
  button.addEventListener("click",()=>picker?.button === button ? picker.close() : open());
  button.addEventListener("keydown",e=>{
    if (e.isComposing) return;
    if (picker?.button === button) return picker.key(e);
    if (["ArrowUp","ArrowDown","Home","End"].includes(e.key)) {
      e.preventDefault();
      open();
      if (e.key === "Home" || e.key === "End") picker?.key(e);
    }
  });
  setOptions(items,initial);
  return {setOptions, setValue};
}

// A non-modal picker for actions that can be repeated without changing a selection.
export function createActionPicker(button, onPick) {
  const panel = document.getElementById(button.getAttribute("aria-controls"));
  button.setAttribute("aria-haspopup","dialog");
  button.setAttribute("aria-expanded","false");
  function open() {
    const document=button.ownerDocument,window=document.defaultView;
    picker?.close();
    hideTip();
    const lifetime = new AbortController();
    const {signal} = lifetime;
    function close() {
      lifetime.abort();
      panel.hidden = true;
      button.setAttribute("aria-expanded","false");
      picker = null;
    }
    picker = {button,close};
    panel.hidden = false;
    panel.scrollTop = 0;
    button.setAttribute("aria-expanded","true");
    const outside = e => {
      if (!button.contains(e.target) && !panel.contains(e.target)) close();
    };
    listen(document,"pointerdown",outside,signal,true);
    listen(document,"focusin",outside,signal);
    listen(window,"hashchange",close,signal);
    listen(panel,"click",e=>{
      const action = e.target.closest("button");
      if (!action) return;
      close();
      onPick(action.value);
    },signal);
    listen(document,"keydown",e=>{
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        button.focus({preventScroll:true});
      } else if (panel.contains(e.target)) {
        const items = [...panel.querySelectorAll("button")];
        const index = items.indexOf(e.target);
        const columns = items.filter(item=>item.offsetTop===items[0].offsetTop).length;
        const next = {ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index-columns,
          ArrowDown:index+columns,Home:0,End:items.length-1};
        if (!Object.hasOwn(next,e.key)) return;
        e.preventDefault();
        items[clamp(next[e.key],0,items.length-1)].focus();
      }
    },signal);
    panel.querySelector("button").focus({preventScroll:true});
  }
  button.addEventListener("click",()=>picker?.button === button ? picker.close() : open());
}

export function message(output, value) {
  output.textContent = value;
  output.hidden = !value;
}

// Keep semantic input constraints, but put errors inside the form, including on mobile.
export function validate(form, feedback) {
  for (const input of form.querySelectorAll("input:enabled")) {
    const v = input.validity;
    const label = input.getAttribute("aria-label") || input.labels?.[0]?.textContent.trim() || "This field";
    const empty = input.required && input.type !== "password" && !input.value.trim();
    let error;
    if (v.badInput) error = "Enter a number.";
    else if (empty || v.valueMissing) error = label + " is required.";
    else if (input.minLength > 0 && input.value.length < input.minLength) error = "Use at least " + input.minLength + " characters.";
    else if (v.rangeOverflow || v.rangeUnderflow) error = "Enter a value between " + input.min + " and " + input.max + ".";
    else if (v.stepMismatch) error = input.step ? "Use increments of " + input.step + "." : "Enter a whole number.";
    else if (!v.valid) error = "Check this field.";
    if (!error) continue;
    input.setAttribute("aria-invalid","true");
    message(feedback,error);
    input.focus();
    feedback.scrollIntoView({block:"nearest"});
    return false;
  }
  return true;
}
function clearError(e) {
  const field = e.target;
  if (field.getAttribute("aria-invalid") === "true") {
    field.removeAttribute("aria-invalid");
    const feedback = field.form?.querySelector("[role=alert], [role=status]") || field.closest(".ui-panel")?.querySelector("[role=alert]");
    if (feedback) message(feedback,"");
  }
}

export function filePicker(input, button) {
  const label = button.querySelector("span");
  const empty = label.textContent;
  function render() {
    label.textContent = input.files[0]?.name || empty;
    button.setAttribute("aria-label",label.textContent);
  }
  button.onclick = () => input.click();
  render();
  input.addEventListener("change",render);
  return render;
}

export function clearable(input) {
  const wrap = document.createElement("div");
  wrap.className = "ui-search";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.setAttribute("aria-label","Clear search");
  clear.textContent = "×";
  clear.onclick = () => {
    input.value = "";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    input.focus();
  };
  input.before(wrap);
  wrap.append(input,clear);
}

let tip;
function hideTip() {
  tip?.remove();
  tip = null;
}
function showTip(e) {
  const anchor = e.target.closest("[data-tip]");
  if (!anchor || picker || e.pointerType === "touch") return;
  hideTip();
  const document=anchor.ownerDocument;
  const b = anchor.getBoundingClientRect(), v = viewport(document.defaultView);
  tip = document.createElement("div");
  tip.className = "ui-tip";
  tip.setAttribute("role","tooltip");
  tip.textContent = anchor.dataset.tip;
  (anchor.closest(".ui-layer") || document.body).append(tip);
  tip.style.left = clamp(b.left, v.left+8, v.left+v.width-tip.offsetWidth-8) + "px";
  tip.style.top = (b.top-v.top > tip.offsetHeight+8 ? b.top-tip.offsetHeight-6 : b.bottom+6) + "px";
}
export function bindControls(doc) {
  doc.addEventListener("input",clearError);
  doc.addEventListener("pointerover",showTip);
  doc.addEventListener("focusin",e=>{if(e.target.matches(":focus-visible")) showTip(e);});
  for (const name of ["pointerout","focusout","pointerdown","scroll"]) doc.addEventListener(name,hideTip,true);
  doc.addEventListener("keydown",e=>{if(e.key === "Escape") hideTip();});
}
bindControls(document);

export function meter(value, max) {
  const ratio = max > 0 ? clamp(value / max, 0, 1) : 0;
  return '<div class="ui-meter" role="progressbar" aria-label="Filled seats" aria-valuenow="' + Number(value) +
    '" aria-valuemax="' + Number(max) + '"><span style="width:' + ratio*100 + '%"></span></div>';
}

const tickerUrls = new Map([
  ["jup","./tickers/jup.png"], ["bonk","./tickers/bonk.jpg"], ["pyth","./tickers/pyth.png"]
]);
export function tickerImage(symbol) {
  const url = tickerUrls.get(symbol.toLowerCase());
  return url ? '<img class="ui-ticker" src="' + url + '" alt="">' : "";
}

export function setLabel(target, label, symbol) {
  target.textContent = label;
  if (symbol) target.insertAdjacentHTML("afterbegin",tickerImage(symbol));
}

export function createToast(element) {
  let timer;
  return (text, error = false) => {
    element.dataset.error = String(error);
    message(element, text);
    clearTimeout(timer);
    timer = setTimeout(() => message(element, ""), 3800);
  };
}

// Preserve decimal constraints, mobile keyboards and native spinbutton semantics.
export function stepper(input) {
  const label = input.labels[0], name = label.textContent.trim();
  input.id = "number-" + input.name;
  label.htmlFor = input.id;
  const field = document.createElement("div");
  field.className = "ui-field";
  const controls = document.createElement("div");
  controls.className = "ui-number";
  label.before(field);
  field.append(label,controls);
  function adjust(up) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = up ? "+" : "−";
    button.setAttribute("aria-label",(up?"Increase ":"Decrease ")+name);
    button.onclick = () => {
      if (up) input.stepUp();
      else input.stepDown();
      input.dispatchEvent(new Event("input",{bubbles:true}));
    };
    return button;
  }
  controls.append(adjust(false),input,adjust(true));
}

// Position is measured from the top or left of a split, in CSS pixels.
export function createSplitter(handle, { resize, commit, configure, cancel:restore }) {
  let limits, drag;
  function update({vertical, min, max, value, description}) {
    if (drag && limits.vertical !== vertical) end(true);
    limits = {vertical,min,max,value};
    handle.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
    handle.setAttribute("aria-valuemin", min);
    handle.setAttribute("aria-valuemax", max);
    handle.setAttribute("aria-valuenow", value);
    handle.setAttribute("aria-valuetext", description);
  }
  function end(cancel) {
    const start = drag;
    drag = null;
    delete handle.dataset.dragging;
    if (handle.hasPointerCapture(start.id)) handle.releasePointerCapture(start.id);
    if (cancel) {
      if (start.moved) restore ? restore() : resize(start.value);
    } else if (start.moved) commit();
    else configure();
  }
  handle.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !limits || drag) return;
    event.preventDefault();
    handle.focus({preventScroll:true});
    handle.setPointerCapture(event.pointerId);
    const axis = limits.vertical ? "clientX" : "clientY";
    drag = {id:event.pointerId, axis, origin:event[axis], value:limits.value, moved:false};
  });
  // A touch drag belongs to the panel, so the browser must not consume the next tap to stop a fling.
  handle.addEventListener("touchmove", event => {
    if (drag && event.cancelable) event.preventDefault();
  }, {passive:false});
  handle.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const delta = event[drag.axis] - drag.origin;
    if (!drag.moved && Math.abs(delta) < 3) return;
    drag.moved = true;
    handle.dataset.dragging = "";
    resize(clamp(Math.round(drag.value + delta),limits.min,limits.max));
  });
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) {
    handle.addEventListener(type,event=>{
      if (drag?.id === event.pointerId) end(type !== "pointerup");
    });
  }
  handle.addEventListener("keydown",event=>{
    if (event.key === "Escape" && drag) {event.preventDefault();return end(true);}
    if (!limits || drag) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      return configure();
    }
    const {vertical,min,max,value} = limits;
    const step = event.shiftKey ? 40 : 8;
    const positions = {Home:min,End:max,
      [vertical ? "ArrowLeft" : "ArrowUp"]:value-step,
      [vertical ? "ArrowRight" : "ArrowDown"]:value+step};
    if (!Object.hasOwn(positions,event.key)) return;
    event.preventDefault();
    resize(clamp(positions[event.key],min,max));
    commit();
  });
  return update;
}

export function setSlider(input, value, min, max) {
  input.min = min;
  input.max = max;
  input.value = value;
  input.setAttribute("aria-valuetext", value + " pixels");
  input.style.setProperty("--filled", (max > min ? 100*(value-min)/(max-min) : 0)+"%");
}
