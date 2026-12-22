import type { CallChoice, CAtBat, CPlayer, CSlot, CView, DraftCard, DraftOffer, ManagerCall } from './challenge-api';
import { basesPhrase, ordinal, playLabel } from './inning';
import { lastName } from './scoreboard';

/** Road to 9, 1A and 1B: the manager game (3 innings, you make the calls). Pure helpers and the copy kept on this device. */

export const isManagerGame = (v: CView | null): boolean => (v?.game?.scheduledInnings ?? 1) > 1;

// ---- The draft: starter, nine bats, one bench, one bullpen ----
export const DRAFT_TAPS = 12;

/** The offers of tap i (0 starter, 1 to 9 bats, 10 bench, 11 bullpen): three choices of one or three players. */
export function offersAt(d: DraftOffer, i: number): DraftCard[][] {
  if (i === 0) return d.starters.map(c => [c]);
  if (i <= 9) return d.bats[i - 1].map(c => [c]);
  return i === 10 ? d.benches : d.bullpens;
}

/** The sixteen places of a finished draft: 0 starter, 1 to 9 the order, 10 to 12 bench, 13 to 15 relievers. */
export function draftPicks(d: DraftOffer, taps: number[]): CSlot[] {
  return taps.slice(0, DRAFT_TAPS).flatMap((t, i) => offersAt(d, i)[t])
    .map((c, slot) => ({ slot, choices: [{ id: c.id, year: c.year, name: c.name, bats: c.bats, throws: c.throws }] }));
}

/** Three short numbers from a season line ("162 H, 39 HR, 53 BB, 63 K in 614 PA"). */
export function draftStats(line: string, pitcher: boolean): [string, string][] {
  return (pitcher ? ['K', 'BB', 'HR'] : ['HR', 'H', 'BB']).flatMap(k => {
    const m = new RegExp(`(\\d+) ${k}\\b`).exec(line);
    return m ? [[k, m[1]] as [string, string]] : [];
  });
}

// ---- The call card ----
export const percent = (x: number) => `${Math.round(x * 100)}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function callText(c: ManagerCall): { title: string; ask: string; next: string } {
  const names = c.next.map(p => lastName(p.name)).join(', '), him = lastName(c.keep.player.name);
  if (c.kind === 'inning') return { title: `Top of the ${ordinal(c.inning)}`, ask: 'Who pitches this inning?', next: `Up next: ${names}` };
  const title = `${basesPhrase(c.bases).replace(/\.$/, '')}, ${plural(c.outs, 'out', 'outs').replace(/^0 outs$/, '0 out')}`;
  return c.kind === 'jam' ? { title, ask: `Leave ${him} in, or call the bullpen?`, next: `Up next: ${names}` }
    : { title, ask: `Let ${him} bat, or pinch hit?`, next: `Pitching: ${lastName(c.pitcher.name)}` };
}

/** What a change costs: who is left, and how much game there is to need them. */
export function callCost(c: ManagerCall): string {
  const left = plural(c.options.length, c.kind === 'bat' ? 'bench bat' : 'reliever', c.kind === 'bat' ? 'bench bats' : 'relievers');
  return `${left} left, ${c.inningsLeft > 0 ? `${plural(c.inningsLeft, 'inning', 'innings')} to go` : c.inning > 3 ? 'extra innings' : 'last inning'}. No re-entry.`;
}

/** "Jason Motte comes in to pitch for Pascual Perez." Null when nothing changed. */
export function takenOut(c: ManagerCall, answer: number): string | null {
  const o: CallChoice | undefined = c.options.find(x => x.slot === answer);
  if (!o) return null;
  return c.kind === 'bat' ? `${o.player.name} bats for ${c.keep.player.name}.` : `${o.player.name} comes in to pitch for ${c.keep.player.name}.`;
}

/** The plays skipped on the way to a question, in a few words: the ones that scored, else the latest four. */
export function sinceText(plays: CAtBat[], names: Map<string, string>): string {
  const scored = plays.filter(a => a.points);
  return (scored.length ? scored : plays.slice(-4)).map(a => `${lastName(a.batter.name)} ${playLabel(a, names).toLowerCase()}${a.points ? ` (${plural(a.points, 'run', 'runs')})` : ''}`).join(', ');
}

/** Newest season on both full teams (starters, bench and bullpen): one voice and one crowd for the whole game. */
export const newestOf = (teams: CPlayer[][]): number => Math.max(1901, ...teams.flatMap(t => t.map(p => p.year)));

// ---- Kept on this device, so a reload carries on ----
const GAME_KEY = 'pr_manager_game', DRAFT_KEY = 'pr_manager_draft', DAILY_DRAFT_KEY = 'pr_daily_draft', TEAM_KEY = 'pr_last_team';
/** token null = the game is over but the server did not save it (daily limit), so this is the only copy. */
export interface SavedGame { token: string | null; call: ManagerCall | null; view: CView; revealed: number;
  /** 2A: the date of a daily game; missing = an ordinary one. */
  day?: string | null; }
export interface SavedDraft { offer: DraftOffer; taps: number[]; }

function load<T>(key: string, ok: (x: T) => boolean): T | null {
  try { const x = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; return x && ok(x) ? x : null; } catch { return null; }
}
function keep(key: string, x: unknown) { try { if (x) localStorage.setItem(key, JSON.stringify(x)); else localStorage.removeItem(key); } catch { /* private mode: play on without it */ } }

export const loadGame = () => load<SavedGame>(GAME_KEY, x => Array.isArray(x.view?.game?.atBats) && Number.isInteger(x.revealed) && !!x.token === !!x.call);
export const keepGame = (g: SavedGame | null) => keep(GAME_KEY, g);
/** A whole offer: a half reply must never open the draft. */
export const isOffer = (o: DraftOffer | null | undefined): o is DraftOffer => o?.starters?.length === 3 && o.bats?.length === 9 && o.benches?.length === 3 && o.bullpens?.length === 3;
/** The daily draft (day = today's date) and the ordinary one are kept apart; a daily draft of another day is not carried on. */
export const loadDraft = (day: string | null = null) => load<SavedDraft>(day ? DAILY_DRAFT_KEY : DRAFT_KEY, x => isOffer(x.offer) && (x.offer.day ?? null) === day
  && Array.isArray(x.taps) && x.taps.length <= DRAFT_TAPS && x.taps.every(t => t === 0 || t === 1 || t === 2));
export const keepDraft = (d: SavedDraft | null, daily = false) => keep(daily ? DAILY_DRAFT_KEY : DRAFT_KEY, d);
/** 2B: the team of the last ordinary manager game, to play again. */
export const loadTeam16 = () => load<CSlot[]>(TEAM_KEY, x => Array.isArray(x) && x.length === 16 && x.every((s, i) => s?.slot === i && !!s.choices?.[0]?.id));
export const keepTeam16 = (t: CSlot[]) => keep(TEAM_KEY, t);
