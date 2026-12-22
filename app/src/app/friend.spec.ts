// Road to 9, 3A and 3B: the pure rules of a drafted friend game and of the score between two players.
import type { CGame, CMine, CView } from './challenge-api';
import { changePlan, dropFriendDraft, FIRST_PLAN, FRIEND_TAPS, friendGames, friendPicks, friendWords, keepFriendDraft, loadFriendDraft, nowPitching, Plan, planOptions, saveFriendGame, seriesWith, seriesWords } from './friend';
import { MG_DRAFT, MG_VIEW } from './manager-fixture';

const TAPS = [1, 0, 1, 2, 0, 1, 2, 0, 1, 2, 1];
beforeEach(() => localStorage.clear());

describe('road to 9, 3A: draft and plan', () => {
  it('11 taps make 13 places and never a bench player', () => {
    const p = friendPicks(MG_DRAFT, TAPS);
    expect(FRIEND_TAPS).toBe(11); expect(p.map(s => s.slot)).toEqual(Array.from({ length: 13 }, (_, i) => i));
    expect(p[9].choices[0].id).toBe(MG_DRAFT.bats[8][2].id);
    expect(p.slice(10).map(s => s.choices[0].id)).toEqual(MG_DRAFT.bullpens[1].map(c => c.id));
  });
  it('a pitcher who left is never offered again, and an earlier change repairs what comes after', () => {
    expect(planOptions([0, 10, 11], 0)).toEqual([0, 10, 11, 12]);
    expect(planOptions([0, 10, 11], 1)).toEqual([0, 10, 11, 12]);
    expect(planOptions([0, 10, 11], 2)).toEqual([10, 11, 12]);
    expect(changePlan([0, 10, 11], 0, 11)).toEqual([11, 10, 10]);
    expect(changePlan([0, 0, 0], 1, 12)).toEqual([0, 12, 12]);
    for (const a of [0, 10, 11, 12]) for (const b of [0, 10, 11, 12]) for (const c of [0, 10, 11, 12]) {
      let p: Plan = FIRST_PLAN; p = changePlan(p, 2, planOptions(p, 2).includes(c) ? c : p[2]); p = changePlan(p, 1, b); p = changePlan(p, 0, a);
      expect([0, 1, 2].every(i => planOptions(p, i).includes(p[i])), p.join()).toBe(true);
    }
  });
  it('a new pitcher is named at the first batter he faces, once', () => {
    const g = MG_VIEW.game!, said = g.atBats.map((_, i) => nowPitching(g, i)).flatMap((t, i) => t ? [`${i} ${t}`] : []);
    expect(said).toEqual(['3 Jason Motte now pitching.', '16 Steve Mingori now pitching.']);
    expect(nowPitching(g, 99)).toBeNull(); expect(nowPitching(null, 0)).toBeNull();
  });
  it('a draft is kept per game, five at most, and leaves the manager drafts alone', () => {
    localStorage.setItem('pr_manager_draft_2', 'mine'); localStorage.setItem('pr_last_team_2', 'team');
    keepFriendDraft({ id: 'A', offer: MG_DRAFT, taps: [1], plan: FIRST_PLAN }); keepFriendDraft({ id: 'new', offer: MG_DRAFT, taps: [2, 2], plan: [0, 0, 0] });
    expect(loadFriendDraft('A')!.taps).toEqual([1]); expect(loadFriendDraft('new')!.plan).toEqual([0, 0, 0]);
    dropFriendDraft('A'); expect(loadFriendDraft('A')).toBeNull(); expect(loadFriendDraft('new')).not.toBeNull();
    for (let i = 0; i < 9; i++) keepFriendDraft({ id: 'g' + i, offer: MG_DRAFT, taps: [], plan: FIRST_PLAN });
    expect(loadFriendDraft('g3')).toBeNull(); expect(loadFriendDraft('g4')).not.toBeNull();
    keepFriendDraft({ id: 'bad', offer: MG_DRAFT, taps: [], plan: [0, 10, 0] }); expect(loadFriendDraft('bad')).toBeNull();
    expect([localStorage.getItem('pr_manager_draft_2'), localStorage.getItem('pr_last_team_2')]).toEqual(['mine', 'team']);
  });
});

