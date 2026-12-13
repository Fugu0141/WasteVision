// Offline association replay: precomputed visual observations, not detector inference.
// Ground truth is consumed only by the scorer; it is never given to the registry.
import { createObjectRegistry } from "./identity.js";
import { createAutoRecognition } from "./extensions/auto-recognition.js";
import { boxIoU } from "./benchmark.js";
import { createInferenceMetrics } from "./metrics.js";

export const REPLAY_PROFILE = Object.freeze({
  fps:5,minObservations:3,maxResults:5,maxConcurrent:2,mockDelayFrames:2
});
const boxArray = b=>[b.x,b.y,b.width,b.height];
const asBox = b=>({x:b[0],y:b[1],width:b[2],height:b[3]});
export const validReplayBox=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&
  b[0]>=0&&b[1]>=0&&b[2]>0&&b[3]>0&&b[0]+b[2]<=1.000001&&b[1]+b[3]<=1.000001;
const ratio=(n,d)=>d?n/d:null;

// Maximum-cardinality matching; prefer larger IoU locally, independent of labels.
export function matchFrame(truth, visible) {
  const adj=truth.map(t=>visible.map((v,i)=>({i,iou:boxIoU(t.box,boxArray(v.boundingBox))}))
    .filter(v=>v.iou>=.5).sort((a,b)=>b.iou-a.iou).map(v=>v.i));
  const assigned=new Map();
  function augment(t,seen) {
    for(const v of adj[t]){
      if(seen.has(v))continue;
      seen.add(v);
      if(!assigned.has(v)||augment(assigned.get(v),seen)){assigned.set(v,t);return true;}
    }
    return false;
  }
  truth.forEach((_,i)=>augment(i,new Set()));
  return [...assigned].map(([v,t])=>[truth[t],visible[v]]);
}

export function validateReplay(sequence) {
  if(sequence?.version!==1||typeof sequence.name!=="string"||!Array.isArray(sequence.frames)||!sequence.frames.length)
    throw new Error("Expected version 1 replay with frames");
  for(const frame of sequence.frames) {
    if(!Array.isArray(frame.truth)||!Array.isArray(frame.detections)||frame.detections.length>REPLAY_PROFILE.maxResults)
      throw new Error("Invalid frame or too many detections");
    const ids=new Set(),boxes=new Set();
    for(const t of frame.truth){
      if(typeof t.itemId!=="string"||!t.itemId||ids.has(t.itemId)||!validReplayBox(t.box))throw new Error("Invalid truth");
      ids.add(t.itemId);
    }
    for(const d of frame.detections){
      const s=d.descriptor;
      if(!validReplayBox(d.box)||boxes.has(JSON.stringify(d.box))||typeof d.object!=="string"||
        s?.version!==1||!Array.isArray(s.histogram)||s.histogram.length!==12||
        s.histogram.some(v=>!Number.isFinite(v)||v<0||v>1)||
        !/^[01]{64}$/.test(s.hash)||!Number.isFinite(s.aspect)||s.aspect<=0)
        throw new Error("Invalid detection descriptor");
      boxes.add(JSON.stringify(d.box));
    }
  }
}

