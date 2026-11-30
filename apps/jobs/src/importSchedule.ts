import { routes, scheduledStopTimes, scheduledTrips, stations, type Db } from '@eldelas/db';
import { isRodalies, parseGtfsTime, parseTripId } from '@eldelas/shared';
import { readGtfsZip } from '@eldelas/shared/gtfs-static';
import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';

export interface ImportResult {
  trips: number;
  stopTimes: number;
  dates: string[];
}

const BATCH_SIZE = 1000;

function gtfsDate(yyyymmdd: string): string {
  if (!/^\d{8}$/.test(yyyymmdd)) {
    throw new Error(`Unrecognised GTFS date: "${yyyymmdd}"`);
  }
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function excluded<T extends PgTable>(
  table: T,
  keys: (keyof T['$inferInsert'] & string)[],
): Record<string, SQL> {
  const columns = getTableColumns(table);
  return Object.fromEntries(
    keys.map((key) => {
      const column = columns[key];
      if (!column) throw new Error(`Unknown column ${key}`);
      return [key, sql.raw(`excluded."${column.name}"`)];
    }),
  );
}

class BatchWriter<T> {
  private rows: T[] = [];
  count = 0;

  constructor(private readonly flushRows: (rows: T[]) => Promise<void>) {}

  async add(row: T): Promise<void> {
    this.rows.push(row);
    this.count++;
    if (this.rows.length >= BATCH_SIZE) {
      await this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.rows.length === 0) return;
    const rows = this.rows;
    this.rows = [];
    await this.flushRows(rows);
  }
}

async function upsert<T extends PgTable>(
  db: Db,
  table: T,
  rows: T['$inferInsert'][],
  target: Parameters<
    ReturnType<ReturnType<Db['insert']>['values']>['onConflictDoUpdate']
  >[0]['target'],
  updateColumns: (keyof T['$inferInsert'] & string)[],
): Promise<void> {
  await db
    .insert(table)
    .values(rows)
    .onConflictDoUpdate({ target, set: excluded(table, updateColumns) });
}

export async function importSchedule(db: Db, zipPath: string): Promise<ImportResult> {
  const serviceDates = new Map<string, string>();
  const routeRows = new Map<string, Record<string, string>>();
  const stopRows = new Map<string, Record<string, string>>();
  const importedTrips = new Set<string>();
  const usedRoutes = new Set<string>();
  const usedStops = new Set<string>();
  const dates = new Set<string>();

  const trips = new BatchWriter<typeof scheduledTrips.$inferInsert>((rows) =>
    upsert(db, scheduledTrips, rows, scheduledTrips.tripId, [
      'serviceDate',
      'trainNumber',
      'line',
      'routeId',
    ]),
  );
  const stopTimes = new BatchWriter<typeof scheduledStopTimes.$inferInsert>((rows) =>
    upsert(
      db,
      scheduledStopTimes,
      rows,
      [scheduledStopTimes.tripId, scheduledStopTimes.stopSequence],
      ['stopId', 'arrivalS', 'departureS'],
    ),
  );

  for await (const { file, row } of readGtfsZip(zipPath)) {
    switch (file) {
      case 'calendar': {
        const serviceId = row.service_id ?? '';
        if (row.start_date !== row.end_date) {
          throw new Error(
            `Service ${serviceId} spans ${row.start_date}..${row.end_date}; only single-day services are supported`,
          );
        }
        serviceDates.set(serviceId, gtfsDate(row.start_date ?? ''));
        break;
      }
      case 'routes':
        if (row.route_id && isRodalies(row.route_id)) routeRows.set(row.route_id, row);
        break;
      case 'stops':
        if (row.stop_id) stopRows.set(row.stop_id, row);
        break;
      case 'trips': {
        const tripId = row.trip_id ?? '';
        const serviceDate = serviceDates.get(row.service_id ?? '');
        if (!isRodalies(tripId) || !serviceDate) break;
        const { trainNumber, line } = parseTripId(tripId);
        const routeId = row.route_id ?? '';
        importedTrips.add(tripId);
        usedRoutes.add(routeId);
        dates.add(serviceDate);
        await trips.add({ tripId, serviceDate, trainNumber, line, routeId });
        break;
      }
      case 'stop_times': {
        const tripId = row.trip_id ?? '';
        if (!importedTrips.has(tripId)) break;
        if (trips.count > 0) await trips.flush();
        const stopId = row.stop_id ?? '';
        usedStops.add(stopId);
        await stopTimes.add({
          tripId,
          stopSequence: Number(row.stop_sequence),
          stopId,
          arrivalS: parseGtfsTime(row.arrival_time ?? ''),
          departureS: parseGtfsTime(row.departure_time ?? ''),
        });
        break;
      }
    }
  }
  await trips.flush();
  await stopTimes.flush();

  const stationValues = [...usedStops].flatMap((stopId) => {
    const s = stopRows.get(stopId);
    return s
      ? [{ stopId, name: s.stop_name ?? stopId, lat: Number(s.stop_lat), lon: Number(s.stop_lon) }]
      : [];
  });
  for (let i = 0; i < stationValues.length; i += BATCH_SIZE) {
    await upsert(db, stations, stationValues.slice(i, i + BATCH_SIZE), stations.stopId, [
      'name',
      'lat',
      'lon',
    ]);
  }

  const routeValues = [...usedRoutes].flatMap((routeId) => {
    const r = routeRows.get(routeId);
    return r
      ? [
          {
            routeId,
            shortName: r.route_short_name ?? '',
            longName: r.route_long_name ?? '',
            color: r.route_color || null,
          },
        ]
      : [];
  });
  if (routeValues.length > 0) {
    await upsert(db, routes, routeValues, routes.routeId, ['shortName', 'longName', 'color']);
  }

  return { trips: trips.count, stopTimes: stopTimes.count, dates: [...dates].sort() };
}
