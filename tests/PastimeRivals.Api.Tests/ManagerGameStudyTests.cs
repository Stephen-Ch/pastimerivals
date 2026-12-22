using Microsoft.Extensions.Configuration;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;
using Xunit;
using Xunit.Abstractions;

namespace PastimeRivals.Api.Tests;

/// <summary>
/// Do the manager's calls matter, on the shipped rules, draft and real stats? Runs only with PR_DATA and PR_MANAGER_GAMES
/// (paired games for each computer level and way of answering; 20000 for a verdict). PR_MANAGER_LEVELS picks levels, so they can run side by side.
/// </summary>
public class ManagerGameStudyTests(ITestOutputHelper output)
{
    /// <summary>Good: the best chance to win, from what the card asks. OnBase: taps the best on-base number, never steals. Runner70: the same, and sends the fast man and every man of 70% or more. Always: the best change, every time.</summary>
    private enum Way { Never, Good, OnBase, Runner70, MostRuns, Random, Always }
    /// <summary>Win rates of the game before steals and a computer that manages (10,000 games a level).</summary>
    private static readonly (double Good, double OnBase)[] Before = { (66.5, 66.1), (58.7, 59.2), (52.1, 51.9), (44.2, 44.1) };

    [Fact]
    public async Task Calls_matter_and_the_question_is_not_the_answer()
    {
        var dir = Environment.GetEnvironmentVariable("PR_DATA");
        if (dir is null || !int.TryParse(Environment.GetEnvironmentVariable("PR_MANAGER_GAMES"), out var games)) return;
        var oracle = await new PlayService(new CsvStatsSource(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Stats:CsvDir"] = dir }).Build())).OracleAsync();
        foreach (var l in new[] { 1, 2, 3, 4 }) { oracle.RandomPool(true, l); oracle.RandomPool(false, l); }
        output.WriteLine($"relief seasons {oracle.Relievers().Count}, fast seasons {oracle.FastMen().Count} of {oracle.FastMen().Select(p => p.Id).Distinct().Count()} men");
        Situations.Warm(); _ = RunsLeft[0, 0];
        var goodBat = oracle.RandomPool(false, 2)[2][5]; var goodArm = oracle.RandomPool(true, 2)[2][5];
        var problems = new List<string>();
        foreach (var level in (Environment.GetEnvironmentVariable("PR_MANAGER_LEVELS") ?? "1,2,3,4").Split(',').Select(int.Parse))
        {
            var ways = Enum.GetValues<Way>();
            var wins = new int[ways.Length, games];
            var asked = new System.Collections.Concurrent.ConcurrentBag<(string Kind, int Right, IReadOnlyList<int> Options, bool Must)>();
            var counts = new int[games]; var its = new int[games, 2];
            Parallel.For(0, games, i =>
            {
                var g = new Random(i * 7 + level);
                // A player who takes the best of the three each time, as far as one yardstick opponent can tell.
                double Bat(PickRef b) => ManagedGame.RunValue(oracle.Odds(b, goodArm)!); double Arm(PickRef p) => -ManagedGame.RunValue(oracle.Odds(goodBat, p)!);
                var d = ManagerRules.Draft(oracle, g.Next)!;
                var home = new[] { d.Starters.MaxBy(Arm)! }.Concat(d.Bats.Select(b => b.MaxBy(Bat)!)).Concat(d.Benches.MaxBy(b => b.Sum(Bat))!).Concat(d.Bullpens.MaxBy(b => b.Sum(Arm))!).ToList();
                var table = new ManagerRules.Table(home, ManagerRules.DrawComputer(oracle, level, home.Select(p => p.Id), g.Next)!, oracle);
                var seed = new byte[32]; g.NextBytes(seed);
                var setup = table.Setup(ManagerRules.EraOf(home, oracle), n => ManagerRules.SeedFor(seed, n));
                foreach (var way in ways)
                {
                    var dice = new Random(i);
                    var s = SkipperGame.Play(setup, c => way switch
                    {
                        Way.Good => Good(setup, c, asked),
                        Way.OnBase => ByNumber(setup, c),
                        Way.Runner70 => c.Kind != SkipperKind.Steal ? ByNumber(setup, c) : c.Options.Contains(SkipperGame.SendFastMan) ? SkipperGame.SendFastMan : SkipperGame.Chance(setup, c, SkipperGame.SendHim) >= .7 ? SkipperGame.SendHim : 0,
                        Way.MostRuns => Allowed(c).MaxBy(a => (c.BattingSide == 0 ? 1 : -1) * Runs(setup, c, a)),
                        Way.Random => Allowed(c) is var l ? l[dice.Next(l.Count)] : 0,
                        Way.Always => SkipperGame.Weigh(setup, c).Where(x => x.Answer != 0).MaxBy(x => (c.Side == 0 ? 1 : -1) * x.HomeWins).Answer,
                        _ => Allowed(c)[0],
                    });
                    wins[(int)way, i] = s.Winner == 0 ? 1 : 0;
                    if (way != Way.Good) continue;
                    counts[i] = s.Asked.Count;
                    foreach (var m in s.Moves.Where(m => m.Side == 1)) its[i, m.Kind == MoveKind.Pitcher ? 0 : 1]++;
                }
            });
            (double Mean, double Err) Gap(Way a, Way b)
            {
                double sum = 0, sq = 0;
                for (var i = 0; i < games; i++) { var x = wins[(int)a, i] - wins[(int)b, i]; sum += x; sq += x * x; }
                var mean = sum / games;
                return (100 * mean, 196 * Math.Sqrt((sq / games - mean * mean) / games));
            }
            double Rate(Way w) => 100.0 * Enumerable.Range(0, games).Sum(i => wins[(int)w, i]) / games;
            Array.Sort(counts);
            output.WriteLine($"level {level}: " + string.Join("  ", ways.Select(w => $"{w} {Rate(w):F1}")) + "\n  good minus: " + string.Join("  ", ways.Where(w => w != Way.Good).Select(w => $"{w} {Gap(Way.Good, w).Mean:F2}+-{Gap(Way.Good, w).Err:F2}")));
            output.WriteLine($"  questions median {counts[games / 2]} p10 {counts[games / 10]} p90 {counts[games * 9 / 10]} max {counts[^1]}; the computer brings in {its.Cast<int>().Where((_, i) => i % 2 == 0).Average():F2} pitchers and {its.Cast<int>().Where((_, i) => i % 2 == 1).Average():F2} pinch hitters a game");
            void Check(string what, bool ok) { if (!ok) problems.Add($"level {level}: {what}"); }
            Check("ignoring the new calls costs nothing", Gap(Way.Good, Way.OnBase) is var n && n.Mean - n.Err > 0);
            Check("good against never", Gap(Way.Good, Way.Never) is var v && v.Mean - v.Err > 1);
            Check("good against random", Gap(Way.Good, Way.Random) is var r && r.Mean - r.Err > 0);
            Check("good against always", Gap(Way.Good, Way.Always) is var w && w.Mean - w.Err > 0);
            Check("too few jams", 1.0 * asked.Count(a => a.Kind == "jam") / games >= .4);
            Check("harder or easier than before", Math.Abs(Rate(Way.Good) - Before[level - 1].Good) <= 5 && Math.Abs(Rate(Way.OnBase) - Before[level - 1].OnBase) <= (level == 1 ? 6 : 5));   // level 1: Stephen accepted 6 on 2026-12-22
            Check("number of questions", counts[games / 2] is >= 5 and <= 9 && counts[0] > 0 && counts[^1] <= 20);
            foreach (var k in asked.GroupBy(a => a.Kind).OrderBy(k => k.Key))
            {
                var free = k.Where(x => !x.Must).ToList();
                var leave = 1.0 * free.Count(x => x.Right == 0) / free.Count;
                output.WriteLine($"  {k.Key}: {1.0 * k.Count() / games:F2} a game, leave it right {100 * leave:F0}%");
                Check($"{k.Key}: leave it right {leave:P0}", leave is >= .15 and <= .85);
            }
            foreach (var (code, name, low) in new[] { (SkipperGame.SendFastMan, "fast man", .10), (SkipperGame.SendHim, "man on first", .05) })
            {
                var offered = asked.Where(a => a.Options.Contains(code) && a.Kind == "steal").ToList();
                var right = 1.0 * offered.Count(a => a.Right == code) / offered.Count;
                output.WriteLine($"  {name}: offered {1.0 * offered.Count / games:F2} a game, right {100 * right:F0}%");
                Check($"{name} right {right:P0}", right >= low && right <= .60);
            }
        }
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    private static List<int> Allowed(SkipperCall c) => (c.MustChange ? c.Options : c.Options.Prepend(0)).ToList();

    private static int Good(ManagedGame.Setup g, SkipperCall c, System.Collections.Concurrent.ConcurrentBag<(string, int, IReadOnlyList<int>, bool)> asked)
    {
        var a = SkipperGame.Choose(g, c);
        asked.Add((c.Kind switch { SkipperKind.Inning => "start of inning", SkipperKind.Jam => "jam", SkipperKind.Steal => "steal", _ => Situations.Mask(c.Bases) == 0 ? "bat, last chance" : "bat, man in scoring position" }, a, c.Options, c.MustChange));
        return a;
    }

    /// <summary>The on-base number printed on the card: his own against this pitcher, or a pitcher's over the next hitters. Steals are never sent.</summary>
    private static int ByNumber(ManagedGame.Setup g, SkipperCall c)
    {
        static double On(Rates r) => 1 - r[Outcome.K] - r[Outcome.Oip];
        return c.Kind switch
        {
            SkipperKind.Steal => 0,
            SkipperKind.Bat => Allowed(c).MaxBy(a => On(g.Rates(0, a == 0 ? c.Next[0] : a, c.Pitcher))),
            _ => Allowed(c).MinBy(a => c.Next.Sum(b => On(g.Rates(1, b, a == 0 ? c.Pitcher : a)))),
        };
    }

    // ---- Average runs in the rest of this half: the other number a player could go by. ----
    private static readonly List<(double P, int Outs, int Bases, int Runs)>[,,] Steps = new List<(double, int, int, int)>[8, 3, 8];
    private static readonly double[,] RunsLeft = SolveRuns();
    private static double[,] SolveRuns()
    {
        for (var o = 0; o < 8; o++) for (var outs = 0; outs < 3; outs++) for (var m = 0; m < 8; m++)
        {
            var r = new SeededRandom((ulong)(o * 1000 + outs * 100 + m + 1)); var l = new List<(int, int, int)>();
            for (var n = 0; n < 4000; n++)
            {
                var p = BaseRunning.Apply((Outcome)o, o == (int)Outcome.Oip ? BaseRunning.SplitOip(r, .03) : OutType.None, outs, Enumerable.Range(0, 3).Select(i => (m >> i & 1) == 1 ? $"r{i}" : null).ToArray(), "x", r);
                l.Add((p.OutsAfter, p.OutsAfter == 3 ? 0 : Situations.Mask(p.BasesAfter), p.Scored.Count));
            }
            Steps[o, outs, m] = l.GroupBy(x => x).Select(x => (x.Count() / 4000.0, x.Key.Item1, x.Key.Item2, x.Key.Item3)).ToList();
        }
        var t = new double[4, 8];
        for (var outs = 2; outs >= 0; outs--) for (var sweep = 0; sweep < 200; sweep++) for (var m = 0; m < 8; m++) t[outs, m] = Bat(t, Situations.Average, outs, m, Array.Empty<Rates>(), 0);
        return t;
    }
    private static double Bat(double[,] t, Rates now, int outs, int m, Rates[] next, int k) => outs >= 3 ? 0 : Enumerable.Range(0, 8).Sum(o => now.Values[o] * Steps[o, outs, m].Sum(s => s.P * (s.Runs + (k < next.Length ? Bat(t, next[k], s.Outs, s.Bases, next, k + 1) : t[s.Outs, s.Bases]))));
    private static double Runs(ManagedGame.Setup g, SkipperCall c, int a)
    {
        int side = c.BattingSide, m = Situations.Mask(c.Bases);
        Rates[] Men(int first, int pitcher) => c.Next.Select((b, i) => g.Rates(side, i == 0 && first != 0 ? first : b, pitcher)).ToArray();
        double With(int outs, int bases, Rates[] men) => Bat(RunsLeft, men[0], outs, bases, men, 1);
        if (c.Kind is SkipperKind.Inning or SkipperKind.Jam) return With(c.Outs, m, Men(0, a == 0 ? c.Pitcher : a));
        if (c.Kind == SkipperKind.Bat || a == 0) return With(c.Outs, m, Men(a, c.Pitcher));
        var safe = SkipperGame.Chance(g, c, a); var men = Men(0, c.Pitcher);
        return safe * With(c.Outs, 2, men) + (1 - safe) * With(c.Outs + 1, 0, men);
    }
}
