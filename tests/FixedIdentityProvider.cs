using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using OpenIddict.Abstractions;

namespace Workout.Tests;

public static class FixedIdentityProvider
{
    private static readonly Uri Issuer = new("https://fitness-account.test/");

    /// Token validation looks the identity provider up on the first request that carries a bearer token.
    /// These tests run without one, and a lookup that cannot succeed is retried for about fifteen seconds.
    public static void UseFixedIdentityProvider(this IWebHostBuilder builder)
        => builder.ConfigureTestServices(services => services.AddOpenIddict().AddValidation(validation =>
            validation.SetIssuer(Issuer).SetConfiguration(new OpenIddictConfiguration { Issuer = Issuer })));
}
