import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BallparkView } from './ballpark-view';
import { Call, callFor, countFor, OutcomeKey } from './logic';
import { Frame, FxWord, PitchScene, SceneCue } from './pitch-scene';
import { BIG_SNAPSHOT } from './big-moments-snapshot.data';

/** Plan 73 A7: wall-clock snapshot of today's scenes (cue times, end time, and a hash of the timing and motion values
 *  sampled every 10 ms of wall time: ball, batter frame, trails, burst, smear, shake, word position/size/scale/opacity,
 *  windup frame, park fade, park word, park shake, board, field-view play time; not the word text, plate, punch or ring). Taken on c5cbfdd before any Plan 73 change; after the change every case runs with
 *  bigMoments ON (except "hr-off") and must match exactly: the slow window touches only a non-ITP home run's final pitch. */
const SNAP_BIG = true;

interface Case { name: string; outcome: OutcomeKey; seed: string; year: number; side: boolean; windup: boolean; big: boolean; leadOnly?: boolean; }

function hrSeed(year: number, itp: boolean): string {
  for (let i = 0; i < 5000; i++) {
    const s = `z${i}`, c = callFor('hr', s, countFor('hr', s, '3'), 'Babe Ruth', 'R', 'R', '3', year);
    if (!!c.insideTheParkHr === itp && countFor('hr', s, '3').leadUp.length >= 2) return s;
  }
  throw new Error('no seed');
}

const SNAP_CASES: Case[] = [
  ...(['k', 'bb', 'hbp', 'single', 'double', 'triple', 'oip'] as OutcomeKey[]).map(o => ({ name: o, outcome: o, seed: `s-${o}`, year: 1927, side: true, windup: false, big: SNAP_BIG })),
  { name: 'hr-leadups', outcome: 'hr', seed: hrSeed(1927, false), year: 1927, side: true, windup: false, big: SNAP_BIG, leadOnly: true },
  { name: 'hr-itp', outcome: 'hr', seed: hrSeed(1910, true), year: 1910, side: true, windup: false, big: SNAP_BIG },
  { name: 'windup-double', outcome: 'double', seed: 's-wd', year: 1927, side: true, windup: true, big: SNAP_BIG },
  { name: 'windup-hr-leadups', outcome: 'hr', seed: hrSeed(1927, false), year: 1927, side: true, windup: true, big: SNAP_BIG, leadOnly: true },
  { name: 'text-only-hr', outcome: 'hr', seed: hrSeed(1927, false), year: 1927, side: false, windup: false, big: SNAP_BIG },
  { name: 'hr-off', outcome: 'hr', seed: hrSeed(1927, false), year: 1927, side: true, windup: false, big: false },
];

/** Timing and motion only: the word's text, color and plate change by design (Plan 73 A3), its motion must not. */
function pickWord(w: FxWord | null | undefined) { return w ? [w.x, w.y, w.size, w.rot, w.scale, w.o] : null; }
function pickFrame(f: Frame) { return [f.ball, f.batter, f.fx.lines, f.fx.burst ?? null, f.fx.smear ?? null, f.fx.shake, pickWord(f.fx.word)]; }

