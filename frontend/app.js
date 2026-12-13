import {createModal, createSelect, message as setFeedback, validate, clearable, meter, tickerImage, stepper, createToast} from "./ui.js";
import { API_ORIGIN } from "./config.js";
import { installCommandMenu } from "./commands.js";
import { createDeskCharts } from "./chart-inspect.js";

const $ = (selector, root = document) => root.querySelector(selector);
const dialog = createModal($("#dialog"), { onClose: () => charts.clear(dialogContent) });
const serversMenu = createSelect($("#server-select"));
clearable($("#lookup"));
const dialogContent = $("#dialog-content");
const messageInput = $("#message-input");
const messageList = $("#messages");
const defaultServer = "afterbell";
const serverStorageKey = "afterbell-active-server";
const drafts = new Map();
const state = {
  workspace: null,
  channelId: "calls",
  launches: null,
  posting: false,
  switching: false,
};
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
function color(value) {
  if (!/^#[a-f0-9]{6}$/i.test(value)) return "#c0c0c0";
  const channels = value.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  const shade = Math.round(channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722);
  return "#" + shade.toString(16).padStart(2, "0").repeat(3);
}
const dollars = amount => "$" + compact.format(amount);
const price = amount => "$" + Number(amount).toLocaleString("en-US", { maximumFractionDigits: 9 });
const sol = amount => Number(amount).toLocaleString("en-US", { maximumFractionDigits: 6 }) + " SOL";
const time = timestamp => {
  const date = new Date(timestamp);
  return Number.isNaN(date.valueOf()) ? "" : clock.format(date);
};
const tokenById = id => state.workspace?.tokens.find(token => token.id === id);
const charts = createDeskCharts(tokenById, price);
const getChannel = () => state.workspace?.channels.find(channel => channel.id === state.channelId);
const getServerId = () => state.workspace?.server?.id ?? defaultServer;
const workspacePath = id => "/workspace?" + new URLSearchParams({ server: id });

function demoClientId() {
  const key = "afterbell-demo-client";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  try {
    const saved = localStorage.getItem(key);
    if (/^[0-9a-f]{32}$/.test(saved)) return saved;
    localStorage.setItem(key, id);
  } catch { /* Browser storage is optional for the demo. */ }
  return id;
}

const clientId = demoClientId();
let workspaceRevision = 0;
let pendingWrites = 0;

async function api(path, data) {
  const options = { headers: { "X-Afterbell-Client": clientId } };
  if (data !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
    workspaceRevision += 1;
    pendingWrites += 1;
  }
  try {
    const response = await fetch(new URL("/api" + path, API_ORIGIN), options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(typeof result.error === "string" ? result.error : "Couldn’t reach the desk.");
      error.status = response.status;
      throw error;
    }
    return result;
  } finally {
    if (data !== undefined) pendingWrites -= 1;
  }
}

const notify = createToast($("#toast"));

function showDialog(title, content) {
  $("#dialog-title").textContent = title;
  charts.render(dialogContent, content);
  dialogContent.querySelectorAll('input[type="number"]').forEach(stepper);
  dialogContent.scrollTop = 0;
  dialog.present();
}

function changeLabel(token) {
  const change = Number(token.change24h);
  return '<span class="' + (change >= 0 ? "up" : "down") + '">' +
    (change >= 0 ? "+" : "") + change.toFixed(2) + "%</span>";
}

function tokenIdentity(token) {
  return '<div class="token-identity"><span class="token-icon" style="--token:' + color(token.color) +
    '">' + (tickerImage(token.symbol) || escape(token.symbol.slice(0, 2))) + '</span><div><strong>' + escape(token.name) +
    '</strong><small>$' + escape(token.symbol) + ' · sample</small></div></div>';
}

function chart(token) {
  return '<div class="spark" data-chart="' + escape(token.id) + '" role="img" aria-label="' +
    escape(token.symbol) + ' sample price history"></div>';
}

function tokenEmbed(token) {
  const id = escape(token.id);
  return `<div class="embed"><div class="embed-body">
    <div class="embed-header">${tokenIdentity(token)}<div class="embed-value">${dollars(token.marketCap)}<br>${changeLabel(token)}</div></div>
    ${chart(token)}</div>
    <div class="action-row embed-actions">
      <button class="chip chip-buy" type="button" data-trade="${id}" data-amount="0.1">Paper buy<span class="buy-amount"> · 0.1 SOL</span></button>
      <button class="chip" type="button" data-token="${id}" aria-label="Token details"><span class="details-prefix">Token </span>Details</button>
      <button class="chip" type="button" data-split="${id}">Split</button>
    </div></div>`;
}

function messageCard(message) {
  const token = tokenById(message.tokenId);
  return `<article class="message">
    <span class="message-avatar" style="--avatar:${color(message.color)}" aria-hidden="true">${escape(message.initials)}</span>
    <div class="message-main"><div class="message-byline"><strong>${escape(message.author)}</strong>
    <time datetime="${escape(message.createdAt)}">${time(message.createdAt)}</time></div>
    <p class="message-text">${escape(message.text)}</p></div>
    ${token ? tokenEmbed(token) : ""}
    </article>`;
}

function launchPanel() {
  return `<div class="launch-panel">
    <div class="launch-head"><strong>Pump.fun launches</strong><span id="launch-status"></span></div>
    <div id="launch-items" class="launch-items"></div>
    <a href="https://pumpportal.fun/data-api/real-time/" target="_blank" rel="noopener noreferrer">Data by PumpPortal</a>
    </div>`;
}

function renderChannel({ scroll = false, navigation = false } = {}) {
  const channel = getChannel();
  if (!channel) return;
  for (const button of $("#channels").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.channel === channel.id));
  }
  $("#channel-title").textContent = "# " + channel.name;
  $("#channel-description").textContent = channel.description;
  messageInput.placeholder = "Message #" + channel.name;
  if (navigation) setFeedback($("#message-feedback"), "");
  const oldScroll = messageList.scrollTop;
  const messages = state.workspace.messages.filter(message => message.channelId === channel.id);
  const splits = state.workspace.splits.filter(split => split.channelId === channel.id);
  const chat = [
    ...messages.map(message => [message.createdAt, messageCard(message)]),
    ...splits.map(split => [split.createdAt ?? "", splitCard(split)]),
  ].sort(([left], [right]) => left.localeCompare(right)).map(([, html]) => html).join("");
  const liveLaunches = channel.id === "launches" ? launchPanel() : "";
  charts.render(messageList, liveLaunches + (chat || '<p class="empty">Start the conversation.</p>'));
  if (liveLaunches) renderLaunches();
  messageList.scrollTop = scroll ? messageList.scrollHeight : navigation ? 0 : oldScroll;
}

