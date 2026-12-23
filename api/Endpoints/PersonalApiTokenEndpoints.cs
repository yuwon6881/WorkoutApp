using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

public static class PersonalApiTokenEndpoints
{
    private const string Prefix = "wkt_pat_";
    private const string TokenRequestKey = "personal-api-token-request";
    private const string ReadOnlyPostKey = "personal-api-read-only-post";
    private sealed class Allowed;
    // Distinct markers, so a POST a token may make can never be granted by the read marker.
    private sealed class ToolRun;
    private sealed record ProgramCreation(bool SavesNothing);
    public sealed record CreateToken(string? Name, int? ExpiresInDays, bool CanCreatePrograms = false);

    public static RouteHandlerBuilder AllowPersonalToken(this RouteHandlerBuilder route)
        => route.WithMetadata(new Allowed());

    public static RouteHandlerBuilder AllowPersonalToolRun(this RouteHandlerBuilder route)
        => route.WithMetadata(new ToolRun());

    /// A POST open only to a token created with "Allow creating programs". A route that saves nothing
    /// (the program check) says so and reads under the read gate.
    public static RouteHandlerBuilder AllowPersonalProgramCreation(this RouteHandlerBuilder route, bool savesNothing = false)
        => route.WithMetadata(new ProgramCreation(savesNothing));

    public static bool IsPersonalReadRoute(Endpoint endpoint) => endpoint.Metadata.GetMetadata<Allowed>() is not null;
    public static bool IsToolRunRoute(Endpoint endpoint) => endpoint.Metadata.GetMetadata<ToolRun>() is not null;
    public static bool IsProgramCreationRoute(Endpoint endpoint) => endpoint.Metadata.GetMetadata<ProgramCreation>() is not null;

    /// True once a personal bearer token has authenticated this request.
    public static bool IsTokenRequest(HttpContext http) => http.Items.ContainsKey(TokenRequestKey);

    /// The personal token behind this request, for the routes that only a token may use.
    public static Guid RequireToken(HttpContext http, string message)
    {
        Validation.Require(http.Items.TryGetValue(TokenRequestKey, out var id) && id is Guid, message, 403);
        return (Guid)http.Items[TokenRequestKey]!;
    }

    /// True for an authenticated token POST that only reads (a tool run or a program check), which takes the read gate.
    public static bool IsReadOnlyPost(HttpContext http) => http.Items.ContainsKey(ReadOnlyPostKey);

    public static bool HasPersonalBearer(HttpRequest request)
        => request.Headers[HeaderNames.Authorization].ToString()
            .StartsWith("Bearer " + Prefix, StringComparison.OrdinalIgnoreCase);

