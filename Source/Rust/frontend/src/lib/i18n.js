import { useLayoutEffect, useSyncExternalStore } from "react";
import { english } from "./english.js";

// Each native window owns a WebView. A preference event can change its language
// while video playback, capture or export is still in progress.
let language = "ru";
const listeners = new Set();
const current = () => language;
const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useUiLanguage(preference) {
  const active = useSyncExternalStore(subscribe, current, current);
  useLayoutEffect(() => {
    if (!preference) return;
    const next = preference === "en" ? "en" : "ru";
    document.documentElement.lang = next;
    if (language === next) return;
    language = next;
    listeners.forEach(listener => listener());
  }, [preference]);
  return active;
}
export const isEnglish = () => language === "en";

function format(source, args) {
  if (!args.length) return source;
  return source.replace(/\{(\d+)\}/g, (_, key) => String(args[Number(key)]));
}
export function tr(source, ...args) {
  if (typeof source !== "string") return source;
  const text = isEnglish() && Object.hasOwn(english, source) ? english[source] : source;
  return format(text, args);
}

// Match complete messages emitted by the native engine, never window titles,
// user presets, filenames, URLs or subtitle contents. All patterns are static.
const patterns = Object.keys(english).filter(key => key.includes("{0}")).map(key => {
  const parts = key.split(/\{\d+\}/g);
  return { parts, text: english[key] };
});
export function localize(value, depth = 0) {
  if (!isEnglish() || typeof value !== "string" || !/[а-яё]/i.test(value)) return value;
  if (Object.hasOwn(english, value)) return english[value];
  if (depth >= 3) return value;
  for (const { parts, text } of patterns) {
    if (!value.startsWith(parts[0]) || !value.endsWith(parts.at(-1))) continue;
    const values = [];
    let start = parts[0].length;
    for (let i = 1; i < parts.length; i++) {
      const end = i === parts.length - 1 ? value.length - parts[i].length : value.indexOf(parts[i], start);
      if (end < start) break;
      values.push(value.slice(start, end));
      start = end + parts[i].length;
    }
    if (values.length === parts.length - 1) {
      return format(text, values.map(v => localize(v, depth + 1)));
    }
  }
  return value;
}
