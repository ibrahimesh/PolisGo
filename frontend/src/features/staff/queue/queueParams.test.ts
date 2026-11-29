import { CLAIM_STATUSES } from '../../../api/types';
import {
  claimTiming,
  DEFAULT_QUEUE,
  hasQueueFilters,
  readQueue,
  toQueueFilter,
  toQueueQuery,
  writeQueue,
} from './queueParams';

const read = (query: string) => readQueue(new URLSearchParams(query));

describe('claims queue URL state', () => {
  it('defaults to the waiting claims, oldest first', () => {
    expect(read('')).toEqual(DEFAULT_QUEUE);
    expect(writeQueue(DEFAULT_QUEUE).toString()).toBe('');
  });

  it('round-trips every non-default value', () => {
    const state = {
      view: 'all',
      status: 'Rejected',
      search: 'Əliyev',
      sort: 'amountHigh',
      page: 3,
      from: '2026-01-01',
      to: '2026-03-31',
    } as const;
    expect(read(writeQueue(state).toString())).toEqual(state);
  });

  it('filters by incident dates, never a reversed or broken range', () => {
    expect(toQueueQuery(read('from=2026-01-01&to=2026-01-31'))).toMatchObject({
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(read('from=2026-03-01&to=2026-01-01')).toMatchObject({ from: '', to: '' });
    expect(read('from=2026-02-31').from).toBe('');
    expect(hasQueueFilters(read('from=2026-01-01'))).toBe(true);
  });

  it('drops unknown or tampered values instead of sending them to the API', () => {
    expect(read('view=everything&status=Lost&sort=random&page=-2')).toEqual(DEFAULT_QUEUE);
    // A status only applies to the "all" view.
    expect(read('view=waiting&status=Paid').status).toBe('');
    expect(read(`q=${'x'.repeat(150)}`).search).toHaveLength(100);
  });

  it('turns each attention view into its API filter', () => {
    expect(toQueueQuery(read(''))).toMatchObject({
      status: 'Submitted',
      sortBy: 'CreatedAt',
      sortDir: 'Asc',
    });
    expect(toQueueQuery(read('view=mine'))).toMatchObject({
      status: 'UnderReview',
      assignedToMe: true,
    });
    expect(toQueueQuery(read('view=toPay'))).toMatchObject({ status: 'Approved' });
    expect(toQueueQuery(read('view=all')).status).toBeUndefined();
    expect(toQueueQuery(read('view=all&status=Paid'))).toMatchObject({ status: 'Paid' });
  });

  it('exports the same filters without paging', () => {
    const state = read('view=mine&q=CLM&sort=number&page=4');
    const filter = toQueueFilter(state);
    expect(filter).toEqual({
      status: 'UnderReview',
      assignedToMe: true,
      search: 'CLM',
      sortBy: 'ClaimNumber',
      sortDir: 'Asc',
    });
    expect(toQueueQuery(state)).toEqual({ ...filter, page: 4, pageSize: 20 });
  });

  it('counts only search and an explicit status as filters', () => {
    expect(hasQueueFilters(read('view=mine'))).toBe(false);
    expect(hasQueueFilters(read('q=x'))).toBe(true);
    expect(hasQueueFilters(read('view=all&status=Paid'))).toBe(true);
  });
});

describe('claim timing', () => {
  const now = new Date('2026-11-18T12:00:00Z');
  const claim = (status: (typeof CLAIM_STATUSES)[number], createdAt: string) => ({
    status,
    createdAt,
    updatedAt: '2026-02-25T21:30:00',
  });

  // The owner's report: closed claims read "Waiting 275 days".
  it.each(CLAIM_STATUSES)('%s either waits or is closed, never both', (status) => {
    const timing = claimTiming(claim(status, '2026-02-16T12:00:00'), now);
    if (status === 'Submitted' || status === 'UnderReview') {
      expect(timing).toEqual({ kind: 'waiting', days: 275, attention: true });
    } else {
      // Changed at 01:30 on 26 February in Baku.
      expect(timing).toEqual({ kind: 'closed', status, day: '2026-02-26' });
    }
  });

  it('flags a claim that has waited a week', () => {
    const at = (createdAt: string) => claimTiming(claim('UnderReview', createdAt), now);
    expect(at('2026-11-11T12:00:00')).toMatchObject({ days: 7, attention: true });
    expect(at('2026-11-12T12:00:00')).toMatchObject({ days: 6, attention: false });
    expect(at('2026-11-18T08:00:00')).toMatchObject({ days: 0, attention: false });
  });

  // Filed on 18 November in Baku; a week is reached at 00:00 on the 25th
  // there, which is 20:00 UTC on the 24th.
  it.each([
    ['2026-11-24T19:59:00Z', 6],
    ['2026-11-24T21:30:00Z', 7],
    ['2026-11-24T23:59:00Z', 7],
    ['2026-11-25T00:01:00Z', 7],
  ])('counts the week in Baku days (%s)', (clock, days) => {
    expect(claimTiming(claim('Submitted', '2026-11-18T15:00:00'), new Date(clock))).toEqual({
      kind: 'waiting',
      days,
      attention: days >= 7,
    });
  });
});