    public static async Task AuthenticatePersonalToken(HttpContext http, AppDb db)
    {
        var limits = http.RequestServices.GetRequiredService<PersonalApiAccessLimits>();
        Validation.Require(limits.AllowAddress(http), "Too many personal API requests.", 429);
        var secret = http.Request.Headers[HeaderNames.Authorization].ToString()["Bearer ".Length..];
        Validation.Require(secret.Length == Prefix.Length + 64, "Invalid personal API token.", 401);
        var now = DateTime.UtcNow;
        var hash = AuthService.Hash(secret);
        var ct = http.RequestAborted;
        // Resolve the owner before applying the normal tenant filter.
        var token = await db.PersonalApiTokens.IgnoreQueryFilters().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Hash == hash && (x.ExpiresAt == null || x.ExpiresAt > now), ct);
        Validation.Require(token is not null, "Invalid or expired personal API token.", 401);
        var endpoint = http.GetEndpoint();
        var isRead = HttpMethods.IsGet(http.Request.Method) && endpoint is not null && IsPersonalReadRoute(endpoint);
        var isToolRun = HttpMethods.IsPost(http.Request.Method) && endpoint is not null && IsToolRunRoute(endpoint);
        var creation = HttpMethods.IsPost(http.Request.Method) ? endpoint?.Metadata.GetMetadata<ProgramCreation>() : null;
        Validation.Require(isRead || isToolRun || creation is not null, "Personal API tokens cannot access this operation.", 403);
        Validation.Require(creation is null || token!.CanCreatePrograms,
            "This token can only read. In WorkoutApp, create a token with \"Allow creating programs\" under Settings, Connected apps.", 403);
        http.Items[TokenRequestKey] = token!.Id;
        if (isToolRun || creation is { SavesNothing: true }) http.Items[ReadOnlyPostKey] = true;
        Validation.Require(limits.AllowToken(http, token.Id), "This personal API token is sending too many requests.", 429);
        db.CurrentUser = token.UserId;
        if (creation is not null)
            http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(PersonalApiTokenEndpoints))
                .LogInformation("Personal API token {TokenId} is using {Route}.", token.Id, (endpoint as RouteEndpoint)?.RoutePattern.RawText);
        var cutoff = now.AddHours(-1);
        if (token.LastUsedAt is null || token.LastUsedAt < cutoff)
        {
            await db.PersonalApiTokens.Where(x => x.Id == token.Id && (x.LastUsedAt == null || x.LastUsedAt < cutoff))
                .ExecuteUpdateAsync(update => update.SetProperty(x => x.LastUsedAt, now), ct);
        }
    }

    public static void MapPersonalApiTokens(this WebApplication app)
    {
        var group = app.MapGroup("/api/personal-api-tokens");
        group.MapGet("", async (AppDb db, CancellationToken ct) =>
        {
            var now = DateTime.UtcNow;
            return await db.PersonalApiTokens.AsNoTracking().Where(x => x.ExpiresAt == null || x.ExpiresAt > now)
                .OrderByDescending(x => x.CreatedAt)
                .Select(x => new { x.Id, x.Name, x.CreatedAt, x.ExpiresAt, x.LastUsedAt, x.CanCreatePrograms }).ToListAsync(ct);
        });
        group.MapPost("", async (CreateToken input, AppDb db, HttpContext http, PersonalApiAccessLimits limits, CancellationToken ct) =>
        {
            var name = input.Name?.Trim();
            Validation.Require(name is { Length: > 0 and <= 80 }, "Enter a token name of up to 80 characters.");
            Validation.Require(input.ExpiresInDays is null or 30 or 90 or 365, "Choose a supported expiration.");
            var secret = Prefix + Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
            var owner = db.CurrentUser ?? throw new InvalidOperationException("Sign-in required.");
            Validation.Require(limits.AllowCreation(http, owner.ToString("N")), "Too many token creation requests.", 429);
            await using var tokenLock = await MutationLock.Acquire(db, owner, ct);
            var now = DateTime.UtcNow;
            var active = db.PersonalApiTokens.Where(x => x.ExpiresAt == null || x.ExpiresAt > now);
            var activeNames = await active.Select(x => x.Name).ToListAsync(ct);
            Validation.Require(!activeNames.Contains(name!, StringComparer.OrdinalIgnoreCase),
                "An active token already uses this name.", 409);
            Validation.Require(activeNames.Count < 20,
                "You can have up to 20 active personal API tokens. Revoke a token to create another.", 409);
            var token = new PersonalApiToken
            {
                Id = Guid.NewGuid(),
                UserId = owner,
                Name = name!,
                Hash = AuthService.Hash(secret),
                CreatedAt = now,
                ExpiresAt = input.ExpiresInDays is int days ? now.AddDays(days) : null,
                CanCreatePrograms = input.CanCreatePrograms
            };
            db.PersonalApiTokens.Add(token);
            await db.SaveChangesAsync(ct);
            await tokenLock.Commit(ct);
            return Results.Json(new { token.Id, token.Name, token.CreatedAt, token.ExpiresAt, token.LastUsedAt, token.CanCreatePrograms, Secret = secret },
                statusCode: StatusCodes.Status201Created);
        });
        group.MapDelete("/{id:guid}", async (Guid id, AppDb db, CancellationToken ct) =>
        {
            return await db.PersonalApiTokens.Where(x => x.Id == id).ExecuteDeleteAsync(ct) == 1
                ? Results.NoContent() : Results.NotFound();
        });
    }
}
