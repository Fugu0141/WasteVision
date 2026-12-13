import test from "node:test";
import assert from "node:assert/strict";
import { createObjectRegistry } from "../src/identity.js";
import { describePixels } from "../src/appearance.js";
const pix=(r,g,b)=>Uint8ClampedArray.from(Array.from({length:9*8},()=>[r,g,b,255]).flat());
const red=describePixels(pix(250,5,5));
const blue=describePixels(pix(5,5,250));
const make=(descriptor,object="bottle",x=30)=>({object,descriptor,boundingBox:{x,y:10,width:70,height:100}});
test("track, attach metadata, lose and immediately reidentify from appearance",()=>{
  let seq=0;let time=1000;
  const registry=createObjectRegistry({
    idFactory:()=>String(++seq),now:()=>time
  });
  let result;
  for(let i=0;i<3;i++)result=registry.observe([make(red)]);
  assert.equal(result[0].seenCount,3);
  const id=result[0].id;
  registry.attach(id,{label:"PET bottle",source:"test"});
  for(let i=0;i<5;i++)registry.observe([]);
  result=registry.observe([make(red,"bottle",200)]);
  assert.equal(result[0].id,id);
  assert.equal(result[0].status,"known");
  assert.equal(result[0].reidentified,true);
  assert.equal(result[0].metadata.label,"PET bottle");
  assert.equal(registry.list().length,1);
  registry.observe([]);
  const different=registry.observe([make(blue,"bottle",200)]);
  assert.notEqual(different[0].id,id);
});
test("does not reuse ID for one of two visually ambiguous known objects",()=>{
  let seq=0;
  const registry=createObjectRegistry({idFactory:()=>String(++seq)});
  const a=registry.observe([make(red,"cup",20),make(red,"cup",250)]);
  // First frame creates two separate tracks.
  assert.equal(new Set(a.map(x=>x.id)).size,2);
  for(const r of a)registry.attach(r.id,{label:"cup"});
  for(let i=0;i<5;i++)registry.observe([]);
  const fresh=registry.observe([make(red,"cup",400)]);
  assert.notEqual(fresh[0].id,a[0].id);
  assert.notEqual(fresh[0].id,a[1].id);
});
test("persist metadata+features across new registry, but never photos",()=>{
 const map=new Map();
 const storage={
  getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),
  removeItem:k=>map.delete(k)
 };
 let ids=0;
 const config={storage,idFactory:()=>String(++ids)};
 const one=createObjectRegistry(config);
 const a=one.observe([make(red)]);
 one.attach(a[0].id,{label:"known bottle"});
 const serialized=map.get("wastevision:objects:v1");
 assert.ok(serialized.includes("histogram"));
 assert.ok(!serialized.includes("data:image"));
 const two=createObjectRegistry(config);
 const b=two.observe([make(red,"bottle",300)]);
 assert.equal(b[0].id,a[0].id);
 assert.equal(b[0].metadata.label,"known bottle");
 two.clear();
 assert.equal(storage.getItem("wastevision:objects:v1"),null);
});
test("unknown malformed saved descriptors are ignored",()=>{
 const storage={getItem:()=>'{wrong json',setItem:()=>{}};
 const r=createObjectRegistry({storage});
 assert.deepEqual(r.list(),[]);
});

test("camera pause invalidates spatial tracks but keeps recognized metadata",()=>{
 const registry=createObjectRegistry({idFactory:()=>String(Math.random())});
 const obj=registry.observe([make(red,"bottle",40)])[0];
 registry.attach(obj.id,{label:"cached"});
 registry.suspend();
 assert.equal(registry.get(obj.id).boundingBox,null);
 const b=registry.observe([make(red,"bottle",310)])[0];
 assert.equal(b.id,obj.id);
 assert.equal(b.metadata.label,"cached");
});

test("rejects raw image and oversized metadata from external analyzers",()=>{
 const registry=createObjectRegistry();
 const record=registry.observe([make(red)])[0];
 assert.throws(()=>registry.attach(record.id,{raw:"data:image/jpeg;base64,xyz"}),/image/);
 assert.throws(()=>registry.attach(record.id,{blob:new Blob(["jpeg"])}),/plain JSON/);
 assert.equal(registry.get(record.id).metadata,null);
 registry.attach(record.id,{label:"bottle",source:"local"});
 assert.equal(registry.get(record.id).metadata.source,"local");
});

test("an object returning while AI is pending keeps the original ID",()=>{
 const registry=createObjectRegistry({idFactory:(()=>{let i=0;return ()=>String(++i)})()});
 const initial=registry.observe([make(red,"bottle",40)])[0];
 registry.setStatus(initial.id,"pending");
 for(let i=0;i<5;i++)registry.observe([]);
 const again=registry.observe([make(red,"bottle",300)])[0];
 assert.equal(again.id,initial.id);
 assert.equal(again.status,"pending");
 registry.attach(initial.id,{label:"recognized after returning"});
 assert.equal(registry.get(again.id).metadata.label,"recognized after returning");
});

test("expired fingerprints are cleaned from persistent local storage on reload",()=>{
 let clock=100000;
 const map=new Map();
 const storage={
  getItem:k=>map.get(k)??null,
  setItem:(k,v)=>map.set(k,v),
  removeItem:k=>map.delete(k)
 };
 const reg=createObjectRegistry({storage,now:()=>clock,ttlMs:500});
 const original=reg.observe([make(red)])[0];
 reg.attach(original.id,{label:"time limited"});
 clock+=600;
 const fresh=createObjectRegistry({storage,now:()=>clock,ttlMs:500});
 assert.equal(fresh.list().length,0);
 assert.equal(JSON.parse(storage.getItem("wastevision:objects:v1")).records.length,0);
});

