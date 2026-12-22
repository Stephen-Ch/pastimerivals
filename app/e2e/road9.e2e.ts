// Road to 9: checks on a real browser for what jsdom cannot measure.
import { expect, test } from '@playwright/test';
import { serve } from './harness';

test('1D: the Details table shows all five columns without sideways scroll', async ({ context, page }) => {
  const h = await serve(context, { storage: { pr_art_note: '1' } });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pitch', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  const wrap = page.getByRole('dialog', { name: 'Details' }).locator('.table-wrap').first();
  await expect(wrap).toBeVisible();
  const m = await wrap.evaluate(w => ({ over: w.scrollWidth - w.clientWidth, right: Math.max(...Array.from(w.querySelectorAll('th')).map(t => t.getBoundingClientRect().right)), vw: innerWidth, cols: w.querySelectorAll('thead th').length,
    cut: Array.from(w.querySelectorAll('th,td')).filter(t => t.scrollWidth > t.clientWidth + 1).length }));
  expect(m.cols).toBe(5); expect(m.over).toBeLessThanOrEqual(0); expect(m.right).toBeLessThanOrEqual(m.vw); expect(m.cut).toBe(0);
  await page.screenshot({ path: test.info().outputPath('details.png') });
  expect(h.bad).toEqual([]);
});
