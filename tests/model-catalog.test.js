import test from "node:test";
import assert from "node:assert/strict";
import {DETECTOR_MODELS,DEFAULT_DETECTOR,getDetector,selectDetectors,DETAIL_MODEL,resolveDetailSelection} from "../src/model-catalog.js";
test("catalog provides distinct allowlisted detector IDs, files and pinned checksums",()=>{
  assert.equal(DETECTOR_MODELS.length,3);
  assert.equal(new Set(DETECTOR_MODELS.map(m=>m.id)).size,3);
  assert.equal(getDetector(DEFAULT_DETECTOR).file,"efficientdet_lite0.tflite");
  assert.equal(getDetector("ssd-mobilenet-v2").file,"ssd_mobilenet_v2_float16.tflite");
  for(const m of DETECTOR_MODELS){assert.match(m.expectedSha256,/^[a-f0-9]{64}$/);assert.match(m.url,/^https:\/\/storage\.googleapis\.com\//);}
  assert.deepEqual(selectDetectors("all"),DETECTOR_MODELS);
  assert.deepEqual(selectDetectors("ssd-mobilenet-v2"),[getDetector("ssd-mobilenet-v2")]);
  assert.throws(()=>getDetector("https://example.com/model"),/Unknown/);
});
test("detail selection opts in explicitly, with local file fallback",()=>{
  const file=new Blob(["fake"]);
  assert.equal(resolveDetailSelection("none",file),null);
  assert.deepEqual(resolveDetailSelection("online"),{modelUrl:DETAIL_MODEL.url});
  assert.deepEqual(resolveDetailSelection("local",file),{modelFile:file});
  assert.throws(()=>resolveDetailSelection("local"),/ファイル/);
  assert.throws(()=>resolveDetailSelection("arbitrary"),/Unknown/);
});
