import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdir,mkdtemp,readdir,readFile,rename,writeFile,rm} from "node:fs/promises";
import {mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkedPackage,deviceTarget,macInstaller,prepareDevice} from "./device-install.mjs";
import baseline from "./upgrade-from.json" with {type:"json"};
import candidate from "../landing/releases.json" with {type:"json"};

const target="Windows-x64-Setup.exe";
const powershell=process.platform==="win32"?"powershell.exe":"pwsh";
if(process.platform==="win32" || !spawnSync(powershell,["-NoProfile","-Command","exit 0"]).error) {
  test("Windows refuses existing installs, stale shortcuts, failed NSIS and same-version updates",()=>{
    const result=spawnSync(powershell,["-NoProfile","-NonInteractive","-File","windows/device-windows.test.ps1"],
      {cwd:import.meta.dirname,encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/Windows installation policy passed/);
  });
}
test("each native device uses distinct baseline and current downloads",()=>{
  for(const [os,cpu,name] of [["darwin","arm64","macOS-arm64.zip"],["darwin","x64","macOS-x64.zip"],["win32","x64",target]]) {
    assert.equal(deviceTarget(os,cpu),name);
    const hashes=[baseline,candidate].map(info=>info.files.find(f=>f.target===name).sha256);
    assert.notEqual(hashes[0],hashes[1]);
    for(const hash of hashes) assert.match(hash,/^[a-f0-9]{64}$/);
  }
  assert.throws(()=>deviceTarget("linux","x64"),/native/);
  assert.throws(()=>deviceTarget("win32","arm64"),/native/);
});

async function fixtures(t) {
  const folder=await mkdtemp(join(tmpdir(),"afterbell-package-check-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  async function release(version) {
    const path=join(folder,"decapm-"+version+"-"+target);
    await writeFile(path,version);
    const sha256=createHash("sha256").update(version).digest("hex");
    return {version,files:[{target,size:version.length,sha256}],path};
  }
  const a=await release("0.6.0"),b=await release("0.6.1"),calls=[];
  const driver={
    install(file,update){calls.push([update?"upgrade":"install",file.version]);return "executable";},
    remove(version){calls.push(["remove",version]);}
  };
  return {folder,a,b,calls,driver,device:()=>prepareDevice(folder,target,a,b,driver,()=>{})};
}
test("a missing or altered baseline prevents even a clean installation",async t=>{
  const f=await fixtures(t);
  await writeFile(f.a.path,"0.6.9");
  await assert.rejects(f.device(),/checksum/);
  await rm(f.a.path);
  await assert.rejects(f.device(),/ENOENT/);
  assert.deepEqual(f.calls,[]);
});
test("wrong sizes, same-version upgrades and downgrades are blocked",async t=>{
  const {folder,a,b,driver}=await fixtures(t);
  for(const to of [b,a]) await assert.rejects(prepareDevice(folder,target,b,to,driver,()=>{}),/increasing/);
  await writeFile(b.path,"wrong size");
  await assert.rejects(checkedPackage(folder,target,b),/size/);
});
test("clean install and upgrade are distinct and only the active test installation can be removed",async t=>{
  const f=await fixtures(t),device=await f.device();
  await device.uninstall();
  await assert.rejects(device.install(device.current,true),/state/);
  await device.install(device.current,false);
  await device.uninstall();
  await device.install(device.previous,false);
  await assert.rejects(device.install(device.current,false),/state/);
  await device.install(device.current,true);
  await device.uninstall();
  await device.uninstall();
  assert.deepEqual(f.calls,[["install","0.6.1"],["remove","0.6.1"],["install","0.6.0"],
    ["upgrade","0.6.1"],["remove","0.6.1"]]);
});
test("replacement after preflight cannot reach the installer",async t=>{
  const f=await fixtures(t),device=await f.device();
  await device.install(device.previous,false);
  await writeFile(f.b.path,"0.6.0");
  await assert.rejects(device.install(device.current,true),/checksum/);
  await device.uninstall();
  assert.deepEqual(f.calls,[["install","0.6.0"],["remove","0.6.0"]]);
});
test("a failed installer cannot turn into a successful upgrade",async t=>{
  const f=await fixtures(t),device=await f.device();
  f.driver.install=()=>{throw Error("NSIS failed");};
  await assert.rejects(device.install(device.previous,false),/NSIS failed/);
  await assert.rejects(device.install(device.current,true),/state/);
  await device.uninstall();
  assert.deepEqual(f.calls,[]);
});

test("Mac app replacement validates staging first and never removes an unrelated app",async t=>{
  const {folder,a,b}=await fixtures(t);
  const dir=join(folder,"My Applications"),app=join(dir,"decapm.app");
  let version,invalid=false;
  const driver=macInstaller({dir,systemDir:folder,command:(cmd,args)=>{
    if(cmd==="ditto"){
      version=args[2]===a.path?a.version:b.version;
      const root=join(args[3],"decapm.app");
      mkdirSync(root);
      writeFileSync(join(root,"version"),version);
    }
    if(cmd==="codesign" && invalid) throw Error("Invalid seal");
    if(cmd.endsWith("PlistBuddy")) return args[1].includes("Identifier")?"app.afterbell.desktop":version;
    if(cmd==="lipo") return process.arch==="x64"?"x86_64":"arm64";
  }});
  await driver.install(a,false);
  await assert.rejects(driver.install(b,false),/existing|exists/i);
  invalid=true;
  await assert.rejects(driver.install(b,true),/Invalid seal/);
  assert.equal(await readFile(join(app,"version"),"utf8"),a.version);
  invalid=false;
  await driver.install(b,true);
  assert.equal(await readFile(join(app,"version"),"utf8"),b.version);
  assert.deepEqual(await readdir(dir),["decapm.app"]);
  await driver.remove();
  await driver.install(a,false);
  await rename(app,join(dir,"original.app"));
  await mkdir(app);
  await writeFile(join(app,"sentinel"),"untouched");
  await assert.rejects(driver.remove(),/unrelated/);
  await assert.rejects(driver.install(b,true),/unrelated/);
  assert.equal(await readFile(join(app,"sentinel"),"utf8"),"untouched");
});
