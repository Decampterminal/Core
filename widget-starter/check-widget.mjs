// Bundled into the downloadable kit from the same validator the app uses.
import {open} from "node:fs/promises";
import {decodeWidget,maxBytes,newer} from "../previews/widget-format.js";

async function readManifest(path) {
  const file=await open(path,"r");
  try {
    const stat=await file.stat();
    if (!stat.isFile() || stat.size>maxBytes) throw Error("Choose a regular file up to 16 KiB.");
    return decodeWidget(await file.readFile());
  } finally {await file.close();}
}

try {
  const [path="widget.json",prior,...extra]=process.argv.slice(2);
  if (extra.length) throw Error("Usage: node check-widget.mjs [widget.json] [previous.json]");
  const next=await readManifest(path);
  if (prior) {
    const installed=await readManifest(prior);
    if (next.id!==installed.id) throw Error("Keep the widget ID unchanged for updates.");
    if (!newer(next.version,installed.version)) throw Error("Increase the version above "+installed.version+".");
  }
  console.log(next.id+" v"+next.version+" · "+next.blocks.length+" blocks · OK");
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
