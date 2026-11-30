import {
  collectorRuns,
  rtObservations,
  scheduledStopTimes,
  scheduledTrips,
  stopArrivals,
  tripState,
  excludedColumns,
  type Db,
} from '@eldelas/db';
import {
  inferChanges,
  parseTripId,
  parseTripUpdates,
  serviceInstant,
  TIME_ZONE,
  type Arrival,
  type RtTrip,
  type TripStatus,
} from '@eldelas/shared';
import { desc, eq, inArray, like } from 'drizzle-orm';

export type Outcome = 'ok' | 'stale' | 'error';

export interface CollectorResult {
  outcome: Outcome;
  trips: number;
  changes: number;
}

export interface CollectorDeps {
  db: Db;
  fetchFeed: () => Promise<unknown>;
  now: () => Date;
}

interface ScheduledStop {
  stopId: string;
  stopSequence: number;
  arrivalS: number;
}

interface ScheduledTrip {
  serviceDate: string;
  stops: ScheduledStop[];
}

const HEALTHY_WITHIN_S = 300;
const SERVICE_DAY_ROLLOVER_HOURS = 4;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function loadSchedule(db: Db, tripIds: string[]): Promise<Map<string, ScheduledTrip>> {
  const schedule = new Map<string, ScheduledTrip>();
  if (tripIds.length === 0) return schedule;
  const rows = await db
    .select({
      tripId: scheduledStopTimes.tripId,
      stopId: scheduledStopTimes.stopId,
      stopSequence: scheduledStopTimes.stopSequence,
      arrivalS: scheduledStopTimes.arrivalS,
      serviceDate: scheduledTrips.serviceDate,
    })
    .from(scheduledStopTimes)
    .innerJoin(scheduledTrips, eq(scheduledTrips.tripId, scheduledStopTimes.tripId))
    .where(inArray(scheduledStopTimes.tripId, tripIds))
    .orderBy(scheduledStopTimes.tripId, scheduledStopTimes.stopSequence);
  for (const row of rows) {
    const trip = schedule.get(row.tripId) ?? { serviceDate: row.serviceDate, stops: [] };
    trip.stops.push({ stopId: row.stopId, stopSequence: row.stopSequence, arrivalS: row.arrivalS });
    schedule.set(row.tripId, trip);
  }
  return schedule;
}

function localServiceDate(now: Date): string {
  return Temporal.Instant.fromEpochMilliseconds(
    now.getTime() - SERVICE_DAY_ROLLOVER_HOURS * 3_600_000,
  )
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate()
    .toString();
}

async function serviceDateFor(
  db: Db,
  serviceId: string,
  now: Date,
  cache: Map<string, string>,
): Promise<string> {
  const cached = cache.get(serviceId);
  if (cached) return cached;
  const [sibling] = await db
    .select({ serviceDate: scheduledTrips.serviceDate })
    .from(scheduledTrips)
    .where(like(scheduledTrips.tripId, `${serviceId}%`))
    .limit(1);
  const date = sibling?.serviceDate ?? localServiceDate(now);
  cache.set(serviceId, date);
  return date;
}

async function toArrivalRows(
  db: Db,
  arrivals: Arrival[],
  schedule: Map<string, ScheduledTrip>,
  now: Date,
): Promise<(typeof stopArrivals.$inferInsert)[]> {
  const dates = new Map<string, string>();
  const rows = new Map<string, typeof stopArrivals.$inferInsert>();
  for (const arrival of arrivals) {
    let parts;
    try {
      parts = parseTripId(arrival.tripId);
    } catch {
      continue;
    }
    const trip = schedule.get(arrival.tripId);
    const stop = trip?.stops.find((s) => s.stopId === arrival.stopId);
    const serviceDate =
      trip?.serviceDate ?? (await serviceDateFor(db, parts.serviceId, now, dates));
    rows.set(`${arrival.tripId}|${arrival.stopId}`, {
      tripId: arrival.tripId,
      stopId: arrival.stopId,
      serviceDate,
      trainNumber: parts.trainNumber,
      line: parts.line,
      stopSequence: stop?.stopSequence ?? null,
      scheduledArrival: stop ? serviceInstant(serviceDate, stop.arrivalS) : null,
      delayS: arrival.delayS,
      source: arrival.source,
    });
  }
  return [...rows.values()];
}

