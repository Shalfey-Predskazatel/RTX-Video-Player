import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";

// Use the shipping JSX and a virtual native player so a language test cannot
// open a file, contact a media provider or change the system's display.
const root = fileURLToPath(new URL("../",import.meta.url));
const script = buildSync({
  absWorkingDir: root, entryPoints:["../player/player.jsx"], bundle:true,
  nodePaths:[root+"/node_modules"], platform:"browser", write:false, format:"iife",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
}).outputFiles[0].text;

async function until(predicate) {
  for (let attempt=0;attempt<80;attempt++){
    if(predicate()) return;
    await wait(15);
  }
  assert.fail("Player did not reach expected UI state");
}

async function start(t,language) {
  const view=new JSDOM('<html lang="ru"><body><div id="root"></div></body></html>',{
    pretendToBeVisual:true,url:"https://player.invalid/",runScripts:"outside-only",
  });
  const {window:w}=view, d=w.document, calls=[];
  t.after(()=>w.close());
  if (language) w.localStorage.uiLanguage=language;
  w.matchMedia=()=>({matches:false});
  w.ResizeObserver=class { observe(){} disconnect(){} };
  const host={isMaximized:async()=>false,listen:async()=>()=>{}};
  w.__TAURI__={
    window:{getCurrentWindow:()=>host},
    core:{invoke:async (name,{action,value}={})=>{
      if (name!=="control"){
        calls.push({action:name});
        if(name==="release_check")return {current:"0.10.0",latest:"0.10.1",bytes:5000,portable:true,supported:true};
        return;
      }
      calls.push({action,value});
      if(action==="init")return {path:"C:/Sample/Видео.mkv"};
      if(action==="status")return {name:"Видео.mkv",audio:"2",sub:"3",time:19,duration:98,
        speed:"1.25",volume:"64",width:1920,height:1080,phase:"running",paused:"no",fx:true,
        message:"Прямая обработка · D3D11",fps:60};
      if(action==="tracks")return [{id:"2",kind:"audio",title:"Оригинал",lang:"ru",codec:"aac"}];
      if(action==="cache_count")return 0;
      return null;
    }}
  };
  w.eval(script);
  await until(()=>d.body.textContent.includes("Видео.mkv"));
  const one=selector=>{const el=d.querySelector(selector);assert.ok(el,selector);return el};
  return {w,d,one,calls};
}

test("changing language keeps the open media, position, audio, subtitles and RTX session",async t=>{
  const {w,d,one,calls}=await start(t);
  const control=one("header .ui-language");
  assert.equal(control.textContent,"EN");
  const prior=calls.length;
  control.click();
  await until(()=>d.documentElement.lang==="en"&&d.body.textContent.includes("Video processing"));
  assert.equal(w.localStorage.uiLanguage,"en");
  assert.equal(control.textContent,"RU");
  assert.equal(one("input[data-seek]").value,"19");
  assert.equal(one('input[aria-label="Volume"]').value,"64");
  assert.equal(one('button[aria-label="Audio track · A"]').textContent.trim(),"2");
  assert.equal(one('button[aria-label="Subtitles · S"]').textContent.trim(),"3");
  assert.match(d.body.textContent,/Direct processing · D3D11/);
  assert.match(d.body.textContent,/Видео\.mkv/);
  control.click();
  await until(()=>d.documentElement.lang==="ru"&&d.body.textContent.includes("Обработка видео"));
  assert.equal(w.localStorage.uiLanguage,"ru");
  assert.equal(calls.filter(c=>c.action==="open").length,1);
  assert.equal(calls.slice(prior).some(c=>["open","pause","seek","apply","off","aid","sid","stop"].includes(c.action)),false);
});

test("profile controls are distinct and updating never closes a running movie",async t=>{
  const {d,one,calls}=await start(t,"en");
  const links=d.querySelectorAll("header .ru-profile");
  assert.equal(links.length,2);
  for(const link of links)link.click();
  assert.equal(calls.filter(v=>v.action==="github_projects").length,1);
  assert.equal(calls.filter(v=>v.action==="threads_profile").length,1);
  one("header .ru-updates").click();
  await until(()=>d.querySelector(".ru-release")?.dataset.phase==="available");
  assert.match(one(".ru-release").textContent,/Pause your video/);
  one(".ru-release button.primary").click();
  await until(()=>d.querySelector(".ru-release")?.dataset.phase==="ready");
  assert.equal(one(".ru-release button.primary").disabled,true);
  assert.equal(calls.some(v=>v.action==="release_apply"||v.action==="pause"),false);
  assert.equal(one("header .ui-language").textContent,"RU");
});

test("saved English restores menus and keeps the original track name",async t=>{
  const {d,one}=await start(t,"en");
  assert.equal(d.documentElement.lang,"en");
  assert.equal(one("header .ui-language").textContent,"RU");
  one('[data-cue="keys"]').click();
  await until(()=>d.body.textContent.includes("Keyboard shortcuts"));
  assert.match(one(".options").textContent,/Space/);
  assert.match(one(".options").textContent,/Pause \/ resume/);
  one('button[aria-label="Audio track · A"]').click();
  await until(()=>d.body.textContent.includes("Оригинал"));
  assert.match(one(".options").textContent,/Audio track/);
  assert.match(one(".options").textContent,/Оригинал/);
});
