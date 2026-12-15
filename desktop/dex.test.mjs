import {test} from "node:test";
import assert from "node:assert/strict";
import {externalLink,home,documentResponse} from "./policy.cjs";
import {validCA,chartSource,contracts,atomic,decimal,swapLink,sol,usdc,jupiter,raydium} from "../previews/dex-data.js";

test("token charts recognize only complete network addresses and fixed chart periods",()=>{
  const evm="0x"+"ac".repeat(20);
  assert.deepEqual(contracts("CA: "+usdc+" ("+evm+") "+usdc),[usdc,evm]);
  assert.deepEqual(contracts("X"+usdc+" "+evm+"A "+"1".repeat(44)),[]);
  assert(!validCA("sol",evm));
  assert(!validCA("eth",usdc));
  assert.equal(chartSource("bsc",evm,"4h"),"https://www.gmgn.cc/kline/bsc/"+evm+"?theme=dark&interval=240");
  assert.throws(()=>chartSource("sol",usdc+"/..","5m"));
  assert.throws(()=>chartSource("sol",usdc,"1&url=example"));
  assert.throws(()=>chartSource("other",evm,"1m"));
});

test("swap input and output remain exact through the last atomic unit",()=>{
  assert.equal(atomic("0.000000001",9),"1");
  assert.equal(atomic("0001.05",6),"1050000");
  assert.equal(atomic("123",0),"123");
  assert.equal(decimal("12500000",6),"12.5");
  assert.equal(decimal("1",9),"0.000000001");
  assert.equal(decimal("1000",0),"1000");
  const max="18446744073.709551615";
  assert.equal(decimal(atomic(max,9),9),max);
  for(const input of ["-7","+1","1e2","0.0000001","NaN","1,000","0","18446744073709551616"]) {
    assert.throws(()=>atomic(input,6));
  }
  for(const invalid of [123,-1,"-12","1.5","0","18446744073709551616"]) assert.throws(()=>decimal(invalid,6));
});

test("the desk permits only defined DEX destinations and read-only endpoints",()=>{
  const csp=documentResponse("<script>1</script>")(new Request(home)).headers.get("content-security-policy");
  assert.match(csp,/frame-src afterbell:\/\/chart https:\/\/www.gmgn.cc\/kline\/;/);
  assert(!csp.includes("swap/v2/execute"));
  assert.equal(swapLink(jupiter,sol,sol),undefined);
  assert.equal(swapLink(raydium,usdc,"invalid"),undefined);
  const links=[swapLink(jupiter,sol,usdc),swapLink(raydium,usdc,sol),"https://gmgn.ai/sol/token/"+sol,
    "https://gmgn.ai/eth/token/0x"+"15".repeat(20),"https://gmgn.ai/bsc/token/0x"+"a1".repeat(20)];
  for(const link of links) {
    assert(externalLink(link));
    for(const bad of [link+"#extra",link+"?click=1",link+"&fee=100",link.replace("://","://other.example/")])
      assert(!externalLink(bad));
  }
  assert(!externalLink("https://gmgn.ai/sol/token/0x"+"a1".repeat(20)));
});
