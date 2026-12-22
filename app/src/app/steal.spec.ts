// Deeper calls: steals, the computer's changes and the jobs on the bench, on screen.
import { TestBed } from '@angular/core/testing';
import type { CAtBat, CGame, CPlayer, CView, ManagerReply } from './challenge-api';
import { voice } from './audio';
import { CallCard } from './call-card';
import { ChallengeFlow } from './challenge';
import { decidingCard } from './deciding-play';
import { Draft } from './draft';
import { heroOf } from './hero';
import { halves } from './inning';
import { callCost, callText, loadDraft, loadTeam16 } from './manager';
import { MG_DRAFT, MG_VIEW } from './manager-fixture';
import { afterSteal, goingLine, moveLine, pitcherAt, stealAt, stealLine } from './moves';
import { boardModel } from './scoreboard';
import { SG_ANSWERS, SG_CALLS, SG_VIEW, sgView } from './steal-fixture';

const g = SG_VIEW.game!, [caught, safe, , last] = [6, 7, 21, 40].map(i => stealAt(g, i)!);
const reply = (k: number): ManagerReply => k < SG_CALLS.length ? { token: 't' + k, call: SG_CALLS[k], view: sgView(k), key: null, saved: false }
  : { token: null, call: null, view: SG_VIEW, key: 'k'.repeat(43), saved: true };

describe('deeper calls: words between two at-bats', () => {
  it('a steal says who ran, for whom, and where that leaves the inning', () => {
    expect(goingLine(caught)).toBe('Patterson runs for Hamelin, and he is going!'); expect(goingLine(safe)).toBe('Arenado is going!');
    expect(stealLine(g, caught, false)).toBe('Patterson runs for Hamelin and is out stealing second. Bases empty. 2 out.');
    expect(stealLine(g, safe, false)).toBe('Arenado steals second. Runner on second. 2 out.');
    expect(stealLine(g, last, true)).toBe('Evans is out stealing second. Game over.');
    expect(afterSteal(g, last)).toEqual({ outs: 3, bases: [null, null, null] }); expect(afterSteal(g, safe)).toEqual({ outs: 2, bases: [null, safe.in.id, null] });
  });
  it('caught for the third out with more to play: side retired', () => { expect(stealLine(g, last, false)).toBe('Evans is out stealing second. Side retired.'); });
  it('the computer is "they" for the manager and has a name for anyone else', () => {
    const up = g.moves!.find(m => m.kind === 'hitter' && m.side === 1)!, arm = g.moves!.find(m => m.kind === 'pitcher' && m.side === 1)!;
    expect(moveLine(arm, 0)).toBe('They bring in Yates.'); expect(moveLine(up, 0)).toBe('They send up Heilmann to bat for Wynn.');
    expect(moveLine(arm, null)).toBe('Kirby Yates comes in to pitch for Jim Hearn.');
  });
  it('what the at-bats say next agrees with the steal: the man on second, the outs', () => {
    for (const m of g.moves!.filter(x => x.kind === 'safe' || x.kind === 'caught')) {
      const n = g.atBats[m.beforePlay], s = afterSteal(g, m);
      if (n && s.outs < 3) { expect(n.outsBefore).toBe(s.outs); expect(n.basesBefore).toEqual(s.bases); expect(n.battingSide).toBe(m.side); }
    }
  });
});

