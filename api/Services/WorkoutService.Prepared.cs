using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record PreparedWorkoutView(SessionView Session, DateTime StartBy);
public sealed record PreparedWorkoutStartInput(DateTime StartedAt);

internal sealed record PreparedWorkoutSnapshot(WorkoutSession Session, List<SessionExercise> Exercises,
    List<CompletedSet> Sets, int TemplateRevision, Guid? RunId, int? Attempt);

public sealed partial class WorkoutService
{
    public async Task<PreparedWorkoutView> PrepareWorkout(Guid templateId, CancellationToken ct)
    {
        var context = await nutrition.Get(ct);
        var (program, next) = await programs.Launch(ct);
        if (program is null) next = await ProgramService.StandaloneNext(db, ct);
        Validation.Require(next?.Id == templateId && !await db.Workouts.AnyAsync(row => row.Active, ct),
            "This workout is no longer next.", 409);
        var template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(row => row.Id == templateId, ct);
        Validation.Require(template is { IsRestDay: false }, "That workout plan no longer exists.", 404);

        var gymId = await GymProfiles.ActiveId(db, ct);
        if (gymId is null)
        {
            await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
            gymId = await GymProfiles.EnsureActive(db, ct);
            await gate.Commit(ct);
        }
        var now = DateTime.UtcNow;
        var bodyWeight = ChooseBodyWeight(context.Context);
        var session = new WorkoutSession
        {
            UserId = db.CurrentUser!.Value,
            TemplateId = templateId,
            ProgramId = template!.ProgramId,
            ProgramNameSnapshot = program?.Name,
            GymProfileId = gymId,
            Name = template.Name,
            StartedAt = now,
            BodyWeightSnapshotJson = bodyWeight is null ? "" : Json.Write(bodyWeight),
            NutritionContextJson = context.Context is null ? "" : Json.Write(context.Context),
            NutritionContextRevision = context.Context?.Revision
        };
        await PlanSessionSets(session, template, context, bodyWeight, ct);
        var exercises = db.SessionExercises.Local.Where(row => row.SessionId == session.Id).OrderBy(row => row.Position).ToList();
        var exerciseIds = exercises.Select(row => row.Id).ToHashSet();
        var sets = db.Sets.Local.Where(row => exerciseIds.Contains(row.SessionExerciseId)).OrderBy(row => row.Position).ToList();
        session.StartPlanJson = Json.Write(exercises.Select(SessionStartPlan.Capture).ToList());
        // Building a view may rebuild the PR cache and save the context.
        foreach (var row in sets) db.Entry(row).State = EntityState.Detached;
        foreach (var row in exercises) db.Entry(row).State = EntityState.Detached;
        var views = await WorkoutViewBuilder.BuildViews(db, [session], exercises, sets, ct);
        var view = (await WithLoadGrids(views, ct))[session.Id];

        db.PreparedWorkouts.Add(new PreparedWorkout
        {
            UserId = session.UserId,
            Id = session.Id,
            ExpiresAt = now.AddDays(90),
            SnapshotJson = Json.Write(new PreparedWorkoutSnapshot(session, exercises, sets, template.Revision,
                program?.Progress?.RunId, program?.Progress?.CurrentAttempt))
        });
        await db.SaveChangesAsync(ct);
        return new PreparedWorkoutView(view, now.AddDays(7));
    }

    public async Task<SessionView> StartPreparedWorkout(Guid id, DateTime startedAt, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var existing = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id, ct);
        if (existing is not null) return await View(existing, ct);

        var prepared = await db.PreparedWorkouts.SingleOrDefaultAsync(row => row.Id == id, ct);
        Validation.Require(prepared is not null && prepared.ExpiresAt > DateTime.UtcNow,
            "This saved workout is too old to sync. Your log is still on this device.", 410);
        Validation.Require(!await db.Workouts.AnyAsync(row => row.Active, ct),
            "Another workout is open. Finish it on the device where it was started, then retry sync here.", 409);

        var snapshot = Json.Read<PreparedWorkoutSnapshot>(prepared!.SnapshotJson);
        var session = snapshot.Session;
        var now = DateTime.UtcNow;
        var start = startedAt.ToUniversalTime();
        Validation.Require(start >= session.StartedAt.AddMinutes(-5) && start <= now.AddMinutes(5) &&
            start <= session.StartedAt.AddDays(7).AddMinutes(5), "The saved workout start time is outside its available dates.");
        session.StartedAt = start;
        await AttachPreparedProgramDay(snapshot, ct);
        if (session.GymProfileId is not { } gym || !await db.GymProfiles.AnyAsync(row => row.Id == gym, ct))
            session.GymProfileId = await GymProfiles.EnsureActive(db, ct);
        db.Workouts.Add(session);
        db.SessionExercises.AddRange(snapshot.Exercises);
        db.Sets.AddRange(snapshot.Sets);
        db.PreparedWorkouts.Remove(prepared);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }

    private async Task AttachPreparedProgramDay(PreparedWorkoutSnapshot snapshot, CancellationToken ct)
    {
        var session = snapshot.Session;
        var template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(row => row.Id == session.TemplateId, ct);
        if (template is { IsRestDay: false } && template.Revision == snapshot.TemplateRevision && template.ProgramId == session.ProgramId)
        {
            if (session.ProgramId is null) return;
            var day = await (from state in db.ProgramDayProgresses.AsNoTracking()
                join run in db.ProgramRuns on state.RunId equals run.Id
                join program in db.Programs on state.ProgramId equals program.Id
                where state.TemplateId == template.Id && state.RunId == snapshot.RunId && state.Attempt == snapshot.Attempt &&
                    state.Status == ProgramDayStatus.Pending && program.Active && run.CompletedAt == null &&
                    run.CurrentWeek == state.Week && run.CurrentAttempt == state.Attempt
                select state.Id).SingleOrDefaultAsync(ct);
            if (day != Guid.Empty)
            {
                session.ProgramDayProgressId = day;
                return;
            }
        }
        // The log is valid even if this plan was edited, completed, reset or removed elsewhere.
        session.TemplateId = null;
        session.ProgramId = null;
        session.ProgramNameSnapshot = null;
    }
}
