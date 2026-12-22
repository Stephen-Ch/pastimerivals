// Plan 84A (v5): the count as dots, what happened on the odds bar, Out against On base, FINAL.
import { expect, Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LL_CODE, serve } from './harness';

const MATCHUP = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'matchup.json'), 'utf8'));
/** Measured before the change (dots replace "1-2"): board height and middle width, and the Duel names' widths. */
const BASE: Record<string, { duel: [number, number, number, number]; ll: [number, number] }> = {
  'phone-small': { duel: [33.1, 28.7, 47.6, 26.3], ll: [56, 80.7] }, phone: { duel: [33.1, 28.7, 54.8, 30.2], ll: [56, 80.7] }, landscape: { duel: [33.1, 28.7, 95.7, 65.6], ll: [56, 80.7] },
};
const ORDER = ['k', 'oip', 'bb', 'hbp', 'single', 'double', 'triple', 'hr'];
const board = (page: Page) => page.evaluate(() => {
  const b = document.querySelector('pr-scoreboard')!, m = b.querySelector('.mid')!.getBoundingClientRect();
  return { h: b.getBoundingClientRect().height, mid: m.width, nm: [...b.querySelectorAll('.nm')].map(e => e.getBoundingClientRect().width) };
});
const segs = (page: Page, sel: string) => page.locator(sel + ' .seg').evaluateAll(els => els.map(e => [...e.classList].find(c => c.startsWith('c-'))!.slice(2)));
/** The page never scrolls, main never scrolls, and each named thing is fully inside every box that clips it. */
const fits = (page: Page, sels: string[]) => page.evaluate(names => {
  const bad: string[] = [], root = document.documentElement;
  if (root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1) bad.push('page scrolls');
  for (const sel of names) for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    if (getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect(), c = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const q = p.getBoundingClientRect();
      c.l = Math.max(c.l, q.left); c.t = Math.max(c.t, q.top); c.r = Math.min(c.r, q.right); c.b = Math.min(c.b, q.bottom);
    }
    if (r.left < c.l - .5 || r.top < c.t - .5 || r.right > c.r + .5 || r.bottom > c.b + .5) bad.push(sel + ' cut off');
  }
  return bad;
}, sels);
async function duelTo(page: Page, stop: 'matchup' | 'atbat' | 'held') {
  await page.goto('/'); await page.waitForLoadState('networkidle');
  if (stop === 'matchup') return;
  await page.getByRole('button', { name: 'Pitch', exact: true }).click();
  await page.locator('pr-pitch-scene .stage').waitFor();
  if (stop === 'atbat') return;
  await page.getByRole('button', { name: 'Skip to result' }).click();
  await page.locator('pr-pitch-scene .stage[data-held="1"]').waitFor();
}

test('84A S1: the count is dots, never a score, and the board keeps its size (Duel)', async ({ context, page }, info) => {
  const h = await serve(context, { storage: { pr_seen: '1' } });
  await duelTo(page, 'atbat'); await page.evaluate(() => document.fonts.ready);
  const cnt = page.locator('pr-scoreboard .cnt');
  await expect(cnt).toHaveAttribute('aria-label', /^\d balls?, \d strikes?$/);
  await expect(cnt.locator('.b i')).toHaveCount(3); await expect(cnt.locator('.s i')).toHaveCount(2);
  expect(await page.locator('pr-scoreboard').textContent()).not.toMatch(/\d-\d/);
  const b = await board(page), base = BASE[info.project.name].duel;
  expect(Math.abs(b.h - base[0])).toBeLessThanOrEqual(1);
  expect(b.mid).toBeLessThanOrEqual(base[1] + 8);
  b.nm.forEach((w, i) => expect(w).toBeGreaterThanOrEqual(base[2 + i] - 8));
  await page.screenshot({ path: `dist/e2e-shots/84a-count-${info.project.name}.png` });
  expect(h.bad).toEqual([]);
});
test('84A S1: Last Licks board keeps its size with the count dots', async ({ context, page }, info) => {
  await serve(context, { storage: { pr_seen: '1' } });
  await page.goto('/c/' + LL_CODE); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Pitch', exact: true }).click(); await page.locator('pr-pitch-scene .stage').waitFor(); await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('pr-scoreboard .cnt i')).toHaveCount(5);
  const b = await board(page), base = BASE[info.project.name].ll;
  expect(Math.abs(b.h - base[0])).toBeLessThanOrEqual(1);
  expect(b.mid).toBeLessThanOrEqual(base[1] + 8);
});

