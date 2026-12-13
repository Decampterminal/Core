import {build} from "esbuild";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createReadStream} from "node:fs";
import {copyFile,link,lstat,mkdir,mkdtemp,readFile,rename,rm,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {resolve,join} from "node:path";
import {catalog} from "./site/src/catalog.mjs";
import release from "./releases.json" with {type:"json"};
import desktop from "../desktop/package.json" with {type:"json"};
import network from "../desktop/network.json" with {type:"json"};
import {validateWidget,newer} from "../previews/widget-format.js";
import next from "./site/src/templates/seoul-next.json" with {type:"json"};
import {header,footer,pages,escapeHTML} from "./site/src/pages.mjs";
import {searchEntries} from "./site/src/docs.mjs";

const here=fileURLToPath(new URL(".",import.meta.url));
const root=resolve(here,"..");
const dist=join(here,"dist");
const releaseDir=resolve(process.env.AFTERBELL_RELEASE_DIR||join(root,"desktop/dist"));
const production=process.argv.includes("--production");
const strict=production||process.argv.includes("--release");
const text=f=>readFile(join(root,f),"utf8");
const write=(f,data)=>writeFile(join(out,f),data);
const cp=(f,dest)=>copyFile(join(root,f),join(out,dest));
const uri=(file,type)=>readFile(join(out,file)).then(bytes=>"data:"+type+";base64,"+bytes.toString("base64"));

if (release.version!==desktop.version || !/^\d+\.\d+\.\d+$/.test(release.version)) throw Error("Update landing/releases.json for this desktop build.");
const targets=["macOS-arm64.zip","macOS-x64.zip","Windows-x64-Setup.exe"];
if (release.files.length!==targets.length || !release.files.every((f,i)=>f.target===targets[i] &&
    Number.isSafeInteger(f.size) && f.size>0 && /^[0-9a-f]{64}$/.test(f.sha256))) throw Error("Invalid release manifest.");
async function checksum(path,file) {
  const info=await lstat(path).catch(e=>{if(e.code!=="ENOENT")throw e;});
  if(!info) return false;
  if(!info.isFile()) throw Error("Expected a regular installer "+path);
  const sha=createHash("sha256");
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  if (info.size!==file.size || sha.digest("hex")!==file.sha256) throw Error("Mismatched installer "+path);
  return true;
}
const staging=await mkdtemp(join(here,".stage-"));
const out=join(staging,"dist");
let retain=false;
try {
for(const dir of ["assets","templates","tickers"]) await mkdir(join(out,dir),{recursive:true});
for (const file of release.files) {
  file.file="decapm-"+release.version+"-"+file.target;
  if (!/^decapm-[\w.-]+$/.test(file.file)) throw Error("Invalid installer name.");
  const src=join(releaseDir,file.file),dest=join(out,file.file);
  file.available=await checksum(src,file);
  if(!file.available) {
    if(strict) throw Error("Missing installer "+src);
    console.warn("Local preview omits missing installer "+file.file);
    continue;
  }
  // Staging starts empty, so a superseded installer cannot survive the build.
  try {await link(src,dest);}
  catch(error) {
    if(!["EXDEV","EPERM","ENOTSUP","EMLINK"].includes(error.code)) throw error;
    await copyFile(src,dest);
    if (!await checksum(dest,file)) throw Error("Copy failed "+dest);
  }
}
await write("releases.json",JSON.stringify({version:release.version,channel:"candidate",
  files:release.files.filter(f=>f.available)},null,2)+"\n");
await cp("landing/site/src/headers.txt","_headers");
await write("SHA256SUMS.txt",release.files.map(f=>f.sha256+"  "+f.file+"\n").join(""));
const required=["prompt.txt","widget.schema.json"];
for (const name of required) await cp("widget-starter/"+name,"templates/"+name);
const slugs=new Set(),ids=new Set();
for (const entry of catalog) {
  validateWidget(entry.widget);
  if (!/^[a-z0-9-]+$/.test(entry.slug) || slugs.has(entry.slug) || ids.has(entry.widget.id)) {
    throw Error("Invalid or duplicate template "+entry.slug);
  }
  slugs.add(entry.slug);
  ids.add(entry.widget.id);
  await write("templates/"+entry.slug+".json",JSON.stringify(entry.widget,null,2)+"\n");
}
const current=catalog.find(c=>c.slug==="seoul").widget;
validateWidget(next);
if (next.id!==current.id || !newer(next.version,current.version)) throw Error("Invalid example update");
await cp("widget-starter/README.md","templates/README.md");
await build({entryPoints:[join(root,"widget-starter/check-widget.mjs")],platform:"node",target:"node22",
  bundle:true,format:"esm",outfile:join(out,"templates/check-widget.mjs")});
execFileSync(process.env.PYTHON||(process.platform==="win32"?"python":"python3"),[join(here,"site/src/kit.py"),
  ...catalog.map(c=>c.slug)],{cwd:join(out,"templates")});

const artwork={"salute-candle.webp":"image/webp","footer-horizon.webp":"image/webp",
  "gauntlet.png":"image/png","instrument-serif-italic.woff2":"font/woff2",
  "ink.svg":"image/svg+xml","nav-mark.svg":"image/svg+xml","armillary.webp":"image/webp"};
const assets={...artwork,"roboto-latin.woff2":"font/woff2","favicon-48.png":"image/png"};
for (const file of Object.keys(artwork)) await cp("landing/site/src/assets/"+file,"assets/"+file);
await cp("frontend/fonts/roboto-latin.woff2","assets/roboto-latin.woff2");
for (const file of ["favicon.ico","apple-touch-icon.png"]) await cp("desktop/assets/"+file,file);
for (const size of [16,32,48,192,512]) {
  const file="favicon-"+size+".png";
  await cp("desktop/assets/"+file,"assets/"+file);
}
await write("site.webmanifest",JSON.stringify({name:"decapm",short_name:"decapm",lang:"en",
  display:"browser",start_url:"./",theme_color:"#000000",background_color:"#000000",
  icons:[192,512].map(size=>({src:"./assets/favicon-"+size+".png",sizes:size+"x"+size,type:"image/png"}))
},null,2)+"\n");
const tickers=["jup.png","bonk.jpg","pyth.png"];
for (const file of tickers) await cp("frontend/tickers/"+file,"tickers/"+file);
const licenses=await Promise.all(["frontend/vendor/lightweight-charts-LICENSE.txt","frontend/fonts/OFL.txt",
  "landing/site/src/assets/InstrumentSerif-OFL.txt","frontend/tickers/README.md"].map(text));
await write("assets/NOTICE.txt",licenses.join("\n"));
const css=(await text("frontend/fonts/roboto.css")).replace("./roboto-latin.woff2","./assets/roboto-latin.woff2")+
  await text("frontend/ui.css")+await text("previews/widgets.css")+
  await text("frontend/connection-control.css")+await text("landing/site/src/site.css");
const {outputFiles}=await build({entryPoints:[join(here,"site/src/site.js")],write:false,format:"iife",
  define:{DOC_ENTRIES:JSON.stringify(searchEntries())},
  bundle:true,minify:true,target:"es2022",conditions:["production"],loader:{".txt":"text"}});
const js=outputFiles[0].text;
await write("site.css",css);
await write("site.js",js);
const contents=pages(release);
const tabIcon='<link rel="icon" type="image/png" sizes="48x48" href="./assets/favicon-48.png">';
const siteIcons=[
  '<link rel="icon" href="./favicon.ico" sizes="16x16 24x24 32x32 48x48">',
  tabIcon,
  '<link rel="icon" type="image/png" sizes="32x32" href="./assets/favicon-32.png">',
  '<link rel="icon" type="image/png" sizes="16x16" href="./assets/favicon-16.png">',
  '<link rel="apple-touch-icon" sizes="180x180" href="./apple-touch-icon.png">',
  '<link rel="manifest" href="./site.webmanifest">'
].join("\n  ");
function documentFor([id,title,description],main,style,script,canonical=false,icons=siteIcons) {
  const url=new URL(id==="index"?"/":"/"+id+".html",network.origin);
  const meta=canonical?'\n  <link rel="canonical" href="'+escapeHTML(url.href)+'">\n  <meta property="og:url" content="'+escapeHTML(url.href)+'">':"";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="${id==="index"?"#0a1134":"#000000"}">
  <meta name="description" content="${escapeHTML(description)}">
  <title>${escapeHTML(title)}</title>${meta}
  ${icons}
  ${style}
</head>
<body${id==="index"?' class="home"':""}>
  ${header(id)}
  <main id="content" tabindex="-1">${main}</main>
  ${footer}
  <div class="toast" aria-live="polite" id="notice" hidden></div>
  <div id="manual-copy" class="toast" hidden>
    <div class="action-row"><label for="clipboard">Copy selected text</label><button type="button">Done</button></div>
    <textarea id="clipboard" readonly rows="4"></textarea>
  </div>
  ${script}
</body></html>\n`;
}
function section([id,title,,markup],hidden=false) {
  return `<div data-route="${id}" data-title="${escapeHTML(title)}"${hidden?" hidden":""}>${markup}</div>`;
}
for (const page of contents) {
  await write(page[0]+".html",documentFor(page,section(page),
    '<link rel="stylesheet" href="./site.css">','<script src="./site.js"></script>',production));
}

// One-file review copy with embedded JSON downloads and the same page content.
// Installers are resolved alongside the HTML, exactly as in the static build.
let portable=documentFor(contents[0],contents.map((page,i)=>section(page,i!==0)).join(""),
  "<style>"+css+"</style>",'<template id="credits">'+escapeHTML(licenses.join("\n"))+'</template><script>'+js+"</script>",false,tabIcon);
for (const [asset,type] of Object.entries(assets)) {
  portable=portable.replaceAll("./assets/"+asset,await uri("assets/"+asset,type));
}
for (const file of tickers) {
  portable=portable.replaceAll("./tickers/"+file,await uri("tickers/"+file,file.endsWith("png")?"image/png":"image/jpeg"));
}
for (const file of [...required,...catalog.map(c=>c.slug+".json"),"decapm-widget-kit.zip","decapm-widget-example.zip","SHA256SUMS.txt"]) {
  const path=file==="SHA256SUMS.txt"?file:"templates/"+file;
  const type=file.endsWith(".zip")?"application/zip":file.endsWith(".json")?"application/json":"text/plain";
  portable=portable.replaceAll('href="./'+path+'" download','href="'+await uri(path,type)+'" download="'+file+'"');
}
await writeFile(join(staging,"preview.html"),portable);
// Keep the last usable site on an interrupted build or an invalid installer.
const old=join(staging,"previous");
let moved=false,installed=false;
try {
  try {await rename(dist,old);moved=true;} catch (e) {if(e.code!=="ENOENT")throw e;}
  await rename(out,dist);
  installed=true;
  await rename(join(staging,"preview.html"),join(here,"preview.html"));
} catch(error) {
  retain=true;
  if(installed) await rename(dist,out);
  if(moved) await rename(old,dist);
  retain=false;
  throw error;
}
console.log(`decapm ${release.version}: ${contents.length} pages, ${catalog.length} widgets, ${release.files.filter(f=>f.available).length} installers`);
} finally {
  if (!retain) await rm(staging,{recursive:true,force:true});
}
