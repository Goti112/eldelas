import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { stopArrivals } from '../src/index.ts';
import { withTestDb } from './helpers.ts';

const EXPECTED_TABLES = [
  'collector_runs',
  'daily_train_summary',
  'routes',
  'rt_observations',
  'scheduled_stop_times',
  'scheduled_trips',
  'stations',
  'stop_arrivals',
  'trip_state',
];

test('migrations create all tables with primary keys', async () => {
  await withTestDb(async (db) => {
    const rows = await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = current_schema()
        and table_type = 'BASE TABLE'
        and left(table_name, 2) <> '__'
      order by table_name`);
    expect(rows.map((r) => r.table_name)).toEqual(EXPECTED_TABLES);

    const arrival = {
      tripId: '5133L28374R2S',
      stopId: '71801',
      serviceDate: '2026-11-30',
      trainNumber: '28374',
      line: 'R2S',
      delayS: 120,
      source: 'observed' as const,
    };
    await db.insert(stopArrivals).values(arrival);
    await expect(db.insert(stopArrivals).values(arrival)).rejects.toThrow();
  });
});
