import { readFile } from 'node:fs/promises';
import { asc, desc, sql } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import {
  collectorRuns,
  finalizeIdle,
  healthCheck,
  processResponse,
  rtObservations,
  scheduledStopTimes,
  scheduledTrips,
  stopArrivals,
  tripState,
  type Db,
} from '../src/index.ts';
import { withTestDb } from './helpers.ts';

const TRIP = '5133L28374R2S';
const T0 = new Date('2026-11-30T06:55:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

interface FakeTrip {
  tripId: string;
  stopId?: string;
  delay?: number;
  relationship?: string;
}

function feed(timestamp: number, trips: FakeTrip[]): string {
  return JSON.stringify({
    header: { gtfsRealtimeVersion: '2.0', timestamp: String(timestamp) },
    entity: trips.map((t) => ({
      id: `TUUPDATE_${t.tripId}`,
      tripUpdate: {
        trip: { tripId: t.tripId, scheduleRelationship: t.relationship ?? 'SCHEDULED' },
        ...(t.stopId
          ? { stopTimeUpdate: [{ stopId: t.stopId, arrival: { delay: t.delay ?? 0 } }] }
          : {}),
        ...(t.delay === undefined ? {} : { delay: t.delay }),
      },
    })),
  });
}

async function seedSchedule(db: Db, serviceDate = '2026-11-30', tripId = TRIP): Promise<void> {
  await db.insert(scheduledTrips).values({
    tripId,
    serviceDate,
    trainNumber: tripId.slice(5, 10),
    line: 'R2S',
    routeId: '51T0007R2S',
  });
  await db.insert(scheduledStopTimes).values(
    ['S1', 'S2', 'S3', 'S4', 'S5'].map((stopId, i) => ({
      tripId,
      stopSequence: i + 1,
      stopId,
      arrivalS: 8 * 3600 + i * 600,
      departureS: 8 * 3600 + i * 600,
    })),
  );
}

async function seedState(
  db: Db,
  overrides: Partial<typeof tripState.$inferInsert> = {},
): Promise<void> {
  await db.insert(tripState).values({
    tripId: TRIP,
    nextStopId: 'S2',
    delayS: 120,
    status: 'SCHEDULED',
    lastSeen: at(-60),
    ...overrides,
  });
}

const ok = (db: Db, body: string, observedAt: Date) =>
  processResponse(db, { status: 200, body, observedAt });

const arrivals = (db: Db) =>
  db
    .select({
      stopId: stopArrivals.stopId,
      delayS: stopArrivals.delayS,
      source: stopArrivals.source,
    })
    .from(stopArrivals)
    .orderBy(asc(stopArrivals.stopSequence), asc(stopArrivals.stopId));

describe('collector.process_response', () => {
  test('ok run writes observations, arrivals and state', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 60 }]), at(0));
      const second = await ok(db, feed(1060, [{ tripId: TRIP, stopId: 'S2', delay: 120 }]), at(60));

      expect(second).toEqual({ outcome: 'ok', trips: 1, changes: 2 });
      expect(await db.select().from(stopArrivals)).toEqual([
        {
          tripId: TRIP,
          stopId: 'S1',
          serviceDate: '2026-11-30',
          trainNumber: '28374',
          line: 'R2S',
          stopSequence: 1,
          scheduledArrival: new Date('2026-11-30T07:00:00Z'),
          delayS: 60,
          source: 'observed',
        },
      ]);
      expect(await db.$count(rtObservations)).toBe(2);
      expect(await db.select().from(tripState)).toEqual([
        { tripId: TRIP, nextStopId: 'S2', delayS: 120, status: 'SCHEDULED', lastSeen: at(60) },
      ]);
      const runs = await db.select().from(collectorRuns).orderBy(asc(collectorRuns.id));
      expect(runs.map((r) => [r.outcome, r.feedTimestamp])).toEqual([
        ['ok', 1000],
        ['ok', 1060],
      ]);
    });
  });

  test('non-200 response records error and keeps state', async () => {
    await withTestDb(async (db) => {
      await seedState(db, { lastSeen: at(-600) });
      const result = await processResponse(db, { status: 503, body: 'busy', observedAt: at(0) });
      expect(result).toEqual({ outcome: 'error', trips: 0, changes: 0 });
      const [last] = await db.select().from(collectorRuns).orderBy(desc(collectorRuns.id));
      expect(last).toMatchObject({ outcome: 'error', error: 'HTTP 503' });
      expect(await db.$count(tripState)).toBe(1);
      expect(await db.$count(stopArrivals)).toBe(0);
    });
  });

  test('invalid JSON records error', async () => {
    await withTestDb(async (db) => {
      const result = await ok(db, '<html>oops', at(0));
      expect(result.outcome).toBe('error');
      const [last] = await db.select().from(collectorRuns);
      expect(last?.error).toMatch(/invalid feed/i);
    });
  });

  test('same feed timestamp is stale and finalizes nothing', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 60 }]), at(0));
      const result = await ok(db, feed(1000, []), at(600));
      expect(result.outcome).toBe('stale');
      expect(await db.$count(stopArrivals)).toBe(0);
      expect(await db.$count(tripState)).toBe(1);
    });
  });

  test('empty feed is stale', async () => {
    await withTestDb(async (db) => {
      const night = JSON.stringify({
        header: { gtfsRealtimeVersion: '2.0', timestamp: '1795998962' },
      });
      expect(await ok(db, night, at(0))).toEqual({ outcome: 'stale', trips: 0, changes: 0 });
    });
  });

  test('ADDED trip without schedule stores null scheduled_arrival', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      const added = '5133L99999R2S';
      await ok(
        db,
        feed(1000, [{ tripId: added, stopId: 'S1', delay: 0, relationship: 'ADDED' }]),
        at(0),
      );
      await ok(
        db,
        feed(1060, [{ tripId: added, stopId: 'S2', delay: 60, relationship: 'ADDED' }]),
        at(60),
      );
      expect(await db.select().from(stopArrivals)).toEqual([
        {
          tripId: added,
          stopId: 'S1',
          serviceDate: '2026-11-30',
          trainNumber: '99999',
          line: 'R2S',
          stopSequence: null,
          scheduledArrival: null,
          delayS: 0,
          source: 'observed',
        },
      ]);
    });
  });

  test('infers skipped stops', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { nextStopId: 'S1', delayS: 60 });
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S4', delay: 60 }]), at(0));
      expect(await arrivals(db)).toEqual([
        { stopId: 'S1', delayS: 60, source: 'observed' },
        { stopId: 'S2', delayS: 60, source: 'inferred' },
        { stopId: 'S3', delayS: 60, source: 'inferred' },
      ]);
    });
  });

  test('finalizes a trip missing for 180 s', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { lastSeen: at(-181) });
      await ok(db, feed(1000, [{ tripId: '5133L11111R1', stopId: 'X', delay: 0 }]), at(0));
      expect(await arrivals(db)).toEqual([{ stopId: 'S2', delayS: 120, source: 'observed' }]);
      expect((await db.select().from(tripState)).map((t) => t.tripId)).toEqual(['5133L11111R1']);
    });
  });

  test('keeps a trip missing for 179 s', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { lastSeen: at(-179) });
      await ok(db, feed(1000, [{ tripId: '5133L11111R1', stopId: 'X', delay: 0 }]), at(0));
      expect(await db.$count(stopArrivals)).toBe(0);
      expect(await db.$count(tripState)).toBe(2);
    });
  });

  test('canceled trip is deleted without arrival', async () => {
    await withTestDb(async (db) => {
      await seedState(db, {
        status: 'CANCELED',
        nextStopId: null,
        delayS: null,
        lastSeen: at(-200),
      });
      await ok(db, feed(1000, [{ tripId: '5133L11111R1', stopId: 'X', delay: 0 }]), at(0));
      expect(await db.$count(stopArrivals)).toBe(0);
      expect((await db.select().from(tripState)).map((t) => t.tripId)).toEqual(['5133L11111R1']);
    });
  });

  test('unchanged trip produces no observation', async () => {
    await withTestDb(async (db) => {
      await seedState(db);
      const result = await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S2', delay: 120 }]), at(0));
      expect(result).toEqual({ outcome: 'ok', trips: 1, changes: 0 });
      expect(await db.$count(rtObservations)).toBe(0);
      expect((await db.select().from(tripState))[0]?.lastSeen).toEqual(at(0));
    });
  });

  test('ignores a next stop that moves backwards', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { nextStopId: 'S4' });
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S2', delay: 120 }]), at(0));
      expect(await db.$count(stopArrivals)).toBe(0);
    });
  });

  test('does not record an arrival when the previous delay is unknown', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { delayS: null });
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S3', delay: 60 }]), at(0));
      expect(await db.$count(stopArrivals)).toBe(0);
    });
  });

  test('parses the real feed sample', async () => {
    await withTestDb(async (db) => {
      const body = await readFile(
        new URL('./fixtures/trip_updates.sample.json', import.meta.url),
        'utf8',
      );
      expect(await ok(db, body, at(0))).toEqual({ outcome: 'ok', trips: 8, changes: 8 });
      const late = await db.select().from(tripState);
      expect(late.find((t) => t.tripId === '5132D25541R2S')).toMatchObject({
        nextStopId: '71604',
        delayS: 840,
      });
    });
  });

  test('same response id is processed once', async () => {
    await withTestDb(async (db) => {
      const body = feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]);
      await processResponse(db, { status: 200, body, observedAt: at(0), responseId: 7 });
      const again = await processResponse(db, {
        status: 200,
        body,
        observedAt: at(30),
        responseId: 7,
      });
      expect(again.outcome).toBe('duplicate');
      expect(await db.$count(collectorRuns)).toBe(1);
    });
  });

  test('scheduled_arrival follows GTFS noon-minus-12h on DST day', async () => {
    await withTestDb(async (db) => {
      const trip = '5185D28374R2S';
      await db.insert(scheduledTrips).values({
        tripId: trip,
        serviceDate: '2027-03-28',
        trainNumber: '28374',
        line: 'R2S',
        routeId: 'r',
      });
      await db.insert(scheduledStopTimes).values([
        { tripId: trip, stopSequence: 1, stopId: 'S1', arrivalS: 4 * 3600, departureS: 4 * 3600 },
        { tripId: trip, stopSequence: 2, stopId: 'S2', arrivalS: 5 * 3600, departureS: 5 * 3600 },
      ]);
      const t = new Date('2027-03-28T02:00:00Z');
      await ok(db, feed(1, [{ tripId: trip, stopId: 'S1', delay: 0 }]), t);
      await ok(
        db,
        feed(2, [{ tripId: trip, stopId: 'S2', delay: 0 }]),
        new Date(t.getTime() + 60_000),
      );
      const [row] = await db.select().from(stopArrivals);
      expect(row?.scheduledArrival?.toISOString()).toBe('2027-03-28T02:00:00.000Z');
    });
  });

  test('non-numeric or out-of-range delay is treated as unknown', async () => {
    await withTestDb(async (db) => {
      const body = JSON.stringify({
        header: { timestamp: '1000' },
        entity: [
          { tripUpdate: { trip: { tripId: TRIP }, stopTimeUpdate: [{ stopId: 'S1' }], delay: 'abc' } },
          {
            tripUpdate: {
              trip: { tripId: '5133L11111R1' },
              stopTimeUpdate: [{ stopId: 'X', arrival: { delay: 99999999999 } }],
            },
          },
        ],
      });
      expect(await ok(db, body, at(0))).toEqual({ outcome: 'ok', trips: 2, changes: 2 });
      const delays = (await db.select().from(tripState)).map((t) => t.delayS);
      expect(delays).toEqual([null, null]);
    });
  });

  test('older feed timestamp is stale', async () => {
    await withTestDb(async (db) => {
      await ok(db, feed(1002, [{ tripId: TRIP, stopId: 'S2', delay: 0 }]), at(0));
      const older = await ok(db, feed(990, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]), at(30));
      expect(older.outcome).toBe('stale');
      expect((await db.select().from(tripState))[0]?.nextStopId).toBe('S2');
    });
  });

  test('trip reappearing after finalization starts fresh', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { lastSeen: at(-200) });
      await ok(db, feed(1000, [{ tripId: '5133L11111R1', stopId: 'X', delay: 0 }]), at(0));
      const back = await ok(db, feed(1030, [{ tripId: TRIP, stopId: 'S4', delay: 300 }]), at(30));
      expect(back.outcome).toBe('ok');
      expect(await arrivals(db)).toEqual([{ stopId: 'S2', delayS: 120, source: 'observed' }]);
      expect((await db.select().from(tripState)).find((t) => t.tripId === TRIP)?.nextStopId).toBe('S4');
    });
  });
});

