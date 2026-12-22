// Road to 9, 2A, 2B and 2D: the daily game, the record and the player of the game on screen.
import { TestBed } from '@angular/core/testing';
import { ChallengeFlow } from './challenge';
import { vsFromSearch } from './app';
import { voice } from './audio';
import { CView, ManagerReply } from './challenge-api';
import { keepDraft, loadDraft, loadGame, loadTeam16 } from './manager';
import { MG_ANSWERS, MG_CALLS, MG_DRAFT, MG_VIEW, mgView } from './manager-fixture';
import { finishGame, loadRecord, openDay, startGame } from './record';

const D = '2026-12-22';
describe('road to 9, 2A and 2B: on screen', () => {
  const realFetch = globalThis.fetch;
  let day = D, next = 0, sent: { url: string; body: any }[] = [], asked: string[] = [], shared: string[] = [], fail: { status: number; body: unknown } | null = null, limit = false;
  const reply = (k: number, d: string | null): ManagerReply => k < MG_CALLS.length ? { token: 't' + k, call: MG_CALLS[k], view: mgView(k), key: null, saved: false, day: d }
    : { token: null, call: null, view: MG_VIEW, key: limit ? null : 'k'.repeat(43), saved: !limit, day: d };
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=t; path=/'; history.replaceState(null, '', '/c/new?vs=daily');
    day = D; next = 0; sent = []; asked = []; shared = []; fail = null; limit = false; let gameDay: string | null = null;
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (x: { text: string; url: string }) => { shared.push(`${x.text} ${x.url}`); } });
    globalThis.fetch = (async (u: string, init?: RequestInit) => {
      const url = String(u), ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status }); asked.push(url);
      if (url.includes('/challenges/draft')) return ok(url.includes('daily=true') ? { ...MG_DRAFT, day } : MG_DRAFT);
      if (url.includes('/api/me')) return ok({ nickname: 'Ace 1', choices: ['Ace 1'], teams: ['Erie Kingfishers'], day });
      if (url.includes('/computer/')) {
        sent.push({ url, body: JSON.parse(String(init?.body)) });
        if (fail) { const x = fail; fail = null; return ok(x.body, x.status); }
        if (url.endsWith('/start')) { next = 0; gameDay = sent.at(-1)!.body.day ?? null; } else next++;
        return ok(reply(next, gameDay));
      }
      if (url.includes('/api/challenges/' + MG_VIEW.code)) return ok(MG_VIEW);
      return ok([]);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (navigator as any).share; history.replaceState(null, '', '/'); localStorage.clear(); });

  async function mount(inputs: Record<string, unknown> = { startMode: 'daily' }) {
    const f = TestBed.createComponent(ChallengeFlow);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); await f.whenStable(); } };
    await settle();
    const el = f.nativeElement as HTMLElement, c = f.componentInstance as any;
    const button = (t: string | RegExp) => Array.from(el.querySelectorAll('button')).find(b => typeof t === 'string' ? b.textContent!.trim() === t : t.test(b.textContent!)) as HTMLButtonElement;
    const tap = async (t: string | RegExp) => { const b = button(t); expect(b, `button ${t}`).toBeTruthy(); b.click(); await settle(); };
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    const start = async () => { await tap('Pick for me'); await tap('Play ball'); };
    const answers = async (n = MG_CALLS.length) => { while (c.managerCall() && n-- > 0) { await tap(/^Skip to/); await c.answerCall(MG_ANSWERS[c.managerCall().number]); await settle(); } };
    const finish = async () => { await answers(); await tap('Skip to final'); };
    return { f, c, el, settle, button, tap, text, start, answers, finish };
  }

  it('opens at ?vs=daily', () => expect(vsFromSearch('?vs=daily')).toBe('daily'));

  it('drafts the day\'s cards, sends the day and no level, and ends with the result, the date and Share', async () => {
    const m = await mount(); expect(asked.some(u => u.endsWith('/draft?daily=true'))).toBe(true); expect(m.text()).toContain('Same players and same opponent for everyone'); expect(m.button('Quick inning ›')).toBeFalsy(); expect(m.button('Use your last team')).toBeFalsy();
    await m.start(); expect(sent[0].body.day).toBe(D); expect(sent[0].body.level).toBeUndefined(); expect(openDay(loadRecord(), D)!.state).toBe('open');
    await m.finish(); expect(m.c.step()).toBe('final'); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'done', result: 'W', runs: [4, 2] });
    expect(m.text()).toContain("Today's game, Dec 22."); expect(m.text()).toContain('Next one at midnight Eastern');
    for (const b of [/^\s*Next: /, 'New team', 'Same team again', 'Try an easier computer']) expect(m.button(b), String(b)).toBeFalsy();
    await m.tap('Share result'); expect(shared[0]).toMatch(/Dec 22: I won 4-2\. .*\/c\/new\?vs=daily$/); expect(shared[0]).not.toContain('Hendrick');
    expect(localStorage.getItem('pr_cpu_level')).toBeNull(); expect(loadTeam16()).toBeNull(); expect(loadRecord().best).toBe(0);
  });
  it('played today: the result, no second try; tomorrow there is a new one', async () => {
    startGame('a', D); finishGame({ ...MG_VIEW, code: 'a' }, true);
    const m = await mount(); expect(m.c.step()).toBe('daily'); expect(m.text()).toContain('You won 4-2'); expect(m.button('Share result')).toBeTruthy(); m.f.destroy();
    day = '2026-12-23'; const n = await mount(); expect(n.c.step()).toBe('draft');
  });
  it('reload in the middle, or after the last answer, still ends with one counted daily game', async () => {
    const m = await mount(); await m.start(); await m.answers(2); m.f.destroy();
    const n = await mount(); expect(n.c.step()).toBe('play'); expect(n.c.managerCall().number).toBe(2); await n.answers(); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'saved', code: MG_VIEW.code }); n.f.destroy();
    const o = await mount(); expect(o.c.view().code).toBe(MG_VIEW.code); await o.tap('Skip to final'); expect(o.text()).toContain("Today's game, Dec 22."); expect(openDay(loadRecord(), D)!.state).toBe('done'); expect(loadRecord().wins).toBe(1);
    await o.tap('Watch again'); await o.tap('Skip to final'); expect(loadRecord().wins).toBe(1);
  });
  it('leaving while the last answer is on its way keeps the day', async () => {
    const m = await mount(); await m.start(); await m.answers(MG_CALLS.length - 1); await m.tap(/^Skip to/); const p = m.c.answerCall(0); m.f.destroy(); await p; expect(openDay(loadRecord(), D)!.state).toBe('saved');
  });
  it('an ordinary game open: Today\'s game asks first; Carry on returns to it, Drop it goes to the day\'s draft', async () => {
    const m = await mount({ startMode: 'manager' }); await m.start(); m.f.destroy();
    const n = await mount(); expect(n.c.step()).toBe('daily'); expect(n.text()).toContain('another game you did not finish'); await n.tap('Carry on with it'); expect(n.c.step()).toBe('play'); expect(n.c.day()).toBeNull(); n.f.destroy();
    const o = await mount(); await o.tap("Drop it, play today's"); expect(o.c.step()).toBe('draft'); expect(loadGame()).toBeNull(); await o.start(); expect(sent.at(-1)!.body.day).toBe(D);
  });
  it('a daily game open: Manage a game carries on with it; dropping it asks twice and gives the day up', async () => {
    const m = await mount(); await m.start(); m.f.destroy();
    const n = await mount({ startMode: 'manager' }); expect(n.c.day()).toBe(D); await n.tap('Start a new game'); expect(n.c.step()).toBe('play'); expect(n.text()).toContain("Drop today's game?"); expect(openDay(loadRecord(), D)!.state).toBe('open');
    await n.tap(/Drop today's game/); expect(n.c.step()).toBe('draft'); expect(n.c.day()).toBeNull(); expect(openDay(loadRecord(), D)!.state).toBe('lost'); n.f.destroy();
    const o = await mount(); expect(o.c.step()).toBe('daily'); expect(o.text()).toContain('One try a day'); expect(o.button('Share result')).toBeFalsy();
  });
  it('the two drafts are kept apart, and yesterday\'s half draft is not carried over', async () => {
    keepDraft({ offer: MG_DRAFT, taps: [1, 2] }); const m = await mount(); expect(m.text()).toContain('1 of 12'); (m.el.querySelectorAll('.offer')[1] as HTMLButtonElement).click(); await m.settle(); m.f.destroy();
    expect(loadDraft()!.taps).toEqual([1, 2]); expect(loadDraft(D)!.taps).toEqual([1]);
    const n = await mount(); expect(n.text()).toContain('2 of 12'); n.f.destroy(); day = '2026-12-23'; const o = await mount(); expect(o.text()).toContain('1 of 12'); expect(loadDraft()!.taps).toEqual([1, 2]);
  });
  it('changed cards: a new draft with a word about it; a game that ran out gives the day back', async () => {
    const m = await mount(); fail = { status: 409, body: { error: 'daily_changed' } }; await m.start(); expect(m.c.step()).toBe('draft'); expect(m.text()).toContain('1 of 12'); expect(m.text()).toContain("Today's cards changed. Draft again."); expect(openDay(loadRecord(), D)).toBeNull();
    await m.start(); await m.tap(/^Skip to/); fail = { status: 409, body: { error: 'over' } }; await m.c.answerCall(0); await m.settle(); expect(openDay(loadRecord(), D)).toBeNull(); expect(m.c.step()).toBe('draft');
  });
  it('yesterday\'s game ran out: on to today\'s cards, sent with today\'s date; or to today\'s result, with the reason', async () => {
    const m = await mount(); await m.start(); m.f.destroy(); day = '2026-12-23';
    const n = await mount(); expect(n.c.day()).toBe(D); fail = { status: 409, body: { error: 'over' } }; await n.c.answerCall(0); await n.settle(); expect(n.text()).toContain('could not be carried on'); expect(n.text()).toContain('Dec 23'); await n.start(); expect(sent.at(-1)!.body.day).toBe('2026-12-23'); n.f.destroy(); localStorage.clear();
    day = D; const o = await mount(); await o.start(); o.f.destroy(); day = '2026-12-23'; startGame('z', day); finishGame({ ...MG_VIEW, code: 'z' }, true);
    const p = await mount(); fail = { status: 409, body: { error: 'over' } }; await p.c.answerCall(0); await p.settle(); expect(p.c.step()).toBe('daily'); expect(p.text()).toContain('You won 4-2'); expect(p.text()).toContain('could not be carried on');
  });
  it('midnight between the date and the cards: starts over with the new day', async () => {
    const f = globalThis.fetch; let first = true; globalThis.fetch = (async (u: string, i?: RequestInit) => { if (String(u).includes('daily=true') && first) { first = false; day = '2026-12-23'; } return f(u, i); }) as typeof fetch;
    const m = await mount(); await m.settle(); expect(m.text()).toContain('1 of 12'); expect(m.text()).toContain('Dec 23'); await m.start(); expect(sent.at(-1)!.body.day).toBe('2026-12-23');
  });
  it('yesterday\'s game finished after midnight says today\'s is ready', async () => {
    const m = await mount(); await m.start(); await m.answers(); day = '2026-12-23'; await m.tap('Skip to final'); await m.settle(); expect(m.text()).toContain("Daily game, Dec 22. Today's game is ready."); await m.tap("Play today's"); expect(m.c.step()).toBe('draft'); expect(m.c.day()).toBe('2026-12-23');
  });
  it('storage blocked: the game plays and its result can still be shared', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('no'); }); const m = await mount(); await m.start(); await m.finish(); await m.tap('Share result'); expect(shared[0]).toContain('Dec 22: I won 4-2.');
  });
  it('over the limit of saved games: still counted and shown, without an address', async () => {
    limit = true; const m = await mount(); await m.start(); await m.finish(); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'done', code: null, result: 'W' }); m.f.destroy();
    const n = await mount(); expect(n.text()).toContain('You won 4-2'); expect(n.button('See the game')).toBeFalsy();
  });
  it('the date cannot be loaded: says so', async () => { const f = globalThis.fetch; globalThis.fetch = (async () => new Response('{}', { status: 500 })) as typeof fetch; const m = await mount(); globalThis.fetch = f; expect(m.text()).toContain("Could not load today's game"); });

  it('a shared link watched to the end counts nothing', async () => { const m = await mount({ code: MG_VIEW.code }); await m.tap('Skip to final'); expect(loadRecord().wins).toBe(0); });
  it('the last team plays again: the same sixteen', async () => {
    const m = await mount({ startMode: 'manager' }); expect(m.button('Use your last team')).toBeFalsy(); await m.start(); const first = sent[0].body.picks; await m.finish(); expect(loadRecord().wins).toBe(1); expect(loadRecord().best).toBe(2); m.f.destroy();
    const n = await mount({ startMode: 'manager' }); await n.tap('Use your last team'); expect(n.text()).toContain('Your team'); await n.tap('‹ Back'); expect(n.text()).toContain('1 of 12'); await n.tap('Use your last team'); await n.tap('Play ball'); expect(sent.at(-1)!.body.picks).toEqual(first);
  });
  it('the player of the game is on the final screen, by name', async () => {
    const m = await mount({ code: MG_VIEW.code }); await m.tap('Skip to final'); const h = m.el.querySelector('pr-hero-card')!.textContent!.replace(/\s+/g, ' ');
    expect(h).toContain('George Hendrick'); expect(h).toContain('Player of the game · You'); expect(h).toContain('1 for 1, home run');
  });
  it('home: the record line and its page; a finished computer game shows its score', async () => {
    startGame(MG_VIEW.code, D); finishGame(MG_VIEW, true);
    const f = globalThis.fetch; globalThis.fetch = (async (u: string, i?: RequestInit) => String(u).endsWith('/mine') ? new Response(JSON.stringify([{ code: MG_VIEW.code, you: 'creator', creatorName: 'A', opponentName: 'Computer', createdUtc: '2026-12-22T12:00:00Z', status: 'resolved', vsCpu: true, mode: 'inning', stage: null }])) : f(u, i)) as typeof fetch;
    const m = await mount({}); expect(m.text()).toContain('Won 4-2'); expect(m.button('Today: won 4-2')).toBeTruthy(); await m.tap(/Record 1-0/); expect(m.text()).toContain('Your record'); expect(m.text()).toContain('Kept on this device only'); expect(m.text()).toMatch(/Dec 22\s*won 4-2/); await m.tap('‹ Back'); expect(m.c.step()).toBe('home');
  });
});
