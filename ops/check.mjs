import {checkDomain,checkRpc,selectProvider} from "./probes.mjs";
import network from "../desktop/network.json" with {type:"json"};

const args=process.argv.slice(2);
if(args.length && !(args.length===1 && args[0]==="--public")) throw Error("Expected --public or no argument.");
const publicOnly=args.length===1;
const checks=[
  [publicOnly?network.fallback:network.primary,async()=>checkRpc(selectProvider(publicOnly,process.env.AFTERBELL_HELIUS_API_KEY))]
];
if(!publicOnly) checks.push([network.origin,()=>checkDomain()]);
for(const [target,check] of checks) {
  try {
    const result=await check();
    console.log(result.unavailable?.length?"DEGRADED":"PASS",target,result);
  }
  catch(error) {
    // Do not print an upstream error object or request URL.
    console.error("FAIL",target,error.message.split("\n")[0].slice(0,130));
    process.exitCode=1;
  }
}

// A WebSocket peer can keep the transport open after close(). Once every
// probe and both output streams have finished, this CLI has no work left.
if(import.meta.main) {
  await Promise.all([process.stdout,process.stderr].map(stream=>
    new Promise(resolve=>stream.write("",resolve))));
  process.exit(process.exitCode??0);
}
