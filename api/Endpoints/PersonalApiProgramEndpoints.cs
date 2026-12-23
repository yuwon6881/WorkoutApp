using Microsoft.AspNetCore.Mvc;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

/// How the user's own AI agent adds a program: it reads the guide, looks up exercise names, checks its document and
/// creates the program. Token-only, because the app's own screens build and edit programs through their own routes.
public static class PersonalApiProgramEndpoints
{
    public const string Guide = "/api/personal-api/programs/guide";
    public const string Match = "/api/personal-api/exercises/match";
    public const string Check = "/api/personal-api/programs/check";
    public const string Create = "/api/personal-api/programs";
    public const string CreateLimit = "program-create";
    public const string CheckLimit = "program-check";

    public static void MapPersonalApiPrograms(this WebApplication app)
    {
        app.MapGet(Guide, (HttpContext http) =>
        {
            RequireToken(http);
            return ProgramReadingGuide.View;
        }).AllowPersonalToken();

        app.MapGet(Match, async ([FromQuery(Name = "name")] string[]? names, HttpContext http, ProgramDocumentService documents, CancellationToken ct) =>
        {
            RequireToken(http);
            return new { Results = await documents.Match(names ?? [], ct) };
        }).AllowPersonalToken();

        // A document that is not ready is the answer to a check, not a failure of it.
        app.MapPost(Check, async (HttpContext http, ProgramDocumentService documents, CancellationToken ct) =>
        {
            RequireToken(http);
            return await documents.Check(await ProgramDocumentRequest.Read(http.Request, ct), ct);
        }).AllowPersonalProgramCreation(savesNothing: true).RequireRateLimiting(CheckLimit);

        app.MapPost(Create, async (HttpContext http, [FromHeader(Name = "Idempotency-Key")] Guid? requestId, IConfiguration config,
            ProgramDocumentService documents, CancellationToken ct) =>
        {
            RequireToken(http);
            var result = await documents.Create(await ProgramDocumentRequest.Read(http.Request, ct), requestId, ct);
            if (result.Created is not { } created) return Results.Json(result.Refused, statusCode: StatusCodes.Status422UnprocessableEntity);
            var origin = (config["PublicOrigin"] ?? $"{http.Request.Scheme}://{http.Request.Host}").TrimEnd('/');
            return Results.Json(created with { Url = origin + "/open/workouts" },
                statusCode: created.AlreadyCreated ? StatusCodes.Status200OK : StatusCodes.Status201Created);
        }).AllowPersonalProgramCreation().RequireRateLimiting(CreateLimit);
    }

    private static void RequireToken(HttpContext http)
    {
        http.Response.Headers.CacheControl = "no-store";
        PersonalApiTokenEndpoints.RequireToken(http, "These routes are for a personal API token. In the app, build programs on the Workouts tab.");
    }
}
