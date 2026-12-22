namespace PastimeRivals.Api.Stats;

/// <summary>One player's season at stealing second: times on first with second open, bases stolen, times caught. From Retrosheet play-by-play (tools/steals.py).</summary>
public sealed record StealRow(string Id, int Year, int Firsts, int Stolen, int Caught)
{
    public int Tries => Stolen + Caught;
}

/// <summary>
/// Deeper calls: how often a runner makes it to second. His own record is blended with what men who go as often as he does achieve
/// (worth 60 tries; fitted on the next season), then moved from his year's league to the 1990 to 2019 level like every other number in the game.
/// </summary>
public sealed class StealTable
{
    private const double PriorTries = 60;
    private const int NeutralFrom = 1990, NeutralTo = 2019, ModernFrom = 1961;
    // Men who go more often than their league succeed more often. Knots: tries for each time on first, against the league's (base-2 log); values: shift in log odds.
    private static readonly double[] Often = new[] { .18, .37, .75, 1.25, 2, 3.2, 5 }.Select(Math.Log2).ToArray();
    private static readonly double[] ShiftModern = { -.77, -.58, -.34, -.10, .09, .27, .45 }, ShiftOld = { -.30, -.28, -.24, -.13, .05, .31, .65 };

    private readonly Dictionary<(string, int), StealRow> _rows;
    private readonly Dictionary<int, (double Ok, double Rate)> _leagues;
    private readonly double _neutral;

    public StealTable(IEnumerable<StealRow> rows)
    {
        _rows = rows.ToDictionary(r => (r.Id, r.Year));
        static double Share(IEnumerable<StealRow> l) { double s = 0, n = 0; foreach (var r in l) { s += r.Stolen; n += r.Tries; } return n > 0 ? s / n : 0; }
        _leagues = _rows.Values.GroupBy(r => r.Year).Select(g => (g.Key, Ok: Share(g), Rate: (double)g.Sum(r => r.Tries) / Math.Max(1, g.Sum(r => r.Firsts))))
            .Where(l => l.Ok is > 0 and < 1).ToDictionary(l => l.Key, l => (l.Ok, l.Rate));
        var neutral = _rows.Values.Where(r => r.Year is >= NeutralFrom and <= NeutralTo).ToList();
        _neutral = Share(neutral.Count > 0 ? neutral : _rows.Values);
    }

    private static readonly Lazy<StealTable> Shared = new(() =>
    {
        using var s = typeof(StealTable).Assembly.GetManifestResourceStream("steals.csv") ?? throw new InvalidOperationException("steals.csv is not built in.");
        using var r = new StreamReader(s);
        r.ReadLine();
        var rows = new List<StealRow>(75_000);
        while (r.ReadLine() is { } line)
        {
            var f = line.Split(',');
            rows.Add(new StealRow(f[0], int.Parse(f[1]), int.Parse(f[2]), int.Parse(f[3]), int.Parse(f[4])));
        }
        return new StealTable(rows);
    });
    public static StealTable BuiltIn => Shared.Value;

    public IEnumerable<StealRow> Rows => _rows.Values;
    public StealRow? Row(string id, int year) => _rows.GetValueOrDefault((id, year));
    public int Tries(string id, int year) => Row(id, year)?.Tries ?? 0;

    /// <summary>The chance that he steals second, or null when his season has no steal record.</summary>
    public double? Chance(string id, int year)
    {
        if (Row(id, year) is not { } r || !_leagues.TryGetValue(year, out var lg)) return null;
        var often = (r.Tries + lg.Rate) / (r.Firsts + 2) / lg.Rate;
        var like = FromOdds(Odds(lg.Ok) + Between(Math.Log2(often), year < ModernFrom ? ShiftOld : ShiftModern));
        var own = (r.Stolen + PriorTries * like) / (r.Tries + PriorTries);
        return FromOdds(Odds(own) - Odds(lg.Ok) + Odds(_neutral));
    }

    private static double Odds(double p) => Math.Log(p / (1 - p));
    private static double FromOdds(double z) => 1 / (1 + Math.Exp(-z));
    private static double Between(double x, double[] y)
    {
        if (x <= Often[0]) return y[0];
        for (var i = 1; i < Often.Length; i++)
            if (x <= Often[i]) return y[i - 1] + (y[i] - y[i - 1]) * (x - Often[i - 1]) / (Often[i] - Often[i - 1]);
        return y[^1];
    }
}
