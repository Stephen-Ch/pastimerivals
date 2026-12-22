namespace PastimeRivals.Engine;

/// <summary>What a manager is asked: who pitches this inning, a new pitcher in a jam, or a pinch hitter.</summary>
public enum CallKind { Inning, Jam, Bat }

/// <summary>
/// A question waiting for the home manager. Options are roster numbers still available (bench bats or relievers); the answer is one of
/// them, or 0 to leave things as they are. Next holds the visitors' next hitters (Inning: 3, Jam: 2), or the spot's own batter (Bat).
/// </summary>
public sealed record ManagerCall(int Number, CallKind Kind, int BeforePlay, int Inning, int BattingSide, int Outs, string?[] Bases, int[] Totals,
    int Pitcher, IReadOnlyList<int> Next, IReadOnlyList<int> Options);

/// <summary>One plate appearance. Batter and Pitcher are roster numbers on their own side.</summary>
public sealed record ManagedPlay(int Index, int Inning, int BattingSide, int Spot, int Batter, int Pitcher, ulong Seed, PlayResult Play, int Runs);

/// <summary>The game so far. Call is the open question, or null when the game is over.</summary>
public sealed record ManagedState(IReadOnlyList<ManagedPlay> Plays, IReadOnlyList<ManagerCall> Asked, ManagerCall? Call, int[][] LineScore, int[] Totals, int Winner, int Innings, bool Capped)
{
    public bool Done => Call is null;
}

/// <summary>
/// Road to 9: Last Licks with a manager. Side 1 (visitors, the computer) bats first and never makes a change; side 0 (home) is asked
/// at the moments the question rule names. Both sides use a designated hitter. Each plate appearance is played exactly like
/// HalfInning.Play. Pure: the same rosters, seeds and answers always give the same game, so a game is stored as its answers.
/// Roster numbers: 0 the starter, 1 to 9 the batting order, 10 to 12 the bench, 13 to 15 the relievers.
/// </summary>
public sealed class ManagedGame
{
    public const int ScheduledInnings = 3, MaxExtraInnings = 6, LineupLength = 9;
    public const int FirstBench = 10, FirstReliever = 13, HomeRoster = 16, VisitorRoster = 10;
    public const int MaxPaPerHalf = 30, MaxPlays = 250, MaxCallsPerHalf = 2, MaxCalls = 12, CloseScore = 4;

    /// <param name="Rates">Rates(battingSide, batter, pitcher) by roster number.</param>
    /// <param name="Ids">Ids(side, roster number): the player id.</param>
    /// <param name="SeedFor">seed for plate appearance number n.</param>
    /// <param name="ReachOnError">reach-on-error share per batting side.</param>
    /// <param name="Steal">Steal(side, roster number): his real chance to steal second, or null without a record. Read by SkipperGame only.</param>
    /// <param name="ComputerGain">How much win chance the computer must gain before it changes a man. Read by SkipperGame only.</param>
    /// <param name="PitcherFor">PitcherFor(side, inning): who starts that inning, when both sides set it before the game (friend games). Null: the starter stays until a call.</param>
    public sealed record Setup(Func<int, int, int, Rates> Rates, Func<int, int, string> Ids, bool RunnerOnSecondInExtras, Func<int, ulong> SeedFor, Func<int, double> ReachOnError,
        int Innings = ScheduledInnings, int ExtraInnings = MaxExtraInnings, bool Managed = true, Func<int, int, int>? PitcherFor = null,
        Func<int, int, double?>? Steal = null, double ComputerGain = SkipperGame.ComputerGain);

    /// <summary>What a plate appearance is worth to the batting side, in runs (linear weights).</summary>
    public static double RunValue(Rates r) => .32 * (r[Outcome.Bb] + r[Outcome.Hbp]) + .47 * r[Outcome.Single] + .77 * r[Outcome.Double] + 1.04 * r[Outcome.Triple] + 1.4 * r[Outcome.Hr]
        - .27 * (r[Outcome.K] + r[Outcome.Oip]);

