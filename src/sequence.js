// Local ordered frame import. Each sequence is sampled at a fixed 5 Hz.
import { validReplayBox, REPLAY_PROFILE, replayMemory } from "./replay.js";
import { createTemporalStabilizer } from "./temporal.js";
import { normalizeDetection } from "./materials.js";
import { clampBox, sampleImageAppearance } from "./appearance.js";
import { createInferenceMetrics } from "./metrics.js";

export function validateSequenceManifest(manifest,filenames) {
  if(manifest?.version!==1||manifest.fps!==REPLAY_PROFILE.fps||
    typeof manifest.name!=="string"||!manifest.name.trim()||
    typeof manifest.exhaustiveTargets!=="boolean"||!Array.isArray(manifest.sequences)||!manifest.sequences.length)
    throw new Error("Expected sequence manifest version 1, fps 5, exhaustiveTargets boolean and sequences");
  const available=new Set(filenames),ids=new Set();
  for(const s of manifest.sequences){
    if(typeof s.name!=="string"||!s.name||ids.has(s.name)||!Array.isArray(s.frames)||!s.frames.length)
      throw new Error("Invalid or duplicate sequence");
    ids.add(s.name);
    for(const f of s.frames){
      if(typeof f.file!=="string"||!available.has(f.file)||!Array.isArray(f.truth))throw new Error("Missing frame or annotations: "+f.file);
      const objects=new Set();
      for(const t of f.truth){
        if(typeof t.itemId!=="string"||!t.itemId||objects.has(t.itemId)||!validReplayBox(t.box))throw new Error("Invalid frame truth: "+f.file);
        objects.add(t.itemId);
      }
    }
  }
  return manifest.sequences;
}

// The detector sees pixels, not truth. Ground truth is copied only into the
// downstream scorer. Two paths isolate the impact of temporal stabilization.
export async function extractSequence({sequence,loadFrame,detect,sample=sampleImageAppearance,onProgress=()=>{}}){
  const rawFrames=[],stableFrames=[];
  const stabilizer=createTemporalStabilizer({minObservations:3,windowSize:5,classAgnostic:true});
  const inference=createInferenceMetrics({capacity:sequence.frames.length});
  const processing=createInferenceMetrics({capacity:sequence.frames.length});
  let dimensions=null,invalidCrops=0;
  for(let i=0;i<sequence.frames.length;i++){
    const f=sequence.frames[i],image=await loadFrame(f.file);
    try{
      const {width,height}=image;
      if(!(width>0&&height>0))throw new Error("Invalid frame dimensions");
      if(!dimensions)dimensions={width,height};
      if(width!==dimensions.width||height!==dimensions.height)throw new Error("All frames in a sequence must have equal dimensions");
      const start=performance.now(),detections=await detect(image,i*1000/REPLAY_PROFILE.fps);
      inference.record(performance.now()-start);
      const processingStart=performance.now();
      const normalized=detections.slice(0,REPLAY_PROFILE.maxResults).map(normalizeDetection);
      const stable=stabilizer.update(normalized);
      const convert=items=>{
        const seen=new Set(),result=[];
        for(const item of items){
          const b=clampBox(item.boundingBox,width,height);
          if(!b){invalidCrops++;continue;}
          const descriptor=sample(image,item.boundingBox,width,height);
          if(!descriptor){invalidCrops++;continue;}
          const box=[b.x/width,b.y/height,b.width/width,b.height/height];
          const key=JSON.stringify(box);
          if(seen.has(key))continue;
          seen.add(key);
          result.push({object:item.object,box,descriptor});
        }
        return {truth:f.truth,detections:result};
      };
      rawFrames.push(convert(normalized));stableFrames.push(convert(stable));
      processing.record(performance.now()-processingStart);
    }finally{image.close?.();}
    onProgress(i+1,sequence.frames.length);
  }
  const raw={version:1,name:sequence.name,frames:rawFrames};
  const stable={version:1,name:sequence.name,frames:stableFrames};
  return {dimensions,invalidCrops,inference:inference.snapshot(),featureAndTemporalProcessing:processing.snapshot(),raw,stable};
}

export async function scoreExtractedSequence(extracted,exhaustiveTargets){
  const score=async replay=>{
    const r=await replayMemory(replay);
    // Unannotated proposals cannot be reported as false target proposals.
    if(!exhaustiveTargets)r.localization.precision=null;
    return r;
  };
  return {dimensions:extracted.dimensions,invalidCrops:extracted.invalidCrops,
    inference:extracted.inference,featureAndTemporalProcessing:extracted.featureAndTemporalProcessing,
    raw:await score(extracted.raw),stable:await score(extracted.stable)};
}
