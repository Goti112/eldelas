# El de las 8:04

> Which Rodalies train should I take today to arrive on time?

**El de las 8:04** learns how reliable each individual Rodalies de Catalunya train is from its real delay history, recommends the train that actually gets you there on time, and warns you before you leave home when today's train is running late.

🚧 **Work in progress.** The collector has been recording every Rodalies train since 30 November 2026; the statistics get more useful as the history grows.

## Architecture

| Part              | Stack                                                                  | Hosting                  |
| ----------------- | ---------------------------------------------------------------------- | ------------------------ |
| Collector         | SQL function run every 30 s by `pg_cron` + `pg_net`                    | Supabase (free)          |
| `apps/jobs`       | Node CLI: schedule import, daily summary, retention                    | GitHub Actions (nightly) |
| `apps/api`        | Node.js + Fastify, Zod, OpenAPI (`/docs`), read-only database role     | Vercel                   |
| `apps/web`        | Next.js PWA (Spanish UI)                                               | Vercel                   |
| `packages/db`     | PostgreSQL schema, migrations and the collector function (Drizzle ORM) | Supabase                 |
| `packages/shared` | GTFS ids and time handling, reliability statistics, API contract (Zod) | —                        |

## Development

Requires Node 26, pnpm and Docker.

```bash
pnpm install
docker compose up -d db
pnpm check   # lint + typecheck + tests
```

Run the app locally against the Docker database:

```bash
export DATABASE_URL=postgres://rodalies:rodalies@localhost:54329/rodalies
pnpm --filter @eldelas/db migrate
pnpm --filter @eldelas/jobs start import-schedule   # real schedule from Renfe (~30 s)
pnpm --filter @eldelas/api dev                       # http://localhost:3001/docs
pnpm --filter @eldelas/web dev                       # http://localhost:3000
```

## How a train is judged

- A train is **late** at a stop when it arrives more than 5 minutes behind schedule. A canceled train counts as late.
- Statistics cover the last 30 days, per train number (the number repeats every day) and per stop.
- **Recommendation:** among the direct trains that reach your destination by the time you need, the latest one that made it on time on at least 80 % of days. If none does, the one that made it most often. Trains with fewer than 3 days of history are not ranked, and every figure shows how many days it is based on.

## Operations

How the pipeline runs, retention and the runbook: [docs/operations.md](docs/operations.md).

## Data

Realtime and schedule data: **Renfe Operadora**, published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`gtfsrt.renfe.com`, `data.renfe.com`).

This is an independent project. It is not affiliated with, endorsed by or connected to Renfe, Adif or Rodalies de Catalunya.

## License

[MIT](LICENSE)
