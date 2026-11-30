import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  adminApi,
  expectNoHorizontalScroll,
  openSession,
  registerSession,
  seedPreferences,
  waitForSettled,
} from './helpers';

// 390 is the phone layout: the search button shrinks to its icon there.
const WIDTHS = [390, 1024, 1280, 1366, 1440] as const;
const LANGS = ['en', 'ru', 'az'] as const;

// Every visible link, button and kbd in the header sits on one line (its
// text's line boxes share a single top), inside the viewport, and no two
// items overlap. Run where the header would be most crowded.
async function expectSingleLineHeader(page: Page, label: string) {
  const report = await page.evaluate(() => {
    const header = document.querySelector('header');
    if (!header) return { error: 'no header' };
    const items = [...header.querySelectorAll<HTMLElement>('a, button, kbd')].filter(
      (el) => el.getClientRects().length > 0 && !el.closest('[hidden]'),
    );
    const multiLine: string[] = [];
    for (const el of items) {
      // Line boxes of the visible text only (icons and sr-only names aside).
      const tops = new Set<number>();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim() || node.parentElement?.closest('.sr-only')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0) tops.add(Math.round(rect.top));
        }
      }
      if (tops.size > 1) multiLine.push(el.textContent.trim());
    }
    // Top-level items only (a kbd inside its button isn't a neighbour).
    const rects = items
      .filter((el) => !items.some((other) => other !== el && other.contains(el)))
      .map((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { text: el.textContent.trim(), left, right };
      })
      .sort((a, b) => a.left - b.left);
    const overlaps: string[] = [];
    rects.slice(1).forEach((next, i) => {
      const prev = rects[i];
      if (prev.right > next.left + 0.5) overlaps.push(`${prev.text} / ${next.text}`);
    });
    const outside = rects.filter((r) => r.right > window.innerWidth).map((r) => r.text);
    return {
      multiLine,
      overlaps,
      outside,
      height: Math.round(header.getBoundingClientRect().height),
    };
  });
  expect(report, label).toEqual({ multiLine: [], overlaps: [], outside: [], height: 65 });
}

// Nothing a list page writes is cut off: the filters hold their longest text
// (every option, the placeholder), no label, date, badge or cell overflows its
// box, and neither the table nor the page scrolls sideways.
async function expectNothingClipped(page: Page, label: string) {
  const clipped = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d');
    const width = (el: HTMLElement, text: string) => {
      const style = getComputedStyle(el);
      if (!context) return 0;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
      return context.measureText(text).width;
    };
    const room = (el: HTMLElement) => {
      const style = getComputedStyle(el);
      const inset = [
        style.paddingLeft,
        style.paddingRight,
        style.borderLeftWidth,
        style.borderRightWidth,
      ]
        .map(Number.parseFloat)
        .reduce((sum, value) => sum + value, 0);
      // A search box keeps about 24px for its clear button.
      const clear = el instanceof HTMLInputElement && el.type === 'search' ? 24 : 0;
      return el.getBoundingClientRect().width - inset - clear;
    };
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLInputElement>(
      'main form[role="search"] input',
    )) {
      const text = el.value || el.placeholder;
      if (width(el, text) > room(el)) found.push(`field: ${text}`);
    }
    for (const el of document.querySelectorAll<HTMLSelectElement>(
      'main form[role="search"] select',
    )) {
      for (const option of el.options) {
        if (width(el, option.text) > room(el)) found.push(`option: ${option.text}`);
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>(
      'main label, main th, main td, main td *, main li *, main a',
    )) {
      const inline = getComputedStyle(el).display === 'inline' || el.closest('.sr-only');
      if (!inline && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1) {
        found.push(`${el.tagName}: ${el.textContent.slice(0, 60)}`);
      }
    }
    for (const table of document.querySelectorAll('main table')) {
      const box = table.parentElement;
      if (box && box.scrollWidth > box.clientWidth) {
        found.push(`the table scrolls sideways (${box.scrollWidth} > ${box.clientWidth})`);
      }
    }
    return found;
  });
  expect(clipped, label).toEqual([]);
  await expectNoHorizontalScroll(page);
}

