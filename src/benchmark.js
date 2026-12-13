// Benchmark inputs are local, manually annotated images. Coordinates normalized [x,y,w,h].
export function validateManifest(manifest, filenames) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.images) || !manifest.images.length)
    throw new TypeError("Expected version 1 and at least one image.");
  if (manifest.task !== undefined && !["coco-detection", "waste-proposal", "trash-detection"].includes(manifest.task))
    throw new Error("Unknown benchmark task.");
  const names = new Set();
  const available = new Set(filenames);
  for (const image of manifest.images) {
    if (typeof image.file !== "string" || !available.has(image.file) || names.has(image.file) ||
        typeof image.itemId !== "string" || !image.itemId.trim() ||
        !Array.isArray(image.boxes)) throw new Error("Invalid or duplicate file/item/boxes: " + image.file);
    names.add(image.file);
    for (const b of image.boxes) {
      if (typeof b.label !== "string" || !b.label.trim() ||
          !Array.isArray(b.box) || b.box.length !== 4 ||
          b.box.some(v => !Number.isFinite(v) || v < 0 || v > 1) ||
          b.box[2] <= 0 || b.box[3] <= 0 ||
          b.box[0]+b.box[2] > 1.000001 || b.box[1]+b.box[3] > 1.000001)
        throw new Error("Invalid annotation: " + image.file);
    }
  }
  if (manifest.task === "trash-detection") {
    if (manifest.exhaustiveTargets !== true)
      throw new Error("Trash detection requires exhaustive target annotations, including empty images.");
    const itemSplits = new Map(), sessionSplits = new Map();
    for (const image of manifest.images) {
      if (!["train", "validation", "test"].includes(image.split) ||
          typeof image.sessionId !== "string" || !image.sessionId.trim())
        throw new Error("Missing split/sessionId: " + image.file);
      const check = (map,id) => {
        if (map.has(id) && map.get(id) !== image.split) throw new Error("Split leakage: " + id);
        map.set(id,image.split);
      };
      check(sessionSplits,image.sessionId);
      const seen = new Set();
      for (const b of image.boxes) {
        if (typeof b.itemId !== "string" || !b.itemId.trim() || seen.has(b.itemId))
          throw new Error("Missing or duplicate physical itemId: " + image.file);
        seen.add(b.itemId);
        check(itemSplits,b.itemId);
      }
    }
  }
  return manifest.images;
}

export function boxIoU(a,b) {
  const w = Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]));
  const h = Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));
  const intersection=w*h;
  const union=a[2]*a[3]+b[2]*b[3]-intersection;
  return union>0 ? intersection/union : 0;
}

// Simple COCO-style 101-point interpolated AP for exhaustive, non-crowd annotations.
// Not the official COCO evaluator: no crowd/area/maxDets handling.
export function evaluateDetection(images, predictions) {
  const classes = [...new Set(images.flatMap(i=>i.boxes.map(b=>b.label)))].sort();
  const rows = new Map(images.map(i=>[i.file,i]));
  const flat=Object.entries(predictions).flatMap(([file,entries])=>{
    if (!rows.has(file)) throw new Error("Unexpected prediction file: "+file);
    return entries.map(entry=>({...entry,file}));
  });
  if (images.some(i=>!Object.hasOwn(predictions,i.file))) throw new Error("Missing image predictions");
  if (flat.some(p=>typeof p.label!=="string" || !Number.isFinite(p.score) || p.score<0 || p.score>1 ||
    !Array.isArray(p.box) || p.box.length!==4 || p.box.some(v=>!Number.isFinite(v)) ||
    p.box[2]<=0 || p.box[3]<=0)) throw new Error("Invalid prediction");
  const apFor = (label,threshold) => {
    const truth=new Map(images.map(i=>[i.file,i.boxes.filter(b=>b.label===label)]));
    const total=[...truth.values()].reduce((sum,a)=>sum+a.length,0);
    const used=new Map(images.map(i=>[i.file,new Set()]));
    const sorted=flat.filter(p=>p.label===label).sort((a,b)=>b.score-a.score);
    let tp=0,fp=0;
    const curve=[];
    for(const prediction of sorted) {
      const boxes=truth.get(prediction.file), matched=used.get(prediction.file);
      let best=-1, overlap=threshold;
      for(let i=0;i<boxes.length;i++) {
        if(matched.has(i)) continue;
        const iou=boxIoU(prediction.box,boxes[i].box);
        if(iou>=overlap){best=i;overlap=iou;}
      }
      if(best>=0){matched.add(best);tp++;}else fp++;
      curve.push({precision:tp/(tp+fp),recall:tp/total});
    }
    const ap=Array.from({length:101},(_,i)=>curve.reduce((max,p)=>p.recall>=i/100?Math.max(max,p.precision):max,0))
      .reduce((a,b)=>a+b,0)/101;
    return {ap,tp,fp,fn:total-tp};
  };
  const perClass=classes.map(label=>{
    const levels=Array.from({length:10},(_,i)=>apFor(label,(50+5*i)/100));
    return {label,ap50:levels[0].ap,ap50to95:levels.reduce((s,r)=>s+r.ap,0)/10,...Object.fromEntries(["tp","fp","fn"].map(k=>[k,levels[0][k]]))};
  });
  const mean=key=>perClass.length?perClass.reduce((s,r)=>s+r[key],0)/perClass.length:null;
  return {ap50:mean("ap50"),ap50to95:mean("ap50to95"),perClass,
    outOfTaxonomyPredictions:flat.filter(p=>!classes.includes(p.label)).length};
}

