import type { Db } from '@eldelas/db';
import type { Live } from '@eldelas/shared/api';
import type { DaySample } from '@eldelas/shared/stats';
import { sql } from 'drizzle-orm';

/** How many past service days the statistics look at. */
export const WINDOW_DAYS = 30;

const window = (date: string) =>
  sql`service_date >= ${date}::date - ${WINDOW_DAYS}::integer and service_date < ${date}::date`;

export type LineRef = {
  line: string;
  color: string | null;
};

export type StationRow = {
  id: string;
  name: string;
  lines: LineRef[];
};

/** Every station, with the lines that stop there on `date`. */
export async function listStations(db: Db, date: string): Promise<StationRow[]> {
  return db.execute<StationRow>(sql`
    with served as (
      select s.stop_id, t.line, max(r.color) as color
      from scheduled_trips t
      join scheduled_stop_times s on s.trip_id = t.trip_id
      left join routes r on r.route_id = t.route_id
      where t.service_date = ${date}::date
      group by s.stop_id, t.line
    )
    select
      st.stop_id as id,
      st.name,
      coalesce(
        jsonb_agg(jsonb_build_object('line', sv.line, 'color', sv.color) order by sv.line)
          filter (where sv.line is not null),
        '[]'::jsonb
      ) as lines
    from stations st
    left join served sv on sv.stop_id = st.stop_id
    group by st.stop_id, st.name
    order by st.name`);
}

export async function getStation(db: Db, date: string, id: string): Promise<StationRow | null> {
  const all = await listStations(db, date);
  return all.find((s) => s.id === id) ?? null;
}

/** Day samples per train number at one stop, or at the train's last stop when `stopId` is null. */
export async function history(
  db: Db,
  date: string,
  trainNumbers: string[],
  stopId: string | null,
): Promise<Map<string, DaySample[]>> {
  const out = new Map<string, DaySample[]>(trainNumbers.map((n) => [n, []]));
  if (trainNumbers.length === 0) return out;
  const delay = stopId === null ? sql`final_delay_s` : sql`(delays ->> ${stopId})::integer`;
  const rows = await db.execute<{
    train_number: string;
    canceled: boolean;
    delay_s: number | null;
  }>(sql`
    select train_number, status = 'canceled' as canceled, ${delay} as delay_s
    from daily_train_summary
    where train_number in ${trainNumbers} and status <> 'no_data' and ${window(date)}`);
  for (const r of rows) out.get(r.train_number)?.push({ canceled: r.canceled, delayS: r.delay_s });
  return out;
}

interface TripLive {
  status: string | null;
  delayS: number | null;
  canceled: boolean;
  arrivals: Map<string, number>;
  lastDelayS: number | null;
}

/** What the collector knows about these trips today. */
export async function liveTrips(
  db: Db,
  date: string,
  tripIds: string[],
): Promise<Map<string, TripLive>> {
  const out = new Map<string, TripLive>();
  if (tripIds.length === 0) return out;
  const [states, arrivals, canceled] = await Promise.all([
    db.execute<{ trip_id: string; status: string; delay_s: number | null }>(sql`
      select trip_id, status, delay_s from trip_state where trip_id in ${tripIds}`),
    db.execute<{ trip_id: string; stop_id: string; delay_s: number }>(sql`
      select trip_id, stop_id, delay_s from stop_arrivals
      where trip_id in ${tripIds}
      order by trip_id, stop_sequence nulls first`),
    db.execute<{ trip_id: string }>(sql`
      select distinct trip_id from rt_observations
      where observed_at >= ${date}::date - 1 and trip_id in ${tripIds} and status = 'CANCELED'`),
  ]);
  const get = (id: string) => {
    let v = out.get(id);
    if (!v) {
      v = { status: null, delayS: null, canceled: false, arrivals: new Map(), lastDelayS: null };
      out.set(id, v);
    }
    return v;
  };
  for (const s of states) Object.assign(get(s.trip_id), { status: s.status, delayS: s.delay_s });
  for (const a of arrivals) {
    const v = get(a.trip_id);
    v.arrivals.set(a.stop_id, a.delay_s);
    v.lastDelayS = a.delay_s;
  }
  for (const c of canceled) get(c.trip_id).canceled = true;
  return out;
}

/** A scheduled train with no news this long after its departure is unknown, not "not left yet". */
const NO_NEWS_AFTER_S = 600;

/**
 * Live state of a trip at one stop, from what the collector has seen today.
 * Null when the train should have left already and the collector knows nothing about it.
 */
export function liveAt(
  trip: TripLive | undefined,
  stopId: string,
  departureS: number,
  nowS: number,
): Live | null {
  const unknown =
    nowS > departureS + NO_NEWS_AFTER_S ? null : ({ state: 'scheduled', delayS: null } as const);
  if (!trip) return unknown;
  if (trip.canceled || trip.status === 'CANCELED') return { state: 'canceled', delayS: null };
  const atStop = trip.arrivals.get(stopId);
  if (atStop !== undefined) return { state: 'arrived', delayS: atStop };
  if (trip.status !== null) return { state: 'running', delayS: trip.delayS };
  if (trip.arrivals.size > 0) return { state: 'arrived', delayS: trip.lastDelayS };
  return unknown;
}

