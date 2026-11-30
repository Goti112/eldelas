import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { createDb, migrate, type Db } from '../src/index.ts';

const DEFAULT_URL = 'postgres://rodalies:rodalies@localhost:54329/rodalies';

export function testDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? DEFAULT_URL;
}

export async function withTestDb(fn: (db: Db) => Promise<void>): Promise<void> {
  const baseUrl = new URL(testDatabaseUrl());
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(baseUrl.toString(), { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database "${name}"`);
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const db = createDb(url.toString(), { max: 2 });
  try {
    await migrate(db);
    await fn(db);
  } finally {
    await db.$client.end();
    await admin.unsafe(`drop database "${name}" with (force)`);
    await admin.end();
  }
}
