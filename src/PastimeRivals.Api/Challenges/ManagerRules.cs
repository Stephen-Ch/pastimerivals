using System.Buffers.Binary;
using System.Security.Cryptography;
using PastimeRivals.Engine;

namespace PastimeRivals.Api.Challenges;

/// <summary>Road to 9: what the draft puts on the table. Every player appears once.</summary>
public sealed record DraftOffers(IReadOnlyList<PickRef> Starters, IReadOnlyList<IReadOnlyList<PickRef>> Bats, IReadOnlyList<IReadOnlyList<PickRef>> Benches, IReadOnlyList<IReadOnlyList<PickRef>> Bullpens);

/// <summary>Road to 9: rules of the 3-inning manager game around the engine: draft, team check, seeds, odds, and the stored result.</summary>
public static class ManagerRules
{
    public const int RulesVersion = 4, FirstRulesVersion = 2, Choices = 3, BenchSize = 3, PenSize = 3, DraftLevel = 2, SeedBytes = 32;
    public const string Shape = "Pick 1 starting pitcher, 9 batters, 3 bench bats and 3 relievers.";

    public static bool IsPitcherSlot(int slot) => slot == 0 || slot >= ManagedGame.FirstReliever;

    /// <summary>How many of the best relief seasons count as closers (never more than half the list).</summary>
    public const int Closers = 150;
    /// <summary>The level a bench star is drawn from, whatever the computer's level.</summary>
    public const int StarLevel = 4;

    /// <summary>
    /// Starter and bats from the "Good" pool whatever the computer's level. Each bench: a star, a fast man, an ordinary bat (slots 10 to 12).
    /// Each bullpen: a closer and two ordinary relievers (slots 13 to 15). Null while a pool is empty.
    /// </summary>
    public static DraftOffers? Draft(IMatchupOracle oracle, Func<int, int> next)
    {
        var used = new HashSet<string>();
        PickRef? Take(PickRef? p) { if (p is not null) used.Add(p.Id); return p; }
        PickRef? Good(bool pit) => Take(Rules.DrawAtLevel(oracle, pit, DraftLevel, used, next));
        static List<PickRef>? All(params PickRef?[] l) => l.Any(p => p is null) ? null : l.Select(p => p!).ToList();
        static List<IReadOnlyList<PickRef>>? Sets(int n, Func<List<PickRef>?> one)
        {
            var l = new List<IReadOnlyList<PickRef>>();
            for (var i = 0; i < n; i++) { if (one() is not { } p) return null; l.Add(p); }
            return l;
        }
        var starters = All(Good(true), Good(true), Good(true));
        var bats = Sets(ManagedGame.LineupLength, () => All(Good(false), Good(false), Good(false)));
        var benches = Sets(Choices, () => Bench(oracle, StarLevel, DraftLevel, used, next));
        var pens = Sets(Choices, () => Bullpen(oracle, used, next));
        return starters is null || bats is null || benches is null || pens is null ? null : new DraftOffers(starters, bats, benches, pens);
    }

    private static List<PickRef>? Bench(IMatchupOracle oracle, int star, int other, ISet<string> used, Func<int, int> next)
    {
        var l = new List<PickRef>();
        foreach (var draw in new Func<PickRef?>[] { () => Rules.DrawAtLevel(oracle, false, star, used, next), () => Rules.DrawRandom(new[] { oracle.FastMen() }, used, next), () => Rules.DrawAtLevel(oracle, false, other, used, next) })
        {
            if (draw() is not { } p) return null;
            used.Add(p.Id); l.Add(p);
        }
        return l;
    }

