using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using PastimeRivals.Api.Stats;
using PastimeRivals.Engine;

namespace PastimeRivals.Api.Challenges;

/// <summary>Road to 9: the answer to a manager question. Answer: a slot from the question's options, or 0 to leave things as they are.</summary>
public sealed record CallIn(string? Token, int Answer);

/// <summary>A draft card: the player, his season's stat line and position.</summary>
public sealed record DraftPlayerOut(string Id, int Year, string Name, string Bats, string Throws, string Line, string Pos, string Bio);
public sealed record DraftOut(IReadOnlyList<DraftPlayerOut> Starters, IReadOnlyList<IReadOnlyList<DraftPlayerOut>> Bats, IReadOnlyList<IReadOnlyList<DraftPlayerOut>> Benches,
    IReadOnlyList<IReadOnlyList<DraftPlayerOut>> Bullpens, string? Day = null);

/// <summary>
/// One choice on a call card with real odds: against the pitcher (a bat), or averaged over the next hitters (a pitcher). Steal: Player is the man who runs,
/// Safe his chance to make it; the on-base numbers are then those of the man at bat.
/// </summary>
public sealed record CallChoiceOut(int Slot, PlayerOut Player, double OnBase, double Hr, double K, double? Safe = null);
public sealed record CallOut(int Number, string Kind, int BeforePlay, int Inning, int Outs, string?[] Bases, int[] Totals, PlayerOut Pitcher, IReadOnlyList<PlayerOut> Next,
    CallChoiceOut Keep, IReadOnlyList<CallChoiceOut> Options, int InningsLeft, bool MustChange, int Left);
/// <summary>The game up to the open question (Token and Call set), or the finished game (both null). Saved is false when the daily limit refused the save.</summary>
public sealed record ManagerOut(string? Token, CallOut? Call, ChallengeView View, string? Key = null, bool Saved = false,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] string? Day = null);

public static partial class ChallengeEndpoints
{
    /// <summary>
    /// A manager game being played. It lives only in the player's browser, encrypted with the app's keys, so nothing is stored for a game
    /// nobody finishes. Every request plays the game again from the first pitch with the answers so far.
    /// </summary>
    private sealed record ManagerToken(string Code, Guid Guest, string Seed, int Level, List<PickRef> Home, List<PickRef> Visitors, List<int> Calls, string? Team, bool Typed, string? Seen = null, string? Day = null);

