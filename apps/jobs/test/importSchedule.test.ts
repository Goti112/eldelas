import { routes, scheduledStopTimes, scheduledTrips, stations } from '@eldelas/db';
import { withTestDb } from '@eldelas/db/test-helpers';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { importSchedule } from '../src/importSchedule.ts';
import { buildGtfsZip } from './fixtures/buildGtfsZip.ts';

test('imports only Rodalies trips with service dates', async () => {
  const zipPath = await buildGtfsZip();
  await withTestDb(async (db) => {
    const result = await importSchedule(db, zipPath);
    expect(result).toEqual({ trips: 2, stopTimes: 6, dates: ['2026-11-30'] });

    const trips = await db.select().from(scheduledTrips).orderBy(scheduledTrips.tripId);
    expect(trips).toEqual([
      {
        tripId: '5133L28374R2S',
        serviceDate: '2026-11-30',
        trainNumber: '28374',
        line: 'R2S',
        routeId: '51T0007R2S',
      },
      {
        tripId: '5133L77550R4',
        serviceDate: '2026-11-30',
        trainNumber: '77550',
        line: 'R4',
        routeId: '51T0010R4',
      },
    ]);

    const late = await db
      .select()
      .from(scheduledStopTimes)
      .where(eq(scheduledStopTimes.stopId, '78700'));
    expect(late[0]?.arrivalS).toBe(86700);

    const stationIds = (await db.select().from(stations)).map((s) => s.stopId).sort();
    expect(stationIds).toEqual(['71701', '71801', '71802', '78700', '78804', '78805']);
    const routeIds = (await db.select().from(routes)).map((r) => r.routeId).sort();
    expect(routeIds).toEqual(['51T0007R2S', '51T0010R4']);

    await importSchedule(db, zipPath);
    expect(await db.$count(scheduledTrips)).toBe(2);
    expect(await db.$count(scheduledStopTimes)).toBe(6);
  });
});
