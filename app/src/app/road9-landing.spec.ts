// Road to 9, 2D: the result waits until the ball lands, leaves the park or reaches a glove at the right bag.
import { TestBed } from '@angular/core/testing';
import { reactNow } from './audio';
import { BallparkView } from './ballpark-view';
import { callFor, countFor, OutcomeKey, PlayFacts, ServerOutType } from './logic';
import { ballAt, BASE1, BASE2, buildPlay, dist, landAt, ParkPlay, polar, wallDist } from './park';
import { PitchScene, SceneCue } from './pitch-scene';

const facts = (outType: ServerOutType | null, x: Partial<PlayFacts> = {}): PlayFacts => ({ outType, doublePlay: false, sacFly: false, forceRunner: null, ...x });
function plays(o: OutcomeKey, f: PlayFacts | null, year = 1927): ParkPlay[] {
  return Array.from({ length: 200 }, (_, i) => {
    const seed = `land-${i}`, call = callFor(o, seed, countFor(o, seed, '3'), 'Babe Ruth', 'R', 'R', '3', year, f);
    return buildPlay({ outcome: o, call, play: f, seed, look: '1920' });
  });
}
const ground = (p: ParkPlay) => dist(ballAt(p, landAt(p)).slice(0, 2) as [number, number], [0, 2]);

describe('road to 9, 2D: landAt', () => {
  const every: [string, OutcomeKey, PlayFacts | null][] = [['hr', 'hr', null], ['double', 'double', null], ['triple', 'triple', null], ['single', 'single', null], ['ground', 'oip', facts('ground')], ['fly', 'oip', facts('fly')],
    ['line', 'oip', facts('line')], ['pop', 'oip', facts('pop')], ['error', 'oip', facts('error')], ['dp', 'oip', facts('ground', { doublePlay: true })], ['line dp', 'oip', facts('line', { doublePlay: true })], ['force', 'oip', facts('ground', { forceRunner: 'Gehrig' })]];
  for (const [name, o, f] of every) it(`${name}: after contact, and in time for the scene to show it`, () => {
    for (const p of plays(o, f)) { expect(landAt(p)).toBeGreaterThan(.1); expect(landAt(p)).toBeLessThanOrEqual(p.len - .15 + 1e-9); }
  });
  it('a home run counts when it crosses the wall, not when it is hit', () => {
    for (const p of plays('hr', null).filter(p => p.kind === 'hr')) {
      const t = landAt(p), at = (u: number) => { const [x, y] = ballAt(p, u), [d, a] = polar([x, y]); return d - wallDist(a); };
      expect(at(t)).toBeGreaterThanOrEqual(-1); expect(at(t - .03)).toBeLessThan(0); expect(t).toBeGreaterThan(1);
    }
  });
  it('doubles, triples and balls hit in the air for a single: the first bounce on the grass', () => {
    for (const o of ['double', 'triple', 'single'] as OutcomeKey[]) for (const p of plays(o, null).filter(p => !p.segs[0].roll)) {
      expect(ballAt(p, landAt(p))[2]).toBeLessThan(.5); expect(ground(p)).toBeGreaterThan(140); expect(ballAt(p, landAt(p) - .1)[2]).toBeGreaterThan(.5);
    }
  });
  it('a ground single: once it is through the infield', () => { for (const p of plays('single', null).filter(p => p.segs[0].roll)) expect(Math.abs(ground(p) - 150)).toBeLessThan(6); });
  it('flies, liners, pops: the catch', () => {
    for (const t of ['fly', 'line', 'pop'] as const) for (const p of plays('oip', facts(t))) { const [x, y] = ballAt(p, landAt(p)); expect(dist([x, y], p.touch!)).toBeLessThan(.1); expect(landAt(p)).toBeCloseTo(p.touchT, 6); }
  });
  it('a lined double play: the catch', () => { for (const p of plays('oip', facts('line', { doublePlay: true }))) expect(landAt(p)).toBeCloseTo(p.touchT, 6); });
  it('ground outs and double plays: the ball is at first; force outs: at second', () => {
    for (const p of [...plays('oip', facts('ground')), ...plays('oip', facts('ground', { doublePlay: true }))]) { const [x, y] = ballAt(p, landAt(p)); expect(dist([x, y], BASE1), p.kind).toBeLessThan(3); expect(landAt(p)).toBeGreaterThan(p.touchT); }
    for (const p of plays('oip', facts('ground', { forceRunner: 'Gehrig' })).filter(p => p.kind === 'force')) { const [x, y] = ballAt(p, landAt(p)); expect(dist([x, y], BASE2)).toBeLessThan(3); }
  });
  it('an error: the moment it gets past him', () => { for (const p of plays('oip', facts('error'))) expect(landAt(p)).toBeCloseTo(p.touchT, 6); });
});

