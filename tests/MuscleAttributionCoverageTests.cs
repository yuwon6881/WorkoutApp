using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public class MuscleAttributionCoverageTests
{
    [Fact]
    public async Task Every_shipped_catalog_row_resolves_only_to_supported_regions()
    {
        var exercises = Json.Read<List<SeedExercise>>(await File.ReadAllTextAsync(CatalogLocation.Path()));

        Assert.NotEmpty(exercises);
        foreach (var exercise in exercises)
        {
            var credits = MuscleAttribution.For(exercise.Name, exercise.Muscle, exercise.SecondaryMuscles);
            Assert.True(credits.Count > 0, $"{exercise.Slug} ({exercise.Muscle}) produced no muscle attribution.");
            Assert.All(credits, credit =>
                Assert.Contains(credit.Region, MuscleRegions.All));
        }
    }
}
