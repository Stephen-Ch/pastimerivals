// Road to 9, 2A and 2B: the daily game and the record kept on this device.
import { bestStreak, dailyShare, dayOfGame, dayWords, dropDay, finishGame, forgetDay, KEEP_GAMES, loadRecord, openDay, recordLine, resultWords, saveDay, startGame, streak, topPlayers } from './record';
import { sinceText } from './manager';
import { MG_VIEW } from './manager-fixture';
import type { CView } from './challenge-api';

const view = (code: string, winner = 0, o: Partial<CView> = {}): CView => ({ ...MG_VIEW, code, cpuLevel: 2, ...o, game: { ...MG_VIEW.game!, winner, totals: winner === 0 ? [4, 2] : winner === 1 ? [1, 3] : [2, 2] } });
const played = (code: string, winner = 0, day?: string) => { startGame(code, day); finishGame(view(code, winner), true); };
beforeEach(() => localStorage.clear()); afterEach(() => vi.restoreAllMocks());

describe('road to 9, 2B: record', () => {
  it('counts a game once, however often its final screen shows', () => {
    played('a'); finishGame(view('a'), true); startGame('a'); finishGame(view('a'), true);
    played('b', 1); played('c', -1);
    const r = loadRecord(); expect([r.wins, r.losses, r.ties]).toEqual([1, 1, 1]); expect(resultWords(r, 'a')).toBe('Won 4-2'); expect(resultWords(r, 'b')).toBe('Lost 1-3'); expect(resultWords(r, 'c')).toBe('Tied 2-2'); expect(resultWords(r, 'z')).toBeNull();
  });
  it('a game this device did not start, a friend game or someone else\'s never counts', () => {
    finishGame(view('x'), true);
    startGame('y'); finishGame(view('y', 0, { you: 'visitor' }), true); finishGame(view('y', 0, { vsCpu: false }), true); finishGame(view('y', 0, { status: 'playing' }), true);
    expect(loadRecord().wins).toBe(0);
  });
  it(`keeps the last ${KEEP_GAMES} games; the totals keep all; a dropped game never counts again`, () => {
    for (let i = 0; i <= KEEP_GAMES; i++) played('g' + i);
    const r = loadRecord(); expect(r.wins).toBe(KEEP_GAMES + 1); expect(r.games.length).toBe(KEEP_GAMES); expect(resultWords(r, 'g0')).toBeNull();
    finishGame(view('g0'), true); expect(loadRecord().wins).toBe(KEEP_GAMES + 1);
  });
  it('best level: the highest one beaten, never by a loss or a daily game', () => {
    startGame('a'); finishGame(view('a', 0, { cpuLevel: 3 }), true); startGame('b'); finishGame(view('b', 1, { cpuLevel: 4 }), true); startGame('c', '2026-12-22'); finishGame(view('c', 0, { cpuLevel: 4 }), true);
    expect(loadRecord().best).toBe(3);
  });
  it('names the players you win most with, from your side only', () => {
    played('a'); played('b'); played('c', 1);
    const top = topPlayers(loadRecord(), 3); expect(top.length).toBe(3); expect(top.every(t => t.wins === 2)).toBe(true);
    expect(MG_VIEW.game!.lineups[0].map(p => p.name)).toContain(top[0].name);
  });
  it('storage blocked or full of nonsense: an empty record, no crash', () => {
    for (const bad of ['{', '[]', '7', '{"v":1,"games":4}']) { localStorage.setItem('pr_record', bad); expect(loadRecord().wins).toBe(0); }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('no'); }); vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('no'); });
    startGame('a'); finishGame(view('a'), true); expect(loadRecord().wins).toBe(0);
  });
  it('one short line', () => {
    expect(recordLine(loadRecord(), '2026-12-22')).toBeNull();
    played('a'); played('b', 1); played('c', -1); expect(recordLine(loadRecord(), '2026-12-22')).toBe('Record 1-1-1');
    played('d', 0, '2026-12-21'); played('e', 1, '2026-12-22'); expect(recordLine(loadRecord(), '2026-12-22')).toBe('Record 2-2-1 · 2 days in a row');
  });
});

