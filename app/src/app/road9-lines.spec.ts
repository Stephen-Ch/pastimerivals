// Road to 9, 1D: announcer lines and labels that were wrong or stale.
import { TestBed } from '@angular/core/testing';
import { ChallengeFlow } from './challenge';
import { voice } from './audio';
import { intro, IntroCtx, lineText, pitchLines, PitchCtx, RecapAb, RecapCtx, recapLines, isTextOnly, spokenKeys } from './pbp';
import { countFor } from './logic';
import { playLabel } from './inning';
import { CAtBat } from './challenge-api';

const ab = (o: Partial<RecapAb> = {}): RecapAb => ({ outcome: 'oip', battingSide: 0, inning: 4, outsBefore: 2, outsAfter: 3, basesBefore: [null, null, null], basesAfter: [null, null, null],
  scored: [], runnersOut: [], doublePlay: false, batterId: 'b', ...o });
const ctx = (a: RecapAb, o: Partial<RecapCtx> = {}): RecapCtx => ({ key: 'k', index: 5, ab: a, outAt: () => 'second', scoreBefore: [2, 2], scoreAfter: [2, 2], lastOfGame: false, halfEnds: false,
  capped: false, nextIsNewHalf: false, halfPlays: [a], throws: 'R', lastScheduledInning: 1, ...o });
const said = (c: RecapCtx) => recapLines(c).map(lineText).join(' ');

