// Experimental crop-level recognition; this does not locate objects or verify materials.
export const WASTE_CHOICES = Object.freeze({
  "pet bottle": "A typical clear plastic beverage bottle, including its cap and label.",
  "glass bottle": "A visibly glass beverage bottle or jar.",
  "metal can": "A metal drink can or food tin.",
  "paper carton": "A paper-based drink carton or cardboard package.",
  "paper": "Loose paper, newspaper or paper bag.",
  "plastic packaging": "A plastic wrapper, tray, bag or other plastic packaging.",
  "food scraps": "Discarded food or organic kitchen waste.",
  "battery": "A household battery or rechargeable cell.",
  "other": "Other item, ambiguous image, background, or no clearly visible waste item."
});

export function interpretWasteChoice(result, { minScore = 0.65, minMargin = 0.20 } = {}) {
  if (![minScore, minMargin].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError("Decision thresholds must be between 0 and 1.");
  }
  const probabilities = result?.probabilities;
  const ranked = Object.keys(WASTE_CHOICES).map(label => {
    const score = probabilities?.[label];
    return { label, score };
  });
  if (ranked.some(({score}) => !Number.isFinite(score) || score < 0 || score > 1) ||
      Math.abs(ranked.reduce((sum, item) => sum + item.score, 0) - 1) > 0.01) {
    throw new Error("Invalid decision probability distribution.");
  }
  ranked.sort((a,b) => b.score - a.score);
  const [first, second] = ranked;
  const accepted = first.label !== "other" && first.label === result.selectedKey &&
    first.score >= minScore && first.score - second.score >= minMargin;
  return {
    label: accepted ? first.label : "unknown",
    candidate: first.label,
    choiceScore: first.score,
    margin: first.score - second.score,
    evidence: "visual_choice",
    material: "unknown",
    materialConfidence: null,
    needsConfirmation: true,
    source: "embeddinggemma2_decision_experimental"
  };
}

/** Serialize model calls; AbortSignal suppresses results, not native GPU execution. */
export function createDecisionAnalyzer(instance, thresholds = {}) {
  if (typeof instance?.evaluateChoice !== "function") throw new TypeError("DecisionMaker required.");
  let closed = false;
  let closePromise;
  let queue = Promise.resolve();
  const question = { criteria: { ...WASTE_CHOICES }, normalizePrior: true };
  const analyze = ({crop,signal}) => {
    if (closed) return Promise.reject(new Error("Decision analyzer is closed."));
    const task = queue.then(async () => {
      if (closed || signal?.aborted) return null;
      const imageBytes = new Uint8Array(await crop.blob.arrayBuffer());
      if (closed || signal?.aborted) return null;
      const started = performance.now();
      const result = await instance.evaluateChoice({imageBytes}, question);
      if (closed || signal?.aborted) return null;
      return { ...interpretWasteChoice(result, thresholds), inferenceMs: performance.now() - started };
    });
    queue = task.catch(() => {});
    return task;
  };
  return {
    analyze,
    close() {
      if (!closePromise) {
        closed = true;
        closePromise = queue.then(() => instance.close?.());
      }
      return closePromise;
    }
  };
}

/** Lazy loading keeps the decision runtime out of the basic scanner path.
 * Only a caller-provided trusted model URL or file is used; no default remote model.
 */
export async function createEmbeddingGemmaAnalyzer({
  wasmPath = "./decision-wasm", modelUrl, modelFile, minScore, minMargin
} = {}) {
  if (Boolean(modelUrl) === Boolean(modelFile)) throw new TypeError("Provide one modelUrl or modelFile.");
  if (!globalThis.navigator?.gpu) throw new Error("WebGPU is required for EmbeddingGemma 2 on Web.");
  const { DecisionMaker, FilesetResolver } = await import("@mediapipe/tasks-decision");
  const wasm = await FilesetResolver.forDecisionTasks(wasmPath);
  const instance = await DecisionMaker.createFromOptions(wasm, {
    baseOptions: modelFile
      ? { modelAssetBuffer: modelFile.stream().getReader(), delegate: "GPU" }
      : { modelAssetPath: modelUrl, delegate: "GPU" },
    ...(modelFile ? {modelAssetSize: modelFile.size} : {}),
    maxNumTokens: 512
  });
  try {
    await instance.prewarmChoice({ criteria: { ...WASTE_CHOICES }, normalizePrior: true });
    return createDecisionAnalyzer(instance, {minScore,minMargin});
  } catch (error) {
    instance.close();
    throw error;
  }
}
