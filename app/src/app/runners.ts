import type { CAtBat } from './challenge-api';
import { BASE1, BASE2, BASE3, landAt, ParkPlay, XY } from './park';

/** Road to 9, 2E: the batter and the men on base in the field view. Pure; the painter draws them. Places: 0 home, 1 to 3 the bases, 4 home again. */
export interface Runner { id: string; from: number; to: number; t0: number; t1: number;
  /** Off the field from this play time on (out, or scored); Infinity = stays. */
  gone: number; }
export interface RunnerSpot { at: XY; moving: boolean; }

const PATH: XY[] = [[0, 0], BASE1, BASE2, BASE3, [0, 0]];
const HITS: Record<string, number> = { single: 1, double: 2, triple: 3, hr: 4 };
/** Bases a home run trot covers per second: the ball is what the camera follows. */
const TROT = 0.27;

export function runnersOf(ab: CAtBat, p: ParkPlay): Runner[] {
  const before = ab.basesBefore ?? [], after = ab.basesAfter ?? [], scored = ab.scored ?? [], out = ab.runnersOut ?? [];
  const seen = landAt(p), end = p.len - 0.15, caught = ab.outcome === 'oip' && ab.outType !== 'ground' && ab.outType !== 'error';
  const list: Runner[] = [], id = ab.batter.id;
  // The third out and a walk-off leave no bases in the data: the men then move only as far as the ones behind push them.
  const wiped = !after.some(Boolean), lands = HITS[ab.outcome] || (ab.outType === 'error' ? 1 : 0), took = lands || (!caught ? 1 : 0);
  const pushed = new Map<string, number>();
  if (wiped && took) { let ahead = took; before.forEach((m, i) => { if (m && !scored.includes(m) && !out.includes(m)) { ahead = i + 1 > ahead ? i + 1 : Math.min(4, ahead + 1); pushed.set(m, ahead); } }); }
  const stay = (id: string, from: number) => list.push({ id, from, to: from, t0: 0, t1: 0, gone: Infinity });
  before.forEach((id, i) => {
    if (!id) return;
    const from = i + 1, t0 = caught ? seen : 0.05;
    if (p.kind === 'hr') { list.push({ id, from, to: 4, t0: 0.05, t1: 0.05 + (4 - from) / TROT, gone: Infinity }); return; }
    if (scored.includes(id)) { list.push({ id, from, to: 4, t0, t1: end, gone: end + 0.05 }); return; }
    if (out.includes(id)) {
      if (caught && ab.doublePlay) list.push({ id, from, to: from, t0: 0, t1: 0, gone: seen + 0.1 });   // doubled off his base
      else { const t1 = ab.doublePlay ? Math.max(0.6, seen - 0.6) : end - 0.1; list.push({ id, from, to: ab.outcome === 'single' && i === 1 ? 4 : ab.outcome === 'single' ? 3 : ab.outcome === 'double' ? 4 : from + 1, t0, t1, gone: Math.min(end, t1 + 0.1) }); }
      return;
    }
    const to = pushed.get(id) ?? after.indexOf(id) + 1;
    if (to > from) list.push({ id, from, to, t0, t1: end, gone: to === 4 ? end + 0.05 : Infinity }); else stay(id, from);
  });
  const base = after.indexOf(id) + 1 || lands;
  if (p.kind === 'hr') list.push({ id, from: 0, to: 4, t0: 0.05, t1: 0.05 + 4 / TROT, gone: Infinity });
  else if (base) list.push({ id, from: 0, to: base, t0: 0.05, t1: end, gone: base === 4 ? end + 0.05 : Infinity });
  else list.push({ id, from: 0, to: 1, t0: 0.05, t1: caught ? Math.max(seen, 1.6) : seen + 0.06, gone: caught ? seen : Math.min(p.len, seen + 0.2) });
  return list;
}

/** Where he is at play time t, along the base path; null once he is off the field. */
export function runnerAt(r: Runner, t: number): RunnerSpot | null {
  if (t >= r.gone) return null;
  const u = r.t1 > r.t0 ? Math.min(1, Math.max(0, (t - r.t0) / (r.t1 - r.t0))) : 1, s = r.from + (r.to - r.from) * u, i = Math.min(3, Math.floor(s)), k = s - i;
  return { at: [PATH[i][0] + (PATH[i + 1][0] - PATH[i][0]) * k, PATH[i][1] + (PATH[i + 1][1] - PATH[i][1]) * k], moving: u > 0 && u < 1 };
}