function launchItem(item) {
  const mint = String(item.mint ?? "");
  const url = "https://pump.fun/coin/" + encodeURIComponent(mint);
  return `<article class="launch-row"><div><a href="${url}" target="_blank" rel="noopener noreferrer">${escape(item.name || item.symbol || "New token")}</a>
    <small>${item.symbol ? "$" + escape(item.symbol) + " · " : ""}${escape(mint.slice(0, 5))}…${escape(mint.slice(-4))}</small></div>
    <div>${Number.isFinite(item.marketCapSol) ? sol(item.marketCapSol) : "—"}<small>${time(item.observedAt)}</small></div></article>`;
}

function renderLaunches() {
  const items = $("#launch-items");
  if (!items) return;
  const status = state.launches?.status;
  $("#launch-status").textContent = {
    live: "Live feed",
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    unavailable: "Feed unavailable",
  }[status] ?? "Connecting…";
  const launches = state.launches?.launches ?? [];
  const html = launches.length
    ? launches.slice(0, 6).map(launchItem).join("")
    : '<p class="empty">' + (status === "unavailable" ? "Check the server’s live-feed setup." : "Waiting for the next Pump.fun launch.") + '</p>';
  if (items.dataset.rendered !== html) {
    items.innerHTML = html;
    items.dataset.rendered = html;
  }
}

let fetchingLaunches = false;
async function refreshLaunches() {
  if (state.channelId !== "launches" || fetchingLaunches || document.hidden) return;
  fetchingLaunches = true;
  try {
    state.launches = await api("/launches");
  } catch {
    state.launches = { status: "unavailable", launches: state.launches?.launches ?? [] };
  } finally {
    fetchingLaunches = false;
    renderLaunches();
  }
}

