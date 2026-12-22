// Road to 9, 1A and 1B: the draft, the call card, and a 3-inning game that stops for the manager's calls.
import { TestBed } from '@angular/core/testing';
import { ChallengeFlow } from './challenge';
import { voice } from './audio';
import { inningResult } from './inning';
import { CGame, CView, ManagerReply } from './challenge-api';
import { callCost, callText, draftPicks, draftStats, DRAFT_TAPS, loadGame } from './manager';
import { moveLine } from './moves';
import { MG_ANSWERS, MG_CALLS, MG_DRAFT, MG_VIEW, mgView } from './manager-fixture';
import { vsFromSearch } from './app';

const reply = (k: number): ManagerReply => k < MG_CALLS.length ? { token: 't' + k, call: MG_CALLS[k], view: mgView(k), key: null, saved: false }
  : { token: null, call: null, view: MG_VIEW, key: 'k'.repeat(43), saved: true };

describe('road to 9, 1B: draft rules', () => {
  it('12 taps make 16 places: starter, nine bats in order, a bench of three, a bullpen of three', () => {
    expect(DRAFT_TAPS).toBe(12);
    const p = draftPicks(MG_DRAFT, [1, 0, 1, 2, 0, 1, 2, 0, 1, 2, 2, 1]);
    expect(p.map(s => s.slot)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(p.every(s => s.choices.length === 1)).toBe(true);
    expect(p[0].choices[0].id).toBe(MG_DRAFT.starters[1].id); expect(p[3].choices[0].id).toBe(MG_DRAFT.bats[2][2].id);
    expect(p.slice(10, 13).map(s => s.choices[0].id)).toEqual(MG_DRAFT.benches[2].map(c => c.id));
    expect(p.slice(13).map(s => s.choices[0].id)).toEqual(MG_DRAFT.bullpens[1].map(c => c.id));
    expect(new Set(p.map(s => s.choices[0].id)).size).toBe(16);
  });
  it('the stat line becomes three short numbers; an unknown line shows none', () => {
    expect(draftStats('162 H, 39 HR, 53 BB, 63 K in 614 PA', false)).toEqual([['HR', '39'], ['H', '162'], ['BB', '53']]);
    expect(draftStats('63 K, 17 BB, 6 HR allowed in 272 batters faced', true)).toEqual([['K', '63'], ['BB', '17'], ['HR', '6']]);
    expect(draftStats('', true)).toEqual([]);
  });
});

describe('road to 9, 1A: the words on a call card', () => {
  it('each kind says where the game is and asks one question', () => {
    const [jam, inning] = MG_CALLS, bat = MG_CALLS[4];
    expect(callText(jam)).toEqual({ title: 'Runners on first and second, 1 out', ask: 'Leave Perez in, or call the bullpen?', next: 'Up next: Wagner, Durham' });
    expect(callText(inning)).toEqual({ title: 'Top of the 2nd', ask: 'Who pitches this inning?', next: 'Up next: Durham, Gustine, Shannon' });
    expect(callText(bat)).toEqual({ title: 'Runner on first, 0 out', ask: 'Let Smith bat, or pinch hit?', next: 'Pitching: Mathewson' });
  });
  it('a player who left the game is named, once a change is made', () => {
    const [motte, , smith] = MG_VIEW.game!.moves!;
    expect(moveLine(motte, 0)).toBe('Jason Motte comes in to pitch for Pascual Perez.');
    expect(moveLine(smith, 0)).toMatch(/ bats for Red Smith\.$/);
    expect(MG_VIEW.game!.moves!.length).toBe(MG_ANSWERS.filter(a => a).length);
  });
});

describe('road to 9, 1A: result words count from the 3rd inning', () => {
  const tie = (o: Partial<CGame>) => ({ ...MG_VIEW.game!, winner: -1, totals: [1, 1], ...o }) as CGame;
  it('a tie names the right number of extra innings', () => {
    expect(inningResult(tie({ innings: 9 }), 0, () => '')).toBe('Tied after 6 extra innings');
    expect(inningResult(tie({ innings: 4, scheduledInnings: undefined }), 0, () => '')).toBe('Tied after 3 extra innings');
  });
  it('opens at ?vs=manager', () => { expect(vsFromSearch('?vs=manager')).toBe('manager'); });
});

describe('road to 9, 1A: the game on screen', () => {
  const realFetch = globalThis.fetch;
  let sent: { url: string; body: any }[] = [];
  let next = 0;
  let fail: { status: number; body: unknown } | null = null;
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=t; path=/'; history.replaceState(null, '', '/c/new?vs=manager'); sent = []; next = 0; fail = null;
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    globalThis.fetch = (async (u: string, init?: RequestInit) => {
      const url = String(u), ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.includes('/challenges/draft')) return ok(MG_DRAFT);
      if (url.includes('/api/me')) return ok({ nickname: 'Ace 1', choices: ['Ace 1'], teams: ['Erie Kingfishers'] });
      if (url.includes('/computer/')) {
        sent.push({ url, body: JSON.parse(String(init?.body)) });
        if (fail) { const x = fail; fail = null; return ok(x.body, x.status); }
        if (url.endsWith('/start')) next = 0; else next++;
        return ok(reply(next));
      }
      if (url.includes('/api/challenges/' + MG_VIEW.code)) return ok(MG_VIEW);
      return ok([]);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); history.replaceState(null, '', '/'); localStorage.clear(); });

  async function mount(inputs: Record<string, unknown> = { startMode: 'manager' }) {
    const f = TestBed.createComponent(ChallengeFlow);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); await f.whenStable(); } };
    await settle();
    const el = f.nativeElement as HTMLElement, c = f.componentInstance as any;
    const button = (t: string | RegExp) => Array.from(el.querySelectorAll('button')).find(b => typeof t === 'string' ? b.textContent!.trim() === t : t.test(b.textContent!)) as HTMLButtonElement;
    const tap = async (t: string | RegExp) => { const b = button(t); expect(b, `button ${t}`).toBeTruthy(); b.click(); await settle(); };
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    /** Plays the next at-bat to its end without waiting for the animation. */
    const play = async () => { const ab = c.nextAtBat(); c.scene.set({ ab, art: null, windup: null }); await settle(); c.sceneDone(); await settle(); return ab; };
    const start = async () => { await tap('Pick for me'); await tap('Play ball'); };
    return { f, c, el, settle, button, tap, text, play, start };
  }
  type M = Awaited<ReturnType<typeof mount>>;
  /** Every play and every recorded answer, with a look at the screen after each play. */
  async function playAll(m: M, look: (m: M, ab: any, atCall: boolean) => void = () => undefined, calls = MG_ANSWERS) {
    for (let k = 0; k <= MG_CALLS.length; k++) {
      while (m.c.nextAtBat()) { const ab = await m.play(); look(m, ab, !m.c.nextAtBat() && !!m.c.managerCall()); }
      if (m.c.managerCall()) await m.c.answerCall(calls[k]);
      await m.settle();
    }
  }

  it('twelve taps, then the team, then Play ball sends exactly those sixteen players', async () => {
    const m = await mount();
    expect(m.c.step()).toBe('draft');
    expect(m.text()).toContain('1 of 12'); expect(m.text()).toContain(MG_DRAFT.starters[0].name);
    for (let i = 0; i < 12; i++) { (m.el.querySelectorAll('.offer')[i % 3] as HTMLButtonElement).click(); await m.settle(); }
    expect(m.text()).toContain('3 innings'); expect(m.text()).toMatch(/designated hitter/i);
    await m.tap('Play ball');
    expect(sent[0].url).toContain('/computer/start');
    expect(sent[0].body.picks).toEqual(draftPicks(MG_DRAFT, [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]).map(s => ({ slot: s.slot, choices: s.choices.map(c => ({ id: c.id, year: c.year })) })));
    expect(m.c.step()).toBe('play');
  });

  it('Pick for me fills what is left and keeps what was tapped; Back undoes one tap', async () => {
    const m = await mount();
    (m.el.querySelectorAll('.offer')[2] as HTMLButtonElement).click(); await m.settle();
    (m.el.querySelectorAll('.offer')[1] as HTMLButtonElement).click(); await m.settle();
    expect(m.text()).toContain('3 of 12'); await m.tap('‹ Back'); expect(m.text()).toContain('2 of 12');
    await m.tap('Pick the rest for me'); await m.tap('Play ball');
    expect(sent[0].body.picks[0].choices[0].id).toBe(MG_DRAFT.starters[2].id); expect(sent[0].body.picks.length).toBe(16);
  });

  it('stops at a call: no final screen, no "ball game", and "side retired" only when the side was retired', async () => {
    const m = await mount(); await m.start();
    let stops = 0;
    await playAll(m, (x, ab, atCall) => {
      const t = x.text() + ' ' + x.c.pbpRecap().join(' ');
      if (atCall) { stops++; expect(x.c.step()).toBe('play'); expect(t).not.toMatch(/ball game|that'll do it|game over|wins?\b/i); }
      if (ab.outsAfter < 3) expect(t).not.toMatch(/side retired|side is retired|retire the side/i);
      if (x.c.step() !== 'final') expect(t).not.toMatch(/walk-?off/i);
    });
    expect(stops).toBe(MG_CALLS.length); expect(m.c.step()).toBe('final');
    expect(m.text()).toContain('You win 4-2 on a walk-off');
    expect(sent.slice(1).map(s => s.body.answer)).toEqual(MG_ANSWERS); expect(sent.slice(1).map(s => s.body.token)).toEqual(MG_CALLS.map((_, i) => 't' + i));
  });

  it('every line said while playing with stops is the line of the same game reopened', async () => {
    const lines = async (m: M, stop: boolean) => {
      const out: string[] = [];
      const see = (x: M, ab: any) => { out.push(`${ab.index}: ${x.c.recapFor(ab).join(' ')} | ${x.c.gameVoice()} ${x.c.parkLook()}`); };
      if (stop) await playAll(m, see); else while (m.c.nextAtBat()) see(m, await m.play());
      return out;
    };
    const live = await mount(); await live.start(); const a = await lines(live, true);
    localStorage.clear(); localStorage.setItem(`pr-watched-${MG_VIEW.code}`, '0');
    const again = await mount({ code: MG_VIEW.code }); const b = await lines(again, false);
    expect(a.length).toBe(MG_VIEW.game!.atBats.length); expect(a).toEqual(b);
    expect(new Set(a.map(l => l.split('| ')[1])).size, 'one voice and one park all game').toBe(1);
  });

  it('no "winning run" before the 3rd, and a walk-off cheer only on the last play', async () => {
    const m = await mount({ code: MG_VIEW.code });
    const g = m.c.game();
    g.atBats.forEach((a: any, i: number) => {
      const t = m.c.introLinesFor(i).map((l: any) => l.segs.map((s: any) => s.p ?? s.t ?? '').join(' ')).join(' ');
      if (a.inning < 3) { expect(m.c.introCtxFor(i).situation.lastScheduledInning).toBe(3); expect(t).not.toMatch(/winning/i); }
      expect(m.c.walkOff(a)).toBe(i === g.atBats.length - 1);
    });
    const v = mgView(5); m.c.view.set(v);
    expect(m.c.walkOff(v.game!.atBats.at(-1))).toBe(false);
  });

  it('the card shows real odds for each choice, what is left, and never which is right', async () => {
    const m = await mount(); await m.start();
    await m.tap('Skip to my next call');
    const card = m.el.querySelector('pr-call-card')!.textContent!.replace(/\s+/g, ' ');
    const c = MG_CALLS[0];
    for (const o of [c.keep, ...c.options]) { expect(card).toContain(o.player.name); expect(card).toContain(`${Math.round(o.onBase * 100)}%`); }
    expect(card).toContain('3 relievers left'); expect(card).toContain('2 innings to go'); expect(card).not.toMatch(/best|better|recommend|should/i);
    expect(m.button('Pitch')).toBeFalsy();
    const spot = m.c.diamond(); expect(spot.outs).toBe(1); expect(spot.bases.filter(Boolean).length).toBe(2);
    await m.tap(/Jason Motte/);
    expect(m.text()).toContain('Jason Motte comes in to pitch for Pascual Perez.'); expect(m.el.querySelector('pr-call-card')).toBeNull(); expect(m.button('Pitch')).toBeTruthy();
  });

  it('after a play the result stays until "Make the call" opens the card', async () => {
    const m = await mount(); await m.start();
    while (m.c.nextAtBat()) await m.play();
    expect(m.el.querySelector('pr-call-card')).toBeNull(); expect(m.el.querySelector('pr-pitch-scene')).not.toBeNull();
    await m.tap('Make the call'); expect(m.el.querySelector('pr-call-card')).not.toBeNull();
  });

  it('a reload carries on at the second question, with the same plays watched', async () => {
    const m = await mount(); await m.start(); await m.tap('Skip to my next call'); await m.c.answerCall(MG_ANSWERS[0]); await m.settle(); await m.tap('Skip to my next call');
    const seen = m.c.revealed(); m.f.destroy();
    const n = await mount();
    expect(n.c.step()).toBe('play'); expect(n.c.revealed()).toBe(seen); expect(n.c.managerCall().number).toBe(1); expect(n.el.querySelector('pr-call-card')).not.toBeNull();
    expect(n.button('Start a new game')).toBeTruthy();
    next = 1; await n.c.answerCall(MG_ANSWERS[1]); expect(sent.at(-1)!.body.token).toBe('t1');
  });

  it('the finished game becomes a saved game: its own address and key, nothing left to carry on', async () => {
    const m = await mount(); await m.start(); await playAll(m);
    expect(location.pathname).toBe('/c/' + MG_VIEW.code); expect(localStorage.getItem('pr-key-' + MG_VIEW.code)).toBe('k'.repeat(43)); expect(loadGame()).toBeNull();
  });

  it('a lost answer keeps the card and says so; a game that ran out goes back to the draft', async () => {
    const m = await mount(); await m.start(); await m.tap('Skip to my next call');
    fail = { status: 500, body: {} }; await m.c.answerCall(0); await m.settle();
    expect(m.el.querySelector('pr-call-card')).not.toBeNull(); expect(m.el.querySelector('[role=alert]')!.textContent).toMatch(/try again/i);
    fail = { status: 409, body: { error: 'over' } }; await m.c.answerCall(0); await m.settle();
    expect(m.c.step()).toBe('draft'); expect(m.text()).toMatch(/could not be carried on/i); expect(loadGame()).toBeNull();
  });

  for (const [label, level] of [[/^\s*Next: /, 3], ['Same team again', 2], ['Try an easier computer', 1]] as const) it(`${label} after a manager game starts another manager game at level ${level}`, async () => {
    const lost = { ...MG_VIEW, game: { ...MG_VIEW.game!, winner: 1 } } as CView;
    const m = await mount({ code: MG_VIEW.code });
    if (level !== 3) m.c.view.set(lost);
    await m.tap('Skip to final'); await m.tap(label);
    expect(sent.at(-1)!.url).toContain('/computer/start'); expect(sent.at(-1)!.body.level).toBe(level); expect(sent.at(-1)!.body.picks.length).toBe(16);
    expect(m.c.step()).toBe('play'); expect(m.c.managerCall().number).toBe(0);
  });

  it('New team after a manager game goes back to the draft', async () => {
    const m = await mount({ code: MG_VIEW.code }); await m.tap('Skip to final'); await m.tap('New team'); expect(m.c.step()).toBe('draft');
  });

  // Code review, round 1
  it('an unfinished game is not dropped without a word: the first tap asks, "Carry on" returns to it, a second tap starts anew', async () => {
    const open = JSON.stringify({ token: 't1', call: MG_CALLS[1], view: mgView(1), revealed: 7 });
    for (const label of ['New team', /^\s*Next: /]) {
      localStorage.setItem('pr_manager_game', open); sent = [];
      const m = await mount({ code: MG_VIEW.code }); if (m.c.step() === 'play') await m.tap('Skip to final');
      await m.tap(label); expect(m.c.step()).toBe('final'); expect(m.text()).toContain('a game you did not finish'); expect(localStorage.getItem('pr_manager_game')).toBe(open); expect(sent).toEqual([]);
      await m.tap(label); expect(m.c.step()).toBe(label === 'New team' ? 'draft' : 'play');
      localStorage.setItem('pr_manager_game', open);
      const n = await mount({ code: MG_VIEW.code }); await n.tap(label); await n.tap('Carry on with it'); expect(n.c.revealed()).toBe(7); expect(n.c.managerCall().number).toBe(1);
      m.f.destroy(); n.f.destroy();
    }
  });
  it('leaving while an answer is on its way keeps the game and leaves the address alone', async () => {
    const m = await mount(); await m.start(); await m.tap('Skip to my next call');
    let p = m.c.answerCall(MG_ANSWERS[0]); m.f.destroy(); await p;
    expect(loadGame()!.token).toBe('t1'); expect(loadGame()!.revealed).toBe(MG_CALLS[0].beforePlay);
    const n = await mount(); next = MG_CALLS.length - 1; history.replaceState(null, '', '/'); p = n.c.answerCall(0); n.f.destroy(); await p;
    expect(location.pathname).toBe('/'); expect(loadGame()).toBeNull(); expect(localStorage.getItem('pr-key-' + MG_VIEW.code)).toBeTruthy();
  });
  it('leaving while Play ball is on its way keeps the new game', async () => {
    const m = await mount(); await m.tap('Pick for me'); m.button('Play ball').click(); m.f.destroy(); await new Promise(r => setTimeout(r, 20));
    expect(loadGame()!.token).toBe('t0');
  });
  it('focus moves to the question when a card opens, and back to the game after the answer', async () => {
    const m = await mount(); document.body.appendChild(m.el); await m.start();
    await m.tap('Skip to my next call'); expect(document.activeElement?.textContent).toBe('Your call');
    m.button(/Leave him in/).click(); await m.settle(); expect(document.activeElement?.textContent).toBe('Play the game'); m.el.remove();
  });
  it('a quick inning started from a resumed game says nothing about a game left open', async () => {
    const m = await mount(); await m.start(); m.f.destroy();
    const n = await mount(); expect(n.text()).toContain('Your game is where you left it'); await n.tap('Start a new game'); expect(n.c.step()).toBe('draft'); await n.tap('Quick inning ›'); expect(n.c.resumed()).toBe(false);
  });
  it('extra innings are not called the last inning', () => {
    expect(callCost({ ...MG_CALLS[4], inning: 4, inningsLeft: 0 })).toContain('extra innings'); expect(callCost(MG_CALLS[4])).toContain('last inning');
  });
});
