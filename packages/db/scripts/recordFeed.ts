import { writeFile } from 'node:fs/promises';
const isRodalies = (tripId: string) => tripId.trim().startsWith('51');

const FEED_URL = 'https://gtfsrt.renfe.com/trip_updates.json';
const OUT = new URL('../test/fixtures/trip_updates.sample.json', import.meta.url);

interface RawFeed {
  header: unknown;
  entity?: { tripUpdate?: { trip?: { tripId?: string } } }[];
}

const response = await fetch(FEED_URL, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`Feed download failed: HTTP ${response.status}`);
const feed = (await response.json()) as RawFeed;
const entity = (feed.entity ?? []).filter((e) => isRodalies(e.tripUpdate?.trip?.tripId ?? ''));
await writeFile(OUT, JSON.stringify({ header: feed.header, entity }, null, 2) + '\n');
console.log(`Recorded ${entity.length} Rodalies trips`);
