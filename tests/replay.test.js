import test from "node:test";
import assert from "node:assert/strict";
import { replayMemory,validateReplay } from "../src/replay.js";
import { fixtures } from "../benchmark/memory-fixtures.js";
const run=name=>replayMemory(fixtures.find(f=>f.name===name));
test("reference replay measures cached result restoration and request count",async()=>{
  const r=await run("same-item-return");
  assert.equal(r.memory.revisits,1);
  assert.equal(r.memory.correctRestorations,1);
  assert.equal(r.requests.calls,1);
  assert.equal(r.memory.simulatedRestoreDelay.p95Ms,0);
});
test("reference replay detects the existing identical-descriptor false reuse",async()=>{
  const r=await run("identical-appearance-replacement");
  assert.equal(r.memory.negativeEpisodes,1);
  assert.equal(r.memory.falseReuseEpisodes,1);
  assert.equal(r.requests.byItem.B,undefined);
});
test("reference replay restores label-change and distinguishes another appearance",async()=>{
  const a=await run("same-item-label-change"),b=await run("different-color-replacement");
  assert.equal(a.memory.correctRestorations,1);
  assert.equal(a.requests.byItem.A,1);
  assert.equal(b.memory.falseReuseEpisodes,0);
  assert.equal(b.requests.byItem.B,1);
});
test("result delivered while out of view can be restored without another call",async()=>{
  const r=await run("return-while-pending");
  assert.equal(r.memory.revisits,1);
  assert.equal(r.memory.correctRestorations,1);
  assert.equal(r.requests.calls,1);
});
test("replay rejects malformed annotations or over-budget detections",()=>{
  assert.throws(()=>validateReplay({version:1,name:"bad",frames:[{truth:[],detections:Array(6).fill({})}]}),/too many/);
  assert.throws(()=>validateReplay({version:1,name:"bad",frames:[{truth:[{itemId:"",box:[0,0,1,1]}],detections:[]}]}),/truth/);
});

test("short-gap replay restores known result without another request",async()=>{
  const r=await run("short-gap-return");
  assert.equal(r.memory.correctRestorations,1);
  assert.equal(r.requests.calls,1);
});

test("motion tracking keeps ID on a nearby non-overlapping box",async()=>{
  const r=await run("continuous-motion-jump");
  assert.equal(r.tracking.consecutiveMatchedIdSwitches,0);
  assert.equal(r.requests.calls,1);
});
test("stable additional view can restore the same individual",async()=>{
  const r=await run("alternate-view-return");
  assert.equal(r.memory.correctRestorations,1);
  assert.equal(r.requests.calls,1);
});
test("two simultaneous indistinguishable arrivals must not steal the old result",async()=>{
  const r=await run("simultaneous-ambiguous-twins");
  assert.equal(r.memory.allWrongReuseEpisodes,0);
  assert.equal(r.requests.calls,3);
});
