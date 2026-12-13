import { cp, mkdir, rename, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DETECTOR_MODELS } from "../src/model-catalog.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const wasmSource = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmDestination = join(root, "public", "wasm");
const modelDirectory = join(root, "public", "models");
const models = DETECTOR_MODELS;

await mkdir(wasmDestination, { recursive: true });
await cp(wasmSource, wasmDestination, { recursive: true, force: true });
const decisionWasm = join(root, "public", "decision-wasm");
await mkdir(decisionWasm, { recursive: true });
await cp(join(root, "node_modules", "@mediapipe", "tasks-decision", "wasm"),
  decisionWasm, { recursive: true, force: true });
await mkdir(modelDirectory, { recursive: true });
for (const model of models) {
  const destination = join(modelDirectory, model.file);
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  try {
    const cached = await readFile(destination);
    if (digest(cached) === model.expectedSha256) continue;
    console.warn(model.file + ": cached checksum differs; refreshing from upstream.");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  console.log("Downloading " + model.file + " for on-device inference...");
  const response = await fetch(model.url);
  if (!response.ok) throw new Error(model.file + ": HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (digest(bytes) !== model.expectedSha256) throw new Error(model.file + ": unexpected SHA-256; review upstream artifact before updating.");
  const temporary = destination + ".partial";
  await writeFile(temporary, bytes);
  await rename(temporary, destination);
}
console.log("Self-hosted MediaPipe WASM and EfficientDet and SSD MobileNet model variants are ready.");
