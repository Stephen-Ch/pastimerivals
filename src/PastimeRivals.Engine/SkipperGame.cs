namespace PastimeRivals.Engine;

/// <summary>What the manager is asked: who pitches this inning, a new pitcher in a jam, a pinch hitter, or whether the man on first goes.</summary>
public enum SkipperKind { Inning, Jam, Bat, Steal }

/// <summary>
/// A question for a manager. Options are the answers besides 0 ("leave it"): roster numbers, or for a steal SkipperGame.SendHim and SendFastMan.
/// MustChange: 0 is not allowed (a reliever has had his inning). Next holds the coming hitters: 3 (Inning), 2 (Jam), or the batter and the man on deck.
/// Left: the men still on the bench or in the bullpen. Runner: the man on first when he is the only one on base, else 0.
/// </summary>
public sealed record SkipperCall(int Number, SkipperKind Kind, int BeforePlay, int Inning, int BattingSide, int Outs, string?[] Bases, int[] Totals,
    int Pitcher, IReadOnlyList<int> Next, IReadOnlyList<int> Options, bool MustChange, int Left, int Runner)
{
    /// <summary>The side that decides.</summary>
    public int Side => Kind is SkipperKind.Bat or SkipperKind.Steal ? BattingSide : 1 - BattingSide;
}

public enum MoveKind { Safe, Caught, Pitcher, Hitter }

/// <summary>
/// Something a manager did before a plate appearance. In takes the place of Out; for a steal In is the runner, and Out the man he ran for (the same man when he ran himself).
/// Outs and Bases are as they stand after it. A man caught for the third out ends the half, so the next play belongs to the other side.
/// </summary>
public sealed record SkipperMove(int BeforePlay, int Inning, int BattingSide, int Side, MoveKind Kind, int In, int Out, int Outs, string?[] Bases);

/// <summary>The game so far. Call is the open question, or null when the game is over.</summary>
public sealed record SkipperState(IReadOnlyList<ManagedPlay> Plays, IReadOnlyList<SkipperMove> Moves, IReadOnlyList<SkipperCall> Asked, SkipperCall? Call, int[][] LineScore, int[] Totals,
    int Winner, int Innings, bool Capped)
{
    public bool Done => Call is null;
}

/// <summary>
/// Deeper calls (rules version 4): the 3-inning manager game with steals, a bench and bullpen of men with jobs, and a computer that manages too.
/// Side 0 (home) is the player, side 1 the computer; both have the same 16 men: 0 the starter, 1 to 9 the order, 10 the star, 11 the fast man,
/// 12 a third bat, 13 to 15 the relievers. A reliever pitches one inning at most while another is left. Every plate appearance is played as in
/// ManagedGame. Pure: the same rosters, seeds and answers always give the same game.
/// </summary>
public sealed class SkipperGame
{
    public const int Star = 10, FastMan = 11, Roster = 16, SendHim = 20, SendFastMan = 21;
    public const int MaxCallsPerHalf = 3, MaxCalls = 20, CloseScore = 4;
    /// <summary>Questions inside an inning stop here, so there is room left for who pitches the next ones.</summary>
    private const int MaxInsideCalls = 16;
    /// <summary>The fast man runs only for a man less sure than this.</summary>
    public const double SureRunner = .75;
    /// <summary>What a man is worth later, in win chance for each inning still to come, and how much the computer must gain before it moves.</summary>
    public const double KeepValue = .006, ComputerGain = .004;
    private const ulong StealSalt = 0x57EA157EA157EA15UL;

    private readonly ManagedGame.Setup _g;
    private readonly Func<SkipperCall, int?> _answer;
    private readonly int[][] _order = { Enumerable.Range(1, ManagedGame.LineupLength).ToArray(), Enumerable.Range(1, ManagedGame.LineupLength).ToArray() };
    private readonly int[] _pitcher = new int[2], _next = new int[2], _totals = new int[2];
    private readonly List<int>[] _bench = { new() { 10, 11, 12 }, new() { 10, 11, 12 } }, _pen = { new() { 13, 14, 15 }, new() { 13, 14, 15 } };
    private readonly List<ManagedPlay> _plays = new();
    private readonly List<SkipperMove> _moves = new();
    private readonly List<SkipperCall> _asked = new();
    private readonly List<int>[] _line = { new(), new() };
    private SkipperCall? _open;
    private int _inning = 1;

