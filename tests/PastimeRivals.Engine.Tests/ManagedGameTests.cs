using PastimeRivals.Engine;
using Xunit;

namespace PastimeRivals.Engine.Tests;

/// <summary>Road to 9, 1A: the 3-inning manager game.</summary>
public class ManagedGameTests
{
    private static ulong Seed(ulong master, int n) { var r = new SeededRandom(master * 1_000_003UL + (ulong)n); return (ulong)(r.NextDouble() * (1UL << 53)); }
    private static string Id(int side, int n) => $"{(side == 0 ? "h" : "v")}{n}";

    /// <summary>Every pairing has its own odds; the bench and the relievers are a little better, so questions come up.</summary>
    private static Rates R(int side, int batter, int pitcher)
    {
        double b = batter >= ManagedGame.FirstBench ? .03 : (batter % 5) * .006, p = pitcher >= ManagedGame.FirstReliever ? -.03 : 0, x = b + p + side * .001;
        return Rates.From(.20 - x, .08 + x / 2, .01, .15 + x, .05 + x / 4, .005, .03 + x / 4);
    }

    private static ManagedGame.Setup Game(ulong m, bool xr = false, int innings = 3, int extra = 6, bool managed = true, Func<int, int, int, Rates>? rates = null) =>
        new(rates ?? R, Id, xr, n => Seed(m, n), _ => .03, innings, extra, managed);

    /// <summary>Answers every question with the policy, to the end.</summary>
    private static (ManagedState End, List<int> Answers) Finish(ManagedGame.Setup g, Func<ManagerCall, int> policy, List<int>? given = null)
    {
        var a = given is null ? new List<int>() : new List<int>(given);
        for (; ; )
        {
            var s = ManagedGame.Play(g, a);
            if (s.Done) return (s, a);
            a.Add(policy(s.Call!));
        }
    }
    private static Func<ManagerCall, int> Keep => _ => 0;
    private static Func<ManagerCall, int> Change => c => c.Options[0];
    private static Func<ManagerCall, int> Mixed(int seed) { var r = new Random(seed); return c => r.Next(3) == 0 ? 0 : c.Options[r.Next(c.Options.Count)]; }
    private static string Text(ManagedPlay p) => $"{p.Index}|{p.Inning}|{p.BattingSide}|{p.Spot}|{p.Batter}|{p.Pitcher}|{p.Seed}|{p.Runs}|{Text(p.Play)}";
    private static string Text(PlayResult p) => $"{p.Outcome}|{p.OutType}|{p.OutsBefore}>{p.OutsAfter}|{string.Join(",", p.BasesBefore)}>{string.Join(",", p.BasesAfter)}|{string.Join(",", p.Scored)}|{string.Join(",", p.RunnersOut)}|{p.DoublePlay}|{p.SacFly}";

