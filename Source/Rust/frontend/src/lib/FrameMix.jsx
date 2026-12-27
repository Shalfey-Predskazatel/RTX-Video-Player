import React from "react";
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

export function FrameMix({output, generated, held}) {
  const [rates, setRates] = React.useState(() => {
    try { return localStorage.getItem("frameMixUnits") === "fps"; }
    catch { return false; }
  });
  function toggleUnits() {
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
      <small aria-hidden="true"><b className={!rates ? "chosen" : ""}>%</b><b className={rates ? "chosen" : ""}>FPS</b></small>
    </button>
  </div>;
}
