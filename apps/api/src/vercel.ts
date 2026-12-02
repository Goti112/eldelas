import type { IncomingMessage, ServerResponse } from 'node:http';
import { createDb } from '@eldelas/db';
import { buildApp } from './app.ts';

// Vercel entry: every path is rewritten here (vercel.json) and handed to Fastify.
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const app = await buildApp({ db: createDb(url, { max: 1 }) });
await app.ready();

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  app.server.emit('request', req, res);
}
