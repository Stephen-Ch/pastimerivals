import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { resetArtNoteVisit } from './art-note';
const probs = { k: 0.3, bb: 0.12, hbp: 0.01, single: 0.12, double: 0.04, triple: 0.005, hr: 0.045, oip: 0.36 };
const tick = () => new Promise(r => setTimeout(r, 5));
let gates: Record<string, { ok: () => void; fail: () => void }>, pitches: string[], gated: string[];
const q = (u: string, k: string) => new RegExp('[?&]' + k + '=([^&]+)').exec(u)?.[1] ?? '';

/** Fix 2026-12-22 (PLAN two-bug-fixes v2 B): only the newest matchup load may touch the screen. Replies listed in `gated` wait until released. */
describe('Duel: a late reply for an older pick', () => {
  beforeEach(async () => {
    gates = {}; pitches = []; gated = [];
    localStorage.removeItem('pr_seen'); localStorage.setItem('pr_art_note', '1'); resetArtNoteVisit();
    globalThis.fetch = (async (url: string, init?: any) => {
      const u = String(url);
      const key = u.includes('/api/matchup?') ? 'm:' + q(u, 'b') : u.includes('/api/card') ? 'c:' + q(u, 'id') : '';
      if (key && gated.includes(key)) await new Promise<void>((res, rej) => gates[key] = { ok: res, fail: () => rej(new Error('stale boom')) });
      let body: any = [];
      if (u.includes('/api/matchup?')) body = { batter: { id: q(u, 'b'), name: 'N-' + q(u, 'b'), year: 1950, hand: 'L' }, pitcher: { id: q(u, 'p'), name: 'N-' + q(u, 'p'), year: 1999, hand: 'R' }, sameHand: false, probabilities: probs, neutral: 'x', engineVersion: '1', steps: [] };
      else if (u.includes('/api/card')) body = { id: q(u, 'id'), name: q(u, 'id'), role: q(u, 'role'), year: 1950, bats: 'L', throws: 'R', places: [], ratios: [], line: '', grade: 'A', era: '', hof: false };
      else if (u.includes('/api/pitch')) { pitches.push(init?.body ?? ''); body = { outcome: 'k', seed: '7', engineVersion: '1' }; }
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });
  afterEach(() => history.replaceState(null, '', '/'));
  const pick = (app: any, id: string) => app.pickPlayer('bat', { id, name: id, year: 1950, line: '' });
  const setup = async () => { const f = TestBed.createComponent(App); const app = f.componentInstance as any; await tick(); await tick(); return app; };
  for (const [kind, what] of [['m', 'matchup'], ['c', 'card']] as const) for (const how of ['ok', 'fail'] as const)
    it(`first pick's ${what} lands last (${how}): the second pick stays on screen`, async () => {
      const app = await setup(); gated = [kind + ':aaa'];
      pick(app, 'aaa'); await tick(); pick(app, 'bbb'); await tick(); await tick();
      gates[kind + ':aaa'][how](); await tick();
      expect([app.batter().name, app.matchup().batter.id, app.batterReport().id, app.busy(), app.error()]).toEqual(['N-bbb', 'bbb', 'bbb', false, null]);
    });
  it('first reply lands while the second is still loading: stays busy and shows nothing old', async () => {
    const app = await setup(); gated = ['m:aaa', 'm:bbb'];
    pick(app, 'aaa'); await tick(); pick(app, 'bbb'); await tick();
    gates['m:aaa'].ok(); await tick();
    expect([app.busy(), app.batter().name]).toEqual([true, 'bbb']);
    expect(app.matchup()?.batter.id).not.toBe('aaa');
    gates['m:bbb'].ok(); await tick();
    expect([app.busy(), app.matchup().batter.id, app.batterReport().id]).toEqual([false, 'bbb', 'bbb']);
  });
  for (const when of ['after', 'before'])
    it(`shared link: its load lands ${when} another pick finishes: no pitch is thrown`, async () => {
      history.replaceState(null, '', '/?b=aaa&by=1927&p=ppp&py=1999&s=123&v=1&d=2');
      gated = when === 'after' ? ['m:aaa'] : ['m:aaa', 'm:bbb'];
      const app = await setup(); pick(app, 'bbb'); await tick(); await tick();
      gates['m:aaa'].ok(); await tick(); await tick();
      expect([pitches, app.screen()]).toEqual([[], 'matchup']);
    });
  it('an untouched shared link still pitches', async () => {
    history.replaceState(null, '', '/?b=aaa&by=1927&p=ppp&py=1999&s=123&v=1&d=2');
    const app = await setup(); await tick(); await tick();
    expect([pitches.length, app.screen()]).toEqual([1, 'atbat']);
  });
});