describe('deeper calls: lists, hero, board', () => {
  it('the list of plays holds every steal in its own half, in order', () => {
    const rows = halves(g).find(h => h.label === 'Bottom 1')!.rows.map(r => `${r.who}: ${r.what}`);
    expect(rows.indexOf('Corey Patterson: Caught stealing')).toBe(rows.indexOf('Nolan Arenado: Stole second') - 2);
    expect(halves(g).flatMap(h => h.rows).length).toBe(g.atBats.length + 4); expect(halves(g).at(-1)!.rows.at(-1)).toEqual({ who: 'Darrell Evans', what: 'Caught stealing', runs: 0 });
  });
  it('the pitcher gets the out of a man caught stealing', () => {
    const p = (id: string): CPlayer => ({ id, year: 1950, name: id, bats: 'R', throws: 'R' });
    const ab = (i: number, o: Partial<CAtBat>): CAtBat => ({ index: i, round: 0, battingSide: 0, pitcher: p('ace'), batter: p('b' + i), seed: '1', outcome: 'k', points: 0, inning: 1, outsBefore: 0, outsAfter: 1, ...o }) as CAtBat;
    const game: CGame = { lineups: [[], []], totals: [0, 1], winner: 1, notes: [], atBats: [ab(0, {}), ab(1, { outcome: 'single', outsBefore: 1, outsAfter: 1 }), ab(2, { outsBefore: 2, outsAfter: 3 })],
      moves: [{ beforePlay: 2, inning: 1, side: 0, kind: 'caught', in: p('b1'), out: p('b1') }] };
    expect(heroOf(game)!.line).toBe('1 inning, 2 strikeouts, no runs');
    game.moves!.unshift({ beforePlay: 2, inning: 1, side: 1, kind: 'pitcher', in: p('relief'), out: p('ace') });
    expect(pitcherAt(game, game.moves![1])!.id).toBe('relief'); expect(heroOf(game)!.line).toBe('2/3 inning, 2 strikeouts, no runs');
  });
  it('a steal that ends a tie is the final out', () => {
    expect(decidingCard({ ...g, winner: -1, totals: [2, 2] }, 0, String)).toEqual({ word: 'OUT', line: 'Tied after 5. Final out: Evans 1983, caught stealing.', side: 0 });
  });
  it('the board after a steal: a man on second', () => {
    const s = afterSteal(g, safe); expect(boardModel({ names: ['A', 'B'], count: null, scores: [0, 0], outs: s.outs, bases: [!!s.bases[0], !!s.bases[1], !!s.bases[2]] }).state).toBe('2 out, runner on second ');
  });
});

describe('deeper calls: the card', () => {
  const card = async (k: number, o = {}) => { const f = TestBed.createComponent(CallCard); f.componentRef.setInput('call', { ...SG_CALLS[k], ...o }); const sent: number[] = []; f.componentInstance.answer.subscribe(x => sent.push(x)); f.detectChanges(); await f.whenStable(); return { el: f.nativeElement as HTMLElement, sent }; };
  const rows = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('.opt'));
  it('a steal: hold him, send him or let the fast man run, each with its real chance', async () => {
    const c = SG_CALLS[1], { el, sent } = await card(1), r = rows(el);
    expect(callText(c)).toEqual({ title: 'Runner on first, 1 out', ask: 'Send Hamelin, or let Arenado hit?', next: 'Pitching: Hearn. On deck: Parrish' });
    expect(r.length).toBe(3); expect(r[0].textContent).toMatch(/No steal, he hits.*Nolan Arenado.*36%.*gets on base/s);
    expect(r[1].textContent).toMatch(/Send him.*Bob Hamelin.*59%.*steals second/s); expect(r[2].textContent).toMatch(/Fast man runs.*Corey Patterson.*78%/s);
    r.forEach(b => b.click()); expect(sent).toEqual([0, 20, 21]); expect(callCost(c)).toBe('3 bench bats left, 2 innings to go. Caught is an out.');
    expect(callText({ ...c, options: [c.options[1]] }).ask).toBe('Put Patterson in to run, or let Arenado hit?');
  });
  it('a reliever who pitched his inning is not offered', async () => {
    const { el, sent } = await card(3), r = rows(el);
    expect(el.querySelector('.ask')!.textContent).toBe('Benitez is done. Who pitches this inning?'); expect(r.length).toBe(2); expect(el.textContent).not.toContain('Leave him in');
    r[0].click(); expect(sent).toEqual([14]); expect(callText({ ...SG_CALLS[3], options: SG_CALLS[3].options.slice(0, 1) }).ask).toBe('Benitez is done. Your last reliever comes in.');
  });
  it('each man on the bench and in the bullpen has his job', async () => {
    expect(rows((await card(0)).el).map(r => r.querySelector('.tag')!.textContent)).toEqual(['Leave him in', 'Bring in · closer', 'Bring in', 'Bring in']);
    expect(rows((await card(4)).el).map(r => r.querySelector('.tag')!.textContent)).toEqual(['Let him bat', 'Pinch hit · star', 'Pinch hit']);
  });
});

