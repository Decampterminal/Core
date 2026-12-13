import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdir,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import release from "./releases.json" with {type:"json"};

const root=fileURLToPath(new URL("..",import.meta.url));
test("missing and altered installers fail before changing the existing site",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"afterbell-incomplete-"));
  const read=()=>Promise.all(["dist/download.html","dist/releases.json","preview.html"].map(name=>
    readFile(new URL(name,import.meta.url),"utf8")));
  try {
    const before=await read();
    const path=join(dir,"decapm-"+release.version+"-"+release.files[0].target);
    for (const reason of ["Missing installer","Mismatched installer","Expected a regular installer"]) {
      if(reason==="Mismatched installer") await writeFile(path,"damaged test file");
      if(reason==="Expected a regular installer") {
        await rm(path);
        await mkdir(path);
      }
      const child=spawnSync(process.execPath,["landing/build.mjs","--release"],{
        cwd:root,encoding:"utf8",env:{...process.env,AFTERBELL_RELEASE_DIR:dir}
      });
      assert.notEqual(child.status,0);
      assert.ok(child.stderr.includes(reason),child.stderr.slice(0,400));
      assert.deepEqual(await read(),before);
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