let fetchingWorkspace = false;
async function refreshWorkspace() {
  if (fetchingWorkspace || pendingWrites || state.switching || document.hidden || dialog.open) return;
  const revision = workspaceRevision;
  const serverId = getServerId();
  fetchingWorkspace = true;
  try {
    const next = await api(workspacePath(serverId));
    const focused = document.activeElement;
    if (workspaceRevision !== revision || pendingWrites || dialog.open ||
        (focused !== messageList && messageList.contains(focused))) return;
    const previous = state.workspace;
    const roomChanged = ["messages", "splits"].some(key => {
      const entries = workspace => workspace[key].filter(entry => entry.channelId === state.channelId);
      return JSON.stringify(entries(previous)) !== JSON.stringify(entries(next));
    });
    const summaryChanged = JSON.stringify(previous.splits) !== JSON.stringify(next.splits)
      || previous.trades.length !== next.trades.length;
    state.workspace = next;
    if (JSON.stringify(previous.servers) !== JSON.stringify(next.servers)) renderServers();
    if (roomChanged) {
      const nearEnd = messageList.scrollHeight - messageList.scrollTop - messageList.clientHeight < 48;
      renderChannel({ scroll: nearEnd });
    }
    if (summaryChanged) renderSummary();
  } catch {
    // Keep the last successful snapshot visible during short connection interruptions.
  } finally {
    fetchingWorkspace = false;
  }
}

function splitCard(split) {
  const token = tokenById(split.tokenId);
  const expired = Date.parse(split.expiresAt) <= Date.now();
  const full = split.joined >= split.seats;
  let action = `<button type="button" class="chip chip-buy" data-join="${escape(split.id)}">Join split</button>`;
  if (split.joinedByYou) action = '<span>Joined</span>';
  else if (full) action = "<span>Full</span>";
  else if (expired) action = "<span>Closed</span>";
  return `<div class="split-row">
    <div class="split-info"><strong>$${escape(token?.symbol)} paper split</strong><span>${sol(split.amount)} total</span></div>
    ${meter(split.joined,split.seats)}
    <div class="split-footer"><span>${Number(split.joined)} of ${Number(split.seats)} seats${expired || full ? "" : " · until " + time(split.expiresAt)}</span>${action}</div>
  </div>`;
}

function renderSummary() {
  $("#trade-count").textContent = state.workspace.trades.length;
  $("#split-board").innerHTML = state.workspace.splits.length
    ? state.workspace.splits.slice(-4).reverse().map(splitCard).join("")
    : '<p class="empty">Create a split to open the first seat.</p>';
}

function marketCard(token) {
  return `<article class="market-card">
    <div class="market-top">${tokenIdentity(token)}<button type="button" class="chip" data-token="${escape(token.id)}">Inspect</button></div>
    <div class="market-price"><strong>${price(token.price)}</strong>${changeLabel(token)}</div>
    ${chart(token)}
    <div class="market-bottom"><span>Liquidity</span><strong>${dollars(token.liquidity)}</strong></div>
  </article>`;
}

function watchRow(token) {
  return `<button type="button" class="watch-row" data-token="${escape(token.id)}" aria-label="View ${escape(token.name)}">
    <span class="watch-token"><span class="token-icon" style="--token:${color(token.color)}" aria-hidden="true">${(tickerImage(token.symbol) || escape(token.symbol.slice(0, 2)))}</span>
      <span><strong>${escape(token.symbol)}</strong><small>${escape(token.name)}</small></span></span>
    <span class="watch-change"><span class="watch-price">${price(token.price)}</span>${changeLabel(token)}</span>
  </button>`;
}

function showToken(token) {
  const metrics = [
    ["Price", price(token.price)],
    ["Market cap", dollars(token.marketCap)],
    ["Liquidity", dollars(token.liquidity)],
    ["24h volume", dollars(token.volume24h)],
    ["Holders", Number(token.holders).toLocaleString("en-US")],
    ["24h move", changeLabel(token)],
    ["Mint authority", token.mintDisabled ? "Disabled" : "Enabled"],
    ["Freeze authority", token.freezeDisabled ? "Disabled" : "Enabled"],
  ];
  const details = metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
  showDialog(token.name + " · $" + token.symbol, `<div class="token-summary"><p class="dialog-note">Illustrative token data</p>
    <p class="token-address">${escape(token.address)}</p>
    <div class="chart-inspector">${chart(token)}<output class="chart-value" hidden></output></div>
    <dl class="token-details">${details}</dl></div><div class="action-row dialog-actions">
      <button class="button primary" type="button" data-trade="${escape(token.id)}">Paper buy</button>
      <button class="button outline" type="button" data-paste="${escape(token.id)}" aria-label="Paste address in chat">Paste in chat</button>
    </div>`);
}