for (const [name, fixture, outcome, words] of [
  ['home run', 'pitch-hr.json', 'hr', 'Home run: about a 1-in-19 shot'], ['strikeout', 'pitch-k.json', 'k', 'Strikeout: 58% of the time'],
  ['triple', 'pitch-triple.json', 'triple', 'Triple: less than a 1-in-200 shot'],
] as const) {
  test(`84A S2: the slice that happened is marked and named (${name})`, async ({ context, page }, info) => {
    await serve(context, { storage: { pr_seen: '1' }, fixtures: { 'pitch.json': fixture } });
    await duelTo(page, 'held'); await page.waitForTimeout(400);
    const hit = page.locator('.bar-odds.slim .seg.hit');
    await expect(hit).toHaveCount(1); await expect(hit).toHaveClass(new RegExp('c-' + outcome));
    const box = (await hit.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(6);
    const rest = await page.locator('.bar-odds.slim .seg:not(.hit)').evaluateAll(els => els.map(e => [getComputedStyle(e).opacity, e.getBoundingClientRect().height] as [string, number]));
    for (const [o, hh] of rest) { expect(o).toBe('0.4'); expect(box.height).toBeGreaterThanOrEqual(2 * hh - .1); }
    const tag = page.locator('.chance-tag');
    await expect(tag).toHaveCount(1); await expect(tag).toHaveText(words);
    if (info.project.name === 'landscape') await expect(tag).toBeHidden(); else {
      const t = await tag.evaluate(e => ({ h: e.getBoundingClientRect().height, cut: e.scrollWidth > e.clientWidth }));
      expect(t.h).toBeGreaterThanOrEqual(12); expect(t.cut).toBe(false);
    }
    await expect(page.locator('h1.duel-call')).toHaveAttribute('aria-describedby', 'chance-tag');
    expect(await fits(page, ['.bar-odds.slim', '.chance-tag'])).toEqual([]);
    await page.screenshot({ path: `dist/e2e-shots/84a-result-${outcome}-${info.project.name}.png` });
  });
}
test('84A S2: the longest line fits, held and not held', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1' }, fixtures: { 'pitch.json': 'pitch-hbp.json' } });
  await duelTo(page, 'held');
  await expect(page.locator('.chance-tag')).toHaveText('Hit by pitch: less than a 1-in-200 shot');
  expect(await page.locator('.chance-tag').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  // no art: the result is a plain card and the tag shows at every size
  await context.route('**/art/**', r => r.fulfill({ status: 404 }));
  await duelTo(page, 'matchup');
  await page.getByRole('button', { name: 'Pitch', exact: true }).click();
  const skip = page.getByRole('button', { name: 'Skip to result' });
  await skip.click({ timeout: 8000 }).catch(() => undefined);
  await expect(page.locator('.chance-tag')).toBeVisible();
  expect(await fits(page, ['.bar-odds.slim', '.chance-tag'])).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`84A S3: Out then On base in four tones (${scheme})`, async ({ context, page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await serve(context, { storage: { pr_seen: '1' } });
    await duelTo(page, 'matchup');
    expect(await segs(page, '.odds .bar-odds')).toEqual(ORDER);
    const c = await page.evaluate(() => {
      const probe = document.createElement('i'); probe.style.background = 'var(--surface-1)'; document.body.append(probe);
      const bg = getComputedStyle(probe).backgroundColor; probe.remove();
      return { bg, segs: [...document.querySelectorAll('.odds .bar-odds .seg')].map(e => getComputedStyle(e).backgroundColor) };
    });
    const lum = (s: string) => { const [r, g, b] = s.match(/\d+/g)!.map(Number).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
    for (const s of c.segs) { const [a, b] = [lum(s), lum(c.bg)].sort((x, y) => y - x); expect((a + .05) / (b + .05), s).toBeGreaterThanOrEqual(3); }
    expect(new Set(c.segs).size).toBe(4);
    const on = ['bb', 'hbp', 'single', 'double', 'triple', 'hr'].reduce((n, k) => n + MATCHUP.probabilities[k], 0);
    const avg = MATCHUP.steps.filter((s: { outcome: string }) => !['k', 'oip'].includes(s.outcome.toLowerCase())).reduce((n: number, s: { neutral: number }) => n + s.neutral, 0);
    await expect(page.locator('.top3')).toHaveText(`On base ${Math.round(on * 100)}% · average matchup ${Math.round(avg * 100)}%`);
    await expect(page.locator('.odds .bar-odds')).toHaveAttribute('aria-label', /^Against .+ gets on base \d+% of the time; an average matchup, \d+%\. Most likely: /);
    expect(await fits(page, ['.odds .bar-odds', '.top3'])).toEqual([]);
    await page.screenshot({ path: `dist/e2e-shots/84a-matchup-${scheme}-${info.project.name}.png` });
  });
}
test('84A S3: the longest line stays on one line', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1' } });
  const swap = { ...MATCHUP, probabilities: { ...MATCHUP.probabilities, k: .005, oip: .005, bb: .98, hbp: .001, single: .003, double: .002, triple: .002, hr: .002 } };
  await context.route(/\/api\/matchup(\/random)?(\?|$)/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(swap) }));
  await duelTo(page, 'matchup');
  await expect(page.locator('.top3')).toContainText('On base 99%');
  const l = await page.locator('.top3').evaluate(e => { const s = getComputedStyle(e); return e.getBoundingClientRect().height / (parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.3); });
  expect(l).toBeLessThan(1.5);
});

test('84A S4: FINAL, the loser dimmed and the winner marked, plays behind All plays', async ({ context, page }, info) => {
  await serve(context, { storage: { pr_seen: '1', [`pr-watched-${LL_CODE}`]: '99' }, fixtures: { 'challenge-inning.json': 'challenge-inning-walkoff.json' } });
  await page.goto('/c/' + LL_CODE);
  const b = page.locator('pr-scoreboard');
  await expect(b.locator('.mid')).toContainText('FINAL');
  // the viewer (away, "You") lost; the challenger won. Found by the words on the board, not by position.
  const side = (won: boolean) => b.locator('.side').filter({ hasText: won ? /^(?!.*\byou\b)/is : /\byou\b/i });
  await expect(side(false).locator('.nm')).toHaveCSS('opacity', '0.7');
  await expect(side(true).locator('.nm')).toHaveCSS('opacity', '1');
  await expect(side(true).locator('.w')).toHaveText('W'); await expect(side(false).locator('.w')).toHaveCount(0);
  await expect(b).toContainText(/ won/);
  await expect(page.locator('details.all-plays')).toHaveCount(1);
  await expect(page.locator('.plays li').first()).toBeHidden();
  expect(await fits(page, ['pr-scoreboard', 'pr-deciding-play'])).toEqual([]);
  await page.locator('details.all-plays summary').click();
  await expect(page.locator('.plays li').first()).toBeVisible();
  await page.screenshot({ path: `dist/e2e-shots/84a-final-${info.project.name}.png` });
});
