// Road to 9, round 3: drafted friend games, the rematch, the score between two players, and the fixes, in a real browser.
import { BrowserContext, expect, Page, test } from '@playwright/test';
import { LL_CODE, ORIGIN, serve } from './harness';
import { FG_CODE, FG_PICKS, FG_PLAN, FG_VIEW } from './friend-fixture';
import { MG_CALLS, MG_VIEW, mgView } from '../src/app/manager-fixture';

const SIZES: [number, number][] = [[320, 568], [390, 844], [568, 320], [844, 390], [820, 1180], [1180, 820]];
const btn = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(name + '.png') });
/** No page scroll, every button outside the scrolling part whole and on screen, no button text cut. */
async function fits(page: Page, where: string) {
  await shot(page, where);
  const m = await page.evaluate(() => {
    const d = document.documentElement, b = Array.from(document.querySelectorAll<HTMLElement>('.game button, .game select')).filter(e => e.getClientRects().length && !e.closest('main'));
    const all = Array.from(document.querySelectorAll<HTMLElement>('.game button')).filter(e => e.getClientRects().length);
    return { page: Math.max(d.scrollHeight - innerHeight, d.scrollWidth - innerWidth), out: b.filter(e => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1; }).map(e => e.textContent), cut: all.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent) };
  });
  expect(m, where).toEqual({ page: m.page <= 0 ? m.page : 0, out: [], cut: [] });
}
/** The part is whole inside the visible part of the page's main area. */
const whole = (page: Page, sel: string) => page.evaluate(s => {
  const e = document.querySelector(s)!.getBoundingClientRect(), m = document.querySelector('main')!.getBoundingClientRect(), bar = document.querySelector('pr-feedback')?.getBoundingClientRect();
  return e.top >= m.top - 1 && e.bottom <= Math.min(m.bottom, bar && bar.height ? bar.top : Infinity) + 1;
}, sel);
const ME = { 'me.json': 'me-teams.json' };   // names and team names, as the server always sends them
const once = async (page: Page) => test.skip(test.info().project.name !== 'phone', 'one browser is enough; the sizes are set in the test');
const eleven = async (page: Page) => { for (let i = 0; i < 11; i++) { await expect(page.locator('.vs-line').first()).toHaveText(`${i + 1} of 11`); await page.locator('.offer').first().click(); } };
/** Extra answers in front of the harness: the friend game as this browser may see it, and what it sends. */
async function friendApi(context: BrowserContext, view: object, mine: object[] = []) {
  const sent: { path: string; body: any }[] = [];
  await context.route(u => u.origin === ORIGIN && /^\/api\/challenges(\/mine|\/Friend[^/]*(\/(lock|rematch|picking|told|sent))?)?$/.test(u.pathname), async route => {
    const path = new URL(route.request().url()).pathname, json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (route.request().method() === 'POST') sent.push({ path, body: route.request().postDataJSON() });
    if (path.endsWith('/mine')) return json(mine);
    if (path.endsWith('/lock')) return json({ key: 'k'.repeat(43), view: { ...FG_VIEW, you: 'opponent' } });
    if (path.endsWith('/rematch') || path === '/api/challenges') return json({ code: 'FriendGame000000000009', key: 'k'.repeat(43) });
    if (/\/(picking|told|sent)$/.test(path)) return route.fulfill({ status: 204 });
    return json(view);
  });
  return sent;
}
const open = { ...FG_VIEW, status: 'open', you: 'visitor', canClaim: true, game: null, yourPicks: null, yourPlan: null, opponentName: null, opponentTeam: null, teamChoices: ['Reno Foxes'] };

for (const [w, h] of SIZES) test(`3A fits ${w}x${h}: choice, draft, bullpen, team and plan, invitation, waiting`, async ({ context, page }) => {
  await once(page); await page.setViewportSize({ width: w, height: h });
  await serve(context, { storage: { pr_seen: '1' } });
  await page.goto('/c/new?vs=invite'); await fits(page, 'choice'); expect(await whole(page, '.kind:last-child')).toBe(true);
  await btn(page, /Draft a team, 3 innings/).click(); await page.locator('.offer').first().waitFor(); await fits(page, 'draft');
  for (let i = 0; i < 10; i++) await page.locator('.offer').first().click();
  await expect(page.getByRole('heading', { name: 'Pick your bullpen' })).toBeVisible(); await fits(page, 'bullpen');
  await page.locator('.offer').first().click(); await fits(page, 'team'); expect(await whole(page, '.plan')).toBe(true);
  await friendApi(context, open); await page.goto(`/c/${FG_CODE}`); await fits(page, 'invitation');
});

