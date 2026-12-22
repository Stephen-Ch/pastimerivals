namespace PastimeRivals.Engine;

/// <summary>
/// Deeper calls: the home side's chance to win a 3-inning manager game from any inning, half, outs, bases and score, when average men bat.
/// Solved once from the same base running the game uses. Bases are a mask: 1 first, 2 second, 4 third.
/// </summary>
public static class Situations
{
    private const int Last = ManagedGame.ScheduledInnings, End = Last + ManagedGame.MaxExtraInnings, MaxLead = 9, Samples = 4000;
    /// <summary>An average at-bat between drafted teams (300 drafts at level 2, both sides).</summary>
    public static readonly Rates Average = Rates.Normalize(new[] { .17827, .09233, .00900, .15623, .04868, .00500, .03651, .47398 });

    private sealed record Next(double P, int Outs, int Bases, int Runs);
    private sealed class Tables
    {
        public readonly Next[,,][] Moves = new Next[8, 3, 8][];
        public readonly double[,,,,] Win = new double[End + 1, 2, 3, 8, 2 * MaxLead + 1];
    }
    private static readonly Lazy<Tables> Solved = new(Solve);

    /// <summary>Works the tables out now (well under a second), so the first question does not wait.</summary>
    public static void Warm() => _ = Solved.Value;

    public static int Mask(string?[] bases) => (bases[0] is null ? 0 : 1) + (bases[1] is null ? 0 : 2) + (bases[2] is null ? 0 : 4);

    /// <summary>The home side's chance to win when these men bat in turn and average men follow. Lead: home runs minus visitor runs. Three outs: the half is over.</summary>
    public static double HomeWins(int inning, int battingSide, int outs, int bases, int lead, params Rates[] batters) => From(Solved.Value, inning, battingSide, outs, bases, lead, batters, 0);

    private static double From(Tables t, int inning, int side, int outs, int bases, int lead, Rates[] batters, int k)
    {
        if (inning >= Last && side == 0 && lead > 0) return 1;
        lead = Math.Clamp(lead, -MaxLead, MaxLead);
        if (outs >= 3)
        {
            if (side == 1) return inning >= Last && lead > 0 ? 1 : From(t, inning, 0, 0, inning > Last ? 2 : 0, lead, batters, batters.Length);
            if (inning >= Last && lead != 0 || inning >= End) return 0;   // the visitors won, or a tie after the last extra inning
            return From(t, inning + 1, 1, 0, inning + 1 > Last ? 2 : 0, lead, batters, batters.Length);
        }
        return k < batters.Length ? AtBat(t, batters[k], inning, side, outs, bases, lead, batters, k + 1) : t.Win[Math.Min(inning, End), side, outs, bases, lead + MaxLead];
    }

    private static double AtBat(Tables t, Rates now, int inning, int side, int outs, int bases, int lead, Rates[] batters, int k)
    {
        double sum = 0;
        for (var o = 0; o < 8; o++)
        {
            double q = 0;
            foreach (var m in t.Moves[o, outs, bases]) q += m.P * From(t, inning, side, m.Outs, m.Bases, lead + (side == 0 ? m.Runs : -m.Runs), batters, k);
            sum += now.Values[o] * q;
        }
        return sum;
    }

    private static Tables Solve()
    {
        var t = new Tables();
        var men = new[] { "a", "b", "c" };
        for (var o = 0; o < 8; o++) for (var outs = 0; outs < 3; outs++) for (var bases = 0; bases < 8; bases++)
        {
            var seen = new Dictionary<(int, int, int), int>();
            var r = new SeededRandom((ulong)(o * 1000 + outs * 100 + bases + 1));
            for (var n = 0; n < Samples; n++)
            {
                var on = men.Select((m, i) => (bases >> i & 1) == 1 ? m : null).ToArray();
                var p = BaseRunning.Apply((Outcome)o, (Outcome)o == Outcome.Oip ? BaseRunning.SplitOip(r, .03) : OutType.None, outs, on, "x", r);
                var k = (p.OutsAfter, p.OutsAfter >= 3 ? 0 : Mask(p.BasesAfter), p.Scored.Count);
                seen[k] = seen.GetValueOrDefault(k) + 1;
            }
            t.Moves[o, outs, bases] = seen.Select(x => new Next((double)x.Value / Samples, x.Key.Item1, x.Key.Item2, x.Key.Item3)).ToArray();
        }
        var none = Array.Empty<Rates>();
        // Backwards from the end. The sweeps settle the states that can follow themselves (a walk with the bases loaded).
        for (var inning = End; inning >= 1; inning--) for (var side = 0; side < 2; side++) for (var outs = 2; outs >= 0; outs--) for (var sweep = 0; sweep < 25; sweep++)
            for (var bases = 7; bases >= 0; bases--) for (var lead = -MaxLead; lead <= MaxLead; lead++)
                t.Win[inning, side, outs, bases, lead + MaxLead] = AtBat(t, Average, inning, side, outs, bases, lead, none, 0);
        return t;
    }
}