test("recognized object returns after one or two missing frames at a non-overlapping location",()=>{
  for(const gap of [1,2]){
    let seq=0;
    const registry=createObjectRegistry({idFactory:()=>String(++seq)});
    const first=registry.observe([make(red,"bottle",20)])[0];
    registry.attach(first.id,{label:"cached"});
    for(let i=0;i<gap;i++)registry.observe([]);
    const back=registry.observe([make(red,"bottle",400)])[0];
    assert.equal(back.id,first.id);
    assert.equal(back.status,"known");
    assert.equal(back.reidentified,true);
    assert.equal(registry.diagnostics().lastObservation.reidentified,1);
  }
});

test("a new arrival cannot steal a continuous spatial track from another detection",()=>{
  let seq=0;
  const registry=createObjectRegistry({idFactory:()=>String(++seq)});
  const a=registry.observe([make(red,"bottle",20)])[0];
  registry.attach(a.id,{label:"known"});
  registry.observe([]);
  const result=registry.observe([make(red,"bottle",400),make(red,"bottle",20)]);
  assert.equal(result[1].id,a.id);
  assert.notEqual(result[0].id,a.id);
});

test("provisional churn evicts stale provisional records before recognized memory",()=>{
  let seq=0,time=0;
  const registry=createObjectRegistry({maxObjects:3,idFactory:()=>String(++seq),now:()=>time});
  const a=registry.observe([make(red,"bottle",20)])[0];
  registry.attach(a.id,{label:"cached"});
  for(let i=0;i<8;i++){
    time+=200;
    registry.observe([make(blue,"cup",200+i*150)]);
  }
  assert.equal(registry.get(a.id).metadata.label,"cached");
  const d=registry.diagnostics();
  assert.equal(d.evictedKnown,0);
  assert.ok(d.evictedOther>0);
  assert.ok(registry.list().length<=3);
});

test("expiry is enforced before overlap matching and when reading the registry",()=>{
  let t=0,seq=0;
  const registry=createObjectRegistry({ttlMs:500,now:()=>t,idFactory:()=>String(++seq)});
  const old=registry.observe([make(red)])[0];
  registry.attach(old.id,{label:"expired"});
  t=600;
  const fresh=registry.observe([make(red)])[0];
  assert.notEqual(fresh.id,old.id);
  assert.equal(fresh.metadata,null);
  assert.equal(registry.diagnostics().expired,1);
  t=1200;
  assert.equal(registry.get(fresh.id),null);
  assert.equal(registry.attach(fresh.id,{label:"late"}),null);
});

test("storage errors are observable and do not discard in-memory metadata",()=>{
  const storage={getItem:()=>null,setItem:()=>{throw Error("quota");}};
  const registry=createObjectRegistry({storage});
  const a=registry.observe([make(red)])[0];
  registry.attach(a.id,{label:"cached"});
  assert.equal(registry.diagnostics().storageState,"error");
  assert.equal(registry.diagnostics().persistedCount,null);
  assert.equal(registry.get(a.id).metadata.label,"cached");
});

test("stopping camera persists last observed time across reload",()=>{
  let t=0;const data=new Map();
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const cfg={storage,now:()=>t,ttlMs:500};
  const one=createObjectRegistry(cfg),a=one.observe([make(red)])[0];
  one.attach(a.id,{label:"cached"});
  t=400;one.observe([make(red)]);
  one.suspend();
  t=700;
  const two=createObjectRegistry(cfg),b=two.observe([make(red,"bottle",400)])[0];
  assert.equal(b.id,a.id);
  assert.equal(b.metadata.label,"cached");
});

test("stable capture observation is remembered instead of the first incomplete view",()=>{
  let seq=0;
  const registry=createObjectRegistry({idFactory:()=>String(++seq)});
  const changed={...red,hash:"1".repeat(32)+"0".repeat(32)};
  const initial=registry.observe([make(red)])[0];
  registry.observe([make(changed)]);
  const stable=registry.observe([make(changed)])[0];
  assert.equal(stable.id,initial.id);
  registry.attach(stable.id,{label:"cached"});
  for(let i=0;i<5;i++)registry.observe([]);
  const back=registry.observe([make(changed,"bottle",400)])[0];
  assert.equal(back.id,initial.id);
});

test("gallery remains bounded and restores a distinct stable view after reload",()=>{
  const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  let seq=0;
  const cfg={storage,idFactory:()=>String(++seq)};
  const one=createObjectRegistry(cfg);
  const first=one.observe([make(red)])[0];one.attach(first.id,{label:"cached"});
  const changed={...red,hash:"1".repeat(32)+"0".repeat(32)};
  for(let i=0;i<5;i++)one.observe([make(changed)]);
  const otherViews=[8,16,24,40,48];
  for(const bits of otherViews){
    const d={...red,hash:"1".repeat(bits)+"0".repeat(64-bits)};
    for(let i=0;i<3;i++)one.observe([make(d)]);
  }
  one.suspend();
  const stored=JSON.parse(map.get("wastevision:objects:v1")).records.find(x=>x.id===first.id);
  assert.ok(stored.views.length<=4);
  assert.equal(stored.views[0].hash,red.hash);
  const Two=createObjectRegistry(cfg);
  const match=Two.observe([make(stored.views.at(-1),"cup",420)])[0];
  assert.equal(match.id,first.id);
});
