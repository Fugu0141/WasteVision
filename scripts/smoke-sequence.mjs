// CPU VIDEO-mode smoke; optional fixed real-photo repeat/disappear/return pilot.
import {chromium} from "playwright";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {setTimeout as sleep} from "node:timers/promises";
import {readFile,writeFile} from "node:fs/promises";
import {resolve,dirname} from "node:path";
import assert from "node:assert/strict";
const path=process.argv[2],url="http://127.0.0.1:4176";
const server=spawn(process.execPath,["node_modules/vite/bin/vite.js","preview","--host","127.0.0.1","--port","4176","--strictPort"],{stdio:"inherit"});
let browser;
try{
  for(let i=0;;i++){try{if((await fetch(url+"/sequence.html")).ok)break;}catch{}if(i===50)throw new Error("preview start failed");await sleep(200);}
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const page=await browser.newPage();await page.goto(url+"/sequence.html");
  const manifest={version:1,fps:5,name:path?"TACO fixed-photo controlled repeat":"synthetic runtime smoke",exhaustiveTargets:!path,sequences:[]};
  const files=[];
  if(path){
    const source=JSON.parse(await readFile(path,"utf8"));
    // Predeclared selection, independent of detector results. IDs are local to each photo.
    const chosen=[...source.images].sort((a,b)=>a.file.localeCompare(b.file,"en")).slice(0,3);
    for(let i=0;i<chosen.length;i++){
      const item=chosen[i],buffer=await readFile(resolve(dirname(path),"images",item.file)),name="source-"+i+".jpg",blank="blank-"+i+".png";
      const blankBytes=await page.evaluate(async base64=>{
        const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:"image/jpeg"}));
        const c=document.createElement("canvas");c.width=bitmap.width;c.height=bitmap.height;bitmap.close();
        const ctx=c.getContext("2d");ctx.fillStyle="#ddd";ctx.fillRect(0,0,c.width,c.height);return c.toDataURL("image/png").split(",")[1];
      },buffer.toString("base64"));
      files.push({name,mimeType:"image/jpeg",buffer},{name:blank,mimeType:"image/png",buffer:Buffer.from(blankBytes,"base64")});
      const positive={file:name,truth:item.boxes.map((b,j)=>({itemId:"object-"+j,box:b.box}))},negative={file:blank,truth:[]};
      const repeat=(f,n)=>Array.from({length:n},()=>f);
      manifest.sequences.push({name:"sequence-"+i,frames:[...repeat(positive,8),...repeat(negative,5),...repeat(positive,8)]});
    }
  }else{
    const generated=await page.evaluate(()=>{
      const c=document.createElement("canvas");c.width=480;c.height=360;const ctx=c.getContext("2d");
      ctx.fillStyle="#ddd";ctx.fillRect(0,0,480,360);const blank=c.toDataURL("image/png").split(",")[1];
      ctx.fillStyle="#4077ad";ctx.fillRect(175,100,130,220);ctx.fillRect(215,60,50,40);
      return {blank,positive:c.toDataURL("image/png").split(",")[1]};
    });
    files.push({name:"positive.png",mimeType:"image/png",buffer:Buffer.from(generated.positive,"base64")},{name:"blank.png",mimeType:"image/png",buffer:Buffer.from(generated.blank,"base64")});
    const positive={file:"positive.png",truth:[{itemId:"synthetic",box:[175/480,60/360,130/480,260/360]}]},blank={file:"blank.png",truth:[]},repeat=(f,n)=>Array.from({length:n},()=>f);
    manifest.sequences.push({name:"smoke",frames:[...repeat(positive,8),...repeat(blank,5),...repeat(positive,8)]});
  }
  await page.locator("#manifest").setInputFiles({name:"sequence.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(manifest))});
  await page.locator("#images").setInputFiles(files);
  await page.locator("#run").click();
  await page.waitForFunction(()=>!document.querySelector("#save").disabled||document.querySelector("#status").textContent.startsWith("評価失敗"),null,{timeout:240000});
  const report=JSON.parse(await page.locator("#output").textContent());assert.equal(report.models.length,3);
  for(const model of report.models){
    assert.ok(!model.error,model.id+": "+model.error);
    assert.equal(model.sequences.length,manifest.sequences.length);
    for(const s of model.sequences){
      assert.equal(s.inference.samples,21);
      assert.ok(Number.isFinite(s.inference.p95Ms));
      assert.equal(s.raw.frames,21);assert.equal(s.stable.frames,21);
      if(path)assert.equal(s.raw.localization.precision,null);
    }
    const sum=(route,key)=>model.sequences.reduce((n,s)=>n+s[route].memory[key],0);
    console.log(model.id,"raw known returns",sum("raw","correctRestorations")+"/"+sum("raw","revisits"),"stable known returns",sum("stable","correctRestorations")+"/"+sum("stable","revisits"),"all returns",sum("stable","allReturnEpisodes"));
  }
  await writeFile(path?"taco-sequence-report.json":"sequence-smoke.json",JSON.stringify({fixture:manifest.name,...report},null,2));
}finally{await browser?.close();server.kill();if(server.exitCode===null&&server.signalCode===null)await once(server,"exit");}