export type JourneyRow = {
  trip_id: string;
  train_number: string;
  line: string;
  color: string | null;
  departure_s: number;
  arrival_s: number;
};

/** Direct trains from → to on `date` that arrive by `deadlineS`, latest first. */
export async function directTrains(
  db: Db,
  date: string,
  from: string,
  to: string,
  deadlineS: number,
  limit: number,
): Promise<JourneyRow[]> {
  return db.execute<JourneyRow>(sql`
    select t.trip_id, t.train_number, t.line, r.color, a.departure_s, b.arrival_s
    from scheduled_trips t
    join scheduled_stop_times a on a.trip_id = t.trip_id and a.stop_id = ${from}
    join scheduled_stop_times b
      on b.trip_id = t.trip_id and b.stop_id = ${to} and b.stop_sequence > a.stop_sequence
    left join routes r on r.route_id = t.route_id
    where t.service_date = ${date}::date and b.arrival_s <= ${deadlineS}::integer
    order by b.arrival_s desc, a.departure_s desc
    limit ${limit}::integer`);
}

export type LineInfo = {
  line: string;
  color: string | null;
  name: string;
  trains_today: number;
};

export async function listLines(db: Db, date: string): Promise<LineInfo[]> {
  return db.execute<LineInfo>(sql`
    select
      t.line,
      max(r.color) as color,
      (array_agg(r.long_name order by r.route_id))[1] as name,
      count(*)::integer as trains_today
    from scheduled_trips t
    left join routes r on r.route_id = t.route_id
    where t.service_date = ${date}::date
    group by t.line
    order by t.line`);
}

/** Final-stop samples per line over the window. */
export async function lineHistory(db: Db, date: string): Promise<Map<string, DaySample[]>> {
  const rows = await db.execute<{ line: string; canceled: boolean; delay_s: number | null }>(sql`
    select line, status = 'canceled' as canceled, final_delay_s as delay_s
    from daily_train_summary
    where status <> 'no_data' and ${window(date)}`);
  const out = new Map<string, DaySample[]>();
  for (const r of rows) {
    const list = out.get(r.line) ?? [];
    list.push({ canceled: r.canceled, delayS: r.delay_s });
    out.set(r.line, list);
  }
  return out;
}

export type LineTripRow = {
  trip_id: string;
  train_number: string;
  origin: string;
  destination_id: string;
  destination: string;
  departure_s: number;
  arrival_s: number;
};

export async function lineTrips(db: Db, date: string, line: string): Promise<LineTripRow[]> {
  return db.execute<LineTripRow>(sql`
    select
      t.trip_id, t.train_number,
      coalesce(so.name, f.stop_id) as origin,
      l.stop_id as destination_id,
      coalesce(sd.name, l.stop_id) as destination,
      f.departure_s, l.arrival_s
    from scheduled_trips t
    cross join lateral (
      select stop_id, departure_s from scheduled_stop_times s
      where s.trip_id = t.trip_id order by stop_sequence limit 1
    ) f
    cross join lateral (
      select stop_id, arrival_s from scheduled_stop_times s
      where s.trip_id = t.trip_id order by stop_sequence desc limit 1
    ) l
    left join stations so on so.stop_id = f.stop_id
    left join stations sd on sd.stop_id = l.stop_id
    where t.service_date = ${date}::date and t.line = ${line}
    order by f.departure_s, t.train_number`);
}

/** The stations of the line, in the order of its longest trip on `date`. */
export async function lineStations(
  db: Db,
  date: string,
  line: string,
): Promise<{ id: string; name: string }[]> {
  return db.execute<{ id: string; name: string }>(sql`
    with longest as (
      select t.trip_id from scheduled_trips t
      join scheduled_stop_times s on s.trip_id = t.trip_id
      where t.service_date = ${date}::date and t.line = ${line}
      group by t.trip_id
      order by count(*) desc, t.trip_id
      limit 1
    )
    select s.stop_id as id, coalesce(st.name, s.stop_id) as name
    from longest
    join scheduled_stop_times s on s.trip_id = longest.trip_id
    left join stations st on st.stop_id = s.stop_id
    order by s.stop_sequence`);
}

export type DepartureRow = {
  trip_id: string;
  train_number: string;
  line: string;
  color: string | null;
  departure_s: number;
  destination: string;
};

/** Trains leaving `stopId` on `date` from `fromS` on, terminating trains excluded. */
export async function departures(
  db: Db,
  date: string,
  stopId: string,
  fromS: number,
  limit: number,
): Promise<DepartureRow[]> {
  return db.execute<DepartureRow>(sql`
    select t.trip_id, t.train_number, t.line, r.color, s.departure_s,
      coalesce(sd.name, l.stop_id) as destination
    from scheduled_trips t
    join scheduled_stop_times s on s.trip_id = t.trip_id and s.stop_id = ${stopId}
    cross join lateral (
      select stop_id, stop_sequence from scheduled_stop_times x
      where x.trip_id = t.trip_id order by stop_sequence desc limit 1
    ) l
    left join routes r on r.route_id = t.route_id
    left join stations sd on sd.stop_id = l.stop_id
    where t.service_date = ${date}::date
      and s.departure_s >= ${fromS}::integer
      and l.stop_sequence > s.stop_sequence
    order by s.departure_s, t.train_number
    limit ${limit}::integer`);
}