function fnv(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

/** Test art: 8 frames, the contact frame at cell x 288 (about where real art makes contact), bat tip on frame 2. */
function testSide() {
  const frames = Array.from({ length: 8 }, (_, i) => (i === 3 ? { contact: [288, 230] } : i === 2 ? { batTip: [150, 170] } : {}));
  return { sheet: '/s.webp', frames, lineArt: false } as never;
}

async function runCase(k: Case): Promise<{ cues: string[]; end: number; hash: string; n: number; pre: string; rest: string }> {
  const draws: number[] = [];
  const spy = vi.spyOn(BallparkView.prototype, 'draw').mockImplementation(function (this: unknown, t: number) { draws.push(t); });
  try {
    const f = TestBed.createComponent(PitchScene);
    const count = countFor(k.outcome, k.seed, '3');
    const call: Call = callFor(k.outcome, k.seed, count, 'Babe Ruth', 'R', 'R', '3', k.year);
    const inputs: Record<string, unknown> = { era: '1920-1945', outcome: k.outcome, seed: k.seed, deco: '3', call, look: '1920' };
    if ('bigMoments' in (f.componentInstance as object)) inputs['bigMoments'] = k.big;
    for (const [n, v] of Object.entries(inputs)) f.componentRef.setInput(n, v);
    if (k.side) {
      f.componentRef.setInput('side', testSide());
      f.componentRef.setInput('fielders', { sheet: '/f.webp', cell: [180, 210], footY: 205, era: '1920-1945' });
      if (k.windup) f.componentRef.setInput('windup', { sheet: '/w.webp', mirror: false });
    }
    const t0 = performance.now();
    const cues: string[] = [];
    let end = -1;
    f.componentInstance.cue.subscribe((c: SceneCue) => cues.push(`${c.index}:${c.moment}:${Math.round(performance.now() - t0)}`));
    f.componentInstance.done.subscribe(() => { end = Math.round(performance.now() - t0); });
    f.detectChanges();
    const c = f.componentInstance as unknown as { frame(): unknown; windFrame(): number; parkFade(): number; parkWord(): unknown; parkShake(): number; board(): unknown; step(): number };
    const lead = count.leadUp.length;
    const samples: string[] = [], rest: string[] = [];
    for (let ms = 0; ms < 15000 && end < 0; ms += 10) {
      await vi.advanceTimersByTimeAsync(10);
      if (k.leadOnly && c.step() >= lead) break;
      f.detectChanges();
      samples.push(JSON.stringify([c.step(), pickFrame(c.frame() as Frame), c.windFrame(), c.parkFade(), pickWord(c.parkWord() as FxWord | null), c.parkShake(), c.board(), draws.length ? draws[draws.length - 1] : null]));
      rest.push(JSON.stringify([c.step(), pickFrame(c.frame() as Frame), c.windFrame(), c.parkFade(), c.parkShake(), { ...(c.board() as object), caption: '' }, draws.length ? draws[draws.length - 1] : null]));
    }
    if (k.leadOnly) { const i = cues.findIndex(x => x.startsWith(`${lead}:`)); if (i >= 0) cues.length = i; }
    f.destroy();
    return { cues, end: k.leadOnly ? -1 : end, hash: fnv(samples.join('|')), n: samples.length, pre: fnv(samples.slice(0, -1).join('|')), rest: fnv(rest.slice(0, -1).join('|')) };
  } finally { spy.mockRestore(); }
}

/** Plan 75 F2: at the end a plated word moves to the held plate and the in-scene word is cleared, so only the one sample taken
 *  after done differs. `pre` (every sample but that last one) was computed on 4684c2c, before Plan 75: play is unchanged.
 *  Plan 82 A2: k, double and triple re-recorded after the leg-kick change (batter frame only; see the data file note). */
const P75_AFTER_END: Record<string, { hash: string; pre: string }> = {
  k: { hash: 'c14b92bb', pre: '34141bd8' }, double: { hash: '7ab48020', pre: '4fdd6900' },
  triple: { hash: '545bcfc7', pre: '8be2f4f8' }, 'windup-double': { hash: 'bf1fe7a6', pre: '21603a0' },
};

/** Road to 9, 2D: every case with its word and caption left out, recorded on the scene before the result waited for the landing. */
const ROAD9_REST = '{"k":"86a65c0b","bb":"de83b0f2","hbp":"980e88b4","single":"d068fcec","double":"288d9ff4","triple":"75811f57","oip":"3e5d17b9","hr-leadups":"b5e7a412","hr-itp":"f4ed14eb","windup-double":"4e6db366","windup-hr-leadups":"592dcfff","text-only-hr":"1cf30e0c","hr-off":"63aeb613"}';
/** Cases whose result word or caption now waits; ROAD9_REST proves the rest of each is unchanged. */
const ROAD9_HASH: Record<string, { hash: string; pre: string }> = {"double":{"hash":"600fc3ca","pre":"ae6f4496"},"triple":{"hash":"8ce41f6f","pre":"811506a0"},"windup-double":{"hash":"7d18654b","pre":"df7830c5"},"hr-off":{"hash":"3af805bc","pre":"e62b7eda"}};

describe('plan 73 snapshot (wall clock)', () => {
  it('every case matches the c5cbfdd snapshot', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      const got: Record<string, unknown> = {};
      for (const k of SNAP_CASES) got[k.name] = await runCase(k);
      if (!BIG_SNAPSHOT) { expect(JSON.stringify(got)).toBe('RECORD ME'); return; }
      const restNow = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, (v as { rest: string }).rest]));
      expect(JSON.stringify(restNow)).toBe(ROAD9_REST);
      for (const k of SNAP_CASES) {
        const { pre, rest, ...g } = got[k.name] as { pre: string; rest: string };
        // Road to 9, 2D: a field view adds one 'land' cue, and nothing else moves.
        const landed = g as unknown as { cues: string[] }, lands = landed.cues.filter(x => x.includes(':land:')).length;
        expect(lands, k.name + ' landings').toBe(landed.cues.some(x => x.includes(':park:')) ? 1 : 0);
        landed.cues = landed.cues.filter(x => !x.includes(':land:'));
        const want = { ...(BIG_SNAPSHOT[k.name] as object), ...(P75_AFTER_END[k.name] ? { hash: P75_AFTER_END[k.name].hash } : {}), ...(ROAD9_HASH[k.name] ? { hash: ROAD9_HASH[k.name].hash } : {}) };
        expect(g, k.name).toEqual(want);
        if (P75_AFTER_END[k.name]) expect(pre, k.name + ' before the end').toBe(ROAD9_HASH[k.name]?.pre ?? P75_AFTER_END[k.name].pre);
      }
    } finally { vi.useRealTimers(); }
  }, 120000);
});