    private readonly Setup _g;
    private readonly Func<ManagerCall, int?> _answer;
    private readonly int[][] _order = { Enumerable.Range(1, LineupLength).ToArray(), Enumerable.Range(1, LineupLength).ToArray() };
    private readonly int[] _pitcher = new int[2], _next = new int[2], _totals = new int[2];
    private readonly List<int> _bench = new() { 10, 11, 12 }, _pen = new() { 13, 14, 15 };
    private readonly List<ManagedPlay> _plays = new();
    private readonly List<ManagerCall> _asked = new();
    private readonly List<int>[] _line = { new(), new() };
    private ManagerCall? _open;
    private int _inning = 1;

    private ManagedGame(Setup g, Func<ManagerCall, int?> answer) { _g = g; _answer = answer; }

    /// <summary>Plays from the first pitch with the answers given so far, up to the next question or the end.</summary>
    /// <exception cref="ArgumentException">an answer was not one of its question's options, or there are more answers than questions.</exception>
    public static ManagedState Play(Setup g, IReadOnlyList<int> answers)
    {
        var s = Play(g, c => c.Number < answers.Count ? answers[c.Number] : null);
        return s.Done && s.Asked.Count < answers.Count ? throw new ArgumentException("More answers than questions.") : s;
    }

    /// <summary>Plays with a manager who answers as asked; null leaves the question open and stops there.</summary>
    public static ManagedState Play(Setup g, Func<ManagerCall, int?> answer)
    {
        var m = new ManagedGame(g, answer);
        var capped = m.Run();
        var t = m._totals;
        return new ManagedState(m._plays, m._asked, m._open, new[] { m._line[0].ToArray(), m._line[1].ToArray() }, t, m._open is not null || t[0] == t[1] ? -1 : t[0] > t[1] ? 0 : 1,
            m._inning, capped);
    }

    /// <summary>True when a safety cap cut a half or the game short.</summary>
    private bool Run()
    {
        var capped = false;
        for (; ; _inning++)
        {
            foreach (var side in new[] { 1, 0 })
            {
                if (side == 0 && _inning >= _g.Innings && _totals[0] > _totals[1]) break;   // home leads: no bottom of the last
                if (!Half(side, ref capped)) return capped;
                if (_plays.Count >= MaxPlays) return true;
            }
            if (_inning >= _g.Innings && _totals[0] != _totals[1] || _inning == _g.Innings + _g.ExtraInnings) return capped;
        }
    }

    /// <summary>One half inning; false when it stopped at a question.</summary>
    private bool Half(int side, ref bool capped)
    {
        var last = _inning >= _g.Innings;
        var bases = new string?[3];
        if (_inning > _g.Innings && _g.RunnerOnSecondInExtras) bases[1] = _g.Ids(side, _order[side][(_next[side] + LineupLength - 1) % LineupLength]);
        int outs = 0, runs = 0, asked = 0;
        var limit = side == 0 && last ? _totals[1] - _totals[0] + 1 : int.MaxValue;   // walk-off
        _line[side].Add(0);
        if (_g.PitcherFor is { } plan) _pitcher[1 - side] = plan(1 - side, _inning);
        var justAsked = false;
        if (side == 1 && _g.Managed && _inning > 1 && _pen.Count > 0 && _asked.Count < MaxCalls)
        {
            if (!Ask(CallKind.Inning, side, outs, bases, Upcoming(3), _pen, out var a)) return false;
            if (a != 0) BringIn(a);
            justAsked = true;
        }
        for (var n = 0; outs < 3; n++)
        {
            if (n >= MaxPaPerHalf || _plays.Count >= MaxPlays) { capped = true; break; }
            if (_g.Managed && !justAsked && asked < MaxCallsPerHalf && _asked.Count < MaxCalls && Question(side, outs, bases, last) is { } kind)
            {
                asked++;
                var spot0 = _next[side];
                if (!Ask(kind, side, outs, bases, kind == CallKind.Bat ? new[] { _order[0][spot0] } : Upcoming(2), kind == CallKind.Bat ? _bench : _pen, out var a)) return false;
                if (a != 0 && kind == CallKind.Bat) { _order[0][spot0] = a; _bench.Remove(a); }
                else if (a != 0) BringIn(a);
            }
            justAsked = false;
            int spot = _next[side], batter = _order[side][spot], pitcher = _pitcher[1 - side];
            var (p, scored, seed) = AtBat(_g, _plays.Count, side, batter, pitcher, outs, bases, runs, limit);
            _plays.Add(new ManagedPlay(_plays.Count, _inning, side, spot, batter, pitcher, seed, p, scored));
            runs += scored;
            _totals[side] += scored;
            _line[side][^1] = runs;
            outs = p.OutsAfter;
            bases = p.BasesAfter;
            _next[side] = (spot + 1) % LineupLength;
            if (runs >= limit) break;
        }
        return true;
    }

