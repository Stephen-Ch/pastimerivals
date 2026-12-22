import { DECORATION_VERSION } from './logic';
import { OutcomeKey } from './logic';

/** Plan 24: challenge API client. Writes carry the anti-forgery header; private links carry X-Side-Key. */

export interface CPlayer { id: string; year: number; name: string; bats: string; throws: string; bio?: string; }
export interface CSlot { slot: number; choices: CPlayer[]; }
export interface CAtBat {
  index: number; round: number; battingSide: number; pitcher: CPlayer; batter: CPlayer; seed: string; outcome: OutcomeKey; points: number;
  /** Plan 38 (inning games only). Bases hold player ids, index 0 = first. outType only for outs in play and errors. */
  inning?: number; spot?: number; outsBefore?: number; outsAfter?: number; basesBefore?: (string | null)[]; basesAfter?: (string | null)[];
  outType?: 'ground' | 'fly' | 'line' | 'pop' | 'error' | null; scored?: string[]; runnersOut?: string[]; doublePlay?: boolean; sacFly?: boolean;
}
export interface CGame {
  lineups: CPlayer[][]; atBats: CAtBat[]; totals: [number, number]; winner: number; notes: string[];
  /** Plan 38: runs per half inning (index 0 home, 1 visitors), innings played, where each lineup place came from. */
  lineScore?: number[][]; innings?: number; lineupSources?: string[][];
  /** Road to 9: 3 for a manager game; missing = the one-inning game. */
  scheduledInnings?: number;
  /** Deeper calls: steals and changes, in order; missing on games made before them. */
  moves?: GameMove[];
}
/** What happened before at-bat number beforePlay. A steal: in = the runner, out = the man he ran for (the same man when he went himself). */
export interface GameMove { beforePlay: number; inning: number; side: number; kind: 'safe' | 'caught' | 'pitcher' | 'hitter'; in: CPlayer; out: CPlayer; }
export type GameMode = 'classic' | 'inning';
/** Plan 38: era rules of a game (or of a home team being picked). batters = 9 with the DH, 8 when the pitcher bats. */
export interface CEra { dh: boolean; runnerOnSecond: boolean; season: number; batters: number; }
export interface CView {
  code: string; status: 'open' | 'resolved' | 'expired' | 'playing'; you: 'creator' | 'opponent' | 'visitor';
  creatorName: string; opponentName: string | null; expiresUtc: string; canClaim: boolean; rematchOf: string | null;
  yourPicks: CSlot[] | null; game: CGame | null; vsCpu: boolean;
  /** Plan 26: computer level 1-4 (1 for old games). */
  cpuLevel?: number;
  /** Plan 32A: decoration version the game was made with (1 for old games). */
  deco?: number;
  /** Plan 38: missing from older servers = classic. */
  mode?: GameMode;
  era?: CEra | null;
  /** Plan 79: team names (missing on old games: fall back to nicknames), board short names, typed flags (79-A1),
   *  and 4 suggestions for a friend who can claim it (the first is the default). */
  creatorTeam?: string | null; opponentTeam?: string | null; creatorShort?: string | null; opponentShort?: string | null;
  creatorTyped?: boolean; opponentTyped?: boolean; teamChoices?: string[] | null;
  /** Road to 9, 3A: a 3-inning friend game with drafted teams; your own pitching plan; your team of the last game (on a rematch sent to you). */
  drafted?: boolean; yourPlan?: number[] | null; lastTeam?: { picks: CSlot[]; plan: number[] } | null;
}
export type CStage = 'expired_late' | 'expired' | 'result' | 'done' | 'picking' | 'opened' | 'sent' | 'unsent' | 'rematch_sent' | 'you_played' | 'rematch_for_you';
/** Plan 69: stage (null for computer games, missing from older servers) and rematchSent drive the status words. */
export interface CMine { code: string; you: 'creator' | 'opponent'; creatorName: string; opponentName: string | null; createdUtc: string; status: string; vsCpu: boolean; mode?: GameMode;
  stage?: CStage | null; rematchSent?: boolean; creatorTeam?: string | null; opponentTeam?: string | null;
  /** 3B: the same number for the same other player, within one reply; null against the computer or with nobody yet. */
  rival?: number | null; }
export interface CClash { creatorName: string; clashes: { slot: number; id: string; name: string }[]; }
/** Plan 79: teams = 4 team name suggestions (first = default); typedNames = the 79-A1 switch. */
export interface CMe { nickname: string | null; choices: string[]; teams?: string[]; typedNames?: boolean;
  /** 2A: today's date (Eastern), as the server sees it. */
  day?: string; }

/** Road to 9, 1B: a draft card and the twelve sets of offers. */
export interface DraftCard { id: string; year: number; name: string; bats: string; throws: string; line: string; pos: string; bio: string; }
export interface DraftOffer { starters: DraftCard[]; bats: DraftCard[][]; benches: DraftCard[][]; bullpens: DraftCard[][];
  /** 2A: the date of a daily draft. */
  day?: string | null; }
