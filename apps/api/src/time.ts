import { TIME_ZONE } from '@eldelas/shared';

const pad = (n: number) => String(n).padStart(2, '0');

/** GTFS seconds of the service day → "HH:MM" on the clock (trains after midnight wrap to 00:xx). */
export function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

/** "HH:MM" → GTFS seconds of the service day. */
export function parseClock(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 3600 + m * 60;
}

/** Seconds since local midnight right now, in the GTFS convention. */
export function secondsOfDay(now: Date): number {
  const t = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(TIME_ZONE);
  return t.hour * 3600 + t.minute * 60 + t.second;
}

/** "Sant Vicenc de Calders        -Barcelona-Estació de França" → "Sant Vicenc de Calders – Barcelona-Estació de França". */
export function routeName(longName: string): string {
  return longName
    .replace(/\s{2,}-\s*/, ' – ')
    .replace(/\s+/g, ' ')
    .trim();
}
