import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const publisher=fileURLToPath(new URL("./windows/publisher.ps1",import.meta.url));
const entitlements=fileURLToPath(new URL("./mac/entitlements.plist",import.meta.url));
const arch={"darwin-arm64":"arm64","darwin-x64":"x86_64"};

function run(cmd,args) {
  const result=spawnSync(cmd,args,{encoding:"utf8",maxBuffer:4*1024*1024});
  if(result.error) throw result.error;
  if(result.status!==0) {
    throw Error(cmd+" failed ("+(result.status??result.signal)+")\n"+result.stderr+result.stdout);
  }
  // codesign writes --display output to stderr.
  return cmd==="codesign"||cmd==="spctl"?result.stdout+result.stderr:result.stdout;
}

export function signingConfig(target,platform=process.platform,env=process.env) {
  if(target==="win32-x64") {
    if(platform!=="win32") throw Error("Sign win32-x64 on Windows with the Windows SDK.");
    if(!/^[a-f0-9]{40}$/i.test(env.WINDOWS_CERT_THUMBPRINT||"")) throw Error("Set WINDOWS_CERT_THUMBPRINT.");
    const url=URL.parse(env.WINDOWS_TIMESTAMP_URL);
    if(!url || !["http:","https:"].includes(url.protocol) || url.username || url.password)
      throw Error("Set WINDOWS_TIMESTAMP_URL to your RFC 3161 service.");
    return {target};
  }
  if(!Object.hasOwn(arch,target)) throw Error("Select one signing target: darwin-arm64, darwin-x64 or win32-x64.");
  if(platform!=="darwin") throw Error("Sign and notarize Mac packages on macOS with Xcode.");
  const team=env.APPLE_TEAM_ID,profile=env.APPLE_NOTARY_PROFILE;
  if(!/^[A-Z0-9]{10}$/.test(team||"")) throw Error("Set APPLE_TEAM_ID.");
  if(!profile?.trim() || profile.startsWith("-")) throw Error("Set APPLE_NOTARY_PROFILE to a notarytool keychain profile.");
  return {target,team,profile};
}

function windows(mode,path,exec) {
  const args=["-NoProfile","-NonInteractive","-File",publisher,"-Mode",mode];
  if(path) args.push("-Path",path);
  const result=exec("powershell.exe",args).trim();
  if(result) console.log(result);
}

export function prepareSigning(config,exec=run) {
  if(config.target==="win32-x64") {
    windows("Check",null,exec);
    return config;
  }
  const list=exec("security",["find-identity","-v","-p","codesigning"]);
  const identities=Array.from(list.matchAll(/^\s*\d+\)\s+([A-F0-9]{40})\s+"(Developer ID Application: .+ \(([A-Z0-9]{10})\))"\s*$/gm))
    .filter(match=>match[3]===config.team);
  if(identities.length!==1) throw Error("Expected one valid Developer ID Application identity for APPLE_TEAM_ID in the keychain.");
  exec("xcrun",["--find","notarytool"]);
  exec("xcrun",["--find","stapler"]);
  return {...config,identity:identities[0][1],authority:identities[0][2]};
}

export function verifyMac(app,config,exec=run) {
  const machine=exec("lipo",["-archs",join(app,"Contents/MacOS/decapm")]).trim();
  if(machine!==arch[config.target]) throw Error("Unexpected Mac architecture.");
  exec("codesign",["--verify","--deep","--strict","--verbose=2",app]);
  const detail=exec("codesign",["--display","--verbose=4",app]);
  const lines=detail.split(/\r?\n/);
  if(!lines.includes("Identifier=app.afterbell.desktop") || !lines.includes("TeamIdentifier="+config.team) ||
     !lines.includes("Authority="+config.authority) || !/^Timestamp=.+$/m.test(detail) ||
     !/\bflags=0x[0-9a-f]+\([^)]*\bruntime\b/i.test(detail))
    throw Error("Unexpected Developer ID, team, bundle ID, timestamp or hardened runtime.");
  if(exec===run) console.log("Verified",machine,config.authority,lines.find(line=>line.startsWith("Timestamp=")));
}

async function signBundle(options) {
  const {sign}=await import("@electron/osx-sign");
  await sign(options);
}

export async function notarizeMac(bundle,artifact,stage,config,exec=run,sign=signBundle) {
  // Sign nested code inside out. Electron's signer requests --timestamp on every signature.
  await sign({app:bundle,identity:config.identity,platform:"darwin",type:"distribution",
    preEmbedProvisioningProfile:false,preAutoEntitlements:false,
    optionsForFile:()=>({hardenedRuntime:true,entitlements})});
  verifyMac(bundle,config,exec);
  const upload=join(stage,"notarize.zip");
  const zip=path=>exec("ditto",["-c","-k","--sequesterRsrc","--keepParent",bundle,path]);
  zip(upload);
  const response=exec("xcrun",["notarytool","submit",upload,"--keychain-profile",config.profile,
    "--wait","--timeout","40m","--output-format","json"]);
  const {status,id}=JSON.parse(response);
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id||"")) throw Error("Invalid Apple submission ID.");
  if(exec===run) console.log("Apple notarization",id,status);
  if(status!=="Accepted") throw Error("Apple did not accept the submission. Inspect the notarytool log for "+id);
  exec("xcrun",["stapler","staple",bundle]);
  zip(artifact);
  const review=join(stage,"review");
  exec("ditto",["-x","-k",artifact,review]);
  const app=join(review,"decapm.app");
  verifyMac(app,config,exec);
  exec("xcrun",["stapler","validate",app]);
  const assessment=exec("spctl",["--assess","--type","execute","--verbose=4",app]).trim();
  if(assessment) console.log(assessment);
  return id;
}

export function signWindowsApp(folder,exec=run) {
  windows("Sign",join(folder,"decapm.exe"),exec);
}

export function signWindowsSetup(artifact,stage,exec=run) {
  windows("Sign",artifact,exec);
  const review=join(stage,"review");
  exec(process.env.SEVENZIP||"7z.exe",["x","-o"+review,artifact,"decapm.exe","Uninstall.exe"]);
  for(const exe of ["decapm.exe","Uninstall.exe"]) windows("Verify",join(review,exe),exec);
}
