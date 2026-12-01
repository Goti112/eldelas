import postgres from 'npm:postgres@3';

interface HealthResult {
  healthy: boolean;
  lastOkAgeS: number | null;
  lastRunAgeS: number | null;
}

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 1, prepare: false });

Deno.serve(async () => {
  const [row] = await sql<{ result: HealthResult }[]>`select collector.health(now()) as result`;
  const result: HealthResult = row?.result ?? {
    healthy: false,
    lastOkAgeS: null,
    lastRunAgeS: null,
  };
  const { healthy, ...ages } = result;
  return Response.json(ages, {
    status: healthy ? 200 : 503,
    headers: { 'cache-control': 'no-store' },
  });
});
