using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using PastimeRivals.Api.Challenges;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;
using Xunit;

namespace PastimeRivals.Api.Tests;

/// <summary>Road to 9 test data: 90 batters (b021 to b040 are fast, b001 has no steal record), 60 starters and 60 relief seasons in 2000 (AL), plus swingmen who are not relievers.</summary>
public sealed class ManagerStats : IStatsSource
{
    private static SeasonCounts C(int pa, int k, int bb, int hr, int single) => new(pa, pa, k, bb, 5, single, 30, 3, hr);
    public Task<StatsBundle> LoadAsync()
    {
        var leagues = new[] { "bat", "pit" }.Select(s => new LeagueRow(2000, "AL", s, C(40000, 6000, 3500, 1000, 6000))).ToList();
        var bats = Enumerable.Range(1, 90).Select(i => new PlayerRow($"b{i:000}", 2000, 600, 0, 0, C(600, 130 - i, 40 + i / 3, 5 + i / 3, 80 + i / 3), 'A', "NYA", "RF")).ToList();
        var pits = Enumerable.Range(1, 60).Select(i => new PlayerRow($"s{i:000}", 2000, 800, 0, 0, C(800, 120 + i, 60, 28 - i / 4, 130 - i / 2), 'A', "BOS", "P", Games: 32, IpOuts: 600))
            .Concat(Enumerable.Range(1, 60).Select(i => new PlayerRow($"r{i:000}", 2000, 280, 0, 0, C(280, 60 + i / 2, 20, 10 - i / 10, 45 - i / 4), 'A', "BOS", "P", Games: 60, IpOuts: 200)))
            .Concat(Enumerable.Range(1, 9).Select(i => new PlayerRow($"x{i:000}", 2000, 300, 0, 0, C(300, 150, 5, 0, 10), 'A', "BOS", "P", Games: i < 5 ? 20 : 40, IpOuts: i < 5 ? 100 : 270))).ToList();
        var people = bats.Concat(pits).Select(p => new PersonRow(p.Id, "First", p.Id, "R", "R", 1970, "")).ToList();
        return Task.FromResult(new StatsBundle(new StatsCatalog(leagues, Array.Empty<PlatoonRow>(), bats, pits, Array.Empty<ExposureRow>()), people, new List<TeamRow>(),
            new StealTable(bats.Skip(1).Select((p, i) => i is >= 19 and < 39 ? new StealRow(p.Id, 2000, 100, 60, 5) : new StealRow(p.Id, 2000, 100, 7, 4)))));
    }
}

