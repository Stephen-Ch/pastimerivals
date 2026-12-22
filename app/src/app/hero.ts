import type { CAtBat, CGame, CPlayer } from './challenge-api';
import { isSteal, movesOf, pitcherAt } from './moves';

/** Road to 9, 2D: the player of the game, from the winning side (a tie: either side), and what he did. Pure. */
export interface Hero { player: CPlayer; side: number; pitching: boolean; line: string; }

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const HITS = ['single', 'double', 'triple', 'hr'];
const outsOf = (a: CAtBat) => Math.max(0, (a.outsAfter ?? 0) - (a.outsBefore ?? 0));

function battingLine(plays: CAtBat[], steals: number): string {
  const count = (o: string) => plays.filter(a => a.outcome === o).length;
  const atBats = plays.filter(a => a.outcome !== 'bb' && a.outcome !== 'hbp' && !a.sacFly).length, hits = plays.filter(a => HITS.includes(a.outcome)).length;
  const runs = plays.reduce((n, a) => n + a.points, 0);
  const some = ([['hr', 'home run'], ['triple', 'triple'], ['double', 'double'], ['bb', 'walk'], ['hbp', 'hit by pitch']] as const)
    .flatMap(([o, w]) => { const n = count(o); return !n ? [] : n === 1 ? [w] : [o === 'hbp' ? `hit by ${n} pitches` : `${n} ${w}s`]; });
  const words = [...(atBats ? [`${hits} for ${atBats}`] : []), ...some, ...(steals ? [plural(steals, 'stolen base')] : []), ...(runs ? [`${plural(runs, 'run')} in`] : [])].join(', ');
  return words && words[0].toUpperCase() + words.slice(1);
}

function pitchingLine(plays: CAtBat[], caught: number): string {
  const outs = plays.reduce((n, a) => n + outsOf(a), caught), k = plays.filter(a => a.outcome === 'k').length, runs = plays.reduce((n, a) => n + a.points, 0);
  const whole = Math.floor(outs / 3), part = outs % 3 ? `${outs % 3}/3` : '';
  const innings = `${[whole || '', part].filter(Boolean).join(' ') || 0} ${outs <= 3 && outs > 0 ? 'inning' : 'innings'}`;
  return [innings, ...(k ? [plural(k, 'strikeout')] : []), runs ? plural(runs, 'run') : 'no runs'].join(', ');
}

export function heroOf(g: CGame | null | undefined): Hero | null {
  if (!g?.atBats.length) return null;
  const all = new Map<string, { player: CPlayer; side: number; pitching: boolean; score: number; last: number; plays: CAtBat[]; steals: number }>();
  const add = (player: CPlayer, side: number, pitching: boolean, score: number, a: CAtBat) => {
    if (g.winner >= 0 && side !== g.winner) return;
    const key = `${side}:${pitching}:${player.id}`, x = all.get(key) ?? { player, side, pitching, score: 0, last: 0, plays: [], steals: 0 };
    x.score += score; x.last = a.index; x.plays.push(a); all.set(key, x);
  };
  for (const a of g.atBats) {
    const on = HITS.includes(a.outcome) || a.outcome === 'bb' || a.outcome === 'hbp';
    add(a.batter, a.battingSide, false, a.points + (on ? .5 : 0) + (a.outcome === 'hr' ? 1 : 0), a);
    add(a.pitcher, 1 - a.battingSide, true, .4 * outsOf(a) - 1.2 * a.points + (a.outcome === 'k' ? .1 : 0), a);
  }
  // Deeper calls: a man caught stealing is an out for the pitcher; a stolen base counts a little for a man who also batted.
  for (const m of movesOf(g).filter(isSteal)) {
    const p = pitcherAt(g, m), x = m.kind === 'safe' ? all.get(`${m.side}:false:${m.in.id}`) : p && all.get(`${1 - m.side}:true:${p.id}`);
    if (x) { x.steals++; x.score += m.kind === 'safe' ? .25 : .4; }
  }
  // A 1-0 win belongs to the pitcher, unless a hitter drove the run in with a hit.
  const lone = Math.max(...g.totals) === 1 && Math.min(...g.totals) === 0 && !g.atBats.some(a => a.points && HITS.includes(a.outcome));
  const best = [...all.values()].filter(x => !lone || x.pitching).sort((x, y) => Math.abs(y.score - x.score) > 1e-9 ? y.score - x.score : y.last - x.last)[0];
  return best ? { player: best.player, side: best.side, pitching: best.pitching, line: (best.pitching ? pitchingLine : battingLine)(best.plays, best.steals) } : null;
}
