# WasteVision V2.0 — design and release plan

Date: 2026-12-13. Initial implementation: 2.0.0-pre.1; current: 2.0.0-pre.2 (benchmark tooling).

## Goal

Improve recognition coverage without losing the web-first, private, local SDK
and real-time overlay. Preserve the detector, temporal stabilization, crop,
identity and async metadata APIs. No cloud inference by default. Material and
municipality disposal rules remain distinct from visual identification.

## Architecture

1. Fast detector (EfficientDet Lite0 CPU default; Lite2 comparison) supplies
   boxes and provisional labels. Existing normalized detector contract stays.
2. Existing registry associates observations and crops stable objects only.
3. Optional detail analyzer classifies JPEG crops using MediaPipe Decision Maker
   1.4.0 + EmbeddingGemma 2 Text Vision 440M, with prewarmed candidate
   descriptions and single-flight execution. No free-text generation.
4. Choice probabilities are experimental visual evidence; abstain when top
   score < 0.65, margin < 0.20, "other" wins, or output is inconsistent.
   Thresholds are provisional, NOT calibrated on a waste dataset.
   Always leave material unknown and require confirmation. Candidate scores
   are not measured probabilities of material composition.
5. Host app consumes metadata on the original ID. Existing visual identity
   heuristics may confuse similar items; don't treat an ID as ground truth.

## Models and deployment

| Candidate | Purpose | Decision |
| --- | --- | --- |
| EfficientDet Lite0/2 | COCO boxes; established local baseline | Retain |
| SSD MobileNetV2 (256x256) | Faster low-end baseline, lower accuracy | Measure later |
| EmbeddingGemma 2 Text Vision 440M | Crop classification, semantic search | Optional preview |
| RF-DETR Nano | Waste-specific fine-tuning, ONNX experiment | Evaluate export/runtime/license |
| Waste-trained lightweight detector/classifier | New classes and lower resource targets | Train after dataset design |

EmbeddingGemma 2 440M is ~388 MB in LiteRT-LM format and requires WebGPU in
Web Decision Maker. It does not output bounding boxes. The 270M text-only
variant is inapplicable; 740M includes audio and is unnecessarily larger.
Do not auto-download this large model. The demo accepts a user-selected
trusted local .litertlm file and hosts only the SDK WASM assets. Browsers
without WebGPU can use the detector-only mode by deselecting/reloading the
page. Third-party runtime telemetry and connection behavior require network
audit; never promise completely offline operation prior to that audit.
Default camera processing sends no crops to an application server.

Reference docs (checked 2026-12-13):
- https://developers.googleblog.com/en/on-device-structured-decisions-in-google-ai-edge-gallery/
- https://developers.google.com/edge/mediapipe/solutions/decision/decision_maker
- https://huggingface.co/litert-community/embeddinggemma-2-text-vision-440m-litert-lm
- https://developers.google.com/edge/mediapipe/solutions/vision/object_detector
- https://rfdetr.roboflow.com/

Review licenses and exact weight versions/checksums before distributing models.
WasteVision's original source remains MIT.

## Milestones

- pre.1: optional real second-stage analyzer adapter, demo local file selection,
  confidence/margin abstention, detector timing, existing SDK compatibility,
  unit tests. Real WebGPU inference and physical device testing pending.
- pre.2: [benchmark runner](BENCHMARK.md) implemented for Lite0/Lite2/SSD and optional crop recognition; a 25-image TACO/OpenLitterMap proposal pilot is prepared; broader corpus collection, actual device testing and further models pending. Compare
  RF-DETR Nano and zero-shot vs lightweight supervised classifier; validate
  cold startup, model footprint and battery/thermal load. Collect locally
  licensed waste photos, separate train/validation/test by physical item.
- pre.3: class-agnostic proposals or user-chosen ROI for unseen objects.
  COCO boxes still gate automatic recognition in pre.1. Investigate OCR and
  recycling-mark models, distinguish visible cues from verified materials.
- beta: calibrated reject policy, confusion matrix per class and unknowns,
  optional semantic re-ID (do not replace physical identity with similarity),
  Web Worker execution where supported, device-aware scheduling and reliable
  fallback, offline install/cache and privacy review.
- 2.0 release: device acceptance criteria met, docs, reproducible model assets,
  no regressions, no material/disposal certainty without independent evidence.

## Provisional acceptance goals, not measured results

Use Pixel 7 Pro (Android Chrome), Surface Go 4 (Ubuntu Chrome), and an iOS
Safari device if available; lower-end CPU-only browser must retain basic mode.
On the same held-out photos/video run every candidate; report native device,
browser, runtime, model hash, precision and input size. At least 30 distinct
items per candidate class plus non-waste/ambiguous distractors; for detection,
annotate boxes and report mAP50:95; for detail classification report macro F1,
per-class precision/recall, reject rate and precision among accepted cases.
Target accepted precision >= 90% and report coverage (avoid rejecting all).
Record cold start, p50/p95 detector latency, crop classification p50/p95,
actual scan interval, memory, model download and temperature/battery over
15 minutes; initial targets: detector p95 <= 150 ms and detail p95 <= 2 s
on supported WebGPU devices. Adjust only with measured evidence.
Verify camera denial, cancellation, missing WebGPU, bad model files, no stale
ID attachment, clearing records, and no photo upload in network traces.

## Preview usage

Run npm install, npm run prepare:assets, npm run dev. Open HTTPS or localhost.
Use a trusted 440M model from the link above and select the .litertlm in the
demo before starting. The model is optional; no file gives baseline behavior.
To reclassify already remembered objects under another model, clear records.
The default demo no longer fabricates a delayed AI reply. Basic mode records
the local detector label with explicit provenance; neither mode verifies
materials. Class selection does not imply local disposal advice.

SDK:
```js
import { createEmbeddingGemmaAnalyzer } from "waste-vision/adapters/decision";
const detail = await createEmbeddingGemmaAnalyzer({
  wasmPath: "./decision-wasm", modelUrl: "./models/embeddinggemma2-vision.litertlm"
});
// Pass detail.analyze to createAutoRecognition({video, registry, analyze}).
// Await detail.close() when finished.
```
