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

async function start(t,language,savedSkip,savedProfile,gain) {
  const view=new JSDOM('<html lang="ru"><body><div id="root"></div></body></html>',{
    pretendToBeVisual:true,url:"https://player.invalid/",runScripts:"outside-only",
  });
  const {window:w}=view, d=w.document, calls=[];
  t.after(()=>w.close());
  if (language) w.localStorage.uiLanguage=language;
  if (savedSkip!==undefined) w.localStorage.pvSkipRepeats=String(savedSkip);
  if (savedProfile) {
    w.localStorage.playerFx=JSON.stringify({multiplier:savedProfile.multiplier});
    w.localStorage.pvLastGeneration=String(savedProfile.previous);
  }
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
      calls.push({action,value});if(action==="volume"&&gain)return gain.set(value);
      if(action==="seek"&&gain?.onSeek)return gain.onSeek(value);
      if(action==="init")return {path:"C:/Sample/Видео.mkv"};
      if(action==="status")return {name:"Видео.mkv",audio:"2",sub:"3",time:19,duration:98,
        speed:"1.25",volume:gain?.current??"64",width:1920,height:1080,phase:"running",paused:"no",fx:true,
        message:"Прямая обработка · D3D11",fps:60,inputFps:12,sourceFps:"24",duplicates:41,
        drops:"2",renderDrops:3,generatedFps:46.5,heldFps:1.5};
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

test("frame stats keep generated output separate from held presentations",async t=>{
  const {d,one}=await start(t,"en");
  one('[data-cue="stats"]').click();
  await until(()=>d.querySelector(".stats .vfg-readout"));
  const [vfg,held]=d.querySelectorAll(".vfg-readout span");
  assert.match(vfg.textContent,/VFG output 46\.5/);
  assert.match(held.textContent,/Held frames 1\.5/);
  assert.equal(d.querySelectorAll(".stats>div>b")[4].textContent,"5");
  one("header .ui-language").click();
  await until(()=>d.querySelector(".vfg-readout")?.textContent.includes("Удержание"));
  assert.equal(one(".vfg-readout b").textContent,"46.5");
});

test("duplicate handling respects the previous choice and offers all target rates",async t=>{
  const {w,d,one,calls}=await start(t,"en",false);
  const skip=one('[aria-describedby="skip-warning"]');
  assert.equal(skip.getAttribute("aria-checked"),"false");
  assert.match(one("#skip-warning").textContent,/unstable/);
  skip.click();
  await until(()=>w.localStorage.pvSkipRepeats==="true"&&calls.some(c=>c.action==="skip_repeats"&&String(c.value)==="true"));
  one("button.details").click();
  await until(()=>d.querySelectorAll(".settings .choice").length>3);
  d.querySelectorAll(".settings .choice button")[2].click();
  await until(()=>d.querySelector(".options")?.textContent.includes("Target 120 FPS"));
  for(const n of [60,90,120,180])assert.ok(one(".options").textContent.includes("Target "+n+" FPS"));
  const button=[...d.querySelectorAll(".options button")].find(b=>b.textContent.includes("Target 90 FPS"));
  button.click();
  await until(()=>JSON.parse(w.localStorage.playerFx||"{}").multiplier===10);
  const toggle=one('[data-setting="multiplier"]');
  toggle.click();
  await until(()=>toggle.getAttribute("aria-checked")==="false");
  assert.equal(w.localStorage.pvLastGeneration,"10");
  toggle.click();
  await until(()=>toggle.textContent.includes("90 FPS"));
});

test("reopening with VFG disabled retains its last target and ignores internal modes",async t=>{
  for(const [previous,expected] of [[11,"120 FPS"],[13,"180 FPS"],[4,"4×"],[12,"60 FPS"],[1,"60 FPS"]]){
    const {one}=await start(t,"en",true,{multiplier:1,previous});
    const toggle=one('[data-setting="multiplier"]');
    assert.equal(toggle.getAttribute("aria-checked"),"false");
    toggle.click();
    await until(()=>toggle.textContent.includes(expected));
  }
});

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

test("dragging volume keeps the latest value while native writes are busy",async t=>{
  let release;
  const values=[];
  const gain={current:"64",async set(value){
    values.push(value);
    if(values.length===1)await new Promise(r=>release=r);
    this.current=value;
  }};
  const {w,d,one}=await start(t,"en",undefined,undefined,gain);
  const drag=value=>{
    const slider=one(".mix input");
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set.call(slider,String(value));
    slider.dispatchEvent(new w.Event("input",{bubbles:true}));
  };
  drag(33);drag(27);drag(22);
  await until(()=>one(".mix output").textContent==="22%");
  await wait(435);
  assert.equal(one(".mix output").textContent,"22%");
  assert.deepEqual(values,["33"]);
  release();
  await until(()=>w.localStorage.play_volume==="22");
  assert.deepEqual(values,["33","22"]);
  assert.equal(d.querySelector(".mix input").value,"22");
});

test("press and hold only toggles once and sound can be switched on again",async t=>{
  const {w,d,one,calls}=await start(t,"en");
  for(const code of ["KeyM","Space","KeyI"]){
    for(const repeat of [false,true,true]){
      d.body.dispatchEvent(new w.KeyboardEvent("keydown",{code,repeat,bubbles:true,cancelable:true}));
    }
  }
  await until(()=>d.querySelector(".frame-key"));
  assert.deepEqual([...d.querySelectorAll(".frame-key strong")].map(x=>x.textContent),["20%","78%","2%"]);
  for(const name of ["mute","pause"])assert.equal(calls.filter(x=>x.action===name).length,1);
  one('[data-cue="sound"]').click();
  await until(()=>d.querySelector('[data-cue="soundOn"]'));
  one('[data-cue="soundOn"]').click();
  await until(()=>d.querySelector('[data-cue="sound"]'));
  assert.deepEqual(calls.filter(x=>x.action==="cue").slice(-2).map(x=>x.value),["sound","soundOn"]);
});

test("fullscreen keeps gain and ignores Alt+Tab or a focus loss during animation",async t=>{
  const {w,d,one,calls}=await start(t,"en");
  let focused=true,cancelled=0,animations=0;
  d.hasFocus=()=>focused;
  w.Element.prototype.animate=()=>{animations++;return {finished:wait(20),cancel(){cancelled++}}};
  const button=one('[data-cue="fullscreen"]');
  d.body.dispatchEvent(new w.KeyboardEvent('keydown',{altKey:true,code:'Tab',bubbles:true}));
  button.click();focused=false;
  await wait(70);
  assert.equal(animations,3);
  assert.equal(cancelled,3);
  assert.equal(calls.filter(c=>c.action==="fullscreen").length,0);
  assert.equal(calls.filter(c=>c.value==="full").length,0);
  focused=true;button.click();
  await until(()=>d.querySelector(".cinema-volume input"));
  const gain=one(".cinema-volume input");
  Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set.call(gain,"37");
  gain.dispatchEvent(new w.Event("input",{bubbles:true}));
  await until(()=>w.localStorage.play_volume==="37");
  assert.equal(one(".cinema-volume output").textContent,"37%");
  await wait(65);
  button.click();
  await until(()=>!d.querySelector(".cinema-volume input"));
  assert.equal(one(".mix output").textContent,"37%");
  assert.deepEqual(calls.filter(c=>c.action==="fullscreen").map(c=>c.value),["true","false"]);
  await wait(55);
});

test("fine seek uses one second and frame mix switches units",async t=>{
  const {w,d,one,calls}=await start(t,"en");
  const key=(code,shiftKey)=>d.body.dispatchEvent(new w.KeyboardEvent("keydown",{code,shiftKey,bubbles:true,cancelable:true}));
  key("ArrowRight",true);
  assert.equal(+calls.find(x=>x.action==="seek").value,20);
  key("KeyI",false);
  await until(()=>d.querySelector(".frame-key"));
  const values=()=>[...d.querySelectorAll(".frame-key strong")].map(x=>x.textContent);
  one(".frame-key").click();
  await until(()=>values()[0]==="12.0 FPS");
  assert.deepEqual(values(),["12.0 FPS","46.5 FPS","1.5 FPS"]);
  one('[data-unit="fps"]').click();
  assert.equal(w.localStorage.frameMixUnits,"fps");
  assert.match(one(".output-history").textContent,/58.5 FPS/);
  key("KeyI",false);
  await until(()=>!d.querySelector(".frame-key"));
  key("KeyI",false);
  await until(()=>values()[0]==="12.0 FPS");
  one(".frame-key").click();
  await until(()=>values()[0]==="20%");
  assert.equal(w.localStorage.frameMixUnits,"percent");
});

test("minute seek respects editing, modifiers and playback bounds",async t=>{
  const {w,d,calls}=await start(t,"en");
  const key=(target,code,extra={})=>target.dispatchEvent(new w.KeyboardEvent("keydown",{code,ctrlKey:true,bubbles:true,cancelable:true,...extra}));
  const seeks=()=>calls.filter(c=>c.action==="seek").map(c=>+c.value);
  key(d.querySelector("input"),"ArrowLeft");
  key(d.body,"ArrowLeft",{altKey:true});
  assert.deepEqual(seeks(),[]);
  key(d.body,"ArrowRight");
  key(d.body,"ArrowRight");
  await until(()=>seeks().length===2);
  assert.deepEqual(seeks(),[79,98]);
});

test("rapid seeking skips superseded positions even when first request fails",async t=>{
  let rejectFirst;
  const first=new Promise((_,reject)=>{rejectFirst=reject});
  const {w,d,calls}=await start(t,"en",undefined,undefined,{onSeek:v=>+v===29?first:undefined});
  const step=()=>d.body.dispatchEvent(new w.KeyboardEvent("keydown",{code:"ArrowRight",bubbles:true,cancelable:true}));
  const targets=()=>calls.filter(x=>x.action==="seek").map(x=>+x.value);
  step();step();step();step();
  assert.deepEqual(targets(),[29]);
  rejectFirst(Error("outdated seek error"));
  await until(()=>targets().length===2);
  assert.deepEqual(targets(),[29,59]);
  assert.ok(!d.body.textContent.includes("outdated seek error"));
});

test("hover time is clamped and never seeks",async t=>{
  const {w,one,calls}=await start(t,"en");
  const bar=one("[data-seek]"),tip=one(".seek-time");
  bar.getBoundingClientRect=()=>({left:50,width:300});
  for(const [clientX,expected] of [[45,"00:00"],[200,"00:49"],[365,"01:38"]]){
    bar.dispatchEvent(new w.MouseEvent("pointermove",{bubbles:true,clientX}));
    assert.equal(tip.textContent,expected);
    assert.equal(tip.hidden,false);
  }
  bar.dispatchEvent(new w.MouseEvent("pointerout",{bubbles:true}));
  assert.equal(tip.hidden,true);
  assert.equal(bar.getAttribute("aria-valuetext"),"00:19");
  assert.ok(!calls.some(x=>x.action==="seek"));
});

test("opening statistics after playback starts keeps sampling across polls",async t=>{
  const {one,d}=await start(t,"en");
  one('[data-cue="stats"]').click();
  await until(()=>d.querySelector(".frame-key"));
  one(".frame-key").click();
  await until(()=>d.querySelectorAll(".output-bars i").length>=2);
});
