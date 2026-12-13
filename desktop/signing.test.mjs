import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {signingConfig,prepareSigning,notarizeMac,signWindowsApp,signWindowsSetup,verifyMac} from "./signing.mjs";

const team="ABC12DE345",profile="release profile",thumb="A".repeat(40);
const apple={APPLE_TEAM_ID:team,APPLE_NOTARY_PROFILE:profile};
const windows={WINDOWS_CERT_THUMBPRINT:thumb,WINDOWS_TIMESTAMP_URL:"https://tsa.example.test/rfc3161"};
const authority="Developer ID Application: Example ("+team+")";
const listing='  1) '+thumb+' "'+authority+'"\n     1 valid identities found\n';
const codesign=["Identifier=app.afterbell.desktop","CodeDirectory v=20500 flags=0x10000(runtime) hashes=123",
  "TeamIdentifier="+team,"Authority="+authority,"Timestamp=Dec 13, 2026"].join("\n");
const id="0f9e98dc-a351-40f3-89a5-bca5223590ee";
const mac=signingConfig("darwin-arm64","darwin",apple);
const bundle="Build folder/decapm.app",zip="stage/final.zip";
const stage="stage";

test("signed mode requires the matching OS and one supported target",()=>{
  for(const [target,platform] of [["darwin-arm64","win32"],["darwin-x64","linux"],["win32-x64","darwin"],
      ["win32-x64","linux"],["linux-x64","linux"],["","darwin"]]) {
    assert.throws(()=>signingConfig(target,platform,{...apple,...windows}));
  }
  for(const args of [[],["darwin-x64","win32-x64"]]) {
    const result=spawnSync(process.execPath,["build.mjs","--signed",...args],
      {cwd:import.meta.dirname,encoding:"utf8"});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/exactly one native signing target/);
  }
});

test("no default signing identity, Apple credentials or timestamp service",()=>{
  for(const env of [{},{...apple,APPLE_TEAM_ID:"wrong"},{...apple,APPLE_NOTARY_PROFILE:"  "},
    {...apple,APPLE_NOTARY_PROFILE:"--password"}]) assert.throws(()=>signingConfig("darwin-x64","darwin",env));
  for(const env of [{},{...windows,WINDOWS_CERT_THUMBPRINT:"123"},{...windows,WINDOWS_TIMESTAMP_URL:"file:///tmp/time"},
    {...windows,WINDOWS_TIMESTAMP_URL:"https://name:password@tsa.example.test/"}])
    assert.throws(()=>signingConfig("win32-x64","win32",env));
});

test("only one valid Developer ID Application identity for the configured team is eligible",()=>{
  for(const bad of ["",listing.replace("Application","Installer"),listing.replace(team,"OTHERID123"),listing+listing])
    assert.throws(()=>prepareSigning(mac,()=>bad),/valid Developer ID/);
  const config=prepareSigning(mac,()=>listing);
  assert.equal(config.identity,thumb);
  assert.equal(config.authority,authority);
});

function fixture({status="Accepted",submission=id,fail="",cpu="arm64",details=codesign}={}) {
  const calls=[];
  const exec=(tool,args)=>{
    calls.push([tool,...args]);
    if(fail && args[0]!=="--find" && [tool,...args].includes(fail)) throw Error("failed "+fail);
    if(tool==="security") return listing;
    if(tool==="lipo") return cpu+"\n";
    if(tool==="codesign" && args[0]==="--display") return details;
    if(args[0]==="notarytool") return JSON.stringify({status,id:submission});
    return "";
  };
  const config=prepareSigning(mac,exec);
  const build=()=>notarizeMac(bundle,zip,stage,config,exec,async options=>{
    assert.equal(options.identity,thumb);
    assert.equal(options.optionsForFile().hardenedRuntime,true);
    const plist=readFileSync(options.optionsForFile().entitlements,"utf8");
    assert.deepEqual(plist.match(/<key>.*?<\/key>/g),["<key>com.apple.security.cs.allow-jit</key>"]);
    calls.push(["sign",options.app]);
  });
  return {exec,calls,config,build};
}

