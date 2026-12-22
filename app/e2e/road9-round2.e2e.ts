// Road to 9, round 2: the daily game, the record, the pictures and the wide screens in a real browser.
import { expect, Page, test } from '@playwright/test';
import { DAY, serve } from './harness';
import { MG_CALLS, MG_VIEW } from '../src/app/manager-fixture';

const SIZES: [number, number][] = [[320, 568], [390, 844], [568, 320], [844, 390], [820, 1180], [1180, 820]];
const btn = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(name + '.png') });
const finish = async (page: Page) => { for (let k = 0; k < MG_CALLS.length; k++) { await btn(page, 'Skip to my next call').click(); await page.locator('.opt').first().click(); await expect(btn(page, 'Pitch')).toBeEnabled(); } await btn(page, 'Skip to final').click(); };
const record = (over = {}) => JSON.stringify({ v: 1, wins: 12, losses: 7, ties: 1, best: 3, wonWith: { a: { name: 'Babe Ruth', wins: 5 }, b: { name: 'Christy Mathewson', wins: 4 }, c: { name: 'Grover Cleveland Alexander', wins: 3 } }, games: [],
  daily: { '2026-12-19': { state: 'done', code: null, result: 'L', runs: [1, 3] }, '2026-12-20': { state: 'done', code: null, result: 'W', runs: [4, 2] }, '2026-12-21': { state: 'done', code: null, result: 'W', runs: [6, 5] } }, ...over });

/** No page scroll, every button on screen and whole. */
async function fits(page: Page, where: string, mainScrolls = false) {
  await shot(page, where);
  const m = await page.evaluate(() => {
    const d = document.documentElement, main = document.querySelector('main'), b = Array.from(document.querySelectorAll<HTMLElement>('.game button')).filter(e => e.getClientRects().length);
    return { page: Math.max(d.scrollHeight - innerHeight, d.scrollWidth - innerWidth), main: main ? main.scrollHeight - main.clientHeight : 0,
      out: b.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1; }).map(e => e.textContent), cut: b.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent) };
  });
  expect.soft(m.page, `${where}: page scroll`).toBeLessThanOrEqual(0); expect.soft(m.cut, `${where}: cut`).toEqual([]);
  if (!mainScrolls) { expect.soft(m.main, `${where}: panel scroll`).toBeLessThanOrEqual(0); expect.soft(m.out, `${where}: off screen`).toEqual([]); }
}

for (const [w, h] of SIZES) test(`daily game, home and record fit ${w}x${h}`, async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'sets its own sizes'); test.setTimeout(60_000);
  const hn = await serve(context, { storage: { pr_seen: '1', pr_record: record() }, fixtures: { 'mine.json': 'mine-status.json' } });
  await page.setViewportSize({ width: w, height: h }); await page.goto('/');
  await expect(page.locator('.pcard img').first()).toBeVisible(); await fits(page, 'duel-home');
  await btn(page, "Today's game").click(); await expect(page.locator('.offer').first()).toBeVisible(); await fits(page, 'daily-draft');
  await btn(page, 'Pick for me').click(); await fits(page, 'daily-team'); await btn(page, 'Play ball').click(); await finish(page);
  await expect(page.getByText("Today's game, Dec 22. 4 days in a row.")).toBeVisible(); await expect(page.getByLabel('Player of the game')).toContainText('George Hendrick'); await fits(page, 'daily-final', true);
  const share = await btn(page, 'Share result').boundingBox(), board = await page.locator('pr-scoreboard').boundingBox();
  expect(share!.y + share!.height).toBeLessThanOrEqual(h); expect(board!.y).toBeGreaterThanOrEqual(0);
  await page.goto('/c/new?vs=daily'); await expect(page.getByText('You won 4-2')).toBeVisible(); await fits(page, 'daily-done');
  await page.goto('/c/new'); await expect(btn(page, 'Today: won 4-2')).toBeVisible(); await expect(page.locator('.row-btn').first()).toBeVisible(); await fits(page, 'll-home');
  await btn(page, /Record 13-7-1/).click(); await expect(page.getByRole('heading', { name: 'Your record' })).toBeVisible(); await fits(page, 'record', h < 400);
  expect(hn.requests.filter(r => r.endsWith('draft?daily=true')).length).toBe(1); expect(hn.bad).toEqual([]);
});

