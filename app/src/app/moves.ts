import type { CAtBat, CGame, CPlayer, GameMove } from './challenge-api';
import { basesPhrase } from './inning';
import { lastName } from './scoreboard';

/** Deeper calls: what happened between two at-bats of a manager game (steals and changes), in words. Pure. */

export const movesOf = (g: CGame | null | undefined): GameMove[] => g?.moves ?? [];
export const isSteal = (m: GameMove) => m.kind === 'safe' || m.kind === 'caught';
/** The steal before at-bat i, if there was one (i = the number of at-bats: a steal that ended the game). */
export const stealAt = (g: CGame | null | undefined, i: number): GameMove | null => movesOf(g).find(m => m.beforePlay === i && isSteal(m)) ?? null;

/** Outs and bases right after a steal: he only goes with nobody else on, so safe leaves one man, on second, and caught leaves nobody. */
export function afterSteal(g: CGame, m: GameMove): { outs: number; bases: (string | null)[] } {
  const outs = g.atBats[m.beforePlay - 1]?.outsAfter ?? 0;
  return m.kind === 'safe' ? { outs, bases: [null, m.in.id, null] } : { outs: outs + 1, bases: [null, null, null] };
}

const ranFor = (m: GameMove) => m.in.id !== m.out.id ? `${lastName(m.in.name)} runs for ${lastName(m.out.name)}` : null;
/** Before the result: "Patterson runs for Hamelin. He is going!" */
export const goingLine = (m: GameMove): string => ranFor(m) ? `${ranFor(m)}, and he is going!` : `${lastName(m.in.name)} is going!`;
/** "Arenado steals second." / "Patterson runs for Hamelin and is out stealing second." */
export const stealWords = (m: GameMove): string => `${ranFor(m) ? `${ranFor(m)} and` : lastName(m.in.name)} ${m.kind === 'safe' ? 'steals second' : 'is out stealing second'}.`;
/** The same, and where that leaves the inning, as after an at-bat. */
export function stealLine(g: CGame, m: GameMove, lastOfGame: boolean): string {
  const s = afterSteal(g, m);
  return `${stealWords(m)} ${lastOfGame ? 'Game over.' : s.outs >= 3 ? 'Side retired.' : `${basesPhrase(s.bases)} ${s.outs} out.`}`;
}

/** One line for a move; "They" are the computer's men when you are the manager (you = 0). */
export function moveLine(m: GameMove, you: number | null): string {
  if (isSteal(m)) return stealWords(m);
  const theirs = you !== null && m.side !== you;
  if (m.kind === 'pitcher') return theirs ? `They bring in ${lastName(m.in.name)}.` : `${m.in.name} comes in to pitch for ${m.out.name}.`;
  return theirs ? `They send up ${lastName(m.in.name)} to bat for ${lastName(m.out.name)}.` : `${m.in.name} bats for ${m.out.name}.`;
}

/** Who was on the mound for a steal: a pitcher who came in just before it, else the one who threw the last at-bat of that half. */
export function pitcherAt(g: CGame, m: GameMove): CPlayer | null {
  const all = movesOf(g), before = all.slice(0, all.indexOf(m)).filter(x => x.kind === 'pitcher' && x.side !== m.side && x.beforePlay === m.beforePlay).pop();
  return before?.in ?? g.atBats[m.beforePlay - 1]?.pitcher ?? null;
}

/** The last thing that happened, when it was a man caught stealing for the final out. */
export const endedOnSteal = (g: CGame): GameMove | null => stealAt(g, g.atBats.length);
/** An at-bat's half: where a steal after it belongs. */
export const sameHalf = (a: CAtBat, m: GameMove) => (a.inning ?? 1) === m.inning && a.battingSide === m.side;