function showTrade(token, amount) {
  showDialog("Paper buy · $" + token.symbol, `<form novalidate class="dialog-form" data-form="trade" data-token-id="${escape(token.id)}">
    <p class="dialog-note">Sample price ${price(token.price)}. This trade uses a simulated balance.</p>
    <label>Amount in SOL<input name="amount" type="number" inputmode="decimal" min="0.000001" max="1000" step="0.000001" value="${Number(amount) || 0.1}" required></label>
    <p class="form-feedback" role="status" hidden></p>
    <button class="button primary" type="submit">Record paper buy</button>
  </form>`);
}

function showSplit(tokenId) {
  showDialog("Start a paper split", `<form novalidate class="dialog-form" data-form="split">
    <p class="dialog-note">Open a split in #${escape(getChannel()?.name)}. Each seat is one share of the total amount.</p>
    <div class="ui-field"><label for="split-token">Token</label><button type="button" id="split-token" aria-label="Token"></button></div>
    <label>Total SOL<input name="amount" type="number" inputmode="decimal" min="0.01" max="1000" step="0.01" value="1" required></label>
    <label>Seats<input name="seats" type="number" inputmode="numeric" min="2" max="12" value="4" required></label>
    <label>Window in minutes<input name="durationMinutes" type="number" inputmode="numeric" min="1" max="120" value="15" required></label>
    <p class="form-feedback" role="status" hidden></p>
    <button class="button primary" type="submit">Open split</button>
  </form>`);
  createSelect($("#split-token"), state.workspace.tokens.map(token =>
    [token.id, token.name + " ($" + token.symbol + ")",token.symbol]), tokenId);
}

function showActivity() {
  const items = [...state.workspace.trades].reverse().map(trade => {
    const token = tokenById(trade.tokenId);
    const channel = state.workspace.channels.find(channel => channel.id === trade.channelId);
    return `<li><span>${sol(trade.amount)} · $${escape(token?.symbol)} · #${escape(channel?.name)}</span><time datetime="${escape(trade.createdAt)}">${time(trade.createdAt)}</time></li>`;
  }).join("");
  showDialog("Paper trade activity", items
    ? '<ul class="activity-list">' + items + '</ul>'
    : '<p class="empty">Paper buys and split entries will appear here.</p>');
}

function goToChannel(id, { focus = false } = {}) {
  state.channelId = id;
  renderChannel({ navigation: true });
  refreshLaunches();
  if (focus) messageInput.focus();
}

function renderServers() {
  const { server, servers } = state.workspace;
  const select = $("#server-select");
  serversMenu.setOptions(servers.map(item => [item.id,item.name]),server.id);
  select.disabled = state.switching;
  $("#server-name").textContent = server.name;
  $("[data-invite-server]").hidden = !server.inviteCode;
}

function renderWorkspace() {
  renderServers();
  $("#display-name").textContent = state.workspace.settings.displayName;
  $("#channels").innerHTML = state.workspace.channels.map(channel =>
    `<button class="channel" type="button" data-channel="${escape(channel.id)}" aria-pressed="false"><span aria-hidden="true">#</span>${escape(channel.name)}</button>`
  ).join("");
  charts.render($("#market-list"), state.workspace.tokens.map(marketCard).join(""));
  $("#watch-list").innerHTML = state.workspace.tokens.map(watchRow).join("");
  renderChannel({ scroll: true, navigation: true });
  renderSummary();
}

async function switchServer(id) {
  if (state.switching || pendingWrites) throw new Error("Wait for the current request to finish.");
  if (id === getServerId()) return;
  const select = $("#server-select");
  state.switching = select.disabled = messageInput.disabled = $(".send").disabled = true;
  workspaceRevision += 1;
  try {
    const next = await api(workspacePath(id));
    drafts.set(getServerId(), messageInput.value);
    state.workspace = next;
    state.channelId = next.channels[0].id;
    messageInput.value = drafts.get(id) || "";
    try { localStorage.setItem(serverStorageKey, id); } catch { /* Storage is optional. */ }
    renderWorkspace();
  } finally {
    state.switching = select.disabled = messageInput.disabled = $(".send").disabled = false;
    serversMenu.setValue(getServerId());
  }
}

function inviteCode(value) {
  const input = value.trim();
  try { return new URL(input).searchParams.get("invite") || input; }
  catch { return input; }
}

