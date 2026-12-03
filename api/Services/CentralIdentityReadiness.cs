using System.Net;

namespace Workout.Api.Services;

internal sealed class CentralIdentityReadiness(IHttpClientFactory clients)
{
    private readonly object gate = new();
    private string? target;
    private Task<(bool Ready, DateTimeOffset ExpiresAt)>? cached;

    internal async Task<bool> Check(string authority, CancellationToken ct)
    {
        Task<(bool Ready, DateTimeOffset ExpiresAt)> probe;
        lock (gate)
        {
            if (authority != target || cached is null || cached.IsFaulted || cached.IsCanceled ||
                cached.IsCompletedSuccessfully && cached.Result.ExpiresAt <= DateTimeOffset.UtcNow)
            {
                target = authority;
                cached = Probe(authority);
            }
            probe = cached;
        }
        return (await probe.WaitAsync(ct)).Ready;
    }

    async Task<(bool Ready, DateTimeOffset ExpiresAt)> Probe(string authority)
    {
        using var client = clients.CreateClient("fitness-account");
        var ready = await WaitForReady(client, authority, CancellationToken.None);
        return (ready, DateTimeOffset.UtcNow.AddSeconds(ready ? 20 : 2));
    }

    // A direct browser redirect cannot recover when Cloud Run rejects the first cold request.
    // Probe the public health route until an instance is serving, then issue the OIDC redirect.
    internal static async Task<bool> WaitForReady(HttpClient client, string authority, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(25));
        var healthUrl = $"{authority.TrimEnd('/')}/health";

        for (var attempt = 0; attempt < 10; attempt++)
        {
            try
            {
                using var response = await client.GetAsync(healthUrl, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                if (response.StatusCode == HttpStatusCode.OK) return true;
                if (response.StatusCode is not (HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout or
                    HttpStatusCode.InternalServerError or HttpStatusCode.BadGateway or
                    HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout))
                    return false;
            }
            catch (HttpRequestException) { }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                if (deadline.IsCancellationRequested) return false;
            }

            if (attempt == 9) break;
            var delay = TimeSpan.FromMilliseconds(Math.Min(250 * (1 << attempt), 3000));
            try { await Task.Delay(delay, deadline.Token); }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return false; }
        }

        ct.ThrowIfCancellationRequested();
        return false;
    }
}
