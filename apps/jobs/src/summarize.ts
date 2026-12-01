import { finalizeIdle, type Db } from '@eldelas/db';
import { sql } from 'drizzle-orm';

export async function summarizeDay(db: Db, serviceDate: string): Promise<{ trains: number }> {
  const rows = await db.execute<{ train_number: string }>(sql`
    with day_trips as (
      select trip_id, train_number, line from scheduled_trips where service_date = ${serviceDate}
      union
      select distinct trip_id, train_number, line from stop_arrivals where service_date = ${serviceDate}
    ),
    arrivals as (
      select
        trip_id,
        jsonb_object_agg(stop_id, delay_s) as delays,
        (array_agg(delay_s order by stop_sequence desc nulls last))[1] as final_delay_s
      from stop_arrivals
      where service_date = ${serviceDate}
      group by trip_id
    ),
    canceled as (
      select distinct trip_id from rt_observations
      where status = 'CANCELED' and trip_id in (select trip_id from day_trips)
    ),
    summary as (
      select distinct on (t.train_number)
        t.train_number,
        t.line,
        case
          when c.trip_id is not null then 'canceled'
          when a.trip_id is not null then 'ran'
          else 'no_data'
        end as status,
        case when c.trip_id is null then a.final_delay_s end as final_delay_s,
        coalesce(a.delays, '{}'::jsonb) as delays
      from day_trips t
      left join arrivals a on a.trip_id = t.trip_id
      left join canceled c on c.trip_id = t.trip_id
      order by t.train_number, (a.trip_id is null), (c.trip_id is null)
    )
    insert into daily_train_summary (service_date, train_number, line, status, final_delay_s, delays)
    select ${serviceDate}::date, train_number, line, status, final_delay_s, delays from summary
    on conflict (service_date, train_number) do update set
      line = excluded.line,
      status = excluded.status,
      final_delay_s = excluded.final_delay_s,
      delays = excluded.delays
    returning train_number`);
  return { trains: rows.length };
}

export const NIGHT_IDLE_SECONDS = 1800;

export async function closeDay(
  db: Db,
  serviceDate: string,
  now: Date,
): Promise<{ finalized: number; trains: number }> {
  const finalized = await finalizeIdle(db, now, NIGHT_IDLE_SECONDS);
  const { trains } = await summarizeDay(db, serviceDate);
  return { finalized, trains };
}
