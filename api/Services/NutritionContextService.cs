using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record NutritionContextResult(
    NutritionTrainingContext? Context,
    string Mode,
    bool Cached,
    bool Confirmed,
    string? Error);

/// Optional, fail-open Nutrition integration. A workout can always start when Nutrition is down;
/// only the confirmed mode and bodyweight context are reused, and only for seven calendar days.
public sealed class NutritionContextService(AppDb db, IHttpClientFactory clients, IConfiguration config, IntegrationTokenService? peerTokens = null)
{
    /// Workout start waits on this read, so it keeps a short bound and falls back to the cache.
    public static readonly TimeSpan StartDeadline = TimeSpan.FromSeconds(2);
    /// Explicit refreshes may wait out a scale-to-zero cold start of Nutrition, whose handler
    /// also validates the connection with Fitness Account before answering.
    public static readonly TimeSpan RefreshDeadline = TimeSpan.FromSeconds(8);
    /// Opening the start preview warms the context while the plan is read. A cold Fitness Account
    /// token exchange alone takes 5-7 s, so with both peers asleep Start's own bound never reaches
    /// Nutrition; this bound covers both waking, and stays under the client's 20 s request timeout.
    public static readonly TimeSpan WarmDeadline = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan CacheWindow = TimeSpan.FromDays(7);
    /// Weekly bodyweight loss, as a percent, that a non-cutting goal treats as a real deficit.
    public const double UnplannedLossPercent = .5;

    private TimeSpan FreshWindow => TimeSpan.FromHours(Math.Clamp(config.GetValue<double?>("Integrations:NutritionContextFreshHours") ?? 6, 0, 168));

    public async Task<NutritionContextResult> Get(CancellationToken ct, TimeSpan? deadline = null, bool forceLive = false, bool savedOnly = false)
    {
        var cached = await db.NutritionContexts.AsNoTracking().SingleOrDefaultAsync(ct);
        var now = DateTime.UtcNow;
        var url = config["Integrations:NutritionTrainingContextUrl"];
        var connected = await db.IntegrationGrants.AsNoTracking().AnyAsync(x => x.Peer == "nutrition" && x.Status == "active"
            && x.CentralConnectionId != null && x.CentralConnectionGeneration != null, ct);
        // Reuse recent success only while consent is active, before acquiring a token or waking the peer.
        var freshWindow = FreshWindow;
        if (connected && !forceLive && freshWindow > TimeSpan.Zero
            && cached?.LastSuccessAt is { } success && now - success <= freshWindow)
            return FromCache(cached, now, null);
        if (connected && !savedOnly && !string.IsNullOrWhiteSpace(url))
        {
            try
            {
                // The user-visible bound covers optional token acquisition as well as the peer read.
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(deadline ?? StartDeadline);
                var token = peerTokens is null ? null
                    : await peerTokens.AccessToken("nutrition", "nutrition.training_context.read", timeout.Token);
                if (peerTokens is not null && string.IsNullOrWhiteSpace(token))
                    throw new InvalidOperationException("Nutrition access is not available.");
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                if (!string.IsNullOrWhiteSpace(token)) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                var subject = await db.Users.AsNoTracking().Where(u => u.Id == db.CurrentUser).Select(u => u.IdentitySubject).SingleOrDefaultAsync(ct);
                if (!string.IsNullOrWhiteSpace(subject)) request.Headers.Add("X-Identity-Subject", subject);
                var response = await clients.CreateClient("nutrition").SendAsync(request, timeout.Token);
                response.EnsureSuccessStatusCode();
                var payload = await response.Content.ReadFromJsonAsync<NutritionTrainingContext>(cancellationToken: timeout.Token);
                if (payload is not null && SubjectMatches(payload, subject))
                {
                    var context = payload with { RetrievedAt = now, Confirmed = payload.Confirmed && !string.IsNullOrWhiteSpace(payload.Subject) };
                    try { await SaveSuccess(context, now, ct); }
                    catch (DbUpdateException failure) { DetachFailedCacheWrite(failure); }
                    return Result(context, cached: false, null, now);
                }
                throw new InvalidOperationException("Nutrition returned an invalid training context.");
            }
            catch (HttpRequestException ex) when (ex.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Conflict
                && !ct.IsCancellationRequested)
            {
                // Nutrition answered, and the answer is not an outage: the connection is no longer
                // valid (403) or there is no confirmed goal (409). An older cached goal must not keep
                // steering progression for the rest of the cache window.
                var rejection = ex.StatusCode == HttpStatusCode.Conflict
                    ? "Nutrition has no confirmed goal for this account yet."
                    : "Nutrition no longer accepts this connection. Reconnect Nutrition in Settings.";
                await SaveError(rejection, now, ct, rejected: true);
                return new(null, ProgressionModes.Normal, false, false, rejection);
            }
            // The token exchange gate can throw OperationCanceledException directly on the local deadline.
            catch (Exception ex) when ((ex is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException)
                && !ct.IsCancellationRequested)
            {
                const string warning = "Nutrition data could not be refreshed right now.";
                await SaveError(warning, now, ct);
                return FromCache(cached, now, warning);
            }
        }
        // The cache is a fallback for a Nutrition outage, not a substitute for consent. Once the
        // connection is inactive, a cached goal must not keep steering progression.
        return connected ? FromCache(cached, now, null) : new(null, ProgressionModes.Normal, false, false, null);
    }

