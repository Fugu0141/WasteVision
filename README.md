# WasteVision

**V2.0 RC1 — Lightweight object detection, tracking & memory SDK (release candidate)**

カメラに映った物体を自動でマークし、**物体ID / 色付きAR風枠 / 画像の自動切り出し / 非同期の認識結果 / 再登場時の結果再表示**を試すJavaScript SDKです。

[**Open mobile demo**](https://fugu0141.github.io/WasteVision/) · [**Technical guide**](docs/AUTO-TRACKING.md)

## What's new / V2.0 RC1

- 軽量位置検出（SSD MobileNet V2 / Lite0）を優先。既定モデルはLite0のまま。詳細認識モデルは任意。
- 短時間の移動予測、最大4視点の特徴記憶、検出ラベル変化に強い再照合、双方向の曖昧一致棄却。
- 自動解析の失敗・未判定を最大2回の試行と待機時間で制御し、追加の試行は明示操作で可能。
- 合成リプレイでID切り替わりと重複解析を比較。実機での同一個体保証は行わない。
- [V2.0 RC1 評価・移行ガイド](docs/V2-RC1.md)。正式公開・マージはレビュー後。

## What's new / V2.0 Preview 3（評価基盤の第一段階）

- Trash Samurai向けの最大5枠・クラス非依存の対象検出評価、物理個体/セッションによるデータ分割の検証を追加。
- `/sequence.html` で注釈付き画像列を実検出器（VIDEOモード）・実特徴量から評価。時間安定化前後の再認識を比較。
- `npm run benchmark:memory` で既存個体記憶の合成観測リプレイを実行し、復元、誤再利用、模擬AI回数を計測。
- 当時の評価基盤。後続の追跡・記憶の改良はRC1に収録。
- [pre.3 基準評価とデータ形式](docs/PRE3-EVALUATION.md)
- [実機報告に基づく個体記憶の監査・診断方法](docs/MEMORY-AUDIT.md)

## What's new / V2.0 Preview 2

- Lite0 / Lite2 / SSD MobileNetV2 を同一画像から比較するローカル評価ページ（`/benchmark.html`）。
- モデルと画像のSHA-256、初期化・初回・ウォーム推論時間、簡易APと分類のF1・棄却率を記録。
- 任意の詳細認識モデルも画像クロップ単位で比較可能。
- TACO / OpenLitterMap の公開研究データを用いた25画像のごみ位置再現率パイロット。画像はリポジトリに含めません。
- [ベンチマークの実行方法・評価上の注意](docs/BENCHMARK.md)

## What's new / V2.0 Preview 1

- 既存の検出・ID追跡を残し、切り出し画像を別のAIで分類する二段階構成。
- Google MediaPipe Decision Maker 1.4.0 + EmbeddingGemma 2 Text Vision 440M をオプションで利用（WebGPU必須、モデルは約388MB）。
- pre.1ではモデルファイルを選択しない場合は従来の検出ラベルのみ。pre.3では明示選択した場合のみオンライン取得も可能。
- 不確実な分類は unknown とし、材質は常に未確定。実機のモデル推論と精度は未検証。
- 検出推論時間の中央値・p95を表示。性能改善の証明には実機比較が必要です。

**V2.0 の新方針:** Trash Samurai の利用方法を基準に、物体の位置検出・追跡・高速な再同定を三つの柱として改良します。実機報告に基づきSSD MobileNet V2とEfficientDet Lite0を優先し、都立AIなどのアプリ側識別処理と連携する軽量な位置検出・追跡・記憶に集中します。詳細分類モデルは任意の実験機能とし、正式な検出器や特徴量の採用は比較評価後に決定します。

[改訂版 V2.0 設計・ロードマップ](docs/V2-PLAN.md)

## v0.4から継続する機能

- **撮影ボタンは不要**：検出物体が3フレーム連続して見つかれば、その領域だけを最大640pxのJPEGに自動切り出しします。
- **非同期**：アプリ側が渡す解析関数にJPEGを渡し、返信を待つ間もカメラ映像・AR表示は止めません。返信したメタデータは元の物体IDへ付与します。
- **色付きの枠**：黄＝観測中、青＝返信待ち、緑＝記録済み。
- **再登場**：物体が画面外に出て再び現れたとき、色・模様・縦横比などの軽量な特徴量と照合し、以前の物体IDを再表示します。**似た物体を取り違える可能性があります。**
- **端末内保存**：記録したID・特徴量・結果をブラウザのlocalStorageに最大24時間保存。**元画像とJPEGは保存しません。** 画面から記録を消去できます。
- **AIは交換可能**：標準SDK自身は写真を外部に送信しません。都立AIなどの通信は別の任意拡張です。

詳細認識モデルなしの場合は物体検出済みラベルを記録します。モデルを選択した場合は実AIを呼び出す新しい実験経路を使用します。精度改善は実機・データセットでの検証待ちです。

## SDK imports

| Import path | Role |
|---|---|
| waste-vision | Camera, local object detection, basic detection results |
| waste-vision/identity | Optional local object ID registry, reidentification, localStorage |
| waste-vision/appearance | Optional color/texture descriptor and local cropped JPEG |
| waste-vision/extensions/auto-recognition | Optional asynchronous crop-to-metadata linking |
| waste-vision/adapters/decision | Optional local image-choice analyzer |
| waste-vision/metrics | Rolling detection latency metrics |
| waste-vision/geometry | Pixel-level geometry from masks |
| waste-vision/extensions/segmentation | Optional tap-guided segmentation (former v0.3 experiment) |
| waste-vision/extensions/hybrid | Optional remote AI transport (excluded from default demo) |

## Local development

Node.js 20.19+ or 22.12+.

~~~sh
git clone https://github.com/Fugu0141/WasteVision.git
cd WasteVision
npm install
npm run dev
~~~

`npm run dev` automatically executes `prepare:assets` before starting Vite, downloads the three allowlisted detector weights from Google, and verifies their SHA-256 checksums. Cached matching files are reused.

### モデル選択

- ライブ画面から EfficientDet Lite0（初期値）、Lite2、SSD MobileNet V2 を選ぶ。比較用に検出約5回/秒、最大5枠、しきい値0.4、同時解析最大2件へ統一した（実際のTrash Samurai側のしきい値は未確認）。
- 詳細認識は初期値「使用しない」。位置検出・追跡・個体記憶の評価には不要。
- 詳細認識の「EmbeddingGemma 2 Text Vision 440M — オンライン取得」を選択して実行すると、公式Hugging Face配布元のモデル（約388MB）を読み込みます。WebGPU必須。選択しただけでは取得せず、画像をモデル配布元へ送信する処理もない。ブラウザの通信環境に依存し、キャッシュ永続性は保証しない。上流のmain URLを使う試験経路であり、ライブではハッシュ検証済みの配布とは異なる。
- オンライン取得が失敗する場合は、[公式配布元](https://huggingface.co/litert-community/embeddinggemma-2-text-vision-440m-litert-lm) の .litertlm ファイルを入手し「手元のファイル」を選択する。実機のWebGPU推論は未検証。
- 静止画 / 画像列の評価ページでも一つの検出モデルまたは全モデル比較を選択可能。静止画の詳細分類をオンライン取得で試す場合は端末メモリに余裕を持たせる（ダウンロードとSHA-256計算で一時メモリを使用する）。
- モデルを変えて独立した比較を行う際は停止後「記録を消去」で過去結果を消去する。自動消去はしない。

Open http://localhost:5173 in a browser. A phone needs HTTPS for camera permission; GitHub Pages is an example.

The optional MagicTouch segmentation model used by the old v0.3 module can be prepared separately with npm run prepare:segmentation.

## v0.4 async integration

~~~js
import { createObjectRegistry } from "waste-vision/identity";
import { createAutoRecognition } from "waste-vision/extensions/auto-recognition";

// Pass these to your existing createWasteScanner onResult callback.
const memory = createObjectRegistry({
  storage: localStorage,   // omit for memory-only storage
  maxObjects: 60,
  ttlMs: 24 * 60 * 60 * 1000
});

const pipeline = createAutoRecognition({
  video: document.querySelector("video"),
  registry: memory,
  onCrop({id,crop}) {
    console.log("JPEG crop:",id,crop.blob,crop.width,crop.height);
  },
  async analyze({id,crop,localLabel,signal}) {
    // App-specific model, or an explicitly authorized external provider.
    // This example intentionally returns the local detector hint only.
    return {label:localLabel,material:"unknown",source:"example"};
  },
  onUpdate({visible}) {
    console.log("AR object records:",visible);
  }
});

// In createWasteScanner({..., onResult(result) {...}}):
pipeline.ingest(result.detections);

// On camera stop: keep memory and pending replies while clearing stale positions.
pipeline.pause();

// To remove all locally stored records: pipeline.clear()
// To release pending work: pipeline.dispose()
~~~

The automatic crop is associated with an ID, and an async response is
attached to **that same ID** even if the object has left the frame.

## Limitations and privacy

- Automatic recognition still requires the existing detector to detect a
  bounding box. Truly novel objects outside COCO classes will not enter the
  automatic tracker until a class-agnostic detector is added.
- Local appearance-based reidentification is **heuristic**. Two visually
  identical cans/bottles may be confused; changes in lighting, pose or
  occlusion can defeat a match. This is not 3D AR world anchoring.
- Bounding-box crop may include background. Pixel dimensions are not physical
  centimeters; materials PET/glass/metal cannot be verified from a label.
- Stored appearance features can still be privacy-relevant, although raw
  photos are not persisted. The default demo has a clear-memory control.
- Crops are never automatically uploaded. Integrating an outside AI requires
  separate app-side permission and safe credential handling.
- Real-device reidentification accuracy and heat/battery impact have not yet
  been measured; GitHub Actions checks do not substitute for field tests.

Older design and implementation documentation:
[Object geometry v0.3](docs/UNKNOWN-OBJECT-IMPLEMENTATION.md),
[Unknown-object strategy](docs/UNKNOWN-OBJECT-STRATEGY.md),
[Optional Hybrid Vision](docs/PHASE-3-HYBRID.md),
[Architecture](docs/ARCHITECTURE.md).

## Development

~~~sh
npm test
npm run build
~~~

**V2.0 RC1** — Feature freeze candidate; actual app and device acceptance pending.

## License

WasteVisionのオリジナルソースコードおよびドキュメントは **MIT License** で公開しています。詳細は [LICENSE](LICENSE) を参照してください。

**注意：** MITライセンスは、外部ライブラリ（MediaPipeなど）やダウンロードする学習済みAIモデルのライセンスを変更するものではありません。再配布時は各依存物のライセンス・利用条件も個別に確認してください。
