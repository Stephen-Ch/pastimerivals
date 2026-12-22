import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { resetArtNoteVisit } from './art-note';
import { voice } from './audio';
import { ChallengeFlow } from './challenge';

/** Code health panel fixes (PLAN-2026-12-22-five-panel-fixes-v2): what a player sees after a lost signal or a rules change. */
const tick = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 2)); };
const q = (u: string, k: string) => decodeURIComponent(new RegExp('[?&]' + k + '=([^&]+)').exec(u)?.[1] ?? '');
const buttons = (el: HTMLElement, t: RegExp) => Array.from(el.querySelectorAll('button')).filter(b => t.test(b.textContent?.trim() ?? ''));
const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');
const realFetch = globalThis.fetch;
type Call = { url: string; method: string; body: any };
let calls: Call[], down: (c: Call) => boolean, held: ((c: Call) => boolean) | null, release: (() => void)[];

/** `down` calls fail as a lost signal; `held` calls wait for release. */
function network(route: (c: Call) => unknown) {
  calls = []; down = () => false; held = null; release = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const c: Call = { url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (held?.(c)) await new Promise<void>(r => release.push(r));
    if (down(c)) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(route(c) ?? []), { status: 200 });
  }) as typeof fetch;
}
const letGo = () => { held = null; release.splice(0).forEach(r => r()); };

afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); history.replaceState(null, '', '/'); });