export async function runCollector({
  db,
  fetchFeed,
  now,
}: CollectorDeps): Promise<CollectorResult> {
  const startedAt = now();
  const record = (
    outcome: Outcome,
    trips: number,
    changes: number,
    feedTimestamp: number | null,
    error: string | null = null,
  ) =>
    db.insert(collectorRuns).values({ startedAt, outcome, trips, changes, feedTimestamp, error });

  let feed: { feedTimestamp: number; trips: RtTrip[] };
  try {
    feed = parseTripUpdates(await fetchFeed());
  } catch (error) {
    await record('error', 0, 0, null, message(error));
    return { outcome: 'error', trips: 0, changes: 0 };
  }

  const [lastOk] = await db
    .select({ feedTimestamp: collectorRuns.feedTimestamp })
    .from(collectorRuns)
    .where(eq(collectorRuns.outcome, 'ok'))
    .orderBy(desc(collectorRuns.id))
    .limit(1);
  if (feed.trips.length === 0 || lastOk?.feedTimestamp === feed.feedTimestamp) {
    await record('stale', feed.trips.length, 0, feed.feedTimestamp);
    return { outcome: 'stale', trips: feed.trips.length, changes: 0 };
  }

  const previous = (await db.select().from(tripState)).map((row) => ({
    ...row,
    status: row.status as TripStatus,
  }));
  const tripIds = [
    ...new Set([...feed.trips.map((t) => t.tripId), ...previous.map((p) => p.tripId)]),
  ];
  const schedule = await loadSchedule(db, tripIds);
  const changes = inferChanges(previous, feed.trips, startedAt, (id) =>
    schedule.get(id)?.stops.map((s) => s.stopId),
  );
  const arrivalRows = await toArrivalRows(db, changes.arrivals, schedule, startedAt);
  const changeCount = changes.observations.length + changes.arrivals.length;

  await db.transaction(async (tx) => {
    if (changes.observations.length > 0) {
      await tx
        .insert(rtObservations)
        .values(changes.observations.map((o) => ({ ...o, observedAt: startedAt })));
    }
    if (arrivalRows.length > 0) {
      await tx
        .insert(stopArrivals)
        .values(arrivalRows)
        .onConflictDoUpdate({
          target: [stopArrivals.tripId, stopArrivals.stopId],
          set: excludedColumns(stopArrivals, [
            'serviceDate',
            'stopSequence',
            'scheduledArrival',
            'delayS',
            'source',
          ]),
        });
    }
    if (changes.upserts.length > 0) {
      await tx
        .insert(tripState)
        .values(changes.upserts)
        .onConflictDoUpdate({
          target: tripState.tripId,
          set: excludedColumns(tripState, ['nextStopId', 'delayS', 'status', 'lastSeen']),
        });
    }
    if (changes.deletes.length > 0) {
      await tx.delete(tripState).where(inArray(tripState.tripId, changes.deletes));
    }
    await tx.insert(collectorRuns).values({
      startedAt,
      outcome: 'ok',
      trips: feed.trips.length,
      changes: changeCount,
      feedTimestamp: feed.feedTimestamp,
    });
  });

  return { outcome: 'ok', trips: feed.trips.length, changes: changeCount };
}

export async function healthStatus(
  db: Db,
  now: Date,
): Promise<{ status: 200 | 503; body: { lastOkAgeS: number | null } }> {
  const [lastOk] = await db
    .select({ startedAt: collectorRuns.startedAt })
    .from(collectorRuns)
    .where(eq(collectorRuns.outcome, 'ok'))
    .orderBy(desc(collectorRuns.id))
    .limit(1);
  if (!lastOk) return { status: 503, body: { lastOkAgeS: null } };
  const lastOkAgeS = Math.round((now.getTime() - lastOk.startedAt.getTime()) / 1000);
  return { status: lastOkAgeS < HEALTHY_WITHIN_S ? 200 : 503, body: { lastOkAgeS } };
}
