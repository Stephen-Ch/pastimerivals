using PastimeRivals.Engine;
using Xunit;

namespace PastimeRivals.Engine.Tests;

/// <summary>Deeper calls: the manager game with steals, jobs on the bench and a computer that manages (rules version 4).</summary>
public class SkipperGameTests
{
    private static ulong Seed(ulong master, int n) { var r = new SeededRandom(master * 1_000_003UL + (ulong)n); return (ulong)(r.NextDouble() * (1UL << 53)); }
    private static string Id(int side, int n) => $"{(side == 0 ? "h" : "v")}{n}";
    private static readonly Rates[,,] Cached = new Rates[2, 16, 16];
    private static Rates R(int side, int batter, int pitcher) => Cached[side, batter, pitcher] ??= Make(side, batter, pitcher);
    private static Rates Make(int side, int batter, int pitcher)
    {
        double b = batter >= 10 ? .03 : (batter % 5) * .006, p = pitcher >= 13 ? -.03 : 0, x = b + p + side * .001;
        return Rates.From(.20 - x, .08 + x / 2, .01, .15 + x, .05 + x / 4, .005, .03 + x / 4);
    }
    /// <summary>Man 3 has no steal record, man 4 is a sure runner, the others are ordinary; the fast man makes it 84 times in 100.</summary>
    private static double? Steal(int side, int n) => n switch { 3 => null, 4 => .80, SkipperGame.FastMan => .84, _ => .64 };

    private static ManagedGame.Setup Game(ulong m, bool xr = false, int extra = 6, Func<int, int, int, Rates>? rates = null, Func<int, int, double?>? steal = null, Func<int, ulong>? seeds = null) =>
        new(rates ?? R, Id, xr, seeds ?? (n => Seed(m, n)), _ => .03, ExtraInnings: extra, Steal: steal ?? Steal);
    private static (SkipperState End, List<int> Answers) Finish(ManagedGame.Setup g, Func<SkipperCall, int> policy)
    {
        var a = new List<int>();
        for (; ; )
        {
            var s = SkipperGame.Play(g, a);
            if (s.Done) return (s, a);
            a.Add(policy(s.Call!));
        }
    }
    private static int Keep(SkipperCall c) => c.MustChange ? c.Options[0] : 0;
    private static Func<SkipperCall, int> Mixed(int seed) { var r = new Random(seed); return c => !c.MustChange && r.Next(3) == 0 ? 0 : c.Options[r.Next(c.Options.Count)]; }
    private static string Text(ManagedPlay p) => $"{p.Index}|{p.Inning}|{p.BattingSide}|{p.Spot}|{p.Batter}|{p.Pitcher}|{p.Seed}|{p.Runs}|{p.Play.Outcome}|{p.Play.OutsBefore}>{p.Play.OutsAfter}|{string.Join(",", p.Play.BasesBefore)}>{string.Join(",", p.Play.BasesAfter)}";
    private static string Text(SkipperMove m) => $"{m.BeforePlay}|{m.Inning}|{m.BattingSide}|{m.Side}|{m.Kind}|{m.In}|{m.Out}|{m.Outs}|{string.Join(",", m.Bases)}";
    private static IEnumerable<string> All(SkipperState s) => s.Plays.Select(Text).Concat(s.Moves.Select(Text));
    private static bool Ran(SkipperMove m) => m.Kind is MoveKind.Safe or MoveKind.Caught;

    [Fact]
    public void The_rules_of_baseball_hold_with_steals_in_them()
    {
        int walkOffs = 0, extras = 0, ties = 0, endedBySteal = 0;
        for (var m = 0; m < 4000; m++)
        {
            var (s, _) = Finish(Game((ulong)m, xr: m % 2 == 0, extra: m % 4 < 2 ? 6 : 1), Mixed(m));
            Assert.Equal(s.Totals[0], s.LineScore[0].Sum()); Assert.Equal(s.Totals[1], s.LineScore[1].Sum());
            foreach (var side in new[] { 0, 1 })   // nobody loses his turn to a caught stealing
                Assert.All(s.Plays.Where(p => p.BattingSide == side).Select((p, i) => (p, i)), x => Assert.Equal(x.i % 9, x.p.Spot));
            foreach (var half in s.Plays.GroupBy(p => (p.Inning, p.BattingSide)))
            {
                int outs = 0; var bases = half.Key.Inning > 3 && m % 2 == 0 ? half.First().Play.BasesBefore : new string?[3];
                Assert.Equal(half.Key.Inning > 3 && m % 2 == 0 ? 2 : 0, Situations.Mask(bases));
                foreach (var p in half)
                {
                    foreach (var mv in s.Moves.Where(x => x.BeforePlay == p.Index && x.Inning == p.Inning && x.BattingSide == p.BattingSide)) { outs = mv.Outs; bases = mv.Bases; }
                    Assert.Equal(outs, p.Play.OutsBefore); Assert.Equal(bases, p.Play.BasesBefore);
                    outs = p.Play.OutsAfter; bases = p.Play.BasesAfter;
                }
                var last = half.Last();
                var after = s.Moves.Where(x => x.BeforePlay == last.Index + 1 && x.Inning == last.Inning && x.BattingSide == last.BattingSide).ToList();
                if (after.Count > 0) { Assert.Equal(MoveKind.Caught, after[^1].Kind); Assert.Equal(3, after[^1].Outs); endedBySteal++; continue; }
                if (last.Play.OutsAfter == 3 || s.Capped) continue;
                Assert.Equal((s.Innings, 0), half.Key); Assert.Equal(0, s.Winner); Assert.Equal(s.Plays.Count - 1, last.Index); walkOffs++;
            }
            if (s.Innings > 3) extras++;
            if (s.Winner == -1) ties++;
        }
        Assert.True(walkOffs > 100 && extras > 200 && ties > 20 && endedBySteal > 50, $"{walkOffs} {extras} {ties} {endedBySteal}");
    }

