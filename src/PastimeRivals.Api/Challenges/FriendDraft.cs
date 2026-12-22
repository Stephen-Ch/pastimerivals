using System.Security.Cryptography;
using System.Text;
using PastimeRivals.Engine;

namespace PastimeRivals.Api.Challenges;

/// <summary>
/// Road to 9, 3A: a 3-inning friend game with drafted teams. Thirteen places a side: 0 the starter, 1 to 9 the order, 10 to 12 the relievers,
/// and a plan: who pitches innings 1 to 3. Both teams and plans are set before play; nobody makes a call during the game.
/// </summary>
public static class FriendDraft
{
    /// <summary>The app's word for this game on the wire. It is stored as an inning game with its own decoration number, so no column is added.</summary>
    public const string Word = "draft3";
    public const int Deco = 4, RulesVersion = 3, Slots = 13, FirstReliever = 10, PlanSlot = 21;
    public const string Shape = "Pick 1 starting pitcher, 9 batters and 3 relievers.", PlanShape = "Pick a pitcher for each of the 3 innings. A pitcher who leaves cannot come back.";

    public static bool IsPitcherSlot(int slot) => slot == 0 || slot >= FirstReliever;

    /// <summary>The invited friend's cards: one fixed deal per game, clear of the challenger's players. Dealing again would show, by who never comes up, whom the challenger has.</summary>
    public static DraftOffers? OffersFor(IMatchupOracle oracle, string secret, string code, IEnumerable<string> challenger) =>
        Draft(oracle, DailyGame.Random(secret, $"friend:{code}", "draft"), challenger);

    /// <summary>The challenger's cards: a fresh deal each time.</summary>
    public static DraftOffers? NewOffers(IMatchupOracle oracle, Func<int, int> next) => Draft(oracle, next);

    /// <summary>The friend game's cards: starter, bats and bench from the "Good" pool; relievers from the best third. Null while a pool is empty.</summary>
    private static DraftOffers? Draft(IMatchupOracle oracle, Func<int, int> next, IEnumerable<string>? taken = null)
    {
        var used = new HashSet<string>(taken ?? Array.Empty<string>());
        PickRef? Take(Func<PickRef?> draw) { var p = draw(); if (p is not null) used.Add(p.Id); return p; }
        PickRef? Good(bool pit) => Take(() => Rules.DrawAtLevel(oracle, pit, ManagerRules.DraftLevel, used, next));
        var pool = new[] { oracle.Relievers() };
        PickRef? Relief() => Take(() => Rules.DrawRandom(pool, used, next));
        static List<PickRef>? Many(int n, Func<PickRef?> one)
        {
            var l = new List<PickRef>();
            for (var i = 0; i < n; i++) { if (one() is not { } p) return null; l.Add(p); }
            return l;
        }
        static List<IReadOnlyList<PickRef>>? Sets(int n, Func<List<PickRef>?> one)
        {
            var l = new List<IReadOnlyList<PickRef>>();
            for (var i = 0; i < n; i++) { if (one() is not { } p) return null; l.Add(p); }
            return l;
        }
        var starters = Many(ManagerRules.Choices, () => Good(true));
        var bats = Sets(ManagedGame.LineupLength, () => Many(ManagerRules.Choices, () => Good(false)));
        var benches = Sets(ManagerRules.Choices, () => Many(ManagerRules.BenchSize, () => Good(false)));
        var pens = Sets(ManagerRules.Choices, () => Many(ManagerRules.PenSize, Relief));
        return starters is null || bats is null || benches is null || pens is null ? null : new DraftOffers(starters, bats, benches, pens);
    }

    public static string? Validate(IReadOnlyList<SlotPick>? picks, IReadOnlyList<int>? plan)
    {
        if (picks is null || picks.Count != Slots || picks.Any(p => p?.Choices is not { Count: 1 } || p.Choices[0] is null)) return Shape;
        if (!picks.Select(p => p.Slot).Order().SequenceEqual(Enumerable.Range(0, Slots))) return Shape;
        if (picks.Any(p => string.IsNullOrWhiteSpace(p.Choices[0].Id) || p.Choices[0].Id.Length > 12 || p.Choices[0].Year is < 1871 or > 2100)) return "Bad player.";
        if (picks.Select(p => p.Choices[0].Id).Distinct().Count() != Slots) return "No player twice on one side.";
        return PlanOk(plan) ? null : PlanShape;
    }

