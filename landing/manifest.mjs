import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {lstat,open,writeFile,rename} from "node:fs/promises";
import {join,resolve} from "node:path";
import desktop from "../desktop/package.json" with {type:"json"};

const {version}=desktop;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid desktop version.");
const folder=resolve(process.env.AFTERBELL_RELEASE_DIR||"desktop/dist");
const targets=[
  ["macOS-arm64.zip","macOS","Apple silicon","504b0304"],
  ["macOS-x64.zip","macOS","Intel","504b0304"],
  ["Windows-x64-Setup.exe","Windows","x64","4d5a"]
];
const files=[];
for (const [target,platform,cpu,magic] of targets) {
  const file=join(folder,"decapm-"+version+"-"+target);
  const stat=await lstat(file);
  if (!stat.isFile() || stat.size<1024*1024) throw Error("Expected a packaged installer "+file);
  const handle=await open(file);
  const start=Buffer.alloc(magic.length/2);
  try {await handle.read(start);} finally {await handle.close();}
  if (start.toString("hex")!==magic) throw Error("Unexpected format "+file);
  const sha=createHash("sha256");
  for await (const chunk of createReadStream(file)) sha.update(chunk);
  files.push({target,platform,cpu,size:stat.size,sha256:sha.digest("hex")});
}
const output=new URL("./releases.json",import.meta.url);
const pending=new URL("./releases.json.new",import.meta.url);
await writeFile(pending,JSON.stringify({version,files},null,2)+"\n");
await rename(pending,output);
console.log("Recorded release candidate",version,files.map(f=>f.target).join(", "));