    [Fact]
    public void Questions_come_when_the_rule_says()
    {
        var kinds = new Dictionary<SkipperKind, int>(); int must = 0, noRecord = 0, sure = 0, fast = 0, most = 0;
        for (var m = 0; m < 3000; m++)
        {
            var (s, _) = Finish(Game((ulong)m, xr: m % 2 == 0), Mixed(m));
            most = Math.Max(most, s.Asked.Count);
            var gone = new HashSet<int>();
            foreach (var c in s.Asked)
            {
                kinds[c.Kind] = kinds.GetValueOrDefault(c.Kind) + 1;
                var mask = Situations.Mask(c.Bases);
                var first = c.BeforePlay == 0 || s.Plays[c.BeforePlay - 1].BattingSide != c.BattingSide;
                Assert.Equal(0, c.Side);
                if (c.Kind != SkipperKind.Inning) { Assert.False(c.MustChange); Assert.True(Math.Abs(c.Totals[0] - c.Totals[1]) <= 4); }
                switch (c.Kind)
                {
                    case SkipperKind.Inning: Assert.True(first && c.Inning >= 2 && c.BattingSide == 1); Assert.Equal(3, c.Next.Count); Assert.Equal(c.Pitcher != 0, c.MustChange); if (c.MustChange) must++; break;
                    case SkipperKind.Jam: Assert.True(mask > 1 && c.BattingSide == 1); Assert.Equal(2, c.Next.Count); break;
                    case SkipperKind.Bat: Assert.True(c.BattingSide == 0 && (mask > 1 || mask == 0 && c.Inning >= 3 && c.Outs == 2)); break;
                    case SkipperKind.Steal:
                        Assert.Equal((1, 0), (mask, c.BattingSide));
                        Assert.Equal(c.Bases[0], Id(0, c.Runner));
                        Assert.Equal(c.Runner != 3, c.Options.Contains(SkipperGame.SendHim));   // no record, no offer
                        if (c.Runner == 3) noRecord++;
                        if (c.Options.Contains(SkipperGame.SendFastMan)) { fast++; Assert.NotEqual(4, c.Runner); Assert.NotEqual(SkipperGame.FastMan, c.Runner); }
                        else if (c.Runner == 4) sure++;
                        break;
                }
            }
            Assert.All(s.Asked.Where(c => c.Kind != SkipperKind.Inning).GroupBy(c => (c.Inning, c.BattingSide)), h => Assert.True(h.Count() <= 3));
        }
        Assert.InRange(most, 10, SkipperGame.MaxCalls);
        Assert.All(Enum.GetValues<SkipperKind>(), k => Assert.True(kinds[k] > 500, $"{k}"));
        Assert.True(must > 200 && noRecord > 50 && sure > 50 && fast > 200, $"{must} {noRecord} {sure} {fast}");
    }

    [Fact]
    public void A_fast_man_without_a_record_is_not_offered_and_nobody_to_send_means_no_question()
    {
        for (ulong m = 0; m < 200; m++)
        {
            var (s, _) = Finish(Game(m, steal: (_, _) => null), Keep);
            Assert.DoesNotContain(s.Asked, c => c.Kind == SkipperKind.Steal);
            (s, _) = Finish(Game(m, steal: (_, n) => n == SkipperGame.FastMan ? .60 : .64), Keep);   // slower than the man on first
            Assert.DoesNotContain(s.Asked, c => c.Options.Contains(SkipperGame.SendFastMan));
        }
    }

