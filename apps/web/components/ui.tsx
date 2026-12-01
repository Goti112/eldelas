import type { Live, Reliability } from '@eldelas/shared/api';
import { MIN_DAYS, days, delay, liveText, onTime, pct, tone } from '@/lib/format';

export function LineBadge({ line, color }: { line: string; color: string | null }) {
  return (
    <span
      className="inline-flex min-w-10 items-center justify-center rounded-md px-1.5 py-0.5 text-xs font-bold text-white"
      style={{ backgroundColor: color ? `#${color}` : '#555' }}
    >
      {line}
    </span>
  );
}

export function LiveBadge({ live }: { live: Live | null }) {
  const l = liveText(live);
  if (!l) return null;
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${l.className}`}>{l.text}</span>
  );
}

/** "92 % a tiempo · retraso medio +2 min · 12 días" with a warning when data is thin. */
export function ReliabilityLine({ r }: { r: Reliability }) {
  if (r.days === 0) return <p className="text-sm text-muted">Aún sin historial</p>;
  const share = onTime(r);
  return (
    <p className="text-sm text-muted tabular">
      <span className={`font-semibold ${tone(share)}`}>{pct(share)} a tiempo</span>
      {' · '}retraso medio {delay(r.avgDelayS)}
      {r.canceled > 0 && ` · ${r.canceled} cancelado${r.canceled > 1 ? 's' : ''}`}
      {' · '}
      <span className={r.days < MIN_DAYS ? 'text-warn' : ''}>{days(r.days)} de datos</span>
    </p>
  );
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-2xl border border-line bg-card p-4 ${className}`}>{children}</div>
  );
}
