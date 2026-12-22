using Microsoft.Extensions.Configuration;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;
using Xunit;
using Xunit.Abstractions;

namespace PastimeRivals.Api.Tests;

/// <summary>
/// Road to 9: do the manager's calls matter, on the shipped rules, draft and real stats? Runs only with PR_DATA and PR_MANAGER_GAMES
/// (paired games for each computer level and way of answering; 40000 for a verdict, about a minute).
/// </summary>
public class ManagerGameStudyTests(ITestOutputHelper output)
{
    private enum Way { Never, Sensible, Random, Always, BiggerNumber }

    [Fact]
    public async Task Calls_matter_and_the_question_is_not_the_answer()
    {
        var dir = Environment.GetEnvironmentVariable("PR_DATA");
        if (dir is null || !int.TryParse(Environment.GetEnvironmentVariable("PR_MANAGER_GAMES"), out var games)) return;
        var oracle = await new PlayService(new CsvStatsSource(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Stats:CsvDir"] = dir }).Build())).OracleAsync();
        oracle.Relievers(); foreach (var l in new[] { 1, 2, 3, 4 }) { oracle.RandomPool(true, l); oracle.RandomPool(false, l); }
        output.WriteLine($"relief seasons on offer {oracle.Relievers().Count}");
        var goodBat = oracle.RandomPool(false, 2)[2][5]; var goodArm = oracle.RandomPool(true, 2)[2][5];
        var problems = new List<string>();
        for (var level = 1; level <= 4; level++)
        {
            var ways = Enum.GetValues<Way>();
            var wins = new int[ways.Length, games];
            var asked = new System.Collections.Concurrent.ConcurrentBag<(CallKind Kind, bool Changed)>();
            var counts = new int[games]; var longest = new int[games];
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
                    var s = ManagedGame.Play(setup, c =>
                    {
                        var (best, gain, sensible) = Weigh(c, table);
                        if (way == Way.Sensible) asked.Add((c.Kind, sensible));
                        return way switch { Way.Never => 0, Way.Always => best, Way.BiggerNumber => gain > 0 ? best : 0, Way.Sensible => sensible ? best : 0,
                            _ => dice.Next(c.Options.Count + 1) is var k && k == 0 ? 0 : c.Options[k - 1] };
                    });
                    wins[(int)way, i] = s.Winner == 0 ? 1 : 0;
                    if (way == Way.Sensible) { counts[i] = s.Asked.Count; longest[i] = s.Plays.Count; }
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
            var v = Gap(Way.Sensible, Way.Never); var rnd = Gap(Way.Sensible, Way.Random); var al = Gap(Way.Sensible, Way.Always);
            output.WriteLine($"level {level}: " + string.Join("  ", ways.Select(w => $"{w} {Rate(w):F1}")) + $" | sensible-never {v.Mean:F2}+-{v.Err:F2}");
            output.WriteLine($"  questions median {counts[games / 2]} p90 {counts[games * 9 / 10]} max {counts[^1]} none {counts.Count(x => x == 0)} | longest game {longest.Max()} at-bats | "
                + string.Join("  ", asked.GroupBy(a => a.Kind).OrderBy(a => a.Key).Select(a => $"{a.Key} {1.0 * a.Count() / games:F2} a game, change right {100.0 * a.Count(x => x.Changed) / a.Count():F0}%")));
            if (v.Mean - v.Err <= 1) problems.Add($"level {level}: sensible against never {v.Mean:F2}+-{v.Err:F2}");
            if (rnd.Mean - rnd.Err <= 0 || al.Mean - al.Err <= 0) problems.Add($"level {level}: random {rnd.Mean:F2} always {al.Mean:F2}");
            if (counts[games / 2] is < 3 or > 6 || counts[0] == 0 || counts[^1] > 12) problems.Add($"level {level}: number of questions");
            foreach (var k in asked.GroupBy(a => a.Kind)) if (1.0 * k.Count(x => x.Changed) / k.Count() is < .15 or > .85) problems.Add($"level {level}: {k.Key} gives the answer away");
            if (1.0 * asked.Count(a => a.Kind == CallKind.Jam) / games < .4) problems.Add($"level {level}: too few jams");
        }
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    /// <summary>The best option, how much better it is in runs, and whether a sensible manager spends a player on it now.</summary>
    private static (int Best, double Gain, bool Sensible) Weigh(ManagerCall c, ManagerRules.Table t)
    {
        var left = Math.Max(0, ManagedGame.ScheduledInnings - c.Inning);
        var spare = c.Options.Count > left;
        if (c.Kind == CallKind.Bat)
        {
            double V(int b) => ManagedGame.RunValue(t.Odds(0, b, c.Pitcher));
            var best = c.Options.MaxBy(V); var gain = V(best) - V(c.Next[0]);
            var scoring = c.Bases[1] is not null || c.Bases[2] is not null;
            return (best, gain, gain > .05 * (spare ? .5 : 1) * (scoring ? .8 : 1.2) * (left == 0 ? .3 : 1));
        }
        double A(int p) => c.Next.Sum(b => ManagedGame.RunValue(t.Odds(1, b, p)));
        var arm = c.Options.MinBy(A); var saved = A(c.Pitcher) - A(arm);
        return (arm, saved, saved > .02 * (c.Kind == CallKind.Inning ? (spare ? 0 : 1) : spare ? .6 : 1.2));
    }
}
