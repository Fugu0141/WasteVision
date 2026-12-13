import test from "node:test";
import assert from "node:assert/strict";
import {boxIoU,evaluateDetection,evaluateClassification,validateManifest} from "../src/benchmark.js";
const box=[.1,.1,.5,.5];
const images=[{file:"b.jpg",itemId:"b",boxes:[{label:"bottle",box}]},{file:"empty.jpg",itemId:"empty",boxes:[]}];
test("validates files, unique images and normalized bounding boxes",()=>{
  assert.equal(validateManifest({version:1,images},["b.jpg","empty.jpg"]).length,2);
  assert.throws(()=>validateManifest({version:1,images},["b.jpg"]),/Invalid/);
  assert.throws(()=>validateManifest({version:1,images:[{...images[0],boxes:[{label:"bottle",box:[.9,0,.2,.4]}]}]},["b.jpg"]),/annotation/);
  assert.throws(()=>validateManifest({version:1,images:[images[0],images[0]]},["b.jpg"]),/duplicate/);
});
test("perfect detection has AP 1, no matches have AP 0",()=>{
  assert.equal(boxIoU(box,box),1);
  assert.equal(boxIoU(box,[.7,.7,.2,.2]),0);
  const result=evaluateDetection(images,{"b.jpg":[{label:"bottle",score:.9,box}],"empty.jpg":[]});
  assert.equal(result.ap50,1);assert.equal(result.ap50to95,1);
  assert.equal(evaluateDetection(images,{"b.jpg":[],"empty.jpg":[]}).ap50,0);
});
test("false positive before true positive reduces AP, duplicate match is FP",()=>{
  const result=evaluateDetection(images,{"b.jpg":[{label:"bottle",score:.9,box},{label:"bottle",score:.8,box}],"empty.jpg":[{label:"bottle",score:.99,box},{label:"cup",score:.99,box}]});
  assert.equal(result.ap50,.5);assert.equal(result.perClass[0].fp,2);
  assert.equal(result.outOfTaxonomyPredictions,1);
  assert.throws(()=>evaluateDetection(images,{"b.jpg":[]}),/Missing/);
});
test("crop metrics penalize abstention in recall and false acceptance of unknown",()=>{
  const result=evaluateClassification([{expected:"paper",predicted:"paper"},
    {expected:"paper",predicted:"unknown"},{expected:"unknown",predicted:"paper"}]);
  assert.equal(result.coverage,2/3);assert.equal(result.acceptedPrecision,.5);
  assert.equal(result.macroF1,.5);
  assert.equal(evaluateClassification([{expected:"paper",predicted:"unknown"}]).acceptedPrecision,null);
});

test("waste proposal recall ignores label and uses one-to-one matching", async ()=>{
  const {evaluateWasteProposals}=await import("../src/benchmark.js");
  const images=[{file:"x",boxes:[{label:"can",box:[0,0,.4,.4]},{label:"wrapper",box:[0,0,.4,.4]}]}];
  const result=evaluateWasteProposals(images,{x:[{label:"bottle",score:.8,box:[0,0,.4,.4]}]});
  assert.equal(result.results[1].matched,1);
  assert.equal(result.results[1].recall,.5);
  assert.equal(result.results[1].proposals,1);
  assert.equal(result.metric,"class_agnostic_proposal_recall_not_precision");
});
test("waste proposal matching maximizes recall rather than greedily consuming unique boxes", async ()=>{
  const {evaluateWasteProposals}=await import("../src/benchmark.js");
  const result=evaluateWasteProposals([{file:"x",boxes:[
    {label:"can",box:[0,0,.5,.5]}, {label:"paper",box:[.1,0,.5,.5]}
  ]}],{x:[{label:"x",score:1,box:[.03,0,.5,.5]},{label:"x",score:1,box:[0,0,.4,.5]}]},[.75]);
  assert.equal(result.results[0].matched,2);
});

test("trash detection counts false target proposals on exhaustive negative images",async()=>{
  const {evaluateTrashDetection}=await import("../src/benchmark.js");
  const r=evaluateTrashDetection(images,{"b.jpg":[{label:"anything",score:.9,box}],"empty.jpg":[{label:"cup",score:.9,box}]});
  assert.equal(r.results[1].recall,1);
  assert.equal(r.results[1].precision,.5);
  assert.equal(r.results[1].falseTargetProposalsPerImage,.5);
});
test("trash detection manifest requires exhaustive annotations and rejects physical item/session leakage",()=>{
  const a={...images[0],split:"validation",sessionId:"s1",boxes:[{label:"bottle",box,itemId:"physical-1"}]};
  const b={...images[1],split:"test",sessionId:"s2"};
  const manifest={version:1,task:"trash-detection",exhaustiveTargets:true,images:[a,b]};
  assert.equal(validateManifest(manifest,["b.jpg","empty.jpg"]).length,2);
  assert.throws(()=>validateManifest({...manifest,exhaustiveTargets:false},["b.jpg","empty.jpg"]),/exhaustive/);
  assert.throws(()=>validateManifest({...manifest,images:[a,{...b,boxes:a.boxes}]},["b.jpg","empty.jpg"]),/leakage/);
  assert.throws(()=>validateManifest({...manifest,images:[a,{...b,sessionId:"s1"}]},["b.jpg","empty.jpg"]),/leakage/);
});
