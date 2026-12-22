// Road to 9, 3A, 3B and 3C on the game screens: the choice, the draft for a friend, the invitation, the rematch and the score between two players.
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ChallengeFlow } from './challenge';
import { PitchScene } from './pitch-scene';
import { voice } from './audio';
import type { CGame, CMine, CView } from './challenge-api';
import { friendPicks, loadFriendDraft } from './friend';
import { MG_CALLS, MG_DRAFT, MG_VIEW, mgView } from './manager-fixture';
import { easternDay, todayWords } from './record';
import { vsFromSearch } from './app';

const CODE = 'FriendGame000000000001', NEW = 'FriendGame000000000002', PICKS = friendPicks(MG_DRAFT, Array(11).fill(0)), PLAN = [0, 0, 11];
const era = { dh: true, runnerOnSecond: true, season: 2021, batters: 9 };
const OPEN: CView = { code: CODE, status: 'open', you: 'visitor', creatorName: 'Steve', opponentName: null, expiresUtc: '2030-01-01T00:00:00Z', canClaim: true, rematchOf: null, yourPicks: null, game: null, vsCpu: false, deco: 3, mode: 'inning', era, creatorTeam: 'Erie Kingfishers', teamChoices: ['Reno Foxes'], drafted: true };
const played = (you: CView['you'], o: Partial<CView> = {}): CView => ({ ...MG_VIEW, code: CODE, vsCpu: false, you, opponentName: 'Pat', creatorTeam: 'Erie Kingfishers', opponentTeam: 'Reno Foxes', drafted: true, yourPicks: PICKS, yourPlan: PLAN, ...o });
const body13 = PICKS.map(s => ({ slot: s.slot, choices: [{ id: s.choices[0].id, year: s.choices[0].year }] }));

