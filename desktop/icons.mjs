// Package the supplied PNG at native sizes for the web, Windows and macOS.
import {chromium} from "playwright";
import {readFile,writeFile} from "node:fs/promises";
const assets=new URL("./assets/",import.meta.url);
const browser=await chromium.launch();
const page=await browser.newPage();
const images=new Map();
try {
  const src=(await readFile(new URL("mark.png",assets))).toString("base64");
  // Keep the ring, reflection and tip in frame, using less of the black margin at tab sizes.
  await page.setContent(`<style>
    body {margin:0}
    .icon {border-radius:21%;width:100vw;height:100vh;overflow:hidden;background:#000}
    img {display:block;width:100%;height:100%;transform:scale(1.09)}
    @media(max-width:64px){img{transform:scale(1.29)}}
  </style><div class="icon"><img alt="" src="data:image/png;base64,${src}"></div>`);
  await page.locator("img").evaluate(img=>img.decode());
  for (const size of [16,24,32,48,64,128,192,256,512,1024]) {
    await page.setViewportSize({width:size,height:size});
    images.set(size,await page.screenshot({omitBackground:true}));
  }
  await page.setViewportSize({width:180,height:180});
  await page.addStyleTag({content:".icon{border-radius:0}"});
  await writeFile(new URL("apple-touch-icon.png",assets),await page.screenshot());
} finally { await browser.close(); }
function chunk(type,data) {
  const header=Buffer.alloc(8);
  header.write(type);header.writeUInt32BE(data.length+8,4);
  return Buffer.concat([header,data]);
}
const mac=Object.entries({icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512})
  .map(([key,size])=>chunk(key,images.get(size)));
await writeFile(new URL("mark.icns",assets),chunk("icns",Buffer.concat(mac)));
function ico(limit) {
  const entries=[...images].filter(([s])=>s<=limit && s!==192);
  const index=Buffer.alloc(6+entries.length*16);
  index.writeUInt16LE(1,2);
  index.writeUInt16LE(entries.length,4);
  let at=index.length;
  entries.forEach(([size,data],i)=>{
    const pos=6+i*16;
    index[pos]=index[pos+1]=size%256;
    index.writeUInt16LE(1,pos+4);
    index.writeUInt16LE(32,pos+6);
    index.writeUInt32LE(data.length,pos+8);
    index.writeUInt32LE(at,pos+12);
    at+=data.length;
  });
  return Buffer.concat([index,...entries.map(([,data])=>data)]);
}
await writeFile(new URL("mark.ico",assets),ico(256));
await writeFile(new URL("favicon.ico",assets),ico(48));
for (const size of [16,32,48,192,512]) {
  await writeFile(new URL("favicon-"+size+".png",assets),images.get(size));
}
