import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

const tripStatusCheck = (column: string) =>
  sql.raw(`${column} in ('SCHEDULED', 'CANCELED', 'ADDED')`);

export const stations = pgTable('stations', {
  stopId: text('stop_id').primaryKey(),
  name: text('name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lon: doublePrecision('lon').notNull(),
});

export const routes = pgTable('routes', {
  routeId: text('route_id').primaryKey(),
  shortName: text('short_name').notNull(),
  longName: text('long_name').notNull(),
  color: text('color'),
});

export const scheduledTrips = pgTable(
  'scheduled_trips',
  {
    tripId: text('trip_id').primaryKey(),
    serviceDate: date('service_date').notNull(),
    trainNumber: text('train_number').notNull(),
    line: text('line').notNull(),
    routeId: text('route_id').notNull(),
  },
  (t) => [index('scheduled_trips_date_line_idx').on(t.serviceDate, t.line)],
);

export const scheduledStopTimes = pgTable(
  'scheduled_stop_times',
  {
    tripId: text('trip_id')
      .notNull()
      .references(() => scheduledTrips.tripId, { onDelete: 'cascade' }),
    stopSequence: integer('stop_sequence').notNull(),
    stopId: text('stop_id').notNull(),
    arrivalS: integer('arrival_s').notNull(),
    departureS: integer('departure_s').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.stopSequence] })],
);

export const tripState = pgTable(
  'trip_state',
  {
    tripId: text('trip_id').primaryKey(),
    nextStopId: text('next_stop_id'),
    delayS: integer('delay_s'),
    status: text('status').notNull(),
    lastSeen: timestamptz('last_seen').notNull(),
  },
  () => [check('trip_state_status_check', tripStatusCheck('status'))],
);

export const rtObservations = pgTable(
  'rt_observations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    observedAt: timestamptz('observed_at').notNull(),
    tripId: text('trip_id').notNull(),
    nextStopId: text('next_stop_id'),
    delayS: integer('delay_s'),
    status: text('status').notNull(),
  },
  (t) => [
    index('rt_observations_observed_at_idx').on(t.observedAt),
    check('rt_observations_status_check', tripStatusCheck('status')),
  ],
);

export const stopArrivals = pgTable(
  'stop_arrivals',
  {
    tripId: text('trip_id').notNull(),
    stopId: text('stop_id').notNull(),
    serviceDate: date('service_date').notNull(),
    trainNumber: text('train_number').notNull(),
    line: text('line').notNull(),
    stopSequence: integer('stop_sequence'),
    scheduledArrival: timestamptz('scheduled_arrival'),
    delayS: integer('delay_s').notNull(),
    source: text('source', { enum: ['observed', 'inferred'] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.stopId] }),
    index('stop_arrivals_date_line_stop_idx').on(t.serviceDate, t.line, t.stopId),
    check('stop_arrivals_source_check', sql`${t.source} in ('observed', 'inferred')`),
  ],
);

export const dailyTrainSummary = pgTable(
  'daily_train_summary',
  {
    serviceDate: date('service_date').notNull(),
    trainNumber: text('train_number').notNull(),
    line: text('line').notNull(),
    status: text('status', { enum: ['ran', 'canceled', 'no_data'] }).notNull(),
    finalDelayS: integer('final_delay_s'),
    delays: jsonb('delays').$type<Record<string, number>>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serviceDate, t.trainNumber] }),
    check('daily_train_summary_status_check', sql`${t.status} in ('ran', 'canceled', 'no_data')`),
  ],
);

export const collectorRuns = pgTable(
  'collector_runs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    startedAt: timestamptz('started_at').notNull(),
    feedTimestamp: bigint('feed_timestamp', { mode: 'number' }),
    outcome: text('outcome', { enum: ['ok', 'stale', 'error'] }).notNull(),
    trips: integer('trips').notNull(),
    changes: integer('changes').notNull(),
    error: text('error'),
    responseId: bigint('response_id', { mode: 'number' }),
  },
  (t) => [
    check('collector_runs_outcome_check', sql`${t.outcome} in ('ok', 'stale', 'error')`),
    uniqueIndex('collector_runs_response_id_idx')
      .on(t.responseId)
      .where(sql`${t.responseId} is not null`),
  ],
);
