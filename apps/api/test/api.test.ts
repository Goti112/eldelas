import {
  dailyTrainSummary,
  routes,
  scheduledStopTimes,
  scheduledTrips,
  stations,
  stopArrivals,
  tripState,
  type Db,
} from '@eldelas/db';
import { withTestDb } from '@eldelas/db/test-helpers';
import { sql, type SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type {
  Journey,
  LineDetail,
  LineList,
  StationDetail,
  StationList,
} from '@eldelas/shared/api';
import { buildApp } from '../src/app.ts';
import { liveAt } from '../src/queries.ts';

const TODAY = '2026-12-01';
// 08:00 in Barcelona.
const NOW = new Date('2026-12-01T07:00:00Z');
const H = (h: number, m = 0) => h * 3600 + m * 60;

const TRAINS = [
  { number: '10001', start: H(7, 30) },
  { number: '10002', start: H(8, 0) },
  { number: '10003', start: H(8, 30) },
];

async function seed(db: Db): Promise<void> {
  await db.insert(stations).values([
    { stopId: 'A', name: 'Alfa', lat: 41, lon: 2 },
    { stopId: 'B', name: 'Beta', lat: 41, lon: 2 },
    { stopId: 'C', name: 'Gamma', lat: 41, lon: 2 },
  ]);
  await db.insert(routes).values({
    routeId: 'r1',
    shortName: 'R1',
    longName: 'Alfa              -Gamma',
    color: 'FF0000',
  });

  for (const t of TRAINS) {
    const tripId = `5101X${t.number}R1`;
    await db
      .insert(scheduledTrips)
      .values({ tripId, serviceDate: TODAY, trainNumber: t.number, line: 'R1', routeId: 'r1' });
    await db.insert(scheduledStopTimes).values(
      ['A', 'B', 'C'].map((stopId, i) => ({
        tripId,
        stopSequence: i + 1,
        stopId,
        arrivalS: t.start + i * 20 * 60,
        departureS: t.start + i * 20 * 60,
      })),
    );
  }

  // Five past days: 10001 always on time, 10002 ten minutes late at C, 10003 canceled once.
  const days = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'];
  for (const [i, day] of days.entries()) {
    await db.insert(dailyTrainSummary).values([
      {
        serviceDate: day,
        trainNumber: '10001',
        line: 'R1',
        status: 'ran',
        finalDelayS: 0,
        delays: { A: 0, C: 0 },
      },
      {
        serviceDate: day,
        trainNumber: '10002',
        line: 'R1',
        status: 'ran',
        finalDelayS: 600,
        delays: { A: 60, C: 600 },
      },
      i === 0
        ? {
            serviceDate: day,
            trainNumber: '10003',
            line: 'R1',
            status: 'canceled',
            finalDelayS: null,
            delays: {},
          }
        : {
            serviceDate: day,
            trainNumber: '10003',
            line: 'R1',
            status: 'ran',
            finalDelayS: 120,
            delays: { C: 120 },
          },
    ]);
  }
  // Outside the 30-day window: must be ignored.
  await db.insert(dailyTrainSummary).values({
    serviceDate: '2026-10-01',
    trainNumber: '10001',
    line: 'R1',
    status: 'canceled',
    finalDelayS: null,
    delays: {},
  });

  // Today: 10001 already reached C one minute late, 10002 is running five minutes late.
  await db.insert(stopArrivals).values({
    tripId: '5101X10001R1',
    stopId: 'C',
    serviceDate: TODAY,
    trainNumber: '10001',
    line: 'R1',
    stopSequence: 3,
    delayS: 60,
    source: 'observed',
  });
  await db.insert(tripState).values({
    tripId: '5101X10002R1',
    nextStopId: 'B',
    delayS: 300,
    status: 'SCHEDULED',
    lastSeen: NOW,
  });
}

type Get = <T = unknown>(url: string) => Promise<{ status: number; body: T }>;

async function withApp(fn: (get: Get) => Promise<void>): Promise<void> {
  await withTestDb(async (db) => {
    await seed(db);
    const app = await buildApp({ db, now: () => NOW });
    try {
      await fn(async <T>(url: string) => {
        const res = await app.inject({ method: 'GET', url });
        return { status: res.statusCode, body: res.json() as T };
      });
    } finally {
      await app.close();
    }
  });
}

describe('api', () => {
  it('recommends the latest train that arrives on time most days', async () => {
    await withApp(async (get) => {
      const { status, body } = await get<Journey>('/journeys?from=A&to=C&arriveBy=08:45');
      expect(status).toBe(200);
      expect(body.date).toBe(TODAY);
      expect(body.options.map((o) => o.trainNumber)).toEqual(['10001', '10002']);

      const [first, second] = body.options;
      expect(first).toMatchObject({
        departure: '07:30',
        arrival: '08:10',
        minutes: 40,
        onTimeShare: 1,
      });
      expect(first?.history).toMatchObject({ days: 5, late: 0, canceled: 0 });
      expect(first?.live).toEqual({ state: 'arrived', delayS: 60 });

      expect(second).toMatchObject({ arrival: '08:40', onTimeShare: 0 });
      expect(second?.history).toMatchObject({ days: 5, late: 5, avgDelayS: 600 });
      expect(second?.live).toEqual({ state: 'running', delayS: 300 });

      expect(body.recommendation).toEqual({
        trainNumber: '10001',
        reason: 'reliable',
        onTimeShare: 1,
      });
    });
  });

  it('returns nothing for a day without schedule', async () => {
    await withApp(async (get) => {
      const { body } = await get<Journey>('/journeys?from=A&to=C&arriveBy=09:30&date=2026-12-02');
      expect(body.options).toEqual([]);
      expect(body.recommendation).toBeNull();
    });
  });

  it('rejects bad input and unknown stations', async () => {
    await withApp(async (get) => {
      expect((await get('/journeys?from=A&to=C&arriveBy=8:45')).status).toBe(400);
      expect((await get('/journeys?from=A&to=Z&arriveBy=08:45')).status).toBe(404);
      expect((await get('/stations/Z')).status).toBe(404);
      expect((await get('/lines/R99')).status).toBe(404);
    });
  });

  it('lists stations with their lines', async () => {
    await withApp(async (get) => {
      const { body } = await get<StationList>('/stations');
      expect(body.stations.map((s) => s.name)).toEqual(['Alfa', 'Beta', 'Gamma']);
      expect(body.stations[0]?.lines).toEqual([{ line: 'R1', color: 'FF0000' }]);
    });
  });

  it('shows upcoming departures with reliability at that station', async () => {
    await withApp(async (get) => {
      const { body } = await get<StationDetail>('/stations/A?from=07:45');
      expect(body.name).toBe('Alfa');
      expect(body.departures.map((d) => [d.trainNumber, d.time, d.destination])).toEqual([
        ['10002', '08:00', 'Gamma'],
        ['10003', '08:30', 'Gamma'],
      ]);
      expect(body.departures[0]?.history).toMatchObject({ days: 5, avgDelayS: 60, late: 0 });
      // 10003 has no reading at A, only the canceled day counts.
      expect(body.departures[1]?.history).toMatchObject({ days: 1, canceled: 1 });

      const terminus = await get<StationDetail>('/stations/C?from=00:00');
      expect(terminus.body.departures).toEqual([]);
    });
  });

  it('summarizes lines and their trains', async () => {
    await withApp(async (get) => {
      const list = await get<LineList>('/lines');
      expect(list.body.lines).toHaveLength(1);
      expect(list.body.lines[0]).toMatchObject({
        line: 'R1',
        name: 'Alfa – Gamma',
        trainsToday: 3,
      });
      // 15 train-days: 5 late (10002) + 1 canceled (10003).
      expect(list.body.lines[0]?.history).toMatchObject({ days: 15, late: 6, canceled: 1 });

      const { body } = await get<LineDetail>('/lines/r1');
      expect(body.stations.map((s) => s.name)).toEqual(['Alfa', 'Beta', 'Gamma']);
      expect(
        body.trains.map((t) => [t.trainNumber, t.origin, t.destination, t.departure, t.arrival]),
      ).toEqual([
        ['10001', 'Alfa', 'Gamma', '07:30', '08:10'],
        ['10002', 'Alfa', 'Gamma', '08:00', '08:40'],
        ['10003', 'Alfa', 'Gamma', '08:30', '09:10'],
      ]);
      expect(body.trains[2]?.live).toEqual({ state: 'scheduled', delayS: null });
    });
  });

  it('publishes the OpenAPI document', async () => {
    await withApp(async (get) => {
      const { status, body } = await get<{ paths: Record<string, unknown> }>('/docs/json');
      expect(status).toBe(200);
      expect(Object.keys(body.paths)).toEqual(
        expect.arrayContaining([
          '/journeys',
          '/stations',
          '/stations/{id}',
          '/lines',
          '/lines/{line}',
        ]),
      );
    });
  });
});

describe('read-only role', () => {
  it('can read what the api needs and nothing else', async () => {
    await withTestDb(async (db) => {
      await seed(db);
      const asApi = (query: SQL) =>
        db.transaction(async (tx) => {
          await tx.execute(sql`set local role eldelas_api`);
          return tx.execute<{ n: number }>(query);
        });
      const [row] = await asApi(sql`select count(*)::integer as n from daily_train_summary`);
      expect(row?.n).toBe(16);
      await expect(asApi(sql`delete from stations`)).rejects.toThrow();
      await expect(asApi(sql`select count(*)::integer as n from collector_runs`)).rejects.toThrow();
    });
  });
});

describe('liveAt', () => {
  it('says "not left yet" only until shortly after the departure time', () => {
    expect(liveAt(undefined, 'A', H(8), H(8, 5))).toEqual({ state: 'scheduled', delayS: null });
    expect(liveAt(undefined, 'A', H(8), H(8, 11))).toBeNull();
  });
});
