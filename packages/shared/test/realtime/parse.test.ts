import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { isRodalies } from '../../src/gtfs/ids.ts';
import { FeedFormatError, parseTripUpdates } from '../../src/realtime/parse.ts';

const sample = JSON.parse(
  await readFile(new URL('../fixtures/trip_updates.sample.json', import.meta.url), 'utf8'),
) as unknown;

describe('parseTripUpdates', () => {
  test('keeps only Rodalies trips from a real feed', () => {
    const { feedTimestamp, trips } = parseTripUpdates(sample);
    expect(feedTimestamp).toBe(1795967785);
    expect(trips).toHaveLength(8);
    expect(trips.every((t) => isRodalies(t.tripId))).toBe(true);
    expect(trips).toContainEqual({
      tripId: '5132D25541R2S',
      nextStopId: '71604',
      delayS: 840,
      status: 'SCHEDULED',
    });
  });

  test('rejects a payload that is not a feed', () => {
    expect(() => parseTripUpdates({})).toThrow(FeedFormatError);
  });

  test('treats a feed without entities as zero trips', () => {
    const night = { header: { gtfsRealtimeVersion: '2.0', timestamp: '1795998962' } };
    expect(parseTripUpdates(night)).toEqual({ feedTimestamp: 1795998962, trips: [] });
  });

  test('canceled trip without stop updates has no next stop', () => {
    const feed = {
      header: { timestamp: '1795967785' },
      entity: [
        {
          id: 'TUUPDATE_5132D25831R1',
          tripUpdate: { trip: { tripId: '5132D25831R1', scheduleRelationship: 'CANCELED' } },
        },
      ],
    };
    expect(parseTripUpdates(feed).trips).toEqual([
      { tripId: '5132D25831R1', nextStopId: null, delayS: null, status: 'CANCELED' },
    ]);
  });

  test('falls back to the stop update delay when the trip delay is missing', () => {
    const feed = {
      header: { timestamp: '1795967785' },
      entity: [
        {
          tripUpdate: {
            trip: { tripId: '5132D77550R4' },
            stopTimeUpdate: [{ stopId: '78700', arrival: { delay: 120 } }],
          },
        },
      ],
    };
    expect(parseTripUpdates(feed).trips[0]).toMatchObject({ delayS: 120, nextStopId: '78700' });
  });
});
