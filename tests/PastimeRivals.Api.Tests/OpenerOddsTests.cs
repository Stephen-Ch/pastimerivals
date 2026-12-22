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
    private static (string Root, PickRef Bat, PickRef Pit) Opener()
    {
        var root = AppContext.BaseDirectory;
        while (!Directory.Exists(Path.Combine(root, "app", "src"))) root = Path.GetDirectoryName(root)!;
        var src = File.ReadAllText(Path.Combine(root, "app", "src", "app", "app.ts"));
        PickRef Pick(string name) { var m = Regex.Match(src, name + @": Chosen = \{ id: '(\w+)', name: '[^']+', year: (\d+)"); Assert.True(m.Success); return new(m.Groups[1].Value, int.Parse(m.Groups[2].Value)); }
        return (root, Pick("DEFAULT_BATTER"), Pick("DEFAULT_PITCHER"));
    }

    [Fact]
    public void First_matchup_has_a_card_for_both()
    {
        var (root, bat, pit) = Opener();
        using var m = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "app", "public", "art-manifest.json")));
        foreach (var (who, role) in new[] { (bat, "batter"), (pit, "pitcher") })
        {
            var tone = m.RootElement.GetProperty("tones").TryGetProperty(who.Id, out var t) ? t.GetString() : "light";
            var sheet = tone is "light" or "olive" ? "light" : "darkbrown";
            var era = who.Year < 1920 ? "1901-1919" : who.Year < 1946 ? "1920-1945" : who.Year < 1970 ? "1946-1969" : who.Year < 1990 ? "1970-1989" : "1990-2025";
            var url = m.RootElement.GetProperty("cards").GetProperty($"{role}/{era}/{sheet}/a").GetString()!;
            Assert.True(File.Exists(Path.Combine(root, "app", "public", url.Split('?')[0].TrimStart('/'))), url);
        }
    }

    [Fact]
    public async Task First_matchup_is_a_fair_fight()
    {
        var dir = Environment.GetEnvironmentVariable("PR_DATA");
        if (dir is null) return;
        var (_, bat, pit) = Opener();
        var play = new PlayService(new CsvStatsSource(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Stats:CsvDir"] = dir }).Build()));
        var r = (await play.OracleAsync()).Odds(bat, pit)!;
        Assert.True(r[Outcome.K] < 0.30, $"strikeout {r[Outcome.K]:P1}");
        Assert.True(r[Outcome.Single] + r[Outcome.Double] + r[Outcome.Triple] + r[Outcome.Hr] > 0.25);
    }
}
