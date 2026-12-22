using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace PastimeRivals.Api.Challenges;

/// <summary>Road to 9, 2A: the daily manager game. Offers, opponent and dice all come from the date and the server's own secret, so nothing is stored.</summary>
public static class DailyGame
{
    /// <summary>The same computer for everyone, whatever level a player has reached.</summary>
    public const int Level = ManagerRules.DraftLevel;
    private const string Format = "yyyy-MM-dd";
    private static readonly TimeZoneInfo Eastern = TimeZoneInfo.TryFindSystemTimeZoneById("America/New_York", out var tz) ? tz : TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");

    public static string DayOf(DateTimeOffset now) => TimeZoneInfo.ConvertTime(now, Eastern).ToString(Format, CultureInfo.InvariantCulture);

    /// <summary>Today, or yesterday for a draft begun before midnight. Never tomorrow: that would show its opponent.</summary>
    public static bool Open(string day, DateTimeOffset now) => DateOnly.TryParseExact(day, Format, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
        && DateOnly.ParseExact(DayOf(now), Format, CultureInfo.InvariantCulture).DayNumber - d.DayNumber is 0 or 1;

    private static byte[] Mac(string secret, string text) => HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(text));
    public static byte[] Seed(string secret, string day) => Mac(secret, $"daily:{day}:dice");

    /// <summary>A repeatable random source for one purpose of one day.</summary>
    public static Func<int, int> Random(string secret, string day, string purpose)
    {
        var n = 0;
        return max => (int)(BinaryPrimitives.ReadUInt64BigEndian(Mac(secret, $"daily:{day}:{purpose}:{n++}")) % (ulong)max);
    }

    public static DraftOffers? Offers(IMatchupOracle oracle, string secret, string day) => ManagerRules.Draft(oracle, Random(secret, day, "draft"));

    /// <summary>The day's opponent, clear of every offered player, so it does not depend on who was picked.</summary>
    public static IReadOnlyList<PickRef>? Opponent(IMatchupOracle oracle, DraftOffers d, string secret, string day) => ManagerRules.DrawComputer(oracle, Level,
        d.Starters.Concat(d.Bats.Concat(d.Benches).Concat(d.Bullpens).SelectMany(x => x)).Select(p => p.Id), Random(secret, day, "opponent"));

    /// <summary>Twelve legal taps: a starter, a bat from each row, one whole bench, one whole bullpen.</summary>
    public static bool Offered(DraftOffers d, IReadOnlyList<PickRef> team) => d.Starters.Contains(team[0])
        && d.Bats.Select((row, i) => row.Contains(team[1 + i])).All(x => x)
        && d.Benches.Any(b => b.SequenceEqual(team.Skip(ManagedStart).Take(ManagerRules.BenchSize)))
        && d.Bullpens.Any(b => b.SequenceEqual(team.Skip(ManagedStart + ManagerRules.BenchSize)));
    private const int ManagedStart = PastimeRivals.Engine.ManagedGame.FirstBench;
}