    private SkipperGame(ManagedGame.Setup g, Func<SkipperCall, int?> answer) { _g = g; _answer = answer; }

    /// <summary>Plays from the first pitch with the answers given so far, up to the next question or the end.</summary>
    /// <exception cref="ArgumentException">an answer was not one of its question's options, or there are more answers than questions.</exception>
    public static SkipperState Play(ManagedGame.Setup g, IReadOnlyList<int> answers)
    {
        var s = Play(g, c => c.Number < answers.Count ? answers[c.Number] : null);
        return s.Done && s.Asked.Count < answers.Count ? throw new ArgumentException("More answers than questions.") : s;
    }

    /// <summary>Plays with a manager who answers as asked; null leaves the question open and stops there.</summary>
    public static SkipperState Play(ManagedGame.Setup g, Func<SkipperCall, int?> answer)
    {
        var m = new SkipperGame(g, answer);
        var capped = m.Run();
        var t = m._totals;
        return new SkipperState(m._plays, m._moves, m._asked, m._open, new[] { m._line[0].ToArray(), m._line[1].ToArray() }, t,
            m._open is not null || t[0] == t[1] ? -1 : t[0] > t[1] ? 0 : 1, m._inning, capped);
    }

    // ---- What a choice is worth ----

    /// <summary>Every allowed answer with the chance that the home side wins, from what the question shows.</summary>
    public static List<(int Answer, double HomeWins)> Weigh(ManagedGame.Setup g, SkipperCall c)
    {
        int side = c.BattingSide, mask = Situations.Mask(c.Bases), lead = c.Totals[0] - c.Totals[1];
        double With(int outs, int bases, params Rates[] men) => Situations.HomeWins(c.Inning, side, outs, bases, lead, men);
        double Value(int answer)
        {
            if (c.Kind is SkipperKind.Inning or SkipperKind.Jam) return With(c.Outs, mask, c.Next.Select(b => g.Rates(side, b, answer == 0 ? c.Pitcher : answer)).ToArray());
            var deck = g.Rates(side, c.Next[1], c.Pitcher);
            if (c.Kind == SkipperKind.Bat || answer == 0) return With(c.Outs, mask, g.Rates(side, answer == 0 ? c.Next[0] : answer, c.Pitcher), deck);
            var safe = Chance(g, c, answer);
            var up = g.Rates(side, c.Next[0], c.Pitcher);
            return safe * With(c.Outs, 2, up, deck) + (1 - safe) * With(c.Outs + 1, 0, up, deck);
        }
        return (c.MustChange ? c.Options : c.Options.Prepend(0)).Select(a => (a, Value(a))).ToList();
    }

    /// <summary>The chance on a steal card, and the one the dice use.</summary>
    public static double Chance(ManagedGame.Setup g, SkipperCall c, int answer) =>
        g.Steal?.Invoke(c.BattingSide, answer == SendHim ? c.Runner : FastMan) ?? throw new ArgumentException("No steal record.");

    /// <summary>A sensible manager's answer: the best chance to win, after a price for a man who then cannot help later. Changes only for a gain of atLeast.</summary>
    public static int Choose(ManagedGame.Setup g, SkipperCall c, double atLeast = 0)
    {
        double sign = c.Side == 0 ? 1 : -1;
        var later = Math.Max(0, ManagedGame.ScheduledInnings - c.Inning);
        double Price(int a) => a switch
        {
            0 => 0,
            SendHim => .001,
            _ => .001 + KeepValue * (a == Star ? 2 : 1) * later * (c.Left <= later ? 1.5 : 1),
        };
        var all = Weigh(g, c);
        var best = all.MaxBy(x => sign * x.HomeWins - Price(x.Answer));
        return !c.MustChange && sign * (best.HomeWins - all[0].HomeWins) <= atLeast ? 0 : best.Answer;
    }