describe('Last Licks team builder', () => {
  const CODE = 'PanelGame000000000001';
  const player = (id: string, year: number) => ({ id, year, name: id.toUpperCase(), bats: 'R', throws: 'R' });
  const isEra = (c: Call) => c.url.includes('/challenges/era');
  /** Pitchers bat as soon as an "nl" player is on the team. */
  const eraFor = (u: string) => { const nl = /=nl/.test(u); return { dh: !nl, runnerOnSecond: false, season: 1980, batters: nl ? 8 : 9 }; };
  let nickname: string | null;
  const route = (c: Call) => {
    if (isEra(c)) return eraFor(c.url);
    if (c.url.includes('/api/me')) return c.method === 'PUT' ? { nickname: c.body.nickname } : { nickname, choices: ['Ace 1234'], teams: ['Erie Kingfishers'] };
    const view = { code: CODE, status: 'open', you: 'visitor', creatorName: 'Slugger 11', opponentName: null, expiresUtc: '2030-01-01T00:00:00Z', canClaim: true, rematchOf: null,
      yourPicks: null, game: null, vsCpu: false, deco: 3, mode: 'inning', era: { dh: true, runnerOnSecond: false, season: 1980, batters: 9 }, teamChoices: ['Erie Kingfishers'] };
    if (c.url.includes('/lock')) return { key: 'k'.repeat(43), view: { ...view, status: 'resolved', you: 'opponent', canClaim: false, game: { lineups: [[], []], atBats: [], totals: [0, 0], winner: -1, notes: [] } } };
    if (c.url.endsWith(CODE)) return view;
    return [];
  };
  async function mount(code?: string) {
    sessionStorage.clear(); localStorage.removeItem('pr-key-' + CODE);
    document.cookie = 'XSRF-TOKEN=t; path=/';
    history.replaceState(null, '', code ? '/c/' + code : '/c/new');
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    const f = TestBed.createComponent(ChallengeFlow);
    if (code) f.componentRef.setInput('code', code); else f.componentRef.setInput('startMode', 'cpu');
    const settle = async () => { for (let i = 0; i < 4; i++) { await tick(1); f.detectChanges(); await f.whenStable(); } };
    await settle();
    const c = f.componentInstance as any;
    const fill = (n: number) => c.slots.set(Array.from({ length: 10 }, (_, slot) => slot <= n ? { slot, choices: [player('al' + slot, 1970 + slot)] } : null));
    const choose = async (slot: number, id: string, year: number) => { c.goSlot(slot); c.seasonsFor.set({ ...player(id, year), bio: '' }); await c.chooseSeason({ year }); };
    const ids = () => c.slots().map((s: any) => s?.choices[0].id ?? null);
    return { f, c, el: f.nativeElement as HTMLElement, settle, fill, choose, ids };
  }
  beforeEach(() => { nickname = 'Ace 1234'; network(route); });

  it('9th pick turns the DH off: the team list explains it, and nobody else is dropped', async () => {
    const m = await mount(); m.fill(8); await m.c.refreshEra();
    await m.choose(9, 'nl9', 1985); await m.settle();
    expect(m.c.step()).toBe('review');
    expect(text(m.el)).toContain('AL1 sits out');
    expect(m.ids()).toEqual(['al0', 'al2', 'al3', 'al4', 'al5', 'al6', 'al7', 'al8', 'nl9', null]);
  });
  it('while the second rules check is out, no empty 9th batter row is offered', async () => {
    const m = await mount(); m.fill(8); await m.c.refreshEra();
    let n = 0; held = c => isEra(c) && ++n === 2;
    await m.choose(9, 'nl9', 1985); await m.settle();
    expect(release.length).toBe(1);
    expect(buttons(m.el, /Add$/).length).toBe(0);
    expect(buttons(m.el, /^Play ball/)[0].disabled).toBe(true);
    letGo(); await m.settle();
    expect(buttons(m.el, /^Play ball/)[0].disabled).toBe(false);
  });
  it('changing batter 5 lands on the team list, not on another player', async () => {
    const m = await mount(); m.fill(9); await m.c.refreshEra();
    await m.choose(5, 'nl5', 1985); await m.settle();
    expect(m.c.step()).toBe('review');
    expect(m.ids()).toEqual(['al0', 'al2', 'al3', 'al4', 'nl5', 'al6', 'al7', 'al8', 'al9', null]);
  });
  it('9th batter moves up into a gap: team list with a note, cleared when the DH returns', async () => {
    const m = await mount(); m.fill(8); m.c.slots.update((l: any[]) => l.map((s, i) => i === 4 ? null : s)); await m.c.refreshEra();
    await m.choose(9, 'nl9', 1985); await m.settle();
    expect(m.c.step()).toBe('review');
    expect(m.ids()[4]).toBe('nl9');
    expect(text(m.el)).toContain('NL9 moved up');
    await m.choose(4, 'al44', 1985); await m.settle(); m.c.step.set('review'); await m.settle();
    expect(text(m.el)).not.toContain('moved up');
  });
  it('Next before the rules answer never leaves the player on "9 of 8"', async () => {
    const m = await mount(); m.fill(7); await m.c.refreshEra();
    held = isEra; await m.choose(8, 'nl8', 1985); m.c.nextSlot();
    expect(m.c.slotIndex()).toBe(9);
    letGo(); await m.settle();
    expect(m.c.step()).toBe('review');
    expect(m.c.sittingOut()).toBeNull();
  });
  it('guard: a pick that moves no rows stays on the pick screen', async () => {
    const m = await mount(); m.fill(3); await m.c.refreshEra();
    await m.choose(4, 'nl4', 1985); await m.settle();
    expect(m.c.step()).toBe('pick');
  });

  it('a failed last rules check offers Retry, and the same team can then play', async () => {
    const m = await mount(); m.fill(8); await m.c.refreshEra();
    down = isEra; await m.choose(9, 'al9', 1985); m.c.nextSlot(); await m.settle();
    const before = m.ids();
    expect(buttons(m.el, /^Play ball/)[0].disabled).toBe(true);
    expect(m.el.querySelectorAll('.error').length).toBe(1);
    expect(m.el.querySelector('.error')!.compareDocumentPosition(m.el.querySelector('.lineup')!) & 4, 'above the list, in view on small phones').toBe(4);
    down = () => false; buttons(m.el, /^Retry$/)[0].click(); await m.settle();
    expect(buttons(m.el, /^Play ball/)[0].disabled).toBe(false);
    expect([m.ids(), m.el.querySelectorAll('.error').length, buttons(m.el, /^Retry$/).length]).toEqual([before, 0, 0]);
  });

  const writes = () => calls.filter(c => c.method === 'PUT' || c.url.includes('/lock')).map(c => c.method + ' ' + c.url.split('/').pop());
  async function friend() { const m = await mount(CODE); m.c.startPicking('accept'); m.fill(9); await m.settle(); return m; }
  it('a new friend gets an identity before Lock, so a lost Lock reply can be tapped again', async () => {
    nickname = null; const m = await friend();
    down = c => c.url.includes('/lock'); await m.c.lockTeam();
    expect([writes(), m.c.step()]).toEqual([['PUT me', 'POST lock'], 'review']);
    down = () => false; await m.c.lockTeam();
    expect([writes(), m.c.view().you]).toEqual([['PUT me', 'POST lock', 'POST lock'], 'opponent']);
    expect(calls.find(c => c.method === 'PUT')!.body.nickname).toBe(calls.find(c => c.url.includes('/lock'))!.body.nickname);
  });
  it('no identity, no Lock: the team is kept and the next tap works', async () => {
    nickname = null; const m = await friend(), before = m.ids();
    down = c => c.method === 'PUT'; await m.c.lockTeam();
    expect([writes(), m.ids(), m.c.step()]).toEqual([['PUT me'], before, 'review']);
    down = () => false; await m.c.lockTeam();
    expect(m.c.view().you).toBe('opponent');
  });
  it('the first /api/me failed: it is asked again before Lock', async () => {
    nickname = null; down = c => c.url.includes('/api/me'); const m = await friend();
    down = () => false; await m.c.lockTeam();
    expect(writes()).toEqual(['PUT me', 'POST lock']);
  });
  it('guard: a friend who already has an identity sends only the Lock', async () => {
    const m = await friend(); await m.c.lockTeam();
    expect(writes()).toEqual(['POST lock']);
  });
});