// The widest rows the product allows, in every status: random claim numbers,
// amounts and names decide how wide a real page is, so a run that happens to
// draw narrow ones proves nothing.
async function widenRows(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/claims',
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { items: Record<string, unknown>[] };
      const statuses = ['Submitted', 'UnderReview', 'Approved', 'Rejected', 'Paid', 'Withdrawn'];
      body.items = body.items.map((item, i) => {
        const status = statuses[i % statuses.length];
        return {
          ...item,
          status,
          claimNumber: 'CL-2026-WWWWWWWW',
          policyNumber: 'PG-2026-WWWWWWWW',
          claimedAmount: 50_000,
          approvedAmount: i % statuses.length < 2 ? null : 50_000,
          customerName:
            i % 2 ? 'Məhəmmədhüseyn Əbdürrəhmanzadəoğlu' : `Wm ${'Шахмамедова'.repeat(4)}`,
          assignedAdjusterName: 'Məhəmmədhüseyn Əbdürrəhmanzadəoğlu',
          createdAt: i % 2 ? '2026-09-28T10:00:00' : '2025-09-28T10:00:00',
        };
      });
      await route.fulfill({ response, json: body });
    },
  );
}

// Fonts differ between Windows, Linux and a fallback: 5% of the font size per
// letter makes every text some 10% wider, so nothing fits by a pixel.
async function widenText(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = 'main * { letter-spacing: 0.05em !important; }';
      document.head.append(style);
    });
  });
}

test.describe('Claims queue layout', () => {
  for (const lang of LANGS) {
    test(`the widest rows fit with room for a wider font in ${lang}`, async ({ page }) => {
      test.slow();
      const admin = await (await adminApi(page)).createStaff('Admin');
      await seedPreferences(page, { lang });
      await openSession(page, admin.session);
      await widenRows(page);
      await widenText(page);
      for (const width of [...WIDTHS, 768]) {
        await page.setViewportSize({ width, height: 800 });
        for (const view of ['all', 'waiting']) {
          await page.goto(`/app/claims?view=${view}`);
          await expect(
            page
              .getByText(/WWWWWWWW/)
              .locator('visible=true')
              .first(),
          ).toBeVisible();
          await waitForSettled(page);
          await expectNothingClipped(page, `${lang} ${width} ${view} widest`);
        }
      }
    });
  }

  for (const lang of LANGS) {
    test(`nothing in the claims queue is clipped in ${lang}`, async ({ page }) => {
      test.slow();
      const admin = await (await adminApi(page)).createStaff('Admin');
      await seedPreferences(page, { lang });
      await openSession(page, admin.session);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        for (const view of ['all', 'waiting']) {
          // Oldest first: the demo claims, one in every status.
          await page.goto(`/app/claims?view=${view}`);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await waitForSettled(page);
          await expectNothingClipped(page, `${lang} ${width} ${view}`);
          await expectSingleLineHeader(page, `${lang} ${width} ${view}`);
        }
      }
    });
  }
});

test.describe('Header layout', () => {
  for (const lang of LANGS) {
    test(`public header stays on one line in ${lang}`, async ({ page }) => {
      await seedPreferences(page, { lang });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectSingleLineHeader(page, `${lang} ${width} signed out`);
      }
    });

    test(`signed-in headers stay on one line in ${lang}`, async ({ page }) => {
      await seedPreferences(page, { lang });
      const { session } = await registerSession(page);
      await openSession(page, session);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectSingleLineHeader(page, `${lang} ${width} signed in`);
        await page.goto('/app');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectSingleLineHeader(page, `${lang} ${width} cabinet`);
      }
    });
  }

  test('secondary sections sit under More until there is room', async ({ page }) => {
    await seedPreferences(page, { lang: 'ru' });
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/');
    const nav = page.getByRole('banner').getByRole('navigation');
    await expect(nav.getByRole('link', { name: 'Вопросы' })).toBeHidden();
    const more = nav.getByRole('button', { name: 'Ещё' });
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toBeFocused();
    await more.click();
    await nav.getByRole('link', { name: 'Вопросы' }).click();
    await expect(page).toHaveURL(/#faq$/);
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(more).toBeHidden();
    await expect(nav.getByRole('link', { name: 'Вопросы' })).toBeVisible();
  });
});
