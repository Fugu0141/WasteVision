// Single allowlist for model preparation, demo and benchmarks.
const known = [
  {id:"efficientdet-lite0",name:"EfficientDet Lite0",file:"efficientdet_lite0.tflite",input:320,precision:"int8",note:"基準・軽量",
    expectedSha256:"0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb",
    url:"https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite"},
  {id:"efficientdet-lite2",name:"EfficientDet Lite2",file:"efficientdet_lite2.tflite",input:448,precision:"int8",note:"比較・高解像度",
    expectedSha256:"b3f50554cb0ea559e90328845f7d9ba4d13c8bff372914d24e06bc8bb72fa896",
    url:"https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/int8/latest/efficientdet_lite2.tflite"},
  {id:"ssd-mobilenet-v2",name:"SSD MobileNet V2",file:"ssd_mobilenet_v2_float16.tflite",input:256,precision:"float16",note:"比較・軽量候補",
    expectedSha256:"ee21e12bfdc464100c6008c865ab8294f6a04162e6ed2e11986f1175b02cfab2",
    url:"https://storage.googleapis.com/mediapipe-models/object_detector/ssd_mobilenet_v2/float16/1/ssd_mobilenet_v2.tflite"}
];
export const DETECTOR_MODELS=Object.freeze(known.map(Object.freeze));
export const DEFAULT_DETECTOR="efficientdet-lite0";
export function getDetector(id){
  const m=DETECTOR_MODELS.find(m=>m.id===id);
  if(!m)throw new Error("Unknown detector: "+id);
  return m;
}
export const selectDetectors=id=>id==="all"?DETECTOR_MODELS:[getDetector(id)];
// Official Google-linked Hugging Face distribution. Optional, not a detector;
// unpinned upstream main URL for exploratory use only.
export const DETAIL_MODEL=Object.freeze({
  id:"embeddinggemma2-440m",name:"EmbeddingGemma 2 Text Vision 440M",sizeMB:388,
  url:"https://huggingface.co/litert-community/embeddinggemma-2-text-vision-440m-litert-lm/resolve/main/embeddinggemma-2-text-vision-440m.litertlm"
});
export function resolveDetailSelection(mode,file){
  if(mode==="none")return null;
  if(mode==="online")return {modelUrl:DETAIL_MODEL.url};
  if(mode==="local"){
    if(!file || !file.size || typeof file.stream!=="function")throw new Error("詳細認識用の .litertlm ファイルを選択してください。");
    return {modelFile:file};
  }
  throw new Error("Unknown detail model mode");
}
