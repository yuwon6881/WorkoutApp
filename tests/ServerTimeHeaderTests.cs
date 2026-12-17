using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public class ServerTimeHeaderTests
{
    [Fact]
    public async Task Api_answers_carry_when_the_request_arrived_and_left_even_unmodified()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        await using var app = builder.Build();
        app.UseServerTimeHeader();
        app.MapGet("/api/slow", async () => { await Task.Delay(30); return Results.StatusCode(304); });
        app.MapGet("/page", () => "page");
        await app.StartAsync();
        var client = app.GetTestClient();

        var before = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var response = await client.GetAsync("/api/slow");
        var after = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var times = response.Headers.GetValues(ServerTimeHeader.Name).Single().Split(' ').Select(long.Parse).ToArray();

        Assert.InRange(times[0], before, after);
        Assert.InRange(times[1] - times[0], 15, after - before);
        Assert.False((await client.GetAsync("/page")).Headers.Contains(ServerTimeHeader.Name));
    }
}
