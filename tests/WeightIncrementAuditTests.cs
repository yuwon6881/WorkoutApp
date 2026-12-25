using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Workout.Api.Services.AI.Tools;
using Xunit;

namespace Workout.Tests;

public sealed class WeightIncrementAuditTests
{
    [Fact]
    public void LoadOptions_AtMost_tolerates_gram_rounded_pound_weights_and_tiny_steps()
    {
        var step5Lb = 5.0 / UnitStepConversion.PoundsPerKg;
        var loads = new LoadOptions(step5Lb);
        Assert.Equal(100.0, loads.AtMost(45.359) * UnitStepConversion.PoundsPerKg, 2);

        var list = new LoadOptions(0, AvailableLoadsKg: [95.0 / UnitStepConversion.PoundsPerKg, 100.0 / UnitStepConversion.PoundsPerKg, 105.0 / UnitStepConversion.PoundsPerKg]);
        Assert.Equal(100.0, list.AtMost(45.359) * UnitStepConversion.PoundsPerKg, 2);

        var micro = new LoadOptions(0.001);
        Assert.Equal(1.001, micro.Next(1.0005), 4);
        Assert.Equal(1.000, micro.Previous(1.0005), 4);
    }

    [Fact]
    public void UnitStepConversion_does_not_map_7_5_lb_to_4_kg_outside_kettlebells()
    {
        var step75 = 7.5 / UnitStepConversion.PoundsPerKg;
        Assert.Equal(2.5, UnitStepConversion.ConvertLbToKgStep(step75, "Barbell"), 6);
        Assert.Equal(2.5, UnitStepConversion.ConvertLbToKgStep(step75, "Machine"), 6);
        Assert.Equal(4.0, UnitStepConversion.ConvertLbToKgStep(5.0 / UnitStepConversion.PoundsPerKg, "Kettlebell"), 6);
        Assert.Equal(4.0, UnitStepConversion.ConvertLbToKgStep(10.0 / UnitStepConversion.PoundsPerKg, "Kettlebell"), 6);
    }

    [Fact]
    public void LoadRuleValidation_deduplicates_weights_within_half_a_gram()
    {
        Assert.Throws<DomainException>(() => LoadRuleValidation.Weights([20, 20.0004]));
        Assert.Equal([20, 20.001], LoadRuleValidation.Weights([20, 20.001]));
    }

