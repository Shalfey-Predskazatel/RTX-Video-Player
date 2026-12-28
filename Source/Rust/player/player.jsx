import { tr, localize, isEnglish, useUiLanguage } from "../frontend/src/lib/i18n.js";
import {useGlass} from '../frontend/src/lib/glass.js'
import {useReleases,UpdateIcon,ReleasePanel} from "../frontend/src/lib/releases.jsx";
import {FrameMix, sampleOutput} from "../frontend/src/lib/FrameMix.jsx";
import React,{useEffect,useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {ClipboardPaste,ListVideo,Play,Pause,Rewind,FastForward,FolderOpen,Maximize,Volume2,VolumeX,Subtitles,AudioLines,Film,Layers,Scan,Sun,Moon,Sparkles,Minus,X,MonitorPlay,SlidersHorizontal,ChevronDown} from 'lucide-react';
const {core:{invoke},window:{getCurrentWindow}}=window.__TAURI__;
const win=getCurrentWindow();
const cmd=(action,value='',settings=null)=>invoke('control',{action,value:String(value),settings});
const defaults={sr:true,scale:1.5,hdr:false,peak:0,nr:false,nrStyle:0,nrResolution:480,nrPasses:1,multiplier:9,quality:1,height:1080};
const targets={9:60,10:90,11:120,13:180};
const generationModes=()=>[
 [1,tr("Выкл.")],[9,tr("Цель 60 FPS")],[10,tr("Цель 90 FPS")],[11,tr("Цель 120 FPS")],[13,tr("Цель 180 FPS")],
 ...[2,3,4,5,6].map(n=>[n,n+'×'])
];
function generationMode(value){
 return generationModes().some(([v])=>v===value)?value:defaults.multiplier;
}
function readProfile(){
 try{
   const prefs={...defaults,...JSON.parse(localStorage.playerFx||'{}')};
   prefs.multiplier=generationMode(prefs.multiplier);
   return prefs;
 }catch{return {...defaults}}
}
const clock=n=>{const t=Math.floor(Math.max(0,Number(n)||0));return [t>=3600?Math.floor(t/3600):null,Math.floor(t/60)%60,t%60].filter(v=>v!==null).map(v=>String(v).padStart(2,'0')).join(':')};
function Icon({label,children,...props}){return <button data-hint={label} aria-label={label} {...props}>{children}</button>}
import {Check,Keyboard,ChartColumn,Link2,Trash2,Database, Crop,Palette,Bell,BellOff,ChevronLeft,ChevronRight} from 'lucide-react';
const Panel=React.createContext(null)
function Choice({label,k,items,settings,set}){
 const panel=React.useContext(Panel),value=settings[k];
 return <div className="choice"><small>{label}</small><button onClick={()=>panel({title:label,items,value,choose:v=>set(k,v)})}>{items.find(([v])=>v===value)?.[1]}<ChevronDown/></button></div>
}
const keys=[['Ctrl + O','Открыть файл'],['Ctrl + L','Открыть ссылку'],['Пробел','Пауза / продолжить'],['← / →','Перемотать 10 с'],['Shift + ← / →','Перемотать 1 с'],['Ctrl + ← / →','Перемотать 1 мин'],['↑ / ↓','Громкость ±5%'],['M','Отключить звук'],['F','Полный экран'],['C','Вписать / заполнить'],['Z','Масштаб'],['X','Авто под экран'],['+ / −','Масштаб ±10%'],['0','Вписать целиком'],['A','Аудиодорожка'],['S','Субтитры'],['V','Скорость'],['I','Статистика'],['B','Подсветка'],['R','Эффекты RTX'],['F1','Горячие клавиши'],['Esc','Закрыть список / выйти']]
const speeds=[.5,.75,1,1.25,1.5,1.75,2].map(x=>[x,x+'×'])
// Keep pointer updates local to the timeline, outside the video layout.
function Timeline({duration,position,reconnecting,onScrub,onCommit,onStart}){
 const hint=useRef(null)
 const hide=()=>{hint.current.hidden=true}
 function preview(e){
  const el=e.currentTarget, tip=hint.current
  if(reconnecting||!duration||el.matches(':disabled'))return hide()
  const rect=el.getBoundingClientRect()
  if(rect.width<=15)return hide()
  const fraction=Math.min(1,Math.max(0,(e.clientX-rect.left-7.5)/(rect.width-15)))
  const text=clock(Math.round(fraction*duration*10)/10)
  if(tip.textContent!==text)tip.textContent=text
  tip.style.left='clamp(94px, '+(7.5+fraction*(rect.width-15))+'px, 100% - 94px)'
  tip.hidden=false
 }
 return <div className="seek-track">
  <input data-seek="" type="range" min="0" max={duration||1} step=".1" value={position}
   style={{'--fill':Math.min(100,100*position/(duration||1))+'%'}}
   aria-label={tr("Позиция")} aria-valuetext={clock(position)}
   onPointerDown={e=>{onStart();e.currentTarget.setPointerCapture(e.pointerId)}}
   onInput={e=>onScrub(+e.target.value)} onPointerMove={preview} onPointerLeave={hide} onBlur={hide}
   onPointerUp={e=>{hide();onCommit(e.target.value)}} onPointerCancel={()=>{hide();onScrub(null)}}
   onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.code))onCommit(e.target.value)}}/>
  <span aria-hidden="true" ref={hint} className="seek-time" style={{display:reconnecting?"none":undefined}} hidden/>
 </div>
}
function App(){
const [language, setLanguage] = useState(() => localStorage.uiLanguage === "en" ? "en" : "ru");
useUiLanguage(language);
function toggleLanguage(){
 const next = language === "en" ? "ru" : "en";
 setLanguage(next);
 if (!testing.current) localStorage.uiLanguage = next;
 if (panel && !panel.link && !panel.exit) menu(null);
}
useGlass(true,'.shell button,.shell header,.shell .deck,.shell aside section,.shell .metrics')
const [panel,panelSet]=useState(null),[stats,stat]=useState(false),[glow,light]=useState(localStorage.ambient==='true'),[sound,bell]=useState(localStorage.sounds!=='false')
const transitioning=useRef(false),hoverAt=useRef(0),request=useRef(0)
function menu(next){request.current++;panelSet(next)}
function cue(type){if((sound||type==='soundOn')&&!testing.current)cmd('cue',type).catch(()=>{})}
useEffect(()=>{if(!testing.current)localStorage.ambient=glow},[glow])
useEffect(()=>{localStorage.sounds=sound},[sound])
function speed(){menu({title:tr("Скорость"),items:speeds,value:+m.speed||1,choose:v=>execute('speed',v)})}
async function tracks(k){
 const a=k==='aid',title=a?tr("Аудиодорожка"):tr("Субтитры")
 menu({title,items:[],loading:true});const id=request.current
 try{const list=await cmd('tracks');if(request.current!==id)return
 const items=list.filter(t=>t.kind===(a?'audio':'sub')).map(t=>[t.id,[t.id,t.lang?.toUpperCase(),/[?&]|https?:|\.m3u8/i.test(t.title)?null:t.title,t.codec?.toUpperCase()].filter(Boolean).join(' · ')])
 const remote=a?net?.audioList:net?.subList
 const extra=(remote||[]).filter(t=>!list.some(l=>l.kind===(a?'audio':'sub')&&l.title===t.name))
 extra.forEach((t,i)=>items.push(['remote'+i,t.name]))
 if(!a&&items.length)items.unshift(['no',tr("Отключить субтитры")])
 menu({title,items,value:(a?m.audio:m.sub)||'no',choose:v=>String(v).startsWith('remote')?execute(a?'online_voice':'online_sub',JSON.stringify(extra[+v.slice(6)])):execute(k,v)})
 }catch(e){menu(null);error(String(e))}
}
function help(){menu({title:tr("Горячие клавиши"),help:true})}
const [dark,theme]=useState(localStorage.theme!=='light'),[m,show]=useState(null),[err,error]=useState(''),[drag,seek]=useState(null),[prefs,update]=useState(readProfile),[expanded,more]=useState(false);
const lastGeneration=useRef(null);
if(lastGeneration.current===null){
 const stored=generationMode(Number(localStorage.pvLastGeneration));
 lastGeneration.current=prefs.multiplier!==1?prefs.multiplier:stored!==1?stored:defaults.multiplier;
}
const opened=useRef(false),testing=useRef(false),viewport=useRef(null),[full,fullscreen]=useState(false);
const [cover,setCover]=useState(false)
const [zoom,setZoom]=useState(100)
function applyZoom(n,fill=false){
 n=Math.max(25,Math.min(300,Math.round(n)||100))

 setCover(fill);setZoom(n);menu(null)
}
function toggleFit(){applyZoom(100,!cover)}
function autoScreen(){applyZoom(100,true);if(!full)wide()}
function zoomMenu(){menu({title:tr("Масштаб"),zoom:true})}
const [net,setNet]=useState(null),[busyNet,busyLink]=useState(false),[link,setLink]=useState(''),[closing,closeAsk]=useState(false),[files,count]=useState(0),[cleaning,clean]=useState(false)
const [recovering,recover]=useState(null),lastStream=useRef(null),watchSeek=useRef(null),pending=useRef(null),seq=useRef(0),netSeq=useRef(0),cache=m?.cache
const refreshFiles=()=>cmd('cache_count').then(n=>count(n||0)).catch(e=>error(String(e)))
useEffect(()=>{refreshFiles();const ask=()=>{closeAsk(true);menu({title:tr("Буфер перед выходом"),exit:true})}
window.addEventListener('buffer-close',ask);return()=>window.removeEventListener('buffer-close',ask)},[])
async function purge(mode){
 clean(true);error('')
 try{await cmd(mode);if(mode==='purge'){if(cache){resetSeek();show(null);opened.current=false}await refreshFiles();menu(null)}}catch(e){error(String(e));if(cache)show(null)}finally{clean(false)}
}
async function pasteLink(){
 try{
 const value=(await navigator.clipboard.readText()).trim()
 if(!/^https?:\/\//i.test(value)||/\s/.test(value))throw Error(tr("В буфере нет ссылки на видео"))
 new URL(value);setLink(value);error('')
 }catch(e){error(e?.message===tr("В буфере нет ссылки на видео")?e.message:tr("Вставьте ссылку в поле с помощью Ctrl + V"))}
}
function linkPanel(){menu({title:tr("Открыть ссылку"),link:true})}
async function selectVoice(name){
 const choices=net.choices.voice
 const pick={...net.picks,voice:name};delete pick.audioLanguage
 const audio=net.voices.find(a=>a.name===name)
 if(!audio)return online(net.url,net.q,true,net.provider,pick)
 const token=++netSeq.current
 busyLink(true);error('')
 try{
 await cmd('online_voice',JSON.stringify(audio))
 if(token!==netSeq.current)return
 const tracks=await cmd('tracks')
 if(!tracks.some(t=>t.kind==='audio'&&t.selected==='yes'&&t.title===name))throw Error(tr("Источник не подтвердил смену озвучки"))
 if(token!==netSeq.current)return
 if(audio.language)pick.audioLanguage=audio.language
 if(lastStream.current)lastStream.current.picks=pick
 setNet(old=>({...old,picks:pick,title:old.title.replace(choices.active,()=>name),choices:{...old.choices,voice:{...choices,active:name}}}))
 }catch(e){if(token===netSeq.current)error(String(e))}
 finally{if(token===netSeq.current)busyLink(false)}
}
async function switchQuality(q){
 menu(null)
 const list=(await cmd('tracks')).filter(x=>x.kind==='video'&&+x.height>0)
 const track=list.find(x=>+x.height===(q||Math.max(...net.sizes)))
 if(track&&list.length>1&&+m?.duration>0){await cmd('vid',track.id);if(lastStream.current)lastStream.current.q=q;setNet(n=>n&&({...n,q,height:+track.height}));return}
 return online(net.url,q,true,net.provider,net.picks)
}
async function online(url,q=0,change=false,provider='',picks={},resumeAt=null){
 const id=++netSeq.current
 if(resumeAt===null)recover(null)
 busyLink(true);error('')
 try{
 let catalogRows=null
 const page=new URL(url)
 const film=/^\/movie\/(\d{1,12})\/?$/.exec(page.pathname)
 if(film&&['kino.bz','www.kino.bz','on.kinohub.vip','kinohub.vip'].includes(page.hostname)){
   try{
     const api=new URL('https://api.kinobox.tv/api/players')
     api.searchParams.set('kinopoisk',film[1])
     api.searchParams.set('ts',String(Math.floor(Math.random()*10000)))
     const response=await fetch(api,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8500)})
     if(response.ok){
       const obj=await response.json()
       const rows=Array.isArray(obj)?obj:obj.data
       if(Array.isArray(rows)){
         catalogRows=rows.slice(0,32).flatMap(row=>{
           if(!row||typeof row!=='object')return []
           const type=String(row.type||'').slice(0,30)
           const media=[row.streamUrl,row.hlsUrl,row.videoUrl,row.file,row.url].filter(x=>typeof x==='string'&&/^https:\/\/[^?#]+\.(?:m3u8|mp4|webm)(?:[?#]|$)/i.test(x))
           return [...media,row.iframeUrl].filter(x=>typeof x==='string'&&x.length<8192).map(iframeUrl=>({iframeUrl,type}))
         })
       }
     }
   }catch{}
 }
 if(id!==netSeq.current)return
 const sources=[...new Set((catalogRows||[]).map(x=>x.type).filter(Boolean))]
 if(provider){catalogRows=catalogRows?.filter(x=>x.type===provider);if(!catalogRows?.length)throw Error(tr("Плеер недоступен"))}
 const data=await invoke('resolve_video',{url,quality:q,catalogRows,picks})
 const actual=catalogRows?.find(x=>{try{return new URL(x.iframeUrl).hostname===data.provider}catch{return false}})?.type||provider
 if(actual)data.title=[actual,data.choices?.season?.active,data.choices?.episode?.active,data.choices?.voice?.active].filter(Boolean).join(' · ')
 if(id!==netSeq.current)return

 const current=change||resumeAt!==null?await cmd('status'):null
 if(resumeAt!==null&&current?.seeking!=='yes'&&+current?.time>resumeAt+1){recover(null);return}
 if(id!==netSeq.current)return
 resetSeek();await cmd('online',JSON.stringify({...data,start:resumeAt??(+current?.time||0),paused:current?.paused==='yes'}))
 await restoreAudio()
 if(id!==netSeq.current)return
 if(resumeAt!==null)watchSeek.current={target:resumeAt,steps:0,previous:resumeAt,after:performance.now()+24000,retried:true}
 lastStream.current=data.provider?{url,q,provider:actual,picks}:null;const voices=[]
 if(actual&&data.choices?.voice){
 for(const name of data.choices.voice.names){
 const lang=/^укр/i.test(name)?'uk':/^рус/i.test(name)?'ru':''
 const list=data.renditions||[]
 const track=name===data.choices.voice.active?list.find(a=>a.url===data.audio):[...list].reverse().find(a=>a.name===name||(lang&&a.language?.startsWith(lang)))
 if(track)voices.push({...track,name})
 }
 }
 const langName=code=>{try{return new Intl.DisplayNames([isEnglish()?'en':'ru'],{type:'language'}).of(code.replace(/-orig$/,''))||code}catch{return code}}
 const subList=(data.captions||[]).map(t=>({...t,name:[langName(t.language),t.language.endsWith('-orig')?tr("оригинал"):'',t.auto?tr("авто"):''].filter(Boolean).join(' · ')}))
 const order=t=>({ru:0,en:1,ja:2,uk:3}[t.language.split('-')[0]]??4)+(t.auto?10:0)
 subList.sort((a,b)=>order(a)-order(b)||a.name.localeCompare(b.name,isEnglish()?'en':'ru'))
 const audioList=[]
 const langs=new Set()
 if(!actual)for(const t of [...(data.renditions||[])].reverse()){
 const code=t.language||'und'
 if(code==='und'&&!data.audio)continue
 if(langs.has(code))continue
 langs.add(code)
 if(t.url!==data.audio)audioList.push({...t,name:langName(code)||tr("Аудио")})
 }
 if(!change&&resumeAt===null){setZoom(100);setCover(false)}
 setNet({url,subList,audioList,voices,sources,provider:actual,picks,choices:data.choices||{},title:data.title||tr("Онлайн"),sizes:data.sizes||[],height:data.height,q});opened.current=true;pending.current=null;seek(null);menu(null);await poll()
 }catch(e){if(id===netSeq.current){recover(null);error(picks.voice?tr("Не удалось загрузить озвучку «")+picks.voice+'». '+localize(String(e)):String(e))}}finally{if(id===netSeq.current)busyLink(false)}
}
const seekBusy=useRef(false),sourceEpoch=useRef(0)
function resetSeek(){
 ++sourceEpoch.current; ++seq.current; pending.current=null;watchSeek.current=null;seek(null)
}
const commitSeek=async n=>{
 const target=Math.max(0,Math.min(+m.duration||0,+n)),id=++seq.current
 if(busyNet){netSeq.current++;busyLink(false)}recover(null);pending.current={id,target,sent:false};seek(target)
 watchSeek.current=null
 if(seekBusy.current)return
 seekBusy.current=true
 try{
  while(pending.current&&!pending.current.sent){
   const request=pending.current
   try{
    await cmd(lastStream.current?'online_seek':'seek',request.target)
   }catch(e){
    if(pending.current!==request)continue
    pending.current=null;seek(null);error(String(e));return
   }
   if(pending.current!==request)continue
   request.sent=true;request.deadline=performance.now()+3500
   if(lastStream.current)watchSeek.current={target:request.target,steps:0,previous:request.target,after:performance.now()+7000}
  }
 }finally{seekBusy.current=false}
 if(pending.current?.sent)await poll()
}
const startCache=async()=>{await execute('buffer_start','',prefs);refreshFiles()}
const progress=cache&&<div className="buffer-info" role="status">
<b>{cache.error?tr("Обработка остановлена"):cache.waiting?tr("Идёт буферизация…"):cache.done?tr("Видео обработано"):tr("Предварительная обработка")}</b>
<span>{clock(cache.ready)} / {clock(cache.duration)} · {Math.floor(100*cache.ready/cache.duration)}%</span>
<div><i style={{width:100*cache.ready/cache.duration+'%'}}/></div>
{cache.error?<small>{localize(cache.error)}</small>:cache.waiting&&<small>{cache.eta==null?tr("Оцениваю время…"):cache.eta>=60?tr("До продолжения ≈ ")+Math.ceil(cache.eta/60)+tr(" мин"):tr("До продолжения ≈ ")+Math.max(1,cache.eta)+tr(" с")}</small>}</div>

const live=!!m?.name;
const restored=useRef(false)
useEffect(()=>{
 if(!live||!+m.width||restored.current||testing.current||m.cache)return
 restored.current=true
 if(localStorage.play_mode==='apply'&&!m.fx)execute('apply','',prefs)
},[live,m?.width,m?.cache])
const zoomControls=<><Icon label={tr("Масштаб · Z")} className="zoom-value" onClick={zoomMenu} disabled={!live}>{cover?tr("Авто"):zoom+'%'}<ChevronDown/></Icon><Icon label={tr("Авто под экран · X")} className="auto-screen" onClick={autoScreen} disabled={!live}><Scan/>{tr("Авто под экран")}</Icon></>
useEffect(()=>{cmd('ambient',glow&&full&&!cover).catch(()=>{})},[glow,full,cover])
const transitionFx=useRef([]);
const wide=async()=>{
 if(transitioning.current||document.hidden||!document.hasFocus())return;
 transitioning.current=true;menu(null);
 const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const bars=[...document.querySelectorAll('header,.deck,aside')];
 const next=()=>new Promise(r=>requestAnimationFrame(r));
 const offset=['translateY(-8px)','translateY(8px)','translateX(8px)'];
 const clear=()=>{transitionFx.current.forEach(a=>a.cancel());transitionFx.current=[]};
 let changed=false;
 try{
  clear();
  if(!reduce){
   transitionFx.current=bars.map((el,i)=>el.animate(
    [{opacity:1,transform:'none'},{opacity:0,transform:offset[i]}],
    {duration:105,easing:'ease-in',fill:'forwards'}));
   await Promise.all(transitionFx.current.map(a=>a.finished));
  }
  if(document.hidden||!document.hasFocus())return;
  await cmd('fullscreen',!full);
  changed=true;fullscreen(!full);cue('full');
  await next();await next();
 }catch(e){if(e?.name!=='AbortError')error(String(e))}
 finally{
  clear();transitioning.current=false;
  window.dispatchEvent(new Event('resize'));
  if(changed&&!reduce&&!document.hidden&&document.hasFocus()){
   transitionFx.current=bars.map((el,i)=>el.animate(
    [{opacity:0,transform:offset[i]},{opacity:1,transform:'none'}],
    {duration:205,easing:'cubic-bezier(.17,.8,.24,1)'}));
  }
 }
};
useEffect(()=>{
 let alive=true;const refresh=()=>win.isMaximized?.().then(v=>{if(alive)document.documentElement.dataset.flat=String(v||full)}).catch(()=>{})
 refresh();window.addEventListener('resize',refresh);return()=>{alive=false;window.removeEventListener('resize',refresh)}
},[full])
useEffect(()=>{
 if(!glow||!full||cover||!m?.width)return
 let alive=true,pending=false
 const tick=async()=>{if(pending||document.hidden)return;pending=true
 try{const c=await cmd('lights');if(alive&&c)viewport.current?.querySelectorAll('.ambient i').forEach((el,i)=>el.style.backgroundColor='#'+c[i].toString(16).padStart(6,'0'))}catch{}finally{pending=false}}
 tick();const timer=setInterval(tick,70);return()=>{alive=false;clearInterval(timer)}
},[glow,!!m?.width,cover,full])
const [displayOn,setDisplayOn]=useState(localStorage.pvDisplay==='true')
const [brightness,displayValue]=useState(null),[displayError,displayProblem]=useState(''),[displayBusy,displayWorking]=useState(false)
const appliedBrightness=useRef(null)
useEffect(()=>{
 let live=true
 if(displayOn){displayProblem('');displayValue(null);invoke('display_brightness',{level:null}).then(v=>{if(live){appliedBrightness.current=v;displayValue(v)}}).catch(e=>{if(live)displayProblem(String(e))})}
 return ()=>{live=false}
},[displayOn,full])
async function applyDisplay(e){
 const level=Number(e.currentTarget.value)
 if(level===appliedBrightness.current||displayBusy)return
 displayWorking(true)
 try{appliedBrightness.current=await invoke('display_brightness',{level});displayProblem('')}
 catch(e){displayProblem(String(e));displayValue(appliedBrightness.current)}
 finally{displayWorking(false)}
}
const displaySlider=displayOn&&brightness!=null&&<label className="cinema-volume display-light"><Sun/><input aria-label={tr("Яркость дисплея")} type="range" min="0" max="100" disabled={displayBusy} value={brightness} style={{'--fill':brightness+'%'}} onChange={e=>displayValue(+e.target.value)} onPointerUp={applyDisplay} onKeyUp={applyDisplay} onBlur={applyDisplay}/><output>{brightness}%</output></label>
const [skipRepeats,setSkipRepeats]=useState(localStorage.pvSkipRepeats!=='false')
useEffect(()=>{if(!testing.current)cmd('skip_repeats',skipRepeats).catch(e=>error(String(e)))},[skipRepeats])
const [vivid,setVivid]=useState(localStorage.pvColor!=='natural')
useEffect(()=>{
 if(!live)return
 cmd('color_mode',vivid&&!m.hdr?'vivid':'natural').catch(e=>error(String(e)))
},[live,m?.name,m?.hdr,vivid])
const active=!!m?.fx,working=useRef(false);
// Only the last requested gain matters while the native player is busy.
// Keep the slider under the pointer even if an earlier status arrives late.
const gain=useRef({revision:0,writing:false,target:null}),[draftGain,previewGain]=useState(null);
const volume=draftGain??(+m?.volume||0);
async function setVolume(value){
 const state=gain.current;
 if(!Number.isFinite(+value))return;
 state.target=Math.min(100,Math.max(0,Math.round(+value)));
 state.revision++;previewGain(state.target);
 if(state.writing)return;
 state.writing=true;
 try{
  for(;;){
   const target=state.target, revision=state.revision;
   try{await cmd('volume',target)}
   catch(e){if(revision!==state.revision)continue;throw e}
   if(revision!==state.revision)continue;
   if(!testing.current)localStorage.play_volume=String(target);
   show(prev=>prev?{...prev,volume:String(target)}:prev);
   break;
  }
 }catch(e){error(String(e))}
 finally{state.writing=false;state.target=null;previewGain(null)}
}
React.useLayoutEffect(()=>{
 const stage=viewport.current;
 let raf;
 const sync=()=>{
 cancelAnimationFrame(raf);
 raf=requestAnimationFrame(()=>{
 if(transitioning.current)return;
 const r=stage.getBoundingClientRect(),d=window.devicePixelRatio;
 const px=n=>Math.round(n*d);
 if(!r.width||!r.height)return
 const scale=+m?.width>0&&+m?.height>0?Math.min(16384/Math.max(m.width,m.height),cover?Math.max(r.width/m.width,r.height/m.height):Math.min(r.width/m.width,r.height/m.height)*zoom/100):0;
 const width=scale?px(m.width*scale):px(r.width),height=scale?px(m.height*scale):px(r.height);
 const x=px(r.left)+Math.floor((px(r.width)-width)/2),y=px(r.top)+Math.floor((px(r.height)-height)/2);
 const viewW=Math.min(width,px(r.width)),viewH=Math.min(height,px(r.height))
 invoke('layout',{x,y,width,height,viewW,viewH,cropX:Math.ceil((width-viewW)/2),cropY:Math.ceil((height-viewH)/2),radius:full?0:px(18),visible:live&&!!m?.width}).catch(e=>error(String(e)))});
 };
 const observer=new ResizeObserver(sync);observer.observe(stage);
 window.addEventListener('resize',sync);sync();
 return ()=>{cancelAnimationFrame(raf);observer.disconnect();window.removeEventListener('resize',sync)};
},[live,m?.width,m?.height,full,cover,zoom,!!panel,stats]);
const execute=async(a,v,s)=>{try{error('');await cmd(a,v,s)
if(!testing.current){
 if(a==='speed')localStorage['play_'+a]=String(v)
 if(a==='mute'){const state=await cmd('status');if(state?.mute)localStorage.play_mute=state.mute}
 if(a==='apply'||a==='off')localStorage.play_mode=a
}
await poll() }catch(e){error(a==='online_sub'?tr("Сайт не отдал субтитры. Выберите другую дорожку или повторите позже."):a==='online_voice'?tr("Не удалось загрузить аудиодорожку. Попробуйте другую."):String(e))}};
const poll=async()=>{if(working.current)return;working.current=true;try{
const revision=gain.current.revision, changing=gain.current.writing;
const epoch=sourceEpoch.current,seekAtStart=seq.current,unconfirmed=pending.current&&!pending.current.sent
const next=await cmd('status');
if(epoch!==sourceEpoch.current||seekAtStart!==seq.current||unconfirmed)return
if(next?.fx&&!document.hidden)sampleOutput(next.paused==='yes'||next.ended||next.seeking==='yes'||pending.current?null:next.fps,next.heldFps)
if(next&&(changing||revision!==gain.current.revision||gain.current.writing))delete next.volume;
if(next?.cache){next.name=next.cache.name;next.duration=next.cache.duration;if(next.cache.waiting||next.cache.loading)next.time=next.cache.target}
const w=watchSeek.current
if(w&&next&&lastStream.current){
 const t=+next.time
 if(next.paused==='yes'||(t>w.target-10&&t<w.target+10&&next.seeking!=='yes'&&Math.abs(t-w.previous)>.01&&++w.steps>=3)){watchSeek.current=null;recover(null)}
 else if(performance.now()>w.after){
 watchSeek.current=null
 if(w.retried){recover(null);if(!t||next.seeking==='yes'||w.steps<3)error(tr("Источник не отвечает. Повторите переход или смените плеер."))}
 else if(next.seeking==='yes'||Math.abs(t-w.target)<10){recover({target:w.target,duration:+next.duration})
 const {url,q,provider,picks}=lastStream.current
 void online(url,q,false,provider,picks,w.target)
 }
 }
}
if(w&&next)w.previous=+next.time
if(next&&pending.current?.sent){
 const p=pending.current
 if((next.seeking!=='yes'&&Math.abs(+next.time-p.target)<1.8)||performance.now()>p.deadline){pending.current=null;seek(null)}
}
show(prev=>{
 if(!prev||!next)return next;
 if(!('volume' in next))next.volume=prev.volume;
 return Object.keys(next).length===Object.keys(prev).length&&Object.keys(next).every(k=>next[k]===prev[k])?prev:next
})}catch(e){error(String(e))}finally{working.current=false}};
async function restoreAudio(){
 if(testing.current)return
 const {play_speed:s,play_volume:v,play_mute:u}=localStorage
 if(u==='yes'||u==='no')await cmd('mute_set',u)
 if(v!=null&&+v>=0&&+v<=100)await cmd('volume',+v)
 if(speeds.some(([x])=>x===+s))await cmd('speed',+s)
}
const open=async p=>{try{const path=p||await invoke('pick');if(path){resetSeek();setZoom(100);setCover(false);restored.current=false;netSeq.current++;busyLink(false);lastStream.current=null;watchSeek.current=null;recover(null);setNet(null);pending.current=null;seek(null);menu(null);opened.current=true;await execute('open',path);await restoreAudio()}}catch(e){error(String(e))}};
useEffect(()=>{document.documentElement.dataset.theme=localStorage.theme=dark?'dark':'light'},[dark]);
useEffect(()=>{
cmd('init').then(info=>{if(info?.testing){testing.current=true;light(false);update(defaults)}if(info?.path)open(info.path);if(info?.url)online(info.url)}).catch(e=>error(String(e)));
let lastFile='',lastTime=-Infinity
const videoDrop=win.listen('video-file-drop',({payload:path})=>{
 if(typeof path!=='string'||!path)return
 const now=performance.now()
 if(path===lastFile&&now-lastTime<350)return
 lastFile=path;lastTime=now
 open(path)
})
const timer=setInterval(()=>{if(opened.current)poll()},400);
return ()=>{clearInterval(timer);videoDrop.then(f=>f())}
},[]);
React.useLayoutEffect(()=>{const key=e=>{
if(e.altKey||e.code==='Tab'||e.code==='AltLeft'||e.code==='AltRight'||e.isComposing)return
if(e.target.closest('input[type=url]')&&e.code!=='Escape')return
if(e.repeat&&['Escape','F1','KeyI','KeyB','KeyM','KeyR','KeyA','KeyS','KeyV','KeyO','KeyL','Space'].includes(e.code)){e.preventDefault();return}
if(e.ctrlKey&&e.code==='KeyL'){e.preventDefault();linkPanel();return}
if(e.code==='Escape'&&panel){menu(null);return}
if(e.ctrlKey&&!e.metaKey&&!e.shiftKey&&live&&!panel&&
   !e.target.closest('input,textarea,select,[contenteditable]')&&
   (e.code==='ArrowRight'||e.code==='ArrowLeft')){
 e.preventDefault();jump(e.code==='ArrowRight'?60:-60);return
}
if(e.ctrlKey&&e.code!=='KeyO'||e.altKey||e.metaKey)return;
if(e.code==='F1'){e.preventDefault();help();return}
if(e.code==='Escape'&&full){wide();return}
if(e.target.closest('select,input[type=number]'))return;
if(e.code==='Space'&&e.target.closest('button')&&e.target.matches(':focus-visible'))return;
if(e.ctrlKey&&e.code==='KeyO'){e.preventDefault();open();return}
if(e.code==='KeyI'){cue(stats?'statsOff':'stats');menu(null);stat(v=>!v)}
if(e.code==='KeyC'&&!e.repeat)toggleFit()
if(e.code==='KeyZ'&&!e.repeat)zoomMenu()
if(e.code==='KeyX'&&!e.repeat)autoScreen()
if(['Equal','NumpadAdd','Minus','NumpadSubtract','Digit0','Numpad0'].includes(e.code)){e.preventDefault();applyZoom(e.code.endsWith('0')?100:zoom+(['Equal','NumpadAdd'].includes(e.code)?10:-10))}
if(e.code==='KeyB'){cue(glow?'off':'on');light(v=>!v)}
if(!live)return;
if(e.code==='KeyA')tracks('aid')
if(e.code==='KeyS')tracks('sid')
if(e.code==='KeyV')speed()
if(e.code==='KeyM')execute('mute')
if(!cache&&e.code==='KeyR')execute(active?'off':'apply','',prefs)
if(!e.target.closest('input')&&['ArrowDown','ArrowUp'].includes(e.code)){e.preventDefault();setVolume((gain.current.target??volume)+(e.code==='ArrowUp'?5:-5))}
if(e.code==='Space'){e.preventDefault();if(!cache?.waiting){cue(paused?'play':'pause');execute('pause')}}
if(e.code==='KeyF'&&!e.repeat)wide();
if(!e.target.closest('input,textarea,[contenteditable=true]')&&!e.ctrlKey&&!e.metaKey&&(e.code==='ArrowRight'||e.code==='ArrowLeft')){e.preventDefault();jump((e.code==='ArrowRight'?1:-1)*(e.shiftKey?1:10))}};
window.onkeydown=key;return ()=>window.onkeydown=null});
function set(k,v){
 const n={...prefs,[k]:v};
 if(k==='multiplier'&&v!==1)lastGeneration.current=v;
 if(!testing.current){
  localStorage.playerFx=JSON.stringify(n);
  if(k==='multiplier')localStorage.pvLastGeneration=String(lastGeneration.current);
 }
 update(n);
 if(active)execute(n.sr||n.nr||n.hdr||n.multiplier!==1?'apply':'off','',n)
}
const jump=d=>commitSeek((pending.current?.target??+m.time)+d);
const choice=(k,label,items)=><Choice {...{k,label,items,set,settings:prefs}}/>;
const errText=localize(err||m?.error||(m?.phase==='error'?m.message:''));
const paused=m?.paused==='yes'||m?.ended;
const releases=useReleases({invoke,listen:(key,handler)=>win.listen(key,handler),enabled:!testing.current,visible:!!panel?.updates&&!full,product:"player",
 canRestart:!cache&&!cleaning&&!busyNet&&(!live||!!paused),onError:error});
useEffect(()=>{if(panel?.updates)document.querySelector("aside")?.scrollTo?.({top:0,behavior:"instant"})},[panel?.updates]);
function feedback(e){
 const b=e.target.closest('button:enabled');if(!b||b.dataset.cue==='fullscreen')return
 if(b.hasAttribute('aria-checked'))cue(b.getAttribute('aria-checked')==='true'?'off':'on')
 else if(b.hasAttribute('aria-expanded'))cue(b.getAttribute('aria-expanded')==='true'?'collapse':'expand')
 else cue(b.dataset.cue||'select')
}
const rateText=(value,digits=1)=>value==null||value===''||!Number.isFinite(+value)?'—':(+value).toFixed(digits);
const telemetry=stats&&live&&<div className="stats">
  {[[tr("Источник"),rateText(m.sourceFps,2)],
    [tr("Вход"),paused?'—':rateText(m.inputFps)],
    [tr("Вывод"),paused?'—':rateText(active?m.fps:m.inputFps)],
    [tr("Повторы"),active?m.duplicates:'—'],
    [tr("Потери"),(+m.drops||0)+(+m.renderDrops||0)],
    [tr("Синхр."),m.sync==null||m.sync===''?'—':Math.round(+m.sync*1000)+tr(" мс")]
  ].map(([title,v],i)=><div key={title}><small>{title}</small><b>{v}{i<3&&v!=='—'&&<em> FPS</em>}</b></div>)}
  {active&&<FrameMix session={sourceEpoch.current+":"+seq.current} output={paused||pending.current?null:m.fps} generated={m.generatedFps} held={m.heldFps}/>}
  {active&&<div className="vfg-readout">
    <span>{tr("Из них VFG")} <b>{paused?'—':rateText(m.generatedFps)}</b></span>
    <span>{tr("Удержание")} <b>{paused?'—':rateText(m.heldFps)}</b></span>
    <em>FPS</em>
  </div>}
</div>
const mediaOptions=net?<>{net.sources.length>0&&<button disabled={busyNet} onClick={()=>menu({title:tr("Плеер"),value:net.provider,items:[['',tr("Авто")],...net.sources.map(s=>[s,s])],choose:v=>{menu(null);online(net.url,net.q,false,v)}})}>{tr("Плеер ·")} {net.provider||tr("Авто")}<ChevronDown/></button>}
{Object.entries({season:tr("Сезон"),episode:tr("Серия"),voice:tr("Озвучка")}).map(([k,label])=>{
const opt=net.choices[k];if(!opt?.names?.length)return null
return <button key={k} disabled={busyNet||opt.names.length===1} onClick={()=>menu({title:label,value:opt.active,items:opt.names.map(s=>[s,s]),choose:v=>{menu(null);const pick={...net.picks,[k]:v};if(k==='season'){delete pick.episode;delete pick.voice;delete pick.audioLanguage}if(k==='voice')return selectVoice(v);online(net.url,net.q,false,net.provider,pick)}})}>{label} · {k==="voice"?opt.active:localize(opt.active)}<ChevronDown/></button>})}
<button onClick={()=>tracks('aid')}>{tr("Аудиодорожка")}<ChevronDown/></button><button onClick={linkPanel}><Link2/>{tr("Другая ссылка")}</button>{net.sizes.length>0&&<button disabled={busyNet} onClick={()=>menu({title:tr("Качество видео"),value:net.q,items:[[0,tr("Авто")],...net.sizes.map(h=>[h,h+'p'])],choose:v=>{menu(null);switchQuality(v).catch(e=>error(String(e)))}})}>{busyNet?tr("Открываю…"):tr("Качество · ")+(m?.height?m.height+'p':tr("Авто"))}<ChevronDown/></button>}</>:null
return <Panel.Provider value={menu}><div className={'shell'+(full?' cinema':'')+(panel?' chooser':'')} onPointerDown={e=>{if(panel&&!e.target.closest('aside,button'))menu(null)}} onClickCapture={feedback} onPointerOver={e=>{if(sound&&e.pointerType==='mouse'&&!e.target.closest('.scrolling')&&e.target.closest('button:enabled')&&(!(e.relatedTarget instanceof Node)||!e.target.closest('button').contains(e.relatedTarget))&&performance.now()-hoverAt.current>300){hoverAt.current=performance.now();cue('hover')}}}>
<header data-tauri-drag-region=""><img className="player-mark" src="brand.png" alt="" draggable="false" width="42" height="42"/><div aria-label="RTX Video Player"><b>RTX Video</b><small>PLAYER</small></div><span/>
<Icon className="pv-boosty" label={tr("Поддержать Shalfey-Predskazatel на Boosty")} onClick={()=>invoke('open_boosty').catch(e=>error(String(e)))}>
  <img className="pv-boosty-logo" src="./boosty.svg" alt="" draggable={false}/><span>Boosty</span>
</Icon>
<Icon className="ru-profile" label={releases.git} data-cue="select" onClick={()=>releases.visit("github_projects")}><img src="./github.svg" alt="" draggable={false}/></Icon>
<Icon className="ru-profile" label={releases.threads} data-cue="select" onClick={()=>releases.visit("threads_profile")}><img src="./threads.svg" alt="" draggable={false}/></Icon>
<Icon className="ru-updates" label={releases.label} data-cue="updates" aria-pressed={!!panel?.updates}
 onClick={()=>menu(panel?.updates?null:{title:releases.title,updates:true})}><UpdateIcon state={releases}/></Icon>
<Icon label={tr("Открыть ссылку · Ctrl + L")} onClick={linkPanel}><Link2/></Icon><Icon label={tr("Подсветка полей на полном экране · B")} aria-pressed={glow} onClick={()=>light(!glow)}><Palette/></Icon>
<Icon data-cue={stats?"statsOff":"stats"} label={tr("Статистика · I")} aria-pressed={stats} onClick={()=>{menu(null);stat(!stats)}}><ChartColumn/></Icon>
<Icon data-cue="keys" label={tr("Горячие клавиши · F1")} onClick={help}><Keyboard/></Icon>
<Icon data-cue={sound?"sound":"soundOn"} aria-pressed={sound} label={sound?tr("Выключить звуки"):tr("Включить звуки")} onClick={()=>bell(!sound)}>{sound?<Bell/>:<BellOff/>}</Icon>
<Icon className="ui-language" label={language==="en"?"Переключить на русский":"Switch to English"} data-cue="theme" onClick={toggleLanguage}>{language==="en"?"RU":"EN"}</Icon>
<Icon data-cue="theme" label={tr("Сменить тему")}  onClick={()=>theme(!dark)}>{dark?<Sun/>:<Moon/>}</Icon><Icon data-cue="min" label={tr("Свернуть")} onClick={()=>win.minimize()}><Minus/></Icon><Icon data-cue="max" label={tr("Развернуть")} onClick={()=>win.toggleMaximize()}><Maximize/></Icon><Icon label={tr("Закрыть плеер")} onClick={()=>win.close()}><X/></Icon></header>
<main>
<div className={m?.width?"stage playing":"stage"} ref={viewport}>{glow&&full&&!cover&&live&&<div className="ambient"><i/><i/><i/><i/></div>}
{!m?.width&&<button className="drop" onClick={()=>open()}><MonitorPlay/><b>{live?tr("Открываю видео…"):tr("Открыть видео")}</b><small>{tr("Перетащите файл сюда или нажмите Ctrl + O")}</small></button>}
</div>
<section className="deck">{full&&progress}
{full&&telemetry}
<div className="name"><div className="poster"><Film/></div><div><strong>{net?.title||m?.name||tr("Откройте видео")}</strong>
<small>{live?[m.width&&m.width+' × '+m.height,m.hw&&m.hw!=='no'?m.hw.toUpperCase():'CPU'].filter(Boolean).join('   ·   '):tr("Видео и аудио")}</small></div>
{!full&&zoomControls}<Icon className="primary" label={tr("Открыть файл · Ctrl + O")} onClick={()=>open()}><FolderOpen/></Icon></div>
<fieldset disabled={!live}>
<Timeline key={sourceEpoch.current} duration={recovering?.duration||+m?.duration||0} reconnecting={!!recovering}
 position={drag??recovering?.target??(+m?.time||0)} onScrub={seek} onCommit={commitSeek}
 onStart={()=>{pending.current=null;watchSeek.current=null}}/>
<div className="times"><span>{clock(drag??recovering?.target??m?.time)}</span>{recovering&&<span role="status">{tr("Подключаюсь к позиции")} {clock(recovering.target)}…</span>}<span>{clock(recovering?.duration||m?.duration)}</span></div>
<div className="transport">
<Icon label={tr("Звук")} onClick={()=>execute('mute')}>{m?.mute==='yes'?<VolumeX/>:<Volume2/>}</Icon>
{full&&<label className="cinema-volume"><input type="range" aria-label={tr("Громкость")} min="0" max="100" style={{'--fill':volume+'%'}} value={volume} onChange={e=>setVolume(e.target.value)}/><output>{Math.round(volume)}%</output></label>}
<Icon label={tr("Назад 10 секунд")} onClick={()=>jump(-10)}><ChevronLeft/></Icon>
<Icon disabled={!!cache?.waiting} className="primary play" data-cue={paused?"play":"pause"} label={m?.ended?tr("Смотреть сначала"):paused?tr("Смотреть"):tr("Пауза")} onClick={()=>execute('pause')}>{paused||!live?<Play/>:<Pause/>}</Icon>
<Icon label={tr("Вперёд 10 секунд")} onClick={()=>jump(10)}><ChevronRight/></Icon>
{full&&displaySlider}{full&&net&&<Icon label={tr("Сезон, серия и озвучка")} onClick={()=>menu({title:tr("Серии и дорожки"),media:true})}><ListVideo/></Icon>}{full&&zoomControls}<Icon className="fit-mode" label={cover?tr("Вписать целиком · C"):tr("Заполнить с обрезкой · C")} aria-pressed={cover} onClick={toggleFit}><Crop/>{cover?tr("Заполнить"):zoom===100?tr("Вписать"):zoom+'%'}</Icon>
<Icon data-cue="fullscreen" label={full?tr("Выйти из полноэкранного режима"):tr("На весь экран")} onClick={wide}><Maximize/></Icon></div>
<div className="mix"><input style={{'--fill':volume+'%'}} type="range" aria-label={tr("Громкость")} min="0" max="100" value={volume} onChange={e=>setVolume(e.target.value)}/>
<output>{Math.round(volume)}%</output>
<Icon label={tr("Аудиодорожка · A")} onClick={()=>tracks('aid')}><AudioLines/>{m?.audio||'–'}<ChevronDown/></Icon>
<Icon label={tr("Субтитры · S")} onClick={()=>tracks('sid')}><Subtitles/>{m?.sub==='no'?'–':m?.sub||'–'}<ChevronDown/></Icon>
<Icon label={tr("Скорость · V")} onClick={speed}>{+m?.speed||1}×<ChevronDown/></Icon></div>
</fieldset></section>
<aside onScroll={e=>{const el=e.currentTarget;el.classList.add('scrolling');clearTimeout(el.scrollEnd);el.scrollEnd=setTimeout(()=>el.classList.remove('scrolling'),140)}}>{!full&&stats&&!panel&&<section className="metrics"><h2><ChartColumn/>{tr("Статистика")}</h2>{telemetry||<small>{tr("Откройте видео")}</small>}{live&&<div className="format-info"><span>{m.width} × {m.height}</span><span>{m.codec?.split(/[ /]/)[0]||tr("Видео")}</span><span>{m.hw&&m.hw!=='no'?'GPU':'CPU'}</span></div>}</section>}{panel?<section className="options" key={panel.title}><h2><button aria-label={tr("Назад")} onClick={()=>menu(null)}><ChevronLeft/></button>{localize(panel.title)}</h2>
 {panel.updates?<ReleasePanel state={releases} player/>:panel.media?<div className="buffer-card">{mediaOptions}<button onClick={()=>tracks('sid')}><Subtitles/>{tr("Субтитры")}<ChevronDown/></button></div>:panel.exit?<><p>{tr("Есть файлы буфера. Удалить их перед выходом? Обработка остановится.")}</p><button disabled={cleaning} className="primary" onClick={()=>purge('exit_delete')}>{tr("Удалить и выйти")}</button><button disabled={cleaning} onClick={()=>purge('exit_keep')}>{tr("Оставить и выйти")}</button><button disabled={cleaning} onClick={()=>menu(null)}>{tr("Отмена")}</button>{err&&<p role="alert">{localize(err)}</p>}</>:panel.link?<><form className="link-form" onSubmit={e=>{e.preventDefault();online(link.trim())}}><input aria-label={tr("Ссылка на видео")} type="url" placeholder="https://…" autoFocus required value={link} onChange={e=>setLink(e.target.value)}/><button type="button" onClick={pasteLink} disabled={busyNet}><ClipboardPaste/>{tr("Вставить из буфера")}</button><button className="primary" disabled={busyNet}>{busyNet?tr("Поиск потока…"):tr("Смотреть")}</button></form>{err&&<p role="alert">{localize(err)}</p>}</>:panel.zoom?<><form className="zoom-form" onSubmit={e=>{e.preventDefault();applyZoom(+e.currentTarget.elements.percent.value)}}><input aria-label={tr("Масштаб в процентах")} name="percent" type="number" required min="25" max="300" defaultValue={zoom}/><span>%</span><button>{tr("Применить")}</button></form><button onClick={autoScreen}><Scan/>{tr("Авто под экран")}</button>{[50,75,90,100,110,125,150,175,200,250,300].map(n=><button key={n} aria-pressed={!cover&&zoom===n} onClick={()=>applyZoom(n)}>{n===100?tr("100% · Вписать целиком"):n+'%'}{!cover&&zoom===n&&<Check/>}</button>)}</>:panel.help?keys.map(([k,v])=><div key={k}><kbd>{tr(k)}</kbd>{tr(v)}</div>):panel.items.length?panel.items.map(([v,t])=><button key={v} aria-pressed={v===panel.value} onClick={()=>{panel.choose(v);menu(null)}}>{t}{v===panel.value&&<Check/>}</button>):panel.loading?tr("Загрузка…"):tr("Дорожек нет")}</section>:<>{errText&&<p role="alert">{errText}</p>}
<section className="buffer-card">
{net?mediaOptions:cache?<>{progress}<button onClick={()=>execute('buffer_stop')}>{tr("Вернуться к исходнику")}</button></>:<button className="cache-start" disabled={!live||cleaning} onClick={startCache}><Database/>{tr("Предобработка видео")}</button>}
<button disabled={cleaning} onClick={()=>purge('purge')}><Trash2/>{cleaning?tr("Очистка…"):tr("Очистить буфер")}{files>0?' · '+files:''}</button>
</section>
<section hidden={!!cache}>
<h2><SlidersHorizontal/>{tr("Обработка видео")}</h2><div className="mode"><button className={!active?'primary':''} onClick={()=>execute('off')}>{tr("Оригинал")}</button><button disabled={!live} className={active?'primary':''} onClick={()=>execute('apply','',prefs)}>{tr("Эффекты RTX")}</button></div>
<button className="row color-mode" aria-pressed={vivid} onClick={()=>{if(!testing.current)localStorage.pvColor=vivid?'natural':'vivid';setVivid(!vivid)}}><Sun/>{tr("Цвет ·")} {m?.hdr?'RTX HDR':vivid?tr("Насыщенный"):tr("Естественный")}</button>
{[[Scan,'RTX Super Resolution','sr'],[Layers,tr("Генерация кадров"),'multiplier'],[Sun,'RTX HDR','hdr'],[Sparkles,'DLSS 5 · Neural Rendering','nr']].map(([I,title,k])=>{
const fg=k==='multiplier',on=fg?prefs[k]!==1:prefs[k];
return <button key={k} className="row" data-setting={k} role="switch" aria-checked={on} onClick={()=>set(k,fg?(on?1:lastGeneration.current):!on)}><I/>{title}<small>{on?(fg?(targets[prefs[k]]?targets[prefs[k]]+' FPS':prefs[k]+'×'):k==='sr'?prefs.scale+'×':k==='hdr'?(prefs.peak||tr("Авто")):['A','B','C'][prefs.nrStyle]):''}</small><i/></button>
})}
<button className="row details" aria-expanded={expanded} onClick={()=>more(!expanded)}><SlidersHorizontal/>{tr("Дополнительно")}<ChevronDown/></button>
<button className="row" role="switch" aria-describedby="skip-warning" aria-checked={skipRepeats} onClick={()=>{localStorage.pvSkipRepeats=String(!skipRepeats);setSkipRepeats(!skipRepeats)}}><Layers/>{tr("Пропуск повторов")}<small>{skipRepeats?tr("Авто"):tr("Выкл.")}</small><i/></button>
<p id="skip-warning" style={{fontSize:12,lineHeight:1.45,margin:'0 7px 8px',color:'var(--muted)'}}>{tr("Пропуск повторов может работать нестабильно. Если движение дёргается, отключите его.")}</p>
{expanded&&<button className="row" role="switch" aria-checked={displayOn} onClick={()=>{localStorage.pvDisplay=String(!displayOn);setDisplayOn(!displayOn)}}><Sun/>{tr("Яркость дисплея")}<small>{displayOn?tr("Вкл."):tr("Выкл.")}</small><i/></button>}
{!full&&displaySlider}{displayOn&&displayError&&<p role="alert">{localize(displayError)}</p>}
{expanded&&<div className="settings">
{choice('scale',tr("Масштаб SR"),[1.01,1.25,1.5,2].map(n=>[n,n+'×']))}
{choice('height',tr("Обработка"),[[0,tr("Исходное")],[720,'720p'],[900,'900p'],[1080,'1080p']])}
{choice('multiplier',tr("Генерация"),generationModes())}
{choice('quality',tr("Качество VFG"),[[0,tr("Низкое")],[1,tr("Среднее")],[2,tr("Высокое")]])}
{choice('nrStyle',tr("Стиль NR"),[[0,'A'],[1,'B'],[2,'C']])}
{choice('nrResolution',tr("Разрешение NR"),[480,720,900,1080,1440,2160].map(n=>[n,n+'p']))}
<label>{tr("Пик HDR, нит")}<input aria-label={tr("Пиковая яркость")} type="number" min="120" max="10000" placeholder={tr("Авто")} defaultValue={prefs.peak||''} onBlur={e=>{const n=Math.round(+e.target.value);const peak=n>=120&&n<=10000?n:0;set('peak',peak);e.target.value=peak||''}}/></label>
{choice('nrPasses',tr("Проходы NR"),[[1,'1'],[2,'2'],[3,'3']])}
</div>}
</section>
<footer>{cache?tr("Просмотр из буфера"):active?[m.phase==='starting'?tr("Подготовка обработки…"):localize(m.message)||m.phase,m.fps>0&&m.phase==='running'&&m.paused!=='yes'&&Math.round(m.fps)+' FPS',m.hdr&&'HDR'].filter(Boolean).join(' · '):tr("Оригинал · обработка отключена")}</footer>
</>}</aside></main></div></Panel.Provider>}
const hint=document.createElement('div')
hint.className='hint';document.body.append(hint)
let hintTimer
function clearHint(){clearTimeout(hintTimer);hint.hidden=true}
clearHint()
document.addEventListener('pointerover',e=>{
 const b=e.target.closest('[data-hint]');if(!b||(e.relatedTarget instanceof Node&&b.contains(e.relatedTarget)))return
 clearHint()
 hintTimer=setTimeout(()=>{
 if(!b.isConnected||!b.matches(':hover'))return
 hint.textContent=b.dataset.hint;hint.hidden=false
 const r=b.getBoundingClientRect()
 hint.style.left=Math.max(8,Math.min(innerWidth-hint.offsetWidth-8,r.left+(r.width-hint.offsetWidth)/2))+'px'
 const above=r.top-hint.offsetHeight-7
 hint.style.top=Math.max(6,Math.min(innerHeight-hint.offsetHeight-6,above<6?r.bottom+7:above))+"px"
 },500)
})
document.addEventListener('pointerout',e=>{if(!(e.relatedTarget instanceof Node)||!e.target.closest('[data-hint]')?.contains(e.relatedTarget))clearHint()})
for(const event of ['pointerdown','keydown','blur','resize','scroll'])window.addEventListener(event,clearHint,true)
document.oncontextmenu=e=>e.preventDefault();
createRoot(document.querySelector('#root')).render(<App/>);
