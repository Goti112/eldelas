# El de las 8:04

> Which Rodalies train should I take today to arrive on time?

**El de las 8:04** learns how reliable each individual Rodalies de Catalunya train is from its real delay history, recommends the train that actually gets you there on time, and warns you before you leave home when today's train is running late.

🚧 **Work in progress.** The data collector is being built first so the delay history can start accumulating.

## Architecture (planned)

| Part              | Stack                                                                  | Hosting                  |
| ----------------- | ---------------------------------------------------------------------- | ------------------------ |
| Collector         | SQL function run every 30 s by `pg_cron` + `pg_net`                    | Supabase (free)          |
| `apps/jobs`       | Node CLI: schedule import, daily summary, retention                    | GitHub Actions (nightly) |
| `apps/api`        | Node.js + Fastify, OpenAPI                                             | Vercel                   |
| `apps/web`        | Next.js PWA (Spanish UI)                                               | Vercel                   |
| `packages/db`     | PostgreSQL schema, migrations and the collector function (Drizzle ORM) | Supabase                 |
| `packages/shared` | GTFS ids and time handling                                             | —                        |

## Development

Requires Node 26, pnpm and Docker.

```bash
pnpm install
docker compose up -d db
pnpm check   # lint + typecheck + tests
```

## Operations

How the pipeline runs, retention and the runbook: [docs/operations.md](docs/operations.md).

## Data

Realtime and schedule data: **Renfe Operadora**, published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`gtfsrt.renfe.com`, `data.renfe.com`).

This is an independent project. It is not affiliated with, endorsed by or connected to Renfe, Adif or Rodalies de Catalunya.

## License

[MIT](LICENSE)
