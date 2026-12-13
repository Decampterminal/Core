import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {release,machine} from "node:os";
import {deviceTarget,macInstaller,windowsInstaller,prepareDevice} from "./device-install.mjs";
import {exerciseUpgrade} from "./upgrade-smoke.mjs";
import baseline from "./upgrade-from.json" with {type:"json"};
import candidate from "../landing/releases.json" with {type:"json"};

const {platform,arch}=process;
const folder=resolve(process.argv[2]||process.env.AFTERBELL_RELEASE_DIR||"desktop/dist");
const results=resolve("desktop/dist/device-results");
await mkdir(results,{recursive:true});
const out=await mkdtemp(join(results,platform+"-"+arch+"-"));
const report={status:"blocked",platform,arch,machine:machine(),kernel:release(),
  from:baseline.version,to:candidate.version,started:new Date().toISOString(),steps:[]};
const record=(name,details)=>{
  report.steps.push({name,at:new Date().toISOString(),...details});
  console.log(name,details.version||details.name);
};
try {
  const target=deviceTarget(platform,arch);
  if(process.env.RUNNER_ENVIRONMENT==="github-hosted") throw Error("Select a dedicated physical device runner.");
  if(platform==="darwin") {
    report.os=execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim();
    report.model=execFileSync("sysctl",["-n","hw.model"],{encoding:"utf8"}).trim();
    const translated=execFileSync("sysctl",["-in","sysctl.proc_translated"],{encoding:"utf8"}).trim();
    if(translated==="1") throw Error("Use a native Node installation on this Mac.");
  } else if(process.env.PROCESSOR_ARCHITECTURE!=="AMD64" || process.env.PROCESSOR_ARCHITEW6432) {
    throw Error("A Windows x64 device running native x64 Node is required.");
  } else {
    report.model=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",
      "(Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop).Model"],{encoding:"utf8"}).trim();
  }
  const driver=platform==="darwin"?macInstaller():windowsInstaller();
  const device=await prepareDevice(folder,target,baseline,candidate,driver,record);
  report.status="failed";
  try {
    await exerciseUpgrade(device,out,record);
  } finally {
    await device.uninstall();
  }
  report.status="passed";
} catch(error) {
  report.failure=error.message.split("\n")[0].replaceAll(folder,"<installers>").slice(0,220);
  console.error(error);
  process.exitCode=1;
} finally {
  report.finished=new Date().toISOString();
  await writeFile(join(out,"result.json"),JSON.stringify(report,null,2)+"\n");
  console.log("Device check",report.status,out);
}
