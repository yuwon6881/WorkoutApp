using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Workout.Tests;

public sealed class ConcurrentRequestTests
{
    /// Each request also touches the session it signed in with, so a page's parallel reads once met a
    /// saving request on a locked SQLite file.
    [Fact]
    public async Task Signed_in_reads_and_writes_at_the_same_moment_all_succeed()
    {
        using var app = await PersonalApiGatewayApp.Create();
        var preferences = (await app.Browser.GetFromJsonAsync<JsonElement>("/api/bootstrap")).GetProperty("preferences");
        for (var pass = 0; pass < 3; pass++)
        {
            var responses = await Task.WhenAll(Enumerable.Range(0, 12).Select(index => (index % 3) switch
            {
                0 => app.Browser.PutAsJsonAsync("/api/preferences", preferences),
                1 => app.Browser.GetAsync("/api/bootstrap/launch"),
                _ => app.Browser.GetAsync("/api/history/summaries")
            }));
            foreach (var response in responses)
            {
                Assert.True(response.IsSuccessStatusCode, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
                response.Dispose();
            }
        }
    }
}
