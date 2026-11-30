import postgres from 'npm:postgres@3';

const HEALTHY_WITHIN_S = 300;

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 1, prepare: false });

Deno.serve(async () => {
  const [row] = await sql<{ age_s: number | null }[]>`
    select extract(epoch from now() - max(started_at))::int as age_s
    from collector_runs
    where outcome = 'ok'`;
  const lastOkAgeS = row?.age_s ?? null;
  const healthy = lastOkAgeS !== null && lastOkAgeS < HEALTHY_WITHIN_S;
  return Response.json(
    { lastOkAgeS },
    { status: healthy ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
});
