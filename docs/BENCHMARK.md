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
