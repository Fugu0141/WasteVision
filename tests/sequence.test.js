import test from "node:test";
import assert from "node:assert/strict";
import {validateSequenceManifest,extractSequence,scoreExtractedSequence} from "../src/sequence.js";
import {describePixels} from "../src/appearance.js";
const truth=[{itemId:"physical",box:[.1,.1,.2,.2]}];
const frame={file:"example.jpg",truth};
const descriptor=describePixels(Uint8ClampedArray.from(Array.from({length:72},()=>[200,50,30,255]).flat()));
const sequence={name:"demo",frames:[frame,frame,frame,frame]};
const manifest={version:1,fps:5,name:"demo set",exhaustiveTargets:true,sequences:[sequence]};
test("frame manifests preserve ordered repeats and reject missing frames or duplicate truth",()=>{
  assert.equal(validateSequenceManifest(manifest,["example.jpg"])[0].frames.length,4);
  assert.throws(()=>validateSequenceManifest({...manifest,fps:30},["example.jpg"]),/fps/);
  assert.throws(()=>validateSequenceManifest(manifest,[]),/Missing frame/);
  assert.throws(()=>validateSequenceManifest({...manifest,sequences:[{...sequence,frames:[{...frame,truth:[...truth,...truth]}]}]},["example.jpg"]),/truth/);
});
test("extractor uses actual frame input, monotonic 200ms timestamps and shared temporal gate",async()=>{
  const times=[];let closed=0;
  const r=await extractSequence({sequence,
    loadFrame:async()=>({width:100,height:100,close(){closed++;}}),
    detect:(img,t)=>{times.push(t);return [{object:"bottle",score:.9,boundingBox:{originX:10,originY:10,width:20,height:20}}];},
    sample:()=>descriptor});
  assert.deepEqual(times,[0,200,400,600]);assert.equal(closed,4);
  assert.deepEqual(r.raw.frames.map(f=>f.detections.length),[1,1,1,1]);
  assert.deepEqual(r.stable.frames.map(f=>f.detections.length),[0,0,1,1]);
  const report=await scoreExtractedSequence(r,false);
  assert.equal(report.raw.localization.recall,1);
  assert.equal(report.raw.localization.precision,null);
  assert.equal(report.stable.localization.recall,.5);
});
test("extractor releases frame resources on inconsistent geometry",async()=>{
  let count=0,closed=0;
  await assert.rejects(()=>extractSequence({sequence,loadFrame:async()=>({width:100+(count++),height:100,close(){closed++;}}),detect:()=>[],sample:()=>descriptor}),/equal dimensions/);
  assert.equal(closed,2);
});