export async function replayMemory(sequence) {
  validateReplay(sequence);
  const profile=REPLAY_PROFILE, stepMs=1000/profile.fps;
  let frameIndex=0, idCounter=0, tokenCounter=0, activeTruth=[], samples=new Map(), inFlight=[];
  const origins=new Map(), cropOrigins=new WeakMap(), requestsByItem=new Map(), episodes=[], active=new Map(), seenItems=new Set();
  const timings=createInferenceMetrics({capacity:sequence.frames.length});
  let captures=0, calls=0, unmatchedCalls=0, maxPending=0, idSwitches=0, matches=0, truthFrames=0, proposals=0;
  let previousMatches=new Map();
  const registry=createObjectRegistry({now:()=>frameIndex*stepMs,idFactory:()=>String(++idCounter),minObservations:profile.minObservations});
  // Matching an individual crop for scoring only. Tied or unmatched crops have unknown origin.
  function cropOrigin(box){
    const ranked=activeTruth.map(t=>({id:t.itemId,iou:boxIoU(t.box,boxArray(box))})).filter(t=>t.iou>=.5).sort((a,b)=>b.iou-a.iou);
    return ranked.length&&ranked[0].iou!==ranked[1]?.iou?ranked[0].id:null;
  }
  const pipeline=createAutoRecognition({
    video:{},registry,minObservations:profile.minObservations,maxConcurrent:profile.maxConcurrent,
    sample:(_,box)=>samples.get(box),
    capture:async(_,box)=>{captures++;const crop={};cropOrigins.set(crop,cropOrigin(box));return crop;},
    analyze:({crop})=>{
      calls++;const token="mock-"+(++tokenCounter);
      const origin=cropOrigins.get(crop)??null;
      if(origin===null)unmatchedCalls++;
      else requestsByItem.set(origin,(requestsByItem.get(origin)??0)+1);
      origins.set(token,origin);
      return new Promise(resolve=>inFlight.push({due:frameIndex+profile.mockDelayFrames,resolve,token}));
    }
  });
  // Flush microtasks after capture/analyze and after mocked response delivery.
  const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
  try{
    for(frameIndex=0;frameIndex<sequence.frames.length;frameIndex++){
      const frame=sequence.frames[frameIndex];
      const due=inFlight.filter(p=>p.due<=frameIndex);
      inFlight=inFlight.filter(p=>p.due>frameIndex);
      for(const p of due)p.resolve({token:p.token});
      await flush();
      activeTruth=frame.truth;
      const priorTokens=new Set(registry.list().filter(r=>r.status==="known").map(r=>r.metadata?.token));
      const knownItems=new Set([...priorTokens].map(t=>origins.get(t)).filter(id=>id!=null));
      const ids=new Set(frame.truth.map(t=>t.itemId));
      for(const id of active.keys())if(!ids.has(id))active.delete(id);
      for(const id of ids)if(!active.has(id)){
        const episode={itemId:id,startFrame:frameIndex,returning:seenItems.has(id),revisit:knownItems.has(id),
          negative:!knownItems.has(id)&&[...knownItems].some(k=>k!==id),
          correctReuseMs:null,wrongReuse:false,priorTokens:new Set(priorTokens)};
        active.set(id,episode);episodes.push(episode);seenItems.add(id);
      }
      samples=new Map();
      const detections=frame.detections.map(d=>{
        const boundingBox=asBox(d.box);samples.set(boundingBox,d.descriptor);
        return {object:d.object,boundingBox};
      });
      const start=performance.now();
      pipeline.ingest(detections);
      timings.record(performance.now()-start);
      await flush();
      maxPending=Math.max(maxPending,pipeline.pendingCount);
      const visible=pipeline.visible, matched=matchFrame(frame.truth,visible);
      truthFrames+=frame.truth.length;matches+=matched.length;proposals+=visible.length;
      const current=new Map();
      for(const [t,v] of matched){
        const id=t.itemId, episode=active.get(id);
        current.set(id,v.id);
        if(previousMatches.has(id)&&previousMatches.get(id)!==v.id)idSwitches++;
        const token=v.metadata?.token, origin=origins.get(token);
        if(v.status==="known"&&origins.has(token)){
          if(origin===id){
            if(episode.revisit&&episode.priorTokens.has(token)&&episode.correctReuseMs===null)
              episode.correctReuseMs=(frameIndex-episode.startFrame)*stepMs;
          }else if(origin!==null)episode.wrongReuse=true;
        }
      }
      previousMatches=current;
    }
    const revisits=episodes.filter(e=>e.revisit), negatives=episodes.filter(e=>e.negative);
    const restored=revisits.filter(e=>e.correctReuseMs!==null&&!e.wrongReuse);
    const delays=createInferenceMetrics({capacity:Math.max(1,restored.length)});
    restored.forEach(e=>delays.record(e.correctReuseMs));
    return {name:sequence.name,frames:sequence.frames.length,profile,
      localization:{truthFrames,matches,proposals,recall:ratio(matches,truthFrames),precision:ratio(matches,proposals)},
      tracking:{consecutiveMatchedIdSwitches:idSwitches},
      memory:{allReturnEpisodes:episodes.filter(e=>e.returning).length,revisits:revisits.length,correctRestorations:restored.length,restorationRate:ratio(restored.length,revisits.length),
        negativeEpisodes:negatives.length,falseReuseEpisodes:negatives.filter(e=>e.wrongReuse).length,
        falseReuseRate:ratio(negatives.filter(e=>e.wrongReuse).length,negatives.length),
        allWrongReuseEpisodes:episodes.filter(e=>e.wrongReuse).length,simulatedRestoreDelay:delays.snapshot()},
      requests:{captures,calls,unmatchedCalls,maxPending,byItem:Object.fromEntries(requestsByItem)},
      synchronousIngestLatency:timings.snapshot(),
      episodes:episodes.map(({priorTokens,...e})=>e)};
  }finally{pipeline.dispose();}
}
