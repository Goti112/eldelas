import { describe, expect, test } from 'vitest';
import { isRodalies, parseTripId } from '../../src/gtfs/ids.ts';

describe('parseTripId', () => {
  test('splits service id, train number and line, trimming padding', () => {
    expect(parseTripId('5132D28374R2S ')).toEqual({
      serviceId: '5132D',
      trainNumber: '28374',
      line: 'R2S',
    });
  });

  test('throws on malformed ids', () => {
    expect(() => parseTripId('abc')).toThrow();
  });
});

describe('isRodalies', () => {
  test('accepts Rodalies (51) trips', () => {
    expect(isRodalies('5132D28374R2S')).toBe(true);
  });

  test('rejects other Cercanías networks', () => {
    expect(isRodalies('1032D19799C1')).toBe(false);
  });
});