describe('road to 9, round 3: friend games on screen', () => {
  const realFetch = globalThis.fetch;
  let sent: { url: string; method: string; body: any }[], view: CView | null, mine: CMine[], fail: { status: number; body: unknown } | null, shared: string[], noCards: boolean;
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=t; path=/'; history.replaceState(null, '', '/c/new'); sent = []; view = null; mine = []; fail = null; shared = []; noCards = false;
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { text: string }) => { shared.push(d.text); } });
    globalThis.fetch = (async (u: string, init?: RequestInit) => {
      const url = String(u), method = init?.method ?? 'GET', ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.includes('/challenges/draft')) return noCards ? ok({}, 404) : ok(MG_DRAFT);
      if (url.includes('/api/me')) return ok({ nickname: 'Ace 1', choices: ['Ace 1'], teams: ['Erie Kingfishers'], day: '2026-12-22' });
      if (url.endsWith('/mine')) return ok(mine);
      if (method === 'POST' && fail && /rematch$|lock$|challenges$/.test(url)) return ok(fail.body, fail.status);
      if (url.endsWith('/lock')) return ok({ key: 'k'.repeat(43), view: played('opponent') });
      if (url.endsWith('/rematch') || (method === 'POST' && url.endsWith('/api/challenges'))) return ok({ code: NEW, key: 'k'.repeat(43) });
      if (url.includes('/api/challenges/' + CODE)) return ok(view);
      return ok([]);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); delete (navigator as any).share; history.replaceState(null, '', '/'); localStorage.clear(); sessionStorage.clear(); });
  async function mount(inputs: Record<string, unknown>) {
    const f = TestBed.createComponent(ChallengeFlow);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); await f.whenStable(); } };
    await settle();
    const el = f.nativeElement as HTMLElement, c = f.componentInstance as any;
    const button = (t: string | RegExp) => Array.from(el.querySelectorAll('button')).find(b => typeof t === 'string' ? b.textContent!.trim() === t : t.test(b.textContent!)) as HTMLButtonElement;
    const tap = async (t: string | RegExp) => { const b = button(t); expect(b, `button ${t}`).toBeTruthy(); b.click(); await settle(); };
    const choose = async (i: number, v: number) => { const s = el.querySelectorAll('select')[i]; s.value = String(v); s.dispatchEvent(new Event('change')); await settle(); };
    return { f, c, el, settle, button, tap, choose, text: () => el.textContent!.replace(/\s+/g, ' ') };
  }
  const post = (end: string) => sent.filter(s => s.method === 'POST' && s.url.endsWith(end));
  const eleven = async (m: Awaited<ReturnType<typeof mount>>) => { for (let i = 0; i < 11; i++) { (m.el.querySelector('.offer') as HTMLButtonElement).click(); await m.settle(); } };

  it('the choice: draft for three innings, or anyone for one', async () => {
    expect(vsFromSearch('?vs=invite')).toBe('invite'); expect(vsFromSearch('?vs=draft')).toBe('draft');
    const m = await mount({ startMode: 'invite' });
    expect(m.c.step()).toBe('friend'); await m.tap(/Pick anyone, 1 inning/);
    expect(m.c.step()).toBe('review'); expect(m.c.draftId()).toBeNull();
  });

  it('3A: eleven picks, no bench, a plan, and the link; the manager drafts are left alone', async () => {
    localStorage.setItem('pr_manager_draft_2', 'kept'); localStorage.setItem('pr_last_team_2', 'team');
    const m = await mount({ startMode: 'invite' });
    await m.tap(/Draft a team, 3 innings/);
    expect(m.text()).toContain('1 of 11'); expect(m.text()).not.toMatch(/Quick inning|last team/i); expect(m.el.querySelectorAll('.dots i').length).toBe(11);
    await eleven(m);
    expect(loadFriendDraft('new')!.taps.length).toBe(11);
    expect(m.text()).toContain('You bat last'); expect(m.text()).toContain('runner on second'); expect(m.text()).not.toMatch(/Bench|No re-entry/);   // Meadows 2021 is on this team
    expect(Array.from(m.el.querySelectorAll('select')).map(s => s.options.length)).toEqual([4, 4, 3]);
    await m.choose(1, 0); await m.choose(2, 11);
    await m.tap('Lock team and get link');
    const b = post('/api/challenges')[0].body;
    expect([b.mode, b.plan, b.team]).toEqual(['draft3', PLAN, 'Erie Kingfishers']); expect(b.picks).toEqual(body13);
    expect(m.c.step()).toBe('shared'); expect(loadFriendDraft('new')).toBeNull();
    await m.tap('Send to a friend'); expect(shared[0]).toContain('3 innings');
    expect([localStorage.getItem('pr_manager_draft_2'), localStorage.getItem('pr_last_team_2')]).toEqual(['kept', 'team']);
  });

  it('3A: the friend is told what it is, gets the cards of that game, bats first and can only pick again', async () => {
    view = OPEN;
    const m = await mount({ code: CODE });
    expect(m.text()).toContain('3-inning game'); expect(m.text()).toContain('one of three cards'); expect(m.text()).toContain('runner on second'); expect(m.button(/Same team/)).toBeUndefined();
    await m.tap('Draft your team');
    expect(sent.some(s => s.url.endsWith(`/draft?friend=${CODE}`))).toBe(true); expect(sent.some(s => s.url.endsWith('/picking'))).toBe(true);
    await eleven(m);
    expect(m.text()).toContain('You bat first'); expect(m.button('New draft')).toBeUndefined(); expect(m.button('Pick again')).toBeTruthy();
    await m.tap('Lock team and play');
    expect(post('/lock')[0].body.mode).toBe('draft3'); expect(post('/lock')[0].body.plan).toEqual([0, 10, 11]); expect(m.c.step()).toBe('play');
  });
  it('3A: the runner on second is promised only when the starter and the nine bats bring him, as the server decides', async () => {
    const m = await mount({ startMode: 'draft' }), d = m.el.querySelector('pr-draft')!, draft = m.f.debugElement.query(x => x.nativeElement === d).componentInstance as any;
    const years = (y: number, from: number, to: number, n = 13) => Array.from({ length: n }, (_, slot) => ({ slot, choices: [{ ...PICKS[0].choices[0], id: 'p' + slot, year: slot >= from && slot <= to ? y : 1950 }] }));
    draft.last.set(years(2022, 10, 12)); expect(draft.runner()).toBe(false);   // only a reliever is from 2022
    draft.last.set(years(2022, 9, 9)); expect(draft.runner()).toBe(true); draft.last.set(years(2019, 0, 12)); expect(draft.runner()).toBe(false);
    draft.last.set(years(2022, 10, 15, 16)); expect(draft.runner()).toBe(false);   // the manager game: bench and bullpen do not count either
  });
  it('3A: someone else took the game while you looked at the invitation: the draft says so instead of a dead end', async () => {
    view = OPEN; const m = await mount({ code: CODE });
    noCards = true; view = { ...OPEN, canClaim: false, opponentName: 'Pat', you: 'visitor' };
    await m.tap('Draft your team'); expect(m.c.step()).toBe('closed'); expect(m.text()).toContain('Someone already took this challenge.');
  });
  it('3A: Back from a new draft goes to the choice, and so does a reload', async () => {
    const m = await mount({ startMode: 'invite' }); await m.tap(/Draft a team, 3 innings/); expect(location.search).toBe('?vs=draft');
    await m.tap('‹ Back'); expect(m.c.step()).toBe('friend'); expect(location.search).toBe('?vs=invite');
  });
  it('3A: Back from the first card goes to the invitation, and the picks wait', async () => {
    view = OPEN;
    const m = await mount({ code: CODE });
    await m.tap('Draft your team'); (m.el.querySelector('.offer') as HTMLButtonElement).click(); await m.settle();
    await m.tap('‹ Back'); await m.tap('‹ Back'); expect(m.c.step()).toBe('intro');
  });

  it('3A: a planned change is said when the new man faces his first batter; a computer game keeps its own words', async () => {
    view = played('creator'); localStorage.setItem(`pr-watched-${CODE}`, '3');
    const m = await mount({ code: CODE });
    expect(m.c.step()).toBe('play'); expect(m.text()).toContain('Jason Motte now pitching.');
    m.c.view.set({ ...view, drafted: false }); await m.settle(); expect(m.text()).not.toContain('now pitching');
  });
  it('3A: the waiting screen lists the thirteen and the plan', async () => {
    view = { ...OPEN, you: 'creator', canClaim: false, yourPicks: PICKS, yourPlan: PLAN };
    const m = await mount({ code: CODE });
    expect(m.c.step()).toBe('waiting'); expect(m.el.querySelectorAll('.team li').length).toBe(13); expect(m.el.querySelector('main')!.textContent).toMatch(/innings 1 to 3:\s*Perez, Perez, \w+/);
  });

  it('3B: one tap from the final screen makes a rematch with the same thirteen and the same plan', async () => {
    view = played('opponent'); localStorage.setItem(`pr-watched-${CODE}`, '99');
    const m = await mount({ code: CODE });
    expect(m.c.step()).toBe('final'); await m.tap('Rematch, same team');
    const b = post('/rematch')[0].body; expect([b.mode, b.plan, b.team]).toEqual(['draft3', PLAN, 'Reno Foxes']); expect(b.picks).toEqual(body13); expect(m.c.step()).toBe('shared');
  });
  it('3B: New team drafts again for the rematch', async () => {
    view = played('creator'); localStorage.setItem(`pr-watched-${CODE}`, '99');
    const m = await mount({ code: CODE }); await m.tap('New team'); await eleven(m); await m.tap('Lock team and get link');
    expect(post('/rematch').length).toBe(1); expect(m.c.step()).toBe('shared');
  });
  it('3B: a second rematch points to Your games; a browser the game does not know gets a reason', async () => {
    view = played('creator'); localStorage.setItem(`pr-watched-${CODE}`, '99'); fail = { status: 409, body: { error: 'already' } };
    const m = await mount({ code: CODE }); await m.tap('Rematch, same team');
    expect(m.c.step()).toBe('closed'); await m.tap('Your games'); expect(m.c.step()).toBe('home');
    fail = { status: 404, body: {} };
    const n = await mount({ code: CODE }); await n.tap('Rematch, same team');
    expect(n.c.step()).toBe('final'); expect(n.text()).toContain('from the browser they played in');
  });
  it('3B: the rematch invitation plays the last team in one tap', async () => {
    view = { ...OPEN, lastTeam: { picks: PICKS, plan: PLAN } };
    const m = await mount({ code: CODE }); expect(m.button('Draft a new team')).toBeTruthy(); await m.tap('Same team as last time');
    const b = post('/lock')[0].body; expect([b.mode, b.plan, b.team]).toEqual(['draft3', PLAN, 'Reno Foxes']); expect(b.picks).toEqual(body13); expect(m.c.step()).toBe('play');
  });
  it('3B: shared words never say who won or who leads', async () => {
    for (const [you, drafted, want] of [['opponent', true, 'over 3 innings'], ['opponent', false, 'over one inning'], ['creator', true, 'Our game is in']] as const) {
      view = played(you, { drafted }); localStorage.setItem(`pr-watched-${CODE}`, '99'); shared = [];
      const m = await mount({ code: CODE }); await m.tap(/^\s*(Send the result|Share the game)/);
      expect(shared[0]).toContain(want); expect(shared[0]).not.toMatch(/\d-\d|won|lost|beat|lead/i);
    }
  });
  it('3B: the score between you two, on the final and in Your games; never for a visitor', async () => {
    const row = (code: string, o: Partial<CMine> = {}): CMine => ({ code, rival: 0, you: 'creator', creatorName: 'Steve', opponentName: 'Pat', createdUtc: '2026-12-22T10:00:00Z', status: 'resolved', vsCpu: false, mode: 'inning', stage: 'done', rematchSent: false, ...o });
    mine = [row(CODE), row('b'), row('c')]; localStorage.setItem('pr_friend_games', JSON.stringify([{ code: 'b', runs: [1, 0] }, { code: 'c', runs: [2, 5] }]));
    view = played('creator'); localStorage.setItem(`pr-watched-${CODE}`, '99');   // the recorded game: the challenger won 4-2
    const m = await mount({ code: CODE }); expect(m.el.querySelector('.series')!.textContent).toBe('You lead 2-1');
    const h = await mount({}); expect(h.text()).toContain('Won 4-2 · You lead 2-1 · Rematch?'); expect(h.c.friendWords(mine[2])).toBe('Lost 2-5 · You lead 2-1 · Rematch?');
    view = played('visitor'); const v = await mount({ code: CODE }); expect(v.el.querySelector('.series')).toBeNull();
  });
  it('a clash in a drafted game says another player stepped in', async () => {
    view = played('creator', { game: { ...MG_VIEW.game!, notes: ['Ty Cobb was picked by both sides; the friend used Al Kaline instead.'] } as CGame }); localStorage.setItem(`pr-watched-${CODE}`, '99');
    const m = await mount({ code: CODE }); expect(m.text()).toContain('so another player stepped in');
  });

  it('3C: the score in the headline is one piece', async () => {
    view = played('creator'); localStorage.setItem(`pr-watched-${CODE}`, '99');
    const m = await mount({ code: CODE }), h = m.el.querySelector('h1')!;
    expect(h.textContent).toBe('You win 4-2 on a walk-off'); expect(h.querySelector('.part')!.textContent).toBe('4-2'); expect(h.querySelectorAll('.part').length).toBe(1);
  });
  it('3C: an unfinished manager game is the first of Your games, and opens where it was', async () => {
    localStorage.setItem('pr_manager_game', JSON.stringify({ token: 't0', call: MG_CALLS[0], view: mgView(0), revealed: 2 }));
    const m = await mount({}), first = m.el.querySelector('.row-btn') as HTMLButtonElement;
    expect(first.textContent).toContain('You vs the Computer'); expect(first.textContent).toContain('Your turn');
    first.click(); await m.settle(); expect(m.c.step()).toBe('play'); expect(m.c.revealed()).toBe(2);
  });
  it('3C: after a call the held play is shown finished: nothing replays, nothing is said twice', async () => {
    localStorage.setItem('pr_manager_game', JSON.stringify({ token: 't0', call: MG_CALLS[0], view: mgView(0), revealed: MG_CALLS[0].beforePlay - 1 }));
    const m = await mount({ startMode: 'manager' }), ab = m.c.nextAtBat();
    m.c.scene.set({ ab, art: null, windup: null }); await m.settle(); m.c.sceneDone(); await m.settle();
    m.c.openCard(); await m.settle(); expect(m.el.querySelector('pr-pitch-scene')).toBeNull();
    const cue = vi.spyOn(m.c, 'onCue'), done = vi.spyOn(m.c, 'sceneDone');
    m.c.managerCall.set(null); m.c.view.set(MG_VIEW); m.c.cardOpen.set(false); await m.settle();
    await new Promise(r => setTimeout(r, 60)); await m.settle();
    expect((m.f.debugElement.query(By.directive(PitchScene)).componentInstance as any).finished, 'the last picture at once').toBe(true); expect(cue).not.toHaveBeenCalled(); expect(done).not.toHaveBeenCalled();
    expect(m.c.nextAtBat().index).toBe(MG_CALLS[0].beforePlay);
  });
});

describe('road to 9, 3C: words', () => {
  it("the button to today's game says how it went", () => {
    const r = (e: unknown) => ({ v: 1, wins: 0, losses: 0, ties: 0, best: 0, wonWith: {}, games: [], daily: { '2026-12-22': e } }) as any;
    expect(todayWords(r({ state: 'done', code: 'a', result: 'W', runs: [4, 2] }), '2026-12-22')).toBe('Today: won 4-2');
    expect(todayWords(r({ state: 'open', code: 'a' }), '2026-12-22')).toBe("Finish today's game"); expect(todayWords(r({ state: 'done', code: 'a', result: 'W', runs: [4, 2] }), '2026-12-23')).toBe("Today's game");
    expect(easternDay(new Date('2026-12-23T04:30:00Z'))).toBe('2026-12-22'); expect(easternDay(new Date('2026-07-01T04:30:00Z'))).toBe('2026-07-01');
  });
});
