import React from "react";
import {recordOutput} from "./outputHistory.mjs";
import {tr} from "./i18n.js";

// Counts refer to successful presents. A generated frame can still resemble
// its neighbour. Never infer motion or drop rates from these counters.
export function breakdown(output, generated, held) {
  const values = [output, generated, held];
  if (!values.every(x => Number.isFinite(x) && x >= 0) || output === 0) return null;
  if (generated + held > output + 0.15) return null;
  const total = Math.max(output, generated + held);
  return [total - generated - held, generated, held].map(x => Math.max(0, x / total));
}

const observers = new Set();
export function sampleOutput(output, held) {
  for (const sample of observers) sample(output, held);
}

function OutputHistory({output, held}) {
  const [history, update] = React.useState(() => recordOutput([], performance.now(), output, held));
  React.useEffect(() => {
    function sample(rate, repeats) {
      const now = performance.now();
      update(prev => recordOutput(prev, now, rate, repeats));
    }
    const clear = () => update([]);
    observers.add(sample);
    document.addEventListener("visibilitychange", clear);
    return () => {
      observers.delete(sample);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
  const peak = Math.max(1, ...history.map(x => x.output));
  const min = history.length ? Math.min(...history.map(x => x.rate)).toFixed(1) : "—";
  const end = history[history.length - 1]?.slot;
  return <div className="output-history">
    <div>{tr("Без удержаний · 10 с")} <strong>{tr("Мин.")} {min} FPS</strong></div>
    <div className="output-bars" aria-hidden="true">{history.map(x =>
      <i key={x.slot} style={{gridColumn:20+x.slot-end,height:(100*x.rate/peak)+"%"}}/>)}</div>
  </div>;
}

export function FrameMix({output, generated, held, session}) {
  const [rates, setRates] = React.useState(() => {
    try { return localStorage.getItem("frameMixUnits") === "fps"; }
    catch { return false; }
  });
  function toggleUnits(event) {
    const unit = event.target.closest("[data-unit]")?.dataset.unit;
    if (unit === (rates ? "fps" : "percent")) return;
    setRates(!rates);
    try { localStorage.setItem("frameMixUnits", rates ? "percent" : "fps"); }
    catch { /* Switching still works when storage is disabled. */ }
  }
  const mix = breakdown(output, generated, held);
  const names = [tr("Исходные"), "VFG", tr("Удержание")];
  const pct = mix && mix.map(x => Math.floor(x * 100));
  if (pct) {
    const order = [0,1,2].sort((a,b) => (mix[b]*100-pct[b]) - (mix[a]*100-pct[a]));
    for (let n=100-pct[0]-pct[1]-pct[2], i=0; i<n; i++) pct[order[i]]++;
  }
  return <div role="group" className="frame-mix" aria-label={tr("Состав вывода")}>
    <div className="frame-band" aria-hidden="true">{names.map((name,i) =>
      <i key={i} style={{width: mix ? mix[i]*100+"%" : "0%"}}/>)}</div>
    <button type="button" className="frame-key" aria-label={tr("Переключить проценты и FPS")} aria-pressed={rates} onClick={toggleUnits}>{names.map((name,i) =>
      <span key={i}>{name} <strong>{pct ? (rates ? (mix[i]*output).toFixed(1)+" FPS" : pct[i]+"%") : "—"}</strong></span>)}
      <small aria-hidden="true"><b data-unit="percent" className={!rates ? "chosen" : ""}>%</b><b data-unit="fps" className={rates ? "chosen" : ""}>FPS</b></small>
    </button>
    {rates && <OutputHistory key={session} output={output} held={held}/>}
  </div>;
}
