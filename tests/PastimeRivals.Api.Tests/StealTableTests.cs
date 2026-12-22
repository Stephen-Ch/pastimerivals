using PastimeRivals.Api.Stats;
using Xunit;

namespace PastimeRivals.Api.Tests;

/// <summary>Deeper calls: the real steal records and the one chance worked out from them.</summary>
public class StealTableTests
{
    private static readonly StealTable T = StealTable.BuiltIn;

    [Theory]
    [InlineData("hendr001", 1982, 93, 26)]
    [InlineData("cobbt101", 1915, 69, 27)]
    public void Famous_seasons_match_the_record(string id, int year, int stolen, int caught)
    {
        var r = T.Row(id, year)!;
        Assert.Equal((stolen, caught), (r.Stolen, r.Caught));
    }

    /// <summary>The second count read the event text of the same games; the table was made from the steal columns.</summary>
    [Fact]
    public void Every_year_adds_up_to_a_count_made_another_way()
    {
        var second = File.ReadLines(Path.Combine(AppContext.BaseDirectory, "Fixtures", "steals-second-count.csv")).Skip(1).Select(l => l.Split(',').Select(int.Parse).ToArray()).ToList();
        Assert.Equal(121, second.Count);
        var years = T.Rows.GroupBy(r => r.Year).ToDictionary(g => g.Key, g => new[] { g.Key, g.Sum(r => r.Firsts), g.Sum(r => r.Stolen), g.Sum(r => r.Caught) });
        Assert.Equal(second.Count, years.Count);
        Assert.All(second, s => Assert.Equal(s, years[s[0]]));
    }

    [Fact]
    public void No_record_means_no_chance_to_show()
    {
        Assert.Null(T.Chance("cobbt101", 1905));   // 1905 has no full play-by-play
        Assert.Null(T.Chance("nobody01", 1982));
        Assert.Equal(0, T.Tries("cobbt101", 1905));
    }

    [Fact]
    public void Chances_are_sensible()
    {
        Assert.All(T.Rows, r => Assert.InRange(T.Chance(r.Id, r.Year)!.Value, .35, .95));
        double Of(string id, int y) => T.Chance(id, y)!.Value;
        Assert.InRange(Of("hendr001", 1982), .78, .90);
        // Nobody is judged on his own few tries alone: two for two is not a sure thing.
        var few = T.Rows.Where(r => r.Year >= 1961 && r.Stolen == 2 && r.Caught == 0 && r.Firsts > 100).ToList();
        Assert.NotEmpty(few);
        Assert.All(few, r => Assert.True(Of(r.Id, r.Year) < .75));
    }

    /// <summary>Every other number in the game is moved to the 1990 to 2019 level, so an average man of any year is an average man of those years.</summary>
    [Fact]
    public void All_years_are_judged_against_their_own_time()
    {
        double Mean(int y) { var l = T.Rows.Where(r => r.Year == y && r.Tries > 0).ToList(); return l.Sum(r => r.Tries * T.Chance(r.Id, y)!.Value) / l.Sum(r => r.Tries); }
        foreach (var y in new[] { 1915, 1950, 1982, 2019, 2023 }) Assert.InRange(Mean(y), .66, .75);
    }
}
