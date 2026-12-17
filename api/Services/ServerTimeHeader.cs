using System.Globalization;

namespace Workout.Api.Services;

/// Stamps every API answer with when the request arrived and when its answer left, so a phone and a
/// watch can each measure how far their own clock is from this one. A shared rest is an absolute
/// deadline: without this, two clocks a second apart count it down a second apart.
public static class ServerTimeHeader
{
    public const string Name = "X-Workout-Time";

    public static IApplicationBuilder UseServerTimeHeader(this IApplicationBuilder app) => app.Use((http, next) =>
    {
        if (!http.Request.Path.StartsWithSegments("/api")) return next();
        var arrived = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        http.Response.OnStarting(() =>
        {
            http.Response.Headers[Name] = string.Create(CultureInfo.InvariantCulture,
                $"{arrived} {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}");
            return Task.CompletedTask;
        });
        return next();
    });
}
