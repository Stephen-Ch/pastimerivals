import type { CView } from './challenge-api';

/** Road to 9, 2A and 2B: your games against the computer and the daily game, kept on this device only. Every change is read, made and written in one go. */
export type Result = 'W' | 'L' | 'T';
type Runs = [number, number];   // yours first
/** open = started; saved = finished on the server, last plays not watched yet; done = the first result, which stands; lost = dropped for another game. */
export interface DailyEntry { state: 'open' | 'saved' | 'done' | 'lost'; code: string | null; result?: Result; runs?: Runs; }
interface GameEntry { code: string; day?: string; result?: Result; runs?: Runs; }
export interface GameRecord {
  v: 1; wins: number; losses: number; ties: number;
  /** The highest computer level beaten (0 = none). */
  best: number;
  wonWith: Record<string, { name: string; wins: number }>; daily: Record<string, DailyEntry>;
  /** Games started here, oldest first. A game not on this list never counts. */
  games: GameEntry[];
}

const KEY = 'pr_record';
export const KEEP_GAMES = 200;
const empty = (): GameRecord => ({ v: 1, wins: 0, losses: 0, ties: 0, best: 0, wonWith: {}, daily: {}, games: [] });

export function loadRecord(): GameRecord {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as GameRecord | null;
    return x?.v === 1 && Array.isArray(x.games) && x.daily && x.wonWith && [x.wins, x.losses, x.ties, x.best].every(Number.isFinite) ? x : empty();
  } catch { return empty(); }
}
function change(f: (r: GameRecord) => void) {
  const r = loadRecord();
  f(r);
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* private mode: play on without a record */ }
}

/** A game against the computer started on this device (day = the daily game of that date). */
export function startGame(code: string, day?: string | null) {
  change(r => {
    if (!r.games.some(g => g.code === code)) r.games = [...r.games, day ? { code, day } : { code }].slice(-KEEP_GAMES);
    if (day && r.daily[day]?.state !== 'done') r.daily[day] = { state: 'open', code };
  });
}

/** The final screen, every play shown. stored = the server kept the game, so it can be opened again. */
export function finishGame(v: CView, stored: boolean) {
  const g = v.game;
  if (!g || v.you !== 'creator' || !v.vsCpu || v.status !== 'resolved') return;
  change(r => {
    const entry = r.games.find(x => x.code === v.code);
    if (!entry || entry.result) return;
    const result: Result = g.winner === 0 ? 'W' : g.winner === 1 ? 'L' : 'T', runs: Runs = [g.totals[0], g.totals[1]], day = dayOfGame(r, v.code);
    entry.result = result; entry.runs = runs;
    if (day && r.daily[day]?.state === 'done') return;   // a second go at the day in another tab: the first result stands
    if (result === 'W') r.wins++; else if (result === 'L') r.losses++; else r.ties++;
    if (day) r.daily[day] = { state: 'done', code: stored ? v.code : null, result, runs };
    if (result !== 'W') return;
    if (!day) r.best = Math.max(r.best, v.cpuLevel ?? 1);
    for (const p of g.lineups[0]) r.wonWith[p.id] = { name: p.name, wins: (r.wonWith[p.id]?.wins ?? 0) + 1 };
  });
}

// ---- The daily game ----
export const openDay = (r: GameRecord, day: string): DailyEntry | null => r.daily[day] ?? null;
export const dayOfGame = (r: GameRecord, code: string): string | null => r.games.find(g => g.code === code)?.day ?? Object.keys(r.daily).find(d => r.daily[d].code === code) ?? null;
const move = (day: string, to: (e: DailyEntry) => DailyEntry) => change(r => { const e = r.daily[day]; if (e && e.state !== 'done') r.daily[day] = to(e); });
export const saveDay = (day: string, code: string) => move(day, () => ({ state: 'saved', code }));
export const dropDay = (day: string) => move(day, () => ({ state: 'lost', code: null }));
/** The server could not carry the game on: the day can be drafted again. */
export const forgetDay = (day: string) => change(r => { if (r.daily[day]?.state !== 'done') delete r.daily[day]; });

const dayBefore = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10); };
function runTo(r: GameRecord, day: string): number { let n = 0; for (let d = day; r.daily[d]?.state === 'done'; d = dayBefore(d)) n++; return n; }
/** Days in a row with a finished daily game, won or lost, up to today (or yesterday while today's is still to play). */
export const streak = (r: GameRecord, today: string): number => runTo(r, today) || (r.daily[today]?.state === 'lost' ? 0 : runTo(r, dayBefore(today)));
export const bestStreak = (r: GameRecord): number => Math.max(0, ...Object.keys(r.daily).map(d => runTo(r, d)));

// ---- Words ----
const VERB: Record<Result, string> = { W: 'won', L: 'lost', T: 'tied' };
const score = (runs: Runs) => runs.join('-');
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const daysInARow = (n: number) => n > 1 ? `${n} days in a row` : '';
/** "Won 4-2" for a game finished on this device. */
export function resultWords(r: GameRecord, code: string): string | null {
  const g = r.games.find(x => x.code === code);
  return g?.result && g.runs ? cap(`${VERB[g.result]} ${score(g.runs)}`) : null;
}
export const dayResult = (e: DailyEntry | null): string | null => e?.result && e.runs ? `${VERB[e.result]} ${score(e.runs)}` : null;
/** The button to today's game: it says how the day went, once it is played. */
export function todayWords(r: GameRecord, day: string | null): string {
  const e = day ? openDay(r, day) : null;
  return e?.state === 'done' ? `Today: ${dayResult(e) ?? 'done'}` : e?.state === 'open' || e?.state === 'saved' ? "Finish today's game" : "Today's game";
}
/** Today's date in the East, by this device's clock (only for words; the server decides which day it is). */
export const easternDay = (now = new Date()): string | null => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); } catch { return null; } };
export function recordLine(r: GameRecord, today: string | null): string | null {
  if (!(r.wins + r.losses + r.ties)) return null;
  return [`Record ${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`, today ? daysInARow(streak(r, today)) : ''].filter(Boolean).join(' · ');
}
export const topPlayers = (r: GameRecord, n: number) => Object.values(r.wonWith).sort((a, b) => b.wins - a.wins).slice(0, n);
/** "Dec 22" for 2026-12-22, whatever the device's time zone. */
export const dayWords = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`; };
export function dailyShare(day: string, result: Result, runs: Runs, inARow: number): string {
  return [`Pastime Rivals, today's game for ${dayWords(day)}: I ${VERB[result]} ${score(runs)}.`, inARow > 1 ? `${daysInARow(inARow)}.` : '', 'Same players and same opponent for everyone. Your turn:'].filter(Boolean).join(' ');
}
