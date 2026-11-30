import { describe, expect, test } from 'vitest';
import { inferChanges, type StopSeq, type TripStateRow } from '../../src/realtime/infer.ts';
import type { RtTrip } from '../../src/realtime/parse.ts';

const TRIP = '5133L28374R2S';
const NOW = new Date('2026-11-30T07:00:00Z');
const secondsAgo = (s: number) => new Date(NOW.getTime() - s * 1000);
const stopSeq: StopSeq = (tripId) => (tripId === TRIP ? ['S1', 'S2', 'S3', 'S4', 'S5'] : undefined);

const state = (overrides: Partial<TripStateRow> = {}): TripStateRow => ({
  tripId: TRIP,
  nextStopId: 'S2',
  delayS: 120,
  status: 'SCHEDULED',
  lastSeen: secondsAgo(60),
  ...overrides,
});

const rt = (overrides: Partial<RtTrip> = {}): RtTrip => ({
  tripId: TRIP,
  nextStopId: 'S2',
  delayS: 120,
  status: 'SCHEDULED',
  ...overrides,
});

describe('inferChanges', () => {
  test('records arrival at previous stop when next stop changes', () => {
    const result = inferChanges([state()], [rt({ nextStopId: 'S3', delayS: 180 })], NOW, stopSeq);
    expect(result.arrivals).toEqual([
      { tripId: TRIP, stopId: 'S2', delayS: 120, source: 'observed' },
    ]);
    expect(result.observations).toEqual([rt({ nextStopId: 'S3', delayS: 180 })]);
    expect(result.upserts).toEqual([{ ...rt({ nextStopId: 'S3', delayS: 180 }), lastSeen: NOW }]);
    expect(result.deletes).toEqual([]);
  });

  test('infers skipped stops', () => {
    const result = inferChanges(
      [state({ nextStopId: 'S1', delayS: 60 })],
      [rt({ nextStopId: 'S4', delayS: 60 })],
      NOW,
      stopSeq,
    );
    expect(result.arrivals).toEqual([
      { tripId: TRIP, stopId: 'S1', delayS: 60, source: 'observed' },
      { tripId: TRIP, stopId: 'S2', delayS: 60, source: 'inferred' },
      { tripId: TRIP, stopId: 'S3', delayS: 60, source: 'inferred' },
    ]);
  });

  test('finalizes a trip missing for 180 s', () => {
    const result = inferChanges([state({ lastSeen: secondsAgo(181) })], [], NOW, stopSeq);
    expect(result.arrivals).toEqual([
      { tripId: TRIP, stopId: 'S2', delayS: 120, source: 'observed' },
    ]);
    expect(result.deletes).toEqual([TRIP]);
    expect(result.upserts).toEqual([]);
  });

  test('keeps a trip missing for less than 180 s', () => {
    const result = inferChanges([state({ lastSeen: secondsAgo(179) })], [], NOW, stopSeq);
    expect(result).toEqual({ observations: [], arrivals: [], upserts: [], deletes: [] });
  });

  test('canceled trip is deleted without arrival', () => {
    const result = inferChanges(
      [state({ status: 'CANCELED', nextStopId: null, delayS: null, lastSeen: secondsAgo(200) })],
      [],
      NOW,
      stopSeq,
    );
    expect(result.arrivals).toEqual([]);
    expect(result.deletes).toEqual([TRIP]);
  });

  test('unchanged trip produces no observation', () => {
    const result = inferChanges([state()], [rt()], NOW, stopSeq);
    expect(result.observations).toEqual([]);
    expect(result.arrivals).toEqual([]);
    expect(result.upserts).toEqual([{ ...rt(), lastSeen: NOW }]);
  });

  test('unknown trip (not in schedule) still records observed arrival', () => {
    const added = '5133L99999R2S';
    const result = inferChanges(
      [state({ tripId: added, nextStopId: 'S1', delayS: 0, status: 'ADDED' })],
      [rt({ tripId: added, nextStopId: 'S4', delayS: 0, status: 'ADDED' })],
      NOW,
      stopSeq,
    );
    expect(result.arrivals).toEqual([
      { tripId: added, stopId: 'S1', delayS: 0, source: 'observed' },
    ]);
  });

  test('trip reappearing after finalization starts fresh', () => {
    const result = inferChanges([], [rt({ nextStopId: 'S4', delayS: 300 })], NOW, stopSeq);
    expect(result.arrivals).toEqual([]);
    expect(result.observations).toEqual([rt({ nextStopId: 'S4', delayS: 300 })]);
    expect(result.upserts).toEqual([{ ...rt({ nextStopId: 'S4', delayS: 300 }), lastSeen: NOW }]);
  });

  test('does not record an arrival when the previous delay is unknown', () => {
    const result = inferChanges(
      [state({ delayS: null })],
      [rt({ nextStopId: 'S3', delayS: 60 })],
      NOW,
      stopSeq,
    );
    expect(result.arrivals).toEqual([]);
  });

  test('ignores a next stop that moves backwards', () => {
    const result = inferChanges(
      [state({ nextStopId: 'S4' })],
      [rt({ nextStopId: 'S2' })],
      NOW,
      stopSeq,
    );
    expect(result.arrivals).toEqual([]);
  });
});
