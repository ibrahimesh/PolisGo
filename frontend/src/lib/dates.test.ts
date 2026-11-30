import { addDays } from '../features/policies/policyDates';
import {
  bakuDay,
  bakuParts,
  BUSINESS_TIME_ZONE,
  daysSince,
  parseApiTime,
  todayIso,
  tomorrowIso,
} from './dates';

// Business dates are Baku dates on both sides (BusinessCalendar.cs): Baku is
// UTC+4 all year, so from 20:00 UTC it is already tomorrow there.
describe('business dates', () => {
  it('uses the Asia/Baku date, not the UTC one', () => {
    expect(BUSINESS_TIME_ZONE).toBe('Asia/Baku');
    expect(todayIso(new Date('2026-03-01T19:59:00Z'))).toBe('2026-03-01');
    expect(todayIso(new Date('2026-03-01T20:00:00Z'))).toBe('2026-03-02');
    expect(todayIso(new Date('2026-12-31T21:30:00Z'))).toBe('2027-01-01');
  });

  it('starts cover tomorrow at the earliest', () => {
    const now = new Date('2026-03-01T21:30:00Z');
    expect(tomorrowIso(now)).toBe('2026-03-03');
    expect(tomorrowIso(now)).toBe(addDays(todayIso(now), 1));
  });
});

// Baku midnight is 20:00 UTC. Each instant below reads as the Baku day, and
// ages count Baku days, on both sides of both midnights.
describe('Baku days around midnight', () => {
  const CLOCKS = [
    ['2026-11-25T19:59:00Z', '2026-11-25', '23:59'],
    ['2026-11-25T20:00:00Z', '2026-11-26', '00:00'],
    ['2026-11-25T21:30:00Z', '2026-11-26', '01:30'],
    ['2026-11-25T23:59:00Z', '2026-11-26', '03:59'],
    ['2026-11-26T00:01:00Z', '2026-11-26', '04:01'],
  ] as const;

  it.each(CLOCKS)('%s is %s %s in Baku', (instant, date, time) => {
    expect(todayIso(new Date(instant))).toBe(date);
    expect(bakuParts(new Date(instant))).toEqual({ date, time });
    expect(bakuDay(instant)).toBe(date);
    // The API sends the same timestamp without the "Z".
    expect(bakuDay(instant.replace('Z', ''))).toBe(date);
  });

  // Filed at 22:00 UTC on the 24th: 02:00 on 25 November in Baku.
  it.each([
    ['2026-11-25T19:59:00Z', 0],
    ['2026-11-25T21:30:00Z', 1],
    ['2026-11-25T23:59:00Z', 1],
    ['2026-11-26T00:01:00Z', 1],
    ['2026-12-02T21:30:00Z', 8],
  ])('at %s a claim filed on 25 November in Baku is %i days old', (now, days) => {
    expect(daysSince('2026-11-24T22:00:00', new Date(now))).toBe(days);
  });

  it('counts calendar days, not 24-hour spans', () => {
    // Two minutes apart, but yesterday.
    expect(daysSince('2026-11-25T19:59:00', new Date('2026-11-25T20:01:00Z'))).toBe(1);
    // 23 hours 58 minutes apart on one Baku day.
    expect(daysSince('2026-11-25T20:01:00', new Date('2026-11-26T19:59:00Z'))).toBe(0);
    // A year end.
    expect(daysSince('2026-12-31T19:59:00', new Date('2026-12-31T21:30:00Z'))).toBe(1);
  });

  it('never goes negative when the clocks disagree', () => {
    expect(daysSince('2026-11-27T08:00:00', new Date('2026-11-25T21:30:00Z'))).toBe(0);
  });
});

describe('parseApiTime', () => {
  it('reads a timestamp without an offset as UTC', () => {
    expect(parseApiTime('2026-11-24T13:13:00').toISOString()).toBe('2026-11-24T13:13:00.000Z');
    expect(parseApiTime('2026-11-24T13:13:00.1234567').toISOString()).toBe(
      '2026-11-24T13:13:00.123Z',
    );
  });

  it('keeps an explicit offset', () => {
    expect(parseApiTime('2026-11-24T13:13:00Z').toISOString()).toBe('2026-11-24T13:13:00.000Z');
    expect(parseApiTime('2026-11-24T17:13:00+04:00').toISOString()).toBe(
      '2026-11-24T13:13:00.000Z',
    );
  });
});
