import { appearanceDistance } from "./appearance.js";
import { intersectionOverUnion } from "./temporal.js";


function safeMetadata(value, depth = 0) {
  if (depth > 3) throw new TypeError("Analyzer metadata is too deeply nested.");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 500 || /^data:|^blob:/i.test(value)) {
      throw new TypeError("Raw image data or oversized metadata is not allowed.");
    }
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    if (value.length > 16) throw new TypeError("Metadata array too large.");
    return value.map(item => safeMetadata(item,depth+1));
  }
  if (typeof value === "object" && value) {
    if (Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null) {
      throw new TypeError("Metadata must be plain JSON-like data.");
    }
    const keys=Object.keys(value);
    if (keys.length > 20) throw new TypeError("Too many metadata properties.");
    const clean=Object.create(null);
    for (const key of keys) {
      if (key.length>60 || ["__proto__","constructor","prototype"].includes(key)) {
        throw new TypeError("Unsafe metadata property.");
      }
      clean[key]=safeMetadata(value[key],depth+1);
    }
    return clean;
  }
  throw new TypeError("Metadata must contain only JSON-safe values.");
}

const savedVersion = 1;
const publicRecord = (record) => ({
  id: record.id,
  localLabel: record.localLabel,
  metadata: record.metadata,
  status: record.status,
  seenCount: record.seenCount,
  reidentified: record.reidentified,
  boundingBox: record.boundingBox ? {...record.boundingBox} : null,
  lastSeen: record.lastSeen
});
const validDescriptor = d =>
  d?.version === 1 && Array.isArray(d.histogram) &&
  d.histogram.length === 12 && d.histogram.every(v=>Number.isFinite(v)&&v>=0&&v<=1) &&
  typeof d.hash === "string" && /^[01]{64}$/.test(d.hash) && Number.isFinite(d.aspect) && d.aspect>0;
const validBox=b=>b&&[b.x,b.y,b.width,b.height].every(Number.isFinite)&&b.width>0&&b.height>0;
const galleryLimit=4;
const centerDistance=(a,b)=>Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2)/
  Math.max(Math.hypot(a.width,a.height),Math.hypot(b.width,b.height));
const predictedBox=(r,frame)=>{
  const b=r.boundingBox,v=r.velocity??{x:0,y:0};
  const dt=Math.min(2,Math.max(1,frame-r.seenFrame));
  return {...b,x:b.x+v.x*dt,y:b.y+v.y*dt};
};
const remembered=(r,d)=>Math.min(...(r.views??[r.descriptor]).map(v=>appearanceDistance(v,d)));
function rememberView(r,d){
  const distance=remembered(r,d);
  // The original stable evidence stays in the gallery. Only add a different
  // view observed through reliable spatial continuity, never an isolated hit.
  if(distance<.035||distance>.24||appearanceDistance(r.descriptor,d)>.32)return;
  r.views=[...(r.views??[r.descriptor]),d];
  if(r.views.length>galleryLimit)r.views.splice(1,1);
}

