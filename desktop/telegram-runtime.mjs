import {build} from "esbuild";
import {createHash} from "node:crypto";
import {copyFile,mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {extract} from "tar";

const base=fileURLToPath(new URL(".",import.meta.url));
export async function stageTelegram(target,out) {
  await mkdir(out,{recursive:true});
  const [platform]=target.split("-");
  const filename={win32:"tdjson.dll",darwin:"libtdjson.dylib",linux:"libtdjson.so"}[platform];
  const pkg="@prebuilt-tdlib/"+target+(platform==="linux"?"-glibc":"");
  const modules=join(base,"node_modules");
  // Cross-platform builds need the target binary, not the host's optional dependency.
  const lock=JSON.parse(await readFile(join(base,"package-lock.json"),"utf8"));
  const entry=lock.packages["node_modules/"+pkg];
  if(!entry || !entry.resolved.startsWith("https://registry.npmjs.org/")) throw Error("Missing TDLib lock entry");
  const local=join(modules,pkg);
  try {
    await copyFile(join(local,filename),join(out,filename));
    await copyFile(join(local,"LICENSE"),join(out,"LICENSE"));
  } catch(e) {
    if(e.code!=="ENOENT") throw e;
    const response=await fetch(entry.resolved,{signal:AbortSignal.timeout(120000)});
    if(!response.ok) throw Error("TDLib download failed");
    const bytes=new Uint8Array(await response.arrayBuffer());
    if("sha512-"+createHash("sha512").update(bytes).digest("base64")!==entry.integrity)
      throw Error("TDLib integrity mismatch");
    const file=join(out,"tdlib.tgz");
    await writeFile(file,bytes);
    try {await extract({file,cwd:out,strip:1,strict:true},["package/"+filename,"package/LICENSE"]);}
    finally {await rm(file);}
  }
  const addon=platform==="linux"?"tdl.glibc.node":"tdl.node";
  await copyFile(join(modules,"tdl/prebuilds",target,addon),join(out,"tdl.node"));
  await copyFile(join(modules,"tdl/LICENSE"),join(out,"tdl-LICENSE"));
  await build({entryPoints:[join(modules,"tdl/dist/index.js")],platform:"node",format:"cjs",
    bundle:true,outfile:join(out,"client.cjs"),plugins:[{
      name:"desktop-tdlib",
      setup(builder) {
        builder.onResolve({filter:/^(debug|node-gyp-build)$/},({path})=>({path,namespace:"desktop"}));
        builder.onLoad({filter:/.*/,namespace:"desktop"},({path})=>({
          contents:path==="debug"?"module.exports=()=>()=>{}":
            'module.exports=()=>require(require("node:path").join(__dirname,"tdl.node"))'
        }));
      }
    }]});
}
