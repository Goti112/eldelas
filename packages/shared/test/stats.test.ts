import { describe, expect, it } from 'vitest';
import { onTimeShare, recommend, reliability, type DaySample } from '../src/stats.ts';

const ran = (delayS: number): DaySample => ({ canceled: false, delayS });
const canceled: DaySample = { canceled: true, delayS: null };

describe('reliability', () => {
  it('is empty without samples', () => {
    expect(reliability([])).toEqual({
      days: 0,
      canceled: 0,
      late: 0,
      lateShare: null,
      avgDelayS: null,
      p50DelayS: null,
      p90DelayS: null,
    });
  });

  it('counts late days above 5 minutes and canceled days as late', () => {
    const r = reliability([ran(0), ran(300), ran(360), ran(900), canceled]);
    expect(r.days).toBe(5);
    expect(r.canceled).toBe(1);
    expect(r.late).toBe(3);
    expect(r.lateShare).toBeCloseTo(0.6);
  });

  it('averages and ranks delays over the days the train ran', () => {
    const r = reliability([ran(0), ran(60), ran(120), ran(600), canceled]);
    expect(r.avgDelayS).toBe(195);
    expect(r.p50DelayS).toBe(60);
    expect(r.p90DelayS).toBe(600);
  });

  it('treats early arrivals as on time', () => {
    const r = reliability([ran(-60), ran(-120)]);
    expect(r.late).toBe(0);
    expect(r.avgDelayS).toBe(0);
  });
});

describe('onTimeShare', () => {
  it('is null without samples', () => {
    expect(onTimeShare(8 * 3600, 8 * 3600 + 600, [])).toBeNull();
  });

  it('uses the slack between the scheduled arrival and the deadline', () => {
    // 10 min of slack: 0, 5 and 10 min of delay make it; 11 min and a cancellation do not.
    const samples = [ran(0), ran(300), ran(600), ran(660), canceled];
    expect(onTimeShare(8 * 3600, 8 * 3600 + 600, samples)).toBeCloseTo(0.6);
  });
});

describe('recommend', () => {
  const deadline = 9 * 3600;
  const option = (key: string, arrivalMin: number, samples: DaySample[]) => ({
    key,
    arrivalS: 8 * 3600 + arrivalMin * 60,
    samples,
  });

  it('picks the latest train that gets you there on time most days', () => {
    const r = recommend(
      [
        option('early', 0, [ran(0), ran(0), ran(0)]),
        option('mid', 30, [ran(0), ran(120), ran(300), ran(0), ran(60)]),
        option('late', 55, [ran(600), ran(0), ran(900), ran(0)]),
      ],
      deadline,
    );
    expect(r).toEqual({ key: 'mid', reason: 'reliable', onTimeShare: 1 });
  });

  it('falls back to the most reliable train when none reaches the target', () => {
    const r = recommend(
      [
        option('a', 40, [ran(1500), ran(1500), ran(0)]),
        option('b', 50, [ran(900), ran(0), ran(0)]),
      ],
      deadline,
    );
    expect(r?.key).toBe('b');
    expect(r?.reason).toBe('best_available');
  });

  it('ignores trains with too few days of data', () => {
    const r = recommend(
      [option('known', 20, [ran(0), ran(0), ran(0)]), option('new', 50, [ran(0)])],
      deadline,
    );
    expect(r?.key).toBe('known');
  });

  it('ignores trains that arrive after the deadline', () => {
    const r = recommend([option('after', 70, [ran(0), ran(0), ran(0)])], deadline);
    expect(r).toBeNull();
  });

  it('returns null when there is not enough history', () => {
    expect(recommend([option('a', 10, [ran(0)])], deadline)).toBeNull();
  });
});
