// Dates travel as "YYYY-MM-DD" strings (C# DateOnly). Working on the string
// form avoids timezone drift that Date objects introduce around midnight.

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Business dates — cover, incidents, birthdays, "today" — are Baku dates on
// both sides (BusinessCalendar.cs). Baku is UTC+4 all year, so between 00:00
// and 04:00 there the UTC date is still yesterday.
export const BUSINESS_TIME_ZONE = 'Asia/Baku';

const businessClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// An instant as a Baku calendar day and clock time. Every day, age and "N
// days ago" in the app is derived from this (ADR-003).
export function bakuParts(instant: Date): { date: string; time: string } {
  const p = Object.fromEntries(businessClock.formatToParts(instant).map((x) => [x.type, x.value]));
  return {
    date: `${p.year ?? ''}-${p.month ?? ''}-${p.day ?? ''}`,
    time: `${p.hour ?? ''}:${p.minute ?? ''}`,
  };
}

export function todayIso(now: Date = new Date()): string {
  return bakuParts(now).date;
}

// The Baku day an API timestamp (UTC) falls on. Never slice the string: from
// 20:00 UTC that is yesterday's date.
export function bakuDay(timestamp: string): string {
  return todayIso(parseApiTime(timestamp));
}

// Whole Baku calendar days from an API timestamp to now: 0 today, 1
// yesterday, however many hours that is. Never negative (clock skew).
export function daysSince(timestamp: string, now: Date = new Date()): number {
  const from = Date.parse(`${bakuDay(timestamp)}T00:00:00Z`);
  const to = Date.parse(`${todayIso(now)}T00:00:00Z`);
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

// The earliest start of new cover (PolicyValidation.StartDateTooEarly).
export function tomorrowIso(now: Date = new Date()): string {
  const date = new Date(`${todayIso(now)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

// Same rule as the API's YearsBetween: full years, minus one if the
// anniversary hasn't happened yet this year.
export function yearsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  let years = ty - fy;
  if (tm < fm || (tm === fm && td < fd)) years--;
  return years;
}

export function addYears(date: string, years: number): string {
  const [y, rest] = [Number(date.slice(0, 4)), date.slice(4)];
  return `${String(y + years).padStart(4, '0')}${rest}`;
}

// API timestamps are UTC, but EF reads them back without a kind, so the
// JSON carries no "Z" ("2026-11-24T13:13:00"), and new Date() would take
// that as local time: four hours off in Baku. A time without an offset is
// read as UTC; one with an offset is left as it is.
export function parseApiTime(iso: string): Date {
  return new Date(/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(iso) || !iso.includes('T') ? iso : `${iso}Z`);
}
