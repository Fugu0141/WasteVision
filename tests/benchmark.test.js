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
