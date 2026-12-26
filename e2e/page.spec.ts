import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { readDocx } from '../src/core/docx.ts';
import { reviewDocument } from '../src/core/review.ts';
import { SAMPLES } from '../src/samples/index.ts';
import { writePlainDocx } from '../src/core/docx.ts';

/** Every test also fails on any console error, page error, failed request or sideways scroll. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    await page.goto('./');
    await use(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'sideways scroll').toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
  },
});

test('opens on a marked-up contract with no click', async ({ page }) => {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.ruling')).toContainText('Do not sign');
  await expect(page.locator('.paper del').first()).toBeAttached();
  await expect(page.locator('.notes li')).toHaveCount(6);
});

test('each sample shows its own ruling', async ({ page }) => {
  for (const [name, ruling] of [[/Orrin/, 'Do not sign'], [/Brightwell/, 'You owe $1,362.96'], [/lease/, 'Ready to sign']] as const) {
    await page.getByRole('button', { name }).click();
    await expect(page.locator('.ruling')).toContainText(ruling);
  }
  await expect(page.locator('.paper :is(del, ins)')).toHaveCount(0);
});

test('a finding brings its clause into view', async ({ page }) => {
  await page.getByRole('button', { name: /Only they can walk away/ }).click();
  await expect(page.locator('.paper .active')).toContainText('Either party');
  await expect(page.locator('.paper .active')).toBeInViewport({ ratio: page.viewportSize()!.width > 700 ? 0.5 : 0 }).catch(async (error) => {
    // On a phone the sheet sits below the notes, so check it inside the sheet instead.
    if (page.viewportSize()!.width > 700) throw error;
    const inside = await page.locator('.paper').evaluate((p) => {
      const a = p.querySelector('.active')!.getBoundingClientRect();
      const b = p.getBoundingClientRect();
      return a.top >= b.top - 1 && a.top < b.bottom;
    });
    expect(inside).toBe(true);
  });
});

test('the attack takes the key on one side and nothing on the other', async ({ page }) => {
  await page.getByRole('button', { name: 'Key inside the machine' }).click();
  await expect(page.locator('.loot code')).toHaveText(/^[A-Za-z0-9]{32}$/);
  await expect(page.locator('.steps .bad')).toHaveCount(9);
  await page.getByRole('button', { name: 'Key behind the connector' }).click();
  await expect(page.locator('.loot')).toContainText('nothing');
  await expect(page.locator('.steps .bad')).toHaveCount(0);
  await expect(page.locator('.steps li')).toHaveCount(9);
});

test('the invoice links to the attack', async ({ page }) => {
  await page.getByRole('button', { name: /Brightwell/ }).click();
  await page.getByRole('button', { name: /See what happens/ }).click();
  await expect(page.getByRole('heading', { name: 'Attack it yourself' })).toBeInViewport();
});

test('downloads a Word file with tracked changes', async ({ page }) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Word redline' }).click()]);
  expect(download.suggestedFilename()).toBe('Veltrane subscription agreement redline.docx');
  const bytes = new Uint8Array(readFileSync(await download.path()));
  expect(await readDocx(bytes)).toContain('Either party may terminate');
});

test('opens a contract from the computer, and explains one it cannot read', async ({ page }) => {
  const input = page.locator('input[type=file]');
  await input.setInputFiles({ name: 'mine.docx', mimeType: 'application/octet-stream', buffer: Buffer.from(writePlainDocx(reviewDocument(SAMPLES[1]!.text))) });
  await expect(page.locator('.ruling')).toContainText('4 points');
  await expect(page.getByRole('button', { name: /mine\.docx/ })).toHaveAttribute('aria-pressed', 'true');
  await input.setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
  await expect(page.getByRole('alert')).toContainText('not a Word, text or Markdown file');
});

test('passes the accessibility checks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.getByRole('button', { name: 'Key inside the machine' }).click();
  await expect(page.locator('.steps li')).toHaveCount(9);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});
