using Microsoft.AspNetCore.Mvc;
using Workout.Api.Domain;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

/// Token-only gateway to the allowlisted Ask AI tools. Signed-in browser and watch sessions use the
/// app's own screens and Ask AI, so these routes refuse them.
public static class PersonalApiToolEndpoints
{
    private const int MaxArgumentBytes = 32 * 1024;

    public static void MapPersonalApiTools(this WebApplication app)
    {
        app.MapGet(PersonalApiToolGateway.Paths.Tools, (string? timeZone, HttpContext http, PersonalApiToolGateway gateway) =>
        {
            RequireToken(http);
            PersonalApiToolGateway.ParseZone(timeZone, required: false);
            Stamp(http);
            return Results.Json(gateway.List());
        }).AllowPersonalToken();

        app.MapPost(PersonalApiToolGateway.Paths.Run, async (string name, string? timeZone, HttpContext http,
            PersonalApiToolGateway gateway, CancellationToken ct) =>
        {
            RequireToken(http);
            var zone = PersonalApiToolGateway.ParseZone(timeZone, required: true);
            var arguments = await ReadArguments(http.Request, ct);
            Stamp(http);
            var run = await gateway.Run(name, arguments, zone, ct);
            return Results.Content(run.Body, "application/json", statusCode: run.Status);
        }).AllowPersonalToolRun().WithMetadata(new RequestSizeLimitAttribute(MaxArgumentBytes));
    }

    private static void RequireToken(HttpContext http)
        => Validation.Require(PersonalApiTokenEndpoints.IsTokenRequest(http),
            "The tool gateway accepts a personal API token only.", 403);

    private static void Stamp(HttpContext http)
    {
        http.Response.Headers.CacheControl = "no-store";
        http.Response.Headers[PersonalApiToolGateway.VersionHeader] = PersonalApiToolGateway.Version.ToString();
    }

    // An empty body means no arguments. The body is read as text because the executor owns parsing
    // and reports a malformed one as an invalid-arguments failure.
    private static async Task<string> ReadArguments(HttpRequest request, CancellationToken ct)
    {
        using var reader = new StreamReader(request.Body);
        var text = await reader.ReadToEndAsync(ct);
        return string.IsNullOrWhiteSpace(text) ? "{}" : text;
    }
}