    private static List<PickRef>? Bullpen(IMatchupOracle oracle, ISet<string> used, Func<int, int> next)
    {
        var all = oracle.Relievers();   // best first
        var top = new[] { (IReadOnlyList<PickRef>)all.Take(Math.Min(Closers, all.Count / 2)).ToArray() };
        var rest = new[] { (IReadOnlyList<PickRef>)all.Skip(all.Count / 2).ToArray() };
        var l = new List<PickRef>();
        foreach (var pool in new[] { top, rest, rest })
        {
            if (Rules.DrawRandom(pool, used, next) is not { } p) return null;
            used.Add(p.Id); l.Add(p);
        }
        return l;
    }

    /// <summary>A manager team: slot 0 the starter, 1 to 9 the order, 10 to 12 the bench, 13 to 15 the relievers; one player each, nobody twice.</summary>
    public static string? Validate(IReadOnlyList<SlotPick>? picks)
    {
        if (picks is null || picks.Count != ManagedGame.HomeRoster || picks.Any(p => p?.Choices is not { Count: 1 } || p.Choices[0] is null)) return Shape;
        if (!picks.Select(p => p.Slot).Order().SequenceEqual(Enumerable.Range(0, ManagedGame.HomeRoster))) return Shape;
        if (picks.Any(p => string.IsNullOrWhiteSpace(p.Choices[0].Id) || p.Choices[0].Id.Length > 12 || p.Choices[0].Year is < 1871 or > 2100)) return "Bad player.";
        return picks.Select(p => p.Choices[0].Id).Distinct().Count() == picks.Count ? null : "No player twice on one side.";
    }

    /// <summary>
    /// The seed of plate appearance n. Not Rules.SeedFor: played at-bats show their seed, and that one can be worked backwards
    /// to the master seed and so to the rest of the game. A keyed hash cannot.
    /// </summary>
    public static ulong SeedFor(byte[] master, int index)
    {
        Span<byte> n = stackalloc byte[4], mac = stackalloc byte[32];
        BinaryPrimitives.WriteInt32BigEndian(n, index);
        HMACSHA256.HashData(master, n, mac);
        return BinaryPrimitives.ReadUInt64BigEndian(mac);
    }

    /// <summary>Both sides use a designated hitter. The extra-inning runner follows the home team's starting players, not its bench or relievers.</summary>
    public static EraRules EraOf(IReadOnlyList<PickRef> home, IMatchupOracle oracle) =>
        EraRules.From(home.Take(ManagedGame.FirstBench).Select((p, i) => (p.Year, oracle.LeagueOf(p, pitcher: i == 0)))) with { DesignatedHitter = true };

    /// <summary>The computer's starter, nine bats, bench and bullpen; bats at its level, a fast man, and relievers like the user's. It never uses any of the user's players. Null while data loads.</summary>
    public static IReadOnlyList<PickRef>? DrawComputer(IMatchupOracle oracle, int level, IEnumerable<string> taken, Func<int, int> next)
    {
        var used = taken.ToHashSet();
        var team = new List<PickRef>();
        for (var slot = 0; slot < ManagedGame.VisitorRoster; slot++)
        {
            if (Rules.DrawAtLevel(oracle, slot == 0, level, used, next) is not { } p) return null;
            used.Add(p.Id);
            team.Add(p);
        }
        if (Bench(oracle, level, level, used, next) is not { } bench || Bullpen(oracle, used, next) is not { } pen) return null;
        return team.Concat(bench).Concat(pen).ToList();
    }

    /// <summary>One game: the two rosters by slot number, with every pairing's odds worked out once.</summary>
    public sealed class Table(IReadOnlyList<PickRef> home, IReadOnlyList<PickRef> visitors, IMatchupOracle oracle)
    {
        private readonly Dictionary<(int, int, int), Rates> _odds = new();
        public PickRef Player(int side, int n) => side == 0 ? home[n] : visitors[n];
        public Rates Odds(int side, int batter, int pitcher)
        {
            if (_odds.TryGetValue((side, batter, pitcher), out var r)) return r;
            PickRef b = Player(side, batter), p = Player(1 - side, pitcher);
            return _odds[(side, batter, pitcher)] = oracle.Odds(b, p) ?? throw new InvalidOperationException($"No odds for {b.Id} vs {p.Id}.");
        }
        public ManagedGame.Setup Setup(EraRules era, Func<int, ulong> seedFor) => new(Odds, (s, n) => Player(s, n).Id, era.RunnerOnSecondInExtras, seedFor,
            s => BaseRunning.ReachOnErrorShare(Player(1 - s, 0).Year), Steal: (s, n) => oracle.StealChance(Player(s, n)));   // the starter's season stands in for that team's fielding all game
    }

