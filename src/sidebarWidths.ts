export const widthHistoryKey = "irio.sidebar.widths.v1";
export const defaultWidth = 260;
export const historyLimit = 24;
export const minSidebarWidth = 144;
export const maxSidebarWidth = 480;

export function parseWidths(raw: string | null): number[] {
  try {
    const values = JSON.parse(raw ?? "[]");
    return Array.isArray(values) ? values.filter(n => Number.isInteger(n)
      && n >= minSidebarWidth && n <= maxSidebarWidth).slice(-historyLimit) : [];
  } catch {
    return [];
  }
}

// Nearby releases count together. Prefer a recent cluster when two are equally common.
export function frequentWidth(history: number[], min: number, max: number) {
  const samples = history.filter(width => width >= min && width <= max);
  let best = Math.max(min, Math.min(defaultWidth, max));
  let bestScore = 1;
  for (const center of samples) {
    let score = 0;
    let total = 0;
    for (const width of samples) {
      const weight = Math.max(0, 1 - Math.abs(width - center) / 12);
      score += weight;
      total += width * weight;
    }
    if (score > 1 && score >= bestScore) {
      bestScore = score;
      best = Math.round(total / score);
    }
  }
  return best;
}

export function snapWidth(raw: number, peak: number, snapped: boolean, bypass: boolean) {
  return !bypass && Math.abs(raw - peak) <= (snapped ? 12 : 7) ? peak : raw;
}
