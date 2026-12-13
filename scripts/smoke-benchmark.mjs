// Browser integration smoke, not an accuracy benchmark. Requires Playwright Chromium.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { resolve, dirname } from "node:path";
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
const manifestPath=process.argv[2];
const trashSmoke=!manifestPath&&process.env.TRASH_SMOKE==="1";
const singleSmoke=!manifestPath&&process.env.SINGLE_MODEL_SMOKE==="1";
const url="http://127.0.0.1:4175";
const server=spawn(process.execPath,["node_modules/vite/bin/vite.js","preview","--host","127.0.0.1","--port","4175","--strictPort"],{stdio:"inherit"});
let browser;
try {
  for(let attempt=0;;attempt++) {
    try{if((await fetch(url+"/benchmark.html")).ok)break;}catch{}
    if(attempt===50)throw new Error("Vite preview startup failed");
    await sleep(200);
  }
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const page=await browser.newPage();
  if(singleSmoke){
    const modelRequests=[];
    page.on("request",r=>{if(r.url().includes("embeddinggemma-2-text-vision-440m.litertlm"))modelRequests.push(r.url());});
    await page.goto(url+"/");
    await page.waitForFunction(()=>document.querySelector("#modelMode").options.length===3);
    assert.equal(await page.locator("#modelMode").inputValue(),"efficientdet-lite0");
    await page.locator("#modelMode").selectOption("ssd-mobilenet-v2");
    assert.equal(await page.locator("#detailMode").inputValue(),"none");
    await page.locator("#detailMode").selectOption("online");
    assert.ok(await page.locator("#decisionModel").isHidden());
    await page.locator("#detailMode").selectOption("local");
    assert.ok(await page.locator("#decisionModel").isVisible());
    await page.locator("#detailMode").selectOption("none");
    assert.deepEqual(modelRequests,[]);
  }
  await page.goto(url+"/benchmark.html");
  let expectedSamples=1;
  if(manifestPath){
    const manifest=JSON.parse(await readFile(manifestPath,"utf8"));
    assert.equal(manifest.task,"waste-proposal");
    expectedSamples=manifest.images.length;
    await page.locator("#manifest").setInputFiles(resolve(manifestPath));
    await page.locator("#images").setInputFiles(manifest.images.map(i=>resolve(dirname(manifestPath),"images",i.file)));
  }else{
  const fixture=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=480;canvas.height=360;
    const c=canvas.getContext("2d");
    c.fillStyle="#eee";c.fillRect(0,0,480,360);
    c.fillStyle="#4077ad";c.fillRect(175,100,130,220);
    c.fillRect(215,60,50,40);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const manifest={version:1,images:[{file:"synthetic.png",itemId:"synthetic",boxes:[{label:"bottle",box:[175/480,60/360,130/480,260/360]}]}]};
  if(trashSmoke){
    manifest.task="trash-detection";
    manifest.exhaustiveTargets=true;
    Object.assign(manifest.images[0],{split:"validation",sessionId:"synthetic-session"});
    manifest.images[0].boxes[0].itemId="synthetic-object";
  }
  await page.locator("#manifest").setInputFiles({name:"manifest.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(manifest))});
  await page.locator("#images").setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:Buffer.from(fixture,"base64")});
  }
  if(manifestPath && process.env.PROPOSAL_BUDGET)await page.locator("#proposalBudget").selectOption(process.env.PROPOSAL_BUDGET);
  if(singleSmoke)await page.locator("#detectorSelect").selectOption("ssd-mobilenet-v2");
  await page.locator("#run").click();
  await page.waitForFunction(()=>!document.querySelector("#save").disabled||document.querySelector("#status").textContent.startsWith("評価失敗"),null,{timeout:240000});
  const report=JSON.parse(await page.locator("#output").textContent());
  assert.equal(report.models.length,singleSmoke?1:3);
  if(singleSmoke)assert.equal(report.models[0].id,"ssd-mobilenet-v2");
  for(const model of report.models){
    assert.ok(!model.error,model.id+": "+model.error);
    assert.equal(model.warmLatency.samples,expectedSamples);
    assert.ok(Number.isFinite(model.warmLatency.p95Ms));
    assert.match(model.sha256,/^[0-9a-f]{64}$/);
    if(trashSmoke){
      assert.equal(report.settings.maxResults,5);
      assert.equal(model.accuracy.metric,"exhaustive_target_localization");
      assert.ok(Number.isFinite(model.accuracy.results[1].falseTargetProposalsPerImage));
    }
    if(manifestPath){
      const recall=model.accuracy.results.find(row=>row.iou===.5);
      assert.ok(recall.total>0);
      console.log(model.id,"recall@.5",recall.matched+"/"+recall.total,"p50",model.warmLatency.medianMs,"p95",model.warmLatency.p95Ms);
    }else console.log(model.id,model.bytes,"bytes; single synthetic input",model.warmLatency.p95Ms,"ms");
  }
  if(manifestPath){
    // Public CI output: aggregate metrics and hashes only, never source photos,
    // file identifiers, raw detections, annotations or contributor metadata.
    const {imageSha256, ...aggregate}=report;
    aggregate.inputImageHashes=Object.values(imageSha256).sort();
    aggregate.models=report.models.map(({predictions,...model})=>model);
    await writeFile(report.settings.maxResults===5?"taco-pilot-report-max5.json":"taco-pilot-report.json",JSON.stringify(aggregate,null,2));
  }else await writeFile(singleSmoke?"model-selection-smoke.json":trashSmoke?"trash-detection-smoke.json":"benchmark-smoke.json",JSON.stringify({fixture:"synthetic; runtime smoke only, not accuracy or speed evidence",...report},null,2));
}finally{
  await browser?.close();
  server.kill();
  if(server.exitCode===null && server.signalCode===null)await once(server,"exit");
}
