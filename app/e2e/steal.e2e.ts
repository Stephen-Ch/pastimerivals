// Deeper calls: the steal card, SAFE and OUT, the jobs and the computer's moves fit every size, also with the longest names.
import { BrowserContext, expect, Page, test } from '@playwright/test';
import { fits } from './fits';
import { serve } from './harness';
import { MG_DRAFT } from '../src/app/manager-fixture';
import { SG_ANSWERS, SG_CALLS, SG_VIEW, sgView } from '../src/app/steal-fixture';

const SIZES: [number, number][] = [[320, 568], [390, 844], [568, 320], [844, 390], [820, 1180], [1180, 820]];
const btn = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** Long names of real players, in place of the recorded ones. */
const LONG: Record<string, string> = { 'Bob Hamelin': 'Christian Encarnacion-Strand', 'Corey Patterson': 'Jarrod Saltalamacchia', 'Nolan Arenado': 'Isiah Kiner-Falefa', 'Lance Parrish': 'Vladimir Guerrero Jr.',
  'Armando Benitez': 'Simeon Woods Richardson', 'Sam Hentges': 'Marc Rzepczynski', 'Ryan Webb': 'William VanLandingham', 'Kirby Yates': 'Christopher Sanchez', 'Harry Heilmann': 'Todd Hollandsworth', 'Jim Wynn': 'Doug Mientkiewicz', 'Jim Hearn': 'Kirk Dressendorfer' };
const long = (x: unknown) => Object.entries(LONG).reduce((s, [a, b]) => s.replaceAll(a, b), JSON.stringify(x));

/** The recorded steal game in place of the older one. */
async function game(context: BrowserContext, text: (x: unknown) => string = JSON.stringify) {
  const hn = await serve(context, { storage: { pr_seen: '1' } }), send = (x: unknown) => ({ contentType: 'application/json', body: text(x) });
  await context.route(/\/api\/challenges\/computer\/(start|call)$/, r => {
    const b = r.request().postDataJSON() as { token?: string }, k = b.token ? Number(b.token.slice(1)) + 1 : 0;
    return r.fulfill(send(k < SG_CALLS.length ? { token: 't' + k, call: SG_CALLS[k], view: sgView(k), key: null, saved: false } : { token: null, call: null, view: SG_VIEW, key: 'k'.repeat(43), saved: true }));
  });
  await context.route(new RegExp(`/api/challenges/${SG_VIEW.code}$`), r => r.fulfill(send(SG_VIEW)));
  await context.route(/\/api\/challenges\/draft$/, r => { const d = structuredClone(MG_DRAFT); d.benches[0][1].name = 'Christian Encarnacion-Strand'; d.bullpens[0][0].name = 'Simeon Woods Richardson'; return r.fulfill(send(d)); });
  return hn;
}

for (const [w, h] of SIZES) test(`steal card, SAFE and OUT, jobs and the computer's line fit ${w}x${h}`, async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'sets its own sizes');
  test.setTimeout(45_000);
  const hn = await game(context, long);
  await page.setViewportSize({ width: w, height: h });
  await page.goto('/c/new?vs=manager');
  for (let i = 0; i < 12; i++) {
    if (i >= 10) { await expect(page.locator('.job').first()).toBeVisible(); await fits(page, i === 10 ? 'bench-jobs' : 'pen-jobs'); }
    await page.locator('.offer').first().click();
  }
  await btn(page, 'Play ball').click();
  for (let k = 0; k < SG_CALLS.length; k++) {
    const c = SG_CALLS[k];
    await btn(page, /^(Skip to my next call|Make the call)$/).click();
    await expect(page.locator('.opt')).toHaveCount(c.options.length + (c.mustChange ? 0 : 1)); await fits(page, `call-${k}-${c.kind}`);
    if (k === 4) await expect(page.locator('.news')).toContainText('They bring in');
    await page.locator('.opt').nth(SG_ANSWERS[k] ? c.options.findIndex(o => o.slot === SG_ANSWERS[k]) + (c.mustChange ? 0 : 1) : 0).click();
    if (c.kind === 'steal') { await expect(page.locator('.steal')).toHaveText(/SAFE!|OUT!/); await page.waitForTimeout(800); await fits(page, `steal-${k}`); }
  }
  await btn(page, 'See the final').click(); await expect(page.getByRole('heading', { name: 'You lose 0-3' })).toBeVisible(); await fits(page, 'final', true);
  expect(hn.bad).toEqual([]);
});

for (const [w, h] of [[320, 568], [390, 844], [568, 320], [820, 1180]] as const) test(`a steal after a watched play stands over the ballpark ${w}x${h}`, async ({ context, page }, info) => {
  test.skip(info.project.name !== 'phone', 'sets its own sizes');
  test.setTimeout(45_000);
  const hn = await game(context, long);
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(c => localStorage.setItem('pr-watched-' + c, '6'), SG_VIEW.code);
  await page.goto('/c/' + SG_VIEW.code);
  await btn(page, 'Pitch').click(); await btn(page, 'Skip to result').click();
  await expect(page.getByText('Kiner-Falefa is going!')).toBeVisible({ timeout: 25_000 }); await expect(btn(page, 'Pitch')).toHaveCount(0); await fits(page, 'going');
  await btn(page, 'See the steal').click();
  await expect(page.locator('.stage .result-word.steal')).toContainText('SAFE!'); await expect(page.locator('.state')).toHaveAttribute('aria-label', /runner on second/);
  await page.waitForTimeout(800); await fits(page, 'safe'); await expect(btn(page, 'Pitch')).toBeEnabled();
  expect(hn.bad).toEqual([]);
});
