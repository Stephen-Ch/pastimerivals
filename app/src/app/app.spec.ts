import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { App, sourceFromSearch, vsFromSearch } from './app';
import { resetArtNoteVisit } from './art-note';

const probs = { k: 0.3, bb: 0.12, hbp: 0.01, single: 0.12, double: 0.04, triple: 0.005, hr: 0.045, oip: 0.36 };
const matchup = {
  batter: { id: 'ruthb101', name: 'Babe Ruth', year: 1927, hand: 'L' },
  pitcher: { id: 'martp001', name: 'Pedro Martinez', year: 1999, hand: 'R' },
  sameHand: false, probabilities: probs, neutral: '1990-2019 MLB average', engineVersion: '0.1.0',
  steps: Object.entries(probs).map(([k, v]) => ({ outcome: k, batterObserved: v, batterLeague: v, pitcherObserved: v, pitcherLeague: v, neutral: v, final: v })),
};

const report = (role: 'bat' | 'pit', name: string, year: number) => ({
  id: name, name, role, year, age: 30, height: "6' 2\"", weight: '200 lb', bats: 'L', throws: 'R', position: role === 'pit' ? 'P' : 'RF',
  places: ['New York, AL'], line: 'a line', grade: 'A', era: year < 1946 ? '1920-1945' : '1990-2025', hof: true,
  ratios: [{ label: 'Home runs', timesLeague: 9.3 }],
});

