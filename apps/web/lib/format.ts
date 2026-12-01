import type { Live, Reliability } from '@eldelas/shared/api';

export const MIN_DAYS = 3;

export function pct(share: number | null): string {
  return share === null ? '—' : `${Math.round(share * 100)} %`;
}

export function delay(seconds: number | null): string {
  if (seconds === null) return '—';
  const min = Math.round(seconds / 60);
  return min <= 0 ? 'en hora' : `+${min} min`;
}

export function days(n: number): string {
  return n === 1 ? '1 día' : `${n} días`;
}

/** Colour class for a share of days on time (higher is better). */
export function tone(onTime: number | null): string {
  if (onTime === null) return 'text-muted';
  if (onTime >= 0.8) return 'text-good';
  if (onTime >= 0.5) return 'text-warn';
  return 'text-bad';
}

export function onTime(r: Reliability): number | null {
  return r.lateShare === null ? null : 1 - r.lateShare;
}

export function liveText(live: Live | null): { text: string; className: string } | null {
  if (!live) return null;
  switch (live.state) {
    case 'canceled':
      return { text: 'Cancelado hoy', className: 'bg-bad text-white' };
    case 'arrived':
      return { text: `Llegó ${delay(live.delayS)}`, className: 'bg-line text-ink' };
    case 'running':
      return live.delayS !== null && live.delayS > 300
        ? { text: `Hoy ${delay(live.delayS)}`, className: 'bg-bad text-white' }
        : live.delayS !== null && live.delayS > 0
          ? { text: `Hoy ${delay(live.delayS)}`, className: 'bg-warn text-white' }
          : { text: 'Hoy en hora', className: 'bg-good text-white' };
    case 'scheduled':
      return { text: 'Aún no ha salido', className: 'bg-line text-muted' };
  }
}
