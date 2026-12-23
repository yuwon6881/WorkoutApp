using System.Net;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class RetentionTests : IAsyncLifetime
{
    private Harness harness = null!;

    public async Task InitializeAsync()
    {
        harness = await Harness.Create(new Dictionary<string, string?>
        {
            ["Retention:ImportDays"] = "14",
            ["Retention:ReceiptDays"] = "30",
            ["Retention:AiUsageMonths"] = "1"
        });
    }

    public async Task DisposeAsync()
    {
        await harness.DisposeAsync();
    }

    [Fact]
    public async Task Prune_never_deletes_valid_session_and_preserves_authentication()
    {
        var user = await harness.SignIn();
        var now = DateTime.UtcNow;

        var expiredToken = Guid.NewGuid().ToString("N");
        var validToken = Guid.NewGuid().ToString("N");

        harness.Db.Sessions.AddRange(
            new AuthSession { Hash = AuthService.Hash(expiredToken), UserId = user.Id, Expires = now.AddDays(-1) },
            new AuthSession { Hash = AuthService.Hash(validToken), UserId = user.Id, Expires = now.AddDays(15) }
        );
        await harness.Db.SaveChangesAsync();

        await harness.Retention().SweepExpired(default);

        var remaining = await harness.Db.Sessions.Where(s => s.UserId == user.Id).ToListAsync();
        Assert.Single(remaining);
        Assert.Equal(AuthService.Hash(validToken), remaining[0].Hash);
    }

    [Fact]
    public async Task Cleanup_sweeps_abandoned_consent_states_and_spent_watch_pairings_and_devices()
    {
        var user = await harness.SignIn();
        var now = DateTime.UtcNow;
        harness.Db.GoogleHealthOAuthStates.AddRange(
            new GoogleHealthOAuthState { State = "abandoned", UserId = user.Id, ExpiresAt = now.AddMinutes(-1) },
            new GoogleHealthOAuthState { State = "in-flight", UserId = user.Id, ExpiresAt = now.AddMinutes(9) });
        harness.Db.WatchPairings.AddRange(
            new WatchPairing { DeviceId = "expired", ExpiresAt = now.AddMinutes(-1) },
            new WatchPairing { DeviceId = "approved-long-ago", ExpiresAt = now.AddDays(-8), ApprovedAt = now.AddDays(-8), ApprovedUserId = user.Id },
            new WatchPairing { DeviceId = "waiting", ExpiresAt = now.AddMinutes(4) });
        harness.Db.WatchDevices.AddRange(
            new WatchDevice { UserId = user.Id, DeviceId = "revoked", TokenHash = "a", ExpiresAt = now.AddDays(30), RevokedAt = now },
            new WatchDevice { UserId = user.Id, DeviceId = "idle", TokenHash = "b", ExpiresAt = now.AddDays(-1) },
            new WatchDevice { UserId = user.Id, DeviceId = "paired", TokenHash = "c", ExpiresAt = now.AddDays(300) });
        await harness.Db.SaveChangesAsync();

        await harness.Retention().SweepExpired(default);

        Assert.Equal("in-flight", Assert.Single(await harness.Db.GoogleHealthOAuthStates.IgnoreQueryFilters().ToListAsync()).State);
        Assert.Equal("waiting", Assert.Single(await harness.Db.WatchPairings.IgnoreQueryFilters().ToListAsync()).DeviceId);
        Assert.Equal("paired", Assert.Single(await harness.Db.WatchDevices.IgnoreQueryFilters().ToListAsync()).DeviceId);
    }

    [Fact]
    public async Task MutationReceipts_older_than_retention_window_are_deleted()
    {
        var user = await harness.SignIn();
        var now = DateTime.UtcNow;

        var oldReceipt = new MutationReceipt { UserId = user.Id, Id = Guid.NewGuid(), Created = now.AddDays(-40) };
        var recentReceipt = new MutationReceipt { UserId = user.Id, Id = Guid.NewGuid(), Created = now.AddDays(-5) };

        harness.Db.Receipts.AddRange(oldReceipt, recentReceipt);
        await harness.Db.SaveChangesAsync();

        await harness.Retention().SweepExpired(default);

        var remaining = await harness.Db.Receipts.IgnoreQueryFilters().ToListAsync();
        Assert.Single(remaining);
        Assert.Equal(recentReceipt.Id, remaining[0].Id);
    }

    [Fact]
    public async Task AiUsage_older_than_retention_window_is_deleted()
    {
        var user = await harness.SignIn();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var oldUsage = new AiUsage { UserId = user.Id, Date = today.AddDays(-45), Count = 5 };
        var recentUsage = new AiUsage { UserId = user.Id, Date = today.AddDays(-10), Count = 3 };

        harness.Db.Usage.AddRange(oldUsage, recentUsage);
        await harness.Db.SaveChangesAsync();

        await harness.Retention().SweepExpired(default);

        var remaining = await harness.Db.Usage.IgnoreQueryFilters().ToListAsync();
        Assert.Single(remaining);
        Assert.Equal(recentUsage.Date, remaining[0].Date);
    }

    /// The file import is gone, but its table stays for one release. Unfinished drafts leave by age, as they always did.
    [Fact]
    public async Task Drafts_of_the_retired_import_leave_by_age()
    {
        var user = await harness.SignIn();
        var now = DateTime.UtcNow;
        var abandoned = new AiImport
        {
            Id = Guid.NewGuid(), UserId = user.Id, Status = ImportStatus.Ready,
            DraftJson = "{\"sample\": true}", Created = now.AddDays(-120)
        };
        var reviewable = new AiImport
        {
            Id = Guid.NewGuid(), UserId = user.Id, Status = ImportStatus.Ready,
            DraftJson = "{\"sample\": true}", AlternativesJson = "[{\"id\": \"x\"}]", Created = now.AddDays(-2)
        };
        harness.Db.Imports.AddRange(abandoned, reviewable);
        await harness.Db.SaveChangesAsync();

        await harness.Retention().SweepExpired(default);

        var rows = await harness.Db.Imports.IgnoreQueryFilters().ToListAsync();
        Assert.DoesNotContain(rows, i => i.Id == abandoned.Id);
        var kept = Assert.Single(rows, i => i.Id == reviewable.Id);
        Assert.Equal("{\"sample\": true}", kept.DraftJson);
        Assert.Equal("[{\"id\": \"x\"}]", kept.AlternativesJson);
    }

}
