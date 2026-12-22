using PastimeRivals.Api.Stats;

namespace PastimeRivals.Api.Tests;

/// <summary>Fix 2026-12-22 (PLAN two-bug-fixes v2 A): a failed stats load is tried again on the next request.</summary>
public class StatsReloadTests
{
    /// <summary>First load fails (at once or later); the second waits for Gate, then works.</summary>
    private sealed class FailsOnce(bool atOnce) : IStatsSource
    {
        public int Loads;
        public readonly TaskCompletionSource Gate = new();

        public Task<StatsBundle> LoadAsync()
        {
            var n = Interlocked.Increment(ref Loads);
            if (n == 1 && atOnce) throw new InvalidOperationException("database down");
            return Run(n);
        }

        private async Task<StatsBundle> Run(int n)
        {
            if (n == 1) { await Task.Yield(); throw new InvalidOperationException("database down"); }
            await Gate.Task;
            return await new FakeStats().LoadAsync();
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_failed_load_is_retried_once_for_everyone_then_kept(bool atOnce)
    {
        var source = new FailsOnce(atOnce);
        var play = new PlayService(source);
        await Assert.ThrowsAsync<InvalidOperationException>(() => play.NameAsync("ruthb101"));

        var together = Enumerable.Range(0, 200).Select(_ => Task.Run(() => play.NameAsync("ruthb101"))).ToArray();
        await Task.Delay(100);
        source.Gate.SetResult();
        Assert.All(await Task.WhenAll(together).WaitAsync(TimeSpan.FromSeconds(10)), name => Assert.Equal("Babe Ruth", name));

        await play.NameAsync("ruthb101");
        Assert.Equal(2, source.Loads);
    }
}