describe('deeper calls: the game on screen', () => {
  const realFetch = globalThis.fetch; let next = 0, urls: string[] = [], view: CView = SG_VIEW;
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=t; path=/'; history.replaceState(null, '', '/c/new?vs=manager'); next = 0; urls = []; view = SG_VIEW;
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    globalThis.fetch = (async (u: string) => {
      const url = String(u), ok = (b: unknown) => new Response(JSON.stringify(b)); urls.push(url);
      if (url.includes('/challenges/draft')) return ok(MG_DRAFT);
      if (url.includes('/api/me')) return ok({ nickname: 'Ace 1', choices: ['Ace 1'], teams: ['Erie Kingfishers'] });
      if (url.includes('/computer/')) { next = url.endsWith('/start') ? 0 : next + 1; return ok(reply(next)); }
      return ok(url.includes('/api/challenges/' + SG_VIEW.code) ? view : []);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); history.replaceState(null, '', '/'); localStorage.clear(); });
  async function mount(inputs: Record<string, unknown> = { startMode: 'manager' }) {
    const f = TestBed.createComponent(ChallengeFlow); for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); await f.whenStable(); } };
    await settle(); const el = f.nativeElement as HTMLElement, c = f.componentInstance as any;
    const button = (t: string | RegExp) => Array.from(el.querySelectorAll('button')).find(b => typeof t === 'string' ? b.textContent!.trim() === t : t.test(b.textContent!)) as HTMLButtonElement;
    const tap = async (t: string | RegExp) => { const b = button(t); expect(b, `button ${t}`).toBeTruthy(); b.click(); await settle(); };
    const play = async () => { c.scene.set({ ab: c.nextAtBat(), art: null, windup: null }); await settle(); c.sceneDone(); await settle(); };
    return { f, c, el, settle, button, tap, play, text: () => el.textContent!.replace(/\s+/g, ' '), board: () => c.diamond() };
  }
  type M = Awaited<ReturnType<typeof mount>>;
  const start = async () => { const m = await mount(); await m.tap('Pick for me'); await m.tap('Play ball'); return m; };
  /** On to question k with the plays watched (or skipped), answering as recorded. */
  async function to(m: M, k: number, watch = false) {
    for (;;) {
      while (watch && m.c.nextAtBat()) await m.play();
      if (!watch && m.c.nextAtBat()) await m.tap('Skip to my next call');
      if (m.c.managerCall().number === k) return;
      await m.c.answerCall(SG_ANSWERS[m.c.managerCall().number]); await m.settle();
    }
  }

  for (const watch of [true, false]) it(`the answer shows SAFE or OUT at once, with the bases and the outs (${watch ? 'plays watched' : 'plays skipped'})`, async () => {
    const m = await start(); await to(m, 1, watch); if (watch) await m.tap('Make the call');
    await m.tap(/Fast man runs/);
    expect(m.c.lastCall()).toBe('OUT!'); expect(m.text()).toContain('Patterson runs for Hamelin and is out stealing second. Bases empty. 2 out.'); expect(m.board()).toEqual({ bases: [null, null, null], outs: 2 });
    expect(m.button('Pitch')).toBeTruthy(); expect(m.text()).not.toContain('SAFE!'); if (!watch) expect(m.el.querySelector('.outcome-tag.steal')!.textContent).toContain('OUT!');
    await to(m, 2, watch); if (watch) await m.tap('Make the call'); await m.tap(/Send him/);
    expect(m.c.lastCall()).toBe('SAFE!'); expect(m.text()).toContain('Arenado steals second. Runner on second. 2 out.'); expect(m.board()).toEqual({ bases: [null, 'arenn001', null], outs: 2 });
    await m.play(); expect(m.text()).not.toContain('SAFE!');
  });
  it('holding him shows no steal', async () => { const m = await start(); await to(m, 1); await m.c.answerCall(0); await m.settle(); expect(m.c.stealOn()).toBeNull(); expect(m.c.lastCall()).toBeNull(); });

  it('caught for the last out: game over, one tap to the final screen, which says so', async () => {
    const m = await start(); await to(m, 10, true); await m.tap('Make the call'); await m.tap(/Send him/);
    expect(m.c.step()).toBe('play'); expect(m.text()).toContain('Evans is out stealing second. Game over.'); expect(m.button('Pitch')).toBeFalsy(); expect(m.board().outs).toBe(3);
    await m.tap('See the final'); expect(m.c.step()).toBe('final'); expect(m.text()).toContain('You lose 0-3'); expect(m.c.pbpFinal()).toEqual(['Evans is out stealing second. Game over.']);
  });
  it('the play before a steal never says the side was retired or the game is over', async () => {
    const m = await start(); await to(m, 10, true); const said = [m.c.baseText(), ...m.c.pbpRecap()].join(' '); expect(said).not.toMatch(/retired|game over|ball game/i); expect(m.c.halfCard()).toBeNull();
  });
  it('caught for the third out with innings to go: side retired, the new half, and the next question after it', async () => {
    // The recorded steal of the third inning, with one more out before it.
    const m = await start(), lead = { ...g.atBats[20], outsBefore: 2, outsAfter: 2 } as CAtBat, moves = g.moves!.filter(x => x.beforePlay <= 21);
    m.c.view.set({ ...sgView(8), game: { ...g, atBats: [...g.atBats.slice(0, 20), lead], moves, winner: -1 } }); m.c.managerCall.set({ ...SG_CALLS[6], inning: 4, beforePlay: 21 }); m.c.revealed.set(20); await m.settle();
    await m.play(); expect(m.c.baseText()).not.toMatch(/retired/i); expect(m.c.halfCard()).toBeNull();
    await m.tap('See the steal'); expect(m.c.baseText()).toBe('McCann is out stealing second. Side retired.'); expect(m.c.halfCard()).toMatch(/^End of the 3rd: /); expect(m.board()).toEqual({ bases: [null, null, null], outs: 3 });
    await m.tap('Make the call'); expect(m.el.querySelector('pr-call-card')!.textContent).toContain('Top of the 4th'); expect(m.board().outs).toBe(0);
  });

  it('watching again: the steal is its own tap, in its place, and nothing gives it away before', async () => {
    localStorage.setItem(`pr-watched-${SG_VIEW.code}`, '0'); const m = await mount({ code: SG_VIEW.code }), words: string[] = [];
    while (m.c.step() === 'play') {
      if (m.c.stealDue()) {
        expect(m.text()).toMatch(/is going!/); expect(m.text()).not.toMatch(/SAFE!|OUT!|stealing second|steals second/); expect(m.board().bases[0]).toBeTruthy(); expect(m.button('Pitch')).toBeFalsy();
        await m.tap('See the steal'); words.push(`${m.c.revealed()} ${m.c.lastCall()} ${m.c.baseText()}`);
        if (m.button('See the final')) await m.tap('See the final');
      } else await m.play();
    }
    expect(words).toEqual([[6, 'OUT!'], [7, 'SAFE!'], [21, 'OUT!'], [40, 'OUT!']].map(([i, w]) => `${i} ${w} ${stealLine(g, stealAt(g, i as number)!, i === 40)}`));
  });
  it('what the computer did is said: on the card after a skip, else before the pitch', async () => {
    const m = await start(); await to(m, 6); const card = m.el.querySelector('pr-call-card')!.textContent!;
    expect(card).not.toContain('They bring in'); m.f.destroy(); localStorage.clear(); const n = await start(); await to(n, 4); expect(n.el.querySelector('.news')!.textContent).toContain('They send up Heilmann to bat for Wynn. They bring in Yates.');
    localStorage.clear(); localStorage.setItem(`pr-watched-${SG_VIEW.code}`, '12'); const o = await mount({ code: SG_VIEW.code }); expect(o.text()).toContain('They bring in Yates.');
  });
  it('after the next question is answered an older steal is gone from the screen', async () => {
    const m = await start(); await to(m, 2); await m.c.answerCall(20); await m.settle(); expect(m.c.lastCall()).toBe('SAFE!');
    m.c.managerCall.set({ ...SG_CALLS[3], beforePlay: 7 }); await m.c.answerCall(14); await m.settle(); expect(m.c.stealOn()).toBeNull(); expect(m.c.lastCall()).toBeNull(); expect(m.text()).not.toContain('SAFE!');
  });
  it('a reload after a steal carries on with the same bases', async () => {
    const m = await start(); await to(m, 2); await m.tap(/Send him/); m.f.destroy();
    const n = await mount(); expect(n.board()).toEqual({ bases: [null, 'arenn001', null], outs: 2 }); expect(n.text()).toContain('Arenado steals second.'); expect(n.button('Pitch')).toBeTruthy();
  });
  it('a game that ended on a steal and was not saved: a reload opens its final screen', async () => {
    localStorage.setItem('pr_manager_game', JSON.stringify({ token: null, call: null, view: SG_VIEW, revealed: 40 })); const m = await mount(); expect(m.c.step()).toBe('final'); expect(m.text()).toContain('You lose 0-3');
  });
  it('the voice does not call an earlier at-bat the last word of a game that ended on a steal', async () => {
    localStorage.setItem(`pr-watched-${SG_VIEW.code}`, '99'); const m = await mount({ code: SG_VIEW.code }); expect(m.c.step()).toBe('final'); expect(m.c.pbpFinalLines()).toEqual([]); expect(m.c.pbpFinal()).toEqual(['Evans is out stealing second. Game over.']);
  });
  it('the keyboard focus stays on the button through a steal; the rules page says how steals work', async () => {
    localStorage.setItem(`pr-watched-${SG_VIEW.code}`, '6'); const m = await mount({ code: SG_VIEW.code }); document.body.appendChild(m.el); await m.play();
    const b = m.button('See the steal'); b.focus(); await m.tap('See the steal'); expect(document.activeElement).toBe(b); expect(b.textContent!.trim()).toBe('Pitch');
    m.c.openInfo('how'); await m.settle(); expect(m.text()).toContain('Steals of second happen only in Manage a game'); expect(m.text()).not.toContain('makes no changes'); m.el.remove();
  });
  it('Same team again after a game from before the fast man: a new draft', async () => {
    view = { ...MG_VIEW, code: SG_VIEW.code, game: { ...MG_VIEW.game!, winner: 1, moves: undefined } }; const m = await mount({ code: SG_VIEW.code }); await m.tap('Skip to final'); await m.tap('Same team again'); expect(m.c.step()).toBe('draft');
  });
});

