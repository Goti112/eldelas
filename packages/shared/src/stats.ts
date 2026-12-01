/** A train arriving more than this many seconds behind schedule counts as late. */
export const LATE_THRESHOLD_S = 300;
/** A recommended train has to get you there on time at least this share of days. */
export const RECOMMEND_TARGET = 0.8;
/** Below this many days of history a train is not ranked. */
export const MIN_DAYS = 3;

/** One day of one train at one stop: canceled, or the delay it had there. */
export interface DaySample {
  canceled: boolean;
  delayS: number | null;
}

export interface Reliability {
  days: number;
  canceled: number;
  late: number;
  lateShare: number | null;
  avgDelayS: number | null;
  p50DelayS: number | null;
  p90DelayS: number | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1] ?? null;
}

function usable(samples: DaySample[]): DaySample[] {
  return samples.filter((s) => s.canceled || s.delayS !== null);
}

export function reliability(samples: DaySample[]): Reliability {
  const days = usable(samples);
  const delays = days
    .filter((s) => !s.canceled)
    .map((s) => Math.max(0, s.delayS ?? 0))
    .sort((a, b) => a - b);
  const canceled = days.length - delays.length;
  const late = canceled + delays.filter((d) => d > LATE_THRESHOLD_S).length;
  return {
    days: days.length,
    canceled,
    late,
    lateShare: days.length ? late / days.length : null,
    avgDelayS: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null,
    p50DelayS: percentile(delays, 0.5),
    p90DelayS: percentile(delays, 0.9),
  };
}

/** Share of days the train reached the stop by the deadline. Canceled days count as missed. */
export function onTimeShare(
  scheduledArrivalS: number,
  deadlineS: number,
  samples: DaySample[],
): number | null {
  const days = usable(samples);
  if (days.length === 0) return null;
  const slack = deadlineS - scheduledArrivalS;
  const made = days.filter((s) => !s.canceled && (s.delayS ?? 0) <= slack).length;
  return made / days.length;
}

export interface RecommendOption<K> {
  key: K;
  arrivalS: number;
  samples: DaySample[];
}

export interface Recommendation<K> {
  key: K;
  reason: 'reliable' | 'best_available';
  onTimeShare: number;
}

/**
 * The latest train that gets you there by the deadline on at least RECOMMEND_TARGET of days.
 * If none does, the one that makes it most often. Null if no train has MIN_DAYS of history.
 */
export function recommend<K>(
  options: RecommendOption<K>[],
  deadlineS: number,
): Recommendation<K> | null {
  const ranked = options
    .filter((o) => o.arrivalS <= deadlineS && usable(o.samples).length >= MIN_DAYS)
    .map((o) => ({ ...o, share: onTimeShare(o.arrivalS, deadlineS, o.samples) ?? 0 }))
    .sort((a, b) => b.arrivalS - a.arrivalS);

  const reliable = ranked.find((o) => o.share >= RECOMMEND_TARGET);
  if (reliable) return { key: reliable.key, reason: 'reliable', onTimeShare: reliable.share };

  const best = ranked.reduce<(typeof ranked)[number] | null>(
    (acc, o) => (acc === null || o.share > acc.share ? o : acc),
    null,
  );
  return best ? { key: best.key, reason: 'best_available', onTimeShare: best.share } : null;
}
