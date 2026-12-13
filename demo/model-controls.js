import { DEFAULT_DETECTOR,DETECTOR_MODELS,DETAIL_MODEL } from "../src/model-catalog.js";
export function populateDetectorSelect(select,{all=false}={}){
  select.replaceChildren();
  if(all)select.add(new Option("すべて比較", "all"));
  for(const model of DETECTOR_MODELS)
    select.add(new Option(model.name+" — "+model.note,model.id));
  select.value=all?"all":DEFAULT_DETECTOR;
}
export function setupDetailSelection(select,file,notice){
  select.replaceChildren(new Option("使用しない（推奨）","none"),
    new Option(DETAIL_MODEL.name+" — 約"+DETAIL_MODEL.sizeMB+"MB・オンライン取得","online"),
    new Option("手元の .litertlm ファイル","local"));
  function update(){
    file.hidden=select.value!=="local";
    file.disabled=select.value!=="local";
    notice.textContent=select.value==="online"?
      "実行時に公式配布元から約388MBを読み込みます。WebGPU対応端末と通信環境が必要です。写真の送信は行いません。":
      select.value==="local"?"信頼できる .litertlm ファイルを指定してください。ウェブ実行はWebGPUが必要です。":
      "詳細分類は不要です。Trash Samuraiの位置検出・追跡・再認識の評価にはこちらを使用してください。";
  }
  select.value="none";
  select.addEventListener("change",update);
  update();
  return update;
}
