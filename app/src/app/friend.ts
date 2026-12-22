import type { CGame, CMine, CSlot, CView, DraftCard, DraftOffer } from './challenge-api';
import { isOffer, offersAt } from './manager';

/** Road to 9, 3A and 3B: a 3-inning friend game with drafted teams and a pitching plan, and the score between two players. */

// ---- The draft: starter, nine bats, one bullpen (no bench: nobody could call on it) ----
export const FRIEND_TAPS = 11;
export const friendOffersAt = (d: DraftOffer, i: number): DraftCard[][] => offersAt(d, i === 10 ? 11 : i);

/** The thirteen places of a finished draft: 0 starter, 1 to 9 the order, 10 to 12 relievers. */
export function friendPicks(d: DraftOffer, taps: number[]): CSlot[] {
  return taps.slice(0, FRIEND_TAPS).flatMap((t, i) => friendOffersAt(d, i)[t])
    .map((c, slot) => ({ slot, choices: [{ id: c.id, year: c.year, name: c.name, bats: c.bats, throws: c.throws }] }));
}

// ---- Who pitches which inning: places 0 (starter) and 10 to 12 ----
export type Plan = [number, number, number];
export const FIRST_PLAN: Plan = [0, 10, 11];
/** Who can pitch inning i (0 to 2): whoever pitched the one before, or anyone who has not pitched yet. */
export function planOptions(plan: Plan, i: number): number[] {
  const gone = plan.slice(0, i).filter(s => s !== plan[i - 1]);
  return [0, 10, 11, 12].filter(s => !gone.includes(s));
}
/** One inning changed; a later choice that would now bring a pitcher back becomes "the same man stays in". */
export function changePlan(plan: Plan, i: number, slot: number): Plan {
  const p = [...plan] as Plan;
  p[i] = slot;
  for (let k = i + 1; k < 3; k++) if (!planOptions(p, k).includes(p[k])) p[k] = p[k - 1];
  return p;
}
const isPlan = (p: unknown): p is Plan => Array.isArray(p) && p.length === 3 && p.every((s, i) => planOptions(p as Plan, i).includes(s));

/** "Jason Motte now pitching." at the first batter a planned reliever faces; null otherwise. */
export function nowPitching(g: CGame | null, at: number): string | null {
  const n = g?.atBats[at];
  if (!g || !n) return null;
  const before = g.atBats.slice(0, at).filter(a => a.battingSide === n.battingSide).pop();
  return before && before.pitcher.id !== n.pitcher.id ? `${n.pitcher.name} now pitching.` : null;
}

// ---- Kept on this device: drafts in progress, one per game (the newest five) ----
const DRAFTS = 'pr_friend_drafts', GAMES = 'pr_friend_games';
export interface FriendDraft { id: string; offer: DraftOffer; taps: number[]; plan: Plan; }
function list<T>(key: string, ok: (x: T) => boolean): T[] {
  try { const x = JSON.parse(localStorage.getItem(key) ?? '[]') as T[]; return Array.isArray(x) ? x.filter(e => !!e && ok(e)) : []; } catch { return []; }
}
function store(key: string, x: unknown[]) { try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* private mode: play on without it */ } }
const drafts = () => list<FriendDraft>(DRAFTS, d => isOffer(d.offer) && isPlan(d.plan) && Array.isArray(d.taps) && d.taps.length <= FRIEND_TAPS && d.taps.every(t => t === 0 || t === 1 || t === 2));
/** id: "new", the code of the game you were invited to, or "rematch:" and the code of the last game. */
export const loadFriendDraft = (id: string): FriendDraft | null => drafts().find(d => d.id === id) ?? null;
export const keepFriendDraft = (d: FriendDraft) => store(DRAFTS, [...drafts().filter(x => x.id !== d.id), d].slice(-5));
export const dropFriendDraft = (id: string) => store(DRAFTS, drafts().filter(x => x.id !== id));

// ---- The score between two players: only games whose final screen was shown on this device ----
export interface FriendGame { code: string; runs: [number, number]; }   // yours first
export const KEEP_FRIEND_GAMES = 200;
export const friendGames = () => list<FriendGame>(GAMES, g => typeof g.code === 'string' && Array.isArray(g.runs) && g.runs.length === 2 && g.runs.every(Number.isFinite));
/** The final screen of a friend game you played in, every play shown. */
export function saveFriendGame(v: CView) {
  const g = v.game, you = v.you === 'creator' ? 0 : v.you === 'opponent' ? 1 : null;
  if (!g || you === null || v.vsCpu || v.status !== 'resolved') return;
  const known = friendGames();
  if (!known.some(x => x.code === v.code)) store(GAMES, [...known, { code: v.code, runs: [g.totals[you], g.totals[1 - you]] }].slice(-KEEP_FRIEND_GAMES));
}

export interface Series { won: number; lost: number; tied: number; }
/** The games of your list against the same player as this one, seen to the end here; null with fewer than two. */
export function seriesWith(rows: readonly CMine[], code: string, seen: readonly FriendGame[]): Series | null {
  const rival = rows.find(m => m.code === code)?.rival;
  if (rival == null) return null;   // the first player on the list is number 0
  const runs = rows.filter(m => m.rival === rival).flatMap(m => seen.find(g => g.code === m.code)?.runs ? [seen.find(g => g.code === m.code)!.runs] : []);
  if (runs.length < 2) return null;
  return { won: runs.filter(r => r[0] > r[1]).length, lost: runs.filter(r => r[0] < r[1]).length, tied: runs.filter(r => r[0] === r[1]).length };
}
const ties = (n: number) => n ? `, ${n} ${n === 1 ? 'tie' : 'ties'}` : '';
/** "You lead 2-1", "They lead 2-1, 1 tie", "Even at 1-1". */
export function seriesWords(s: Series): string {
  return (s.won > s.lost ? `You lead ${s.won}-${s.lost}` : s.won < s.lost ? `They lead ${s.lost}-${s.won}` : `Even at ${s.won}-${s.lost}`) + ties(s.tied);
}
/** The status words of a finished friend game in Your games: "Won 3-2 · You lead 2-1 · Rematch?". Null = not finished, or not seen to the end here. */
export function friendWords(rows: readonly CMine[], m: CMine, seen: readonly FriendGame[]): string | null {
  const g = seen.find(x => x.code === m.code);
  if (!g || m.vsCpu || (m.stage !== 'done' && m.stage !== 'you_played')) return null;
  const s = seriesWith(rows, m.code, seen), word = g.runs[0] > g.runs[1] ? 'Won' : g.runs[0] < g.runs[1] ? 'Lost' : 'Tied';
  return [`${word} ${g.runs.join('-')}`, ...(s ? [seriesWords(s)] : []), m.rematchSent ? 'Rematch sent' : 'Rematch?'].join(' · ');
}
