import i18n, { LANGUAGES } from '../../../i18n';
import type { Language } from '../../../i18n';
import { createNumberFormatter } from '../../../i18n/format';
import { decisionTime } from './decisionTime';

// What the tile shows, through the real strings and plural rules.
async function shown(lang: Language, hours: number) {
  await i18n.changeLanguage(lang);
  const { unit, value } = decisionTime(hours);
  const format = createNumberFormatter(lang, { maximumFractionDigits: 1 });
  return i18n.t(`admin.dashboard.duration.${unit}`, { count: value, value: format(value) });
}

describe('decisionTime', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it.each([
    [-1, 'minutes', 0],
    [0.25, 'minutes', 15],
    [0.99, 'minutes', 59],
    [0.999, 'hours', 1],
    [1.04, 'hours', 1],
    [5.25, 'hours', 5.3],
    [47.94, 'hours', 47.9],
    [47.96, 'days', 2],
    [48, 'days', 2],
    // The owner's report: 571.62 hours read "23.8175 days".
    [571.62, 'days', 23.8],
  ])('%d hours is %s %d', (hours, unit, value) => {
    expect(decisionTime(hours)).toEqual({ unit, value });
  });

  it.each([
    ['en', 571.62, '23.8 days'],
    ['ru', 571.62, '23,8 дня'],
    ['az', 571.62, '23,8 gün'],
    ['en', 1, '1 hour'],
    ['en', 1.5, '1.5 hours'],
    ['ru', 1, '1 час'],
    ['ru', 2, '2 часа'],
    ['ru', 5, '5 часов'],
    ['ru', 5.5, '5,5 часа'],
    ['ru', 21, '21 час'],
    ['az', 5.5, '5,5 saat'],
    ['ru', 48, '2 дня'],
    ['ru', 24 * 5, '5 дней'],
    ['ru', 24 * 21, '21 день'],
    ['ru', 0.35, '21 минута'],
    ['en', 1 / 60, '1 minute'],
    ['en', 0, '0 minutes'],
    ['ru', 0, '0 минут'],
    ['az', 0.5, '30 dəqiqə'],
  ] as const)('in %s, %d hours reads "%s"', async (lang, hours, text) => {
    expect(await shown(lang, hours)).toBe(text);
  });

  it('never shows more than one decimal', async () => {
    for (const lang of LANGUAGES) {
      for (const hours of [0.0001, 1.23456, 12.3456, 47.949, 100.123, 571.62, 9999.99]) {
        expect(await shown(lang, hours)).toMatch(/^\D?[\d.,\s]*?\d([.,]\d)? \p{L}+$/u);
      }
    }
  });
});
