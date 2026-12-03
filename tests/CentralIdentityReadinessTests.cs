using System.Net;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class CentralIdentityReadinessTests
{
    [Fact]
    public async Task Concurrent_sign_ins_share_the_same_readiness_probe()
    {
        var calls = 0;
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var client = new HttpClient(new AsyncHandler(async () =>
        {
            Interlocked.Increment(ref calls);
            await release.Task;
            return new HttpResponseMessage(HttpStatusCode.OK);
        }));
        var readiness = new CentralIdentityReadiness(new ClientFactory(client));
        var first = readiness.Check("https://identity.test", default);
        var second = readiness.Check("https://identity.test", default);
        release.SetResult();

        Assert.True(await first);
        Assert.True(await second);
        Assert.True(await readiness.Check("https://identity.test", default));
        Assert.Equal(1, calls);
    }

    private sealed class AsyncHandler(Func<Task<HttpResponseMessage>> send) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) => send();
    }

    private sealed class ClientFactory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => client;
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests)]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    public async Task Waits_for_a_scaled_to_zero_identity_service(HttpStatusCode firstStatus)
    {
        var handler = new SequenceHandler(firstStatus, HttpStatusCode.OK);
        using var client = new HttpClient(handler);

        var ready = await CentralIdentityReadiness.WaitForReady(
            client, "https://fitness-account.example.invalid", CancellationToken.None);

        Assert.True(ready);
        Assert.Equal(2, handler.Requests);
        Assert.All(handler.Paths, path => Assert.Equal("/health", path));
    }

    [Fact]
    public async Task Does_not_redirect_to_an_unhealthy_identity_service()
    {
        var handler = new SequenceHandler(HttpStatusCode.Forbidden);
        using var client = new HttpClient(handler);

        var ready = await CentralIdentityReadiness.WaitForReady(
            client, "https://fitness-account.example.invalid", CancellationToken.None);

        Assert.False(ready);
        Assert.Equal(1, handler.Requests);
    }

    private sealed class SequenceHandler(params HttpStatusCode[] statuses) : HttpMessageHandler
    {
        public int Requests { get; private set; }
        public List<string> Paths { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Paths.Add(request.RequestUri!.AbsolutePath);
            var status = statuses[Math.Min(Requests++, statuses.Length - 1)];
            return Task.FromResult(new HttpResponseMessage(status));
        }
    }
}
