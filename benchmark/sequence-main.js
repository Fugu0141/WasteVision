import { version as sdkVersion } from "../package.json";
import { FilesetResolver,ObjectDetector } from "@mediapipe/tasks-vision";
import { validateSequenceManifest,extractSequence,scoreExtractedSequence } from "../src/sequence.js";
import { REPLAY_PROFILE } from "../src/replay.js";
import { selectDetectors } from "../src/model-catalog.js";
import { populateDetectorSelect } from "../demo/model-controls.js";
const $=x=>document.getElementById(x),base=import.meta.env.BASE_URL;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
const pause=()=>new Promise(r=>setTimeout(r,0));
let latest=null,observations=null;
populateDetectorSelect($("detectorSelect"),{all:true});
const compact=r=>{
  const {episodes,requests,...rest}=r;
  const {byItem,...counts}=requests;
  return {...rest,requests:counts};
};
$("run").addEventListener("click",async()=>{
  $("run").disabled=true;$("detectorSelect").disabled=true;$("save").disabled=true;$("observations").disabled=true;latest=null;observations=null;$("output").textContent="—";
  try{
    const mf=$("manifest").files[0],selected=[...$("images").files];
    if(!mf||!selected.length)throw new Error("注釈と画像を選択してください");
    const files=new Map(selected.map(f=>[f.name,f]));
    if(files.size!==selected.length)throw new Error("Duplicate image filename");
    const manifest=JSON.parse(await mf.text()),sequences=validateSequenceManifest(manifest,files.keys());
    const scoreThreshold=Number($("threshold").value);
    if(!Number.isFinite(scoreThreshold)||scoreThreshold<0||scoreThreshold>1)throw new Error("Invalid threshold");
    const report={version:1,sdkVersion,modelRuntime:"MediaPipe Tasks Vision 1.2.3",browser:navigator.userAgent,
      hardwareConcurrency:navigator.hardwareConcurrency,manifestSha256:await hash(await mf.arrayBuffer()),
      exhaustiveTargets:manifest.exhaustiveTargets,profile:REPLAY_PROFILE,settings:{scoreThreshold,runningMode:"VIDEO",delegate:"CPU",temporalClassAgnostic:true},inputHashes:[],models:[]};
    for(const filename of new Set(sequences.flatMap(s=>s.frames.map(f=>f.file))))report.inputHashes.push(await hash(await files.get(filename).arrayBuffer()));
    report.inputHashes.sort();
    const replayExports=[];
    const wasm=await FilesetResolver.forVisionTasks(base+"wasm");
    for(const {id,file} of selectDetectors($("detectorSelect").value)){
      const model={id,sequences:[]};report.models.push(model);
      try{
        const response=await fetch(base+"models/"+file);
        if(!response.ok)throw new Error("Model fetch failed");
        const bytes=new Uint8Array(await response.arrayBuffer());
        model.sha256=await hash(bytes);model.bytes=bytes.byteLength;
        for(let n=0;n<sequences.length;n++){
          const sequence=sequences[n];
          const detector=await ObjectDetector.createFromOptions(wasm,{baseOptions:{modelAssetBuffer:bytes,delegate:"CPU"},runningMode:"VIDEO",scoreThreshold,maxResults:5});
          try{
            const extracted=await extractSequence({sequence,loadFrame:f=>createImageBitmap(files.get(f)),detect:(image,ts)=>
              (detector.detectForVideo(image,ts).detections??[]).map(d=>({object:d.categories?.[0]?.categoryName??"unknown",score:d.categories?.[0]?.score,boundingBox:d.boundingBox})),
              onProgress:(i,total)=>{$("status").textContent=id+" / "+(n+1)+": "+i+"/"+total;}});
            const scored=await scoreExtractedSequence(extracted,manifest.exhaustiveTargets);
            model.sequences.push({...scored,sequenceIndex:n,raw:compact(scored.raw),stable:compact(scored.stable)});
            // No names/IDs or observations in the aggregate report.
            delete model.sequences[n].raw.name;delete model.sequences[n].stable.name;
            replayExports.push({model:id,sequenceIndex:n,raw:extracted.raw,stable:extracted.stable});
          }finally{detector.close();}
          await pause();
        }
      }catch(e){model.error=String(e);}
      $("output").textContent=JSON.stringify(report,null,2);
    }
    latest=report;observations={version:1,manifestSha256:report.manifestSha256,replays:replayExports};
    $("output").textContent=JSON.stringify(report,null,2);$("status").textContent=report.models.some(m=>m.error)?"完了（一部モデルでエラー）":"評価完了";
    $("save").disabled=false;$("observations").disabled=!replayExports.length;
  }catch(e){$("status").textContent="評価失敗: "+e.message;}
  finally{$("run").disabled=false;$("detectorSelect").disabled=false;}
});
function download(data,name){
  if(!data)return;const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$("save").onclick=()=>download(latest,"wastevision-sequence-report.json");
$("observations").onclick=()=>download(observations,"wastevision-sequence-observations.json");
