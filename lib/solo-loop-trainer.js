export function readLocal(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function formatTime(seconds) {
  return seconds.toFixed(2) + ' s';
}
export function extractPeaks(samples) {
  const count = Math.min(12000, samples.length);
  return Array.from({
    length: count
  }, (_, index) => {
    const start = Math.floor(index * samples.length / count);
    const end = Math.floor((index + 1) * samples.length / count);
    let peak = 0;
    for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
}