/** Road to 9, 1A: one manager question. Odds are against the pitcher (a bat) or the average of the next hitters (a pitcher). */
export interface CallChoice { slot: number; player: CPlayer; onBase: number; hr: number; k: number;
  /** A steal: the chance to make it (slot 20 = send the man on first, 21 = the fast man runs for him); then player = the runner. */
  safe?: number | null; }
export interface ManagerCall { number: number; kind: 'inning' | 'jam' | 'bat' | 'steal'; beforePlay: number; inning: number; outs: number; bases: (string | null)[]; totals: [number, number];
  pitcher: CPlayer; next: CPlayer[]; keep: CallChoice; options: CallChoice[]; inningsLeft: number;
  /** He has pitched his inning: one of the options it must be. */ mustChange?: boolean;
  /** Men left on that bench or in that bullpen. */ left?: number; }
/** The game up to the open question, or the finished game (token and call null). saved false then = the daily limit refused the save. */
export interface ManagerReply { token: string | null; call: ManagerCall | null; view: CView; key: string | null; saved: boolean; day?: string | null; }

export class ChallengeError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly data?: unknown) { super(message); }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const hit = document.cookie.split('; ').find(c => c.startsWith(name + '='));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

export function keyFor(code: string): string | null {
  try { return localStorage.getItem(`pr-key-${code}`); } catch { return null; }
}

export function saveKey(code: string, key: string) {
  try { localStorage.setItem(`pr-key-${code}`, key); } catch { /* private mode: the link in the URL still works */ }
}

async function fail(r: Response): Promise<never> {
  let code: string | undefined, msg = `Request failed (${r.status})`, data: unknown;
  try { data = await r.json(); code = (data as { error?: string })?.error; if (typeof code === 'string' && code.includes(' ')) msg = code; } catch { /* not JSON */ }
  if (r.status === 429) msg = 'Too many tries. Wait a little and try again.';
  throw new ChallengeError(msg, r.status, code, data);
}

async function get<T>(url: string, code?: string): Promise<T> {
  const headers: Record<string, string> = {};
  const k = code ? keyFor(code) : null;
  if (k) headers['X-Side-Key'] = k;
  const r = await fetch(url, { headers, credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) return fail(r);
  return r.json() as Promise<T>;
}

let xsrfReady: Promise<unknown> | null = null;

async function send<T>(method: string, url: string, body: unknown, retried = false): Promise<T> {
  if (!readCookie('XSRF-TOKEN')) { xsrfReady ??= get<CMe>('/api/me'); await xsrfReady; }
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': readCookie('XSRF-TOKEN') ?? '' },
    body: JSON.stringify(body),
  });
  // The token can go stale (new server keys, cleared cookies): fetch a fresh one and try once more.
  if (r.status === 403 && !retried) { xsrfReady = get<CMe>('/api/me'); await xsrfReady; return send<T>(method, url, body, true); }
  if (!r.ok) return fail(r);
  return r.json() as Promise<T>;
}

/** Plan 29: fire-and-forget funnel count (sent, picking; plan 69: told). Never throws; the creator's private key goes along when we have it. */
async function ping(code: string, step: 'sent' | 'picking' | 'told'): Promise<void> {
  try {
    if (!readCookie('XSRF-TOKEN')) { xsrfReady ??= get<CMe>('/api/me'); await xsrfReady; }
    const headers: Record<string, string> = { 'X-XSRF-TOKEN': readCookie('XSRF-TOKEN') ?? '' };
    const k = keyFor(code);
    if (k) headers['X-Side-Key'] = k;
    await fetch(`/api/challenges/${encodeURIComponent(code)}/${step}`, { method: 'POST', credentials: 'same-origin', headers });
  } catch { /* counting is best effort */ }
}

export interface PickBody { picks: { slot: number; choices: { id: string; year: number }[] }[]; nickname?: string; turnstile?: string; level?: number; deco?: number; mode?: GameMode | 'draft3';
  /** 3A: who pitches innings 1 to 3 (places 0 and 10 to 12). */
  plan?: number[];
  /** Plan 79: the team name (a suggestion, a stored name on a rematch, or a typed name). */
  team?: string;
  /** 2A: the daily game of this date. */
  day?: string; }

/** Plan 38: every body names its mode (the server treats a missing mode as an old app). Inning games are stored as d=3 by the server. */
export function toBody(slots: CSlot[], nickname?: string, mode: GameMode = 'inning'): PickBody {
  return { picks: slots.map(s => ({ slot: s.slot, choices: s.choices.map(c => ({ id: c.id, year: c.year })) })), nickname, deco: Number(DECORATION_VERSION), mode };
}

/** Plan 30: feedback vote (returns the row id, or null) and its one-tap reasons. Never throw. */
async function postJson(url: string, body: unknown, extra?: Record<string, string>): Promise<Response | null> {
  try {
    if (!readCookie('XSRF-TOKEN')) { xsrfReady ??= get<CMe>('/api/me'); await xsrfReady; }
    return await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': readCookie('XSRF-TOKEN') ?? '', ...extra }, body: JSON.stringify(body) });
  } catch { return null; }
}

