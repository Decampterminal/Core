import {test} from "node:test";
import assert from "node:assert/strict";
import {areaSource,arrange,edges,fitsLayout,nextArea,hitTest,initialTree,leaves,placeArea,readTree,removeArea,split} from "../previews/area-tree.js";

const catalog=new Set(["quote","market","room","trades","widgets","widget:clock"]);
const min=id=>id==="market"?{w:180,h:140}:{w:240,h:120};
const half=(_,size)=>size/2;
const frame={w:1180,h:780};

test("corner splits move existing views, center drops swap and closing promotes the other side",()=>{
  const base=initialTree("desktop");
  const original=structuredClone(base);
  for(const edge of edges) {
    const tree=placeArea(base,"quote","trades",edge);
    assert.deepEqual(removeArea(tree,"trades"),base);
    assert.equal(tree.a.a.axis,["left","right"].includes(edge)?"x":"y");
    assert.equal(tree.a.a.a,["left","top"].includes(edge)?"trades":"quote");
    const moved=placeArea(tree,"market","trades","top");
    assert.deepEqual(moved.a.b,split("y","trades","market",.5));
    assert.deepEqual(leaves(moved),["quote","trades","market","room"]);
    assert.deepEqual(leaves(placeArea(moved,"room","trades")),["quote","room","market","trades"]);
    assert.deepEqual(leaves(placeArea(moved,"room","widgets")),["quote","trades","market","widgets"]);
  }
  assert.deepEqual(base,original);
  assert.equal(removeArea("market","market"),null);
  assert.equal(removeArea(null,"market"),null);
  assert.equal(placeArea(base,"quote","quote","left"),base);
  assert.equal(placeArea(base,"missing","quote","bottom"),base);
  assert.equal(placeArea(base,"market","quote","up"),base);
});

test("saved layouts reject broken branches, drop unknown and duplicate components, and bound recursion",()=>{
  const saved=split("y",split("x","quote","missing",.2),split("x","quote","room",.8),.38);
  assert.deepEqual(readTree(saved,catalog),split("y","quote","room",.38));
  for(const ratio of [-1,1,Infinity,{},null,"0.7",0]) {
    assert.deepEqual(readTree(split("x","quote","room",ratio),catalog),split("x","quote","room"));
  }
  for(const tree of [null,[],true,{},split("z","quote","room"),"__proto__",split("x",{},"room")]) {
    assert.equal(readTree(tree,catalog),null);
  }
  let deep="quote";
  for(let i=0;i<36;i++) deep=split("x",deep,"room");
  assert.equal(readTree(deep,catalog),null);
  assert.equal(readTree("room",new Set(["quote","market"])),null);
});

test("saved chat panes migrate to a single built-in chat pane",()=>{
  assert.deepEqual(readTree(split("x","quote","telegram",.38),catalog),split("x","quote","room",.38));
  assert.equal(readTree(split("x","room","telegram"),catalog),"room");
});

test("pane and separator rectangles tile the workspace across repeated moves and constrained sizes",()=>{
  let tree=initialTree("desktop");
  const ids=[...catalog];
  let state=42;
  const pick=values=>values[(state=Math.imul(state,1664525)+1013904223>>>0)%values.length];
  for(let i=0;i<350;i++) {
    const target=pick(leaves(tree)),id=pick(ids);
    if(i%7===0 && leaves(tree).length>1) tree=removeArea(tree,target);
    else tree=placeArea(tree,target,id,pick([...edges,null]));
    const idsInUse=leaves(tree);
    assert.equal(new Set(idsInUse).size,idsInUse.length);
    const viewport=i%2?frame:{w:310,h:165};
    const {panes,bars}=arrange(tree,viewport,9,min,half);
    assert.deepEqual([...panes.keys()],idsInUse);
    assert.equal(bars.length,idsInUse.length-1);
    for(const bar of bars) assert.ok(bar.min<=bar.value && bar.value<=bar.max);
    for(const [id,rect] of panes) {
      assert.ok(rect.w>=min(id).w && rect.h>=min(id).h);
      assert.deepEqual(hitTest(panes,rect.x+rect.w/2,rect.y+rect.h/2,true),{id,edge:null});
    }
    const rects=[...panes.values(),...bars.map(bar=>bar.rect)];
    const right=Math.max(...rects.map(r=>r.x+r.w)),bottom=Math.max(...rects.map(r=>r.y+r.h));
    assert.ok(right>=viewport.w && bottom>=viewport.h);
    assert.equal(rects.reduce((area,r)=>area+r.w*r.h,0),right*bottom);
    for(const [i,a] of rects.entries()) for(const b of rects.slice(i+1)) {
      assert.ok(a.x>=b.x+b.w || b.x>=a.x+a.w || a.y>=b.y+b.h || b.y>=a.y+a.h);
    }
  }
});

test("edge hit testing uses pixel distance including either side of the draggable gutter",()=>{
  const {panes}=arrange(split("x","quote","room",.75),{w:1010,h:200},10,min,half);
  for(const [x,y,id,edge] of [[15,6,"quote","top"],[-3,60,"quote","left"],[752,90,"quote","right"],
    [759,90,"room","left"],[885,199,"room","bottom"],[1011,90,"room","right"]]) {
    assert.deepEqual(hitTest(panes,x,y),{id,edge});
  }
  assert.equal(hitTest(new Map(),0,0),undefined);
});

test("successive splits keep unique identities and stop before the stored layout depth limit",()=>{
  let tree="widget:clock";
  for(let i=2;i<=33;i++) {
    const id=nextArea(tree,"widget:clock");
    assert.equal(id,"widget:clock~"+i);
    assert.equal(areaSource(id),"widget:clock");
    tree=placeArea(tree,"widget:clock",id,i%2?"bottom":"right");
    assert.ok(fitsLayout(tree));
  }
  assert.deepEqual(readTree(JSON.parse(JSON.stringify(tree)),new Set(leaves(tree))),tree);
  const over=placeArea(tree,"widget:clock",nextArea(tree,"widget:clock"),"right");
  assert.equal(fitsLayout(over),false);
  assert.equal(leaves(tree).length,33);
  assert.equal(nextArea(tree,"room"),"room");
  assert.equal(nextArea(removeArea(tree,"widget:clock~2"),"widget:clock~3"),"widget:clock~2");
});
