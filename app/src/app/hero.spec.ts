// Road to 9, 2D: the player of the game on the final screen.
import type { CAtBat, CGame, CPlayer } from './challenge-api';
import { heroOf } from './hero';
import { MG_VIEW } from './manager-fixture';

const pl = (id: string, name = id): CPlayer => ({ id, year: 1950, name, bats: 'R', throws: 'R' });
let n = 0;
/** One play: batting side, batter, outcome, runs in, outs made. */
const ab = (side: number, bat: string, outcome: CAtBat['outcome'], runs = 0, outs = 0, pit = side ? 'homeP' : 'awayP', extra: Partial<CAtBat> = {}): CAtBat =>
  ({ index: n++, round: 0, battingSide: side, pitcher: pl(pit), batter: pl(bat), seed: '1', outcome, points: runs, inning: 1, outsBefore: 0, outsAfter: outs, ...extra }) as CAtBat;
const game = (winner: number, atBats: CAtBat[]): CGame => { const t: [number, number] = [0, 0]; atBats.forEach(a => t[a.battingSide] += a.points); return { lineups: [[], []], atBats, totals: t, winner, notes: [] }; };

describe('road to 9, 2D: hero', () => {
  it('a homer beats two walks', () => {
    const h = heroOf(game(0, [ab(0, 'walker', 'bb'), ab(0, 'walker', 'bb'), ab(0, 'slugger', 'hr', 1)]))!;
    expect(h.player.id).toBe('slugger'); expect(h.side).toBe(0); expect(h.line).toBe('1 for 1, home run, 1 run in');
  });
  it('a 1-0 win on a walk: the pitcher who held them', () => {
    const outs = Array.from({ length: 9 }, (_, i) => ab(1, 'v' + i, i % 3 ? 'oip' : 'k', 0, 1, 'ace'));
    const h = heroOf(game(0, [...outs, ab(0, 'lucky', 'bb', 1)]))!;
    expect(h.player.id).toBe('ace'); expect(h.pitching).toBe(true); expect(h.line).toBe('3 innings, 3 strikeouts, no runs');
  });
  it('part innings, a double play and one run read right', () => {
    const h = heroOf(game(0, [ab(1, 'a', 'oip', 0, 2, 'ace', { doublePlay: true }), ab(1, 'b', 'k', 0, 1, 'ace'), ab(1, 'c', 'k', 0, 1, 'ace'), ab(1, 'd', 'k', 0, 1, 'ace'), ab(1, 'e', 'k', 0, 1, 'ace'), ab(1, 'f', 'hr', 1, 0, 'ace'), ab(1, 'g', 'k', 0, 1, 'ace'), ab(0, 'x', 'hbp', 1), ab(0, 'y', 'hbp', 1)]))!;
    expect(h.player.id).toBe('ace'); expect(h.line).toBe('2 1/3 innings, 5 strikeouts, 1 run');
  });
  it('always from the winning side, whoever is looking', () => {
    const plays = [ab(1, 'theirs', 'hr', 3), ab(1, 'theirs', 'hr', 2), ab(0, 'ours', 'hr', 6)];
    expect(heroOf(game(0, plays))!.player.id).toBe('ours');
    expect(heroOf(game(1, plays))!.player.id).toBe('theirs');
  });
  it('a tie: the best from either side; equal scores: the later play', () => {
    expect(heroOf(game(-1, [ab(1, 'x', 'hr', 1), ab(0, 'y', 'single'), ab(0, 'z', 'hr', 1)]))!.player.id).toBe('z');
  });
  it('an error or a sacrifice fly is not a hit; walks and hit batters are not at-bats', () => {
    const h = heroOf(game(0, [ab(0, 'm', 'oip', 1, 1, 'awayP', { sacFly: true, outType: 'fly' }), ab(0, 'm', 'oip', 1, 0, 'awayP', { outType: 'error' }), ab(0, 'm', 'bb', 1), ab(0, 'm', 'double', 2)]))!;
    expect(h.line).toBe('1 for 2, double, walk, 5 runs in');
  });
  it('3C: a batter who only walked is never "0 for 0"', () => {
    expect(heroOf(game(0, [ab(0, 'eye', 'bb', 1), ab(0, 'eye', 'bb', 1)]))!.line).toBe('2 walks, 2 runs in');
    expect(heroOf(game(0, [ab(0, 'eye', 'bb', 2)]))!.line).toBe('Walk, 2 runs in');
  });
  it('3C: a 1-0 win goes to a pitcher unless a hit drove the run in', () => {
    const shared = [ab(1, 'a', 'k', 0, 1, 'p1'), ab(1, 'b', 'oip', 0, 1, 'p2')];
    expect(heroOf(game(0, [...shared, ab(0, 'fly', 'oip', 1, 1, 'awayP', { sacFly: true })]))!.player.id).toBe('p1');
    expect(heroOf(game(0, [...shared, ab(0, 'hit', 'single', 1)]))!.player.id).toBe('hit');
  });
  it('no plays: no hero; the recorded game: Hendrick, who ended it', () => {
    expect(heroOf(game(-1, []))).toBeNull(); expect(heroOf(null)).toBeNull();
    const h = heroOf(MG_VIEW.game)!;
    expect(h.player.name).toBe('George Hendrick'); expect(h.line).toBe('1 for 1, home run, hit by pitch, 2 runs in');
  });
});
