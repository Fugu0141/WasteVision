import { cp, mkdir, rename, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const wasmSource = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmDestination = join(root, "public", "wasm");
const modelDirectory = join(root, "public", "models");
const models = [
  {
    filename: "efficientdet_lite0.tflite",
    sha256: "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb",
    url: "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite"
  },
  {
    filename: "efficientdet_lite2.tflite",
    sha256: "b3f50554cb0ea559e90328845f7d9ba4d13c8bff372914d24e06bc8bb72fa896",
    url: "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/int8/latest/efficientdet_lite2.tflite"
  },
  {
    filename: "ssd_mobilenet_v2_float16.tflite",
    sha256: "ee21e12bfdc464100c6008c865ab8294f6a04162e6ed2e11986f1175b02cfab2",
    url: "https://storage.googleapis.com/mediapipe-models/object_detector/ssd_mobilenet_v2/float16/1/ssd_mobilenet_v2.tflite"
  }
];

await mkdir(wasmDestination, { recursive: true });
await cp(wasmSource, wasmDestination, { recursive: true, force: true });
const decisionWasm = join(root, "public", "decision-wasm");
await mkdir(decisionWasm, { recursive: true });
await cp(join(root, "node_modules", "@mediapipe", "tasks-decision", "wasm"),
  decisionWasm, { recursive: true, force: true });
await mkdir(modelDirectory, { recursive: true });
for (const model of models) {
  const destination = join(modelDirectory, model.filename);
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  try {
    const cached = await readFile(destination);
    if (digest(cached) === model.sha256) continue;
    console.warn(model.filename + ": cached checksum differs; refreshing from upstream.");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  console.log("Downloading " + model.filename + " for on-device inference...");
  const response = await fetch(model.url);
  if (!response.ok) throw new Error(model.filename + ": HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (digest(bytes) !== model.sha256) throw new Error(model.filename + ": unexpected SHA-256; review upstream artifact before updating.");
  const temporary = destination + ".partial";
  await writeFile(temporary, bytes);
  await rename(temporary, destination);
}
console.log("Self-hosted MediaPipe WASM and EfficientDet and SSD MobileNet model variants are ready.");
