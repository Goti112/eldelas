import { sql } from 'drizzle-orm';
import type { Db } from './client.ts';

export type CollectorOutcome = 'ok' | 'stale' | 'error' | 'duplicate';

export interface CollectorResult {
  outcome: CollectorOutcome;
  trips: number;
  changes: number;
}

export interface FeedResponse {
  status: number;
  body: string;
  observedAt: Date;
  responseId?: number;
}

export async function processResponse(db: Db, response: FeedResponse): Promise<CollectorResult> {
  const rows = await db.execute<{ result: CollectorResult }>(sql`
    select collector.process_response(
      ${response.status}::integer,
      ${response.body}::text,
      ${response.observedAt.toISOString()}::timestamptz,
      ${response.responseId ?? null}::bigint
    ) as result`);
  const [row] = rows;
  if (!row) throw new Error('collector.process_response returned no row');
  return row.result;
}

export async function finalizeIdle(db: Db, now: Date, idleSeconds: number): Promise<number> {
  const [row] = await db.execute<{ finished: number }>(sql`
    select collector.finalize_idle(${now.toISOString()}::timestamptz, ${idleSeconds}::integer) as finished`);
  return row?.finished ?? 0;
}

export interface HealthResult {
  healthy: boolean;
  lastOkAgeS: number | null;
  lastRunAgeS: number | null;
}

export async function healthCheck(db: Db, now: Date): Promise<HealthResult> {
  const [row] = await db.execute<{ result: HealthResult }>(sql`
    select collector.health(${now.toISOString()}::timestamptz) as result`);
  if (!row) throw new Error('collector.health returned no row');
  return row.result;
}
