// Road to 9, 2E: the men on base in the field view: where they start, where they end, and that the ones who are out leave.
import type { CAtBat } from './challenge-api';
import { callFor, countFor } from './logic';
import { namesOf, playFacts } from './inning';
import { MG_VIEW } from './manager-fixture';
import { BASE1, BASE2, BASE3, buildPlay, hasPark, landAt } from './park';
import { runnerAt, runnersOf } from './runners';

const g = MG_VIEW.game!, names = namesOf(g), BAG = [BASE1, BASE2, BASE3];
const plays = g.atBats.map(ab => { const c = callFor(ab.outcome, ab.seed, countFor(ab.outcome, ab.seed, '3'), ab.batter.name, ab.batter.bats, ab.pitcher.throws, '3', ab.batter.year, playFacts(ab, names));
  return hasPark(ab.outcome, c) ? { ab, p: buildPlay({ outcome: ab.outcome, call: c, play: playFacts(ab, names), seed: ab.seed, look: '1970' }) } : null; }).filter(x => !!x);
const near = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5;
const ab = (o: Partial<CAtBat>): CAtBat => ({ ...g.atBats[0], outcome: 'oip', outType: 'ground', basesBefore: [null, null, null], basesAfter: [null, null, null], scored: [], runnersOut: [], outsBefore: 0, outsAfter: 1, doublePlay: false, sacFly: false, ...o });
const go = (a: CAtBat) => { const c = callFor(a.outcome, a.seed, countFor(a.outcome, a.seed, '3'), a.batter.name, 'R', 'R', '3', 1970, playFacts(a, names)), p = buildPlay({ outcome: a.outcome, call: c, play: playFacts(a, names), seed: a.seed, look: '1970' }); return { p, r: runnersOf(a, p) }; };
const at = (x: ReturnType<typeof go>, id: string, t: number) => { const r = x.r.find(q => q.id === id)!; expect(r, id).toBeTruthy(); return runnerAt(r, t); };

describe('road to 9, 2E: runners', () => {
  it('every play of a recorded game: they start where the bases say and end where the bases say', () => {
    expect(plays.length).toBeGreaterThan(8);
    for (const { ab, p } of plays) {
      const rs = runnersOf(ab, p), start = rs.map(r => runnerAt(r, 0)), end = rs.map(r => runnerAt(r, p.len));
      (ab.basesBefore ?? []).forEach((id, i) => { if (id) expect(near(start[rs.findIndex(r => r.id === id)]!.at, BAG[i]), `${ab.index} start ${i}`).toBe(true); });
      expect(rs.length).toBe((ab.basesBefore ?? []).filter(Boolean).length + 1);
      if (ab.outcome === 'hr') continue;   // a trot: the ball is what matters
      (ab.basesAfter ?? []).forEach((id, i) => { if (id) { const e = end[rs.findIndex(r => r.id === id)]; expect(e, `${ab.index} end ${i}`).not.toBeNull(); expect(near(e!.at, BAG[i])).toBe(true); expect(e!.moving).toBe(false); } });
      for (const id of [...(ab.runnersOut ?? []), ...(ab.scored ?? [])]) expect(end[rs.findIndex(r => r.id === id)], `${ab.index} gone ${id}`).toBeNull();
    }
  });
  it('a double play: both men leave; a runner on third holds', () => {
    const x = go(ab({ basesBefore: ['a', null, 'c'], basesAfter: [null, null, 'c'], runnersOut: ['a'], doublePlay: true, outsAfter: 2 }));
    expect(at(x, 'a', x.p.len)).toBeNull(); expect(at(x, x.r.at(-1)!.id, x.p.len)).toBeNull(); expect(near(at(x, 'c', x.p.len)!.at, BASE3)).toBe(true);
  });
  it('a sacrifice fly: the man on third waits for the catch, then scores; the batter is gone at the catch', () => {
    const x = go(ab({ outType: 'fly', basesBefore: [null, null, 'c'], scored: ['c'], sacFly: true, points: 1 })), t = landAt(x.p);
    expect(near(at(x, 'c', t - 0.02)!.at, BASE3)).toBe(true); expect(at(x, 'c', x.p.len)).toBeNull(); expect(at(x, x.r.at(-1)!.id, t + 0.01)).toBeNull();
  });
  it('the third out: a man who did not move stays; a walk-off single still puts the batter on first', () => {
    const x = go(ab({ basesBefore: [null, 'b', null], outsBefore: 2, outsAfter: 3 })); expect(near(at(x, 'b', x.p.len)!.at, BASE2)).toBe(true);
    const y = go(ab({ outcome: 'single', outType: null, basesBefore: [null, null, 'c'], scored: ['c'], outsAfter: 0 })); expect(near(at(y, y.r.at(-1)!.id, y.p.len)!.at, BASE1)).toBe(true);
  });
  it('nobody cuts across the infield', () => {
    for (const { ab, p } of plays) { const rs = runnersOf(ab, p); for (let t = 0; t <= p.len; t += 0.05) for (const r of rs) { const e = runnerAt(r, t); if (!e) continue; const [x, y] = e.at, u = (x + y) / 127.3, v = (y - x) / 127.3; expect(Math.min(Math.abs(u), Math.abs(1 - u), Math.abs(v), Math.abs(1 - v)), `on the base path ${ab.index}`).toBeLessThan(0.02); } }
  });
  it('the third out and a walk-off wipe the bases: men still move up as they are pushed, and no two share a bag', () => {
    const [a, b, c] = ['a', 'b', 'c'], cases: [Partial<CAtBat>, Record<string, readonly number[] | null>][] = [
      [{ outcome: 'single', outType: null, basesBefore: [a, null, c], scored: [c], outsAfter: 1 }, { a: BASE2, me: BASE1, c: null }],
      [{ outcome: 'double', outType: null, basesBefore: [a, b, c], scored: [c], outsAfter: 1 }, { a: BASE3, b: null, me: BASE2 }],
      [{ basesBefore: [a, null, null], outsBefore: 2, outsAfter: 3 }, { a: BASE2, me: null }], [{ basesBefore: [a, null, c], outsBefore: 2, outsAfter: 3 }, { a: BASE2, c: BASE3 }],
      [{ outType: 'fly', basesBefore: [a, null, null], outsBefore: 2, outsAfter: 3 }, { a: BASE1, me: null }],
    ];
    for (const [o, want] of cases) { const x = go(ab(o)); for (const [who, spot] of Object.entries(want)) { const e = at(x, who === 'me' ? x.r.at(-1)!.id : who, x.p.len); if (spot) expect(near(e!.at, spot), `${JSON.stringify(o)} ${who}`).toBe(true); else expect(e, `${JSON.stringify(o)} ${who}`).toBeNull(); } }
  });
  it('nobody passes the man ahead of him', () => {
    for (const { ab: q, p } of plays) { const rs = runnersOf(q, p).sort((x, y) => x.from - y.from); for (let t = 0; t <= p.len; t += 0.05) { const s = rs.filter(r => runnerAt(r, t)).map(r => { const u = r.t1 > r.t0 ? Math.min(1, Math.max(0, (t - r.t0) / (r.t1 - r.t0))) : 1; return r.from + (r.to - r.from) * u; }); for (let k = 1; k < s.length; k++) expect(s[k - 1], `${q.index} at ${t.toFixed(2)}`).toBeLessThan(s[k] + 0.001); } }
  });
});