/// <summary>Road to 9, 1A and 1B: draft, start, calls and the stored game (memory store; ManagerSqlTests reruns them on SQL Server).</summary>
public class ManagerApiTests
{
    protected virtual IChallengeStore NewStore() => new MemoryChallengeStore();
    protected static WebApplicationFactory<Program> Factory(IChallengeStore store) => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseSetting("RateLimit:PerMinute", "100000");
        b.ConfigureTestServices(s =>
        {
            s.AddSingleton<IStatsSource, ManagerStats>();
            s.AddSingleton<IEventSink, MemoryEvents>();
            s.AddSingleton<IChallengeStore>(store);
            s.AddSingleton<Microsoft.AspNetCore.Hosting.IStartupFilter, TestIpFilter>();
        });
    });
    protected static async Task<HttpClient> Browser(WebApplicationFactory<Program> f)
    {
        var c = f.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        var me = await c.GetAsync("/api/me");
        var xsrf = me.Headers.GetValues("Set-Cookie").First(h => h.StartsWith("XSRF-TOKEN=")).Split(';')[0]["XSRF-TOKEN=".Length..];
        c.DefaultRequestHeaders.Add("X-XSRF-TOKEN", Uri.UnescapeDataString(xsrf));
        Hosts.Add(c, f);
        return c;
    }
    private static string TeamId(int slot) => slot == 0 ? "s001" : slot == SkipperGame.FastMan ? "b030" : slot <= 12 ? $"b{slot:000}" : $"r{slot:000}";
    private static object Team(Func<int, string>? id = null, int slots = 16, int? level = 2) =>
        new { mode = "inning", level, picks = Enumerable.Range(0, slots).Select(s => new { slot = s, choices = new[] { new { id = (id ?? TeamId)(s), year = 2000 } } }).ToArray() };
    private static async Task<JsonElement> Ok(HttpResponseMessage r) { Assert.True(r.IsSuccessStatusCode, $"{r.StatusCode} {await r.Content.ReadAsStringAsync()}"); return await r.Content.ReadFromJsonAsync<JsonElement>(); }
    private static Task<HttpResponseMessage> Start(HttpClient c, object? team = null) => c.PostAsJsonAsync("/api/challenges/computer/start", team ?? Team());
    private static Task<HttpResponseMessage> Call(HttpClient c, string? token, int answer) => c.PostAsJsonAsync("/api/challenges/computer/call", new { token, answer });
    private static bool Asking(JsonElement e) => e.GetProperty("call").ValueKind == JsonValueKind.Object;
    private static string Token(JsonElement e) => e.GetProperty("token").GetString()!;
    /// <summary>His reliever has had his inning: "leave him in" is refused.</summary>
    private static bool Must(JsonElement e) => e.GetProperty("call").GetProperty("mustChange").GetBoolean();
    private static int First(JsonElement e) => e.GetProperty("call").GetProperty("options")[0].GetProperty("slot").GetInt32();

    /// <summary>Plays to the last question: the reply before it, its answer, and the finished reply.</summary>
    private static async Task<(JsonElement Last, JsonElement End, int Questions)> PlayOut(HttpClient c, Func<JsonElement, int>? answer = null)
    {
        var e = await Ok(await Start(c));
        var last = e; var n = 0;
        while (Asking(e)) { last = e; n++; e = await Ok(await Call(c, Token(e), answer?.Invoke(e) ?? (Must(e) ? First(e) : 0))); }
        return (last, e, n);
    }

    [Fact]
    public async Task Drafts_are_fair()
    {
        var play = new PlayService(new ManagerStats());
        var oracle = await play.OracleAsync();
        HashSet<PickRef> Pool(bool pit, int level) => oracle.RandomPool(pit, level).SelectMany(x => x).ToHashSet();
        HashSet<PickRef> goodBats = Pool(false, 2), goodArms = Pool(true, 2), stars = Pool(false, 4), all = Pool(false, 1);
        var pen = oracle.Relievers();
        Assert.Equal(20, pen.Count);   // the best third of 60; swingmen and long men are never relievers
        Assert.All(pen, p => Assert.StartsWith("r", p.Id));
        HashSet<PickRef> closers = pen.Take(10).ToHashSet(), others = pen.Skip(10).ToHashSet();
        var fast = oracle.FastMen();
        Assert.Equal(Enumerable.Range(21, 20).Select(i => $"b{i:000}"), fast.Select(p => p.Id).Order());
        var g = new Random(5);
        for (var i = 0; i < 1000; i++)
        {
            var d = ManagerRules.Draft(oracle, g.Next)!;
            Assert.Equal(3, d.Starters.Count); Assert.Equal(9, d.Bats.Count); Assert.Equal(3, d.Benches.Count); Assert.Equal(3, d.Bullpens.Count);
            Assert.All(d.Bats.Concat(d.Benches).Concat(d.Bullpens), x => Assert.Equal(3, x.Count));
            Assert.All(d.Starters, p => Assert.Contains(p, goodArms));
            Assert.All(d.Bats.SelectMany(x => x), p => Assert.Contains(p, goodBats));
            foreach (var b in d.Benches) { Assert.Contains(b[1], fast); Assert.Contains(b[2], goodBats); }
            var before = d.Bats.SelectMany(b => b).ToHashSet();
            foreach (var b in d.Benches) { Assert.True(stars.Contains(b[0]) || stars.All(before.Contains)); before.UnionWith(b); }   // only 5 stars here: when all are dealt, the next pool gives one
            foreach (var b in d.Bullpens) { Assert.Contains(b[0], closers); Assert.Contains(b[1], others); Assert.Contains(b[2], others); }
            var ids = d.Starters.Concat(d.Bats.Concat(d.Benches).Concat(d.Bullpens).SelectMany(x => x)).Select(p => p.Id).ToList();
            Assert.Equal(ids.Count, ids.Distinct().Count());
            for (var level = 1; level <= 4; level++)
            {
                var cpu = ManagerRules.DrawComputer(oracle, level, d.Benches[0].Select(p => p.Id), g.Next)!;
                Assert.Equal(SkipperGame.Roster, cpu.Select(p => p.Id).Except(d.Benches[0].Select(p => p.Id)).Distinct().Count());
                Assert.Contains(cpu[SkipperGame.FastMan], fast); Assert.Contains(cpu[13], closers); Assert.Contains(cpu[14], others); Assert.Contains(cpu[15], others);
            }
        }
    }

    [Fact]
    public async Task Draft_cards_have_a_name_and_a_stat_line()
    {
        var c = await Browser(Factory(NewStore()));
        var d = await Ok(await c.GetAsync("/api/challenges/draft"));
        foreach (var p in new[] { d.GetProperty("starters")[2], d.GetProperty("bats")[8][2], d.GetProperty("benches")[0][1], d.GetProperty("bullpens")[1][2] })
        {
            Assert.StartsWith("First ", p.GetProperty("name").GetString());
            Assert.Matches(" in \\d+ (PA|batters faced)$", p.GetProperty("line").GetString());
        }
    }

    [Fact]
    public async Task A_game_is_played_call_by_call_then_stored_once()
    {
        var store = NewStore();
        var c = await Browser(Factory(store));
        var rnd = new Random(3);
        for (var game = 0; game < 6; game++)
        {
            var e = await Ok(await Start(c));
            var shown = new List<string>();
            while (Asking(e))
            {
                var call = e.GetProperty("call"); var v = e.GetProperty("view"); var g = v.GetProperty("game");
                Assert.Equal("playing", v.GetProperty("status").GetString());
                var abs = g.GetProperty("atBats").EnumerateArray().Select(a => a.GetRawText()).ToList();
                Assert.Equal(call.GetProperty("beforePlay").GetInt32(), abs.Count);
                Assert.Equal(shown, abs.Take(shown.Count));   // what was already shown never changes
                shown = abs;
                Assert.Null(await store.GetAsync(v.GetProperty("code").GetString()!));   // nothing stored yet
                var opts = call.GetProperty("options").EnumerateArray().ToList();
                foreach (var o in opts.Append(call.GetProperty("keep"))) Assert.InRange(o.GetProperty("onBase").GetDouble(), .05, .95);
                foreach (var o in opts) Assert.Equal(call.GetProperty("kind").GetString() == "steal", o.GetProperty("safe").ValueKind == JsonValueKind.Number);
                e = await Ok(await Call(c, Token(e), rnd.Next(2) == 0 && !Must(e) ? 0 : opts[rnd.Next(opts.Count)].GetProperty("slot").GetInt32()));
            }
            Assert.True(e.GetProperty("saved").GetBoolean());
            var end = e.GetProperty("view");
            Assert.Equal("resolved", end.GetProperty("status").GetString());
            Assert.Equal(3, end.GetProperty("game").GetProperty("scheduledInnings").GetInt32());
            Assert.Equal(shown, end.GetProperty("game").GetProperty("atBats").EnumerateArray().Select(a => a.GetRawText()).Take(shown.Count));
            Assert.Equal(16, end.GetProperty("yourPicks").GetArrayLength());
            Assert.Equal(new[] { 16, 16 }, end.GetProperty("game").GetProperty("lineups").EnumerateArray().Select(l => l.GetArrayLength()));
            var again = await Ok(await c.GetAsync("/api/challenges/" + end.GetProperty("code").GetString()));   // reopened from Your games
            Assert.Equal(end.GetProperty("game").GetRawText(), again.GetProperty("game").GetRawText());
        }
        Assert.Equal(6, (await Ok(await c.GetAsync("/api/challenges/mine"))).GetArrayLength());
    }

    /// <summary>Every kind of move, in a game that is opened again: the steal is not an at-bat, so it has to be kept with the game.</summary>
    [Fact]
    public async Task Steals_and_changes_are_the_same_when_the_game_is_opened_again()
    {
        var f = Factory(NewStore());
        var seen = new HashSet<string>();
        for (var who = 0; who < 12 && seen.Count < 7; who++)
        {
            var c = await Browser(f);
            for (var game = 0; game < 8; game++)
            {
                var e = await Ok(await Start(c));
                while (Asking(e))
                {
                    var call = e.GetProperty("call"); var moves = e.GetProperty("view").GetProperty("game").GetProperty("moves").EnumerateArray().ToList();
                    Assert.All(moves, m => Assert.True(m.GetProperty("beforePlay").GetInt32() <= call.GetProperty("beforePlay").GetInt32()));
                    if (call.GetProperty("kind").GetString() == "steal") Assert.DoesNotContain(moves, m => m.GetProperty("beforePlay").GetInt32() == call.GetProperty("beforePlay").GetInt32() && m.GetProperty("side").GetInt32() == 0);
                    var o = call.GetProperty("options").EnumerateArray().ToList();
                    e = await Ok(await Call(c, Token(e), o[^1].GetProperty("slot").GetInt32()));
                }
                var end = e.GetProperty("view"); var g = end.GetProperty("game");
                var again = await Ok(await c.GetAsync("/api/challenges/" + end.GetProperty("code").GetString()));
                Assert.Equal(g.GetRawText(), again.GetProperty("game").GetRawText());
                Assert.Equal(end.GetProperty("yourPicks").GetRawText(), again.GetProperty("yourPicks").GetRawText());
                var abs = g.GetProperty("atBats").EnumerateArray().ToList();
                foreach (var m in g.GetProperty("moves").EnumerateArray())
                {
                    Assert.Equal(new[] { "beforePlay", "in", "inning", "kind", "out", "side" }, m.EnumerateObject().Select(p => p.Name).Order());
                    var kind = m.GetProperty("kind").GetString()!; var at = m.GetProperty("beforePlay").GetInt32(); var side = m.GetProperty("side").GetInt32();
                    var ownWay = m.GetProperty("in").GetRawText() == m.GetProperty("out").GetRawText();
                    seen.Add(kind is "pitcher" or "hitter" ? $"{kind} {side}" : kind == "caught" && abs[at - 1].GetProperty("outsAfter").GetInt32() == 2 ? "third out" : kind);
                    if (kind == "safe") Assert.Equal(m.GetProperty("in").GetProperty("id").GetString(), abs[at].GetProperty("basesBefore")[1].GetString());
                    if (kind is "safe" or "caught") Assert.Equal(0, side); else Assert.False(ownWay);
                }
            }
        }
        Assert.Superset(new HashSet<string> { "safe", "caught", "third out", "pitcher 0", "hitter 0", "pitcher 1", "hitter 1" }, seen);
    }

    [Fact]
    public async Task A_reliever_who_has_had_his_inning_cannot_stay()
    {
        var c = await Browser(Factory(NewStore()));
        for (var game = 0; game < 20; game++)
        {
            var e = await Ok(await Start(c));
            while (Asking(e) && !Must(e)) e = await Ok(await Call(c, Token(e), e.GetProperty("call").GetProperty("kind").GetString() == "steal" ? 0 : First(e)));
            if (!Asking(e)) continue;
            Assert.Equal("inning", e.GetProperty("call").GetProperty("kind").GetString());
            Assert.Equal(HttpStatusCode.BadRequest, (await Call(c, Token(e), 0)).StatusCode);
            await Ok(await Call(c, Token(e), First(e)));
            return;
        }
        Assert.Fail("never asked");
    }

    /// <summary>Games stored under the first manager rules (10 men for the computer, no moves) still open.</summary>
    [Fact]
    public async Task A_game_of_the_first_rules_still_opens()
    {
        var store = NewStore();
        var f = Factory(store);
        var c = await Browser(f);
        await PlayOut(c);
        var guest = (await GuestOf(f, store, c))!;
        var oracle = await f.Services.GetRequiredService<PlayService>().OracleAsync();
        List<PickRef> home = Enumerable.Range(0, 16).Select(i => new PickRef(TeamId(i), 2000)).ToList(), away = Enumerable.Range(0, 10).Select(i => new PickRef(i == 0 ? "s050" : $"b{i + 50:000}", 2000)).ToList();
        var table = new ManagerRules.Table(home, away, oracle);
        var era = ManagerRules.EraOf(home, oracle); var seed = new byte[32];
        var s = ManagedGame.Play(table.Setup(era, n => ManagerRules.SeedFor(seed, n)), _ => 0);
        var result = new GameResult(1, new[] { home.ToArray(), away.ToArray() }, ManagerRules.AtBats(s.Plays, table), s.Totals, s.Winner, Array.Empty<string>(),
            new InningData(ManagerRules.FirstRulesVersion, era, ManagerRules.Lineups(home, away), s.LineScore, s.Innings));
        var code = Identity.NewCode(); var now = DateTime.UtcNow;
        List<StoredPick> Rows(int side, List<PickRef> t) => t.Select((p, i) => new StoredPick(side, i, 0, p.Id, p.Year)).ToList();
        await store.CreateChallengeAsync(new Challenge(code, guest.Id, guest.Nickname, null, null, ChallengeStatus.Open, now, now.AddHours(72), ChallengeEndpoints.ComputerId, null, null, null,
            VsCpu: true, CpuLevel: 2, Deco: 3, Mode: Rules.Inning, Era: era), Rows(0, home), new string('c', 64), new string('b', 64));
        await store.LockAndResolveAsync(code, ChallengeEndpoints.ComputerId, "Computer", Rows(1, away), new string('d', 64), now, _ => result);
        var g = (await Ok(await c.GetAsync("/api/challenges/" + code))).GetProperty("game");
        Assert.Equal(3, g.GetProperty("scheduledInnings").GetInt32());
        Assert.Equal(new[] { 16, 10 }, g.GetProperty("lineups").EnumerateArray().Select(l => l.GetArrayLength()));
        Assert.Equal(s.Plays.Count, g.GetProperty("atBats").GetArrayLength());
        Assert.False(g.TryGetProperty("moves", out _));
    }

    /// <summary>Friend games keep the draft they had: no fast man, relievers from the whole list.</summary>
    [Fact]
    public async Task A_friend_game_is_drafted_as_before()
    {
        var c = await Browser(Factory(NewStore()));
        var oracle = await new PlayService(new ManagerStats()).OracleAsync();
        var good = oracle.RandomPool(false, 2).SelectMany(x => x).Select(p => p.Id).ToHashSet();
        var lowFirst = 0;
        for (var i = 0; i < 40; i++)
        {
            var d = await Ok(await c.GetAsync("/api/challenges/draft?friend=new"));
            Assert.All(d.GetProperty("benches").EnumerateArray().SelectMany(b => b.EnumerateArray()), p => Assert.Contains(p.GetProperty("id").GetString()!, good));
            lowFirst += d.GetProperty("bullpens").EnumerateArray().Count(b => oracle.Relievers().Skip(10).Any(r => r.Id == b[0].GetProperty("id").GetString()));
        }
        Assert.InRange(lowFirst, 30, 90);
    }

    [Fact]
    public async Task A_question_gives_nothing_away()
    {
        var c = await Browser(Factory(NewStore()));
        var asked = 0;
        for (var game = 0; game < 5; game++)
        {
            var e = await Ok(await Start(c));
            while (Asking(e))
            {
                asked++;
                Assert.Equal(new[] { "call", "key", "saved", "token", "view" }, e.EnumerateObject().Select(p => p.Name).Order());
                Assert.Equal(new[] { "bases", "beforePlay", "inning", "inningsLeft", "keep", "kind", "left", "mustChange", "next", "number", "options", "outs", "pitcher", "totals" }, e.GetProperty("call").EnumerateObject().Select(p => p.Name).Order());
                Assert.Equal(JsonValueKind.Null, e.GetProperty("key").ValueKind);
                var g = e.GetProperty("view").GetProperty("game");
                Assert.Equal(-1, g.GetProperty("winner").GetInt32());
                var abs = g.GetProperty("atBats").EnumerateArray().ToList();
                Assert.Equal(abs.Where(a => a.GetProperty("battingSide").GetInt32() == 0).Sum(a => a.GetProperty("points").GetInt32()), g.GetProperty("totals")[0].GetInt32());
                Assert.Equal(abs.Where(a => a.GetProperty("battingSide").GetInt32() == 1).Sum(a => a.GetProperty("points").GetInt32()), g.GetProperty("totals")[1].GetInt32());
                Assert.DoesNotContain(e.GetProperty("view").GetProperty("code").GetString()!, Token(e));
                // The old seed rule can be run backwards: from a shown seed to the master, and so to the next at-bat. Here that must fail.
                var seeds = abs.Select(a => ulong.Parse(a.GetProperty("seed").GetString()!)).ToList();
                for (var i = 1; i < seeds.Count; i++) Assert.NotEqual(seeds[i], Rules.SeedFor(MasterOf(seeds[i - 1], i - 1), i));
                e = await Ok(await Call(c, Token(e), First(e)));
            }
        }
        Assert.True(asked >= 5);
        Assert.Equal(12345UL, MasterOf(Rules.SeedFor(12345, 7), 7));   // the attack itself works on the old rule
    }
    private static ulong MasterOf(ulong seed, int index)
    {
        static ulong Unshift(ulong x, int k) { var r = x; for (var i = 0; i < 64 / k + 1; i++) r = x ^ (r >> k); return r; }
        static ulong Inverse(ulong a) { var x = a; for (var i = 0; i < 6; i++) x *= 2 - a * x; return x; }
        unchecked
        {
            var z = Unshift(seed, 31) * Inverse(0x94D049BB133111EBUL);
            z = Unshift(z, 27) * Inverse(0xBF58476D1CE4E5B9UL);
            return Unshift(z, 30) - 0x9E3779B97F4A7C15UL * (ulong)(index + 1);
        }
    }

    [Fact]
    public async Task The_same_finish_twice_is_one_game()
    {
        var store = NewStore();
        var c = await Browser(Factory(store));
        for (var i = 0; i < 5; i++)
        {
            var (last, _, n) = await PlayOutButLast(c);
            Assert.True(n > 0);
            var both = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Call(c, Token(last), 0)));
            var views = new List<string>();
            foreach (var r in both) { var e = await Ok(r); Assert.True(e.GetProperty("saved").GetBoolean()); views.Add(e.GetProperty("view").GetRawText()); Assert.Equal(43, e.GetProperty("key").GetString()!.Length); }
            Assert.Single(views.Distinct());
            var later = await Ok(await Call(c, Token(last), 0));
            Assert.Equal(views[0], later.GetProperty("view").GetRawText());
        }
        Assert.Equal(5, (await Ok(await c.GetAsync("/api/challenges/mine"))).GetArrayLength());
    }
    /// <summary>The reply holding the game's last question when every answer is "leave him in" (worked out from the token with the shipped rules, so nothing is stored).</summary>
    private static async Task<(JsonElement Last, int Answer, int Questions)> PlayOutButLast(HttpClient c)
    {
        var e = await Ok(await Start(c)); var n = 0;
        while (true)
        {
            n++;
            if (await EndsAfterKeep(c, e)) return (e, 0, n);
            e = await Ok(await Call(c, Token(e), 0));
        }
    }
    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<HttpClient, WebApplicationFactory<Program>> Hosts = new();
    private static async Task<bool> EndsAfterKeep(HttpClient c, JsonElement e)
    {
        if (!Hosts.TryGetValue(c, out var f)) throw new InvalidOperationException();
        var dp = (Microsoft.AspNetCore.DataProtection.IDataProtectionProvider)f.Services.GetService(typeof(Microsoft.AspNetCore.DataProtection.IDataProtectionProvider))!;
        var p = Microsoft.AspNetCore.DataProtection.DataProtectionAdvancedExtensions.ToTimeLimitedDataProtector(dp.CreateProtector("PastimeRivals.ManagerGame.v2"));
        var t = JsonDocument.Parse(Microsoft.AspNetCore.DataProtection.DataProtectionCommonExtensions.Unprotect(p, Token(e))).RootElement;
        var oracle = await f.Services.GetRequiredService<PlayService>().OracleAsync();
        List<PickRef> Refs(string n) => t.GetProperty(n).EnumerateArray().Select(x => new PickRef(x.GetProperty("Id").GetString()!, x.GetProperty("Year").GetInt32())).ToList();
        var home = Refs("Home");
        var table = new ManagerRules.Table(home, Refs("Visitors"), oracle);
        var seed = Convert.FromBase64String(t.GetProperty("Seed").GetString()!);
        var calls = t.GetProperty("Calls").EnumerateArray().Select(x => x.GetInt32()).Append(0).ToList();
        return SkipperGame.Play(table.Setup(ManagerRules.EraOf(home, oracle), n => ManagerRules.SeedFor(seed, n)), calls).Done;
    }

    [Fact]
    public async Task A_row_left_open_by_a_crash_is_completed_by_the_next_finish()
    {
        var store = NewStore();
        var f = Factory(store);
        var c = await Browser(f);
        var (last, _, _) = await PlayOutButLast(c);
        var code = last.GetProperty("view").GetProperty("code").GetString()!;
        var guest = (await GuestOf(f, store, c))!;
        var now = DateTime.UtcNow;
        await store.CreateChallengeAsync(new Challenge(code, guest.Id, guest.Nickname, null, null, ChallengeStatus.Open, now, now.AddHours(72), ChallengeEndpoints.ComputerId, null, null, null,
            VsCpu: true, CpuLevel: 2, Deco: 3, Mode: Rules.Inning, Era: new EraRules(true, false, 2000)), Enumerable.Range(0, 16).Select(s => new StoredPick(0, s, 0, TeamId(s), 2000)).ToList(), new string('a', 64), new string('b', 64));
        var e = await Ok(await Call(c, Token(last), 0));
        Assert.True(e.GetProperty("saved").GetBoolean());
        Assert.Equal("resolved", e.GetProperty("view").GetProperty("status").GetString());
        Assert.Equal(1, (await Ok(await c.GetAsync("/api/challenges/mine"))).GetArrayLength());
    }
    /// <summary>The browser's own guest, read from its cookie.</summary>
    private static async Task<Guest?> GuestOf(WebApplicationFactory<Program> f, IChallengeStore store, HttpClient c)
    {
        var r = await c.GetAsync("/api/test-cookie");
        var cookie = r.RequestMessage!.Headers.TryGetValues("Cookie", out var v) ? string.Join("; ", v) : "";
        var m = System.Text.RegularExpressions.Regex.Match(cookie, "pr_g=([^;]+)");
        return m.Success ? await store.GuestByTokenHashAsync(Identity.Hash(m.Groups[1].Value)) : null;
    }

    [Fact]
    public async Task The_daily_limit_is_checked_at_the_start_and_again_at_the_end()
    {
        var store = NewStore();
        var f = Factory(store);
        var c = await Browser(f);
        var (last, _, _) = await PlayOutButLast(c);
        var g = (await GuestOf(f, store, c))!;
        var now = DateTime.UtcNow;
        for (var i = 0; i < ChallengeEndpoints.CpuPerGuestPerDay; i++)
            await store.CreateChallengeAsync(new Challenge(Identity.NewCode(), g.Id, g.Nickname, null, null, ChallengeStatus.Open, now, now.AddHours(72), ChallengeEndpoints.ComputerId, null, null, null,
                VsCpu: true, CpuLevel: 1, Mode: Rules.Inning, Era: new EraRules(true, false, 2000)), new[] { new StoredPick(0, 0, 0, "s001", 2000) }, Identity.Hash(Identity.NewToken()), new string('b', 64));
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Start(c)).StatusCode);
        var e = await Ok(await Call(c, Token(last), 0));   // the game in progress still ends, and says it was not kept
        Assert.False(e.GetProperty("saved").GetBoolean());
        Assert.Equal("resolved", e.GetProperty("view").GetProperty("status").GetString());
        Assert.False(Asking(e));
        Assert.Null(await store.GetAsync(e.GetProperty("view").GetProperty("code").GetString()!));
    }

    [Fact]
    public async Task Bad_teams_answers_and_tokens_are_refused()
    {
        var f = Factory(NewStore());
        var c = await Browser(f);
        async Task Bad(object team) => Assert.Equal(HttpStatusCode.BadRequest, (await Start(c, team)).StatusCode);
        await Bad(Team(slots: 10)); await Bad(Team(slots: 15)); await Bad(Team(s => s == 12 ? "b001" : TeamId(s)));   // a player twice
        await Bad(Team(s => s == 14 ? "b050" : TeamId(s)));   // a batter in the bullpen
        await Bad(Team(s => s == 11 ? "s020" : TeamId(s)));   // a pitcher on the bench
        await Bad(new { mode = "inning" });
        var e = await Ok(await Start(c));
        Assert.True(Asking(e));
        Assert.Equal(HttpStatusCode.BadRequest, (await Call(c, Token(e), 5)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Call(c, Token(e)[..^3] + "AAA", 0)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Call(c, null, 0)).StatusCode);
        var other = await Browser(f);
        await Ok(await other.PutAsJsonAsync("/api/me", new { nickname = "Slugger 4821" }));
        Assert.Equal(HttpStatusCode.Conflict, (await Call(other, Token(e), 0)).StatusCode);   // somebody else's game
        await Ok(await Call(c, Token(e), 0));
    }

    /// <summary>New stats or rules after a deploy can replay the watched part differently: the game ends with "over", never with changed plays or a stuck card.</summary>
    [Fact]
    public async Task A_game_whose_past_would_change_cannot_be_carried_on()
    {
        var c = await Browser(Factory(NewStore()));
        var e = await Ok(await Start(c));
        Assert.True(Hosts.TryGetValue(c, out var host));
        var p = host!.Services.GetRequiredService<IDataProtectionProvider>().CreateProtector("PastimeRivals.ManagerGame.v2").ToTimeLimitedDataProtector();
        string With(Func<System.Text.Json.Nodes.JsonNode, bool> change)
        {
            var n = System.Text.Json.Nodes.JsonNode.Parse(p.Unprotect(Token(e)))!;
            Assert.True(change(n));
            return p.Protect(n.ToJsonString(), TimeSpan.FromHours(1));
        }
        await Ok(await Call(c, With(_ => true), 0));   // the untouched token, sealed again, still plays
        foreach (var t in new[] { With(n => { n["Seed"] = Convert.ToBase64String(new byte[ManagerRules.SeedBytes]); return true; }), With(n => { n["Calls"]!.AsArray().Add(99); return true; }) })
        {
            var r = await Call(c, t, 0);
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode); Assert.Contains("over", await r.Content.ReadAsStringAsync());
        }
    }

    [Fact]
    public async Task Same_team_again_and_every_level_start()
    {
        var c = await Browser(Factory(NewStore()));
        var (_, end, _) = await PlayOut(c);
        var picks = end.GetProperty("view").GetProperty("yourPicks").EnumerateArray().Select(s => new { slot = s.GetProperty("slot").GetInt32(), choices = s.GetProperty("choices").EnumerateArray().Select(x => new { id = x.GetProperty("id").GetString(), year = x.GetProperty("year").GetInt32() }).ToArray() }).ToArray();
        for (var level = 1; level <= 4; level++)
        {
            var e = await Ok(await Start(c, new { mode = "inning", level, picks }));
            Assert.Equal(level, e.GetProperty("view").GetProperty("cpuLevel").GetInt32());
            Assert.Empty(e.GetProperty("view").GetProperty("game").GetProperty("lineups")[1].EnumerateArray().Select(p => p.GetProperty("id").GetString()).Intersect(picks.Select(p => p.choices[0].id)));
        }
    }
}

[Xunit.Collection("sql")]
public class ManagerSqlTests : ManagerApiTests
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
