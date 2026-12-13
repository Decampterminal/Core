import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {readdir,writeFile,mkdir,mkdtemp,rm,copyFile,rename,unlink} from "node:fs/promises";
import {basename,join} from "node:path";
import {signingConfig,prepareSigning,notarizeMac,signWindowsApp,signWindowsSetup} from "./signing.mjs";

const run=(binary,args)=>execFileSync(binary,args,{stdio:"inherit",cwd:here});
const targets=process.argv.slice(2);
const signed=targets[0]==="--signed";
if(signed) targets.shift();
if(signed && targets.length!==1) throw Error("Select exactly one native signing target.");
if (!targets.length) throw new Error("Choose win32-x64, darwin-arm64, darwin-x64 or linux-x64.");
if(targets.some(t=>!["darwin-arm64","darwin-x64","win32-x64","linux-x64"].includes(t))) throw Error("Invalid desktop target.");
const signing=signed?prepareSigning(signingConfig(targets[0])):null;
const {here,packageApp,output:dist,version}=await import("./package-app.mjs");
const output=signed?join(dist,"signed"):dist;
await mkdir(output,{recursive:true});
for (const target of targets) {
  const stage=signed?await mkdtemp(join(output,".sign-")):output;
  try {
    await build(target,stage);
  } finally {
    if(signed) await rm(stage,{recursive:true,force:true});
  }
}

async function build(target,stage) {
  const folder=await packageApp(target,stage);
  // A published candidate can be hard-linked into the static site. Build
  // under a fresh name so a retry never truncates the last good installer.
  const root=join(stage,".assembling-"+process.pid+"-decapm-"+version);
  let artifact;
  if (target.startsWith("darwin-")) {
    const bundle=join(folder,"decapm.app");
    for (const file of ["LICENSE","LICENSES.chromium.html"]) {
      await copyFile(join(folder,file),join(bundle,"Contents","Resources",file));
    }
    artifact=root+"-macOS-"+target.split("-")[1]+".zip";
    if (signing) {
      await notarizeMac(bundle,artifact,stage,signing);
    } else if (process.platform==="darwin") {
      run("codesign",["--force","--deep","--sign","-",bundle]);
      run("codesign",["--verify","--deep","--strict",bundle]);
      run("ditto",["-c","-k","--keepParent",bundle,artifact]);
    } else {
      run("rcodesign",["sign",bundle]);
      run("python3",[join(here,"mac/zip-app.py"),bundle,artifact]);
    }
  } else if (target==="win32-x64") {
    artifact=root+"-Windows-x64-Setup.exe";
    // Match the English installer UI. Only trim Electron's
    // generated locale packs inside the new Windows distribution directory.
    const locales=join(folder,"locales");
    const kept=["en-US.pak","en-GB.pak"];
    for (const file of await readdir(locales)) {
      if (file.endsWith(".pak") && !kept.includes(file)) await unlink(join(locales,file));
    }
    // Remove only packaged files on uninstall. Never recurse into user data.
    const dirs=[],files=[];
    for (const path of await readdir(folder,{recursive:true,withFileTypes:true})) {
      const name=join(path.parentPath,path.name).slice(folder.length+1).replaceAll("/","\\");
      if (/["$\r\n]/.test(name)) throw new Error("Unexpected installer path");
      if (path.isDirectory()) dirs.push('RMDir "$INSTDIR\\'+name+'"');
      else files.push('Delete "$INSTDIR\\'+name+'"');
    }
    const uninstall=join(stage,"remove-files.nsh");
    await writeFile(uninstall,files.concat(dirs.reverse()).join("\n")+"\n");
    const prefix=process.platform==="win32"?"/":"-";
    if(signing) signWindowsApp(folder);
    run("makensis",["V2",...(signing?["DSIGNED_BUILD"]:[]),"DVERSION="+version,"DPAYLOAD="+folder,"DSETUP="+artifact,
      "DREMOVEFILES="+uninstall,"DICON="+join(here,"assets/mark.ico")].map(arg=>prefix+arg)
      .concat(join(here,"windows/setup.nsi")));
    if(signing) signWindowsSetup(artifact,stage);
  } else {
    console.log("Smoke test executable",join(folder,"decapm"));
    return;
  }
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(artifact)) hash.update(chunk);
  const name=basename(artifact).slice((".assembling-"+process.pid+"-").length);
  const sum=hash.digest("hex")+"  "+name;
  await writeFile(artifact+".sha256",sum+"\n");
  await rename(artifact,join(output,name));
  await rename(artifact+".sha256",join(output,name+".sha256"));
  console.log(sum);
}