function openServerForm(mode, code = "") {
  const creating = mode === "create";
  showDialog(creating ? "create a server" : "join a server", `<form novalidate class="dialog-form" data-form="${mode}-server">
    <label>${creating ? "server name" : "invite link or code"}<input name="${creating ? "name" : "code"}"
      maxlength="${creating ? 48 : 2048}" value="${escape(code)}" required autofocus></label>
    <p class="form-feedback" role="status" hidden></p>
    <button class="button primary" type="submit">${creating ? "create server" : "join server"}</button>
  </form>`);
}

function openInvite() {
  const code = state.workspace.server.inviteCode;
  if (!code) return;
  const link = new URL(location.href);
  link.searchParams.set("invite", code);
  link.hash = "workspace";
  showDialog("invite your crew", `<div class="dialog-form"><label>invite link
    <input id="server-invite-link" value="${escape(link.href)}" readonly></label>
    <p class="dialog-note">Anyone with this link can join the server.</p>
    <button class="button primary" type="button" data-copy-invite>copy invite link</button>
  </div>`);
}

document.addEventListener("change", event => {
  if (event.target.id !== "server-select") return;
  switchServer(event.target.value).catch(error => {
    serversMenu.setValue(getServerId());
    notify(error.message, true);
  });
});

document.addEventListener("click", async event => {
  const control = event.target.closest("button, [data-desk], [data-launches], [data-sample]");
  if (!control) return;
  const data = control.dataset;
  if (Object.hasOwn(data, "desk") || Object.hasOwn(data, "launches")) {
    if (Object.hasOwn(data, "launches") && state.workspace) goToChannel("launches");
    $("#workspace").focus({ preventScroll: true });
    return;
  }
  if (!state.workspace || state.switching) return;
  if (Object.hasOwn(data, "createServer")) return openServerForm("create");
  if (Object.hasOwn(data, "joinServer")) return openServerForm("join");
  if (Object.hasOwn(data, "inviteServer")) return openInvite();
  if (Object.hasOwn(data, "copyInvite")) {
    const input = $("#server-invite-link");
    try {
      await navigator.clipboard.writeText(input.value);
      notify("invite link copied.");
    } catch {
      input.select();
      notify("copy the selected link.");
    }
    return;
  }
  if (data.channel) goToChannel(data.channel);
  if (data.token) {
    const token = tokenById(data.token);
    if (token) showToken(token);
  }
  if (data.trade) {
    const token = tokenById(data.trade);
    if (token) showTrade(token, data.amount);
  }
  if (Object.hasOwn(data, "split")) showSplit(data.split);
  if (Object.hasOwn(data, "activity")) showActivity();
  if (data.paste || Object.hasOwn(data, "sample")) {
    const token = data.paste ? tokenById(data.paste) : state.workspace.tokens[0];
    if (!token) return;
    event.preventDefault();
    if (dialog.open) dialog.close();
    if (state.channelId === "launches") goToChannel("calls");
    messageInput.value = messageInput.value.trim()
      ? messageInput.value.trim() + " " + token.address
      : token.address;
    $("#workspace").scrollIntoView({ block: "center" });
    messageInput.focus({ preventScroll: true });
  }
  if (data.join) {
    control.disabled = true;
    try {
      const { split, trade } = await api("/splits/" + encodeURIComponent(data.join) + "/join", {});
      state.workspace.splits = state.workspace.splits.map(item => item.id === split.id ? split : item);
      state.workspace.trades.push(trade);
      renderChannel();
      renderSummary();
      notify("Seat joined · paper buy recorded.");
    } catch (error) {
      notify(error.message, true);
    } finally {
      control.disabled = false;
    }
  }
});

$("#message-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.workspace || state.posting || state.switching) return;
  const text = messageInput.value.trim();
  if (!text) return messageInput.focus();
  const submit = $(".send");
  const channelId = state.channelId;
  state.posting = submit.disabled = true;
  setFeedback($("#message-feedback"), "");
  try {
    const { message } = await api("/messages", { serverId: getServerId(), channelId, text });
    state.workspace.messages.push(message);
    if (messageInput.value.trim() === text) messageInput.value = "";
    if (state.channelId === channelId) renderChannel({ scroll: true });
  } catch (error) {
    setFeedback($("#message-feedback"), error.message);
  } finally {
    state.posting = submit.disabled = false;
  }
});

