import {
  createMediaPipeDetector, createWasteScanner, getObjectDisplayName
} from "../src/index.js";
import { createEmbeddingGemmaAnalyzer } from "../src/adapters/decision.js";
import { createInferenceMetrics } from "../src/metrics.js";
import { drawTrackedOverlay } from "../src/overlay.js";
import { createObjectRegistry } from "../src/identity.js";
import { createAutoRecognition } from "../src/extensions/auto-recognition.js";
import { getDetector,resolveDetailSelection } from "../src/model-catalog.js";
import { populateDetectorSelect,setupDetailSelection } from "./model-controls.js";

const $ = id => document.getElementById(id);
const video = $("camera");
const overlay = $("overlay");
const startButton = $("start");
const stopButton = $("stop");
const modelMode = $("modelMode");
const status = $("status");
const decisionModel = $("decisionModel");
const detailMode = $("detailMode");
populateDetectorSelect(modelMode);
const updateDetailUi=setupDetailSelection(detailMode,decisionModel,$("detailNotice"));
let activeDetectorModel=null;
const metrics = createInferenceMetrics();
const performanceNote = $("performance");
let detailAnalyzer = null;
let detailModelSource = null;
const primary = $("primary");
const results = $("results");
const json = $("json");
const copyButton = $("copy");
const tracked = $("trackedObjects");
const memoryNote = $("memoryNote");
const clearButton = $("clearMemory");
const lastCrop = $("lastCrop");
const cropInfo = $("cropInfo");
startButton.dataset.sdkReady = "true";

let scanner = null;
let previewUrl = null;
let storage = null;
try { storage = window.localStorage; } catch { /* disabled browser storage */ }

const registry = createObjectRegistry({
  storage,
  ttlMs:24*60*60*1000,
  maxObjects:60,
  minObservations:3
});
const labels = {
  observing:"検出中", pending:"解析待ち", known:"記録済み",
  captured:"切り出し済み", error:"解析エラー", unresolved:"判定不明"
};

function updateMemoryUi({visible,records}) {
  const known=records.filter(r=>r.status==="known").length;
  const diagnostics=registry.diagnostics();
  const persistence=diagnostics.storageState==="available"?"端末保存済み "+diagnostics.persistedCount+"件":
    diagnostics.storageState==="error"?"端末保存に失敗（メモリ内のみ）":diagnostics.storageState==="unverified"?"端末保存は未確認":"メモリ内のみ";
  memoryNote.textContent = "現在の検出: " + visible.length + "件 / 記録: " +
    known + "件 / 処理待ち: " + visible.filter(r=>r.status==="pending").length +
    "件 / "+persistence+" / 期限切れ "+diagnostics.expired+"件 / 認識済み容量削除 "+diagnostics.evictedKnown+"件。写真は保存しません。";
  if (scanner?.running) drawTrackedOverlay(overlay,video,visible);
  tracked.replaceChildren();
  if(!visible.length) {
    const li=document.createElement("li");
    li.textContent="まだ物体がありません。カメラに物体を向けてください。";
    tracked.append(li);
  }
  for(const r of visible) {
    const li=document.createElement("li");
    li.className="tracked-"+r.status;
    const knownLabel = typeof r.metadata?.label==="string" ? r.metadata.label :
      (r.localLabel||"unknown");
    li.textContent="● "+labels[r.status]+" / #"+r.id.slice(0,8)+
      " / "+getObjectDisplayName(knownLabel)+
      (r.metadata?.source==="embeddinggemma2_decision_experimental"
        ? " / 詳細認識候補 "+Math.round(r.metadata.choiceScore*100)+"%（未校正）" : "")+
      (r.reidentified?"（再登場）":"");
    tracked.append(li);
  }
  json.textContent=JSON.stringify({
    memoryDiagnostics:diagnostics,
    activeObjects:visible,
    storedObjects:records.map(({boundingBox,...r})=>r),
    detectorModel:activeDetectorModel?.id??null,
    detectorProfile:{fps:5,maxResults:5,scoreThreshold:0.4,maxConcurrent:2},
    detailModelSource:typeof detailModelSource==="string"?detailModelSource:detailModelSource?"user-selected-file":null,
    activeProvider:detailAnalyzer ? "embeddinggemma2_decision_experimental" : "local_detector_label_only",
    detectorMetrics:metrics.snapshot()
  },null,2);
}
const pipeline=createAutoRecognition({
  video, registry,
  onUpdate:updateMemoryUi,
  onCrop:({id,crop})=>{
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    previewUrl=URL.createObjectURL(crop.blob);
    lastCrop.src=previewUrl;
    lastCrop.hidden=false;
    cropInfo.textContent="自動切り出し: #"+id.slice(0,8)+
      " / "+crop.width+"×"+crop.height+"px / "+crop.blob.size+"bytes" +
      "（端末外への画像送信なし）";
  },
  maxConcurrent:2,
  analyze:async (request)=>{
    if(detailAnalyzer){const result=await detailAnalyzer.analyze(request);return result?.label==="unknown"?null:result;}
    return {label:request.localLabel ?? "unknown", material:"unknown",
      needsConfirmation:true, source:"local_detector_label_only"};
  },
  onError:error=>console.error("Object analysis failed:",error)
});
updateMemoryUi({visible:[],records:registry.list()});

