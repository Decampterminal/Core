import {Script} from "node:vm";
import {build} from "esbuild";
import {copyFile,mkdir,readFile,writeFile} from "node:fs/promises";
import {checkDesktopRoom} from "../desktop/room-check.mjs";
const text = path => readFile(path,"utf8");
// The desk serves native ES modules. The downloadable room bundles the same
// pinned npm dependency and has no external script or font requests.
const chartLicenses=["previews/lightweight-charts-NOTICE.txt","node_modules/lightweight-charts/LICENSE","previews/fancy-canvas-LICENSE.txt"];
await mkdir("frontend/vendor",{recursive:true});
await copyFile("node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs","frontend/vendor/lightweight-charts.js");
await writeFile("frontend/vendor/lightweight-charts-LICENSE.txt",(await Promise.all(chartLicenses.map(text))).join("\n"));
const base64=(await readFile("frontend/fonts/roboto-latin.woff2")).toString("base64");
const css=(await text("frontend/fonts/roboto.css")).replace("./roboto-latin.woff2","data:font/woff2;base64,"+base64);
const uiCss = await text("frontend/ui.css");
const widgetCss = await text("previews/widgets.css");
const connectionCss = await text("frontend/connection-control.css")+await text("previews/connection.css");
const workspaceCss = await text("previews/telegram.css")+await text("previews/workspace.css")+await text("previews/series.css");
const licenses=await Promise.all([...chartLicenses,"node_modules/sql.js/LICENSE","frontend/tickers/README.md","previews/widget-logos/README.md","frontend/fonts/OFL.txt", "node_modules/bs58/LICENSE", "node_modules/base-x/LICENSE.md", "node_modules/@wallet-standard/app/LICENSE","node_modules/@noble/ed25519/LICENSE","node_modules/@noble/curves/LICENSE","node_modules/@noble/hashes/LICENSE"].map(text));
const version=JSON.parse(await text("desktop/package.json")).version;
for (const file of ["nav-mark.svg","favicon-48.png","favicon.ico"]) await copyFile("desktop/assets/"+file,"frontend/"+file);
const mark="data:image/svg+xml;base64,"+(await readFile("desktop/assets/nav-mark.svg")).toString("base64");
const favicon="data:image/png;base64,"+(await readFile("desktop/assets/favicon-48.png")).toString("base64");
async function room(desktop) {
const {outputFiles,metafile} = await build({entryPoints:["previews/room.js"],bundle:true,write:false,format:"iife",metafile:true,
  define:{__DESKTOP__:String(desktop),__ROOM_PREVIEW__:String(!desktop)},
  target:"es2022",loader:{".wasm":"binary",".txt":"text",".png":"dataurl",".svg":"dataurl"},conditions:["production"],minify:true});
let script = outputFiles[0].text;
for (const file of ["jup.png","pyth.png","bonk.jpg"]) {
  const data = (await readFile("frontend/tickers/"+file)).toString("base64");
  const type = file.endsWith(".jpg") ? "jpeg" : "png";
  script = script.replaceAll("./tickers/"+file, "data:image/"+type+";base64,"+data);
}
const page=(await text("previews/one-room.html"))
  .replaceAll("../desktop/assets/nav-mark.svg",mark)
  .replaceAll("../desktop/assets/favicon-48.png",favicon)
  .replace('<span>Chat backup</span><span id="app-version"></span>',desktop
    ?`<span>Chat backup</span><span id="app-version">decapm ${version}  ↗</span>`
    :'<span>Backup preview</span><span id="count"></span>')
  .replace('</head>',desktop?'</head>':'<style>'+await text('previews/room-demo.css')+'</style></head>')
  .replace('<link rel="stylesheet" href="../frontend/fonts/roboto.css">',()=>'<style>'+css+'</style>')
  .replace('<link rel="stylesheet" href="../frontend/ui.css">',()=>'<style>'+uiCss+'</style>')
  .replace('<link rel="stylesheet" href="./widgets.css">',()=>'<style>'+widgetCss+'</style>')
  .replace('<link rel="stylesheet" href="./connection.css">',()=>'<style>'+connectionCss+'</style>')
  .replace('<link rel="stylesheet" href="./workspace.css">',()=>'<style>'+workspaceCss+'</style>')
  .replace('</body>',()=>'<template id="licenses">'+licenses.join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template>\n</body>')
  .replace('<script type="module" src="./room.js"></script>',()=>'<script>'+script+'</script>');
new Script(page.match(/<script>([\s\S]*?)<\/script>/)[1],{filename:"room.html"});
if (desktop) {
  for (const output of Object.values(metafile.outputs)) {
    if (output.inputs["previews/room-demo.js"]?.bytesInOutput) throw Error("Browser demo leaked into desktop build.");
  }
  checkDesktopRoom(page,version);
}
await writeFile(desktop?"desktop/room.html":"frontend/room.html",page);
}
await room(false);
await room(true);