    private static bool PlanOk(IReadOnlyList<int>? plan) => plan is { Count: ManagedGame.ScheduledInnings } && plan.All(p => p >= 0 && p < Slots && IsPitcherSlot(p))
        && !(plan[0] == plan[2] && plan[1] != plan[0]);

    /// <summary>Who pitches an inning: the plan, then the relievers not used yet, in order; the last of them stays. A starter left out never comes in.</summary>
    public static int PitcherIn(IReadOnlyList<int> plan, int inning)
    {
        if (inning <= plan.Count) return plan[inning - 1];
        var order = plan.Concat(Enumerable.Range(FirstReliever, Slots - FirstReliever).Except(plan)).ToList();
        return order[Math.Min(inning, order.Count) - 1];
    }

    // ---- The plan is kept beside the picks: rows 21 to 23, the place in "year". ----
    public static IEnumerable<StoredPick> PlanRows(int side, IReadOnlyList<int> plan) => plan.Select((slot, i) => new StoredPick(side, PlanSlot + i, 0, "plan", slot));
    public static List<int> PlanOf(IEnumerable<StoredPick> rows, int side) => rows.Where(p => p.Side == side && p.Slot is >= PlanSlot and < PlanSlot + ManagedGame.ScheduledInnings).OrderBy(p => p.Slot).Select(p => p.Year).ToList();
    /// <summary>The players only. Every reader of stored picks goes through this.</summary>
    public static IEnumerable<StoredPick> Players(IEnumerable<StoredPick> rows) => rows.Where(p => p.Slot < PlanSlot);
    private static List<PickRef> TeamOf(IEnumerable<StoredPick> rows, int side) => Players(rows).Where(p => p.Side == side).OrderBy(p => p.Slot).Select(p => new PickRef(p.PlayerId, p.Year)).ToList();

    /// <summary>Plays the game. The challenger (side 0) is home and keeps a player both have; the friend gets another one from the same pool the cards come from.</summary>
    public static GameResult Play(IReadOnlyList<StoredPick> all, ulong seed, IMatchupOracle oracle, EraRules era)
    {
        List<PickRef> home = TeamOf(all, 0), away = TeamOf(all, 1);
        var plans = new[] { PlanOf(all, 0), PlanOf(all, 1) };
        if (home.Count != Slots || away.Count != Slots || !plans.All(PlanOk)) throw new InvalidOperationException("Not a drafted friend game.");
        var from = Enumerable.Range(0, 2).Select(_ => Enumerable.Range(0, Slots).Select(i => i >= FirstReliever ? "pen" : "pick").ToArray()).ToArray();
        var notes = new List<string>();
        var rng = new SeededRandom(seed ^ 0xD19D19D19D19UL);
        int Next(int n) => Math.Min(n - 1, (int)(rng.NextDouble() * n));
        var taken = home.Concat(away).Select(p => p.Id).ToHashSet();
        for (var i = 0; i < Slots; i++)
        {
            var him = away[i];
            if (home.All(h => h.Id != him.Id)) continue;
            var other = (i >= FirstReliever ? Rules.DrawRandom(new[] { oracle.Relievers() }, taken, Next) : null)
                ?? Rules.DrawAtLevel(oracle, IsPitcherSlot(i), ManagerRules.DraftLevel, taken, Next) ?? throw new InvalidOperationException("No free player left.");
            taken.Add(other.Id);
            away[i] = other;
            if (i < FirstReliever) from[1][i] = "swap";
            notes.Add($"{him.Id} was picked by both sides; the friend used {other.Id} instead.");
        }
        var table = new ManagerRules.Table(home, away, oracle);
        var s = ManagedGame.Play(table.Setup(era, n => Rules.SeedFor(seed, n)) with { Managed = false, PitcherFor = (side, inning) => PitcherIn(plans[side], inning) }, Array.Empty<int>());
        if (s.Capped) notes.Add("The game was cut short by a safety limit.");
        var teams = new[] { home, away };
        var lineups = teams.Select((t, side) => (IReadOnlyList<LineupEntry>)t.Select((p, i) => new LineupEntry(p.Id, p.Year, from[side][i])).ToList()).ToList();
        return new GameResult(seed, teams.Select(t => t.ToArray()).ToArray(), ManagerRules.AtBats(s.Plays, table), s.Totals, s.Winner, notes, new InningData(RulesVersion, era, lineups, s.LineScore, s.Innings));
    }
}
