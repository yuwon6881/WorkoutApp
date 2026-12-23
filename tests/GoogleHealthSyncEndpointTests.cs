using System.Net;
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Workout.Api.Data;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class GoogleHealthSyncEndpointTests
{
    private const string Audience = "https://workout.example.test";
    private const string Scheduler = "workout-internal@project.iam.gserviceaccount.com";
    private const string SchedulerToken = "scheduler-token";

    [Theory]
    [InlineData(null)]
    [InlineData("wrong-token")]
    public async Task Background_sync_rejects_callers_without_the_scheduler_identity(string? bearer)
    {
        using var response = await Post(bearer);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Background_sync_runs_for_the_scheduler_identity()
    {
        using var response = await Post(SchedulerToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static async Task<HttpResponseMessage> Post(string? bearer)
    {
        var tempDb = Path.Combine(Path.GetTempPath(), $"workout-test-{Guid.NewGuid():N}.db");
        try
        {
            using var factory = new TestAppFactory(tempDb);
            using (var scope = factory.Services.CreateScope())
                await scope.ServiceProvider.GetRequiredService<AppDb>().Database.EnsureCreatedAsync();
            var client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            using var request = new HttpRequestMessage(HttpMethod.Post, "/internal/google-health-workout-sync");
            if (bearer is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
            return await client.SendAsync(request);
        }
        finally
        {
            try { File.Delete(tempDb); } catch { }
        }
    }

    private sealed class TestAppFactory(string dbPath) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.UseFixedIdentityProvider();
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Database:SqlitePath"] = dbPath,
                ["PublicOrigin"] = "https://localhost",
                ["Maintenance:Audience"] = Audience,
                ["Maintenance:AllowedCallers"] = Scheduler
            }));
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IMaintenanceTokenVerifier>();
                services.AddSingleton<IMaintenanceTokenVerifier, FakeVerifier>();
            });
        }
    }

    private sealed class FakeVerifier : IMaintenanceTokenVerifier
    {
        public Task<string?> VerifiedEmail(string token, string audience, CancellationToken ct) =>
            Task.FromResult<string?>(audience == Audience && token == SchedulerToken ? Scheduler : null);
    }
}
