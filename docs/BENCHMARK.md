# V2.0 Preview 2 — evaluation protocol

This milestone adds measurement tooling, not a claim of accuracy improvement.
Use the same held-out photos on each device. RF-DETR and a supervised
waste-specific model remain later experiments. No dataset images are bundled;
collect photographs with appropriate permission/licensing and do not publish
identifying images or filenames unintentionally.

## Run

```sh
npm install
npm run prepare:assets
npm run dev
```

Open /benchmark.html on localhost or HTTPS. Select a manifest JSON and all
the corresponding image files. Do not include the same filename twice.
Optional: select the trusted EmbeddingGemma 2 Text Vision 440M model file for
crop classification with WebGPU. Select Run, then save the report JSON.
Images and report remain local unless you explicitly share them.

Manifest example (write this as a .json file, replace values with actual annotations):

```json
{
  "version": 1,
  "images": [
    {"file": "bottle-01.jpg", "itemId": "item-001", "boxes": [
      {"label": "bottle", "box": [0.15, 0.1, 0.5, 0.65]}
    ], "detailLabel": "pet bottle"},
    {"file": "empty.jpg", "itemId": "scene-001", "boxes": [], "detailLabel": "unknown"}
  ]
}
```

- Boxes use normalized [x, y, width, height] in the **display-oriented** image.
- Annotate all visible COCO target objects; use exact model class names.
  Empty boxes is only correct for a negative image with no target objects.
- Use the same itemId for all views of the same physical object. Split by
  physical item, not photo; do not tune thresholds on the held-out test.
- detailLabel is optional, and means this **whole image is a prepared crop of
  one object**. Allowed: pet bottle, glass bottle, metal can, paper carton,
  paper, plastic packaging, food scraps, battery, unknown. For evaluating
  detection on full scenes, omit detailLabel. Evaluate crops separately to
  avoid conflating detector misses with crop classification performance.
- The same corpus and SHA-256 checksums should be used on all devices.

## Metrics and limitations

Each detector is initialized independently with CPU delegate, one unmeasured
warmup, score threshold 0.01, and max 100 results. Report includes model byte
count, SHA-256, asset-read time (cache/network dependent), Task init time,
first-inference time, warm p50/p95 and raw predictions. Image decode and report
serialization are outside the detector timing. Runtime models may share WASM
or browser caches, so init numbers are not fresh-tab cold boot measurements.
Repeat runs in alternating order/fresh tabs for rigorous latency evaluation.

AP50 and AP50:95 use 101-point interpolated precision, one-to-one matching,
non-crowd annotations, and classes present in ground truth; absent-class
predictions are counted separately. Not official COCO mAP; does not implement
crowd, area or maxDets handling or full COCO labels. Empty ground truth yields
null AP. Detection threshold is intentionally different from camera mode for
scoring ranking; also evaluate the streaming mode on actual video.

Crop results report per-class precision, recall, F1, macro F1 for represented
known classes, accepted precision and coverage, including false accepts on
unknowns. No accepted samples => null accepted precision. Default abstention
thresholds are provisional. Scores are visual candidates, not material
measurements. Model hash requires a temporary full-size in-memory buffer.
Low-memory/WebGPU-incompatible devices may not support the optional classifier.

Manual report metadata: exact device and OS, test browser, device temperature,
battery and actual video scan rate over 15 minutes. The page reports browser
user agent and hardware concurrency, not physical device temperature/battery.

## Review findings and gating

- Pre.1 used mock-based adapter tests only; no actual GPU classification
  proven. Separate detector browser smoke from useful accuracy evaluation.
- Fixed concurrent analyzer close calls to wait on the same completion promise.
- No benchmark data provided yet; use 30+ distinct items/class and distractors.
- Actual browser/physical-device evaluation is required before merging into main.
- CI runs a separate synthetic-input browser smoke with all three real detector
  weights. Run locally with `npx playwright install chromium`,
  `npm run build`, then `npm run test:browser`. Its one synthetic image is
  not meaningful recognition accuracy or latency evidence.

## TACO / OpenLitterMap pilot — waste proposal recall

COCO-trained detectors have no explicit labels for many litter classes.
Comparing their labels directly against TACO waste labels would produce
misleading mAP. Instead, we test whether each annotated litter item has
an overlapping detector box, regardless of its predicted label.

Setup (Python with Pillow 13.0.0):
```sh
python3 -m pip install Pillow==13.0.0
python3 scripts/prepare-taco.py
npm install
npm run prepare:assets
npm run build
npx playwright install chromium
node scripts/smoke-benchmark.mjs evaluation-data/taco-pilot/manifest.json
```

The benchmark page also accepts this manifest with its local images.
The pilot selects 5 distinct source images from each of 5 target groups
(bottles, cans, cups, wraps and paper/cartons), total 25 images, without
using model predictions. All non-crowd litter annotations in each selected
image are included (not just the target that qualified the image).
Selection is deterministic by fixed seed and pinned TACO revision+annotation
SHA-256. A download/orientation failure fails the run rather than silently
replacing the image. Image bytes are SHA-256 checked at inference time.
Photos are resized to a maximum 1280px edge, orientation checked against
source annotation dimensions; image metadata is removed.

The source-image IDs are distinct, not verified physical-item identities.
The pilot is exploratory, not representative of all waste categories,
Japanese household waste, or a held-out training split for future models.
Battery and food-scrap class coverage requires separate local data collection.
Selection is limited to TACO records with the OpenLitterMap attribution
marker and official OLM image URL. The annotation/metadata source is
[TACO](https://github.com/pedropro/TACO), Pedro F. Proença and Pedro Simões,
[TACO paper](https://arxiv.org/abs/2003.06975), with OpenLitterMap & Contributors
(ODbL source marker). Individual photo rights may differ from database
licensing; use this local pilot for research evaluation only. Do not
redistribute the image files, and review individual terms before other uses.
No source photos or annotated manifest are shipped in the repository or
uploaded as CI artifacts; the public report contains only aggregate metrics
and checksums.

For proposal mode the score threshold is 0.35 and max results is 8
(the scanner settings), still-image CPU inference. Report class-independent
maximum one-to-one matching at IoU 0.3, 0.5 and 0.75, per-category recall,
positive images with any matched item, and proposal counts. These are
localization recall measurements, **not** classification accuracy, precision
or COCO mAP. TACO does not exhaustively annotate non-waste objects, so
unmatched proposals are not called false positives.

The pilot CI is run on pushes to the preview branch; the normal synthetic
smoke remains for all branches. Real-device video timing, temperature,
independent crop classification (including unknowns), and a broader
predeclared evaluation corpus are still required.

## V2.0 改訂計画との関係

この文書は pre.2 の評価手順と探索評価の記録を保持する。今後の主評価は [改訂版 V2.0 計画](V2-PLAN.md) に従い、Trash Samurai 相当の撮影条件で位置検出・追跡・個体の再同定・解析問い合わせ回数を測定する。屋外ごみの位置再現率や分類器単独の評価は補助データとして扱う。

pre.3 のアプリ相当の検出設定・物理個体/セッション分割・個体記憶のリプレイについては [PRE3-EVALUATION.md](PRE3-EVALUATION.md) を参照。

### モデル選択（pre.3）

静止画・画像列で検出器1種類または全種類を選択できる。静止画の詳細分類は初期値で無効、明示選択により公式の440Mモデルを取得するかローカルファイルを選ぶ。評価時は取得バイトをSHA-256で記録する。オンライン取得は実験機能、約388MBの転送とハッシュ計算時の一時メモリが必要なため、スマートフォンの検出・追跡評価では無効が推奨。