describe('deeper calls: the draft', () => {
  const realFetch = globalThis.fetch; let urls: string[] = [];
  beforeEach(() => { localStorage.clear(); urls = []; globalThis.fetch = (async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify(MG_DRAFT)); }) as typeof fetch; });
  afterEach(() => { globalThis.fetch = realFetch; localStorage.clear(); });
  const mount = async (o: Record<string, unknown> = {}) => { const f = TestBed.createComponent(Draft); for (const [k, v] of Object.entries(o)) f.componentRef.setInput(k, v); const settle = async () => { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); } }; await settle(); return { f, c: f.componentInstance as any, el: f.nativeElement as HTMLElement, settle }; };
  const jobs = (el: HTMLElement) => Array.from(el.querySelector('.group')!.querySelectorAll('.job')).map(j => j.textContent);
  it('the bench and the bullpen name each job; a friend game has none', async () => {
    const m = await mount(); m.c.taps.set(Array(10).fill(0)); await m.settle(); expect(jobs(m.el)).toEqual(['Star', 'Fast man', 'Spare bat']); m.c.tap(0); await m.settle(); expect(jobs(m.el)).toEqual(['Closer', 'Reliever', 'Reliever']);
    const n = await mount({ friend: 'new' }); n.c.taps.set(Array(10).fill(0)); await n.settle(); expect(jobs(n.el)).toEqual([]);
  });
  it('each kind of draft asks for its own cards', async () => {
    for (const o of [{}, { friend: 'new' }, { friend: 'rematch:abc' }, { friend: 'code1', invited: { runner: false } }]) await mount(o);
    expect(urls.map(u => u.split('/draft')[1])).toEqual(['', '?friend=new', '?friend=new', '?friend=code1']);
  });
  it('a draft or a team kept before the jobs is not carried on', () => {
    localStorage.setItem('pr_manager_draft', JSON.stringify({ offer: MG_DRAFT, taps: [0] })); localStorage.setItem('pr_last_team', JSON.stringify(MG_VIEW.yourPicks)); expect(loadDraft()).toBeNull(); expect(loadTeam16()).toBeNull();
  });
});
