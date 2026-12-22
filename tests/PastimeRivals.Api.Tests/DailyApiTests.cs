using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using Xunit;

namespace PastimeRivals.Api.Tests;

/// <summary>Road to 9, 2A: one game a day with the same offers, opponent and dice for everyone.</summary>
public class DailyApiTests
{
    private sealed class Clock(string utc) : TimeProvider { public override DateTimeOffset GetUtcNow() => DateTimeOffset.Parse(utc); }
    private const string Noon = "2026-12-22T17:00:00Z", Day = "2026-12-22";

    private static WebApplicationFactory<Program> Host(string utc = Noon, string salt = "salt-a") => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseSetting("RateLimit:PerMinute", "100000");
        b.UseSetting("Challenges:IpSalt", salt);
        b.ConfigureTestServices(s =>
        {
            s.AddSingleton<IStatsSource, ManagerStats>();
            s.AddSingleton<IEventSink, MemoryEvents>();
            s.AddSingleton<IChallengeStore>(new MemoryChallengeStore());
            s.AddSingleton<Microsoft.AspNetCore.Hosting.IStartupFilter, TestIpFilter>();
            s.AddSingleton<TimeProvider>(new Clock(utc));
        });
    });
    private static async Task<HttpClient> Browser(WebApplicationFactory<Program> f)
    {
        var c = f.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        var me = await c.GetAsync("/api/me");
        var xsrf = me.Headers.GetValues("Set-Cookie").First(h => h.StartsWith("XSRF-TOKEN=")).Split(';')[0]["XSRF-TOKEN=".Length..];
        c.DefaultRequestHeaders.Add("X-XSRF-TOKEN", Uri.UnescapeDataString(xsrf));
        return c;
    }
    private static async Task<JsonElement> Ok(HttpResponseMessage r) { Assert.True(r.IsSuccessStatusCode, $"{r.StatusCode} {await r.Content.ReadAsStringAsync()}"); return await r.Content.ReadFromJsonAsync<JsonElement>(); }
    private static async Task<JsonElement> Draft(HttpClient c) => await Ok(await c.GetAsync("/api/challenges/draft?daily=true"));
    private sealed record P(string id, int year);
    private static P Of(JsonElement e) => new(e.GetProperty("id").GetString()!, e.GetProperty("year").GetInt32());
    private static List<P> Team(JsonElement d, int tap)
    {
        var l = new List<P> { Of(d.GetProperty("starters")[tap]) };
        foreach (var o in d.GetProperty("bats").EnumerateArray()) l.Add(Of(o[tap]));
        l.AddRange(d.GetProperty("benches")[tap].EnumerateArray().Select(Of));
        l.AddRange(d.GetProperty("bullpens")[tap].EnumerateArray().Select(Of));
        return l;
    }
    private static Task<HttpResponseMessage> Start(HttpClient c, List<P> team, string? day = Day, int? level = null) => c.PostAsJsonAsync("/api/challenges/computer/start",
        new { mode = "inning", day, level, picks = team.Select((p, slot) => new { slot, choices = new[] { p } }).ToArray() });
    /// <summary>Plays the whole game leaving things as they are; returns the last reply and every reply's text.</summary>
    private static async Task<(JsonElement End, string All)> Finish(HttpClient c, HttpResponseMessage start)
    {
        var e = await Ok(start); var all = new StringBuilder(e.GetRawText());
        while (e.GetProperty("call").ValueKind == JsonValueKind.Object)
        {
            e = await Ok(await c.PostAsJsonAsync("/api/challenges/computer/call", new { token = e.GetProperty("token").GetString(), answer = 0 }));
            all.Append(e.GetRawText());
        }
        return (e, all.ToString());
    }
    private static JsonElement Game(JsonElement e) => e.GetProperty("view").GetProperty("game");
    private static string Plays(JsonElement e) => Game(e).GetProperty("atBats").GetRawText();
    private static string Opponent(JsonElement e) => Game(e).GetProperty("lineups")[1].GetRawText();

    [Fact]
    public async Task Two_people_on_two_servers_get_the_same_offers_opponent_and_dice()
    {
        await using var f1 = Host(); await using var f2 = Host("2026-12-23T04:00:00Z");   // 11 pm the same Eastern day
        var (a, b) = (await Browser(f1), await Browser(f2));
        var (da, db) = (await Draft(a), await Draft(b));
        Assert.Equal(da.GetRawText(), db.GetRawText());
        Assert.Equal(Day, da.GetProperty("day").GetString());
        var (ea, _) = await Finish(a, await Start(a, Team(da, 1)));
        var (eb, _) = await Finish(b, await Start(b, Team(db, 1), level: 4));   // the level asked for is ignored
        Assert.Equal(Plays(ea), Plays(eb));
        Assert.Equal(2, eb.GetProperty("view").GetProperty("cpuLevel").GetInt32());
        Assert.Equal(Day, ea.GetProperty("day").GetString());
        var (ec, _) = await Finish(b, await Start(b, Team(db, 2)));
        Assert.Equal(Opponent(ea), Opponent(ec));
        Assert.NotEqual(Plays(ea), Plays(ec));
    }

    [Fact]
    public async Task Another_day_or_another_server_secret_is_another_game()
    {
        await using var f1 = Host(); await using var f2 = Host("2026-12-23T17:00:00Z"); await using var f3 = Host(salt: "salt-b");
        var texts = new List<string>();
        foreach (var f in new[] { f1, f2, f3 }) { var d = await Draft(await Browser(f)); texts.Add(string.Join(",", Team(d, 0)) + string.Join(",", Team(d, 1))); }
        Assert.Equal(3, texts.Distinct().Count());
    }

    [Fact]
    public async Task The_opponent_is_none_of_the_offered_players()
    {
        await using var f = Host(); var c = await Browser(f); var d = await Draft(c);
        var offered = Enumerable.Range(0, 3).SelectMany(t => Team(d, t)).Select(p => p.id).ToHashSet();
        Assert.Equal(48, offered.Count);
        var e = await Ok(await Start(c, Team(d, 0)));
        Assert.DoesNotContain(Game(e).GetProperty("lineups")[1].EnumerateArray(), p => offered.Contains(p.GetProperty("id").GetString()!));
    }

    [Theory]
    [InlineData(0)] [InlineData(5)] [InlineData(11)] [InlineData(14)]
    public async Task A_player_who_was_not_offered_in_that_place_is_refused(int slot)
    {
        await using var f = Host(); var c = await Browser(f); var d = await Draft(c); var team = Team(d, 0);
        var other = Team(d, 1);
        // bench and bullpen come as a set: a player from another set is refused too. Elsewhere: someone from another row.
        team[slot] = slot >= 10 ? other[slot] : slot == 0 ? new P(Enumerable.Range(1, 60).Select(i => $"s{i:000}").First(id => Enumerable.Range(0, 3).All(t => Team(d, t)[0].id != id)), 2000) : other[slot + 1];
        var r = await Start(c, team);
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Contains("daily_changed", await r.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("2026-12-23")] [InlineData("2026-12-20")] [InlineData("today")] [InlineData("")] [InlineData("2026-13-01")] [InlineData("12/22/2026")]
    public async Task Only_today_and_yesterday_can_be_played(string day)
    {
        await using var f = Host(); var c = await Browser(f); var d = await Draft(c);
        Assert.Equal(HttpStatusCode.BadRequest, (await Start(c, Team(d, 0), day)).StatusCode);
    }

    [Fact]
    public async Task A_draft_begun_before_midnight_can_still_be_played()
    {
        await using var before = Host(); await using var after = Host("2026-12-23T05:30:00Z");
        var team = Team(await Draft(await Browser(before)), 0);
        var e = await Ok(await Start(await Browser(after), team));
        Assert.Equal(Day, e.GetProperty("day").GetString());
    }

    [Fact]
    public async Task Nothing_sent_before_the_end_holds_the_secret_or_a_later_play()
    {
        await using var f = Host(); var c = await Browser(f); var d = await Draft(c);
        var r = await Start(c, Team(d, 0)); var first = await r.Content.ReadAsStringAsync();
        var (end, all) = await Finish(c, r);
        var seed = DailyGame.Seed("salt-a", Day);
        foreach (var form in new[] { Convert.ToBase64String(seed), Convert.ToHexString(seed), Convert.ToHexString(seed).ToLowerInvariant() }) Assert.DoesNotContain(form, all);
        var later = Game(end).GetProperty("atBats").EnumerateArray().Skip(Game(JsonDocument.Parse(first).RootElement).GetProperty("atBats").GetArrayLength()).ToList();
        Assert.NotEmpty(later);
        Assert.All(later, p => Assert.DoesNotContain(p.GetProperty("seed").GetString()!, first));
    }

    [Theory]
    [InlineData("2026-03-08T04:59:59Z", "2026-03-07")] [InlineData("2026-03-08T05:00:00Z", "2026-03-08")]
    [InlineData("2026-07-01T03:59:59Z", "2026-06-30")] [InlineData("2026-07-01T04:00:00Z", "2026-07-01")]
    [InlineData("2026-11-02T04:59:59Z", "2026-11-01")] [InlineData("2027-01-01T04:59:59Z", "2026-12-31")]
    public void The_day_changes_at_midnight_Eastern(string utc, string day) => Assert.Equal(day, DailyGame.DayOf(DateTimeOffset.Parse(utc)));

    [Fact]
    public async Task Me_tells_the_day_and_an_ordinary_game_has_none()
    {
        await using var f = Host(); var c = await Browser(f);
        Assert.Equal(Day, (await Ok(await c.GetAsync("/api/me"))).GetProperty("day").GetString());
        var d = await Ok(await c.GetAsync("/api/challenges/draft"));
        Assert.Equal(JsonValueKind.Null, d.GetProperty("day").ValueKind);
        Assert.Equal(JsonValueKind.Null, (await Ok(await Start(c, Team(d, 0), null))).GetProperty("day").ValueKind);
    }

    [Fact]
    public async Task The_link_preview_names_todays_game()
    {
        await using var f = Host(); var c = await Browser(f);
        Assert.Contains("Today's game on Pastime Rivals", WebUtility.HtmlDecode(await c.GetStringAsync("/c/new?vs=daily")));
        Assert.Contains("You've been challenged", WebUtility.HtmlDecode(await c.GetStringAsync("/c/new")));
    }
}
