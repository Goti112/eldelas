import { createDb } from '@eldelas/db';
import { healthStatus, runCollector } from './run.ts';

export interface Env {
  DATABASE_URL: string;
}

interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

const FEED_URL = 'https://gtfsrt.renfe.com/trip_updates.json';
const FEED_TIMEOUT_MS = 15_000;

async function fetchFeed(): Promise<unknown> {
  const response = await fetch(FEED_URL, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Feed HTTP ${response.status}`);
  return response.json();
}

export default {
  async scheduled(_controller: unknown, env: Env, ctx: WaitUntil): Promise<void> {
    const db = createDb(env.DATABASE_URL, { max: 1 });
    try {
      const result = await runCollector({ db, fetchFeed, now: () => new Date() });
      console.log(JSON.stringify(result));
    } finally {
      ctx.waitUntil(db.$client.end());
    }
  },

  async fetch(request: Request, env: Env, ctx: WaitUntil): Promise<Response> {
    if (new URL(request.url).pathname !== '/health') {
      return new Response('Not found', { status: 404 });
    }
    const db = createDb(env.DATABASE_URL, { max: 1 });
    try {
      const { status, body } = await healthStatus(db, new Date());
      return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
    } finally {
      ctx.waitUntil(db.$client.end());
    }
  },
};
