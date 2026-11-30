import type { RtTrip, TripStatus } from './parse.ts';

export interface TripStateRow {
  tripId: string;
  nextStopId: string | null;
  delayS: number | null;
  status: TripStatus;
  lastSeen: Date;
}

export type StopSeq = (tripId: string) => string[] | undefined;

export interface Arrival {
  tripId: string;
  stopId: string;
  delayS: number;
  source: 'observed' | 'inferred';
}

export interface Changes {
  observations: RtTrip[];
  arrivals: Arrival[];
  upserts: TripStateRow[];
  deletes: string[];
}

export const FINALIZE_AFTER_MS = 180_000;

function arrivalsBetween(previous: TripStateRow, nextStopId: string, stopSeq: StopSeq): Arrival[] {
  const { tripId, nextStopId: reached, delayS } = previous;
  if (reached === null || delayS === null) return [];
  const observed: Arrival = { tripId, stopId: reached, delayS, source: 'observed' };

  const sequence = stopSeq(tripId);
  if (!sequence) return [observed];
  const from = sequence.indexOf(reached);
  const to = sequence.indexOf(nextStopId);
  if (from === -1 || to === -1) return [observed];
  if (to <= from) return [];

  const skipped = sequence
    .slice(from + 1, to)
    .map((stopId): Arrival => ({ tripId, stopId, delayS, source: 'inferred' }));
  return [observed, ...skipped];
}

export function inferChanges(
  prev: TripStateRow[],
  feed: RtTrip[],
  now: Date,
  stopSeq: StopSeq,
): Changes {
  const previous = new Map(prev.map((row) => [row.tripId, row]));
  const changes: Changes = { observations: [], arrivals: [], upserts: [], deletes: [] };
  const seen = new Set<string>();

  for (const trip of feed) {
    seen.add(trip.tripId);
    const before = previous.get(trip.tripId);
    const changed =
      !before ||
      before.nextStopId !== trip.nextStopId ||
      before.delayS !== trip.delayS ||
      before.status !== trip.status;

    if (changed) changes.observations.push(trip);
    changes.upserts.push({ ...trip, lastSeen: now });

    if (before && trip.nextStopId !== null && before.nextStopId !== trip.nextStopId) {
      changes.arrivals.push(...arrivalsBetween(before, trip.nextStopId, stopSeq));
    }
  }

  for (const before of prev) {
    if (seen.has(before.tripId)) continue;
    if (now.getTime() - before.lastSeen.getTime() < FINALIZE_AFTER_MS) continue;
    if (before.status !== 'CANCELED' && before.nextStopId !== null && before.delayS !== null) {
      changes.arrivals.push({
        tripId: before.tripId,
        stopId: before.nextStopId,
        delayS: before.delayS,
        source: 'observed',
      });
    }
    changes.deletes.push(before.tripId);
  }

  return changes;
}
