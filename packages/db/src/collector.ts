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