    [Fact]
    public void A_pitching_plan_decides_who_pitches_each_inning_and_nothing_else()
    {
        int Plan(int side, int inning) => side == 0 ? inning % 2 * 13 : inning == 2 ? 14 : 0;
        var extras = 0;
        for (ulong m = 0; m < 500; m++)
        {
            // The same odds for every pitcher: then the plan may change names only.
            var g = Game(m, managed: false, rates: (s, b, _) => R(s, b, 0));
            var plain = ManagedGame.Play(g, Array.Empty<int>());
            var planned = ManagedGame.Play(g with { PitcherFor = Plan }, Array.Empty<int>());
            Assert.All(planned.Plays, p => Assert.Equal(Plan(1 - p.BattingSide, p.Inning), p.Pitcher));
            Assert.Equal(plain.Plays.Select(p => Text(p with { Pitcher = 0 })), planned.Plays.Select(p => Text(p with { Pitcher = 0 })));
            Assert.All(plain.Plays, p => Assert.Equal(0, p.Pitcher));
            if (planned.Innings > 3) extras++;
        }
        Assert.True(extras > 20);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void One_inning_without_calls_is_the_old_game_play_for_play(bool xr)
    {
        var extras = 0;
        for (ulong m = 0; m < 3000; m++)
        {
            var old = InningGame.Play((s, spot) => R(s, spot + 1, 0), (s, spot) => Id(s, spot + 1), new EraRules(true, xr, 2021), n => Seed(m, n), _ => .03, ManagedGame.MaxPaPerHalf);
            var s = ManagedGame.Play(Game(m, xr, innings: 1, extra: InningGame.MaxExtraInnings, managed: false), Array.Empty<int>());
            Assert.True(s.Done);
            Assert.Equal(old.Plays.Select(p => $"{p.Index}|{p.Inning}|{p.BattingSide}|{p.Spot}|{p.Seed}|{p.Runs}|{Text(p.Play)}"),
                s.Plays.Select(p => $"{p.Index}|{p.Inning}|{p.BattingSide}|{p.Spot}|{p.Seed}|{p.Runs}|{Text(p.Play)}"));
            Assert.Equal(old.Totals, s.Totals);
            Assert.Equal(old.Winner, s.Winner);
            Assert.Equal(old.Innings, s.Innings);
            Assert.Equal(old.LineScore[0], s.LineScore[0]);
            Assert.Equal(old.LineScore[1], s.LineScore[1]);
            if (old.Innings > 1) extras++;
        }
        Assert.True(extras > 200);
    }

    [Fact]
    public void Three_innings_follow_the_rules_of_baseball()
    {
        int walkOffs = 0, skipped = 0, extras = 0, ties = 0;
        for (var m = 0; m < 4000; m++)
        {
            var (s, _) = Finish(Game((ulong)m, xr: m % 2 == 0, extra: m % 4 < 2 ? 6 : 1), Mixed(m));
            Assert.Equal(s.Totals[0], s.LineScore[0].Sum());
            Assert.Equal(s.Totals[1], s.LineScore[1].Sum());
            Assert.True(s.Innings >= 3);
            Assert.Equal(s.Innings, s.LineScore[1].Length);
            foreach (var side in new[] { 0, 1 })   // the batting order carries over from inning to inning
                Assert.All(s.Plays.Where(p => p.BattingSide == side).Select((p, i) => (p, i)), x => Assert.Equal(x.i % 9, x.p.Spot));
            foreach (var half in s.Plays.GroupBy(p => (p.Inning, p.BattingSide)))
            {
                var first = half.First().Play;
                Assert.Equal(0, first.OutsBefore);
                var runner = half.Key.Inning > 3 && m % 2 == 0;
                Assert.Equal(runner, first.BasesBefore[1] is not null);
                Assert.True(first.BasesBefore[0] is null && first.BasesBefore[2] is null);
                var end = half.Last();
                if (end.Play.OutsAfter == 3 || s.Capped) continue;
                Assert.Equal((s.Innings, 0), half.Key);   // only a walk-off ends a half before three outs
                Assert.Equal(0, s.Winner);
                Assert.Equal(s.Plays.Count - 1, end.Index);
                Assert.True(s.Totals[0] - end.Runs <= s.Totals[1]);   // that play won it
                if (end.Play.Outcome != Outcome.Hr) Assert.Equal(1, s.Totals[0] - s.Totals[1]);
                walkOffs++;
            }
            if (s.LineScore[0].Length < s.LineScore[1].Length) { skipped++; Assert.Equal(0, s.Winner); Assert.Equal(1, s.Plays[^1].BattingSide); }
            if (s.Innings > 3) extras++;
            if (s.Winner == -1) { ties++; Assert.Equal(m % 4 < 2 ? 9 : 4, s.Innings); }
        }
        Assert.True(walkOffs > 100 && skipped > 500 && extras > 200 && ties > 20, $"{walkOffs} {skipped} {extras} {ties}");
    }

    [Fact]
    public void Calls_are_real()
    {
        int bats = 0, arms = 0;
        for (var m = 0; m < 1500; m++)
        {
            var g = Game((ulong)m);
            var (s, answers) = Finish(g, Mixed(m));
            Assert.Equal(s.Plays.Select(Text), ManagedGame.Play(g, answers).Plays.Select(Text));   // same seed and answers, same game
            var used = new HashSet<int>();
            for (var i = 0; i < answers.Count; i++)
            {
                var call = s.Asked[i];
                Assert.DoesNotContain(call.Options, used.Contains);   // nobody re-enters
                if (answers[i] == 0) continue;
                used.Add(answers[i]);
                var other = ManagedGame.Play(g, answers.Take(i).Append(0).ToList());   // leaving him in changes nothing before the question
                Assert.Equal(s.Plays.Take(call.BeforePlay).Select(Text), other.Plays.Take(call.BeforePlay).Select(Text));
                var after = s.Plays.Skip(call.BeforePlay).ToList();
                if (call.Kind == CallKind.Bat)
                {
                    bats++;
                    var spot = after[0].Spot;
                    var until = s.Asked.Select((c, k) => (c, k)).Where(x => x.k > i && answers[x.k] != 0 && x.c.Kind == CallKind.Bat && s.Plays[x.c.BeforePlay].Spot == spot).Select(x => x.c.BeforePlay).DefaultIfEmpty(int.MaxValue).First();
                    var his = after.Where(p => p.BattingSide == 0 && p.Spot == spot).ToList();
                    Assert.All(his.Where(p => p.Index < until), p => Assert.Equal(answers[i], p.Batter));
                    Assert.DoesNotContain(after, p => p.BattingSide == 0 && p.Batter == call.Next[0]);
                }
                else
                {
                    arms++;
                    var until = s.Asked.Select((c, k) => (c, k)).Where(x => x.k > i && answers[x.k] != 0 && x.c.Kind != CallKind.Bat).Select(x => x.c.BeforePlay).DefaultIfEmpty(int.MaxValue).First();
                    Assert.All(after.Where(p => p.BattingSide == 1 && p.Index < until), p => Assert.Equal(answers[i], p.Pitcher));
                    Assert.DoesNotContain(after, p => p.BattingSide == 1 && p.Pitcher == call.Pitcher);
                }
            }
            Assert.All(s.Plays, p => Assert.True(p.BattingSide == 0 ? p.Pitcher == 0 : p.Batter is >= 1 and <= 9));   // the computer never changes anybody
        }
        Assert.True(bats > 300 && arms > 300);
    }

    [Fact]
    public void Questions_come_when_the_rule_says_and_never_more_than_twelve()
    {
        var kinds = new Dictionary<CallKind, int>();
        for (var m = 0; m < 3000; m++)
        {
            var (s, answers) = Finish(Game((ulong)m, xr: m % 2 == 0), m % 3 == 0 ? Keep : Mixed(m));
            Assert.InRange(s.Asked.Count, 1, ManagedGame.MaxCalls);
            foreach (var c in s.Asked)
            {
                kinds[c.Kind] = kinds.GetValueOrDefault(c.Kind) + 1;
                bool scoring = c.Bases[1] is not null || c.Bases[2] is not null, first = c.BeforePlay == 0 || s.Plays[c.BeforePlay - 1].BattingSide != c.BattingSide;
                if (c.Kind == CallKind.Inning) { Assert.True(first && c.Inning >= 2 && c.BattingSide == 1); Assert.Equal(3, c.Next.Count); continue; }
                Assert.True(Math.Abs(c.Totals[0] - c.Totals[1]) <= 4);
                if (c.Kind == CallKind.Jam) { Assert.True(scoring && c.BattingSide == 1 && !first); Assert.Equal(2, c.Next.Count); }
                else Assert.True(c.BattingSide == 0 && (scoring || c.Inning >= 3 && (c.Bases[0] is not null || c.Outs == 2)));
            }
            Assert.All(s.Asked.Where(c => c.Kind != CallKind.Inning).GroupBy(c => (c.Inning, c.BattingSide)), h => Assert.True(h.Count() <= 2));
            // Every inning in the field from the 2nd starts with the question while a reliever is left.
            if (s.Asked.Count < 12 && answers.All(a => a == 0)) Assert.Equal(s.Innings - 1, s.Asked.Count(c => c.Kind == CallKind.Inning));
        }
        Assert.All(new[] { CallKind.Inning, CallKind.Jam, CallKind.Bat }, k => Assert.True(kinds[k] > 500));
    }

    [Fact]
    public void Nobody_better_waiting_means_no_question_in_the_middle_of_an_inning()
    {
        for (ulong m = 0; m < 300; m++)
        {
            var (s, _) = Finish(Game(m, rates: (side, b, p) => b >= 10 ? Rates.From(.95, 0, 0, .02, 0, 0, 0) : p >= 13 ? Rates.From(0, .2, 0, .3, 0, 0, .4) : R(side, b, p)), Keep);
            Assert.All(s.Asked, c => Assert.Equal(CallKind.Inning, c.Kind));
        }
    }

    [Fact]
    public void Bad_answers_are_refused()
    {
        var g = Game(1);
        Assert.Throws<ArgumentException>(() => ManagedGame.Play(g, new[] { 5 }));
        var (_, a) = Finish(g, Keep);
        Assert.Throws<ArgumentException>(() => ManagedGame.Play(g, a.Append(0).ToList()));
    }

    [Fact]
    public void Endless_hitting_stops_at_the_caps()
    {
        var (s, _) = Finish(Game(3, rates: (_, _, _) => Rates.From(0, 0, 0, 1, 0, 0, 0)), Keep);
        Assert.True(s.Capped);
        Assert.InRange(s.Plays.Count, 30, ManagedGame.MaxPlays);
        Assert.All(s.Plays.GroupBy(p => (p.Inning, p.BattingSide)), h => Assert.True(h.Count() <= 30));
    }
}
