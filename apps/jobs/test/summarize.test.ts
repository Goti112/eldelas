import {
  dailyTrainSummary,
  rtObservations,
  scheduledTrips,
  stopArrivals,
  tripState,
  type Db,
} from '@eldelas/db';
import { withTestDb } from '@eldelas/db/test-helpers';
import { expect, test } from 'vitest';
import { closeDay, summarizeDay } from '../src/summarize.ts';

const DAY = '2026-11-30';

async function seed(db: Db): Promise<void> {
  await db.insert(scheduledTrips).values([
    { tripId: '5133L28374R2S', serviceDate: DAY, trainNumber: '28374', line: 'R2S', routeId: 'r' },
    { tripId: '5133L25831R1', serviceDate: DAY, trainNumber: '25831', line: 'R1', routeId: 'r' },
    { tripId: '5133L77550R4', serviceDate: DAY, trainNumber: '77550', line: 'R4', routeId: 'r' },
  ]);
  const arrival = {
    serviceDate: DAY,
    trainNumber: '28374',
    line: 'R2S',
    source: 'observed' as const,
  };
  await db.insert(stopArrivals).values([
    { ...arrival, tripId: '5133L28374R2S', stopId: 'S1', stopSequence: 1, delayS: 60 },
    { ...arrival, tripId: '5133L28374R2S', stopId: 'S3', stopSequence: 3, delayS: 180 },
  ]);
  await db.insert(rtObservations).values({
    observedAt: new Date('2026-11-30T07:00:00Z'),
    tripId: '5133L25831R1',
    nextStopId: null,
    delayS: null,
    status: 'CANCELED',
  });
}

const summaryRows = (db: Db) =>
  db.select().from(dailyTrainSummary).orderBy(dailyTrainSummary.trainNumber);

test('summarizes ran, canceled and no_data trains', async () => {
  await withTestDb(async (db) => {
    await seed(db);
    expect(await summarizeDay(db, DAY)).toEqual({ trains: 3 });
    expect(await summaryRows(db)).toEqual([
      {
        serviceDate: DAY,
        trainNumber: '25831',
        line: 'R1',
        status: 'canceled',
        finalDelayS: null,
        delays: {},
      },
      {
        serviceDate: DAY,
        trainNumber: '28374',
        line: 'R2S',
        status: 'ran',
        finalDelayS: 180,
        delays: { S1: 60, S3: 180 },
      },
      {
        serviceDate: DAY,
        trainNumber: '77550',
        line: 'R4',
        status: 'no_data',
        finalDelayS: null,
        delays: {},
      },
    ]);
  });
});

test('summarize is idempotent', async () => {
  await withTestDb(async (db) => {
    await seed(db);
    await summarizeDay(db, DAY);
    const first = await summaryRows(db);
    expect(await summarizeDay(db, DAY)).toEqual({ trains: 3 });
    expect(await summaryRows(db)).toEqual(first);
  });
});

test('includes unscheduled trains that have arrivals', async () => {
  await withTestDb(async (db) => {
    await db.insert(stopArrivals).values({
      tripId: '5133L99999R2S',
      stopId: 'S1',
      serviceDate: DAY,
      trainNumber: '99999',
      line: 'R2S',
      delayS: 0,
      source: 'observed',
    });
    expect(await summarizeDay(db, DAY)).toEqual({ trains: 1 });
    expect((await summaryRows(db))[0]).toMatchObject({
      trainNumber: '99999',
      status: 'ran',
      finalDelayS: 0,
    });
  });
});

test('night close-out finalizes idle trains before summarizing', async () => {
  await withTestDb(async (db) => {
    await db.insert(scheduledTrips).values({
      tripId: '5133L28374R2S',
      serviceDate: DAY,
      trainNumber: '28374',
      line: 'R2S',
      routeId: 'r',
    });
    await db.insert(tripState).values({
      tripId: '5133L28374R2S',
      nextStopId: 'S9',
      delayS: 240,
      status: 'SCHEDULED',
      lastSeen: new Date('2026-11-30T23:40:00Z'),
    });
    await closeDay(db, DAY, new Date('2026-12-01T03:30:00Z'));
    expect((await summaryRows(db))[0]).toMatchObject({ status: 'ran', finalDelayS: 240 });
  });
});
