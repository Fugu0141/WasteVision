import test from "node:test";
import assert from "node:assert/strict";
import { WASTE_CHOICES, interpretWasteChoice, createDecisionAnalyzer } from "../src/adapters/decision.js";
import { createInferenceMetrics } from "../src/metrics.js";

function distribution(label, score, runner = "other") {
  const probabilities = Object.fromEntries(Object.keys(WASTE_CHOICES).map(k => [k, 0]));
  probabilities[label] = score;
  probabilities[runner] = 1 - score;
  return {selectedKey:label, probabilities};
}
test("a strong visual choice still requires confirmation and never verifies material", () => {
  const result = interpretWasteChoice(distribution("pet bottle", .9));
  assert.equal(result.label, "pet bottle");
  assert.equal(result.material, "unknown");
  assert.equal(result.materialConfidence, null);
  assert.equal(result.needsConfirmation, true);
});
test("ambiguous, other, or inconsistent choices abstain", () => {
  assert.equal(interpretWasteChoice(distribution("pet bottle", .53)).label, "unknown");
  assert.equal(interpretWasteChoice(distribution("other", .9, "paper")).label, "unknown");
  assert.equal(interpretWasteChoice({...distribution("paper", .9), selectedKey:"battery"}).label, "unknown");
  assert.throws(() => interpretWasteChoice({probabilities:{paper:1}}), /Invalid/);
  assert.throws(() => interpretWasteChoice(distribution("paper", .9), {minScore:2}), RangeError);
});
test("passes encoded JPEG bytes, serializes requests, and ignores cancelled work", async () => {
  let finish;
  let calls = 0;
  let closes = 0;
  const analyzer = createDecisionAnalyzer({
    async evaluateChoice(context, question) {
      assert.deepEqual([...context.imageBytes], [1,2,3]);
      assert.ok(question.criteria.battery);
      calls++;
      if (calls === 1) await new Promise(resolve => { finish = resolve; });
      return distribution("metal can", .85);
    },
    close() { closes++; }
  });
  const crop = {blob:new Blob([new Uint8Array([1,2,3])], {type:"image/jpeg"})};
  const abort = new AbortController();
  const first = analyzer.analyze({crop});
  const second = analyzer.analyze({crop, signal:abort.signal});
  await new Promise(resolve => setTimeout(resolve,0));
  assert.equal(calls,1);
  abort.abort();
  finish();
  assert.equal((await first).label,"metal can");
  assert.equal(await second,null);
  assert.equal(calls,1);
  await analyzer.close();
  await analyzer.close();
  assert.equal(closes,1);
  await assert.rejects(analyzer.analyze({crop}), /closed/);
});
test("rolling metrics omit invalid samples and use recent bounded latency", () => {
  const metrics = createInferenceMetrics({capacity:4});
  assert.equal(metrics.snapshot().p95Ms,null);
  for(const ms of [1000,10,20,30,40,NaN,-1]) metrics.record(ms);
  assert.deepEqual(metrics.snapshot(), {samples:4,medianMs:20,p95Ms:40});
  metrics.reset();
  assert.equal(metrics.snapshot().samples,0);
});

test("concurrent close calls await the same active model operation", async () => {
  let finish;
  let closes=0;
  const analyzer=createDecisionAnalyzer({
    async evaluateChoice(){await new Promise(resolve=>{finish=resolve;});return distribution("paper",.9);},
    close(){closes++;}
  });
  const task=analyzer.analyze({crop:{blob:new Blob(["x"])}});
  await new Promise(resolve=>setTimeout(resolve,0));
  const first=analyzer.close(),second=analyzer.close();
  assert.equal(first,second);
  assert.equal(closes,0);
  finish();
  assert.equal(await task,null);
  await Promise.all([first,second]);
  assert.equal(closes,1);
});
