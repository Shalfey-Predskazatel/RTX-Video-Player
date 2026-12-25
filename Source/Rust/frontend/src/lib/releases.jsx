import React, { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpCircle, Check, CircleAlert, ExternalLink, RefreshCw, RotateCw, X } from "lucide-react";
import { version } from "../../package.json";
import { isEnglish } from "./i18n.js";

const words = (ru, en) => isEnglish() ? en : ru;
const size = n => new Intl.NumberFormat(isEnglish()?"en-US":"ru-RU", {maximumFractionDigits:2})
  .format(n / 1073741824) + words(" ГБ"," GiB");
const messages = {
  network: ["Не удалось подключиться к GitHub. Проверьте соединение.", "Could not reach GitHub. Check your connection."],
  incomplete: ["Файлы релиза ещё не готовы. Попробуйте позже.", "The release files are not ready yet. Try again later."],
  invalid: ["Данные релиза не прошли проверку. Установка остановлена.", "Could not verify the release. Installation stopped."],
  checksum: ["Контрольная сумма не совпала. Установка остановлена.", "The checksum does not match. Installation stopped."],
  missing: ["Пока нет доступного релиза. Проверьте позже.", "No published release is available yet. Check back later."],
  limit: ["GitHub временно ограничил запросы. Проверьте позже.", "GitHub has limited requests. Try again later."],
  disk: ["Не удалось сохранить обновление. Проверьте права на папку и место на диске.", "Could not save the update. Check your folder permissions and free space."],
  space: ["Недостаточно места для загрузки обновления.", "There is not enough space for the update."],
  layout: ["Скачайте полную сборку на GitHub, чтобы обновить эту копию.", "Download the full package from GitHub to update this copy."],
  export: ["Завершите или приостановите экспорт и повторите установку.", "Finish or pause your export before installing."],
  capture: ["Остановите обработку экрана и автоподбор перед установкой.", "Stop screen processing and auto-tuning before installing."],
  playing: ["Поставьте видео на паузу, затем установите обновление.", "Pause your video before installing."],
  buffer: ["Остановите предобработку видео перед установкой.", "Stop video pre-processing before installing."],
  browser: ["Не удалось открыть браузер по умолчанию.", "Could not open your default browser."],
  launch: ["Не удалось запустить установщик. Проверьте права на папку.", "Could not launch the installer. Check folder permissions."],
  busy: ["Операция уже выполняется. Дождитесь её завершения.", "Another operation is in progress. Please wait."],
};
export const updateError = key => words(...(messages[key] || messages.network));

// Neither an app launch nor a background check may trigger an installation.
// Only an explicit click starts a transfer. Closing the panel defers the restart.
export function useReleases({invoke, listen, enabled, visible, product, canRestart=true, onError}) {
  const [phase,setPhase] = useState("idle");
  const [info,setInfo] = useState(null);
  const [problem,setProblem] = useState("");
  const [count,setCount] = useState(0);
  const pending=useRef(false), alive=useRef(true), auto=useRef(false), stop=useRef(false);
  const active=useRef({visible,canRestart}), autoApply=useRef(false);
  active.current={visible,canRestart};
  if(!visible || !canRestart) autoApply.current=false;
  const key="releaseChecked:"+product+":"+version;
  async function check() {
    if (!enabled || pending.current || phase==="ready") return;
    pending.current=true;
    setProblem(""); setPhase("checking");
    try {
      const offer=await invoke("release_check");
      if(!alive.current) return;
      if(!offer?.current || !offer?.latest || !Number.isSafeInteger(offer.bytes)) throw "invalid";
      setInfo(offer);
      setPhase(offer.bytes ? "available" : "current");
      if(!offer.bytes) { try { localStorage.setItem(key,String(Date.now())); } catch {} }
    } catch (e) {
      if(alive.current) { setProblem(String(e)); setPhase("failed"); }
    } finally {pending.current=false}
  }
  useEffect(()=>{
    alive.current=true;
    if(!enabled) return;
    let stamp=0;
    try{ stamp=Number(localStorage.getItem(key)); }catch{}
    const elapsed=Date.now()-stamp;
    let id;
    if(!stamp || elapsed<0 || elapsed>6*3600000) {
      id=setTimeout(()=>{if(!auto.current) check()},9000);
    }
    return ()=>{alive.current=false;clearTimeout(id)};
  },[enabled]);
  useEffect(()=>{
    if(visible && (phase==="idle" || phase==="failed" || phase==="current")) {
      auto.current=true;
      check();
    }
  },[visible]);
  async function install(){
    if(pending.current || !active.current.canRestart) return;
    pending.current=true;setPhase("installing");setProblem("");
    try {
      await invoke("release_apply",{english:isEnglish()});
    } catch(e) {
      if(!alive.current) return;
      const code=String(e);
      if(["missing","disk","invalid","checksum","cancelled"].includes(code)) {
        await invoke("release_cancel").catch(()=>{});
        setPhase("available");
      }else setPhase("ready");
      setProblem(code);
    } finally { pending.current=false; }
  }
  async function download(){
    if(pending.current || !info?.bytes || !info.supported) return;
    pending.current=true;stop.current=false;
    autoApply.current=active.current.visible && active.current.canRestart;
    setProblem("");setCount(0);setPhase("loading");
    let reset;
    try {
      reset=await listen("release-progress",({payload})=>{
        if(alive.current && !stop.current && Number.isFinite(payload)) setCount(Math.min(info.bytes,Math.max(0,payload)));
      });
      if(!stop.current)await invoke("release_download");
      if(!alive.current)return;
      if(stop.current){await invoke("release_cancel").catch(()=>{});setPhase("available");return;}
      setCount(info.bytes);setPhase("ready");
      if(autoApply.current && active.current.visible && active.current.canRestart) {
        pending.current=false;
        await install();
      }
    } catch(e){
      if(alive.current){setProblem(String(e)==="cancelled"?"":String(e));setPhase("available")}
    } finally {reset?.();pending.current=false}
  }
  async function cancel(){
    autoApply.current=false;stop.current=true;setPhase("cancelling");
    try {await invoke("release_cancel")}catch(e){if(alive.current)setProblem(String(e))}
  }
  function visit(action){
    invoke(action).catch(()=>onError(updateError("browser")));
  }
  const offer=!!info?.bytes;
  const title=words("Обновление программы","App update");
  const label=phase==="ready"?words("Обновление готово","Update ready")
    :phase==="loading"?words("Скачивание обновления","Downloading update")
    :offer?words("Доступна версия ","Version ")+info.latest+words(""," available")
    :words("Проверить обновления","Check for updates");
  return {phase,info,offer,problem,count,canRestart,check,download,install,cancel,visit,title,label,
    git:words("Другие проекты на GitHub","More projects on GitHub"),
    threads:words("Shalfey-Predskazatel в Threads","Shalfey-Predskazatel on Threads")};
}

