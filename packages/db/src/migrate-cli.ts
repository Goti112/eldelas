import { createDb, migrate } from './client.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
const db = createDb(url, { max: 1 });
try {
  await migrate(db);
  console.log('Migrations applied');
} finally {
  await db.$client.end();
}
