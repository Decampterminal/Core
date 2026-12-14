import {stageTelegram} from "./telegram-runtime.mjs";
import {packager} from "@electron/packager";
import plist from "plist";
import {listPackage,extractFile,getRawHeader} from "@electron/asar";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {mkdtemp,copyFile,readFile,writeFile,rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {checkDesktopRoom} from "./room-check.mjs";

export const here=fileURLToPath(new URL(".",import.meta.url));
export const version=JSON.parse(readFileSync(join(here,"package.json"))).version;
export const output=resolve(process.env.DESKTOP_OUT || join(here,"dist"));
const electronVersion="45.7.0";
const sha256={
  "darwin-arm64":"6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3",
  "darwin-x64":"1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091",
  "linux-x64":"12d485d751fd7b301898d7186704f8826e639d9d246be12edc7f3bb0090e768d",
  "win32-x64":"911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82"
};

export async function packageApp(target,out=output) {
  assert.ok(Object.hasOwn(sha256,target),"Unsupported desktop target");
  const [platform,arch]=target.split("-");
  const electronZipDir=process.env.ELECTRON_ZIP_DIR;
  if (electronZipDir) {
    const zip=await readFile(join(electronZipDir,"electron-v"+electronVersion+"-"+target+".zip"));
    assert.equal(createHash("sha256").update(zip).digest("hex"),sha256[target]);
  }
  const html=join(here,"room.html");
  const room=await readFile(html,"utf8");
  checkDesktopRoom(room,version);
  const dir=await mkdtemp(join(tmpdir(),"afterbell-stage-"));
  const native=await mkdtemp(join(tmpdir(),"decapm-native-"));
  try {
    await stageTelegram(target,join(native,"telegram"));
    await writeFile(join(dir,"package.json"),JSON.stringify({
      name:"decapm",productName:"decapm",main:"main.cjs",version
    }));
    const runtime=["main.cjs","market.cjs","connection.cjs","connection-store.cjs","rpc.cjs","network.json","pools.json",
      "policy.cjs","chart-frame.cjs","workspace-menu.cjs","telegram.cjs","preload.cjs"];
    for (const src of runtime) await copyFile(join(here,src),join(dir,src));
    await copyFile(html,join(dir,"room.html"));
    const [folder]=await packager({
      extraResource:[join(native,"telegram")],
      dir,name:"decapm",out,platform,arch,overwrite:true,asar:true,prune:false,
      icon:platform==="linux"?undefined:join(here,"assets/mark"),
      electronVersion,electronZipDir,appVersion:version,appBundleId:"app.afterbell.desktop",
      extendInfo:{CFBundleDevelopmentRegion:"en",CFBundleLocalizations:["en"]},
      appCategoryType:"public.app-category.finance",darwinDarkModeSupport:true,
      win32metadata:{CompanyName:"decapm",FileDescription:"decapm Trading Room",ProductName:"decapm"}
    });
    const resources=platform==="darwin"?join(folder,"decapm.app/Contents/Resources"):join(folder,"resources");
    const asar=join(resources,"app.asar");
    // On Windows, packager resolves the Mac integrity key with POSIX path rules
    // and includes the temporary Windows path. Validate the existing seal before
    // normalizing its key, while the bundle is still unsigned.
    if (platform==="darwin" && process.platform==="win32") {
      const path=join(resources,"..","Info.plist");
      const info=plist.parse(await readFile(path,"utf8"));
      const entries=Object.entries(info.ElectronAsarIntegrity);
      assert.equal(entries.length,1);
      const [[key,seal]]=entries;
      assert.match(key.replaceAll("\\","/"),/(^|\/)Resources\/app\.asar$/);
      const hash=createHash("sha256").update(getRawHeader(asar).headerString).digest("hex");
      assert.deepEqual(seal,{algorithm:"SHA256",hash});
      info.ElectronAsarIntegrity={"Resources/app.asar":seal};
      await writeFile(path,plist.build(info));
    }
    assert.deepEqual(listPackage(asar).map(f=>f.slice(1)).sort(),[...runtime,"package.json","room.html"].sort());
    assert.deepEqual(extractFile(asar,"room.html"),await readFile(html));
    return folder;
  } finally {await rm(native,{force:true,recursive:true});await rm(dir,{force:true,recursive:true});}
}
