import { describe, expect, test } from 'vitest';
import { localDate, parseGtfsTime, serviceInstant } from '../../src/gtfs/time.ts';

describe('parseGtfsTime', () => {
  test('accepts times past 24:00', () => {
    expect(parseGtfsTime('25:10:00')).toBe(90600);
  });

  test('parses a regular time', () => {
    expect(parseGtfsTime('08:04:30')).toBe(8 * 3600 + 4 * 60 + 30);
  });
});

describe('serviceInstant', () => {
  test('converts a winter service time to UTC', () => {
    expect(serviceInstant('2026-11-30', 8 * 3600 + 4 * 60).toISOString()).toBe(
      '2026-11-30T07:04:00.000Z',
    );
  });

  test('matches wall-clock time on the spring DST change day', () => {
    expect(serviceInstant('2027-03-28', 4 * 3600).toISOString()).toBe('2027-03-28T02:00:00.000Z');
  });

  test('handles times past midnight of the service day', () => {
    expect(serviceInstant('2026-11-30', 25 * 3600).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('localDate', () => {
  test('returns the Madrid calendar date of an instant', () => {
    expect(localDate(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
  });

  test('can shift by whole days', () => {
    expect(localDate(new Date('2026-11-30T10:00:00Z'), -1)).toBe('2026-11-29');
  });
});