test('3A: a drafted team and its plan are sent as chosen; a reload in the middle keeps the picks', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1' }, fixtures: ME }); const sent = await friendApi(context, open);
  await page.goto('/c/new?vs=invite'); await btn(page, /Draft a team, 3 innings/).click();
  await page.locator('.offer').first().click(); await page.locator('.offer').first().click(); await expect(page.locator('.vs-line').first()).toHaveText('3 of 11'); await page.reload();
  await expect(page.locator('.vs-line').first()).toHaveText('3 of 11');
  for (let i = 2; i < 11; i++) await page.locator('.offer').first().click();
  const s = page.locator('.plan select'); await s.nth(1).selectOption('0'); await s.nth(0).selectOption('12');
  await expect(s.nth(1)).toHaveValue('0'); await expect(s.nth(2).locator('option')).toHaveCount(3);
  await btn(page, 'Lock team and get link').click(); await expect(page.getByRole('heading', { name: 'Your challenge is ready' })).toBeVisible();
  const b = sent.find(x => x.path === '/api/challenges')!.body; expect([b.mode, b.plan, b.picks.length]).toEqual(['draft3', [12, 0, 11], 13]);
});

test('3B: the invited friend with a last team plays in one tap', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1' }, fixtures: ME }); const sent = await friendApi(context, { ...open, lastTeam: { picks: FG_PICKS, plan: FG_PLAN } });
  await page.goto(`/c/${FG_CODE}`); await btn(page, 'Same team as last time').click(); await expect(btn(page, 'Pitch')).toBeEnabled();
  expect(sent.find(x => x.path.endsWith('/lock'))!.body.plan).toEqual(FG_PLAN);
});

// Three games between two browsers; the recorded one (4-2 for the challenger) is opened here, the other two were seen before.
for (const [who, line, row] of [['creator', 'You lead 2-1', 'Won 4-2 · You lead 2-1 · Rematch?'], ['opponent', 'They lead 2-1', 'Lost 2-4 · They lead 2-1 · Rematch?']] as const)
  test(`3B: the score between two players, as the ${who} sees it; an unseen game says nothing`, async ({ context, page }) => {
    const mine = [FG_CODE, 'FriendGame0000000000g2', 'FriendGame0000000000g3', 'FriendGame0000000000g4'].map((code, i) => ({ code, you: who, creatorName: 'Steve', opponentName: 'Pat', creatorTeam: 'Hopkinsville Kingfishers', opponentTeam: 'Hopkinsville Lightkeepers', createdUtc: `2026-12-22T1${9 - i}:00:00Z`, status: 'resolved', vsCpu: false, mode: 'inning', stage: i === 3 ? 'result' : 'done', rematchSent: false, rival: 0 }));
    const a = who === 'creator';
    await serve(context, { storage: { pr_seen: '1', pr_friend_games: JSON.stringify([{ code: mine[1].code, runs: a ? [1, 0] : [0, 1] }, { code: mine[2].code, runs: a ? [0, 3] : [3, 0] }]) }, fixtures: ME });
    const sent = await friendApi(context, { ...FG_VIEW, you: who }, mine);
    await page.goto(`/c/${FG_CODE}`); await btn(page, 'Skip to final').click();
    await expect(page.locator('.series')).toHaveText(line); await shot(page, 'final');
    await btn(page, 'Rematch, same team').click(); await expect(page.getByRole('heading', { name: 'Your challenge is ready' })).toBeVisible();
    const b = sent.find(x => x.path.endsWith('/rematch'))!.body; expect([b.plan, b.picks.length]).toEqual([FG_PLAN, 13]);
    await page.goto('/c/new'); await expect(page.locator('.row-btn').first()).toContainText('Played! See who won'); await expect(page.locator('.row-btn').first()).not.toContainText(/\d-\d/);
    for (let i = 0; i < 4 && !(await page.getByText(row).count()); i++) await btn(page, 'Older ›').click();
    await expect(page.getByText(row)).toBeVisible(); await shot(page, 'games');
    const cut = await page.locator('.st').evaluateAll(l => l.filter(e => e.scrollHeight > e.clientHeight + 1).length); expect(cut, 'words cut on a row').toBe(0);
  });

