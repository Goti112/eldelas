import { createDb } from '@eldelas/db';
import { buildApp } from './app.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const app = await buildApp({ db: createDb(url, { max: 3 }), logger: true });
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3001) });
