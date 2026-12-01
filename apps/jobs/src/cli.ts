import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { createDb, type Db } from '@eldelas/db';
import { localDate } from '@eldelas/shared';
import { importSchedule } from './importSchedule.ts';
import { prune } from './prune.ts';
import { closeDay, summarizeDay } from './summarize.ts';

const SCHEDULE_URL = 'https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip';

async function downloadSchedule(): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'eldelas-schedule-'));
  const path = join(dir, 'gtfs.zip');
  const response = await fetch(SCHEDULE_URL, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok || !response.body) {
    throw new Error(`Schedule download failed: HTTP ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function runImportSchedule(db: Db, file?: string): Promise<void> {
  const source = file ? { path: file, cleanup: async () => {} } : await downloadSchedule();
  try {
    const started = Date.now();
    const result = await importSchedule(db, source.path);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `import-schedule: ${result.trips} trips, ${result.stopTimes} stop times, ` +
        `${result.dates.length} dates (${result.dates[0]}..${result.dates.at(-1)}) in ${seconds}s`,
    );
  } finally {
    await source.cleanup();
  }
}

async function runSummarize(db: Db, date: string): Promise<void> {
  const { trains } = await summarizeDay(db, date);
  console.log(`summarize: ${trains} trains for ${date}`);
}

async function runPrune(db: Db): Promise<void> {
  const deleted = await prune(db, new Date());
  console.log(`prune: ${JSON.stringify(deleted)}`);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { file: { type: 'string' }, date: { type: 'string' } },
  });
  const command = positionals[0];
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const db = createDb(url, { max: 2 });
  try {
    switch (command) {
      case 'import-schedule':
        await runImportSchedule(db, values.file);
        break;
      case 'summarize':
        await runSummarize(db, values.date ?? localDate(new Date(), -1));
        break;
      case 'prune':
        await runPrune(db);
        break;
      case 'nightly': {
        await runImportSchedule(db, values.file);
        const yesterday = localDate(new Date(), -1);
        const { finalized, trains } = await closeDay(db, yesterday, new Date());
        console.log(`close-day: finalized ${finalized} idle trains, summarized ${trains} for ${yesterday}`);
        await runPrune(db);
        break;
      }
      default:
        throw new Error(
          `Unknown command "${command ?? ''}". Available: import-schedule, summarize, prune, nightly`,
        );
    }
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