test("Mac signs, submits a temporary ZIP and checks the actual re-zipped, stapled application",async()=>{
  const {build,calls}=fixture();
  assert.equal(await build(),id);
  const stages=calls.filter(([tool])=>["sign","ditto","xcrun","spctl"].includes(tool)).slice(2);
  const upload=join(stage,"notarize.zip"),review=join(stage,"review"),app=join(review,"decapm.app");
  assert.deepEqual(stages,[
    ["sign",bundle],["ditto","-c","-k","--sequesterRsrc","--keepParent",bundle,upload],
    ["xcrun","notarytool","submit",upload,"--keychain-profile",profile,"--wait","--timeout","40m","--output-format","json"],
    ["xcrun","stapler","staple",bundle],["ditto","-c","-k","--sequesterRsrc","--keepParent",bundle,zip],
    ["ditto","-x","-k",zip,review],["xcrun","stapler","validate",app],
    ["spctl","--assess","--type","execute","--verbose=4",app]
  ]);
  assert.deepEqual(calls.filter(c=>c[1]==="--verify").map(c=>c.at(-1)),[bundle,app]);
});

test("Apple rejection, pending status or missing submission ID cannot produce a final ZIP",async()=>{
  for(const overrides of [{status:"Invalid"},{status:"In Progress"},{status:"Rejected"},{submission:""}]) {
    const {build,calls}=fixture(overrides);
    await assert.rejects(build(),/Apple|accept/);
    assert.ok(!calls.some(c=>c.includes("staple")||c.includes(zip)));
  }
});

test("wrong Mac identity, ad hoc signature, missing runtime, wrong architecture or missing timestamp fail",()=>{
  for(const line of codesign.split("\n")) {
    const {config,exec}=fixture({details:codesign.replace(line,"Signature=adhoc")});
    assert.throws(()=>verifyMac(bundle,config,exec),/Developer ID/);
  }
  const {config,exec}=fixture({cpu:"x86_64"});
  assert.throws(()=>verifyMac(bundle,config,exec),/architecture/);
  verifyMac(bundle,{...config,target:"darwin-x64"},exec);
});

test("every native Mac verification and ticket error aborts packaging",async()=>{
  for(const fail of ["--verify","notarytool","staple","validate","spctl"]) {
    await assert.rejects(fixture({fail}).build(),new RegExp("failed "+fail));
  }
});

test("Windows checks the certificate first and verifies both executables from the signed installer",()=>{
  const calls=[];
  const exec=(tool,args)=>{calls.push([tool,...args]);return "";};
  prepareSigning(signingConfig("win32-x64","win32",windows),exec);
  signWindowsApp("payload",exec);
  signWindowsSetup("setup.exe",stage,exec);
  assert.deepEqual(calls.map(c=>c[0]==="powershell.exe"?c.slice(c.indexOf("-Mode")+1):c.slice(1)),[
    ["Check"],["Sign","-Path",join("payload","decapm.exe")],["Sign","-Path","setup.exe"],
    ["x","-o"+join(stage,"review"),"setup.exe","decapm.exe","Uninstall.exe"],
    ["Verify","-Path",join(stage,"review","decapm.exe")],["Verify","-Path",join(stage,"review","Uninstall.exe")]
  ]);
  const nsi=readFileSync(new URL("./windows/setup.nsi",import.meta.url),"utf8");
  assert.match(nsi,/!ifdef SIGNED_BUILD[^]*!uninstfinalize .*publisher\.ps1.*-Mode Sign -Path "%1"' = 0\s+!endif/);
});

test("an invalid extracted Windows executable is fatal",()=>{
  for(const exe of ["decapm.exe","Uninstall.exe"]) {
    assert.throws(()=>signWindowsSetup("setup.exe",stage,(cmd,args)=>{
      if(args.includes("Verify") && args.at(-1).endsWith(exe)) throw Error("Untrusted publisher");
      return "";
    }),/Untrusted publisher/);
  }
});

const powershell=process.platform==="win32"?"powershell.exe":"pwsh";
if(process.platform==="win32" || !spawnSync(powershell,["-NoProfile","-Command","exit 0"]).error) {
  test("PowerShell rejects an untrusted publisher, invalid timestamp, missing keys and SDK warnings",()=>{
    const result=spawnSync(powershell,["-NoProfile","-NonInteractive","-File","windows/publisher.test.ps1"],
      {cwd:import.meta.dirname,encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/PowerShell publisher policy passed/);
  });
}