describe('The Duel after a lost signal', () => {
  const probs = { k: 0.3, bb: 0.12, hbp: 0.01, single: 0.12, double: 0.04, triple: 0.005, hr: 0.045, oip: 0.36 };
  const route = (c: Call) => {
    const u = c.url;
    if (u.includes('/api/matchup?')) return { batter: { id: q(u, 'b'), name: 'N-' + q(u, 'b'), year: +q(u, 'by'), hand: 'L' }, pitcher: { id: q(u, 'p'), name: 'N-' + q(u, 'p'), year: +q(u, 'py'), hand: 'R' }, sameHand: false, probabilities: probs, neutral: 'x', engineVersion: '1', steps: [] };
    if (u.includes('/api/card')) return { id: q(u, 'id'), name: q(u, 'id'), role: q(u, 'role'), year: +q(u, 'year'), bats: 'L', throws: 'R', places: [], ratios: [], line: '', grade: 'A', era: '', hof: false };
    if (u.includes('/api/pitch')) return { outcome: 'k', seed: c.body.seed ?? '7', engineVersion: '1' };
    if (u.includes('/api/sims')) return { n: 1000, counts: { k: 1000, bb: 0, hbp: 0, single: 0, double: 0, triple: 0, hr: 0, oip: 0 } };
    return [];
  };
  const SHARED = '/?b=aaa&by=1927&p=ppp&py=1999&s=123&v=1&d=2';
  const matchup = (c: Call) => c.url.includes('/api/matchup?');
  const pitches = () => calls.filter(c => c.url.includes('/api/pitch')).map(c => c.body);
  async function mount(url = '/', before?: () => void) {
    localStorage.removeItem('pr_seen'); localStorage.setItem('pr_art_note', '1'); resetArtNoteVisit();
    history.replaceState(null, '', url); network(route); before?.();
    const f = TestBed.createComponent(App), app = f.componentInstance as any, el = f.nativeElement as HTMLElement;
    const settle = async () => { for (let i = 0; i < 4; i++) { await tick(1); f.detectChanges(); } };
    await settle();
    const pick = (id: string) => app.pickPlayer('bat', { id, name: id, year: 1950, line: '' });
    const off = () => [buttons(el, /^Pitch$/)[0].disabled, (el.querySelector('.sim-btn') as HTMLButtonElement).disabled];
    return { app, el, settle, pick, off };
  }

  for (const what of ['/api/matchup?', '/api/card'])
    it(`new pick fails to load (${what}): no Pitch or Simulate, nothing of the old batter; Retry brings both back`, async () => {
      const m = await mount(); expect(m.off()).toEqual([false, false]);
      const old = m.app.batter().id;
      down = c => c.url.includes(what); m.pick('zzz'); await m.settle();
      expect(m.off()).toEqual([true, true]);
      expect(m.app.batterReport()?.id).not.toBe(old);
      expect(m.app.matchup()?.batter.id).not.toBe(old);
      await m.app.throwPitch(); expect(pitches()).toEqual([]);
      down = () => false; buttons(m.el, /^Retry$/)[0].click(); await m.settle();
      expect([m.off(), m.app.batterReport().id]).toEqual([[false, false], 'zzz']);
    });
  it('a Simulate reply landing while a new pick loads does not turn Pitch back on', async () => {
    const m = await mount();
    held = c => c.url.includes('/api/sims'); buttons(m.el, /^Simulate/)[0].click(); await m.settle();
    const sims = release.splice(0); held = matchup; m.pick('zzz'); await m.settle();
    sims.forEach(r => r()); await m.settle();
    expect(m.off()).toEqual([true, true]);
    letGo(); await m.settle();
    expect(m.off()).toEqual([false, false]);
  });

  it('shared pitch: a failed first load throws nothing; Retry plays the original pitch, once', async () => {
    const m = await mount(SHARED, () => { down = matchup; });
    expect(pitches()).toEqual([]);
    down = () => false; buttons(m.el, /^Retry$/)[0].click(); await m.settle();
    expect([pitches().map(p => [p.b, p.seed]), m.app.screen()]).toEqual([[['aaa', '123']], 'atbat']);
    m.app.sceneDone(); await m.app.throwPitch();
    expect(pitches()[1].seed).toBeUndefined();
  });
  for (const how of ['Pitch', 'Retry'])
    it(`shared pitch: the pitch call fails, then ${how} plays the original pitch`, async () => {
      const m = await mount(SHARED, () => { down = c => c.url.includes('/api/pitch'); });
      down = () => false; buttons(m.el, new RegExp(`^${how}$`))[0].click(); await m.settle();
      expect(pitches().map(p => p.seed)).toEqual(['123', '123']);
      expect(m.app.screen()).toBe('atbat');
    });
  it('shared pitch: picking another player drops it', async () => {
    const m = await mount(SHARED, () => { down = matchup; });
    down = () => false; m.pick('zzz'); await m.settle();
    expect(pitches()).toEqual([]);
    await m.app.throwPitch();
    expect(pitches().map(p => p.seed)).toEqual([undefined]);
  });
  it('shared pitch: a Retry never plays behind Last Licks, and the pitch is kept', async () => {
    const m = await mount(SHARED, () => { down = matchup; });
    down = () => false; held = matchup; buttons(m.el, /^Retry$/)[0].click(); await m.settle();
    m.app.openChallenge('cpu'); await m.settle(); letGo(); await m.settle();
    expect([pitches(), m.app.screen()]).toEqual([[], 'matchup']);
    m.app.challenge.set(undefined); await m.settle(); buttons(m.el, /^Pitch$/)[0].click(); await m.settle();
    expect(pitches().map(p => p.seed)).toEqual(['123']);
  });
});
