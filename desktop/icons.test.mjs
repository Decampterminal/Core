import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read=name=>readFileSync(new URL("./assets/"+name,import.meta.url));
test("the web app uses the desktop navigation mark and favicons",()=>{
  for(const name of ["nav-mark.svg","favicon-48.png","favicon.ico"]) {
    assert.deepEqual(readFileSync(new URL("../frontend/"+name,import.meta.url)),read(name));
  }
});

function png(data,size) {
  assert.equal(data.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  assert.equal(data.readUInt32BE(16),size);
  assert.equal(data.readUInt32BE(20),size);
}

test("the browser and Windows icon sets share the small PNGs",()=>{
  for (const [file,sizes] of [["favicon.ico",[16,24,32,48]],["mark.ico",[16,24,32,48,64,128,256]]]) {
    const ico=read(file);
    assert.equal(ico.readUInt32LE(0),65536);
    assert.equal(ico.readUInt16LE(4),sizes.length);
    for(const [i,size] of sizes.entries()) {
      const pos=6+16*i;
      assert.equal(ico[pos]||256,size);
      assert.equal(ico[pos+1]||256,size);
      const at=ico.readUInt32LE(pos+12);
      const data=ico.subarray(at,at+ico.readUInt32LE(pos+8));
      png(data,size);
      if([16,32,48].includes(size)) assert.deepEqual(data,read("favicon-"+size+".png"));
    }
  }
});

test("macOS uses the same artwork at standard and Retina resolutions",()=>{
  const sizes={icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512};
  const icns=read("mark.icns");
  assert.equal(icns.toString("ascii",0,4),"icns");
  assert.equal(icns.readUInt32BE(4),icns.length);
  for(let pos=8;pos<icns.length;) {
    const key=icns.toString("ascii",pos,pos+4);
    const end=pos+icns.readUInt32BE(pos+4);
    assert.ok(end>pos+8 && end<=icns.length);
    const data=icns.subarray(pos+8,end);
    png(data,sizes[key]);
    if (sizes[key]===1024) assert.deepEqual(data,read("mark.png"));
    if (sizes[key]===512) assert.deepEqual(data,read("favicon-512.png"));
    delete sizes[key];
    pos=end;
  }
  assert.deepEqual(sizes,{});
  png(read("apple-touch-icon.png"),180);
  png(read("favicon-192.png"),192);
});