describe('collector.finalize_idle', () => {
  test('closes trains idle longer than the threshold with their last stop', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await seedState(db, { lastSeen: at(-1900) });
      await seedState(db, {
        tripId: '5133L25831R1',
        status: 'CANCELED',
        nextStopId: null,
        delayS: null,
        lastSeen: at(-1900),
      });
      await seedState(db, { tripId: '5133L11111R1', lastSeen: at(-60) });
      expect(await finalizeIdle(db, at(0), 1800)).toBe(2);
      expect(await db.select().from(stopArrivals)).toMatchObject([
        { tripId: TRIP, stopId: 'S2', delayS: 120, source: 'observed', stopSequence: 2 },
      ]);
      expect((await db.select().from(tripState)).map((t) => t.tripId)).toEqual(['5133L11111R1']);
    });
  });
});

describe('collector.health', () => {
  test('is healthy right after an ok run', async () => {
    await withTestDb(async (db) => {
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]), at(0));
      expect(await healthCheck(db, at(60))).toEqual({ healthy: true, lastOkAgeS: 60, lastRunAgeS: 60 });
    });
  });

  test('stays healthy at night when the feed has no trains', async () => {
    await withTestDb(async (db) => {
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]), at(-7200));
      const night = JSON.stringify({ header: { timestamp: '2000' } });
      await ok(db, night, at(0));
      expect((await healthCheck(db, at(30))).healthy).toBe(true);
    });
  });

  test('is unhealthy when the latest runs are errors', async () => {
    await withTestDb(async (db) => {
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]), at(-600));
      await processResponse(db, { status: 503, body: '', observedAt: at(0) });
      expect((await healthCheck(db, at(30))).healthy).toBe(false);
    });
  });

  test('is unhealthy when nothing ran recently', async () => {
    await withTestDb(async (db) => {
      await ok(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 0 }]), at(0));
      expect((await healthCheck(db, at(301))).healthy).toBe(false);
    });
  });
});

describe('security', () => {
  test('all public tables have row level security enabled', async () => {
    await withTestDb(async (db) => {
      const rows = await db.execute<{ relname: string; relrowsecurity: boolean }>(sql`
        select c.relname, c.relrowsecurity from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'`);
      expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
    });
  });
});