export function createObjectRegistry({
  storage = null,
  storageKey = "wastevision:objects:v1",
  now = () => Date.now(),
  ttlMs = 24 * 60 * 60 * 1000,
  maxObjects = 60,
  minObservations = 3,
  reidentifyThreshold = 0.12,
  minMargin = 0.045,
  idFactory = () => globalThis.crypto?.randomUUID?.() ??
    ("wv-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2))
} = {}) {
  if (!Number.isInteger(maxObjects) || maxObjects < 1 ||
      !Number.isInteger(minObservations) || minObservations < 1) {
    throw new RangeError("Invalid registry limits.");
  }
  const records = new Map();
  let frame = 0;
  let storageState=storage?"unverified":"disabled",persistedCount=null,lastPersistAt=-Infinity;
  let expired=0,evictedKnown=0,evictedOther=0;
  const emptyCounts=()=>({tracked:0,motionTracked:0,reidentified:0,newIds:0,labelRejected:0,appearanceRejected:0,ambiguousRejected:0,viewsAdded:0});
  let lastObservation=emptyCounts(),totals=emptyCounts();

  const persist = () => {
    if (!storage) return;
    try {
      const entries = [...records.values()]
        .filter(r => r.metadata && validDescriptor(r.descriptor))
        .sort((a,b)=>b.lastSeen-a.lastSeen)
        .slice(0,maxObjects).map(r => ({
          id:r.id, localLabel:r.localLabel, descriptor:r.descriptor,
          metadata:r.metadata, lastSeen:r.lastSeen, views:(r.views??[r.descriptor]).slice(0,galleryLimit)
        }));
      storage.setItem(storageKey,JSON.stringify({version:savedVersion,records:entries}));
      storageState="available";persistedCount=entries.length;lastPersistAt=now();
    } catch { storageState="error";persistedCount=null;lastPersistAt=now(); }
  };

  const load = () => {
    if (!storage) return;
    try {
      const saved=JSON.parse(storage.getItem(storageKey) ?? "null");
      if (saved?.version!==savedVersion || !Array.isArray(saved.records)) return;
      for(const item of saved.records.slice(0,maxObjects)) {
        if (!item || typeof item.id!=="string" || item.id.length>120 ||
            !validDescriptor(item.descriptor) ||
            !Number.isFinite(item.lastSeen) ||
            item.lastSeen>now()+60_000 || !item.metadata ||
            typeof item.metadata!=="object" || Array.isArray(item.metadata)) continue;
        if(now()-item.lastSeen>ttlMs){expired++;continue;}
        records.set(item.id,{
          ...item, status:"known", boundingBox:null,
          views:[item.descriptor,...(Array.isArray(item.views)?item.views.slice(0,galleryLimit).filter(validDescriptor).filter(v=>appearanceDistance(v,item.descriptor)>.001):[])].slice(0,galleryLimit),
          lastDescriptor:item.descriptor,velocity:null,
          seenCount:0,seenFrame:-1,reidentified:false
        });
      }
      persist();
    } catch { storageState="error";persistedCount=null; }
  };
  load();

  // Expire BEFORE matching, otherwise an expired object can renew itself.
  const pruneExpired = () => {
    const time=now();
    let changed=false;
    for(const [id,r] of records) {
      if(time-r.lastSeen>ttlMs){records.delete(id);expired++;changed=true;}
    }
    if(changed)persist();
  };
  const pruneCapacity = () => {
    if(records.size<=maxObjects)return;
    // Keep current observations first, then recognized/pending records.
    // Discard inactive unconfirmed tracks before established memory.
    const rank=r=>r.seenFrame===frame?3:r.metadata||r.status==="pending"||r.status==="captured"?2:1;
    const ordered=[...records.values()].sort((a,b)=>rank(a)-rank(b)||a.lastSeen-b.lastSeen);
    let knownRemoved=false;
    for(const r of ordered.slice(0,records.size-maxObjects)){
      records.delete(r.id);
      if(r.metadata){evictedKnown++;knownRemoved=true;}else evictedOther++;
    }
    if(knownRemoved)persist();
  };
  const snapshots=()=>{pruneExpired();return [...records.values()].map(publicRecord);};

  function observe(observations) {
    pruneExpired();
    frame++;
    lastObservation=emptyCounts();
    const items=observations.filter(item=>validBox(item.boundingBox)&&validDescriptor(item.descriptor));
    const assigned=new Map(),used=new Set();
    const edges=[];
    // First assign spatially continuous tracks globally. Predict short motion
    // using bounded displacement; never display extrapolated boxes as detections.
    items.forEach((item,index)=>{
      for(const r of records.values()){
        if(r.seenFrame<0||r.seenFrame<frame-3||!r.boundingBox)continue;
        const box=item.boundingBox,predicted=predictedBox(r,frame);
        const iou=intersectionOverUnion(r.boundingBox,box);
        const predictedIoU=intersectionOverUnion(predicted,box);
        const d=appearanceDistance(r.lastDescriptor??r.descriptor,item.descriptor);
        const anchorDistance=remembered(r,item.descriptor);
        const nearby=centerDistance(predicted,box);
        // A small, non-overlapping motion may still be continuous if appearance
        // agrees strongly; arbitrary distant jumps do not use this path.
        const spatial=iou>.24&&d<.28&&anchorDistance<.32;
        const motion=frame-r.seenFrame<=2&&anchorDistance<.24&&
          ((predictedIoU>.25&&d<.18)||(nearby<.65&&d<=.075));
        if(!spatial&&!motion)continue;
        const score=.65*Math.max(iou,predictedIoU)+.2*(1-Math.min(1,nearby))+.15*(1-d);
        edges.push({r,index,score,motion:!spatial,reliable:iou>.28&&d<=.17});
      }
    });
    edges.sort((a,b)=>b.score-a.score);
    for(const edge of edges){
      const {r,index}=edge;
      if(assigned.has(index)||used.has(r.id))continue;
      // Weak motion-only associations must be unambiguous in both directions.
      if(edge.motion&&edges.some(other=>other!==edge&&(other.index===index||other.r.id===r.id)&&Math.abs(other.score-edge.score)<.04))continue;
      assigned.set(index,{r,reacquired:false,reliable:edge.reliable});
      used.add(r.id);lastObservation.tracked++;
      if(edge.motion)lastObservation.motionTracked++;
    }

    // Class labels are not identities. Rank ALL remembered candidates, not
    // only matching labels. Require stronger visual evidence for label change.
    const rankings=new Map();
    items.forEach((item,index)=>{
      if(assigned.has(index))return;
      const candidates=[...records.values()]
        .filter(r=>(r.metadata||r.status==="pending"||r.status==="captured")&&!used.has(r.id)&&
          (r.seenFrame<0||r.seenFrame<frame-1))
        .map(r=>({r,d:remembered(r,item.descriptor),sameLabel:!r.localLabel||!item.object||r.localLabel===item.object}))
        .sort((a,b)=>a.d-b.d);
      rankings.set(index,candidates);
    });
    for(const [index,ranked] of rankings){
      const first=ranked[0];
      if(!first)continue;
      const threshold=first.sameLabel?reidentifyThreshold:Math.min(reidentifyThreshold,.075);
      if(first.d>threshold){
        if(!first.sameLabel&&first.d<=reidentifyThreshold)lastObservation.labelRejected++;
        else lastObservation.appearanceRejected++;
        continue;
      }
      // Margin is checked over every remembered candidate AND every unmatched
      // observation. Two similar arrivals cannot race to claim one cached ID.
      const ambiguousRecord=ranked[1]&&ranked[1].d-first.d<minMargin;
      const ambiguousObservation=[...rankings].some(([otherIndex,other])=>otherIndex!==index&&
        other.some(c=>c.r.id===first.r.id&&c.d-first.d<minMargin));
      if(ambiguousRecord||ambiguousObservation||used.has(first.r.id)){
        lastObservation.ambiguousRejected++;
        continue;
      }
      assigned.set(index,{r:first.r,reacquired:true,reliable:false});
      used.add(first.r.id);lastObservation.reidentified++;
    }
    let knownSeen=false;
    const visible=[];
    items.forEach((item,index)=>{
      const match=assigned.get(index);
      let best=match?.r;
      if(!best){
        best={
          id:idFactory(),localLabel:item.object??null,metadata:null,
          descriptor:item.descriptor,views:[item.descriptor],lastDescriptor:item.descriptor,velocity:null,status:"observing",
          seenCount:0,seenFrame:-1,lastSeen:now(),
          reidentified:false,boundingBox:null
        };
        records.set(best.id,best);
        lastObservation.newIds++;
      }
      const consecutive=best.seenFrame===frame-1;
      best.reidentified=match?.reacquired===true;
      best.seenCount=consecutive?best.seenCount+1:1;
      if(consecutive&&best.boundingBox&&!best.reidentified){
        const previous=best.boundingBox,current=item.boundingBox;
        const dx=current.x+current.width/2-previous.x-previous.width/2;
        const dy=current.y+current.height/2-previous.y-previous.height/2;
        const maxStep=Math.max(current.width,current.height,previous.width,previous.height)*.7;
        const length=Math.hypot(dx,dy),factor=length>maxStep?maxStep/length:1;
        const old=best.velocity;
        best.velocity={x:old ? .3*old.x+.7*dx*factor : dx*factor,y:old ? .3*old.y+.7*dy*factor : dy*factor};
      }else best.velocity=null;
      best.seenFrame=frame;
      best.lastSeen=now();
      best.boundingBox={...item.boundingBox};
      if(!best.localLabel&&item.object)best.localLabel=item.object;
      if(!best.metadata&&best.status==="observing"){
        // Remember the stable capture observation rather than freezing the
        // often partial first crop forever. Once pending/known, do not drift.
        if(best.seenCount===minObservations){best.descriptor=item.descriptor;best.views=[item.descriptor];}
      }
      if((best.metadata||best.status==="pending"||best.status==="captured")&&best.seenCount>=minObservations&&consecutive&&match?.reliable){
        const before=best.views;
        rememberView(best,item.descriptor);
        if(best.views!==before)lastObservation.viewsAdded++;
      }
      best.lastDescriptor=item.descriptor;
      if(best.metadata)knownSeen=true;
      visible.push(best);
    });
    pruneCapacity();
    // Refresh persistent lastSeen on actual re-observation, rate-limited to
    // avoid a synchronous localStorage write on every detector frame.
    if(knownSeen&&now()-lastPersistAt>=30_000)persist();
    for(const key of Object.keys(totals))totals[key]+=lastObservation[key];
    return visible.filter(r=>records.has(r.id)).map(publicRecord);
  }

  function setStatus(id,status) {
    pruneExpired();
    const r=records.get(id);
    if(!r)return null;
    r.status=status;
    persist();
    return publicRecord(r);
  }
  function attach(id,metadata) {
    pruneExpired();
    const r=records.get(id);
    if(!r)return null;
    if(!metadata || typeof metadata!=="object" || Array.isArray(metadata)) {
      throw new TypeError("Analyzer must return metadata object.");
    }
    // Keep metadata separate from a model's uncalibrated score.
    r.metadata=safeMetadata(metadata);
    r.status="known";
    persist();
    return publicRecord(r);
  }
  function suspend() {
    // Camera stop must not retain screen positions as identity anchors.
    // Keep the appearance descriptors and already attached metadata.
    pruneExpired();
    for(const r of records.values()) {
      r.boundingBox=null;
      r.seenCount=0;
      r.seenFrame=-1;
      r.velocity=null;
      r.lastDescriptor=r.descriptor;
      r.reidentified=false;
    }
    persist();
  }
  function clear() {
    records.clear();frame=0;
    expired=0;evictedKnown=0;evictedOther=0;
    lastObservation=emptyCounts();totals=emptyCounts();
    if(storage)try{storage.removeItem(storageKey);storageState="available";persistedCount=0;}catch{storageState="error";persistedCount=null;}
  }
  function forget(id) {
    const deleted=records.delete(id);
    persist();
    return deleted;
  }
  return {
    observe,attach,setStatus,suspend,clear,forget,
    get(id){pruneExpired();const r=records.get(id);return r?publicRecord(r):null;},
    diagnostics(){
      pruneExpired();
      return {total:records.size,known:[...records.values()].filter(r=>r.metadata).length,
        maxObjects,ttlMs,storageState,persistedCount,expired,evictedKnown,evictedOther,storedViews:[...records.values()].reduce((n,r)=>n+(r.views?.length??1),0),lastObservation:{...lastObservation},totals:{...totals}};
    },
    list:snapshots,
    get minObservations(){return minObservations;}
  };
}
