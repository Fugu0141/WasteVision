import { version as sdkVersion } from "../package.json";
import { FilesetResolver, ObjectDetector } from "@mediapipe/tasks-vision";
import { createEmbeddingGemmaAnalyzer, WASTE_CHOICES } from "../src/adapters/decision.js";
import { createInferenceMetrics } from "../src/metrics.js";
import { validateManifest, evaluateDetection, evaluateClassification, evaluateWasteProposals, evaluateTrashDetection } from "../src/benchmark.js";

import { selectDetectors,resolveDetailSelection } from "../src/model-catalog.js";
import { populateDetectorSelect,setupDetailSelection } from "../demo/model-controls.js";
const base=import.meta.env.BASE_URL;
const $=id=>document.getElementById(id);
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const elapsed=start=>performance.now()-start;
populateDetectorSelect($("detectorSelect"),{all:true});
const updateDetailUi=setupDetailSelection($("detailMode"),$("detail"),$("detailNotice"));
async function detectModel(model,images,files,task,settings) {
  const loadStart=performance.now();
  const response=await fetch(base+"models/"+model.file);
  if(!response.ok) throw new Error("Model download failed: "+response.status);
  const bytes=new Uint8Array(await response.arrayBuffer());
  const assetReadMs=elapsed(loadStart);
  const sha256=await hash(bytes);
  const initStart=performance.now();
  const wasm=await FilesetResolver.forVisionTasks(base+"wasm");
  const detector=await ObjectDetector.createFromOptions(wasm,{
    baseOptions:{modelAssetBuffer:bytes,delegate:"CPU"},
    runningMode:"IMAGE",scoreThreshold:settings.scoreThreshold,maxResults:settings.maxResults
  });
  const initMs=elapsed(initStart), timings=createInferenceMetrics({capacity:images.length});
  const predictions=Object.create(null);
  let firstInferenceMs;
  try {
    const first=await createImageBitmap(files.get(images[0].file));
    try {const start=performance.now();detector.detect(first);firstInferenceMs=elapsed(start);}
    finally{first.close();}
    for(const item of images) {
      const bitmap=await createImageBitmap(files.get(item.file));
      try {
        const start=performance.now();
        const result=detector.detect(bitmap);
        timings.record(elapsed(start));
        predictions[item.file]=(result.detections??[]).flatMap(d=>{
          const c=d.categories?.[0],b=d.boundingBox;
          return c&&b&&b.width>0&&b.height>0?[{label:c.categoryName,score:c.score,
            box:[b.originX/bitmap.width,b.originY/bitmap.height,b.width/bitmap.width,b.height/bitmap.height]}]:[];
        });
      }finally{bitmap.close();}
      // Yield between images, keep processing sequential.
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    return {...model,delegate:"CPU",bytes:bytes.byteLength,sha256,assetReadMs,initMs,firstInferenceMs,
      warmLatency:timings.snapshot(),accuracy:task==="trash-detection"?evaluateTrashDetection(images,predictions):task==="waste-proposal"?evaluateWasteProposals(images,predictions):evaluateDetection(images,predictions),predictions};
  }finally{detector.close();}
}

async function detailModel(options,images,files) {
  const crops=images.filter(i=>i.detailLabel!==undefined);
  if(!crops.length) throw new Error("No detailLabel crops");
  if(crops.some(i=>i.detailLabel!=="unknown"&&(!Object.hasOwn(WASTE_CHOICES,i.detailLabel)||i.detailLabel==="other")))
    throw new Error("Invalid detailLabel");
  if(!navigator.gpu)throw new Error("WebGPU is required for detail recognition");
  let file=options.modelFile;
  if(options.modelUrl){
    $("status").textContent="公式配布元から詳細認識モデルを取得しています（約388MB）…";
    const response=await fetch(options.modelUrl);
    if(!response.ok)throw new Error("Detail model download failed: "+response.status);
    file=await response.blob();
  }
  // Hashing a large model requires a temporary full-size buffer; do this before GPU init.
  const sha256=await hash(await file.arrayBuffer());
  const start=performance.now();
  const analyzer=await createEmbeddingGemmaAnalyzer({wasmPath:base+"decision-wasm",modelFile:file});
  const initMs=elapsed(start),timings=createInferenceMetrics({capacity:crops.length}),rows=[];
  try {
    const warmup=await analyzer.analyze({crop:{blob:files.get(crops[0].file)}});
    for(const item of crops) {
      const result=await analyzer.analyze({crop:{blob:files.get(item.file)}});
      timings.record(result.inferenceMs);
      rows.push({file:item.file,expected:item.detailLabel,predicted:result.label,
        candidate:result.candidate,score:result.choiceScore,margin:result.margin});
    }
    return {id:"embeddinggemma2-440m",delegate:"GPU",bytes:file.size,sha256,modelSource:options.modelUrl??"user-selected-file",initMs,
      firstInferenceMs:warmup.inferenceMs,warmLatency:timings.snapshot(),accuracy:evaluateClassification(rows),rows};
  }finally{await analyzer.close();}
}

let latest=null;
$("run").addEventListener("click",async()=>{
  $("run").disabled=true;$("save").disabled=true;$("detectorSelect").disabled=true;$("detailMode").disabled=true;$("detail").disabled=true;latest=null;$("output").textContent="—";
  try {
    const manifestFile=$("manifest").files[0],selected=[...$("images").files];
    const models=selectDetectors($("detectorSelect").value),detailOptions=resolveDetailSelection($("detailMode").value,$("detail").files[0]);
    if(!manifestFile||!selected.length)throw new Error("マニフェストと画像を選択してください。");
    const files=new Map(selected.map(f=>[f.name,f]));
    if(files.size!==selected.length)throw new Error("Duplicate image filenames");
    const manifest=JSON.parse(await manifestFile.text());
    const allImages=validateManifest(manifest,files.keys());
    const task=manifest.task??"coco-detection";
    const split=task==="trash-detection"?$("split").value:null;
    const images=split?allImages.filter(i=>i.split===split):allImages;
    if(!images.length)throw new Error("選択した分割に画像がありません。");
    const settings=task==="trash-detection"?{scoreThreshold:Number($("threshold").value),maxResults:5,oneWarmup:true}:
      task==="waste-proposal"?{scoreThreshold:.35,maxResults:Number($("proposalBudget").value),oneWarmup:true}:{scoreThreshold:.01,maxResults:100,oneWarmup:true};
    if(!Number.isFinite(settings.scoreThreshold)||settings.scoreThreshold<0||settings.scoreThreshold>1)throw new Error("無効な検出しきい値");
    const report={schemaVersion:1,task,dataset:manifest.dataset??null,createdAt:new Date().toISOString(),sdkVersion,
      browser:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency,
      deviceMemoryGiB:navigator.deviceMemory??null,modelRuntime:"MediaPipe Tasks Vision 1.2.3 / Decision 1.4.0",
      manifestSha256:await hash(await manifestFile.arrayBuffer()),imageSha256:Object.create(null),
      images:images.length,uniqueItemIds:new Set(task==="trash-detection"?images.flatMap(i=>i.boxes.map(b=>b.itemId)):images.map(i=>i.itemId)).size,
      split,settings,models:[]};
    for(const i of images) {
      report.imageSha256[i.file]=await hash(await files.get(i.file).arrayBuffer());
      if(i.imageSha256 && i.imageSha256!==report.imageSha256[i.file]) throw new Error("Image checksum mismatch: "+i.file);
    }
    for(const model of models) {
      $("status").textContent="評価中: "+model.id;
      try{report.models.push(await detectModel(model,images,files,task,settings));}
      catch(error){report.models.push({...model,error:String(error)});}
      $("output").textContent=JSON.stringify(report,null,2);
    }
    if(detailOptions){
      $("status").textContent="評価中: EmbeddingGemma 2";
      try{report.models.push(await detailModel(detailOptions,images,files));}
      catch(error){report.models.push({id:"embeddinggemma2-440m",error:String(error)});}
    }
    latest=report;$("output").textContent=JSON.stringify(report,null,2);
    $("status").textContent=report.models.some(m=>m.error)?"完了（一部モデルでエラー）":"評価完了";
    $("save").disabled=false;
  }catch(error){$("status").textContent="評価失敗: "+error.message;}
  finally{$("run").disabled=false;$("detectorSelect").disabled=false;$("detailMode").disabled=false;updateDetailUi();}
});
$("save").addEventListener("click",()=>{
  if(!latest)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(latest,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="wastevision-benchmark.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