    // ---- The game ----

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
                if (_plays.Count >= ManagedGame.MaxPlays) return true;
            }
            if (_inning >= _g.Innings && _totals[0] != _totals[1] || _inning == _g.Innings + _g.ExtraInnings) return capped;
        }
    }

    /// <summary>One half inning; false when it stopped at a question.</summary>
    private bool Half(int side, ref bool capped)
    {
        var bases = new string?[3];
        if (_inning > _g.Innings && _g.RunnerOnSecondInExtras) bases[1] = _g.Ids(side, _order[side][(_next[side] + ManagedGame.LineupLength - 1) % ManagedGame.LineupLength]);
        int outs = 0, runs = 0, asked = 0;
        var limit = side == 0 && _inning >= _g.Innings ? _totals[1] - _totals[0] + 1 : int.MaxValue;   // walk-off
        _line[side].Add(0);
        for (var n = 0; outs < 3; n++)
        {
            if (n >= ManagedGame.MaxPaPerHalf || _plays.Count >= ManagedGame.MaxPlays) { capped = true; break; }
            var start = n == 0 && _inning > 1;
            // The computer decides first, so the player always answers to what is on the field.
            if (Computer(side, start, outs, bases) is { } its && Choose(_g, its, _g.ComputerGain) is var move and not 0) Do(its, move, ref outs, ref bases);
            var call = Ask(side, start, outs, bases, asked);
            if (call is not null)
            {
                if (call.Kind != SkipperKind.Inning) asked++;
                if (_answer(call) is not { } answer) { _open = call; return false; }
                if (answer == 0 ? call.MustChange : !call.Options.Contains(answer)) throw new ArgumentException("That is not one of the choices.");
                _asked.Add(call);
                if (answer != 0) Do(call, answer, ref outs, ref bases);
                if (outs == 3) break;   // caught stealing: the same man bats first next time
            }
            int spot = _next[side], batter = _order[side][spot], pitcher = _pitcher[1 - side];
            var (p, scored, seed) = ManagedGame.AtBat(_g, _plays.Count, side, batter, pitcher, outs, bases, runs, limit);
            _plays.Add(new ManagedPlay(_plays.Count, _inning, side, spot, batter, pitcher, seed, p, scored));
            runs += scored;
            _totals[side] += scored;
            _line[side][^1] = runs;
            outs = p.OutsAfter;
            bases = p.BasesAfter;
            _next[side] = (spot + 1) % ManagedGame.LineupLength;
            if (runs >= limit) break;
        }
        return true;
    }

    private bool Close => Math.Abs(_totals[0] - _totals[1]) <= CloseScore;

    /// <summary>The computer's own question before this plate appearance: its pitcher when home bats, a pinch hitter when it bats. It never steals.</summary>
    private SkipperCall? Computer(int side, bool start, int outs, string?[] bases)
    {
        if (side == 0 && start) return Pitching(side, outs, bases, SkipperKind.Inning);
        if (!Close || Situations.Mask(bases) == 0) return null;
        return side == 0 ? Pitching(side, outs, bases, SkipperKind.Jam) : _bench[side].Count == 0 ? null : Make(SkipperKind.Bat, side, outs, bases, _bench[side], false, _bench[side].Count);
    }

    /// <summary>The player's question before this plate appearance, or null.</summary>
    private SkipperCall? Ask(int side, bool start, int outs, string?[] bases, int asked)
    {
        if (_asked.Count >= MaxCalls) return null;
        if (side == 1 && start) return Pitching(side, outs, bases, SkipperKind.Inning);
        if (!Close || asked >= MaxCallsPerHalf || _asked.Count >= MaxInsideCalls) return null;
        var mask = Situations.Mask(bases);
        var scoring = mask > 1;
        if (side == 1) return scoring && _pen[0].Count > 0 && _pen[0].Min(p => Against(p, 2)) < Against(_pitcher[0], 2) ? Pitching(side, outs, bases, SkipperKind.Jam) : null;
        if (mask == 1)
        {
            var him = _g.Steal?.Invoke(side, Runner(side, bases));
            var options = new List<int>();
            if (him is not null) options.Add(SendHim);
            if (_bench[side].Contains(FastMan) && _g.Steal?.Invoke(side, FastMan) is { } fast && (him is null || him < SureRunner && fast > him)) options.Add(SendFastMan);
            return options.Count == 0 ? null : Make(SkipperKind.Steal, side, outs, bases, options, false, _bench[side].Count);
        }
        if (_bench[side].Count == 0 || !scoring && !(_inning >= _g.Innings && outs == 2)) return null;
        double Value(int b) => ManagedGame.RunValue(_g.Rates(side, b, _pitcher[1 - side]));
        return _bench[side].Max(Value) > Value(_order[side][_next[side]]) ? Make(SkipperKind.Bat, side, outs, bases, _bench[side], false, _bench[side].Count) : null;
    }

    private SkipperCall? Pitching(int side, int outs, string?[] bases, SkipperKind kind)
    {
        var pen = _pen[1 - side];
        return pen.Count == 0 ? null : Make(kind, side, outs, bases, pen, kind == SkipperKind.Inning && _pitcher[1 - side] != 0, pen.Count);
    }

    private SkipperCall Make(SkipperKind kind, int side, int outs, string?[] bases, List<int> options, bool must, int left) => new(_asked.Count, kind, _plays.Count, _inning, side, outs,
        (string?[])bases.Clone(), (int[])_totals.Clone(), _pitcher[1 - side], Upcoming(side, kind == SkipperKind.Inning ? 3 : 2), options.ToArray(), must, left,
        Situations.Mask(bases) == 1 ? Runner(side, bases) : 0);

    private void Do(SkipperCall c, int answer, ref int outs, ref string?[] bases)
    {
        int side = c.BattingSide, owner = c.Side;
        void Note(MoveKind kind, int comesIn, int goes, int o, string?[] b) => _moves.Add(new SkipperMove(_plays.Count, _inning, side, owner, kind, comesIn, goes, o, (string?[])b.Clone()));
        switch (c.Kind)
        {
            case SkipperKind.Inning or SkipperKind.Jam:
                Note(MoveKind.Pitcher, answer, _pitcher[owner], outs, bases);
                _pitcher[owner] = answer;
                _pen[owner].Remove(answer);
                break;
            case SkipperKind.Bat:
                Note(MoveKind.Hitter, answer, _order[side][_next[side]], outs, bases);
                _order[side][_next[side]] = answer;
                _bench[side].Remove(answer);
                break;
            case SkipperKind.Steal:
                var dice = new SeededRandom(unchecked((_g.SeedFor(_plays.Count) ^ StealSalt) * (2UL * (ulong)c.Number + 1)));
                var safe = dice.NextDouble() < Chance(_g, c, answer);
                var runner = answer == SendHim ? c.Runner : FastMan;
                if (answer == SendFastMan)
                {
                    _order[side][Array.IndexOf(_order[side], c.Runner)] = FastMan;
                    _bench[side].Remove(FastMan);
                }
                bases = new[] { null, safe ? _g.Ids(side, runner) : null, null };
                if (!safe) outs++;
                Note(safe ? MoveKind.Safe : MoveKind.Caught, runner, c.Runner, outs, bases);
                break;
        }
    }

    private int Runner(int side, string?[] bases) => _order[side].First(n => _g.Ids(side, n) == bases[0]);
    private int[] Upcoming(int side, int n) => Enumerable.Range(0, n).Select(k => _order[side][(_next[side] + k) % ManagedGame.LineupLength]).ToArray();
    private double Against(int pitcher, int n) => Upcoming(1, n).Sum(b => ManagedGame.RunValue(_g.Rates(1, b, pitcher)));
}