describe('road to 9, 2D: the crowd', () => {
  it('reacts once: at the landing for a ball in play, at the plate for the rest and for a home run', () => {
    for (const [o, park, want] of [['oip', true, 'land'], ['single', true, 'land'], ['double', true, 'land'], ['hr', true, 'plate'], ['hr', false, 'plate'], ['k', false, 'plate'], ['oip', false, 'plate']] as [string, boolean, string][]) {
      const cues = [{ moment: 'plate', final: false }, { moment: 'plate', final: true, ...(park ? { park: true as const } : {}) }, ...(park ? [{ moment: 'park', final: true }, { moment: 'land', final: true }] : []), { moment: 'end', final: true }];
      expect(cues.filter(c => reactNow(c, o)).map(c => c.moment), o).toEqual([want]);
    }
  });
});

describe('road to 9, 2D: the scene', () => {
  const FAKE = { toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] as never[] };
  const side = { sheet: '/s.webp', lineArt: false, frames: Array.from({ length: 8 }, (_, i) => i === 3 ? { contact: [288, 230] } : {}) } as never;
  async function run(o: OutcomeKey, big: boolean, withField = true) {
    vi.useFakeTimers(FAKE);
    const spy = vi.spyOn(BallparkView.prototype, 'draw').mockImplementation(() => undefined);
    try {
      const seed = 'land-3', f = TestBed.createComponent(PitchScene), count = countFor(o, seed, '3'), call = callFor(o, seed, count, 'Babe Ruth', 'R', 'R', '3', 1927);
      const inputs: Record<string, unknown> = { era: '1920-1945', outcome: o, seed, deco: '3', call, look: '1920', bigMoments: big, side, ...(withField ? { fielders: { sheet: '/f.webp', cell: [180, 210], footY: 205, era: '1920-1945' } } : {}) };
      for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
      const cues: (SceneCue & { at: number })[] = [], words: { at: number; w: string; full: boolean }[] = [], caps: { at: number; c: string }[] = [];
      let end = -1;
      f.componentInstance.cue.subscribe(c => cues.push({ ...c, at: performance.now() })); f.componentInstance.done.subscribe(() => { end = performance.now(); });
      f.detectChanges();
      const c = f.componentInstance as unknown as { parkWord(): { lines: string[]; o: number; scale: number } | null; board(): { caption: string } };
      for (let i = 0; i < 1500 && end < 0; i++) { await vi.advanceTimersByTimeAsync(10); const w = c.parkWord(); if (w) words.push({ at: performance.now(), w: w.lines.join(' '), full: w.o === 1 && w.scale === 1 }); caps.push({ at: performance.now(), c: c.board().caption }); }
      f.destroy();
      return { cues, words, caps, end };
    } finally { spy.mockRestore(); vi.useRealTimers(); }
  }
  for (const [o, big, text] of [['hr', false, 'GONE!'], ['hr', true, 'HOME RUN!'], ['double', true, 'DOUBLE!'], ['triple', true, 'TRIPLE!']] as [OutcomeKey, boolean, string][])
    it(`${text} comes with the landing, not before, and is seen whole`, async () => {
      const r = await run(o, big), land = r.cues.filter(c => c.moment === 'land');
      expect(land.length).toBe(1);
      const plate = r.cues.find(c => c.final && c.moment === 'plate')!;
      expect(plate.park).toBe(true); expect(land[0].at).toBeGreaterThan(plate.at + 500); expect(land[0].at).toBeLessThan(r.end);
      expect(r.words[0].w).toBe(text); expect(r.words[0].at).toBeGreaterThanOrEqual(land[0].at - 20);
      expect(r.words.filter(w => w.full).length).toBeGreaterThanOrEqual(15);   // 10 ms samples
      const before = r.caps.filter(x => x.at > plate.at && x.at < land[0].at - 20);
      expect(before.length).toBeGreaterThan(20); expect(new Set(before.map(x => x.c))).toEqual(new Set(['']));
    });
  it('CRACK! still comes with the bat', async () => { const r = await run('double', false), land = r.cues.find(c => c.moment === 'land')!; expect(r.words[0].w).toBe('CRACK!'); expect(r.words[0].at).toBeLessThan(land.at); });
  it('no field view: no landing cue, the plate is the moment', async () => { const r = await run('hr', true, false); expect(r.cues.some(c => c.moment === 'land')).toBe(false); expect(r.cues.find(c => c.final && c.moment === 'plate')!.park).toBeUndefined(); });
  it('a strikeout is called at the plate', async () => { const r = await run('k', true); expect(r.cues.some(c => c.moment === 'land')).toBe(false); });
});