describe('App', () => {
  beforeEach(async () => {
    localStorage.setItem('pr_seen', '1');   // plan 36: returning player unless a test says otherwise
    localStorage.setItem('pr_art_note', '1');
    resetArtNoteVisit();
    globalThis.fetch = (async (url: string) =>
      new Response(JSON.stringify(
        String(url).includes('/api/matchup') ? matchup
        : String(url).includes('role=pit') && String(url).includes('/api/card') ? report('pit', 'Pedro Martinez', 1999)
        : String(url).includes('/api/card') ? report('bat', 'Babe Ruth', 1927) : []), { status: 200 })) as typeof fetch;
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  it('renders the featured matchup with odds and the Retrosheet credit', async () => {
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    // Plan 39: the matchup is home for everyone, with the ways to switch modes.
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); await fixture.whenStable();
    expect(el.textContent).toContain('Manage a game');
    expect(el.textContent).toContain('Challenge a friend');
    expect(el.textContent).toContain('About the art');
    expect(el.textContent).toContain('How the sim works');
    expect(el.textContent).not.toContain('More ways to play');
    expect(el.textContent).toContain('Pedro Martinez');
    expect(el.textContent).toContain('Babe Ruth');
    expect(el.querySelector('.top3')!.textContent).toMatch(/^On base \d+%/);   // plan 84A: the likeliest outcomes are in the bar's label
    expect(el.querySelector('.odds .bar-odds')!.getAttribute('aria-label')).toMatch(/Out in play 36% · Strikeout 30%/);
    expect(el.textContent).toContain('20 Sunset Rd., Newark, DE 19711');
    expect(el.querySelectorAll('.pcard svg').length).toBe(0);   // plan 52: never a drawn figure
    expect(el.querySelectorAll('.pcard .pblank').length).toBe(2);   // no manifest in tests: blank frames
    expect(el.textContent).toContain('Change');
  });

  it('picker: shows loading at once, ignores a repeat tap, and a newer player wins', async () => {
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    const app = fixture.componentInstance as any;
    const calls: string[] = [];
    const resolvers: Record<string, (v: Response) => void> = {};
    globalThis.fetch = ((url: string) => {
      calls.push(String(url));
      return new Promise<Response>(res => { resolvers[String(url).includes('aaa') ? 'a' : 'b'] = res; });
    }) as typeof fetch;
    app.openPicker('pit');
    const a = { id: 'aaa', name: 'Player A', years: '1900', bats: 'R', throws: 'R', hof: false };
    const b = { id: 'bbb', name: 'Player B', years: '1950', bats: 'R', throws: 'R', hof: false };
    app.choosePlayer(a); app.choosePlayer(a);
    fixture.detectChanges();
    expect(calls.filter(u => !u.includes('/api/players/featured')).length).toBe(1);   // plan 76 B: the picker also asks for the legends shelf
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Loading seasons');
    app.choosePlayer(b);
    resolvers['b'](new Response(JSON.stringify([{ year: 1950, teams: 'X', pa: 600, line: 'b', grade: 'A', isDefault: true }])));
    await new Promise(r => setTimeout(r, 0));
    resolvers['a'](new Response(JSON.stringify([{ year: 1900, teams: 'Y', pa: 600, line: 'a', grade: 'A', isDefault: true }])));
    await new Promise(r => setTimeout(r, 0));
    fixture.detectChanges();
    expect(app.seasons()[0].year).toBe(1950);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Use 1950 (most played)');   // plan 76 C: an old API (no isBest) keeps today's label
  });

  it('picker: a failed seasons request offers Retry', async () => {
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    const app = fixture.componentInstance as any;
    globalThis.fetch = (async () => new Response('', { status: 500 })) as typeof fetch;
    app.openPicker('bat');
    await app.choosePlayer({ id: 'ccc', name: 'C', years: '2000', bats: 'L', throws: 'L', hof: false });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Retry');
  });

  it('moves matchup -> at-bat -> result and back (plan 23)', async () => {
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    await fixture.whenStable();
    const app = fixture.componentInstance as any;
    expect(app.screen()).toBe('matchup');
    app.pending.set({ outcome: 'hr', seed: 'x', engineVersion: '0.1.0' });
    app['enterPlay']();
    expect(app.screen()).toBe('atbat');
    app.sceneDone();
    expect(app.screen()).toBe('result');
    app['onPopState']();
    expect(app.screen()).toBe('matchup');
    app.openOverlay('details');
    expect(app.overlay()).toBe('details');
    app['onPopState']();
    expect(app.overlay()).toBeNull();
  });

  it('every "Home" returns to the matchup, and ?vs= picks the game type (plan 27/39)', async () => {
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    const app = fixture.componentInstance as any;
    app.openChallenge('cpu');
    expect(app.challenge()).toBeNull();
    app.leaveChallenge();
    await new Promise(r => setTimeout(r, 50));
    expect(app.challenge()).toBeUndefined();
    expect(app.screen()).toBe('matchup');
    expect(vsFromSearch('?vs=cpu')).toBe('cpu');
    expect(vsFromSearch('?vs=friend')).toBe('friend');
    expect(vsFromSearch('?vs=x')).toBeNull();
    expect(vsFromSearch('')).toBeNull();
  });

  it('a new player sees the first matchup, the hint and the art note line (no pop-up, plan 76); Manage a game marks the visit seen (plan 36/39)', async () => {
    localStorage.removeItem('pr_seen');
    localStorage.removeItem('pr_art_note');
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    await fixture.whenStable(); fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Pedro Martinez');
    expect(el.textContent).toContain('Tap Pitch to play this at-bat');
    expect(el.textContent).not.toContain('Why don\'t the players look like the real ones?');   // plan 76 A: no pop-up
    expect(el.querySelector('[role=dialog]')).toBeNull();
    expect(el.querySelector('.art-line')?.textContent).toContain('generic ballplayers, not portraits');
    (Array.from(el.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Manage a game') as HTMLButtonElement).click();
    expect(localStorage.getItem('pr_seen')).toBe('1');
  });

  it('a returning player gets a random pair, preferring one with art for both (plan 39)', async () => {
    const pairs = [
      { pitcher: { id: 'p1', name: 'No Art Pitcher', year: 1950, line: 'x' }, batter: { id: 'b1', name: 'No Art Batter', year: 1950, line: 'y' } },
      { pitcher: { id: 'p2', name: 'Art Pitcher', year: 1960, line: 'x' }, batter: { id: 'b2', name: 'Art Batter', year: 1961, line: 'y' } },
    ];
    const manifest = { cell: [1, 1], frames: 8, sheets: {}, cards: {}, tones: { p2: 'light', b2: 'dark' } };
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => new Response(JSON.stringify(
      String(url).includes('/api/matchup/random') ? pairs : String(url).includes('art-manifest') ? manifest
      : String(url).includes('/api/matchup') ? matchup : String(url).includes('/api/card') ? report('bat', 'X', 1960) : []), { status: 200 })) as typeof fetch;
    try {
      const fixture = TestBed.createComponent(App);
      await new Promise(r => setTimeout(r, 30));
      const app = fixture.componentInstance as any;
      expect(app.pitcher().id).toBe('p2');   // names are refreshed from the (mocked) matchup afterward
      expect(app.batter().id).toBe('b2');
    } finally { globalThis.fetch = real; }
  });

  it('chooses pairs in order: both with art, else the first, else none (plan 39)', async () => {
    const { choosePair } = await import('./app');
    const pr = (a: string, b: string) => ({ pitcher: { id: a, name: a, year: 1, line: '' }, batter: { id: b, name: b, year: 1, line: '' } });
    const m = { tones: { a: 1, b: 1, c: 1 } } as never;
    expect(choosePair([pr('a', 'x'), pr('b', 'c')], m)?.pitcher.id).toBe('b');
    expect(choosePair([pr('a', 'x'), pr('y', 'z')], m)?.pitcher.id).toBe('a');
    expect(choosePair([pr('a', 'x')], null)?.pitcher.id).toBe('a');
    expect(choosePair([], m)).toBeNull();
    expect(choosePair(null, m)).toBeNull();
  });

  it('reads the visit source from utm_source or ref (plan 29)', () => {
    expect(sourceFromSearch('?utm_source=Facebook&utm_medium=social')).toBe('facebook');
    expect(sourceFromSearch('?ref=reddit-baseball')).toBe('reddit-baseball');
    expect(sourceFromSearch('?utm_source=<script>')).toBeNull();
    expect(sourceFromSearch('')).toBeNull();
  });

  // ---- Plan 59 Round 2b: the result over the held last frame ----
  const SIDE = { sheet: '/s.webp', frames: Array.from({ length: 8 }, () => ({})), lineArt: false };
  async function held() {
    history.replaceState(null, '', '/');   // an earlier test may have left a game link in the address
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0)); await fixture.whenStable();
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); await fixture.whenStable();
    const app = fixture.componentInstance as any, el = fixture.nativeElement as HTMLElement;
    app.sceneArt.set(SIDE);
    app.pending.set({ outcome: 'k', seed: 'held1', engineVersion: '0.1.0' });
    app['enterPlay']();
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const scene = el.querySelector('pr-pitch-scene');
    app.sceneDone();
    fixture.detectChanges(); await fixture.whenStable();
    await new Promise(r => setTimeout(r, 5));
    return { fixture, app, el, scene };
  }

  // ---- Plan 75 F1: count wording ----
  it('plan 75 F1: the result tag and the Why sheet say "on a X-Y pitch" with the count of the last pitch', async () => {
    const { fixture, app, el } = await held();
    const { countFor } = await import('./logic');
    const c = countFor('k', 'held1', app.deco());
    const phrase = c.balls === 0 && c.strikes === 0 ? 'on the first pitch' : `on a ${c.balls}-${c.strikes} pitch`;
    expect(el.querySelector('.outcome-tag')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(`Result: Strikeout · ${phrase}`);
    expect(el.textContent).not.toContain(' count');
    app.openOverlay('why'); fixture.detectChanges(); await fixture.whenStable();
    const note = el.querySelector('.sheet .note')!.textContent!;
    expect(note.startsWith(phrase[0].toUpperCase() + phrase.slice(1) + '. Pitch count is for fun')).toBe(true);
  });

  // ---- Plan 73: big moments in the Duel ----
  it('plan 73 A4: the crowd reaction gets the cue\'s swell delay (0.3 s without one)', async () => {
    const { voice } = await import('./audio');
    const { voiceOn } = await import('./voice-setting');
    const fixture = TestBed.createComponent(App);
    await new Promise(r => setTimeout(r, 0));
    const app = fixture.componentInstance as any;
    const was = voiceOn();
    voiceOn.set(true);
    const spy = vi.spyOn(voice, 'react').mockImplementation(() => undefined);
    try {
      const r = { outcome: 'hr', seed: 'sw1', engineVersion: '0.1.0' };
      const n = (await import('./logic')).countFor('hr', 'sw1', app.deco()).leadUp.length;
      app['voiceCue']({ index: n, final: true, moment: 'plate', swellDelay: 0.875 }, { audio: null }, r);
      app['voiceCue']({ index: n, final: true, moment: 'plate' }, { audio: null }, r);
      expect(spy.mock.calls.map(c => c[2])).toEqual([0.875, 0.3]);
    } finally { spy.mockRestore(); voiceOn.set(was); }
  });

  it('plan 73 A6: Watch again replays the same result with no server call, no event and no feedback count', async () => {
    const { app, el, fixture } = await held();
    const calls: string[] = [];
    const snap = () => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]));
    const before = snap();
    globalThis.fetch = (async (url: string) => { calls.push(String(url)); return new Response('{}', { status: 200 }); }) as typeof fetch;
    const link = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Watch again')) as HTMLButtonElement;
    expect(link).toBeTruthy();
    app.liveCount.set({ balls: 2, strikes: 1 });
    const n0 = app.sceneN();
    link.click();
    fixture.detectChanges();
    expect(app.screen()).toBe('atbat');
    expect(app.sceneN()).toBe(n0 + 1);
    expect(app.pending().seed).toBe('held1');
    expect(app.liveCount()).toEqual({ balls: 0, strikes: 0 });
    expect(app.replaying()).toBe(true);
    app.sceneDone();
    expect(app.screen()).toBe('result');
    expect(app.replaying()).toBe(false);
    expect(app.askFeedback()).toBe(false);
    expect(calls).toEqual([]);
    expect(snap()).toBe(before);   // the feedback counters (and everything else stored) unchanged
    // ignored while a Pitch again is in flight
    app.busy.set(true);
    const n1 = app.sceneN();
    app.replay();
    expect(app.sceneN()).toBe(n1);
    expect(app.screen()).toBe('result');
  });

  it('r2b test 5: the result shows over the held scene; one title, connected and focused; the result is a polite live region', async () => {
    const { app, el, scene } = await held();
    expect(app.screen()).toBe('result');
    expect(scene).not.toBeNull();
    expect(el.querySelector('pr-pitch-scene')).toBe(scene);
    expect(el.querySelector('pr-pitch-scene .stage')?.getAttribute('data-held')).toBe('1');
    const h1s = el.querySelectorAll('h1');
    expect(h1s.length).toBe(1);
    expect(h1s[0].isConnected).toBe(true);
    expect(h1s[0].closest('.held-band')).not.toBeNull();
    expect(document.activeElement).toBe(h1s[0]);
    expect(h1s[0].closest('.result')?.getAttribute('aria-live')).toBe('polite');
    expect(el.querySelector('.result-links')?.textContent).toContain('Why this result');
    expect(el.textContent).toContain('20 Sunset Rd., Newark, DE 19711');
  });

  it('r2b test 6: Pitch again keeps the old result text until the new pitch is in, then a new scene; leaving clears the held stage', async () => {
    const { fixture, app, el, scene } = await held();
    const word = el.querySelector('h1')!.textContent, count = app.pitchText();
    expect(word).toBeTruthy();
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/pitch')) { await gate; return new Response(JSON.stringify({ outcome: 'single', seed: 'held2', engineVersion: '0.1.0' }), { status: 200 }); }
      return orig(url, init);
    }) as typeof fetch;
    const p = app.throwPitch();
    fixture.detectChanges(); await new Promise(r => setTimeout(r, 0));
    expect(el.querySelector('h1')?.textContent).toBe(word);
    expect(app.pitchText()).toBe(count);
    expect(el.querySelector('pr-pitch-scene')).toBe(scene);
    release(); await p;
    fixture.detectChanges(); await fixture.whenStable();
    expect(app.screen()).toBe('atbat');
    const next = el.querySelector('pr-pitch-scene');
    expect(next).not.toBeNull();
    expect(next).not.toBe(scene);
    app['toMatchup']();
    fixture.detectChanges(); await fixture.whenStable();
    expect(el.querySelector('pr-pitch-scene')).toBeNull();
    globalThis.fetch = orig;
  });
});
