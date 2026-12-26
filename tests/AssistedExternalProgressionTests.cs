using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class AssistedExternalProgressionTests
{
    private static SetExposure Exposure(double? loadKg, int reps, string? rir = "2", int? repMin = 8, int? repMax = 12,
        string? targetRir = "2", int daysAgo = 7, string resistanceMode = ResistanceModes.External, Guid? sessionId = null)
        => new(sessionId ?? Guid.NewGuid(), DateTime.UtcNow.AddDays(-daysAgo), loadKg, reps, null,
            SystemLoadKg: null, ResistanceMode: resistanceMode, Rir: rir, RepMin: repMin, RepMax: repMax,
            TargetRir: targetRir, HasPrescription: true);

    private static SetPrescription Plan(int min = 8, int max = 12, string? rir = "2", string? loadText = null)
        => new(min, max, null, 90, null, loadText, null, Rir: rir);

    [Theory]
    [InlineData(2.5, 37.5)]
    [InlineData(5.0, 35.0)]
    public void Top_of_range_reduces_help_by_one_step_and_never_increases_it(double stepKg, double expectedKg)
    {
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(), [Exposure(40, 12)], ProgressionModes.Normal, new LoadOptions(stepKg), null, ResistanceModes.External);

        Assert.Equal(expectedKg, suggestion.SuggestedLoadKg);
        Assert.Equal(8, suggestion.SuggestedReps);
    }

    [Fact]
    public void Reducing_help_never_goes_below_zero()
    {
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(), [Exposure(2.5, 12)], ProgressionModes.Normal, new LoadOptions(5.0), null, ResistanceModes.External);

        Assert.Equal(0, suggestion.SuggestedLoadKg);
        Assert.Equal(8, suggestion.SuggestedReps);
    }

    [Fact]
    public void Repeated_hard_exposures_add_one_step_of_help()
    {
        var history = new[]
        {
            Exposure(40, 6, rir: "0", daysAgo: 3),
            Exposure(40, 6, rir: "0", daysAgo: 10)
        };
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(), history, ProgressionModes.Normal, new LoadOptions(2.5), null, ResistanceModes.External);

        Assert.Equal(42.5, suggestion.SuggestedLoadKg);
        Assert.Equal(8, suggestion.SuggestedReps);
    }

    [Fact]
    public void Layoff_adds_help_instead_of_reducing_it()
    {
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(), [Exposure(40, 10, daysAgo: 35)], ProgressionModes.Normal, new LoadOptions(2.5), null, ResistanceModes.External,
            now: DateTime.UtcNow);

        Assert.Equal(42.5, suggestion.SuggestedLoadKg);
        Assert.Equal(8, suggestion.SuggestedReps);
    }

    [Fact]
    public void Below_top_of_range_keeps_help_and_progresses_reps()
    {
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(), [Exposure(40, 9)], ProgressionModes.Normal, new LoadOptions(2.5), null, ResistanceModes.External);

        Assert.Equal(40, suggestion.SuggestedLoadKg);
        Assert.Equal(10, suggestion.SuggestedReps);
    }

    [Fact]
    public async Task Start_suggests_less_help_for_custom_external_assisted_machine_and_ignores_percent_1rm()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var custom = await new ExerciseService(h.Db).Create(new CustomExerciseInput(
            "Assisted Dip Machine", "Chest", "Machine", 5.0, LoadModels.External), default);

        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(custom.Id, custom.Name, Plan(), Plan())), null, 1, 0, default);
        var first = await h.Workouts.Start(template.Id, null, default);
        var ex1 = Assert.Single(first.Exercises);
        var saved1 = await h.Workouts.Save(first.Id, new SessionInput(null, [
            new SessionExerciseInput(ex1.ExerciseId, ex1.Name, ex1.Note, ex1.Prescription, [
                new SetInput(40, 12, 8, true, Id: ex1.Sets[0].Id),
                new SetInput(45, 12, 8, true, Id: ex1.Sets[1].Id)
            ], Id: ex1.Id)
        ], first.Revision, null), default);
        await h.Workouts.Finish(first.Id, saved1.Revision, default);

        var second = await h.Workouts.Start(template.Id, null, default);
        var ex2 = Assert.Single(second.Exercises);
        Assert.Equal(35, ex2.Sets[0].WeightKg);
        // A later set with more help (easier) must never be capped down to an earlier set's lower help.
        Assert.Equal(40, ex2.Sets[1].WeightKg);

        // Printed %1RM must never compute a 1RM or fill a percentage load for external assisted machines.
        var pctTemplate = await h.Templates.Create(Harness.Template("Pct",
            Harness.Exercise(custom.Id, custom.Name, Plan(loadText: "80% 1RM"))), null, 1, 0, default);
        var pctPreview = await h.Workouts.StartPreview(pctTemplate.Id, default);
        Assert.Null(Assert.Single(Assert.Single(pctPreview).Sets).WeightKg);
    }

    [Fact]
    public async Task Full_bodyweight_assisted_exercise_keeps_existing_bodyweight_progression()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        h.Db.IntegrationGrants.Add(new Workout.Api.Data.IntegrationGrant
        {
            UserId = h.Db.CurrentUser!.Value,
            Peer = "nutrition",
            Status = "active",
            CentralConnectionId = Guid.NewGuid(),
            CentralConnectionGeneration = 1
        });
        h.Db.NutritionContexts.Add(new Workout.Api.Data.NutritionContextCache
        {
            UserId = h.Db.CurrentUser!.Value,
            ContextJson = Json.Write(new NutritionTrainingContext(null, 1, "UTC", "maintain", false,
                null, null, null, 80, DateOnly.FromDateTime(DateTime.UtcNow), null, null, DateTime.UtcNow, true)),
            LastSuccessAt = DateTime.UtcNow
        });
        await h.Db.SaveChangesAsync();
        await h.Seed(new SeedExercise("assisted-pullup", "Assisted Pull-Up", "Back", "Machine", null, 5.0, LoadModels.FullBodyweight));
        var id = await h.ExerciseId("assisted-pullup");
        var template = await h.Templates.Create(Harness.Template("Pull",
            Harness.Exercise(id, "Assisted Pull-Up", Plan())), null, 1, 0, default);

        var first = await h.Workouts.Start(template.Id, null, default);
        var ex1 = Assert.Single(first.Exercises);
        var saved = await h.Workouts.Save(first.Id, new SessionInput(null, [
            new SessionExerciseInput(ex1.ExerciseId, ex1.Name, ex1.Note, ex1.Prescription, [
                new SetInput(30, 12, 8, true, ResistanceMode: ResistanceModes.Assistance, Id: ex1.Sets[0].Id)
            ], Id: ex1.Id)
        ], first.Revision, null), default);
        await h.Workouts.Finish(first.Id, saved.Revision, default);

        var second = await h.Workouts.Start(template.Id, null, default);
        var set = Assert.Single(Assert.Single(second.Exercises).Sets);
        Assert.Equal(ResistanceModes.Assistance, set.ResistanceMode);
        Assert.Equal(25, set.WeightKg);
    }

    [Theory]
    [InlineData(35, 12, 10, 15, 25)]
    [InlineData(15, 8, 5, 8, 15)]
    public void Prepare_prefers_less_help_from_a_different_range_for_external_assisted_machines(
        double latestHelpKg, int latestReps, int latestMin, int latestMax, double expectedKg)
    {
        var history = new[]
        {
            Exposure(latestHelpKg, latestReps, rir: "2", repMin: latestMin, repMax: latestMax, targetRir: "2", daysAgo: 2),
            Exposure(25, 10, rir: "2", repMin: 8, repMax: 12, targetRir: "2", daysAgo: 6)
        };
        var suggestion = AssistedExternalProgression.Suggest(
            Plan(8, 12, "2"), history, ProgressionModes.Normal, new LoadOptions(2.5), null, ResistanceModes.External);

        Assert.Equal(expectedKg, suggestion.SuggestedLoadKg);
    }

    [Fact]
    public async Task Follow_straight_load_reason_reads_moves_up_for_less_help_and_eases_off_for_more_help()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var custom = await new ExerciseService(h.Db).Create(new CustomExerciseInput(
            "Assisted Dip Machine", "Chest", "Machine", 5.0, LoadModels.External), default);
        var amrap = new SetPrescription(1, 1, null, 90, null, null, "To failure / AMRAP", Rir: "0", RepsText: "AMRAP");
        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(custom.Id, custom.Name, Plan(), amrap)), null, 1, 0, default);

        async Task LogTwo(Guid tplId, double w, int r1, int r2, double rpe1 = 8, string resistanceMode = ResistanceModes.External)
        {
            var s = await h.Workouts.Start(tplId, null, default);
            var ex = Assert.Single(s.Exercises);
            var saved = await h.Workouts.Save(s.Id, new SessionInput(null, [
                new SessionExerciseInput(ex.ExerciseId, ex.Name, ex.Note, ex.Prescription, [
                    new SetInput(w, r1, rpe1, true, ResistanceMode: resistanceMode, Id: ex.Sets[0].Id),
                    new SetInput(w, r2, 10, true, ResistanceMode: resistanceMode, Id: ex.Sets[1].Id)
                ], Id: ex.Id)
            ], s.Revision, null), default);
            await h.Workouts.Finish(s.Id, saved.Revision, default);
        }

        // External assisted: less help (40 -> 35) moves up.
        await LogTwo(template.Id, 40, 12, 15);
        var extUpSession = await h.Workouts.Start(template.Id, null, default);
        var extUp = Assert.Single(extUpSession.Exercises).Sets[1];
        Assert.Equal(35, extUp.WeightKg);
        Assert.EndsWith("Moves up with the straight sets before it.", extUp.Suggestion!.Reason);
        await h.Workouts.Discard(extUpSession.Id, default);

        // External assisted: two hard exposures add help (35 -> 40) -> eases off.
        await LogTwo(template.Id, 35, 6, 6, rpe1: 10);
        await LogTwo(template.Id, 35, 6, 6, rpe1: 10);
        var extDownSession = await h.Workouts.Start(template.Id, null, default);
        var extDown = Assert.Single(extDownSession.Exercises).Sets[1];
        Assert.Equal(40, extDown.WeightKg);
        Assert.EndsWith("Eases off with the straight sets before it.", extDown.Suggestion!.Reason);
        await h.Workouts.Discard(extDownSession.Id, default);

        // Full-bodyweight assisted: same wording rules.
        h.Db.IntegrationGrants.Add(new Workout.Api.Data.IntegrationGrant
        {
            UserId = h.Db.CurrentUser!.Value, Peer = "nutrition", Status = "active",
            CentralConnectionId = Guid.NewGuid(), CentralConnectionGeneration = 1
        });
        h.Db.NutritionContexts.Add(new Workout.Api.Data.NutritionContextCache
        {
            UserId = h.Db.CurrentUser.Value,
            ContextJson = Json.Write(new NutritionTrainingContext(null, 1, "UTC", "maintain", false,
                null, null, null, 80, DateOnly.FromDateTime(DateTime.UtcNow), null, null, DateTime.UtcNow, true)),
            LastSuccessAt = DateTime.UtcNow
        });
        await h.Db.SaveChangesAsync();
        await h.Seed(new SeedExercise("assisted-pullup-reason", "Assisted Pull-Up", "Back", "Machine", null, 5.0, LoadModels.FullBodyweight));
        var bwId = await h.ExerciseId("assisted-pullup-reason");
        var bwTemplate = await h.Templates.Create(Harness.Template("Pull",
            Harness.Exercise(bwId, "Assisted Pull-Up", Plan(), amrap)), null, 1, 0, default);

        await LogTwo(bwTemplate.Id, 30, 12, 15, resistanceMode: ResistanceModes.Assistance);
        var bwUpSession = await h.Workouts.Start(bwTemplate.Id, null, default);
        var bwUp = Assert.Single(bwUpSession.Exercises).Sets[1];
        Assert.Equal(25, bwUp.WeightKg);
        Assert.EndsWith("Moves up with the straight sets before it.", bwUp.Suggestion!.Reason);
        await h.Workouts.Discard(bwUpSession.Id, default);

        await LogTwo(bwTemplate.Id, 25, 6, 6, rpe1: 10, resistanceMode: ResistanceModes.Assistance);
        await LogTwo(bwTemplate.Id, 25, 6, 6, rpe1: 10, resistanceMode: ResistanceModes.Assistance);
        var bwDownSession = await h.Workouts.Start(bwTemplate.Id, null, default);
        var bwDown = Assert.Single(bwDownSession.Exercises).Sets[1];
        Assert.Equal(35, bwDown.WeightKg);
        Assert.EndsWith("Eases off with the straight sets before it.", bwDown.Suggestion!.Reason);
        await h.Workouts.Discard(bwDownSession.Id, default);
    }
}
