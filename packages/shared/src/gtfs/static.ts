import { promisify } from 'node:util';
import { parse } from 'csv-parse';
import yauzl from 'yauzl';

export type GtfsFile = 'calendar' | 'routes' | 'stops' | 'trips' | 'stop_times';

export interface GtfsRow {
  file: GtfsFile;
  row: Record<string, string>;
}

const FILE_ORDER: GtfsFile[] = ['calendar', 'routes', 'stops', 'trips', 'stop_times'];

const openZip = promisify<string, yauzl.Options, yauzl.ZipFile>(yauzl.open);

async function readEntries(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  const entries = new Map<string, yauzl.Entry>();
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.on('end', () => resolve());
    zip.on('error', reject);
    zip.readEntry();
  });
  return entries;
}

export async function* readGtfsZip(path: string): AsyncIterable<GtfsRow> {
  const zip = await openZip(path, { lazyEntries: true, autoClose: false });
  try {
    const entries = await readEntries(zip);
    const openStream = promisify(zip.openReadStream.bind(zip));
    for (const file of FILE_ORDER) {
      const entry = entries.get(`${file}.txt`);
      if (!entry) {
        throw new Error(`GTFS zip is missing ${file}.txt`);
      }
      const stream = await openStream(entry);
      const parser = stream.pipe(
        parse({
          bom: true,
          columns: (header: string[]) => header.map((h) => h.trim()),
          trim: true,
          skip_empty_lines: true,
          relax_column_count: true,
        }),
      );
      for await (const row of parser as AsyncIterable<Record<string, string>>) {
        yield { file, row };
      }
    }
  } finally {
    zip.close();
  }
}