    /// <summary>One plate appearance, cut short when it brings in the winning run (limit: the runs the half may still use).</summary>
    internal static (PlayResult Play, int Runs, ulong Seed) AtBat(Setup g, int index, int side, int batter, int pitcher, int outs, string?[] bases, int runs, int limit)
    {
        var seed = g.SeedFor(index);
        var outcome = Simulator.Draw(g.Rates(side, batter, pitcher), new SeededRandom(seed));
        var run = new SeededRandom(seed ^ 0xBA5E0B5E0B5E0B5EUL);
        var ot = outcome == Outcome.Oip ? BaseRunning.SplitOip(run, g.ReachOnError(side)) : OutType.None;
        var p = BaseRunning.Apply(outcome, ot, outs, bases, g.Ids(side, batter), run);
        var scored = p.Scored.Count;
        if (runs + scored >= limit && outcome != Outcome.Hr)
        {
            p = HalfInning.WalkOff(p, limit - runs);
            scored = limit - runs;
        }
        if (runs + scored >= limit) p = p with { BasesAfter = new string?[3] };
        return (p, scored, seed);
    }

    /// <summary>The question rule inside a half inning: only when it matters, and only when somebody better is waiting.</summary>
    private CallKind? Question(int side, int outs, string?[] bases, bool last)
    {
        if (Math.Abs(_totals[0] - _totals[1]) > CloseScore) return null;
        var scoring = bases[1] is not null || bases[2] is not null;
        if (side == 1)
            return scoring && _pen.Count > 0 && _pen.Min(p => Against(p, 2)) < Against(_pitcher[0], 2) ? CallKind.Jam : null;
        if (!(scoring || last && (bases[0] is not null || outs == 2)) || _bench.Count == 0) return null;
        double Value(int b) => RunValue(_g.Rates(0, b, _pitcher[1]));
        return _bench.Max(Value) > Value(_order[0][_next[0]]) ? CallKind.Bat : null;
    }

    private bool Ask(CallKind kind, int side, int outs, string?[] bases, IReadOnlyList<int> next, List<int> options, out int answer)
    {
        var call = new ManagerCall(_asked.Count, kind, _plays.Count, _inning, side, outs, (string?[])bases.Clone(), (int[])_totals.Clone(), _pitcher[1 - side], next, options.ToArray());
        answer = 0;
        if (_answer(call) is not { } given) { _open = call; return false; }
        answer = given;
        if (answer != 0 && !options.Contains(answer)) throw new ArgumentException("That player is not available.");
        _asked.Add(call);
        return true;
    }

    private void BringIn(int reliever) { _pitcher[0] = reliever; _pen.Remove(reliever); }
    private int[] Upcoming(int n) => Enumerable.Range(0, n).Select(k => _order[1][(_next[1] + k) % LineupLength]).ToArray();
    private double Against(int pitcher, int n) => Upcoming(n).Sum(b => RunValue(_g.Rates(1, b, pitcher)));
}
