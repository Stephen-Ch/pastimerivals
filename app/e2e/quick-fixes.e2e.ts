// Quick fixes, 2026-12-22: long names on Home and in Details, the draft's team line, the side a batter's card stands on, the clean 1901 card.
import { BrowserContext, expect, Page, test } from '@playwright/test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { serve } from './harness';

const file = (f: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', f), 'utf8'));
type Man = { name: string; year?: number; bats?: string; throws?: string; id?: string };
/** Serves the ordinary matchup with other men in it. */
async function pair(context: BrowserContext, page: Page, bat: Man, pit: Man) {
  const hn = await serve(context, { storage: { pr_seen: '1', pr_art_note: '1' } });
  const swap = (m: { batter: object; pitcher: object }) => ({ ...m, batter: { ...m.batter, ...bat }, pitcher: { ...m.pitcher, ...pit } });
  await page.route('**/api/matchup/random*', r => r.fulfill({ json: swap(file('matchup-random.json')) }));
  await page.route('**/api/matchup?*', r => r.fulfill({ json: swap(file('matchup.json')) }));
  await page.route('**/api/card?*', r => { const b = r.request().url().includes('role=bat'); return r.fulfill({ json: { ...file(b ? 'card-bat.json' : 'card-pit.json'), ...(b ? bat : pit) } }); });
  return hn;
}
const PAIRS: [string, string][] = [['Jarrod Saltalamacchia', 'Jason Isringhausen'], ['Carl Yastrzemski', 'Jason Isringhausen'], ['Christian Encarnacion-Strand', 'Tim Spooneybarger']];

for (const [w, h] of [[320, 568], [360, 640], [390, 844], [568, 320], [844, 390], [820, 1180], [1180, 820]] as const) for (const [b, p] of PAIRS)
  test(`long names: ${b} and ${p} at ${w}x${h}`, async ({ context, page }, info) => {
    test.skip(info.project.name !== 'phone', 'sets its own sizes');
    await pair(context, page, { name: b, year: 2007 }, { name: p, year: 2003 });
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/'); await expect(page.getByRole('button', { name: 'Pitch', exact: true })).toBeEnabled();
    const season = await page.locator('.pcard-wrap > .pname').evaluateAll(els => els.map(e => { const s = e.querySelector('.muted')!.getBoundingClientRect(), o = e.getBoundingClientRect(); return { text: e.textContent, right: s.right - o.right, bottom: s.bottom - o.bottom, width: s.width }; }));
    expect(season.length).toBe(2);
    for (const s of season) { expect(s.width, 'season shows').toBeGreaterThan(10); expect(s.right, `season cut: ${s.text}`).toBeLessThanOrEqual(1); expect(s.bottom).toBeLessThanOrEqual(1); }
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('home.png') });
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    const wrap = page.getByRole('dialog', { name: 'Details' }).locator('.table-wrap').first(); await expect(wrap).toBeVisible();
    const t = await wrap.evaluate(el => {
      const broken: string[] = [];
      for (const cell of el.querySelectorAll('th,td')) { const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode())
        for (const m of n.textContent!.matchAll(/[^\s-]+/g)) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (new Set([...r.getClientRects()].map(q => Math.round(q.top))).size > 1) broken.push(m[0]); } }
      return { over: el.scrollWidth - el.clientWidth, broken };
    });
    await wrap.scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath('details.png') });
    expect(t.broken, 'words broken in two').toEqual([]); expect(t.over, 'last column cut off').toBeLessThanOrEqual(0);
  });

test('the card stands on the side the batter hits from; the pitcher on his throwing side', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  // The batter cards are drawn left-handed, the pitcher cards right-handed: "mirror" turns them round.
  for (const [bats, throws, batTurned, pitTurned] of [['L', 'R', false, false], ['R', 'L', true, true], ['B', 'R', false, false], ['B', 'L', true, true]] as const) {
    await context.unrouteAll(); await page.unrouteAll();
    await pair(context, page, { name: 'Test Batter', bats }, { name: 'Test Pitcher', throws });
    await page.goto('/'); const img = page.locator('.pcard img.pimg'); await expect(img).toHaveCount(2);
    expect(await img.evaluateAll(e => e.map(i => i.classList.contains('mirror'))), `bats ${bats}, throws ${throws}`).toEqual([pitTurned, batTurned]);
  }
});

test('the draft shows every man picked so far on the team line', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  await serve(context, { storage: { pr_seen: '1' } });
  await page.goto('/c/new?vs=manager');
  for (let i = 1; i <= 9; i++) {
    await page.locator('.offer').first().click(); await expect(page.locator('.sofar > span')).toHaveCount(i);
    const cut = await page.locator('.sofar').evaluate(s => [...s.querySelectorAll('span')].filter(e => e.getBoundingClientRect().right > s.getBoundingClientRect().right + 1).length);
    expect(cut, `names cut after pick ${i}`).toBe(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
});

test('the torn 1901 batter card is not used', () => {
  const cards = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'art-manifest.json'), 'utf8')).cards;
  expect(cards['batter/1901-1919/light/b']).toBe('/art/card-batter-1901-light-b-9bb193997c.webp');
});
