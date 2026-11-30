import {
  collectorRuns,
  scheduledStopTimes,
  scheduledTrips,
  stopArrivals,
  tripState,
  type Db,
} from '@eldelas/db';
import { withTestDb } from '@eldelas/db/test-helpers';
import { desc } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { healthStatus, runCollector } from '../src/run.ts';

const TRIP = '5133L28374R2S';
const T0 = new Date('2026-11-30T06:55:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

interface FakeTrip {
  tripId: string;
  stopId?: string;
  delay?: number;
  relationship?: string;
}

function feed(timestamp: number, trips: FakeTrip[]): unknown {
  return {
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
  };
}

async function seedSchedule(db: Db): Promise<void> {
  await db.insert(scheduledTrips).values({
    tripId: TRIP,
    serviceDate: '2026-11-30',
    trainNumber: '28374',
    line: 'R2S',
    routeId: '51T0007R2S',
  });
  await db.insert(scheduledStopTimes).values([
    { tripId: TRIP, stopSequence: 1, stopId: 'S1', arrivalS: 8 * 3600, departureS: 8 * 3600 },
    {
      tripId: TRIP,
      stopSequence: 2,
      stopId: 'S2',
      arrivalS: 8 * 3600 + 600,
      departureS: 8 * 3600 + 660,
    },
    {
      tripId: TRIP,
      stopSequence: 3,
      stopId: 'S3',
      arrivalS: 8 * 3600 + 1200,
      departureS: 8 * 3600 + 1200,
    },
  ]);
}

const run = (db: Db, payload: unknown, now: Date) =>
  runCollector({ db, fetchFeed: async () => payload, now: () => now });

describe('runCollector', () => {
  test('ok run writes observations, arrivals and state', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await run(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 60 }]), at(0));
      const second = await run(
        db,
        feed(1060, [{ tripId: TRIP, stopId: 'S2', delay: 120 }]),
        at(60),
      );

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
      const runs = await db.select().from(collectorRuns);
      expect(runs.map((r) => r.outcome)).toEqual(['ok', 'ok']);
      expect(await db.select().from(tripState)).toEqual([
        { tripId: TRIP, nextStopId: 'S2', delayS: 120, status: 'SCHEDULED', lastSeen: at(60) },
      ]);
    });
  });

  test('fetch failure records error and keeps state', async () => {
    await withTestDb(async (db) => {
      await db.insert(tripState).values({
        tripId: TRIP,
        nextStopId: 'S1',
        delayS: 0,
        status: 'SCHEDULED',
        lastSeen: at(-600),
      });
      const result = await runCollector({
        db,
        fetchFeed: async () => {
          throw new Error('HTTP 503');
        },
        now: () => at(0),
      });
      expect(result).toEqual({ outcome: 'error', trips: 0, changes: 0 });
      const [last] = await db.select().from(collectorRuns).orderBy(desc(collectorRuns.id));
      expect(last).toMatchObject({ outcome: 'error', error: 'HTTP 503' });
      expect(await db.$count(tripState)).toBe(1);
    });
  });

  test('same feed timestamp is stale and finalizes nothing', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      await run(db, feed(1000, [{ tripId: TRIP, stopId: 'S1', delay: 60 }]), at(0));
      const result = await run(db, feed(1000, []), at(600));
      expect(result.outcome).toBe('stale');
      expect(await db.$count(stopArrivals)).toBe(0);
      expect(await db.$count(tripState)).toBe(1);
    });
  });

  test('empty feed is stale', async () => {
    await withTestDb(async (db) => {
      const night = { header: { gtfsRealtimeVersion: '2.0', timestamp: '1795998962' } };
      const result = await run(db, night, at(0));
      expect(result).toEqual({ outcome: 'stale', trips: 0, changes: 0 });
    });
  });

  test('ADDED trip without schedule stores null scheduled_arrival', async () => {
    await withTestDb(async (db) => {
      await seedSchedule(db);
      const added = '5133L99999R2S';
      await run(
        db,
        feed(1000, [{ tripId: added, stopId: 'S1', delay: 0, relationship: 'ADDED' }]),
        at(0),
      );
      await run(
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
});

describe('healthStatus', () => {
  test('is healthy when the last ok run is recent', async () => {
    await withTestDb(async (db) => {
      await db
        .insert(collectorRuns)
        .values({ startedAt: at(0), outcome: 'ok', trips: 1, changes: 0 });
      expect(await healthStatus(db, at(60))).toEqual({ status: 200, body: { lastOkAgeS: 60 } });
    });
  });

  test('is unhealthy when the last ok run is older than 300 s or missing', async () => {
    await withTestDb(async (db) => {
      expect((await healthStatus(db, at(0))).status).toBe(503);
      await db
        .insert(collectorRuns)
        .values({ startedAt: at(0), outcome: 'ok', trips: 1, changes: 0 });
      expect(await healthStatus(db, at(301))).toEqual({ status: 503, body: { lastOkAgeS: 301 } });
    });
  });
});
