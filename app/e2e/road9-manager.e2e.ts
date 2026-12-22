// Road to 9, 1A and 1B: the draft and the manager game in a real browser: fits every size, reload carries on, the ladder starts games.
import { expect, Page, test } from '@playwright/test';
import { serve } from './harness';
import { MG_ANSWERS, MG_CALLS, MG_VIEW } from '../src/app/manager-fixture';

const SIZES: [number, number][] = [[320, 568], [390, 844], [568, 320], [844, 390], [820, 1180], [1180, 820]];
const btn = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

/** Nothing scrolls (page or panel), nothing is cut off, every button is a real target and on screen. */
async function fits(page: Page, where: string, panelMayScroll = false) {
  await page.screenshot({ path: test.info().outputPath(where + '.png') });
  const m = await page.evaluate(() => {
    const d = document.documentElement, main = document.querySelector('main')!;
    const vis = Array.from(document.querySelectorAll<HTMLElement>('.game button, .game h1:not(.sr-only), .game h2, .opt *, .offer *')).filter(e => e.getClientRects().length);
    const name = (e: Element) => `${e.tagName}.${e.className} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
    return {
      page: Math.max(d.scrollHeight - innerHeight, d.scrollWidth - innerWidth), panel: main.scrollHeight - main.clientHeight, side: main.scrollWidth - main.clientWidth,
      small: vis.filter(e => e.tagName === 'BUTTON' && !e.matches('.small, .voice-btn') && e.getBoundingClientRect().height < 43.5).map(name),
      out: vis.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1; }).map(name),
      cut: vis.filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).textOverflow !== 'ellipsis').map(name),
    };
  });
  expect.soft(m.page, `${where}: page scroll`).toBeLessThanOrEqual(0); expect.soft(m.side, `${where}: sideways`).toBeLessThanOrEqual(0);
  if (!panelMayScroll) { expect.soft(m.panel, `${where}: panel scroll`).toBeLessThanOrEqual(0); expect.soft(m.out, `${where}: off screen`).toEqual([]); }
  expect.soft(m.small, `${where}: small buttons`).toEqual([]); expect.soft(m.cut, `${where}: cut words`).toEqual([]);
}

for (const [w, h] of SIZES) test(`draft, calls, play and final fit ${w}x${h}`, async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'sets its own sizes');
  test.setTimeout(90_000);
  const hn = await serve(context, { storage: { pr_seen: '1' } });
  await page.setViewportSize({ width: w, height: h });
  await page.goto('/');
  await btn(page, 'Manage a game').click();
  await expect(page.locator('.offer').first()).toBeVisible();
  await page.waitForTimeout(300);
  await fits(page, 'draft-1');
  for (let i = 0; i < 12; i++) {
    if (i === 4) await fits(page, 'draft-5');
    if (i === 10) await fits(page, 'draft-bench'); if (i === 11) await fits(page, 'draft-bullpen');
    await page.locator('.offer').nth(i % 3).click();
  }
  await expect(btn(page, 'Play ball')).toBeVisible(); await fits(page, 'draft-ready');
  await btn(page, 'Play ball').click(); await expect(btn(page, 'Pitch')).toBeEnabled(); await fits(page, 'play-start');
  for (let k = 0; k < MG_CALLS.length; k++) {
    await btn(page, 'Skip to my next call').click();
    const c = MG_CALLS[k], want = c.options.find(o => o.slot === MG_ANSWERS[k]) ?? c.keep;
    await expect(page.locator('.opt')).toHaveCount(c.options.length + 1); await fits(page, `call-${k + 1}-${c.kind}`);
    await page.locator('.opt', { hasText: want.player.name }).click();
    await expect(btn(page, 'Pitch')).toBeEnabled(); if (k < 2) await fits(page, `after-call-${k + 1}`);
  }
  await btn(page, 'Skip to final').click();
  await expect(page.getByRole('heading', { name: 'You win 4-2 on a walk-off' })).toBeVisible(); await fits(page, 'final', true);
  expect(new URL(page.url()).pathname).toBe('/c/' + MG_VIEW.code);
  expect(hn.bad).toEqual([]);
});

test('a reload at the second question carries on there; the last play is watched first, then the card', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  const hn = await serve(context, { storage: { pr_seen: '1' } });
  await page.goto('/c/new?vs=manager');
  await btn(page, 'Pick for me').click(); await btn(page, 'Play ball').click();
  await btn(page, 'Skip to my next call').click(); await page.locator('.opt').nth(1).click();
  await btn(page, 'Skip to my next call').click(); await expect(page.getByText('Who pitches this inning?')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Who pitches this inning?')).toBeVisible(); await expect(btn(page, 'Start a new game')).toBeVisible();
  await page.locator('.opt').first().click(); await expect(btn(page, 'Pitch')).toBeEnabled();
  expect(hn.requests.filter(r => r.endsWith('/computer/start')).length).toBe(1);
  await btn(page, 'Pitch').click();
  await expect(page.locator('.ll-held .result-word')).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('pr-call-card')).toHaveCount(0);
  expect(hn.bad).toEqual([]);
});

test('Next, Same team again and Easier each start a new manager game', async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'one run');
  const hn = await serve(context, { storage: { pr_seen: '1' } });
  let won = true;
  await page.route(`**/api/challenges/${MG_VIEW.code}`, r => r.fulfill({ json: won ? MG_VIEW : { ...MG_VIEW, game: { ...MG_VIEW.game, winner: 1 } } }));
  for (const [name, w] of [[/^Next: /, true], ['Same team again', false], ['Try an easier computer', false]] as const) {
    won = w;
    await page.goto('/c/' + MG_VIEW.code);
    await btn(page, /^Skip to final$|^Watch again$/).waitFor();   // the second visit opens on the final screen
    if (await btn(page, 'Skip to final').isVisible()) await btn(page, 'Skip to final').click();
    const before = hn.requests.filter(r => r.endsWith('/computer/start')).length;
    await btn(page, name).click();
    if (before) { await expect(page.getByText('You have a game you did not finish.')).toBeVisible(); await btn(page, name).click(); }   // the game started a moment ago is still open
    await expect(btn(page, 'Skip to my next call')).toBeVisible();
    expect(hn.requests.filter(r => r.endsWith('/computer/start')).length).toBe(before + 1);
    expect(page.url()).toContain('vs=manager');
  }
  expect(hn.bad).toEqual([]);
});