describe('road to 9, 2A: one try a day', () => {
  const D = '2026-12-22';
  it('open, then saved, then done; the first result stands', () => {
    startGame('a', D); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'open', code: 'a' });
    saveDay(D, 'a'); expect(openDay(loadRecord(), D)!.state).toBe('saved'); expect(dayOfGame(loadRecord(), 'a')).toBe(D);
    finishGame(view('a'), true); expect(openDay(loadRecord(), D)).toEqual({ state: 'done', code: 'a', result: 'W', runs: [4, 2] });
    saveDay(D, 'a'); dropDay(D); startGame('b', D); finishGame(view('b', 1), true); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'done', result: 'W' });
  });
  it('a game the server did not keep is done without an address', () => { startGame('a', D); finishGame(view('a'), false); expect(openDay(loadRecord(), D)).toMatchObject({ state: 'done', code: null }); });
  it('the same day finished in two tabs: one result, counted once, never as an ordinary win', () => {
    startGame('a', D); startGame('b', D); finishGame(view('a', 1), true); finishGame(view('b', 0, { cpuLevel: 2 }), true);
    const r = loadRecord(); expect([r.wins, r.losses, r.best]).toEqual([0, 1, 0]); expect(openDay(r, D)).toMatchObject({ code: 'a', result: 'L' }); expect(resultWords(r, 'b')).toBe('Won 4-2'); expect(dayOfGame(r, 'b')).toBe(D);
  });
  it('dropped = the day is gone; a game that ran out gives it back', () => {
    startGame('a', D); dropDay(D); expect(openDay(loadRecord(), D)!.state).toBe('lost'); expect(streak(loadRecord(), D)).toBe(0);
    forgetDay('2026-12-21'); startGame('b', '2026-12-23'); forgetDay('2026-12-23'); expect(openDay(loadRecord(), '2026-12-23')).toBeNull();
  });
  it('streak: win, loss and tie all count; a missed day ends it; across months, years and clock changes', () => {
    played('a', 0, '2026-12-30'); played('b', 1, '2026-12-31'); played('c', -1, '2027-01-01'); expect(streak(loadRecord(), '2027-01-01')).toBe(3);
    expect(streak(loadRecord(), '2027-01-02'), 'today not played yet').toBe(3);
    startGame('d', '2027-01-02'); expect(streak(loadRecord(), '2027-01-02'), 'today open').toBe(3);
    expect(streak(loadRecord(), '2027-01-03'), 'missed one').toBe(0);
    localStorage.clear(); for (const d of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-10-31', '2026-11-01', '2026-11-02']) played(d, 0, d);
    expect(streak(loadRecord(), '2026-03-09')).toBe(3); expect(streak(loadRecord(), '2026-11-02')).toBe(3); expect(bestStreak(loadRecord())).toBe(3);
  });
  it('Tuesday finished first, then Monday: two days', () => { played('t', 0, '2026-12-22'); expect(streak(loadRecord(), '2026-12-22')).toBe(1); played('m', 0, '2026-12-21'); expect(streak(loadRecord(), '2026-12-22')).toBe(2); expect(bestStreak(loadRecord())).toBe(2); });
  it('words: the date and the share text, with no player names', () => {
    expect(dayWords(D)).toBe('Dec 22'); expect(dayWords('2027-01-01')).toBe('Jan 1');
    expect(dailyShare(D, 'W', [4, 2], 3)).toBe("Pastime Rivals, today's game for Dec 22: I won 4-2. 3 days in a row. Same players and same opponent for everyone. Your turn:");
    expect(dailyShare(D, 'L', [1, 3], 1)).toBe("Pastime Rivals, today's game for Dec 22: I lost 1-3. Same players and same opponent for everyone. Your turn:");
  });
});

describe('road to 9, round 1 screens: "Just now"', () => {
  it('names the plays that scored; without any, the latest four', () => {
    const plays = MG_VIEW.game!.atBats, names = new Map(plays.map(a => [a.batter.id, a.batter.name]));
    const quiet = plays.filter(a => !a.points), scored = plays.filter(a => a.points);
    expect(sinceText(quiet, names).split(', ').length).toBe(4);
    const t = sinceText(plays, names); for (const a of scored) expect(t).toContain(a.batter.name.split(' ').at(-1)); expect(t).toMatch(/run/);
    expect(sinceText([], names)).toBe('');
  });
});
