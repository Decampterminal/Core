import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {lstat,mkdir,mkdtemp,rename,rm} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const run=(cmd,args)=>execFileSync(cmd,args,{encoding:"utf8",timeout:180000}).trim();
export function deviceTarget(platform,arch) {
  if(platform==="darwin" && (arch==="arm64"||arch==="x64")) return "macOS-"+arch+".zip";
  if(platform==="win32" && arch==="x64") return "Windows-x64-Setup.exe";
  throw Error("Requires a native Apple silicon Mac, Intel Mac or Windows x64 test device.");
}

export async function checkedPackage(folder,target,release) {
  const entry=release.files.find(item=>item.target===target);
  if(!entry || !/^\d+\.\d+\.\d+$/.test(release.version)) throw Error("Missing release or target");
  const name="decapm-"+release.version+"-"+target;
  const path=join(folder,name);
  const info=await lstat(path);
  assert.ok(info.isFile() && info.size===entry.size,"Unexpected installer type or size: "+name);
  const digest=createHash("sha256");
  for await(const chunk of createReadStream(path)) digest.update(chunk);
  assert.equal(digest.digest("hex"),entry.sha256,"Wrong installer checksum: "+name);
  return {path,name,sha256:entry.sha256,version:release.version};
}

async function assertAbsent(path) {
  const found=await lstat(path).catch(error=>{
    if(error.code!=="ENOENT") throw error;
  });
  assert.ok(!found,"An installation exists. Use a clean test account.");
}

export function macInstaller({dir=join(homedir(),"Applications"),systemDir="/Applications",command=run}={}) {
  const app=join(dir,"decapm.app");
  const executable=join(app,"Contents/MacOS/decapm");
  let owned;
  async function assertOwned() {
    const info=await lstat(app,{bigint:true});
    assert.ok(owned && info.isDirectory() && info.dev===owned.dev && info.ino===owned.ino,
      "Refusing to replace or remove an unrelated Mac app.");
  }
  return {
    async install(pkg,upgrade) {
      if(upgrade) await assertOwned();
      else {
        await assertAbsent(join(systemDir,"decapm.app"));
        await assertAbsent(app);
      }
      await mkdir(dir,{recursive:true});
      const stage=await mkdtemp(join(dir,".afterbell-check-"));
      const extracted=join(stage,"decapm.app");
      const backup=join(stage,"previous.app");
      let preserve=false;
      try {
        command("ditto",["-x","-k",pkg.path,stage]);
        const incoming=await lstat(extracted,{bigint:true});
        assert.ok(incoming.isDirectory());
        const plist=join(extracted,"Contents/Info.plist");
        const key=k=>command("/usr/libexec/PlistBuddy",["-c","Print :"+k,plist]);
        assert.equal(key("CFBundleIdentifier"),"app.afterbell.desktop");
        assert.equal(key("CFBundleShortVersionString"),pkg.version);
        command("codesign",["--verify","--deep","--strict",extracted]);
        if(upgrade) {
          await assertOwned();
          await rename(app,backup);
          preserve=true;
        }
        try {
          await assertAbsent(app);
          await rename(extracted,app);
          owned=incoming;
          preserve=false;
        } catch(error) {
          if(upgrade) {
            await assertAbsent(app);
            await rename(backup,app);
            preserve=false;
          }
          throw error;
        }
        await assertOwned();
        command("codesign",["--verify","--deep","--strict",app]);
        assert.equal(command("lipo",["-archs",executable]),process.arch==="x64"?"x86_64":"arm64");
        return executable;
      } finally {
        if(!preserve) await rm(stage,{recursive:true,force:true});
      }
    },
    async remove() {
      await assertOwned();
      await rm(app,{recursive:true});
      await assertAbsent(app);
      owned=null;
    }
  };
}

export function windowsInstaller() {
  const script=fileURLToPath(new URL("./windows/device-windows.ps1",import.meta.url));
  const command=(action,version,args=[])=>run("powershell.exe",["-NoProfile","-NonInteractive","-File",
    script,"-Action",action,"-Version",version,...args]);
  return {
    install(pkg,upgrade,previous) {
      command(upgrade?"Upgrade":"Install",pkg.version,["-Setup",pkg.path,"-Previous",previous]);
      return join(process.env.LOCALAPPDATA,"Programs/decapm/decapm.exe");
    },
    remove(version) {command("Remove",version);}
  };
}

export async function prepareDevice(folder,target,from,to,driver,step) {
  const number=v=>v.split(".").map(Number);
  const [a,b]=[number(from.version),number(to.version)];
  const index=a.findIndex((n,i)=>n!==b[i]);
  assert.ok(index>=0 && a[index]<b[index],"Upgrade requires two increasing versions");
  // Check both inputs before changing an installation. Check again at point of use.
  for(const release of [from,to]) {
    const {name,sha256}=await checkedPackage(folder,target,release);
    step("package",{name,sha256});
  }
  let installed=null;
  return {
    previous:from.version,current:to.version,
    async install(version,upgrade) {
      assert.equal(installed,upgrade?from.version:null,"Unexpected installation state");
      assert.ok(version===to.version || (!upgrade && version===from.version));
      const file=await checkedPackage(folder,target,version===to.version?to:from);
      const exe=await driver.install(file,upgrade,from.version);
      installed=version;
      step(upgrade?"upgrade":"install",{version,sha256:file.sha256});
      return exe;
    },
    async uninstall() {
      if(!installed) return;
      await driver.remove(installed);
      step("uninstall",{version:installed});
      installed=null;
    }
  };
}
