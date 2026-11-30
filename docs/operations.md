# Operations

How the data pipeline runs in production, what it costs (nothing) and how to fix it when it breaks.

## Components

| Component           | Where                                                 | Schedule                        | What it does                                                                                                         |
| ------------------- | ----------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `apps/collector`    | Cloudflare Workers (free), worker `eldelas-collector` | Every minute (cron `* * * * *`) | Reads Renfe's GTFS-Realtime trip updates, keeps Rodalies (`51…`) trips, infers the delay at each stop and stores it. |
| `apps/jobs nightly` | GitHub Actions, workflow `Nightly`                    | 03:30 UTC daily                 | Applies migrations, imports the static schedule (next ~30 days), summarizes yesterday per train, prunes old detail.  |
| PostgreSQL          | Supabase (free), used as plain PostgreSQL             | —                               | All data. Never paused, because the collector writes every minute.                                                   |
| Uptime monitor      | UptimeRobot (free)                                    | Every 5 min                     | Alerts by email when `GET /health` on the collector is not `200`.                                                    |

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
| `rt_observations` (raw changes)                                | 14 days                          |
| `stop_arrivals` (per stop)                                     | 30 days                          |
| `collector_runs`                                               | 30 days                          |
| `daily_train_summary` (per train and day, delay at every stop) | Forever                          |

## Secrets

Only names are listed here; values live in each platform's secret store.

| Name           | Where                            | Value                                           |
| -------------- | -------------------------------- | ----------------------------------------------- |
| `DATABASE_URL` | Cloudflare worker secret         | Supabase **transaction pooler** URL (port 6543) |
| `DATABASE_URL` | GitHub Actions repository secret | Same URL                                        |

## Runbook

- **Health:** `curl https://mrahomlmtygacbhlelhc.supabase.co/functions/v1/health` → `200 {"lastOkAgeS": n}`. `503` means no successful run in the last 5 minutes. At night (no trains) the collector records `stale` runs, so `503` between roughly 01:00 and 05:00 is expected.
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
