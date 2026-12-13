// Run against the production site already built by check:all. Invoking the
// check:ui pre-hook here would replace it with the development build.
import {spawnSync} from "node:child_process";
import {globSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {join,relative} from "node:path";
import {run} from "node:test";
import {fileURLToPath} from "node:url";
import desktop from "../desktop/package.json" with {type:"json"};

// Floors guard against missing test files and conditional PowerShell tests.
// New cases count automatically and must pass too.
const suites=[
  ["desktop",61,"desktop/*.test.mjs"],
  ["operations",17,"ops/operations.test.mjs"],
  ["site",2,"ops/site.test.mjs"],
  ["staging",1,"landing/staging.test.mjs"],
  ["solana",3,"tests/solana-mainnet.mjs"],
  ["chat",53,"chat-core/tests/*.test.js"],
  ["chat-batch",3,"tests/chat-batch.mjs"],
  ["protocol",112,"protocol/tests/*.test.mjs"],
  ["ui",169]
];

mkdirSync("test-results",{recursive:true});
const dir=mkdtempSync("test-results/all-");
const report={version:desktop.version,started:new Date(),node:process.version,platform:process.platform,suites:[]};
console.log("Report directory",dir);

async function nodeTests(pattern) {
  const files=globSync(pattern);
  if(!files.length) throw Error("No tests found for "+pattern);
  const cases=[];
  let summary;
  for await(const {type,data} of run({files})) {
    if(type==="test:summary" && !data.file) summary=data;
    if(type==="test:stderr") process.stderr.write(data.message);
    if(!["test:pass","test:fail"].includes(type) || data.details.type!=="test") continue;
    const status=data.skip?"skipped":data.todo?"todo":type==="test:pass"?"passed":"failed";
    if(status!=="passed") console.error(data.name,status,data.details.error??"");
    cases.push({file:relative(process.cwd(),data.file),title:data.name,status,ms:data.details.duration_ms});
  }
  return {ok:summary?.success && summary.counts.tests===cases.length,cases};
}

function uiTests() {
  const output=join(dir,"playwright.json");
  const child=spawnSync(process.execPath,[
    fileURLToPath(import.meta.resolve("@playwright/test/cli")),"test",
    "--workers=2","--timeout=90000","--forbid-only","--retries=0","--fail-on-flaky-tests",
    "--output="+join(dir,"artifacts"),"--reporter=list,json,html,./tests/acceptance-reporter.js"
  ],{stdio:"inherit",env:{...process.env,PLAYWRIGHT_JSON_OUTPUT_FILE:output,
    PLAYWRIGHT_HTML_OUTPUT_DIR:join(dir,"html"),PLAYWRIGHT_HTML_OPEN:"never"}});
  if(child.error) throw child.error;
  const result=JSON.parse(readFileSync(output,"utf8"));
  const cases=[];
  function visit(suite) {
    for(const spec of suite.specs) for(const test of spec.tests) {
      const [first]=test.results;
      const pass=test.expectedStatus==="passed" && test.results.length===1 &&
        first.retry===0 && first.status==="passed" && test.status==="expected";
      cases.push({file:"tests/"+spec.file,title:spec.title,status:pass?"passed":
        first?.status==="skipped"?"skipped":"failed",ms:first?.duration,tags:spec.tags});
    }
    for(const nested of suite.suites??[]) visit(nested);
  }
  result.suites.forEach(visit);
  return {ok:child.status===0 && result.stats.expected===cases.length,cases};
}

for(const [name,minimum,pattern] of suites) {
  console.log("Running",name);
  const {ok,cases}=pattern?await nodeTests(pattern):uiTests();
  const passed=cases.filter(test=>test.status==="passed").length;
  const success=Boolean(ok && passed>=minimum && passed===cases.length);
  report.suites.push({name,minimum,success,passed,total:cases.length,cases});
  console.log(success?"PASS":"FAIL",name,passed+"/"+cases.length,"(minimum "+minimum+")");
  if(name==="desktop" && cases.length<minimum) console.error("Check that pwsh or Windows PowerShell is on PATH.");
}

report.finished=new Date();
report.passed=report.suites.reduce((n,s)=>n+s.passed,0);
report.total=report.suites.reduce((n,s)=>n+s.total,0);
report.success=report.suites.every(s=>s.success);
writeFileSync(join(dir,"summary.json"),JSON.stringify(report,null,2)+"\n");
console.log(report.success?"PASS":"FAIL",report.passed+"/"+report.total,"tests across",report.suites.length,"suites");
if(!report.success) process.exitCode=1;
