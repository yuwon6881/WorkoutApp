using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OpenIddict.Abstractions;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class PersonalApiTokensTests
{
    [Fact]
    public async Task TokenIsReadOnly_IsolatedFromOtherAccounts_AndRevocable()
    {
        const string issuer = "https://fitness-account.test/";
        var file = Path.Combine(Path.GetTempPath(), $"personal-token-{Guid.NewGuid():N}.db");
        try
        {
            using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Development");
                builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Database:SqlitePath"] = file,
                    ["PublicOrigin"] = "https://localhost"
                }));
                // The session and personal-token paths have no live identity provider in this test.
                builder.ConfigureTestServices(services => services.AddOpenIddict().AddValidation(validation =>
                    validation.SetIssuer(new Uri(issuer)).SetConfiguration(new OpenIddictConfiguration { Issuer = new Uri(issuer) })));
            });
            var session = await SeedSession(factory, "alice");
            var otherSession = await SeedSession(factory, "bob");
            using var owner = Browser(factory, session);
            using var otherOwner = Browser(factory, otherSession);
            using var agent = factory.CreateClient();
            var spec = await agent.GetFromJsonAsync<JsonElement>("/api/personal-api/openapi.json");
            Assert.Equal("https://localhost", spec.GetProperty("servers")[0].GetProperty("url").GetString());
            // Every operation is a read except the tool gateway's run route, which is the one POST.
            const string toolRun = "/api/personal-api/tools/{name}";
            Assert.All(spec.GetProperty("paths").EnumerateObject(), route =>
                Assert.All(route.Value.EnumerateObject(), operation =>
                    Assert.Equal(route.Name == toolRun ? "post" : "get", operation.Name)));
            using var response = await owner.PostAsJsonAsync("/api/personal-api-tokens", new { name = "Muse", expiresInDays = 30 });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var token = await response.Content.ReadFromJsonAsync<JsonElement>();
            var secret = token.GetProperty("secret").GetString()!;
            agent.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", secret);
            // The gateway's behaviour is covered by PersonalApiToolGatewayTests; this loop walks the reads.
            foreach (var route in spec.GetProperty("paths").EnumerateObject().Where(p => p.Name != toolRun))
            {
                var operation = route.Value.GetProperty("get");
                var path = route.Name;
                var query = new List<string>();
                if (operation.TryGetProperty("parameters", out var parameters))
                {
                    foreach (var parameter in parameters.EnumerateArray().Where(p => p.GetProperty("required").GetBoolean()))
                    {
                        var name = parameter.GetProperty("name").GetString()!;
                        var value = name switch
                        {
                            "timeZone" => "UTC",
                            "from" or "start" => "2026-01-01",
                            "to" or "before" => "2026-01-02",
                            _ => Guid.Empty.ToString()
                        };
                        if (parameter.GetProperty("in").GetString() == "path")
                            path = path.Replace("{" + name + "}", value, StringComparison.Ordinal);
                        else
                            query.Add(name + "=" + value);
                    }
                }
                using var documented = await agent.GetAsync(path + (query.Count > 0 ? "?" + string.Join("&", query) : ""));
                Assert.True(documented.IsSuccessStatusCode ||
                    (route.Name.Contains('{') && documented.StatusCode == HttpStatusCode.NotFound),
                    path + " returned " + documented.StatusCode + ": " + await documented.Content.ReadAsStringAsync());
            }
            using var invalid = factory.CreateClient();
            invalid.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "wkt_pat_invalid");
            Assert.Equal(HttpStatusCode.Unauthorized, (await invalid.GetAsync("/api/personal-api-tokens")).StatusCode);
            const string read = "/api/programs";
            using var data = await agent.GetAsync(read);
            Assert.Equal(HttpStatusCode.OK, data.StatusCode);
            Assert.True(data.Headers.CacheControl?.NoStore);
            Assert.Equal(HttpStatusCode.Forbidden, (await agent.GetAsync("/api/personal-api-tokens")).StatusCode);
            agent.DefaultRequestHeaders.Add("Origin", "https://localhost");
            agent.DefaultRequestHeaders.Add("X-Workout-Request", "1");
            Assert.Equal(HttpStatusCode.Forbidden, (await agent.PostAsJsonAsync("/api/workouts", new { })).StatusCode);

            const string checkInRead = "/api/personal-api/training-check-ins?from=2026-01-01&to=2026-01-01";
            const string checkInWrite = "/api/training-check-ins/2026-01-01";
            var checkIn = new { sleepHours = 7.5m, soreness = 2, energy = 4 };
            Assert.Equal(HttpStatusCode.Forbidden, (await agent.PutAsJsonAsync(checkInWrite, checkIn)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await owner.PutAsJsonAsync(checkInWrite, checkIn with { energy = 6 })).StatusCode);
            using var checkInSaved = await owner.PutAsJsonAsync(checkInWrite, checkIn);
            Assert.Equal(HttpStatusCode.OK, checkInSaved.StatusCode);
            var revision = (await checkInSaved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("revision").GetGuid();
            var checkIns = await agent.GetFromJsonAsync<JsonElement>(checkInRead);
            Assert.Equal(7.5m, checkIns[0].GetProperty("sleepHours").GetDecimal());
            Assert.Equal(2, checkIns[0].GetProperty("soreness").GetInt32());
            Assert.Equal(4, checkIns[0].GetProperty("energy").GetInt32());
            Assert.Equal(0, (await otherOwner.GetFromJsonAsync<JsonElement>(checkInRead)).GetArrayLength());
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PutAsJsonAsync(checkInWrite, checkIn with { energy = 3 })).StatusCode);
            var deleteUrl = $"{checkInWrite}?revision={revision}";
            Assert.Equal(HttpStatusCode.Forbidden, (await agent.DeleteAsync(deleteUrl)).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync(deleteUrl)).StatusCode);
            Assert.Equal(0, (await agent.GetFromJsonAsync<JsonElement>(checkInRead)).GetArrayLength());
            var list = await owner.GetFromJsonAsync<JsonElement>("/api/personal-api-tokens");
            Assert.Equal(1, list.GetArrayLength());
            Assert.False(list[0].TryGetProperty("secret", out _));
            Assert.NotEqual(JsonValueKind.Null, list[0].GetProperty("lastUsedAt").ValueKind);

            const string management = "/api/personal-api-tokens";
            Assert.Equal(HttpStatusCode.BadRequest, (await owner.PostAsJsonAsync(management, new { name = "New", expiresInDays = 7 })).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync(management, new { name = "muse", expiresInDays = 30 })).StatusCode);
            var tokenId = token.GetProperty("id").GetGuid();
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDb>();
                db.CurrentUser = await db.Users.Where(x => x.DisplayName == "alice").Select(x => x.Id).SingleAsync();
                var now = DateTime.UtcNow;
                for (var index = 0; index < 19; index++)
                {
                    db.PersonalApiTokens.Add(new PersonalApiToken
                    {
                        Id = Guid.NewGuid(), UserId = db.CurrentUser.Value, Name = "Client " + index,
                        Hash = index.ToString(), CreatedAt = now
                    });
                }
                await db.SaveChangesAsync();
                Assert.Equal(HttpStatusCode.Conflict, (await owner.PostAsJsonAsync(management, new { name = "New", expiresInDays = 30 })).StatusCode);
                await db.PersonalApiTokens.Where(x => x.Id == tokenId)
                    .ExecuteUpdateAsync(update => update.SetProperty(x => x.ExpiresAt, now));
            }
            Assert.Equal(HttpStatusCode.Unauthorized, (await agent.GetAsync(read)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await agent.GetAsync(management)).StatusCode);

            var resource = management + "/" + tokenId;
            Assert.Equal(HttpStatusCode.NotFound, (await otherOwner.DeleteAsync(resource)).StatusCode);
            Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync(resource)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await agent.GetAsync(read)).StatusCode);
        }
        finally
        {
            using var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=" + file);
            Microsoft.Data.Sqlite.SqliteConnection.ClearPool(connection);
            File.Delete(file);
        }
    }

    private static async Task<string> SeedSession(WebApplicationFactory<Program> factory, string name)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var token = Guid.NewGuid().ToString("N");
        var user = new AppUser { Id = Guid.NewGuid(), DisplayName = name, IdentitySubject = Guid.NewGuid().ToString() };
        db.Users.Add(user);
        db.Sessions.Add(new AuthSession { UserId = user.Id, Hash = AuthService.Hash(token), Expires = DateTime.UtcNow.AddDays(1) });
        await db.SaveChangesAsync();
        return token;
    }

    private static HttpClient Browser(WebApplicationFactory<Program> factory, string token)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("Origin", "https://localhost");
        client.DefaultRequestHeaders.Add("X-Workout-Request", "1");
        client.DefaultRequestHeaders.Add("Cookie", $"{AuthService.Cookie}={token}");
        return client;
    }
}