    [Fact]
    public void Steals_are_kept_straight()
    {
        int safe = 0, caught = 0, third = 0, fast = 0, pitcherAfter = 0;
        for (var m = 0; m < 3000; m++)
        {
            var g = Game((ulong)m);
            var rnd = Mixed(m);
            var (s, answers) = Finish(g, c => c.Kind == SkipperKind.Steal ? c.Options[^1] : rnd(c));
            Assert.Equal(All(s), All(SkipperGame.Play(g, answers)));   // same seed and answers, same game
            foreach (var x in s.Moves.Where(Ran))
            {
                var call = s.Asked.Single(c => c.Kind == SkipperKind.Steal && c.BeforePlay == x.BeforePlay && c.Inning == x.Inning);
                Assert.Equal(call.Runner, x.Out);
                Assert.Null(x.Bases[0]); Assert.Null(x.Bases[2]);
                var replay = s.Plays.Skip(x.BeforePlay).Where(p => p.BattingSide == 0).ToList();
                if (x.Kind == MoveKind.Safe)
                {
                    safe++;
                    Assert.Equal(Id(0, x.In), x.Bases[1]); Assert.Equal(call.Outs, x.Outs);
                    var next = s.Plays[x.BeforePlay];   // straight to the pitch: no other question before it
                    Assert.Equal((x.Inning, 0), (next.Inning, next.BattingSide)); Assert.Equal(call.Next[0], next.Batter);
                    Assert.Single(s.Asked, c => c.BeforePlay == x.BeforePlay && c.Inning == x.Inning && c.BattingSide == 0);
                }
                else
                {
                    caught++;
                    Assert.Null(x.Bases[1]); Assert.Equal(call.Outs + 1, x.Outs);
                    if (x.Outs == 3)
                    {
                        third++;
                        if (x.BeforePlay < s.Plays.Count) Assert.Equal((x.Inning + 1, 1), (s.Plays[x.BeforePlay].Inning, s.Plays[x.BeforePlay].BattingSide));
                        if (replay.Count > 0) Assert.Equal(s.Plays.Last(p => p.Index < x.BeforePlay && p.BattingSide == 0).Spot + 1 is var sp && sp == 9 ? 0 : sp, replay[0].Spot);
                        if (s.Asked.Any(c => c.Kind == SkipperKind.Inning && c.BeforePlay == x.BeforePlay)) pitcherAfter++;
                    }
                }
                if (x.In == x.Out) continue;
                fast++;
                Assert.Equal(SkipperGame.FastMan, x.In);
                Assert.DoesNotContain(replay, p => p.Batter == x.Out);
                Assert.DoesNotContain(s.Plays.Skip(x.BeforePlay), p => p.Play.BasesBefore.Contains(Id(0, x.Out)));
            }
        }
        Assert.True(safe > 500 && caught > 200 && third > 50 && fast > 200 && pitcherAfter > 20, $"{safe} {caught} {third} {fast} {pitcherAfter}");
    }

    [Fact]
    public void The_chance_on_the_card_is_the_chance_of_the_dice()
    {
        var tries = new System.Collections.Concurrent.ConcurrentBag<(double Chance, bool Safe)>();
        Parallel.For(0, 60_000, m =>
        {
            var g = Game((ulong)m);
            var s = SkipperGame.Play(g, c => c.Kind == SkipperKind.Steal ? c.Options[^1] : Keep(c));
            foreach (var x in s.Moves.Where(Ran))
            {
                var call = s.Asked.Single(c => c.Kind == SkipperKind.Steal && c.BeforePlay == x.BeforePlay && c.Inning == x.Inning);
                tries.Add((SkipperGame.Chance(g, call, x.In == x.Out ? SkipperGame.SendHim : SkipperGame.SendFastMan), x.Kind == MoveKind.Safe));
            }
        });
        Assert.True(tries.Count > 100_000, $"{tries.Count}");
        Assert.InRange(tries.Average(t => (t.Safe ? 1 : 0) - t.Chance), -.005, .005);
        Assert.All(tries.GroupBy(t => t.Chance).Where(t => t.Count() > 5000), t => Assert.InRange(t.Average(x => x.Safe ? 1.0 : 0), t.Key - .02, t.Key + .02));
    }