test('drop the ordinary game for today\'s, reload in the middle, and one try counts once', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  const hn = await serve(context, { storage: { pr_seen: '1' } });
  await page.goto('/c/new?vs=manager'); await btn(page, 'Pick for me').click(); await btn(page, 'Play ball').click(); await expect(btn(page, 'Pitch')).toBeEnabled();
  await page.goto('/c/new?vs=daily'); await fits(page, 'daily-ask'); await btn(page, "Drop it, play today's").click();
  await btn(page, 'Pick for me').click(); await btn(page, 'Play ball').click(); await btn(page, 'Skip to my next call').click(); await expect(page.locator('.opt').first()).toBeVisible(); await page.reload();
  await btn(page, 'Start a new game').click(); await fits(page, 'daily-drop', true); await page.locator('.opt').first().click(); await expect(btn(page, 'Pitch')).toBeEnabled();
  for (let k = 1; k < MG_CALLS.length; k++) { await btn(page, 'Skip to my next call').click(); await page.locator('.opt').first().click(); await expect(btn(page, 'Pitch')).toBeEnabled(); }
  await page.reload(); await btn(page, 'Skip to final').click(); await expect(page.getByText("Today's game, Dec 22.")).toBeVisible(); await expect(page.locator('.open-game')).toHaveCount(0);
  await page.reload(); await btn(page, 'Watch again').click(); await btn(page, 'Skip to final').click();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('pr_record')))!)).toMatchObject({ wins: 1, daily: { [DAY]: { state: 'done', result: 'W' } } }); expect(hn.bad).toEqual([]);
});

test('pictures: search rows, famous seasons, the lineup, the drafted team, the call card and the hero', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  const hn = await serve(context, { storage: { pr_seen: '1' } });
  const drawn = async (where: string, sel: string, n: number) => { await expect(page.locator(sel).first(), where).toBeVisible(); await expect.poll(() => page.locator(sel).evaluateAll(l => (l as HTMLImageElement[]).filter(i => i.complete && i.naturalWidth > 0).length), { message: where }).toBeGreaterThanOrEqual(n); await shot(page, where); };
  await page.goto('/c/new?vs=cpu'); await page.locator('.lineup .row-btn').first().click(); await drawn('famous', '.legends pr-face img', 3);
  await expect(page.getByRole('searchbox', { name: 'Search for Your pitcher' })).toBeVisible(); await page.getByRole('searchbox').fill('jo'); await drawn('search', '.found pr-face img', 2);
  await page.goto('/c/new?vs=manager'); await btn(page, 'Pick for me').click(); await drawn('team', '.roster pr-face img', 10);
  await btn(page, 'Play ball').click(); await btn(page, 'Skip to my next call').click(); await drawn('call', '.opt pr-face img', 2); await page.goto('/c/' + MG_VIEW.code);
  await btn(page, 'Skip to final').click(); await drawn('hero', 'pr-hero-card pr-face img', 1); expect(hn.bad).toEqual([]);
});

for (const [w, h] of [[820, 1180], [1180, 820]] as const) test(`wide screens are used at ${w}x${h}`, async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'sets its own sizes');
  await serve(context, { storage: { pr_seen: '1' } }); await page.setViewportSize({ width: w, height: h });
  /** How far the real content reaches, side to side: cards, rows and tables, never the boxes around them. */
  const used = async (where: string, sel: string) => { await expect(page.locator(sel).first()).toBeVisible(); const px = await page.locator(sel).evaluateAll(l => { const r = l.map(e => e.getBoundingClientRect()).filter(x => x.width); return Math.max(...r.map(x => x.right)) - Math.min(...r.map(x => x.left)); }); expect.soft(px, where).toBeGreaterThanOrEqual(.7 * Math.min(w, 932)); };
  await page.goto('/'); await used('home', '.pcard'); await btn(page, 'Manage a game').click(); await used('draft', '.offer'); await btn(page, 'Pick for me').click(); await used('team', '.roster li');
  await btn(page, 'Play ball').click(); await btn(page, 'Skip to my next call').click(); await used('call', '.opt'); await page.goto('/c/' + MG_VIEW.code); await btn(page, 'Skip to final').click(); await used('final', '.hero, .linescore'); await used('final buttons', '.actions button');
});

test('men on base are drawn in the field view, and only on their way: the same frame with and without them', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  const i = MG_VIEW.game!.atBats.findIndex(a => a.outcome === 'double' && a.basesBefore!.some(Boolean)); expect(i).toBeGreaterThan(-1);
  await serve(context, { storage: { pr_seen: '1', ['pr-watched-' + MG_VIEW.code]: String(i) } });
  await page.goto('/c/' + MG_VIEW.code); await btn(page, 'Pitch').click();
  await page.locator('pr-ballpark-view canvas').waitFor({ timeout: 25_000 }); await expect(page.locator('.ll-held')).toBeVisible({ timeout: 20_000 });
  // The dev build's own component, so the very same moment can be drawn twice.
  const n = await page.evaluate(() => {
    const el = document.querySelector('pr-ballpark-view')!, c = (window as any).ng.getComponent(el), cv = el.querySelector('canvas')!, len = c.play().len, men = c.runners;
    const px = (t: number, who: unknown) => { c.runners = who; c.draw(t); return cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data; };
    return [.5, .7].map(f => { const a = px(len * f, men), b = px(len * f, () => null); let k = 0; for (let j = 0; j < a.length; j += 4) if (a[j] !== b[j] || a[j + 1] !== b[j + 1] || a[j + 2] !== b[j + 2]) k++; c.runners = men; c.draw(len * f); return k; });
  });
  await page.locator('pr-ballpark-view').screenshot({ path: info.outputPath('men.png') });
  expect(Math.min(...n)).toBeGreaterThan(1000);
});
