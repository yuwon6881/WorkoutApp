using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

public sealed record ProgramLaunchView(Guid Id, string Name, int Weeks, bool Active, int Revision, Guid? SourceImportId,
    Guid? NextTemplateId, string LifecycleStatus, DateTime? CompletedAt, ProgramProgressView? Progress = null);
public sealed record NextWorkoutView(Guid Id, string Name, string Focus, int Week, int Position, int ExerciseCount);

public sealed partial class ProgramService
{
    /// The workout the app offers to start: the active program's next pending day, or without a program
    /// the workout in the active slot or the first saved one.
    public async Task<(ProgramLaunchView? Program, NextWorkoutView? Next)> UpNext(CancellationToken ct)
    {
        var (program, next) = await Launch(ct);
        return program is null ? (null, await StandaloneNext(db, ct)) : (program, next);
    }

    public static async Task<NextWorkoutView?> StandaloneNext(AppDb db, CancellationToken ct)
    {
        var candidate = await db.Templates.AsNoTracking()
            .Where(day => day.ProgramId == null)
            .OrderByDescending(day => day.Active)
            .ThenBy(day => day.Position)
            .ThenBy(day => day.Id)
            .Select(day => new
            {
                day.Id,
                day.Name,
                day.Focus,
                day.Week,
                day.Position,
                day.Active,
                day.ActiveCompletedAt,
                ExerciseCount = db.TemplateExercises.Count(exercise => exercise.TemplateId == day.Id)
            })
            .FirstOrDefaultAsync(ct);

        if (candidate is null) return null;
        if (candidate.Active && candidate.ActiveCompletedAt is not null) return null;

        return new NextWorkoutView(
            candidate.Id,
            candidate.Name,
            candidate.Focus,
            candidate.Week,
            candidate.Position,
            candidate.ExerciseCount);
    }

    public async Task<(ProgramLaunchView? Program, NextWorkoutView? Next)> Launch(CancellationToken ct)
    {
        var program = await db.Programs.AsNoTracking().Where(row => row.Active).OrderByDescending(row => row.Created).FirstOrDefaultAsync(ct);
        if (program is null) return (null, null);
        var week = await CurrentWeek(db, program.Id, ct);
        // Opening the app only reads. The account's lock is taken just for a program whose saved week has to be
        // put right first: one from before runs existed, a day without its status, or a week with no day left.
        if (week.NeedsRepair)
        {
            await lifecycle.EnsureActiveRun(program.Id, ct);
            program = await db.Programs.AsNoTracking().SingleAsync(row => row.Id == program.Id, ct);
            if (!program.Active) return (null, null);
            week = await CurrentWeek(db, program.Id, ct);
        }
        NextWorkoutView? next = null;
        ProgramProgressView? progress = null;
        if (week.Run is { CompletedAt: null } run)
        {
            progress = CreateProgressView(run, week.Days, week.Statuses, await FinishedSessions(week.Statuses, ct));
            if (week.Next is { } day)
                next = new NextWorkoutView(day.Id, day.Name, day.Focus, day.Week, day.Position, week.NextExerciseCount);
        }
        var summary = new ProgramLaunchView(program.Id, program.Name, program.Weeks, program.Active, program.Revision,
            program.SourceImportId, next?.Id, program.LifecycleStatus, program.CompletedAt, progress);
        return (summary, next);
    }

    /// The newest run's current week as it is saved: its days in order, what became of each, and the day the app offers
    /// next. It only reads, so the assistant can ask on every turn without taking the account's lock.
    internal static async Task<ProgramWeekState> CurrentWeek(AppDb db, Guid programId, CancellationToken ct)
    {
        var run = await db.ProgramRuns.AsNoTracking().Where(row => row.ProgramId == programId)
            .OrderByDescending(row => row.Number).FirstOrDefaultAsync(ct);
        var week = run?.CurrentWeek ?? 1;
        var rows = await db.Templates.AsNoTracking().Where(day => day.ProgramId == programId && day.Week == week)
            .OrderBy(day => day.Position).ThenBy(day => day.Id)
            .Select(day => new { Day = day, Exercises = db.TemplateExercises.Count(exercise => exercise.TemplateId == day.Id) })
            .ToListAsync(ct);
        var days = rows.Select(row => row.Day).ToList();
        var statuses = run is null ? [] : await db.ProgramDayProgresses.AsNoTracking()
            .Where(state => state.RunId == run.Id && state.Attempt == run.CurrentAttempt && state.Week == run.CurrentWeek)
            .ToListAsync(ct);
        var next = run is not { CompletedAt: null } ? null : days.FirstOrDefault(day => !day.IsRestDay &&
            statuses.Any(state => state.TemplateId == day.Id && state.Status == ProgramDayStatus.Pending));
        return new ProgramWeekState(run, week, days, statuses, next, rows.FirstOrDefault(row => row.Day == next)?.Exercises ?? 0);
    }
}

internal sealed record ProgramWeekState(ProgramRun? Run, int Week, List<WorkoutTemplate> Days, List<ProgramDayProgress> Statuses,
    WorkoutTemplate? Next, int NextExerciseCount)
{
    /// What EnsureActiveRun would change: no run yet, a day added without a status, or every day passed already.
    public bool NeedsRepair => Run is null || Run.CompletedAt is null && Days.Count > 0 &&
        (Days.Any(day => Statuses.All(state => state.TemplateId != day.Id)) ||
         Days.All(day => Statuses.Any(state => state.TemplateId == day.Id && ProgramDayStatus.IsPassed(state.Status))));
}
