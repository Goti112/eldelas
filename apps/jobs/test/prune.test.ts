import {
  collectorRuns,
  dailyTrainSummary,
  rtObservations,
  scheduledStopTimes,
  scheduledTrips,
  stopArrivals,
  type Db,
} from '@eldelas/db';
import { withTestDb } from '@eldelas/db/test-helpers';
import { localDate } from '@eldelas/shared';
import { expect, test } from 'vitest';
import { prune, RETENTION } from '../src/prune.ts';

const NOW = new Date('2026-11-30T03:30:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const dateDaysAgo = (days: number) => localDate(NOW, -days);

async function seedAround(
  db: Db,
  table: 'old' | 'recent',
  ages: Record<keyof typeof RETENTION, number>,
): Promise<void> {
  const suffix = table === 'old' ? '1' : '2';
  const tripId = `5133L0000${suffix}R2S`;
  await db.insert(scheduledTrips).values({
    tripId,
    serviceDate: dateDaysAgo(ages.scheduleDays),
    trainNumber: `0000${suffix}`,
    line: 'R2S',
    routeId: 'r',
  });
  await db
    .insert(scheduledStopTimes)
    .values({ tripId, stopSequence: 1, stopId: 'S1', arrivalS: 0, departureS: 0 });
  await db.insert(rtObservations).values({
    observedAt: daysAgo(ages.observationDays),
    tripId,
    nextStopId: 'S1',
    delayS: 0,
    status: 'SCHEDULED',
  });
  await db.insert(stopArrivals).values({
    tripId,
    stopId: 'S1',
    serviceDate: dateDaysAgo(ages.arrivalDays),
    trainNumber: `0000${suffix}`,
    line: 'R2S',
    delayS: 0,
    source: 'observed',
  });
  await db
    .insert(collectorRuns)
    .values({ startedAt: daysAgo(ages.collectorRunDays), outcome: 'ok', trips: 1, changes: 0 });
}

test('prune keeps daily_train_summary and removes old detail', async () => {
  await withTestDb(async (db) => {
    const outside = Object.fromEntries(Object.entries(RETENTION).map(([k, v]) => [k, v + 1]));
    const inside = Object.fromEntries(Object.entries(RETENTION).map(([k, v]) => [k, v - 1]));
    await seedAround(db, 'old', outside as typeof RETENTION);
    await seedAround(db, 'recent', inside as typeof RETENTION);
    await db.insert(dailyTrainSummary).values({
      serviceDate: dateDaysAgo(800),
      trainNumber: '28374',
      line: 'R2S',
      status: 'ran',
      finalDelayS: 0,
      delays: {},
    });

    expect(await prune(db, NOW)).toEqual({
      scheduled_trips: 1,
      rt_observations: 1,
      stop_arrivals: 1,
      collector_runs: 1,
    });
    expect(await db.$count(scheduledTrips)).toBe(1);
    expect(await db.$count(scheduledStopTimes)).toBe(1);
    expect(await db.$count(rtObservations)).toBe(1);
    expect(await db.$count(stopArrivals)).toBe(1);
    expect(await db.$count(collectorRuns)).toBe(1);
    expect(await db.$count(dailyTrainSummary)).toBe(1);
  });
});

test('retention windows match the free-tier budget', () => {
  expect(RETENTION).toEqual({
    scheduleDays: 3,
    observationDays: 14,
    arrivalDays: 30,
    collectorRunDays: 30,
  });
});