    [Fact]
    public async Task Timed_assistance_hold_below_list_minimum_picks_smallest_weight()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("hang", "Assisted Dead Hang", "Grip", "Machine", null, 1,
            LoadModel: LoadModels.FullBodyweight, TrackingMode: TrackingModes.Duration));
        var hang = await h.ExerciseId("hang");
        var template = await h.Templates.Create(Harness.Template("Hang",
            Harness.Exercise(hang, "Assisted Dead Hang", Harness.Set(30, 30))), null, 1, 0, default);
        var first = await h.Workouts.Start(template.Id, null, default);
        var exercise = first.Exercises.Single();
        await h.Workouts.Save(first.Id, new SessionInput(null,
            [new SessionExerciseInput(hang, "Assisted Dead Hang", null, exercise.Prescription,
                [new SetInput(5, null, null, true, ResistanceMode: ResistanceModes.Assistance, Id: exercise.Sets[0].Id, DurationSeconds: 30)],
                LoadModel: LoadModels.FullBodyweight, Id: exercise.Id)], first.Revision, null), default);
        await h.Workouts.Finish(first.Id, null, default);

        await new ExerciseLoadSettingsService(h.Db).Save(hang, new(null, [10, 20, 30], 0), default);
        var started = await h.Workouts.Start(template.Id, null, default);
        Assert.Equal(10, started.Exercises.Single().Sets[0].WeightKg);
    }

    [Fact]
    public async Task Custom_exercise_explicit_step_matching_app_default_is_saved_as_own_rule()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var exercises = new ExerciseService(h.Db);
        var created = await exercises.Create(new CustomExerciseInput("DB Curl", "Biceps", "Dumbbell", LoadStepKg: 2), default);
        var repsOnly = await exercises.Create(new CustomExerciseInput("Barbell Stretch", "Core", "Barbell", LoadModel: LoadModels.RepsOnly), default);
        await new LoadSettingsService(h.Db, h.Catalog).SaveEquipment(EquipmentGroups.Dumbbell, new(2.5, null, 0), default);

        var catalog = (await h.Catalog.All(default)).ToDictionary(x => x.Id);
        Assert.Equal((2.0, LoadSources.Exercise), (catalog[created.Id].LoadStepKg, catalog[created.Id].LoadSource));
        Assert.Equal(0, repsOnly.LoadStepKg);
    }

    [Fact]
    public async Task Exercise_insight_returns_resolved_active_gym_load_step()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("row", "Cable Row", "Back", "Cable", null, 2.5));
        var row = await h.ExerciseId("row");
        await new ExerciseLoadSettingsService(h.Db).Save(row, new(1.25, null, 0), default);

        var insight = await new ExerciseService(h.Db).Insight(row, "all", 1, 10, default, "UTC");
        Assert.Equal(1.25, insight.LoadStepKg);
    }

    [Fact]
    public async Task Prepared_workout_keeps_its_own_gym_load_grid_after_active_gym_switches()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("row", "Cable Row", "Back", "Cable", null, 2.5));
        var row = await h.ExerciseId("row");
        var gyms = new GymProfileService(h.Db);
        var home = (await gyms.Get(default)).ActiveId;
        await new LoadSettingsService(h.Db, h.Catalog).SaveEquipment(EquipmentGroups.Cable, new(1.5, null, 0), default, home);
        var template = await h.Templates.Create(Harness.Template("Pull", Harness.Exercise(row, "Cable Row", Harness.Set(8, 12))), null, 1, 0, default);

        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var hotelId = (await gyms.Create(new GymProfileCreateInput("Hotel"), default)).Profiles.Single(x => x.Name == "Hotel").Id;
        await new LoadSettingsService(h.Db, h.Catalog).SaveEquipment(EquipmentGroups.Cable, new(5, null, 0), default, hotelId);
        await gyms.Activate(hotelId, default);

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        Assert.Equal(1.5, started.Exercises.Single().LoadStepKg);
    }

    /// The weight dialog inside a workout reads and saves the rule the workout is logged with, whatever
    /// gym was chosen since, and the chosen gym is back once the workout closes.
    [Fact]
    public async Task An_open_workout_edits_the_weights_of_its_own_gym()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("row", "Cable Row", "Back", "Cable", null, 2.5));
        var row = await h.ExerciseId("row");
        var gyms = new GymProfileService(h.Db);
        var settings = new ExerciseLoadSettingsService(h.Db);
        var home = (await gyms.Get(default)).ActiveId;
        var template = await h.Templates.Create(Harness.Template("Pull", Harness.Exercise(row, "Cable Row", Harness.Set(8, 12))), null, 1, 0, default);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var hotel = (await gyms.Create(new GymProfileCreateInput("Hotel"), default)).Profiles.Single(x => x.Name == "Hotel").Id;
        await gyms.Activate(hotel, default);
        await settings.Save(row, new(5, null, 0, GymProfileId: hotel), default);

        var session = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        var read = await settings.Get(row, default);
        Assert.Equal((home, 2.5), (read.GymProfileId, read.LoadStepKg));
        Assert.Equal(home, (await GymProfiles.Launch(h.Db, default))!.Active.Id);
        await settings.Save(row, new(1.25, null, read.Revision, GymProfileId: read.GymProfileId), default);
        Assert.Equal(1.25, (await h.Workouts.Get(session.Id, default)).Exercises.Single().LoadStepKg);
        foreach (var gym in new[] { home, hotel })
            Assert.Equal(409, (await Assert.ThrowsAsync<DomainException>(() => gyms.Delete(gym, default))).Status);

        await h.Workouts.Discard(session.Id, default);
        read = await settings.Get(row, default);
        Assert.Equal((hotel, 5), (read.GymProfileId, read.LoadStepKg));
        Assert.Equal(hotel, (await gyms.Get(default)).ActiveId);
    }

    [Fact]
    public async Task Ai_workout_tools_and_google_health_summary_match_account_unit_and_precision()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        user.Unit = WeightUnits.Kg;
        await h.Db.SaveChangesAsync();
        await h.Seed(new SeedExercise("curl", "Curl", "Biceps", "Dumbbell", null, 2));
        var curl = await h.ExerciseId("curl");
        var template = await h.Templates.Create(Harness.Template("Arms", Harness.Exercise(curl, "Curl", Harness.Set(10, 12))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var ex = session.Exercises.Single();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(curl, "Curl", null, ex.Prescription,
                [new SetInput(1.25, 10, 8, true, Id: ex.Sets[0].Id)], Id: ex.Id)], session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);

        var ctx = new AiToolContext("kg", DateOnly.FromDateTime(DateTime.UtcNow));
        var detail = JsonSerializer.SerializeToElement((await new GetWorkoutDetailTool(h.Db).ExecuteAsync(
            AiToolArgs.Parse(JsonSerializer.Serialize(new { workoutId = session.Id.ToString() })), ctx, default)).Data, Json.Options);
        Assert.Equal(1.25, detail.GetProperty("exercises")[0].GetProperty("sets")[0].GetProperty("weight").GetDouble());

        var history = JsonSerializer.SerializeToElement((await new GetWorkoutHistoryTool(h.Db).ExecuteAsync(
            AiToolArgs.Parse("{\"limit\": 5}"), ctx, default)).Data);
        Assert.Equal(1.25, history.GetProperty("workouts")[0].GetProperty("exercises")[0].GetProperty("topSet").GetProperty("weight").GetDouble());

        var trackedUser = await h.Db.Users.SingleAsync(u => u.Id == user.Id);
        trackedUser.Unit = WeightUnits.Lb;
        await h.Db.SaveChangesAsync();
        var summary = await new GoogleHealthWorkoutSummaryService(h.Db).BuildSummaryNotesAsync(session.Id, default);
        Assert.Contains("lb", summary);
        Assert.DoesNotContain("kg", summary);
    }
}
