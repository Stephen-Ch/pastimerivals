using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;
using Xunit;

namespace PastimeRivals.Api.Tests;

/// <summary>Road to 9, 3A and 3B: 3-inning friend games with drafted teams, and the rematch (memory store; FriendDraftSqlTests reruns them on SQL Server).</summary>
public class FriendDraftApiTests
{
    protected virtual IChallengeStore NewStore() => new MemoryChallengeStore();
    private static WebApplicationFactory<Program> Host(IChallengeStore store) => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseSetting("RateLimit:PerMinute", "100000");
        b.UseSetting("Challenges:IpSalt", "salt-a");
        b.ConfigureTestServices(s =>
        {
            s.AddSingleton<IStatsSource, ManagerStats>();
            s.AddSingleton<IEventSink, MemoryEvents>();
            s.AddSingleton<IChallengeStore>(store);
            s.AddSingleton<Microsoft.AspNetCore.Hosting.IStartupFilter, TestIpFilter>();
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
    private static async Task<string> Error(HttpResponseMessage r, HttpStatusCode want) { Assert.Equal(want, r.StatusCode); return (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString()!; }

    private static readonly string[] A = Ids("s001", 1, 41), B = Ids("s002", 11, 51);
    private static string[] Ids(string starter, int bat, int pen) => new[] { starter }.Concat(Enumerable.Range(bat, 9).Select(i => $"b{i:000}")).Concat(Enumerable.Range(pen, 3).Select(i => $"r{i:000}")).ToArray();
    private static object Body(string[] ids, int[]? plan, string mode = "draft3") => new { mode, plan, picks = ids.Select((id, slot) => new { slot, choices = new[] { new { id, year = 2000 } } }).ToArray() };
    private static object Drafted(string[] ids, params int[] plan) => Body(ids, plan.Length == 0 ? new[] { 0, 10, 11 } : plan);
    private static async Task<string> Create(HttpClient c, object body) => (await Ok(await c.PostAsJsonAsync("/api/challenges", body))).GetProperty("code").GetString()!;
    private static Task<HttpResponseMessage> Lock(HttpClient c, string code, object body) => c.PostAsJsonAsync($"/api/challenges/{code}/lock", body);
    private static List<string> PlayerIds(JsonElement slots) => slots.EnumerateArray().Select(s => s.GetProperty("choices")[0].GetProperty("id").GetString()!).ToList();
    private static int[] Ints(JsonElement e) => e.EnumerateArray().Select(x => x.GetInt32()).ToArray();
    private static List<(int Inning, int Side, string Pitcher, string Batter)> Plays(JsonElement game) => game.GetProperty("atBats").EnumerateArray()
        .Select(a => (a.GetProperty("inning").GetInt32(), a.GetProperty("battingSide").GetInt32(), a.GetProperty("pitcher").GetProperty("id").GetString()!, a.GetProperty("batter").GetProperty("id").GetString()!)).ToList();

    [Fact]
    public async Task Two_drafted_teams_play_three_innings_by_their_plans()
    {
        await using var f = Host(NewStore());
        for (var n = 0; n < 5; n++)
        {
            var a = await Browser(f); var b = await Browser(f); var visitor = await Browser(f);
            var code = await Create(a, Drafted(A, 10, 0, 0));
            var own = await Ok(await a.GetAsync($"/api/challenges/{code}"));
            Assert.Equal(A, PlayerIds(own.GetProperty("yourPicks"))); Assert.Equal(new[] { 10, 0, 0 }, Ints(own.GetProperty("yourPlan")));
            foreach (var other in new[] { b, visitor })
            {
                var raw = await (await other.GetAsync($"/api/challenges/{code}")).Content.ReadAsStringAsync();
                Assert.All(A, id => Assert.DoesNotContain(id, raw)); Assert.DoesNotContain("yourPlan", raw);
                Assert.True(JsonDocument.Parse(raw).RootElement.GetProperty("drafted").GetBoolean());
            }
            var v = (await Ok(await Lock(b, code, Drafted(B, 0, 11, 12)))).GetProperty("view");
            Assert.Equal(B, PlayerIds(v.GetProperty("yourPicks"))); Assert.Equal(new[] { 0, 11, 12 }, Ints(v.GetProperty("yourPlan")));
            var g = v.GetProperty("game"); var plays = Plays(g);
            Assert.Equal(3, g.GetProperty("scheduledInnings").GetInt32()); Assert.True(g.GetProperty("innings").GetInt32() >= 3);
            Assert.Equal(3, v.GetProperty("deco").GetInt32());
            Assert.Equal(new[] { 13, 13 }, g.GetProperty("lineups").EnumerateArray().Select(l => l.GetArrayLength()));
            Assert.Equal(Enumerable.Repeat("pen", 3), g.GetProperty("lineupSources")[1].EnumerateArray().Skip(10).Select(x => x.GetString()));
            foreach (var p in plays)
            {
                var (ids, plan) = p.Side == 1 ? (A, new[] { 10, 0, 0 }) : (B, new[] { 0, 11, 12 });   // the other side pitches
                Assert.Equal(ids[FriendDraft.PitcherIn(plan, p.Inning)], p.Pitcher);
                Assert.Contains(p.Batter, (p.Side == 0 ? A : B).Skip(1).Take(9));
            }
            var seen = await Ok(await a.GetAsync($"/api/challenges/{code}"));
            Assert.Equal(g.GetProperty("atBats").GetRawText(), seen.GetProperty("game").GetProperty("atBats").GetRawText());
            Assert.Equal(A, PlayerIds(seen.GetProperty("yourPicks")));
        }
    }

    [Fact]
    public async Task Bad_teams_plans_and_modes_are_refused()
    {
        await using var f = Host(NewStore());
        var a = await Browser(f); var b = await Browser(f);
        Task<HttpResponseMessage> Try(object body) => a.PostAsJsonAsync("/api/challenges", body);
        Assert.Equal(FriendDraft.Shape, await Error(await Try(Drafted(A[..12])), HttpStatusCode.BadRequest));
        Assert.Contains("No batting season", await Error(await Try(Drafted(A.Select((x, i) => i == 4 ? "s009" : x).ToArray())), HttpStatusCode.BadRequest));
        Assert.Contains("No pitching season", await Error(await Try(Drafted(A.Select((x, i) => i == 11 ? "b080" : x).ToArray())), HttpStatusCode.BadRequest));
        Assert.Equal("No player twice on one side.", await Error(await Try(Drafted(A.Select((x, i) => i == 11 ? A[10] : x).ToArray())), HttpStatusCode.BadRequest));
        foreach (var plan in new[] { null, new[] { 0, 10 }, new[] { 0, 10, 0 }, new[] { 0, 3, 3 }, new[] { 0, 13, 13 }, new[] { -1, 0, 0 } })
            Assert.Equal(FriendDraft.PlanShape, await Error(await Try(Body(A, plan)), HttpStatusCode.BadRequest));
        Assert.Contains("no pitching plan", await Error(await Try(Body(A[..10], new[] { 0, 0, 0 }, "inning")), HttpStatusCode.BadRequest));
        Assert.Equal("Unknown game mode.", await Error(await a.PostAsJsonAsync("/api/challenges/computer", Drafted(A)), HttpStatusCode.BadRequest));
        foreach (var plan in new[] { new[] { 0, 10, 11 }, Enumerable.Repeat(0, 300).ToArray() })   // a one-inning game has no plan: nothing of it is stored
            Assert.Equal("This game has no pitching plan.", await Error(await a.PostAsJsonAsync("/api/challenges/computer", Body(A.Take(10).ToArray(), plan, "inning")), HttpStatusCode.BadRequest));
        var drafted = await Create(a, Drafted(A)); var quick = await Create(a, Body(A[..10], null, "inning"));
        Assert.Equal("update", await Error(await Lock(b, drafted, Body(B[..10], null, "inning")), HttpStatusCode.Conflict));
        Assert.Equal("update", await Error(await Lock(b, quick, Drafted(B)), HttpStatusCode.Conflict));
        await Ok(await Lock(b, quick, Body(B[..10], null, "inning")));   // the one-inning game is as before
        Assert.False((await Ok(await b.GetAsync($"/api/challenges/{quick}"))).TryGetProperty("drafted", out _));
    }

    [Fact]
    public async Task The_friends_cards_are_one_deal_without_the_challengers_players()
    {
        await using var f = Host(NewStore());
        var a = await Browser(f); var b = await Browser(f);
        var one = await Create(a, Drafted(A)); var two = await Create(a, Drafted(A));
        var deals = new List<string>();
        foreach (var (who, code) in new[] { (b, one), (await Browser(f), one), (b, two) }) deals.Add(await (await who.GetAsync($"/api/challenges/draft?friend={code}")).Content.ReadAsStringAsync());
        Assert.Contains("starters", deals[0]);
        Assert.Equal(deals[0], deals[1]); Assert.NotEqual(deals[0], deals[2]);
        var play = new PlayService(new ManagerStats()); var oracle = await play.OracleAsync();
        for (var i = 0; i < 200; i++)
        {
            var d = FriendDraft.OffersFor(oracle, "salt-a", $"code{i}", A)!;
            Assert.Empty(d.Starters.Concat(d.Bats.Concat(d.Benches).Concat(d.Bullpens).SelectMany(x => x)).Select(p => p.Id).Intersect(A));
        }
        foreach (var (who, code) in new[] { (a, one), (b, "nosuchcodenosuchcodeno"), (b, await Create(a, Body(A[..10], null, "inning"))) })
            Assert.Equal(HttpStatusCode.NotFound, (await who.GetAsync($"/api/challenges/draft?friend={code}")).StatusCode);
        await Ok(await Lock(b, one, Drafted(B)));
        Assert.Equal(HttpStatusCode.NotFound, (await b.GetAsync($"/api/challenges/draft?friend={one}")).StatusCode);
    }

    [Fact]
    public async Task A_player_on_both_teams_stays_with_the_challenger()
    {
        await using var f = Host(NewStore());
        foreach (var slot in new[] { 0, 5, 11 })
        {
            var a = await Browser(f); var b = await Browser(f);
            var code = await Create(a, Drafted(A));
            var theirs = B.Select((x, i) => i == slot ? A[slot] : x).ToArray();
            var g = (await Ok(await Lock(b, code, Drafted(theirs, 0, 11, 11)))).GetProperty("view").GetProperty("game");
            var line = g.GetProperty("lineups")[1].EnumerateArray().Select(p => p.GetProperty("id").GetString()!).ToList();
            Assert.Equal(A[slot], g.GetProperty("lineups")[0][slot].GetProperty("id").GetString());
            Assert.NotEqual(A[slot], line[slot]); Assert.Equal(slot == 0 ? 's' : slot == 11 ? 'r' : 'b', line[slot][0] == 'x' ? 's' : line[slot][0]);
            Assert.Equal(theirs.Where((_, i) => i != slot), line.Where((_, i) => i != slot));
            Assert.Equal(26, line.Concat(A).Distinct().Count());
            Assert.Contains("picked by both sides", g.GetProperty("notes")[0].GetString());
            Assert.Contains(Plays(g), p => p.Batter == line[slot] || p.Pitcher == line[slot]);
        }
    }

    [Fact]
    public async Task A_rematch_brings_both_teams_back()
    {
        await using var f = Host(NewStore());
        foreach (var friendStarts in new[] { false, true })
        {
            var a = await Browser(f); var b = await Browser(f); var stranger = await Browser(f);
            var code = await Create(a, Drafted(A, 0, 0, 12)); await Ok(await Lock(b, code, Drafted(B, 11, 11, 11)));
            var (first, second, teamOne, teamTwo, planTwo) = friendStarts ? (b, a, B, A, new[] { 0, 0, 12 }) : (a, b, A, B, new[] { 11, 11, 11 });
            Assert.Equal("update", await Error(await first.PostAsJsonAsync($"/api/challenges/{code}/rematch", Body(teamOne[..10], null, "inning")), HttpStatusCode.Conflict));
            var again = (await Ok(await first.PostAsJsonAsync($"/api/challenges/{code}/rematch", Drafted(teamOne)))).GetProperty("code").GetString()!;
            var invite = await Ok(await second.GetAsync($"/api/challenges/{again}"));
            Assert.Equal(teamTwo, PlayerIds(invite.GetProperty("lastTeam").GetProperty("picks"))); Assert.Equal(planTwo, Ints(invite.GetProperty("lastTeam").GetProperty("plan")));
            foreach (var who in new[] { first, stranger }) Assert.False((await Ok(await who.GetAsync($"/api/challenges/{again}"))).TryGetProperty("lastTeam", out _));
            var mine = (await Ok(await a.GetAsync("/api/challenges/mine"))).EnumerateArray().Single(m => m.GetProperty("code").GetString() == code);
            Assert.Equal("result", mine.GetProperty("stage").GetString());   // the challenger's own result was never opened by any of this
            await Ok(await Lock(second, again, Drafted(teamTwo, planTwo)));
            Assert.False((await Ok(await second.GetAsync($"/api/challenges/{again}"))).TryGetProperty("lastTeam", out _));
        }
    }

    [Fact]
    public async Task The_list_numbers_the_other_players_and_tells_no_score()
    {
        await using var f = Host(NewStore());
        var a = await Browser(f); var b = await Browser(f); var c = await Browser(f);
        var one = await Create(a, Drafted(A)); await Ok(await Lock(b, one, Drafted(B)));
        var other = await Create(c, Drafted(A)); await Ok(await Lock(a, other, Drafted(B)));
        var back = (await Ok(await b.PostAsJsonAsync($"/api/challenges/{one}/rematch", Drafted(B)))).GetProperty("code").GetString()!;
        var open = await Create(a, Drafted(A));
        var raw = await (await a.GetAsync("/api/challenges/mine")).Content.ReadAsStringAsync();
        var rows = JsonDocument.Parse(raw).RootElement.EnumerateArray().ToDictionary(m => m.GetProperty("code").GetString()!, m => m.GetProperty("rival"));
        Assert.Equal(rows[one].GetInt32(), rows[back].GetInt32()); Assert.NotEqual(rows[one].GetInt32(), rows[other].GetInt32());
        Assert.Equal(JsonValueKind.Null, rows[open].ValueKind);
        foreach (var word in new[] { "total", "winner", "score", "Id\"" }) Assert.DoesNotContain(word, raw);
        Assert.DoesNotMatch("[0-9a-f]{8}-[0-9a-f]{4}-", raw);
    }

    [Fact]
    public void The_plan_goes_on_into_extra_innings()
    {
        int[] Six(params int[] plan) => Enumerable.Range(1, 6).Select(i => FriendDraft.PitcherIn(plan, i)).ToArray();
        Assert.Equal(new[] { 0, 0, 0, 10, 11, 12 }, Six(0, 0, 0));
        Assert.Equal(new[] { 0, 0, 0, 11, 12, 12 }.Skip(3), Six(0, 0, 10).Skip(3));
        Assert.Equal(new[] { 10, 11, 12, 12, 12, 12 }, Six(10, 11, 12));   // a starter left out never comes in
        Assert.Equal(new[] { 0, 11, 11, 10, 12, 12 }, Six(0, 11, 11));
    }
}

[Xunit.Collection("sql")]
public class FriendDraftSqlTests : FriendDraftApiTests
{
    private static readonly string? Cs = Environment.GetEnvironmentVariable("PR_TEST_SQL");
    protected override IChallengeStore NewStore()
    {
        if (Cs is null) return new MemoryChallengeStore();
        var store = new SqlChallengeStore(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Stats"] = Cs }).Build());
        store.GetAsync("warm-up-creates-tables").GetAwaiter().GetResult();
        using var c = new Microsoft.Data.SqlClient.SqlConnection(Cs);
        c.Open();
        using var cmd = new Microsoft.Data.SqlClient.SqlCommand("DELETE dbo.ch_atbats; DELETE dbo.ch_picks; DELETE dbo.ch_keys; DELETE dbo.ch_challenges; DELETE dbo.ch_guests;", c);
        cmd.ExecuteNonQuery();
        return store;
    }
}
