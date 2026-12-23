using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Endpoints;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class TrackRirTests
{
    [Fact]
    public void Preferences_keep_rir_tracking_when_an_older_client_omits_it()
    {
        var user = new AppUser();
        Assert.True(user.TrackRir);

        new PreferencesInput("kg", "dark", TrackRir: false).ApplyTo(user);
        Assert.False(user.TrackRir);

        new PreferencesInput("lb", "light").ApplyTo(user);
        Assert.False(user.TrackRir);
        Assert.Equal("lb", user.Unit);

        new PreferencesInput("lb", "light", TrackRir: true).ApplyTo(user);
        Assert.True(user.TrackRir);
    }

    [Fact]
    public async Task A_missing_effort_target_is_mentioned_only_while_effort_is_tracked()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        await h.Seed(new SeedExercise("squat", "Squat", "Quads", "Barbell", null));
        var document = ProgramDocumentFixture.OneDay("""{"sourceName":"Squat","sets":[{"repMin":5,"repMax":5,"restSeconds":120},{"repMin":5,"repMax":5,"loadText":"80%"},{"repMin":5,"repMax":5,"rir":"1-2"}]}""");
        var tracked = await h.Documents().Check(document, default);
        Assert.True(tracked.Ready);
        // A printed percentage is a full prescription, and so is a reserve range.
        Assert.Contains(tracked.Notes, note => note.StartsWith("1 working set has no effort target", StringComparison.Ordinal));

        (await h.Db.Users.SingleAsync(row => row.Id == user.Id)).TrackRir = false;
        await h.Db.SaveChangesAsync();
        Assert.DoesNotContain((await h.Documents().Check(document, default)).Notes, note => note.Contains("effort", StringComparison.Ordinal));
    }

}