export function evaluateClassification(rows) {
  if (!rows.length) return {samples:0,coverage:null,acceptedPrecision:null,macroF1:null,perClass:[]};
  const labels=[...new Set(rows.map(r=>r.expected))].sort();
  const accepted=rows.filter(r=>r.predicted!=="unknown");
  const correct=accepted.filter(r=>r.expected===r.predicted).length;
  const perClass=labels.filter(l=>l!=="unknown").map(label=>{
    const tp=rows.filter(r=>r.expected===label&&r.predicted===label).length;
    const fp=rows.filter(r=>r.expected!==label&&r.predicted===label).length;
    const fn=rows.filter(r=>r.expected===label&&r.predicted!==label).length;
    return {label,precision:tp+fp?tp/(tp+fp):null,recall:tp/(tp+fn),f1:2*tp/(2*tp+fp+fn)};
  });
  return {samples:rows.length,coverage:accepted.length/rows.length,
    acceptedPrecision:accepted.length?correct/accepted.length:null,
    macroF1:perClass.length?perClass.reduce((s,r)=>s+r.f1,0)/perClass.length:null,perClass};
}

// Waste annotations are not exhaustive COCO labels. Measure only localization
// recall, independent of predicted class, at the same threshold/budget as the scanner.
export function evaluateWasteProposals(images, predictions, thresholds = [0.3, 0.5, 0.75]) {
  if (images.some(i=>!Object.hasOwn(predictions,i.file))) throw new Error("Missing image predictions");
  const total = images.reduce((n,i)=>n+i.boxes.length,0);
  const classes = [...new Set(images.flatMap(i=>i.boxes.map(b=>b.label)))].sort();
  const results = thresholds.map(iou=>{
    let matched=0, proposals=0, matchedImages=0, positiveImages=0;
    const byClass = new Map(classes.map(c=>[c,{label:c,total:0,matched:0}]));
    for (const image of images) {
      // Maximum-cardinality one-to-one bipartite matching prevents a box
      // counting multiple pieces of litter or a greedy ordering bias.
      const preds=predictions[image.file];
      const target=image.boxes;
      proposals+=preds.length;
      if(target.length)positiveImages++;
      const adj=target.map(t=>preds.map((p,i)=>({i,overlap:boxIoU(t.box,p.box)}))
        .filter(p=>p.overlap>=iou).sort((a,b)=>b.overlap-a.overlap).map(p=>p.i));
      const matchedTargets=new Map();
      function augment(targetIndex, seen) {
        for(const predictionIndex of adj[targetIndex]){
          if(seen.has(predictionIndex))continue;
          seen.add(predictionIndex);
          if(!matchedTargets.has(predictionIndex)||augment(matchedTargets.get(predictionIndex),seen)){
            matchedTargets.set(predictionIndex,targetIndex);return true;
          }
        }
        return false;
      }
      for(let t=0;t<target.length;t++)augment(t,new Set());
      const found=new Set(matchedTargets.values());
      matched+=found.size;
      if(found.size)matchedImages++;
      target.forEach((t,index)=>{
        const row=byClass.get(t.label);row.total++;
        if(found.has(index))row.matched++;
      });
    }
    return {iou,matched,total,recall:total?matched/total:null,positiveImages,matchedImages,
      proposals,proposalsPerImage:images.length?proposals/images.length:null,
      perClass:[...byClass.values()].map(row=>({...row,recall:row.matched/row.total}))};
  });
  return {metric:"class_agnostic_proposal_recall_not_precision",results};
}

// Only use for exhaustively annotated target objects. Unmatched proposals are
// false target proposals, not necessarily incorrect generic COCO detections.
export function evaluateTrashDetection(images, predictions, thresholds = [0.3,0.5,0.75]) {
  const proposal = evaluateWasteProposals(images,predictions,thresholds);
  return {metric:"exhaustive_target_localization",results:proposal.results.map(r=>({
    ...r, falseTargetProposals:r.proposals-r.matched,
    precision:r.proposals?r.matched/r.proposals:null,
    falseTargetProposalsPerImage:images.length?(r.proposals-r.matched)/images.length:null,
    missedTargets:r.total-r.matched
  }))};
}