export const capi = {
  funnel: ping,
  feedback: async (b: { vote: 'up' | 'down'; where: string; level?: number; result?: string; mode?: GameMode }): Promise<string | null> => {
    const r = await postJson('/api/feedback', b);
    try { return r?.ok ? ((await r.json()) as { id: string }).id : null; } catch { return null; }
  },
  feedbackReasons: async (id: string, reasons: string[]) => { await postJson(`/api/feedback/${encodeURIComponent(id)}`, { reasons }); },
  me: () => get<CMe>('/api/me'),
  setName: (nickname: string) => send<{ nickname: string }>('PUT', '/api/me', { nickname }),
  view: (code: string) => get<CView>(`/api/challenges/${encodeURIComponent(code)}`, code),
  mine: () => get<CMine[]>('/api/challenges/mine'),
  similar: (id: string, year: number, role: 'bat' | 'pit') => get<CPlayer[]>(`/api/challenges/similar?id=${encodeURIComponent(id)}&year=${year}&role=${role}`),
  quickpick: () => get<CSlot[]>('/api/challenges/quickpick'),
  /** Plan 38: an inning team. batters given (the friend: size fixed by the game) or not (home side: the server sizes it by era). */
  quickpickInning: (batters?: number) => get<{ era: CEra | null; batters: number; slots: CSlot[] }>(`/api/challenges/quickpick?mode=inning${batters ? `&batters=${batters}` : ''}`),
  /** Plan 38: era rules for a home team being picked (first choices: pitcher, then batters). */
  era: (pitcher: CPlayer, batters: CPlayer[]) => get<CEra>(`/api/challenges/era?p=${encodeURIComponent(`${pitcher.id}:${pitcher.year}`)}`
    + batters.map(b => `&b=${encodeURIComponent(`${b.id}:${b.year}`)}`).join('')),
  create: (b: PickBody) => send<{ code: string; key: string }>('POST', '/api/challenges', b),
  lock: (code: string, b: PickBody) => send<{ key: string; view: CView }>('POST', `/api/challenges/${encodeURIComponent(code)}/lock`, b),
  computer: (b: PickBody) => send<{ code: string; key: string; view: CView }>('POST', '/api/challenges/computer', b),
  draft: (daily = false, friend: string | null = null) => get<DraftOffer>(`/api/challenges/draft${daily ? '?daily=true' : friend ? `?friend=${encodeURIComponent(friend)}` : ''}`, friend ?? undefined),
  managerStart: (b: PickBody) => send<ManagerReply>('POST', '/api/challenges/computer/start', b),
  managerCall: (token: string, answer: number) => send<ManagerReply>('POST', '/api/challenges/computer/call', { token, answer }),
  rematch: (code: string, b: PickBody) => send<{ code: string; key: string }>('POST', `/api/challenges/${encodeURIComponent(code)}/rematch`, b),
  /** Plan 79-A1: null when the server takes the name, else the message to show ("Try another name."). */
  checkTeam: async (team: string): Promise<string | null> => {
    const r = await postJson('/api/challenges/check-team', { team });
    if (r?.status === 204) return null;
    if (r?.status === 429) return 'Too many tries. Wait a little and try again.';
    try { return ((await r?.json()) as { error?: string })?.error ?? 'Try another name.'; } catch { return 'Try another name.'; }
  },
  /** Plan 79-A1: report the typed name of one side (0 creator, 1 friend). Sends the private key when we have it (so the server knows the other player). */
  reportName: async (code: string, side: 0 | 1): Promise<boolean> => {
    const k = keyFor(code);
    const r = await postJson(`/api/challenges/${encodeURIComponent(code)}/report-name`, { side }, k ? { 'X-Side-Key': k } : undefined);
    return !!r?.ok;
  },
};

/** Public link (send to the friend) and private link (secret after #, never reaches the server or logs). */
export function links(origin: string, code: string, key: string | null) {
  return { share: `${origin}/c/${code}`, private: key ? `${origin}/c/${code}#k=${key}` : null };
}

/** Reads a private key from the URL fragment, saves it, and removes it from the address bar. */
export function takeKeyFromHash(code: string) {
  if (typeof location === 'undefined') return;
  if (!/k=/.test(location.hash)) return;
  const m = /k=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(location.hash);
  if (m) saveKey(code, m[1]);
  // Always clear the fragment, valid or not, so a key never lingers in the address bar.
  try { history.replaceState(history.state, '', location.pathname); } catch { /* fine */ }
}

/** How many at-bats this viewer has already watched, so reopening continues instead of spoiling. */
export function watched(code: string): number {
  try { return Number(localStorage.getItem(`pr-watched-${code}`) ?? '0') || 0; } catch { return 0; }
}
export function setWatched(code: string, n: number) {
  try { localStorage.setItem(`pr-watched-${code}`, String(n)); } catch { /* fine */ }
}
