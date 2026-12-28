// Buckets represent half-second windows. Gaps stay empty when telemetry stops.
export function recordOutput(history, now, output, held) {
  if (!Number.isFinite(now) || !Number.isFinite(output) || output <= 0 ||
      !Number.isFinite(held) || held < 0 || held > output + 0.15) return [];
  const slot = Math.floor(now / 500);
  const recent = history.filter(x => x.slot > slot - 20 && x.slot <= slot);
  const last = recent[recent.length - 1];
  const rate = Math.max(0, output - held);
  // Keep the lowest non-held rate per window so short dips remain visible.
  if (last?.slot === slot) {
    if (last.rate > rate) recent[recent.length - 1] = {slot, rate, output};
  } else recent.push({slot, rate, output});
  return recent;
}
