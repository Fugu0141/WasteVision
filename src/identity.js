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
  d.histogram.length === 12 && typeof d.hash === "string" &&
  d.hash.length === 64 && d.aspect > 0;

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
  const emptyCounts=()=>({tracked:0,reidentified:0,newIds:0,labelRejected:0,appearanceRejected:0,ambiguousRejected:0});
  let lastObservation=emptyCounts(),totals=emptyCounts();

  const persist = () => {
    if (!storage) return;
    try {
      const entries = [...records.values()]
        .filter(r => r.metadata && validDescriptor(r.descriptor))
        .sort((a,b)=>b.lastSeen-a.lastSeen)
        .slice(0,maxObjects).map(r => ({
          id:r.id, localLabel:r.localLabel, descriptor:r.descriptor,
          metadata:r.metadata, lastSeen:r.lastSeen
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
    const items=observations.filter(item=>item.boundingBox&&validDescriptor(item.descriptor));
    const assigned=new Map(),used=new Set();
    const edges=[];
    // First reserve spatially continuous tracks across the whole frame.
    // A new arrival must not steal a record from a later visible observation.
    items.forEach((item,index)=>{
      for(const r of records.values()){
        if(r.seenFrame<0||r.seenFrame<frame-3||!r.boundingBox)continue;
        const iou=intersectionOverUnion(r.boundingBox,item.boundingBox);
        if(iou>0.24&&appearanceDistance(r.descriptor,item.descriptor)<0.28)edges.push({r,index,iou});
      }
    });
    edges.sort((a,b)=>b.iou-a.iou);
    for(const {r,index} of edges){
      if(assigned.has(index)||used.has(r.id))continue;
      assigned.set(index,{r,reacquired:false});used.add(r.id);lastObservation.tracked++;
    }
    items.forEach((item,index)=>{
      if(assigned.has(index))return;
      // A single missed observation is enough to be out of sight. The old
      // three-frame exclusion prevented short-gap returns at a new location.
      const candidates=[...records.values()]
        .filter(r=>(r.metadata||r.status==="pending"||r.status==="captured")&&!used.has(r.id)&&
          (r.seenFrame<0||r.seenFrame<frame-1))
        .map(r=>({r,d:appearanceDistance(r.descriptor,item.descriptor)}));
      const sameLabel=c=>!c.r.localLabel||!item.object||c.r.localLabel===item.object;
      const ranked=candidates.filter(sameLabel).sort((a,b)=>a.d-b.d);
      const first=ranked[0];
      if(first&&first.d<=reidentifyThreshold&&(!ranked[1]||ranked[1].d-first.d>=minMargin)){
        assigned.set(index,{r:first.r,reacquired:true});used.add(first.r.id);lastObservation.reidentified++;
      }else{
        if(first&&first.d<=reidentifyThreshold)lastObservation.ambiguousRejected++;
        else if(candidates.some(c=>!sameLabel(c)&&c.d<=reidentifyThreshold))lastObservation.labelRejected++;
        else if(candidates.length)lastObservation.appearanceRejected++;
      }
    });
    let knownSeen=false;
    const visible=[];
    items.forEach((item,index)=>{
      const match=assigned.get(index);
      let best=match?.r;
      if(!best){
        best={
          id:idFactory(),localLabel:item.object??null,metadata:null,
          descriptor:item.descriptor,status:"observing",
          seenCount:0,seenFrame:-1,lastSeen:now(),
          reidentified:false,boundingBox:null
        };
        records.set(best.id,best);
        lastObservation.newIds++;
      }
      best.reidentified=match?.reacquired===true;
      best.seenCount=(best.seenFrame===frame-1)?best.seenCount+1:1;
      best.seenFrame=frame;
      best.lastSeen=now();
      best.boundingBox={...item.boundingBox};
      if(!best.localLabel&&item.object)best.localLabel=item.object;
      if(!best.metadata&&best.status!=="pending"&&best.status!=="captured"){
        best.status="observing";
        // Remember the stable capture observation rather than freezing the
        // often partial first crop forever. Once pending/known, do not drift.
        if(best.seenCount===minObservations)best.descriptor=item.descriptor;
      }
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
        maxObjects,ttlMs,storageState,persistedCount,expired,evictedKnown,evictedOther,lastObservation:{...lastObservation},totals:{...totals}};
    },
    list:snapshots,
    get minObservations(){return minObservations;}
  };
}