describe('road to 9, 1D: a tie has no winner', () => {
  for (const n of [0, 1, 2, 7]) it(`${n} to ${n}: nobody wins, whoever batted last`, () => {
    for (const battingSide of [0, 1]) for (let k = 0; k < 20; k++) {
      const t = said(ctx(ab({ battingSide }), { key: `k${k}`, lastOfGame: true, halfEnds: true, scoreBefore: [n, n], scoreAfter: [n, n] }));
      expect(t).not.toMatch(/wins?\b|won't need/i);
      expect(t).toMatch(n === 0 ? /no score\.$/i : /all tied at \w+\.$/i);
    }
  });
  it('a win still names the winner', () => {
    expect(said(ctx(ab({ battingSide: 0 }), { lastOfGame: true, halfEnds: true, scoreBefore: [1, 2], scoreAfter: [1, 2] }))).toMatch(/The visitors win\.$/);
    expect(said(ctx(ab({ battingSide: 1 }), { lastOfGame: true, halfEnds: true, scoreBefore: [3, 2], scoreAfter: [3, 2] }))).toMatch(/The home team wins\.$/);
  });
});

describe('road to 9, 1D: grand slam', () => {
  const slam = ab({ outcome: 'hr', outsBefore: 1, outsAfter: 1, basesBefore: ['r1', 'r2', 'r3'], scored: ['r3', 'r2', 'r1', 'b'] });
  it('is named, also on a walk-off, and only with four in', () => {
    expect(said(ctx(slam, { scoreBefore: [0, 0], scoreAfter: [4, 0] }))).toMatch(/^Grand slam! Four runs score\./);
    expect(said(ctx(slam, { lastOfGame: true, scoreBefore: [0, 2], scoreAfter: [4, 2] }))).toMatch(/^Grand slam! /);
    expect(said(ctx({ ...slam, basesBefore: [null, 'r2', 'r3'], scored: ['r3', 'r2', 'b'] }, { scoreAfter: [5, 2] }))).not.toMatch(/slam/i);
  });
  it('is a text line only: the recorder is not asked for a new clip', () => { expect(isTextOnly('rc.slam')).toBe(true); expect(spokenKeys()).not.toContain('rc.slam'); });
});

describe('road to 9, 1D: "Checks the runner" needs exactly one runner', () => {
  const pctx = (key: string, oneOn: boolean): PitchCtx => ({ key, index: 0, count: countFor('k', key, '3'), runnersOn: true, oneOn, throws: 'R', era: '1970-1989', seed: key });
  const all = (oneOn: boolean) => Array.from({ length: 400 }, (_, i) => pitchLines(pctx(String(1000 + i), oneOn), 0).delivery).map(l => (l ? lineText(l) : ''));
  it('two or three on: never', () => { expect(all(false).filter(Boolean).length).toBeGreaterThan(100); expect(all(false)).not.toContain('Checks the runner.'); });
  it('one on: still said', () => { expect(all(true)).toContain('Checks the runner.'); });
});

describe('road to 9, 1D: "Bases loaded" once, "Another one" only after a first', () => {
  const ictx = (recapSaid: boolean): IntroCtx => ({ key: 'k', index: 4, batter: { id: 'b', name: 'Babe Ruth' }, pitcher: { id: 'p', name: 'Cy Young' }, showPitcher: false, pitchingSide: 1, recapSaid,
    situation: { outs: 1, bases: ['x', 'y', 'z'], inning: 1, battingSide: 0, firstOfHalf: false, deficit: -5, lastScheduledInning: 3 } });
  it('the intro does not repeat what the recap just said', () => {
    expect(lineText(intro(ictx(true), null).batter)).not.toMatch(/bases loaded/i);
    expect(lineText(intro(ictx(false), null).batter)).toMatch(/bases loaded/i);
  });
  it("a new reliever's first strikeout does not count the last pitcher's", () => {
    const k = (pitcherId: string, outsBefore: number) => ab({ outcome: 'k', battingSide: 1, outsBefore, outsAfter: outsBefore + 1, pitcherId });
    const t = (last: string) => said(ctx(k('b', 1), { pitcherHadK: false, halfPlays: [k(last, 0), k('b', 1)] }));
    expect(t('a')).not.toBe(t('b')); expect(t('b')).toMatch(/deal/i); expect(t('a')).not.toMatch(/deal/i);
  });
  it("a pitcher's first strikeout is not another one", () => {
    const k = ab({ outcome: 'k', battingSide: 1, outsBefore: 0, outsAfter: 1 });
    const texts = (hadK: boolean) => Array.from({ length: 40 }, (_, i) => said(ctx(k, { key: `z${i}`, pitcherHadK: hadK }))).join(' ');
    expect(texts(false)).not.toMatch(/Another one/); expect(texts(true)).toMatch(/Another one/);
  });
});

describe('road to 9, 1D: the list of plays says what happened', () => {
  const p = (o: Partial<CAtBat>) => playLabel({ index: 0, round: 0, battingSide: 0, seed: '1', outcome: 'oip', points: 0, batter: { id: 'b' }, pitcher: { id: 'p' }, ...o } as CAtBat, new Map());
  it('names each kind of out and the grand slam', () => {
    expect([p({ outType: 'ground' }), p({ outType: 'fly' }), p({ outType: 'line' }), p({ outType: 'pop' })]).toEqual(['Ground out', 'Fly out', 'Line out', 'Pop out']);
    expect(p({ outType: 'error' })).toBe('Reached on error'); expect(p({ outType: 'ground', doublePlay: true })).toBe('Double play');
    expect(p({ outType: 'fly', sacFly: true, scored: ['x'] })).toBe('Sacrifice fly');
    expect(p({ outcome: 'hr', points: 4 })).toBe('Grand slam'); expect(p({ outcome: 'hr', points: 3 })).toBe('Home run'); expect(p({ outType: null })).toBe('Out in play');
  });
});

describe('road to 9, 1D: Last Licks screens', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    sessionStorage.clear(); document.cookie = 'XSRF-TOKEN=t; path=/'; history.replaceState(null, '', '/c/new');
    for (const k of ['say', 'enable'] as const) vi.spyOn(voice, k).mockResolvedValue(undefined as never);
    globalThis.fetch = (async (u: string) => new Response(JSON.stringify(String(u).includes('/challenges/era') ? { dh: true, runnerOnSecond: false, season: 1980, batters: 9 }
      : String(u).includes('/api/me') ? { nickname: 'Ace 1', choices: ['Ace 1'], teams: ['Erie Kingfishers'] } : []), { status: 200 })) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); history.replaceState(null, '', '/'); });
  async function mount(mode: 'cpu' | 'friend') {
    const f = TestBed.createComponent(ChallengeFlow);
    f.componentRef.setInput('startMode', mode);
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 2)); f.detectChanges(); await f.whenStable(); } };
    await settle();
    const c = f.componentInstance as any;
    c.slots.set(Array.from({ length: 10 }, (_, slot) => ({ slot, choices: [{ id: 'p' + slot, year: 1970, name: 'P' + slot, bats: 'R', throws: 'R' }] })));
    c.goSlot(3); await settle();
    return { c, settle, text: () => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ') };
  }
  it('no friend and no backups in a computer game; a friend game keeps them', async () => {
    const cpu = await mount('cpu');
    expect(cpu.c.step()).toBe('pick'); expect(cpu.text()).not.toMatch(/friend|backup/i);
    const friend = await mount('friend');
    expect(friend.c.step()).toBe('pick'); expect(friend.text()).toMatch(/Backups, used only if your friend picks the same player/);
  });
  it("the last game's call is gone when another game opens", async () => {
    const m = await mount('cpu');
    m.c.pbpLine.set('Home run! The visitors win.'); m.c.spokenIntro = 3; m.c.spokenRecap = 3; const token = m.c.pitchToken;
    await m.c.open('AnotherGame0000000001');
    expect(m.c.pbpLine()).toBe(''); expect([m.c.spokenIntro, m.c.spokenRecap]).toEqual([-1, -1]); expect(m.c.pitchToken).toBeGreaterThan(token);
  });
});
