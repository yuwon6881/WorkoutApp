using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Workout.Tests;

/// The file import is gone, but installed Android apps carry their own older web files.
public sealed class RetiredImportTests
{
    /// Those files call `launch.imports.map(...)` while starting, so a missing list would stop them from opening.
    [Theory]
    [InlineData("/api/bootstrap/launch")]
    [InlineData("/api/bootstrap")]
    public async Task An_older_installed_app_still_starts(string route)
    {
        using var app = await PersonalApiGatewayApp.Create();
        var imports = (await app.Browser.GetFromJsonAsync<JsonElement>(route)).GetProperty("imports");
        Assert.Equal(JsonValueKind.Array, imports.ValueKind);
        Assert.Equal(0, imports.GetArrayLength());
    }

    [Fact]
    public async Task The_import_routes_are_gone()
    {
        using var app = await PersonalApiGatewayApp.Create();
        Assert.Equal(HttpStatusCode.NotFound, (await app.Browser.GetAsync("/api/imports")).StatusCode);
        using var body = JsonContent.Create(new { version = 1 });
        Assert.Equal(HttpStatusCode.NotFound, (await app.Browser.PostAsync("/api/imports/external", body)).StatusCode);
    }
}
