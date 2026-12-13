// Only the host creates this control. A manifest can request data, never credentials.
export const providers=[
  ["auto","Automatic"],["public","PublicNode"],["solana","Solana public"],
  ["helius","Helius"],["custom","Custom RPC"]
];

export function settingsControl(label,open) {
  const button=document.createElement("button");
  button.type="button";
  button.className="rpc-trigger";
  button.setAttribute("aria-label",label);
  button.setAttribute("aria-haspopup","dialog");
  button.dataset.tip="RPC settings";
  button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 2h4l.7 2.8 2.2 1.3 2.8-.8 2 3.4-2.1 2v2.6l2.1 2-2 3.4-2.8-.8-2.2 1.3L14 22h-4l-.7-2.8-2.2-1.3-2.8.8-2-3.4 2.1-2v-2.6l-2.1-2 2-3.4 2.8.8 2.2-1.3Z"/><circle cx="12" cy="12" r="3.4"/></svg>';
  button.onclick=open;
  return button;
}