function render(result) {
  primary.textContent=result.text
    ? getObjectDisplayName(result.text)+" / "+result.text
    : "認識中…";
  pipeline.ingest(result.detections);
  results.replaceChildren();
  const stats=metrics.snapshot();
  performanceNote.textContent=stats.samples
    ? "検出推論時間: 中央値 "+stats.medianMs.toFixed(1)+" ms / p95 "+stats.p95Ms.toFixed(1)+" ms ("+stats.samples+"件)"
    : "推論時間: —";
  const count=result.detections.length;
  const li=document.createElement("li");
  li.textContent="ローカル物体検出: "+count+"件。"+
    "認識した物体に色付きの枠とIDを付け、自動で切り出します。";
  results.append(li);
}
function releaseScanner() {
  scanner?.dispose();
  scanner=null;
  pipeline.pause();
  startButton.disabled=false;
  stopButton.disabled=true;
  modelMode.disabled=false;
  detailMode.disabled=false;
  updateDetailUi();
  // Keep registry and outstanding async results across camera restarts.
}
function explainError(error) {
  if(!window.isSecureContext)return "HTTPSまたはlocalhostで開いてください。";
  if(error?.name==="NotAllowedError")return "カメラの許可が必要です。";
  return error?.message??String(error);
}
startButton.addEventListener("click",async()=>{
  startButton.disabled=true;
  modelMode.disabled=true;
  detailMode.disabled=true;
  decisionModel.disabled=true;
  metrics.reset();
  status.textContent="カメラの許可を確認しています…";
  try {
    const base=import.meta.env.BASE_URL;
    const detectorModel=getDetector(modelMode.value);
    const options=resolveDetailSelection(detailMode.value,decisionModel.files[0]);
    const source=options?.modelFile??options?.modelUrl??null;
    if(source!==detailModelSource) {
      if(pipeline.pendingCount) throw new Error("解析中です。終了を待つか記録を消去してください。");
      await detailAnalyzer?.close();
      detailAnalyzer=null;
      detailModelSource=null;
      if(options) {
        status.textContent=options.modelUrl?"詳細認識モデルを取得・初期化しています（約388MB）…":"詳細認識モデルを読み込んでいます…";
        detailAnalyzer=await createEmbeddingGemmaAnalyzer({wasmPath:base+"decision-wasm",...options});
        detailModelSource=source;
      }
    }
    activeDetectorModel=detectorModel;
    scanner=createWasteScanner({
      video,overlay,
      detectorFactory:async()=>{
        const detector=await createMediaPipeDetector({
          wasmPath:base+"wasm",
          modelUrl:base+"models/"+detectorModel.file,
          scoreThreshold:0.4,maxResults:5
        });
        return {
          async detect(video,timestamp) {
            const start=performance.now();
            try { return await detector.detect(video,timestamp); }
            finally { metrics.record(performance.now()-start); }
          },
          close:()=>detector.close()
        };
      },
      fps:5,
      temporal:{minObservations:3,windowSize:5,classAgnostic:true},
      onCameraReady:()=>{
        status.textContent="カメラ接続成功。端末内AIを初期化しています…";
      },
      onResult:render,
      onError:error=>{
        console.error(error);
        status.textContent="認識エラー: "+explainError(error);
        releaseScanner();
      }
    });
    await scanner.start();
    stopButton.disabled=false;
    status.textContent="スキャン中（"+detectorModel.name+"）。"+(detailAnalyzer?"詳細認識あり（実験）":"物体検出のみ")+"。黄＝観測、青＝返信待ち、緑＝保存済み。";
  }catch(error) {
    console.error(error);
    status.textContent="開始できません: "+explainError(error);
    releaseScanner();
  }
});
stopButton.addEventListener("click",()=>{
  releaseScanner();
  status.textContent="カメラを停止しました。認識記録は残っています。";
});
clearButton.addEventListener("click",()=>{
  pipeline.clear();
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  previewUrl=null;
  lastCrop.hidden=true;
  lastCrop.removeAttribute("src");
  cropInfo.textContent="切り出し画像は保持していません。";
});
copyButton.addEventListener("click",async()=>{
  try{
    await navigator.clipboard.writeText(json.textContent);
    copyButton.textContent="コピーしました";
  }catch{
    copyButton.textContent="コピーできませんでした";
  }
});
window.addEventListener("pagehide",()=>{
  pipeline.dispose();
  void detailAnalyzer?.close();
  scanner?.dispose();
  if(previewUrl)URL.revokeObjectURL(previewUrl);
});
