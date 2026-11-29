import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  adminApi,
  clientWithClaim,
  fileClaimAt,
  openSession,
  registerSession,
  seedPreferences,
} from './helpers';
import type { Session } from './helpers';

// "Today" is the day in Baku (ADR-003). The browser clock is set around both
// midnights, Baku's (20:00 UTC) and UTC's, in a browser that is in neither
// zone, so neither the UTC date nor the viewer's own can pass for it.
test.use({ timezoneId: 'America/New_York' });

// The clock is set days away from the server's: the session must not look
// expired to the page (the API checks the token itself).
const lasting = (session: Session, utc: string): Session => ({
  ...session,
  expiresAt: new Date(Date.parse(utc) + 12 * 3_600_000).toISOString(),
});

async function openAt(page: Page, session: Session, utc: string) {
  await page.clock.install({ time: new Date(utc) });
  await openSession(page, lasting(session, utc));
}

const queueFor = (claimNumber: string) => `/app/claims?q=${claimNumber}`;

async function expectAge(page: Page, claimNumber: string, age: string, filed: string) {
  const row = page
    .getByRole('row')
    .or(page.getByRole('listitem'))
    .filter({ hasText: claimNumber })
    .locator('visible=true');
  await expect(row.getByText(age, { exact: true })).toBeVisible();
  // Phones show the age only; the table adds the day it was filed.
  if ((page.viewportSize()?.width ?? 0) >= 768) await expect(row).toContainText(filed);
}

test.describe('Dates are Baku dates', () => {
  // Filed at 21:30 UTC on 25 November: 01:30 on the 26th in Baku.
  for (const [clock, age] of [
    ['2026-11-25T21:45:00Z', 'Today'],
    ['2026-11-25T23:59:00Z', 'Today'],
    ['2026-11-26T00:01:00Z', 'Today'],
    ['2026-11-26T19:58:00Z', 'Today'],
    ['2026-11-26T21:30:00Z', '1 day'],
  ] as const) {
    test(`the queue at ${clock}`, async ({ page }) => {
      const { claim } = await clientWithClaim(page);
      fileClaimAt(claim.id, '2026-11-25T21:30:00');
      const adjuster = await (await adminApi(page)).createStaff('Adjuster');
      await seedPreferences(page, { lang: 'en' });
      await openAt(page, adjuster.session, clock);

      await page.goto(queueFor(claim.claimNumber));
      await expectAge(page, claim.claimNumber, age, '26 Nov 2026');

      // The claim's own page agrees on the day.
      await page.goto(`/app/claims/${claim.id}`);
      await expect(page.getByText('26 Nov 2026, 01:30').first()).toBeVisible();
    });
  }

  test('a claim filed before Baku midnight is a day older, two minutes later', async ({ page }) => {
    const { claim } = await clientWithClaim(page);
    fileClaimAt(claim.id, '2026-11-25T19:58:00');
    const adjuster = await (await adminApi(page)).createStaff('Adjuster');
    await seedPreferences(page, { lang: 'en' });
    await openAt(page, adjuster.session, '2026-11-25T19:58:30Z');

    await page.goto(queueFor(claim.claimNumber));
    await expectAge(page, claim.claimNumber, 'Today', '25 Nov 2026');
    // The open page counts the new day by itself, without a reload.
    await page.clock.fastForward('02:00');
    await expectAge(page, claim.claimNumber, '1 day', '25 Nov 2026');
  });

  test('the client overview and the dashboard end on the Baku day', async ({ page }) => {
    const { session } = await registerSession(page);
    await seedPreferences(page, { lang: 'en' });
    await openAt(page, session, '2026-11-25T21:30:00Z');
    await page.goto('/app');
    await expect(page.getByText(/stands today, 26 Nov 2026/)).toBeVisible();

    const admin = await (await adminApi(page)).createStaff('Admin');
    await openSession(page, lasting(admin.session, '2026-11-25T21:30:00Z'));
    await page.goto('/app');
    await expect(page.getByText(/26\.11\.2026/).first()).toBeVisible();
  });
});