    /// <summary>What the player has watched so far. If new stats or rules would replay it differently, the game cannot be carried on.</summary>
    private static string SeenOf(SkipperState s) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { s.Plays, s.Moves })));
    private static SkipperState Replay(ManagerToken t, IMatchupOracle oracle, out ManagerRules.Table table)
    {
        var master = Convert.FromBase64String(t.Seed);
        table = new ManagerRules.Table(t.Home, t.Visitors, oracle);
        return SkipperGame.Play(table.Setup(ManagerRules.EraOf(t.Home, oracle), n => ManagerRules.SeedFor(master, n)), t.Calls);
    }

    public static readonly TimeSpan ManagerTokenLife = TimeSpan.FromHours(72);
    private const int MaxTokenLength = 16_000;
    /// <summary>The word for "no game yet" where the draft takes a friend game's code.</summary>
    private const string NewFriendGame = "new";
    private static ITimeLimitedDataProtector Protector(IDataProtectionProvider dp) => dp.CreateProtector("PastimeRivals.ManagerGame.v2").ToTimeLimitedDataProtector();

    private static void MapManager(RouteGroupBuilder api, RouteGroupBuilder write)
    {
        api.MapGet("/challenges/draft", async (bool? daily, string? friend, HttpContext ctx, IChallengeStore store, MissCounter misses, PlayService play, IConfiguration cfg, TimeProvider clock) =>
        {
            var day = daily == true ? DailyGame.DayOf(clock.GetUtcNow()) : null;
            var oracle = await play.OracleAsync();
            // Road to 9, 3A: the challenger's cards ("new"), or the invited friend's, for someone who could take this game.
            Challenge? game = null;
            if (friend is not null && friend != NewFriendGame)
            {
                var ip = MissCounter.KeyFor(ctx);
                if (misses.Blocked(ip)) return Results.StatusCode(StatusCodes.Status429TooManyRequests);
                game = Identity.CodePattern().IsMatch(friend) ? await store.GetAsync(friend) : null;
                var g = await CurrentGuest(ctx, store);
                if (game is not { Drafted: true, Status: ChallengeStatus.Open, OpponentId: null } || game.ExpiresUtc <= DateTime.UtcNow || g?.Id == game.CreatorId || game.RematchFor is { } rf && rf != g?.Id)
                {
                    misses.Miss(ip);
                    return Results.NotFound();
                }
            }
            var dealt = game is not null ? FriendDraft.OffersFor(oracle, Salt(cfg), game.Code, FriendDraft.Players(await store.PicksAsync(game.Code)).Where(p => p.Side == 0).Select(p => p.PlayerId))
                : friend is not null ? FriendDraft.NewOffers(oracle, Rnd) : day is null ? ManagerRules.Draft(oracle, Rnd) : DailyGame.Offers(oracle, Salt(cfg), day);
            if (dealt is not { } d) return Results.Problem("Player data is still loading. Try again.", statusCode: 503);
            async Task<IReadOnlyList<DraftPlayerOut>> Cards(IReadOnlyList<PickRef> refs, bool pit)
            {
                var list = new List<DraftPlayerOut>();
                foreach (var r in refs)
                {
                    var p = await Out(play, r, pit ? "pit" : "bat");
                    var (line, pos) = await play.CardLineAsync(r.Id, r.Year, pit);
                    list.Add(new DraftPlayerOut(p.Id, p.Year, p.Name, p.Bats, p.Throws, line, pos, p.Bio));
                }
                return list;
            }
            async Task<IReadOnlyList<IReadOnlyList<DraftPlayerOut>>> Groups(IReadOnlyList<IReadOnlyList<PickRef>> g, bool pit)
            {
                var list = new List<IReadOnlyList<DraftPlayerOut>>();
                foreach (var x in g) list.Add(await Cards(x, pit));
                return list;
            }
            return Results.Ok(new DraftOut(await Cards(d.Starters, true), await Groups(d.Bats, false), await Groups(d.Benches, false), await Groups(d.Bullpens, true), day));
        });

        write.MapPost("/challenges/computer/start", async (PicksIn body, HttpContext ctx, IChallengeStore store, PlayService play, IConfiguration cfg, IDataProtectionProvider dp, MissCounter misses, TimeProvider clock) =>
        {
            if (body.Day is not null && !DailyGame.Open(body.Day, clock.GetUtcNow())) return Results.BadRequest(new { error = "That day's game is over." });
            var current = await CurrentGuest(ctx, store);
            var (team, typed, teamErr) = await TeamFor(body.Team, null, null, current, store, cfg);
            if (teamErr is not null) return teamErr;
            if (body.Picks is null || body.Picks.Any(p => p?.Choices is null)) return Results.BadRequest(new { error = ManagerRules.Shape });
            var slots = body.Picks.Select(p => new SlotPick(p.Slot, p.Choices.Select(c => c is null ? null! : new PickRef(c.Id, c.Year)).ToList())).ToList();
            if (ManagerRules.Validate(slots) is { } err) return Results.BadRequest(new { error = err });
            foreach (var s in slots)
                if (!await play.SeasonExistsAsync(s.Choices[0].Id, s.Choices[0].Year, ManagerRules.IsPitcherSlot(s.Slot)))
                    return Results.BadRequest(new { error = $"No {(ManagerRules.IsPitcherSlot(s.Slot) ? "pitching" : "batting")} season for {s.Choices[0].Id} in {s.Choices[0].Year}." });
            var home = slots.OrderBy(s => s.Slot).Select(s => s.Choices[0]).ToList();
            var oracle = await play.OracleAsync();
            var offers = body.Day is null ? null : DailyGame.Offers(oracle, Salt(cfg), body.Day);
            if (offers is not null && !DailyGame.Offered(offers, home)) return Results.Conflict(new { error = "daily_changed" });   // new stats since the draft, or a made-up team
            if (body.Nickname is not null && !Identity.IsGeneratedNickname(body.Nickname)) return Results.BadRequest(new { error = "Pick one of the suggested names." });
            if (await CpuLimitReached(ctx, store, cfg, current)) return Results.StatusCode(StatusCodes.Status429TooManyRequests);
            var g = current ?? await NewGuest(ctx, store, body.Nickname ?? Identity.NewNickname(), cfg);
            if (g is null) return Results.StatusCode(StatusCodes.Status429TooManyRequests);
            if (body.Nickname is not null && body.Nickname != g.Nickname) { await store.SetNicknameAsync(g.Id, body.Nickname); g = g with { Nickname = body.Nickname }; }

            var level = body.Day is null ? Math.Clamp(body.Level ?? Rules.MinLevel, Rules.MinLevel, Rules.MaxLevel) : DailyGame.Level;
            if ((offers is null ? ManagerRules.DrawComputer(oracle, level, home.Select(p => p.Id), Rnd) : DailyGame.Opponent(oracle, offers, Salt(cfg), body.Day!)) is not { } cpu) return Results.Problem("Player data is still loading. Try again.", statusCode: 503);
            var seed = Convert.ToBase64String(body.Day is null ? RandomNumberGenerator.GetBytes(ManagerRules.SeedBytes) : DailyGame.Seed(Salt(cfg), body.Day));
            return await PlayOn(new ManagerToken(Identity.NewCode(), g.Id, seed, level, home, cpu.ToList(), new(), team, typed, Day: body.Day), g, ctx, store, play, cfg, dp, misses);
        });

        write.MapPost("/challenges/computer/call", async (CallIn body, HttpContext ctx, IChallengeStore store, PlayService play, IConfiguration cfg, IDataProtectionProvider dp, MissCounter misses) =>
        {
            ManagerToken? t = null;
            if (body.Token is { Length: > 0 and <= MaxTokenLength } sealedText)
                try { t = JsonSerializer.Deserialize<ManagerToken>(Protector(dp).Unprotect(sealedText)); } catch (CryptographicException) { /* changed, expired or from another server */ }
            if (t is null) return Results.Conflict(new { error = "over" });
            if (await CurrentGuest(ctx, store) is not { } g || g.Id != t.Guest) return Results.Conflict(new { error = "over" });
            try { if (SeenOf(Replay(t, await play.OracleAsync(), out _)) != t.Seen) return Results.Conflict(new { error = "over" }); }
            catch (ArgumentException) { return Results.Conflict(new { error = "over" }); }
            t.Calls.Add(body.Answer);
            try { return await PlayOn(t, g, ctx, store, play, cfg, dp, misses); }
            catch (ArgumentException) { return Results.BadRequest(new { error = "That player is not available." }); }
        });
    }

    private static async Task<bool> CpuLimitReached(HttpContext ctx, IChallengeStore store, IConfiguration cfg, Guest? g)
    {
        var since = DateTime.UtcNow.AddDays(-1);
        return (g is not null && await store.CreatedSinceAsync(g.Id, null, since, vsCpu: true) >= CpuPerGuestPerDay)
            || await store.CreatedSinceAsync(null, Identity.IpHash(ctx, Salt(cfg)), since, vsCpu: true) >= CpuPerIpPerDay;
    }

    /// <summary>Plays to the next question and hands back a new token, or finishes and stores the game.</summary>
    private static async Task<IResult> PlayOn(ManagerToken t, Guest g, HttpContext ctx, IChallengeStore store, PlayService play, IConfiguration cfg, IDataProtectionProvider dp, MissCounter misses)
    {
        var oracle = await play.OracleAsync();
        var master = Convert.FromBase64String(t.Seed);
        var era = ManagerRules.EraOf(t.Home, oracle);
        var state = Replay(t, oracle, out var table);
        var now = DateTime.UtcNow;
        var ch = new Challenge(t.Code, g.Id, g.Nickname, null, null, ChallengeStatus.Open, now, now + Lifetime, ComputerId, null, null, null, VsCpu: true, CpuLevel: t.Level,
            Deco: Rules.InningDeco, Mode: Rules.Inning, Era: era, CreatorTeam: t.Team, CreatorTyped: t.Typed);
        if (state.Call is { } call)
            return Results.Ok(new ManagerOut(Protector(dp).Protect(JsonSerializer.Serialize(t with { Seen = SeenOf(state) }), ManagerTokenLife), await CallOf(call, table.Setup(era, _ => 0), table, play), await LiveView(ch, state, t, table, play, "playing"), Day: t.Day));

        var result = ManagerRules.Result(state, table, t.Home, t.Visitors, era, master);
        var stored = await store.GetAsync(t.Code);
        if (stored is null)
        {
            if (await CpuLimitReached(ctx, store, cfg, g)) return Results.Ok(new ManagerOut(null, null, await LiveView(ch, state, t, table, play, "resolved"), Day: t.Day));
            var key = Identity.NewToken();
            try
            {
                await store.CreateChallengeAsync(ch, t.Home.Select((p, slot) => new StoredPick(0, slot, 0, p.Id, p.Year)).ToList(), Identity.Hash(key), Identity.IpHash(ctx, Salt(cfg)));
                return await Finish(key);
            }
            catch (Exception)
            {
                if (await store.GetAsync(t.Code) is null) throw;   // else the same finish arrived twice: the other request made the row
            }
        }
        else if (stored.CreatorId != g.Id) return Results.Conflict(new { error = "over" });
        var again = Identity.NewToken();
        await store.AddKeyAsync(t.Code, 0, Identity.Hash(again));
        return await Finish(again);

        // The row can still be open (a crash between the two steps, or the twin request is between them): whoever gets here completes it once.
        async Task<IResult> Finish(string key)
        {
            await store.LockAndResolveAsync(t.Code, ComputerId, ComputerName, t.Visitors.Select((p, slot) => new StoredPick(1, slot, 0, p.Id, p.Year)).Concat(ManagerRules.MoveRows(state.Moves)).ToList(),
                Identity.Hash(Identity.NewToken()), DateTime.UtcNow, _ => result);
            if (await store.GetAsync(t.Code) is not { Status: ChallengeStatus.Resolved } done) return Results.Problem("Could not save the game. Try again.", statusCode: 500);
            try { await store.PurgeCpuGamesAsync(DateTime.UtcNow.AddDays(-30)); } catch { /* retention is best effort */ }
            return Results.Ok(new ManagerOut(null, null, await ViewFor(done, ctx, store, play, misses, asGuest: g), key, Saved: true, Day: t.Day));
        }
    }

    /// <summary>The game as far as it has been played, in the same shape as a stored one. Holds nothing that has not happened yet.</summary>
    private static async Task<ChallengeView> LiveView(Challenge ch, SkipperState s, ManagerToken t, ManagerRules.Table table, PlayService play, string status)
    {
        var names = new Dictionary<PickRef, PlayerOut>();
        async Task<PlayerOut> Named(PickRef r) => names.TryGetValue(r, out var x) ? x : names[r] = await Out(play, r);
        var outs = new List<AtBatOut>();
        foreach (var a in ManagerRules.AtBats(s.Plays, table)) outs.Add(OutOf(a, await Named(a.Pitcher), await Named(a.Batter)));
        var lineups = new List<IReadOnlyList<PlayerOut>>();
        foreach (var team in new[] { t.Home, t.Visitors })
        {
            var list = new List<PlayerOut>();
            foreach (var p in team) list.Add(await Named(p));
            lineups.Add(list);
        }
        var game = new GameOut(lineups, outs, s.Totals, s.Winner, Array.Empty<string>(), s.LineScore, s.Innings,
            ManagerRules.Lineups(t.Home, t.Visitors).Select(l => (IReadOnlyList<string>)l.Select(e => e.From).ToList()).ToList(), ManagedGame.ScheduledInnings,
            MoveOut.List(s.Moves.Select(m => new ManagerRules.Move(m)), lineups));
        return new ChallengeView(ch.Code, status, "creator", ch.CreatorName, ComputerName, ch.ExpiresUtc, false, null,
            lineups[0].Select((p, i) => new SlotOut(i, new[] { p })).ToList(), game, true, t.Level, Rules.InningDeco, Rules.Inning, EraOut.Of(ch.Era!), t.Team,
            CreatorShort: t.Team is { } n ? TeamNames.Short(n, t.Typed) : null, CreatorTyped: t.Typed);
    }

    private static async Task<CallOut> CallOf(SkipperCall c, ManagedGame.Setup setup, ManagerRules.Table table, PlayService play)
    {
        bool steal = c.Kind == SkipperKind.Steal, bat = steal || c.Kind == SkipperKind.Bat;
        async Task<CallChoiceOut> Choice(int slot)
        {
            var runs = slot == SkipperGame.SendHim ? c.Runner : slot == SkipperGame.SendFastMan ? SkipperGame.FastMan : 0;
            var man = slot == 0 ? bat ? c.Next[0] : c.Pitcher : runs != 0 ? runs : slot;
            var rates = bat ? new[] { table.Odds(0, runs != 0 ? c.Next[0] : man, c.Pitcher) } : c.Next.Select(b => table.Odds(1, b, man)).ToArray();
            double Avg(Func<Rates, double> f) => Math.Round(rates.Average(f), 4);
            return new CallChoiceOut(slot == 0 ? man : slot, await Out(play, table.Player(0, man)), Avg(r => 1 - r[Outcome.K] - r[Outcome.Oip]), Avg(r => r[Outcome.Hr]), Avg(r => r[Outcome.K]),
                runs != 0 ? Math.Round(SkipperGame.Chance(setup, c, slot), 4) : null);
        }
        var next = new List<PlayerOut>();
        foreach (var n in c.Next) next.Add(await Out(play, table.Player(bat ? 0 : 1, n)));
        var options = new List<CallChoiceOut>();
        foreach (var o in c.Options) options.Add(await Choice(o));
        return new CallOut(c.Number, c.Kind.ToString().ToLowerInvariant(), c.BeforePlay, c.Inning, c.Outs, c.Bases, c.Totals, await Out(play, table.Player(bat ? 1 : 0, c.Pitcher)), next,
            await Choice(0), options, Math.Max(0, ManagedGame.ScheduledInnings - c.Inning), c.MustChange, c.Left);
    }
}
