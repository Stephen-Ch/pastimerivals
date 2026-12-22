using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;
using Xunit;

namespace PastimeRivals.Api.Tests;

/// <summary>Road to 9, 1E: the first matchup a new visitor sees must not be a near-certain strikeout. Real stats; runs only when PR_DATA is set.</summary>
public class OpenerOddsTests
{
    [Fact]
    public async Task First_matchup_is_a_fair_fight()
    {
        var dir = Environment.GetEnvironmentVariable("PR_DATA");
        if (dir is null) return;
        var root = AppContext.BaseDirectory;
        while (!Directory.Exists(Path.Combine(root, "app", "src"))) root = Path.GetDirectoryName(root)!;
        var src = File.ReadAllText(Path.Combine(root, "app", "src", "app", "app.ts"));
        PickRef Pick(string name) { var m = Regex.Match(src, name + @": Chosen = \{ id: '(\w+)', name: '[^']+', year: (\d+)"); Assert.True(m.Success); return new(m.Groups[1].Value, int.Parse(m.Groups[2].Value)); }
        var play = new PlayService(new CsvStatsSource(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Stats:CsvDir"] = dir }).Build()));
        var r = (await play.OracleAsync()).Odds(Pick("DEFAULT_BATTER"), Pick("DEFAULT_PITCHER"))!;
        Assert.True(r[Outcome.K] < 0.30, $"strikeout {r[Outcome.K]:P1}");
        Assert.True(r[Outcome.Single] + r[Outcome.Double] + r[Outcome.Triple] + r[Outcome.Hr] > 0.25);
    }
}