    public static string Mode(NutritionTrainingContext? context, DateTime nowUtc)
    {
        if (context is null || !context.Confirmed) return ProgressionModes.Normal;
        if (nowUtc - context.RetrievedAt > CacheWindow) return ProgressionModes.Normal;
        // A numeric observed rate is only qualified when Nutrition supplied its required
        // three-weigh-in, fourteen-day window. An unqualified cached number must not move a
        // workout into preservation mode.
        var observed = context.ObservedWindowDays is >= 14 ? context.ObservedLossRatePercent : null;
        // A maintenance, bulk or finished-phase goal that is nonetheless losing weight quickly is an
        // unplanned deficit: protect performance the same way a planned cut does, but never escalate
        // to preservation, since the goal itself did not ask for a deficit.
        if (context.EffectiveGoal != "lose" || context.PhaseComplete)
            return observed is >= UnplannedLossPercent ? ProgressionModes.Conservative : ProgressionModes.Normal;
        // A qualified scale trend is what the body is doing, so it outranks the planned rate: a cut
        // that is holding or gaining weight is not a deficit, and a cut losing slower or faster than
        // planned is protected for the rate it actually runs at. The target decides only until the
        // trend qualifies.
        // A confirmed cut that states no rate, with no qualified trend yet, is still a deficit.
        if ((observed ?? context.TargetRatePercent) is not { } rate) return ProgressionModes.Conservative;
        if (rate <= 0) return ProgressionModes.Normal;
        return rate >= .75 ? ProgressionModes.Preservation : ProgressionModes.Conservative;
    }

    private async Task SaveSuccess(NutritionTrainingContext context, DateTime now, CancellationToken ct)
    {
        var row = await db.NutritionContexts.SingleOrDefaultAsync(ct);
        if (row is null)
        {
            row = new NutritionContextCache { UserId = db.CurrentUser!.Value };
            db.NutritionContexts.Add(row);
        }
        row.ContextJson = Json.Write(context); row.LastSuccessAt = now; row.LastError = ""; row.LastErrorAt = null; row.Revision++;
        await db.SaveChangesAsync(ct);
    }

    /// A rejected read also ends the cached context's validity, so neither the freshness window nor
    /// the outage fallback reuses it; the stored context stays as dated history.
    private async Task SaveError(string error, DateTime now, CancellationToken ct, bool rejected = false)
    {
        try
        {
            var row = await db.NutritionContexts.SingleOrDefaultAsync(ct);
            if (row is null)
            {
                row = new NutritionContextCache { UserId = db.CurrentUser!.Value };
                db.NutritionContexts.Add(row);
            }
            row.LastError = error.Length > 500 ? error[..500] : error; row.LastErrorAt = now; row.Revision++;
            if (rejected) row.LastSuccessAt = null;
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException failure) { DetachFailedCacheWrite(failure); }
    }

    // A failed advisory write must not be retried by the caller's next SaveChanges.
    internal static void DetachFailedCacheWrite(DbUpdateException failure)
    {
        foreach (var entry in failure.Entries.Where(entry => entry.Entity is NutritionContextCache))
            entry.State = EntityState.Detached;
    }

    private NutritionContextResult FromCache(NutritionContextCache? row, DateTime now, string? error)
    {
        if (row is null || string.IsNullOrWhiteSpace(row.ContextJson))
            return new(null, ProgressionModes.Normal, false, false, error);
        try
        {
            var context = Json.Read<NutritionTrainingContext>(row.ContextJson);
            var fresh = row.LastSuccessAt is { } success && now - success <= CacheWindow;
            var message = error ?? row.LastError;
            return fresh ? Result(context, true, message, now) :
                new(context with { Confirmed = false, Cached = true, Error = message }, ProgressionModes.Normal, true, false, message);
        }
        catch (Exception ex) when (ex is JsonException or DomainException)
        {
            return new(null, ProgressionModes.Normal, false, false, error ?? "Nutrition context cache is unavailable.");
        }
    }

    private static NutritionContextResult Result(NutritionTrainingContext context, bool cached, string? error, DateTime now)
    {
        var normalized = context with { RetrievedAt = context.RetrievedAt == default ? now : context.RetrievedAt, Cached = cached, Error = error };
        return new(normalized, Mode(normalized, now), cached, normalized.Confirmed, error);
    }

    private static bool SubjectMatches(NutritionTrainingContext context, string? expected)
        => !string.IsNullOrWhiteSpace(expected) && string.Equals(expected, context.Subject, StringComparison.Ordinal);
}