describe('road to 9, 3B: the score between two players', () => {
  const row = (code: string, rival: number | null, o: Partial<CMine> = {}): CMine => ({ code, rival, you: 'creator', creatorName: 'A', opponentName: 'B', createdUtc: '2026-12-22T10:00:00Z', status: 'resolved', vsCpu: false, mode: 'inning', stage: 'done', rematchSent: false, ...o });
  const view = (code: string, you: CView['you'], totals: [number, number], o: Partial<CView> = {}): CView => ({ ...MG_VIEW, code, you, vsCpu: false, game: { ...MG_VIEW.game!, totals } as CGame, ...o });
  it('counts seen games against the same player only, from your own side', () => {
    const rows = [row('a', 0), row('b', 0, { you: 'opponent' }), row('c', 0), row('d', 1), row('e', 0), row('cpu', null, { vsCpu: true, stage: null })];
    saveFriendGame(view('a', 'creator', [3, 2])); saveFriendGame(view('b', 'opponent', [1, 4]));
    expect(seriesWith(rows, 'a', friendGames())).toEqual({ won: 2, lost: 0, tied: 0 });
    saveFriendGame(view('c', 'creator', [0, 1])); saveFriendGame(view('d', 'creator', [0, 9]));
    expect(seriesWith(rows, 'c', friendGames())).toEqual({ won: 2, lost: 1, tied: 0 });   // e: not seen here
    expect(seriesWith(rows, 'd', friendGames())).toBeNull(); expect(seriesWith(rows, 'cpu', friendGames())).toBeNull(); expect(seriesWith([], 'a', friendGames())).toBeNull();
  });
  it('a visitor, a computer game and an unfinished game are never kept; the first look stands', () => {
    saveFriendGame(view('v', 'visitor', [3, 2])); saveFriendGame(view('k', 'creator', [3, 2], { vsCpu: true })); saveFriendGame(view('p', 'creator', [3, 2], { status: 'playing' }));
    expect(friendGames()).toEqual([]);
    saveFriendGame(view('a', 'creator', [3, 2])); saveFriendGame(view('a', 'creator', [9, 9])); expect(friendGames()).toEqual([{ code: 'a', runs: [3, 2] }]);
    localStorage.setItem('pr_friend_games', '{"x":1}'); expect(friendGames()).toEqual([]);
  });
  it('the words, on a final and on a list row', () => {
    expect(seriesWords({ won: 2, lost: 1, tied: 0 })).toBe('You lead 2-1'); expect(seriesWords({ won: 1, lost: 2, tied: 0 })).toBe('They lead 2-1');
    expect(seriesWords({ won: 2, lost: 1, tied: 1 })).toBe('You lead 2-1, 1 tie'); expect(seriesWords({ won: 1, lost: 1, tied: 2 })).toBe('Even at 1-1, 2 ties');
    const rows = [row('a', 1), row('b', 1, { rematchSent: true }), row('n', 1, { stage: 'result' })], seen = [{ code: 'a', runs: [3, 2] as [number, number] }, { code: 'b', runs: [0, 1] as [number, number] }];
    expect(friendWords(rows, rows[0], seen)).toBe('Won 3-2 · Even at 1-1 · Rematch?'); expect(friendWords(rows, rows[1], seen)).toBe('Lost 0-1 · Even at 1-1 · Rematch sent');
    expect(friendWords(rows, rows[2], [...seen, { code: 'n', runs: [5, 0] }])).toBeNull();   // a result not opened yet stays a surprise
    expect(friendWords([rows[0]], rows[0], [seen[0]])).toBe('Won 3-2 · Rematch?');
  });
});
