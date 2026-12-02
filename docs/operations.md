# Operations

How the data pipeline runs in production, what it costs (nothing) and how to fix it when it breaks.

## Components

| Component           | Where                                                                                 | Schedule        | What it does                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Collector           | Inside Supabase PostgreSQL: `pg_cron` job `eldelas-collector` → `eldelas_cron.tick()` | Every 30 s      | `pg_net` fetches Renfe's GTFS-Realtime trip updates; `collector.process_response()` keeps Rodalies (`51…`) trips, infers the delay at each stop and stores it. |
| Health check        | Supabase Edge Function `health`                                                       | On request      | `200 {"lastOkAgeS", "lastRunAgeS"}` if the collector ran in the last 5 min and either succeeded or found no trains (night); `503` otherwise.                   |
| `apps/jobs nightly` | GitHub Actions, workflow `Nightly`                                                    | 03:30 UTC daily | Applies migrations, imports the static schedule (next ~30 days), closes trains idle for 30 min, summarizes yesterday per train, prunes old detail.             |
| PostgreSQL          | Supabase (free), used as plain PostgreSQL                                             | —               | All data. Never paused, because the collector writes every minute.                                                                                             |
| Uptime monitor      | UptimeRobot (free)                                                                    | Every 5 min     | Alerts by email when the health check is not `200`.                                                                                                            |

### Why the collector runs inside PostgreSQL

The first version was a Cloudflare Worker. In production it used 30–116 ms of CPU per run (TLS + SCRAM authentication to PostgreSQL on every run, JSON validation, query building) against the free plan's 10 ms limit, so every run after the first was killed. Running the same logic as a SQL function next to the data has no such limit, costs nothing and doubles the resolution to 30 s.

Each tick first processes the responses `pg_net` stored since the previous tick (`net._http_response`), then requests the feed again. Every processed response id is recorded in `collector_runs.response_id` (unique), so a response is never processed twice, and an advisory lock serializes overlapping ticks.

## How delays are inferred

Renfe's realtime feed only gives each running train's **next** stop and its current delay. The collector compares every reading with the previous one:

- When a train's next stop changes from A to B, it **arrived at A** with the last delay seen before the change (`source = observed`). Stops between A and B in the schedule get the same delay (`source = inferred`).
- When a train disappears from the feed for 180 s, it is considered finished and its last next stop counts as reached.
- Canceled trains are dropped without arrivals.
- If the feed is unreachable, malformed, empty or unchanged since the last good run, nothing is inferred (`stale` / `error` runs). An outage at Renfe therefore never "finishes" every train at once.

Schedule times follow the GTFS rule: they are measured from _noon minus 12 hours_ of the service day in `Europe/Madrid`, so they keep matching the wall clock on daylight-saving change days, and they can exceed `24:00:00` for trains after midnight.

## Retention

Sized for Supabase's 500 MB free database.

| Table                                                          | Kept for                         |
| -------------------------------------------------------------- | -------------------------------- |
| `scheduled_trips`, `scheduled_stop_times`                      | Future days + 3 days in the past |
| `rt_observations` (raw changes)                                | 7 days                           |
| `stop_arrivals` (per stop)                                     | 30 days                          |
| `collector_runs`                                               | 30 days                          |
| `daily_train_summary` (per train and day, delay at every stop) | Forever                          |

## Secrets

Only names are listed here; values live in each platform's secret store.

| Name           | Where                            | Value                                                                                               |
| -------------- | -------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | GitHub Actions repository secret | Supabase **transaction pooler** URL (port 6543) for the `eldelas_app` role, which owns every table. |

The Supabase-only wiring (extensions, `eldelas_cron.tick()`, cron jobs) lives in [`supabase/collector-cron.sql`](../supabase/collector-cron.sql) and is applied once as the `postgres` role (SQL editor). Everything else is in the Drizzle migrations.

## Runbook

- **Health:** `curl https://mrahomlmtygacbhlelhc.supabase.co/functions/v1/health` → `200 {"lastOkAgeS": n, "lastRunAgeS": n}`. `503` means the collector has not run in the last 5 minutes, or it is running but failing. At night the feed has no trains and the collector records empty `stale` runs; that counts as healthy. It reads through `collector.health()`, because `collector_runs` is not readable directly.
- **Cron history:** `select status, return_message, start_time from cron.job_run_details order by runid desc limit 20;`
- **Pause / resume the collector:** `select cron.alter_job((select jobid from cron.job where jobname = 'eldelas-collector'), active := false);` (`true` to resume).
- **Last runs:** `select started_at, outcome, trips, changes, error from collector_runs order by id desc limit 20;`
- **Change the collector logic:** add a Drizzle migration that replaces `collector.process_response`; the nightly workflow applies it.
- **Run the nightly job by hand:** `gh workflow run nightly`, or locally `DATABASE_URL=… pnpm --filter @eldelas/jobs start nightly`.
- **Recompute one day's summary:** `DATABASE_URL=… pnpm --filter @eldelas/jobs start summarize --date YYYY-MM-DD`.
- **Apply migrations:** `DATABASE_URL=… pnpm --filter @eldelas/db migrate` (also done by every nightly run).

## Measurements

_To be filled after the first 24 h in production._

| Metric                                   | Value |
| ---------------------------------------- | ----- |
| `collector_runs` ok in 24 h              | —     |
| `stop_arrivals` on a weekday             | —     |
| `daily_train_summary` ran/canceled share | —     |
| Worker CPU time (median / p99)           | —     |
| Database size                            | —     |

## API database role

`apps/api` connects as `eldelas_api`, a read-only role: `SELECT` on the schedule, live and history tables, nothing on `collector_runs`, no writes. Migration `0005` grants it, but the migration user (`eldelas_app`) cannot create roles, so on a new database an admin runs this first, in the Supabase SQL editor:

```sql
create role eldelas_api nologin;
grant usage on schema public to eldelas_api;
-- later, to let the API in (keep the password out of the repo):
alter role eldelas_api login password '<password>';
```

The API's `DATABASE_URL` is the transaction pooler string with user `eldelas_api.<project-ref>`.