export function UpdateIcon({state}){
  const changing=["checking","loading","cancelling","installing"].includes(state.phase);
  const Icon=changing?RefreshCw:state.phase==="ready"?Check:ArrowUpCircle;
  return <span aria-hidden="true" className="ru-update-icon" data-badge={state.offer||undefined}>
    <Icon className={changing?"ru-rotate":""} size={18} strokeWidth={1.8}/>
  </span>;
}
export function ReleasePanel({state:u, player=false}) {
  const {phase:p,info,offer,problem,count,canRestart}=u;
  const loading=p==="loading"||p==="cancelling",ready=p==="ready",installing=p==="installing";
  const checking=p==="checking"||p==="idle";
  const Icon=problem?CircleAlert:installing||checking?RefreshCw:ready||p==="current"?Check:ArrowDownToLine;
  const percent=info?.bytes ? Math.floor(count*100/info.bytes):0;
  let headline=words("Проверяем GitHub…","Checking GitHub…");
  if (p==="failed")headline=words("Проверка не завершена","Check not completed");
  else if(p==="current")headline=words("Установлена последняя версия","You're up to date");
  else if(installing)headline=words("Проверяем установщик…","Verifying the installer…");
  else if(loading)headline=p==="cancelling"?words("Отменяем…","Cancelling…"):words("Загрузка","Downloading")+" · "+percent+"%";
  else if(ready)headline=words("Готово к установке","Ready to install");
  else if(offer)headline=words("Доступна версия ","Update available · ")+info.latest;
  let hint=problem?updateError(problem):"";
  if(!hint && loading) hint=size(count)+" / "+size(info.bytes);
  if(!hint && (p==="current"||checking))hint=words("Автопроверка при запуске. Установка по вашему выбору.","Checks automatically at startup. You choose when to install.");
  if(!hint && offer && !loading && !installing)hint=!info.supported?updateError("layout")
    : !canRestart ? (player?updateError("playing"):updateError("capture"))
    : words("Программа перезапустится. Настройки сохранятся.","The app will restart. Your preferences will be kept.");
  const button=(primary=false)=>player?(primary?"primary":""):("pv-button "+(primary?"pv-primary":"pv-glass"));
  return <article className="ru-release" data-phase={p} aria-busy={checking||loading||installing}>
    <div className="ru-release-info" role="status">
      <span className="ru-release-art"><Icon size={22} className={checking||installing?"ru-rotate":""}/></span>
      <div><strong>{headline}</strong><small>v{info?.current||version}{offer?" → v"+info.latest:""}{info?.portable?" · Portable":""}</small></div>
    </div>
    {loading&&<div className="ru-meter" role="progressbar" aria-valuenow={percent} aria-label={words("Скачано","Downloaded")} aria-valuemin={0} aria-valuemax={100}><i style={{width:percent+"%"}}/></div>}
    {hint&&<p role={problem?"alert":undefined}>{hint}</p>}
    {loading?<button className={button()} data-glass data-action-motion="update-cancel" disabled={p==="cancelling"} onClick={u.cancel}><X size={17}/>{words("Отменить загрузку","Cancel download")}</button>
      :checking||installing?null
      :offer&&info.supported?<button className={button(true)} data-glass data-action-motion="update-install" disabled={ready&&!canRestart} onClick={ready?u.install:u.download}>
        {ready?<RotateCw size={17}/>:<ArrowDownToLine size={17}/>}
        {ready?words("Установить и перезапустить","Install and restart")
          :words(canRestart?"Обновить":"Скачать",canRestart?"Update":"Download")+" · "+size(info.bytes)}</button>
      :<button className={button()} data-glass data-action-motion="update-check" onClick={u.check}><RefreshCw size={16}/>{words("Проверить ещё раз","Check again")}</button>}
    {!loading&&!installing&&<button className={"ru-release-notes "+button()} data-glass data-action-motion="update-notes" onClick={()=>u.visit("release_notes")}>
      {words("Релиз на GitHub","Release on GitHub")}<ExternalLink size={15}/></button>}
  </article>
}