for (const [w, h] of SIZES) test(`3C: the final screen shows the big play whole at ${w}x${h}, with the question about the game`, async ({ context, page }) => {
  await once(page); await page.setViewportSize({ width: w, height: h });
  await serve(context, { storage: { pr_seen: '1', 'pr-watched-x': '1', pr_friend_games: JSON.stringify([{ code: 'g2', runs: [1, 0] }]) } });
  await friendApi(context, { ...FG_VIEW, you: 'creator' }, [FG_CODE, 'g2'].map(code => ({ code, you: 'creator', creatorName: 'S', opponentName: 'P', createdUtc: '2026-12-22T10:00:00Z', status: 'resolved', vsCpu: false, mode: 'inning', stage: 'done', rematchSent: false, rival: 0 })));
  await page.goto(`/c/${FG_CODE}`); await btn(page, 'Skip to final').click(); await expect(page.locator('.series')).toBeVisible();
  await fits(page, 'final'); expect(await whole(page, '.dp'), 'big play').toBe(true);
  const lines = await page.locator('h1 .part').evaluate(e => e.getClientRects().length); expect(lines, 'the score in one piece').toBe(1);
});

test('3C: after a call the last picture stays: nothing replays behind the new hitter, and the stands are there', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1', pr_manager_game: JSON.stringify({ token: 't0', call: MG_CALLS[0], view: mgView(0), revealed: MG_CALLS[0].beforePlay - 1 }) } });
  await page.goto('/c/new?vs=manager'); await btn(page, 'Pitch').click(); await btn(page, 'Skip to result').click();
  await expect(btn(page, 'Make the call')).toBeVisible(); await btn(page, 'Make the call').click(); await page.locator('.opt').nth(1).click();
  await expect(btn(page, 'Pitch')).toBeEnabled(); await expect(page.locator('pr-pitch-scene .stage[data-held="1"]')).toBeVisible();
  const picture = () => page.locator('pr-pitch-scene .stage').screenshot(); await page.waitForTimeout(700);
  const a = await picture(); await page.waitForTimeout(1200); const b = await picture(); await shot(page, 'after-call');
  expect(a.equals(b), 'a still picture').toBe(true); await expect(page.locator('pr-pitch-scene .stage')).not.toHaveAttribute('data-cue', /.+/);
});

test("3C: the unfinished game is first in Your games, and the home button says how today's game went", async ({ context, page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T18:00:00Z'));
  await serve(context, { storage: { pr_seen: '1', pr_manager_game: JSON.stringify({ token: 't0', call: MG_CALLS[0], view: mgView(0), revealed: 1 }),
    pr_record: JSON.stringify({ v: 1, wins: 1, losses: 0, ties: 0, best: 0, wonWith: {}, games: [], daily: { '2026-12-22': { state: 'done', code: MG_VIEW.code, result: 'W', runs: [4, 2] } } }) }, fixtures: { 'mine.json': 'mine-status.json' } });
  await page.goto('/'); await expect(btn(page, 'Today: won 4-2')).toBeVisible(); await fits(page, 'home');
  await page.goto('/c/new'); await expect(page.locator('.row-btn').first()).toContainText('Your turn'); await shot(page, 'games');
  await page.locator('.row-btn').first().click(); await expect(btn(page, 'Pitch')).toBeEnabled();
});
test('a one-inning friend game keeps its own final screen', async ({ context, page }) => {
  await serve(context, { storage: { pr_seen: '1' }, fixtures: { 'challenge-inning.json': 'challenge-inning-friend.json' } }); await page.goto(`/c/${LL_CODE}`); await btn(page, 'Skip to final').click();
  await expect(btn(page, 'Rematch')).toBeVisible(); await expect(btn(page, 'Rematch, same team')).toHaveCount(0);
});
