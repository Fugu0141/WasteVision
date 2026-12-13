// Rolling, memory-bounded detector latency metrics (not camera frame rate).
export function createInferenceMetrics({capacity = 120} = {}) {
  if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("Invalid capacity.");
  const samples = [];
  return {
    record(ms) {
      if (!Number.isFinite(ms) || ms < 0) return;
      samples.push(ms);
      if (samples.length > capacity) samples.shift();
    },
    snapshot() {
      if (!samples.length) return {samples:0, medianMs:null, p95Ms:null};
      const sorted = [...samples].sort((a,b) => a-b);
      const quantile = p => sorted[Math.ceil(p * sorted.length)-1];
      return {samples:samples.length, medianMs:quantile(0.5), p95Ms:quantile(0.95)};
    },
    reset() { samples.length = 0; }
  };
}