$("#lookup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("#lookup");
  const identifier = input.value.trim();
  if (!validate(event.target,$("#lookup-feedback"))) return;
  const normalized = identifier.replace(/^\$/, "").toLowerCase();
  const known = state.workspace?.tokens.find(token =>
    [token.id, token.symbol, token.name].some(value => value.toLowerCase() === normalized)
  );
  const feedback = $("#lookup-feedback");
  setFeedback(feedback, "");
  try {
    const { token } = await api("/tokens/" + encodeURIComponent(known?.id ?? identifier));
    showToken(token);
  } catch (error) {
    setFeedback(feedback, error.message);
  }
});

dialogContent.addEventListener("submit", async event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  const values = new FormData(form);
  const body = { serverId: getServerId(), channelId: state.channelId, amount: Number(values.get("amount")) };
  const submit = $("button[type=submit]", form);
  const feedback = $(".form-feedback", form);
  if (submit.disabled || state.switching || !validate(form, feedback)) return;
  submit.disabled = true;
  setFeedback(feedback, "");
  try {
    if (form.dataset.form === "create-server" || form.dataset.form === "join-server") {
      const creating = form.dataset.form === "create-server";
      const { server } = creating
        ? await api("/servers", { name: String(values.get("name")).trim() })
        : await api("/servers/join", { code: inviteCode(String(values.get("code"))) });
      const url = new URL(location.href);
      if (url.searchParams.has("invite")) {
        url.searchParams.delete("invite");
        history.replaceState(null, "", url);
      }
      if (!state.workspace.servers.some(item => item.id === server.id)) {
        state.workspace.servers.push({ id: server.id, name: server.name });
      }
      try {
        await switchServer(server.id);
      } catch {
        renderServers();
        dialog.close();
        notify("Couldn’t open the server. Pick it from the server list.", true);
        return;
      }
      notify(creating ? "server created." : "you’re in.");
    } else if (form.dataset.form === "trade") {
      const { trade } = await api("/trades", { ...body, tokenId: form.dataset.tokenId });
      state.workspace.trades.push(trade);
      notify("Paper buy recorded.");
    } else {
      const { split } = await api("/splits", {
        ...body,
        tokenId: $("#split-token",form).value,
        seats: Number(values.get("seats")),
        durationMinutes: Number(values.get("durationMinutes")),
      });
      state.workspace.splits.push(split);
      renderChannel({ scroll: true });
      notify("Paper split opened.");
    }
    dialog.close();
    renderSummary();
  } catch (error) {
    setFeedback(feedback, error.message);
  } finally {
    submit.disabled = false;
  }
});

async function boot() {
  try {
    let saved = defaultServer;
    try { saved = localStorage.getItem(serverStorageKey) || defaultServer; } catch { /* Storage is optional. */ }
    try {
      state.workspace = await api(workspacePath(saved));
    } catch (error) {
      if (saved === defaultServer || error.status !== 404) throw error;
      state.workspace = await api(workspacePath(defaultServer));
    }
    if (!getChannel()) state.channelId = state.workspace.channels[0].id;
    renderWorkspace();
    $("#command-trigger").disabled = false;
    messageInput.disabled = $(".send").disabled = false;
    const code = new URL(location.href).searchParams.get("invite");
    if (code) openServerForm("join", code);
    setInterval(refreshLaunches, 4000);
    setInterval(refreshWorkspace, 4000);
    document.addEventListener("visibilitychange", refreshLaunches);
    document.addEventListener("visibilitychange", refreshWorkspace);
  } catch {
    for (const selector of ["#messages", "#market-list", "#split-board"]) {
      $(selector).innerHTML = '<p class="empty">Couldn’t connect to the demo server. Refresh to try again.</p>';
    }
  }
}

function deskCommands() {
  if (!state.workspace || state.switching) return [];
  const channels = state.workspace.channels.map(channel => ({
    label: "# " + channel.name,
    group: "Channel",
    hint: channel.description,
    run() {
      goToChannel(channel.id, { focus: true });
      $("#workspace").scrollIntoView({ block: "nearest" });
    },
  }));
  const tokens = state.workspace.tokens.map(token => ({
    label: token.name + " · $" + token.symbol,
    group: "Sample token",
    symbol: token.symbol,
    hint: token.address,
    run: () => showToken(token),
  }));
  const actions = [
    { label: "Create server", run: () => openServerForm("create") },
    { label: "Join server", run: () => openServerForm("join") },
    { label: "View paper trade activity", run: showActivity },
  ];
  if (state.workspace.server.inviteCode) actions.push({ label: "Invite crew", run: openInvite });
  return [...channels, ...tokens, ...actions.map(action => ({ ...action, group: "Action" }))];
}

installCommandMenu(deskCommands);
boot();