    [Fact]
    public void Nobody_comes_back_and_a_reliever_pitches_one_inning_at_most()
    {
        var changes = new int[2, 2];
        for (var m = 0; m < 2000; m++)
        {
            var (s, _) = Finish(Game((ulong)m), Mixed(m));
            foreach (var side in new[] { 0, 1 })
            {
                var mine = s.Moves.Where(x => x.Side == side && x.In != x.Out).ToList();
                Assert.Equal(mine.Count, mine.Select(x => x.In).Distinct().Count());
                Assert.All(mine, x => Assert.True(x.In >= 10));
                foreach (var x in mine)
                {
                    changes[side, x.Kind == MoveKind.Pitcher ? 1 : 0]++;
                    Assert.DoesNotContain(s.Plays.Skip(x.BeforePlay), p => x.Kind == MoveKind.Pitcher ? p.BattingSide != side && p.Pitcher == x.Out : p.BattingSide == side && p.Batter == x.Out);
                }
                foreach (var arm in s.Plays.Where(p => p.BattingSide != side && p.Pitcher != 0).GroupBy(p => p.Pitcher))
                    if (arm.Select(p => p.Inning).Distinct().Count() > 1) Assert.Equal(3, mine.Count(x => x.Kind == MoveKind.Pitcher));   // only the last one left may go on
            }
            Assert.DoesNotContain(s.Moves, x => x.Side == 1 && Ran(x));   // the computer never steals
        }
        Assert.All(changes.Cast<int>(), n => Assert.True(n > 300, string.Join(",", changes.Cast<int>())));
    }

    /// <summary>The computer knows the field, not the dice: other luck from here on, same choice here.</summary>
    [Fact]
    public void The_computer_cannot_see_what_is_coming()
    {
        var seen = 0;
        for (ulong m = 0; m < 1500; m++)
        {
            var a = SkipperGame.Play(Game(m), c => Keep(c));
            foreach (var at in a.Moves.Where(x => x.Side == 1).Select(x => x.BeforePlay).Distinct())
            {
                var b = SkipperGame.Play(Game(m, seeds: n => n < at ? Seed(m, n) : Seed(m + 777_777, n)), c => Keep(c));
                Assert.Equal(a.Moves.Where(x => x.BeforePlay <= at).Select(Text), b.Moves.Where(x => x.BeforePlay <= at).Select(Text));
                seen++;
            }
        }
        Assert.True(seen > 500);
    }

    [Fact]
    public void Bad_answers_are_refused()
    {
        for (ulong m = 0; m < 30; m++)
        {
            var g = Game(m);
            var a = new List<int>();
            for (var s = SkipperGame.Play(g, a); !s.Done; s = SkipperGame.Play(g, a))
            {
                var c = s.Call!;
                foreach (var bad in Enumerable.Range(-1, 30).Where(x => !c.Options.Contains(x) && (x != 0 || c.MustChange))) Assert.Throws<ArgumentException>(() => SkipperGame.Play(g, a.Append(bad).ToList()));
                a.Add(Keep(c));
            }
            Assert.Throws<ArgumentException>(() => SkipperGame.Play(g, a.Append(0).ToList()));
        }
    }

    [Fact]
    public void Endless_hitting_stops_at_the_caps()
    {
        var (s, _) = Finish(Game(3, rates: (_, _, _) => Rates.From(0, 0, 0, 1, 0, 0, 0)), Keep);
        Assert.True(s.Capped);
        Assert.InRange(s.Plays.Count, 30, ManagedGame.MaxPlays);
    }

    [Fact]
    public void Win_chances_make_sense()
    {
        double V(int inning, int side, int outs, int bases, int lead) => Situations.HomeWins(inning, side, outs, bases, lead);
        Assert.InRange(V(1, 1, 0, 0, 0), .47, .53);
        Assert.Equal(1, V(3, 0, 1, 0, 1)); Assert.Equal(0, V(3, 0, 3, 0, -1)); Assert.Equal(1, V(3, 1, 3, 0, 2));
        Assert.True(V(3, 0, 0, 2, 0) > V(3, 0, 0, 1, 0) && V(3, 0, 0, 1, 0) > V(3, 0, 0, 0, 0) && V(3, 0, 0, 0, 0) > V(3, 0, 1, 0, 0));
        for (var inning = 1; inning <= 9; inning++) for (var side = 0; side < 2; side++) for (var outs = 0; outs < 3; outs++) for (var bases = 0; bases < 8; bases++) for (var lead = -9; lead < 9; lead++)
            Assert.True(V(inning, side, outs, bases, lead) <= V(inning, side, outs, bases, lead + 1) + 1e-9);
        // The table agrees with games played out by average men.
        var g = new ManagedGame.Setup((_, _, _) => Situations.Average, Id, true, null!, _ => .03);
        double wins = 0; const int n = 40_000;
        for (var m = 0; m < n; m++) { var s = ManagedGame.Play(g with { SeedFor = k => Seed((ulong)m + 5_000_000, k), Managed = false }, Array.Empty<int>()); wins += s.Winner == 0 ? 1 : 0; }
        Assert.InRange(wins / n - V(1, 1, 0, 0, 0), -.01, .01);
    }
}
