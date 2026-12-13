import test from "node:test";
import assert from "node:assert/strict";
import {readFile,stat} from "node:fs/promises";
import {checkDomain} from "./probes.mjs";
import network from "../desktop/network.json" with {type:"json"};
import release from "../landing/releases.json" with {type:"json"};

const site=new URL("../landing/dist/",import.meta.url);
const text=filename=>readFile(new URL(filename,site),"utf8");

test("the generated site has the correct canonical URLs and all three local downloads",async()=>{
  const pages=await text("../site/src/pages.mjs");
  assert.doesNotMatch(pages,/HELIUS_API_KEY|api-key=/);
  const paths=[];
  const result=await checkDomain({
    resolve:async host=>assert.equal(host,new URL(network.origin).hostname),
    request:async url=>{
      assert.equal(url.origin,network.origin);
      paths.push(url.pathname);
      const html=await text(url.pathname==="/"?"index.html":url.pathname.slice(1));
      assert.doesNotMatch(html,/AFTERBELL_HELIUS_API_KEY|api-key=/);
      return new Response(html);
    }
  });
  assert.deepEqual(paths.sort(),["/","/docs.html","/download.html","/releases.json","/widget-guide.html","/widgets.html"]);
  assert.equal(result.downloads,3);
  const page=await text("download.html");
  const sums=await text("SHA256SUMS.txt");
  for(const file of release.files) {
    const name="decapm-"+release.version+"-"+file.target;
    assert.ok(page.includes('href="./'+name+'"'));
    assert.ok(sums.split("\n").includes(file.sha256+"  "+name));
    assert.equal((await stat(new URL(name,site))).size,file.size);
  }
});

test("the portable preview has no public canonical URL or private RPC configuration",async()=>{
  const html=await text("../preview.html");
  assert.ok(!html.includes(network.origin));
  assert.doesNotMatch(html,/rel="canonical"|property="og:url"|AFTERBELL_HELIUS_API_KEY|api-key=/);
});

test("all pages use the monochrome navigation mark and keep the color tab and touch icons",async()=>{
  const navMark=await text("assets/nav-mark.svg");
  assert.deepEqual(new Set(navMark.match(/#[0-9a-f]+/gi)),new Set(["#fff","#000"]));
  const paths=["favicon.ico","apple-touch-icon.png",...[16,32,48,192,512].map(n=>"assets/favicon-"+n+".png")];
  for (const path of paths) {
    const file=path.split("/").at(-1);
    assert.deepEqual(await readFile(new URL(path,site)),await readFile(new URL("../desktop/assets/"+file,import.meta.url)));
  }
  const manifest=JSON.parse(await text("site.webmanifest"));
  assert.equal(manifest.name,"decapm");
  assert.deepEqual(manifest.icons.map(i=>i.src),["./assets/favicon-192.png","./assets/favicon-512.png"]);
  for (const slug of ["index","download","widgets","docs","widget-guide"]) {
    const html=await text(slug+".html");
    assert.match(html,/<title>[^<]*\bdecapm\b/);
    assert.equal(html.match(/src="\.\/assets\/nav-mark\.svg"/g)?.length,1);
    assert.match(html,/class="icon icon-logo" src="\.\/assets\/favicon-48\.png"/);
    for (const file of [...paths.slice(0,5),"site.webmanifest"]) assert.ok(html.includes('href="./'+file+'"'),file);
  }
  const embedded="data:image/png;base64,"+(await readFile(new URL("assets/favicon-48.png",site))).toString("base64");
  const portable=await text("../preview.html");
  assert.ok(portable.includes('src="data:image/svg+xml;base64,'+Buffer.from(navMark).toString("base64")+'"'));
  assert.ok(portable.includes('href="'+embedded+'"'));
  assert.ok(portable.includes('src="'+embedded+'"'));
  assert.doesNotMatch(portable,/href="\.\/(?:assets\/favicon|favicon\.ico|apple-touch-icon|site\.webmanifest)/);
});
