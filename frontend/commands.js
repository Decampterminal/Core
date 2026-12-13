import {createModal, hasModal, clearable, setLabel} from "./ui.js";

export function installCommandMenu(getCommands) {
  const trigger = document.querySelector("#command-trigger");
  const input = document.querySelector("#command-query");
  const list = document.querySelector("#command-results");
  const empty = document.querySelector("#command-empty");
  clearable(input);
  const dialog = createModal(document.querySelector("#command-dialog"), {onEscape() {
    if (!input.value) return false;
    input.value = "";
    render();
    input.focus();
    return true;
  }});
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  trigger.querySelector("kbd").textContent = apple ? "⌘ K" : "Ctrl K";
  let matches = [];
  let active = 0;

  function select(index) {
    active = index;
    for (const [position, row] of Array.from(list.children).entries()) {
      row.setAttribute("aria-selected", String(position === active));
    }
    const row = list.children[active];
    if (row) {
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    } else input.removeAttribute("aria-activedescendant");
  }

  function render() {
    const terms = input.value.toLowerCase().trim().split(/\s+/);
    matches = getCommands().filter(command => {
      const text = [command.label, command.group, command.hint].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
    list.replaceChildren(...matches.map(({ label, group, symbol }, index) => {
      const row = document.createElement("li");
      row.id = "command-option-" + index;
      row.dataset.command = index;
      row.setAttribute("role", "option");
      const name = document.createElement("span");
      const category = document.createElement("small");
      setLabel(name,label,symbol);
      category.textContent = group;
      row.append(name, category);
      return row;
    }));
    empty.hidden = matches.length > 0;
    select(0);
  }

  function open() {
    if (trigger.disabled || hasModal()) return;
    input.value = "";
    dialog.present();
    render();
    input.focus();
  }

  function run(index) {
    const command = matches[index];
    if (!command) return;
    dialog.close();
    command.run();
  }

  trigger.addEventListener("click", open);
  input.addEventListener("input", render);
  list.addEventListener("click", event => {
    const row = event.target.closest("[data-command]");
    if (row) run(Number(row.dataset.command));
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      select((active + delta + matches.length) % matches.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(active);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) ||
        event.shiftKey || event.altKey || trigger.disabled || hasModal()) return;
    event.preventDefault();
    open();
  });
}
