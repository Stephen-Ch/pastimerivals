import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { BallparkView } from './ballpark-view';
import { callFor, countFor, OutcomeKey } from './logic';
import * as scene from './pitch-scene';
import { Frame, Pitch, PitchScene } from './pitch-scene';

/** Plan 82 A2 (PLAN-2026-12-08-art-fixes-v5, Part 1): Stephen Dec 8: most batters do not lift the lead leg, so the
 *  batter never shows frame 1 (load / leg kick): stance until the ball appears, then the stride. */

function pitch(enter: number): Pitch {
  return { type: 'fastball', target: { x: 0, y: 0 }, start: { x: 0, y: 0 }, drop: 0, enter, tPlate: enter + 0.45, tTarget: enter + 0.44, tSwing: enter + 0.4 } as unknown as Pitch;
}
const MOTIONS = ['hit', 'out', 'foul', 'tip', 'miss', 'hbp', 'take', 'look'] as const;

describe('plan 82 A2: batter frames', () => {
  it('no windup cut: stance until the ball appears, stride from enter to enter + 0.06', () => {
    const p = pitch(0.5);
    for (const m of MOTIONS) {
      for (const t of [0, 0.19, 0.21, 0.49]) expect(scene.batterFrame(m, p, t, true, false), `${m} ${t}`).toBe(0);
      for (const t of [0.5, 0.55]) expect(scene.batterFrame(m, p, t, true, false), `${m} ${t}`).toBe(2);
    }
  });
  it('windup cut (enter 0.03): stride from t = 0 as today', () => {
    const p = pitch(0.03);
    for (const m of MOTIONS) for (const t of [0, 0.05, 0.088]) expect(scene.batterFrame(m, p, t, true, false), `${m} ${t}`).toBe(2);
  });
  it('never frame 1 at any time, any motion, final or not', () => {
    for (const enter of [0.03, 0.3, 0.5, 0.8]) {
      const p = pitch(enter);
      for (const m of MOTIONS) for (const fin of [true, false]) for (const hb of [true, false])
        for (let t = 0; t < enter + 1.2; t += 0.001) expect(scene.batterFrame(m, p, t, fin, hb)).not.toBe(1);
    }
  });
  it('center-field front strip shows the stance at every windup frame', () => {
    const f = (scene as unknown as { frontStripFrame?: (w: number) => number }).frontStripFrame;
    expect(typeof f).toBe('function');
    for (let w = -1; w <= 6; w++) expect(f!(w)).toBe(0);
  });
});

/** Rendered: sample the scene's batter frame every 2 ms through whole at-bats (Duel with big moments, Last Licks without),
 *  with and without a windup cut. Frame 1 must never show; the first frame other than stance is the stride (2). */
function testSide() {
  const frames = Array.from({ length: 8 }, (_, i) => (i === 3 ? { contact: [288, 230] } : i === 2 ? { batTip: [150, 170] } : {}));
  return { sheet: '/s.webp', frames, lineArt: false } as never;
}
async function sampleBatter(outcome: OutcomeKey, windup: boolean, big: boolean): Promise<number[]> {
  const spy = vi.spyOn(BallparkView.prototype, 'draw').mockImplementation(() => {});
  try {
    const f = TestBed.createComponent(PitchScene);
    const seed = `a2-${outcome}`, count = countFor(outcome, seed, '3');
    const call = callFor(outcome, seed, count, 'Babe Ruth', 'R', 'R', '3', 1927);
    const inputs: Record<string, unknown> = { era: '1920-1945', outcome, seed, deco: '3', call, look: '1920', bigMoments: big };
    for (const [n, v] of Object.entries(inputs)) f.componentRef.setInput(n, v);
    f.componentRef.setInput('side', testSide());
    f.componentRef.setInput('fielders', { sheet: '/f.webp', cell: [180, 210], footY: 205, era: '1920-1945' });
    if (windup) f.componentRef.setInput('windup', { sheet: '/w.webp', mirror: false });
    let end = false;
    f.componentInstance.done.subscribe(() => { end = true; });
    f.detectChanges();
    const c = f.componentInstance as unknown as { frame(): Frame };
    const seen: number[] = [];
    for (let ms = 0; ms < 15000 && !end; ms += 2) {
      await vi.advanceTimersByTimeAsync(2);
      f.detectChanges();
      seen.push(c.frame().batter);
    }
    f.destroy();
    return seen;
  } finally { spy.mockRestore(); }
}

describe('plan 82 A2: rendered batter frames', () => {
  it('Duel and Last Licks, with and without a windup cut: never frame 1, stance then stride', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      for (const big of [true, false]) for (const windup of [false, true]) for (const o of ['double', 'k'] as OutcomeKey[]) {
        const s = await sampleBatter(o, windup, big);
        const name = `${o} big=${big} windup=${windup}`;
        expect(s.length, name).toBeGreaterThan(100);
        expect(s.includes(1), name).toBe(false);
        const firstMove = s.find(x => x !== 0);
        expect(firstMove, name).toBe(2);
      }
    } finally { vi.useRealTimers(); }
  }, 240000);
});
