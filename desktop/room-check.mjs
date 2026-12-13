import assert from "node:assert/strict";

// Run on the generated HTML and immediately before packaging. Historical
// signatures still use the v1 domain and the legacy event name "demo-top-up".
export function checkDesktopRoom(html,version) {
  assert.ok(html.includes('id="app-version">decapm '+version+' ') && html.includes("Chat backup"),
    "Rebuild desktop/room.html for this release.");
  assert.doesNotMatch(html,/#credits|id="(?:credits|count)"|demo credits?|demo address|Add 100 credits|Backup preview|simulated posts|sample author|Anyone watching Jupiter|balance:\s*128|waiting:\s*997/i,
    "Browser preview data found in the desktop room.");
}