    /// <summary>The at-bats in the shape every stored inning game uses.</summary>
    public static List<AtBatResult> AtBats(IReadOnlyList<ManagedPlay> plays, Table t) => plays.Select(p => new AtBatResult(p.Index, p.Inning - 1, p.BattingSide, t.Player(1 - p.BattingSide, p.Pitcher),
        t.Player(p.BattingSide, p.Batter), p.Seed, p.Play.Outcome, p.Runs, new InningAtBat(p.Inning, p.Spot, p.Play.OutsBefore, p.Play.OutsAfter, p.Play.BasesBefore, p.Play.BasesAfter,
            p.Play.OutType, p.Play.Scored, p.Play.RunnersOut, p.Play.DoublePlay, p.Play.SacFly))).ToList();

    /// <summary>Lineups as stored: the starters in slots 0 to 9, then bench and relievers.</summary>
    public static IReadOnlyList<IReadOnlyList<LineupEntry>> Lineups(IReadOnlyList<PickRef> home, IReadOnlyList<PickRef> visitors) => new[] { home, visitors }
        .Select(team => (IReadOnlyList<LineupEntry>)team.Select((p, i) => new LineupEntry(p.Id, p.Year, i >= ManagedGame.FirstReliever ? "pen" : i >= ManagedGame.FirstBench ? "bench" : "pick")).ToList()).ToList();

    public static GameResult Result(SkipperState s, Table t, IReadOnlyList<PickRef> home, IReadOnlyList<PickRef> visitors, EraRules era, byte[] master) => new(
        BinaryPrimitives.ReadUInt64BigEndian(SHA256.HashData(master)), new[] { home.ToArray(), visitors.ToArray() }, AtBats(s.Plays, t), s.Totals, s.Winner,
        s.Capped ? new[] { "The game was cut short by a safety limit." } : Array.Empty<string>(), new InningData(RulesVersion, era, Lineups(home, visitors), s.LineScore, s.Innings));

    // ---- Steals and changes are kept beside the picks: rows from slot 40 in the order they happened, "SAFE.in.out.inning", the at-bat they come before in "year". ----
    public const int MoveSlot = 40;
    private static readonly string[] MoveWords = { "SAFE", "OUT", "PIT", "BAT" };   // by MoveKind; at most 12 characters in all
    public static List<StoredPick> MoveRows(IReadOnlyList<SkipperMove> moves) =>
        moves.Select((m, i) => new StoredPick(m.Side, MoveSlot + i, 0, $"{MoveWords[(int)m.Kind]}.{m.In}.{m.Out}.{m.Inning}", m.BeforePlay)).ToList();
    /// <summary>What a stored or running game tells about a move. In and Out are roster numbers on that side.</summary>
    public sealed record Move(int BeforePlay, int Inning, int Side, MoveKind Kind, int In, int Out)
    {
        public Move(SkipperMove m) : this(m.BeforePlay, m.Inning, m.Side, m.Kind, m.In, m.Out) { }
    }
    public static List<Move> MovesOf(IEnumerable<StoredPick> rows) => rows.Where(p => p.Slot >= MoveSlot).OrderBy(p => p.Slot).Select(p =>
    {
        var f = p.PlayerId.Split('.');
        return new Move(p.Year, int.Parse(f[3]), p.Side, (MoveKind)Array.IndexOf(MoveWords, f[0]), int.Parse(f[1]), int.Parse(f[2]));
    }).ToList();
}
