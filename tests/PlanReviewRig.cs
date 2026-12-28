using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A program of one repeating day, and the steps of a workout that changes its plan and ends on the watch.
internal sealed record PlanReviewRig(Harness H, ProgramView Program, Dictionary<string, Guid> Ids) : IAsyncDisposable
{
    public ValueTask DisposeAsync() => H.DisposeAsync();

    internal static async Task<PlanReviewRig> Ready(int weeks = 3, Func<Dictionary<string, Guid>, int, List<TemplateExerciseInput>>? exercises = null,
        Func<int, string?>? repeatGroup = null)
    {
        var h = await Harness.Create();
        await h.SignIn();
        string[] slugs = ["bench", "machine", "pullover", "cable", "squat"];
        await h.Seed(slugs.Select(slug => new SeedExercise(slug, Name(slug), "Chest", "Barbell", null)).ToArray());
        var ids = new Dictionary<string, Guid>();
        foreach (var slug in slugs) ids[slug] = await h.ExerciseId(slug);
        exercises ??= (all, _) => [Row(all, "bench"), Row(all, "squat")];
        var program = await h.Programs.Create(new ProgramInput("Program", Enumerable.Range(1, weeks)
            .Select(week => new ProgramWorkoutInput(week, "Upper", null, null, exercises(ids, week), RepeatGroup: repeatGroup?.Invoke(week))).ToList()), true, null, default);
        return new(h, program, ids);
    }

    internal static string Name(string slug) => char.ToUpperInvariant(slug[0]) + slug[1..];

    internal static TemplateExerciseInput Row(Dictionary<string, Guid> ids, string slug, int sets = 2, string? role = null, int reps = 8)
        => Harness.Exercise(ids[slug], Name(slug), Enumerable.Range(0, sets).Select(_ => Harness.Set(reps, reps + 2)).ToArray()) with { RepeatRole = role };

    internal Guid Day(int week) => Program.Workouts.Single(day => day.Week == week).Id;

    internal Task<SessionView> Start(int week) => H.Workouts.Start(Day(week), null, default);

    internal Task<SessionView> Swap(SessionView session, int exercise, string slug) => H.Workouts.Swap(session.Id,
        new SessionSubstitutionInput(session.Exercises[exercise].Id, Ids[slug], Name(slug), session.Revision, null), default);

    /// Saves the workout with every set logged, apart from the exercises named as left alone.
    internal Task<SessionView> Log(SessionView session, params int[] unlogged)
        => Save(session, (exercise, index) => Input(exercise, exercise.Prescription, _ => !unlogged.Contains(index)));

    internal Task<SessionView> Save(SessionView session, Func<SessionExerciseView, int, SessionExerciseInput> change)
        => H.Workouts.Save(session.Id, new SessionInput(null, session.Exercises.Select(change).ToList(), session.Revision, null), default);

    internal static SessionExerciseInput Input(SessionExerciseView exercise, List<SetPrescription> prescription, Func<int, bool> done, string? group = null)
        => new(exercise.ExerciseId, exercise.Name, exercise.Note, prescription,
            prescription.Select((_, at) => new SetInput(60, 8, 8, done(at), Id: at < exercise.Sets.Count ? exercise.Sets[at].Id : null)).ToList(),
            SequenceGroup: group ?? exercise.SequenceGroup, Id: exercise.Id, SourceTemplateExerciseId: exercise.SourceTemplateExerciseId,
            SourceSlotKey: exercise.SourceSlotKey, RestSeconds: exercise.RestSeconds);

    internal Task<SessionView> FinishOnWatch(SessionView session, Guid? mutation = null)
        => H.Workouts.Finish(session.Id, session.Revision, default, mutationId: mutation ?? Guid.NewGuid(), finishedAt: DateTimeOffset.UtcNow, askLater: true);

    internal Task<SessionView> FinishOnPhone(SessionView session) => H.Workouts.Finish(session.Id, session.Revision, default);

    /// A whole workout that swaps one exercise and ends on the watch.
    internal async Task<SessionView> SwapOnWatch(int week, int exercise, string slug)
        => await FinishOnWatch(await Log(await Swap(await Start(week), exercise, slug)));

    internal Task<PlanReviewView?> Next() => H.Workouts.NextPlanReview(default);

    internal static FinishPlanUpdateInput Everything(FinishPlanPreview preview) => new("selected", preview.ChangesHash, preview.ProgramRevision,
        preview.DayRevisions, preview.Options!.ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList()));

    internal Task<PlanReviewAnswer> Accept(PlanReviewView review, Guid? mutation = null)
        => H.Workouts.AnswerPlanReview(review.Workout.Id, new(mutation ?? Guid.NewGuid(), Everything(review.Preview)), default);

    internal Task<PlanReviewAnswer> Close(Guid workout) => H.Workouts.AnswerPlanReview(workout, new(Guid.NewGuid()), default);

    internal Task<List<TemplateExercise>> Rows(int week) => H.Db.TemplateExercises.AsNoTracking()
        .Where(row => row.TemplateId == Day(week)).OrderBy(row => row.Position).ToListAsync();

    internal async Task<string[]> Names(int week) => (await Rows(week)).Select(row => row.SourceName).ToArray();

    internal Task<int> Waiting() => H.Db.WorkoutPlanReviews.CountAsync();

    /// Changes one day in the program editor, as the lifter would by hand.
    internal async Task Edit(int week, Func<TemplateExerciseInput, int, TemplateExerciseInput> change)
    {
        var program = await H.Programs.Get(Program.Id, default);
        await H.ProgramEditor.UpdateProgram(Program.Id, ProgramEditRig.With(program, days => ProgramEditRig.Replace(days, Day(week),
            day => day with { Exercises = day.Exercises.Select(change).ToList() })), default);
    }
}
