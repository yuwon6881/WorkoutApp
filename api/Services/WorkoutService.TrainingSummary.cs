using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
namespace Workout.Api.Services;
public sealed partial class WorkoutService
{
    public async Task<List<WorkoutTrainingSummary>> TrainingSummary(DateOnly? from, DateOnly? to, string? timeZone, CancellationToken ct)
    {
        var zone = string.IsNullOrWhiteSpace(timeZone) ? TimeZoneInfo.Utc : SafeZone(timeZone.Trim());
        var todayLocal = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));
        var start = from ?? todayLocal.AddDays(-30);
        var end = to ?? todayLocal;
        Validation.Require(start <= end && end.DayNumber - start.DayNumber <= 366, "Choose a date range of one year or less.");

        var trackEffort = await db.Users.Where(u => u.Id == db.CurrentUser).Select(u => u.TrackRir).SingleAsync(ct);
        var startUtc = start.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc).AddDays(-1);
        var endUtc = end.AddDays(2).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        var program = await db.Programs.AsNoTracking()
            .Where(p => p.Active && p.LifecycleStatus == ProgramLifecycle.Active)
            .Select(p => new { p.Id }).FirstOrDefaultAsync(ct);
        ProgramRun? run = null;
        List<WorkoutTemplate> weekTemplates = [];
        Dictionary<Guid, ProgramDayProgress> dayProgressByTemplate = [];
        if (program is not null)
        {
            run = await db.ProgramRuns.AsNoTracking().Where(r => r.ProgramId == program.Id)
                .OrderByDescending(r => r.Number).FirstOrDefaultAsync(ct);
            if (run is not null && run.CompletedAt is null)
            {
                weekTemplates = await db.Templates.AsNoTracking()
                    .Where(t => t.ProgramId == program.Id && t.Week == run.CurrentWeek && !t.IsRestDay)
                    .OrderBy(t => t.Position).ToListAsync(ct);
                dayProgressByTemplate = (await db.ProgramDayProgresses.AsNoTracking()
                    .Where(d => d.RunId == run.Id && d.Week == run.CurrentWeek && d.Attempt == run.CurrentAttempt)
                    .ToListAsync(ct)).ToDictionary(d => d.TemplateId);
            }
        }
        var weekTemplateIds = weekTemplates.Select(t => t.Id).ToHashSet();
        // A week template is reused by every run and every reset attempt of that week, so only a session
        // tied to this attempt's progress row (or one still open) fills its slot; older ones stay plain history.
        var weekProgressIds = dayProgressByTemplate.Values.Select(d => d.Id).ToList();

        var rows = await db.Workouts.AsNoTracking().Where(w =>
            (w.FinishedAt != null && w.FinishedAt >= startUtc && w.FinishedAt < endUtc) ||
            ((w.Active || w.FinishedAt != null) && w.StartedAt >= startUtc && w.StartedAt < endUtc) ||
            (w.ProgramDayProgressId != null && weekProgressIds.Contains(w.ProgramDayProgressId.Value)) ||
            (w.Active && w.TemplateId != null && weekTemplateIds.Contains(w.TemplateId.Value)))
            .OrderBy(w => w.StartedAt).Select(w => new { w.Id, w.Name, w.StartedAt, w.FinishedAt, w.Active, w.TemplateId, w.ProgramId, w.ProgramDayProgressId }).ToListAsync(ct);

        var sessionIds = rows.Select(session => session.Id).ToList();
        var exercises = await db.SessionExercises.AsNoTracking().Where(exercise => sessionIds.Contains(exercise.SessionId))
            .Select(exercise => new SessionExercise { Id = exercise.Id, SessionId = exercise.SessionId, ExerciseId = exercise.ExerciseId, NameSnapshot = exercise.NameSnapshot, LoadModel = exercise.LoadModel }).ToListAsync(ct);
        var exerciseIdsForSets = exercises.Select(exercise => exercise.Id).ToList();
        var allSets = await db.Sets.AsNoTracking().Where(set => exerciseIdsForSets.Contains(set.SessionExerciseId) && set.Done && !set.Warmup)
            .Select(set => new CompletedSet { SessionExerciseId = set.SessionExerciseId, Done = set.Done, Warmup = set.Warmup,
                WeightKg = set.WeightKg, SystemLoadKg = set.SystemLoadKg, Reps = set.Reps, Rpe = set.Rpe, Rir = set.Rir, DurationSeconds = set.DurationSeconds }).ToListAsync(ct);
        var bySession = exercises.ToLookup(exercise => exercise.SessionId);
        var byExercise = allSets.ToLookup(set => set.SessionExerciseId);
        var muscleIds = exercises.Where(e => e.ExerciseId is not null)
            .Select(e => e.ExerciseId!.Value).Distinct().ToList();
        var musclesById = await catalog.MusclesFor(muscleIds, ct);
        var result = new List<WorkoutTrainingSummary>();
        var weekTemplateMap = weekTemplates.ToDictionary(t => t.Id);
        var matchedTemplateIds = new HashSet<Guid>();

        foreach (var session in rows)
        {
            var localDateTime = TimeZoneInfo.ConvertTimeFromUtc(session.StartedAt, zone);
            var actualDate = DateOnly.FromDateTime(localDateTime);
            var completionDate = session.FinishedAt is { } finished
                ? DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(finished, zone)) : (DateOnly?)null;
            var weekTemplate = session.TemplateId is not null && (session.Active || (session.ProgramDayProgressId is { } dayId && weekProgressIds.Contains(dayId)))
                ? weekTemplateMap.GetValueOrDefault(session.TemplateId.Value) : null;
            var isWeekTemplate = weekTemplate is not null;
            if (!isWeekTemplate && (actualDate < start || actualDate > end) && (completionDate < start || completionDate > end || completionDate == null)) continue;

            var sessionExercises = bySession[session.Id].ToList();
            var sets = sessionExercises.SelectMany(exercise => byExercise[exercise.Id]).ToList();
            var volume = WorkoutAccounting.Volume(sessionExercises, sets);
            var models = sessionExercises.ToDictionary(e => e.Id, e => e.LoadModel);
            var repSets = sets.Where(s => s.Reps != null).ToArray();
            var externalSets = repSets.Where(s => models[s.SessionExerciseId] == LoadModels.External && s.SystemLoadKg == null).ToArray();
            var systemSets = repSets.Where(s => models[s.SessionExerciseId] == LoadModels.FullBodyweight).ToArray();
            var rpes = trackEffort ? sets.Select(s => s.Rpe ?? Progression.RpeFromRir(s.Rir)).OfType<double>().ToList() : [];
            var exerciseIds = sessionExercises.Where(e => e.ExerciseId is not null).Select(e => e.ExerciseId!.Value).Distinct().ToList();
            var muscles = exerciseIds.Select(id => musclesById.GetValueOrDefault(id, ""))
                .Where(x => !string.IsNullOrWhiteSpace(x)).Distinct().OrderBy(x => x).ToList();
            var status = session.Active ? "in_progress" : "completed";
            int? programWeek = null;
            int? programPosition = null;
            if (isWeekTemplate && weekTemplate is not null)
            {
                programWeek = weekTemplate.Week;
                programPosition = weekTemplate.Position;
                matchedTemplateIds.Add(weekTemplate.Id);
            }
            result.Add(new WorkoutTrainingSummary($"session:{session.Id}", status, actualDate, session.StartedAt, session.FinishedAt,
                session.Name, muscles, sets.Count, volume.External, volume.System, rpes.Count == 0 ? null : rpes.Average(), !session.Active, actualDate, completionDate,
                sets.Count(s => s.Reps != null), sets.Count(s => s.DurationSeconds != null),
                sets.Where(s => s.DurationSeconds != null).Sum(s => s.DurationSeconds!.Value), rpes.Count, trackEffort,
                sessionExercises.Select(e => $"{e.ExerciseId?.ToString() ?? $"name:{e.NameSnapshot}"}:{e.LoadModel}").Distinct().Order().ToArray(),
                externalSets.Length > 0 && externalSets.All(s => s.WeightKg != null),
                systemSets.Length > 0 && systemSets.All(s => s.SystemLoadKg != null),
                ProgramWeek: programWeek,
                ProgramPosition: programPosition));
        }
        result.Sort((left, right) => left.LocalDate.CompareTo(right.LocalDate));
        if (run is not null && run.CompletedAt is null && start <= todayLocal && todayLocal <= end)
        {
            foreach (var template in weekTemplates)
            {
                if (matchedTemplateIds.Contains(template.Id)) continue;

                var isPassed = dayProgressByTemplate.TryGetValue(template.Id, out var progress)
                    && ProgramDayStatus.IsPassed(progress.Status);

                if (isPassed)
                {
                    var passedDate = progress?.PassedAt is { } passedAt
                        ? DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(passedAt, zone))
                        : (DateOnly?)null;
                    result.Add(new WorkoutTrainingSummary(
                        $"passed:{template.Id}",
                        "completed",
                        passedDate ?? todayLocal,
                        null,
                        progress?.PassedAt,
                        template.Name,
                        [],
                        0,
                        null,
                        null,
                        null,
                        Completed: true,
                        ActualDate: passedDate,
                        ProgramWeek: template.Week,
                        ProgramPosition: template.Position));
                }
                else
                {
                    result.Add(new WorkoutTrainingSummary(
                        $"upcoming:{template.Id}",
                        "upcoming",
                        todayLocal,
                        null,
                        null,
                        template.Name,
                        [],
                        0,
                        null,
                        null,
                        null,
                        Completed: false,
                        ActualDate: null,
                        ProgramWeek: template.Week,
                        ProgramPosition: template.Position));
                }
            }
        }
        else if (start <= todayLocal && todayLocal <= end)
        {
            result.AddRange(await UpNext(todayLocal, ct));
        }
        return result;
    }

    /// <summary>
    /// What the active slot asks for next: the active program's unpassed training days in its
    /// current week (in program order), or an active standalone workout not yet finished. Programs
    /// have no calendar since scheduling was removed, so each day carries today's date and the
    /// "upcoming" status; consumers must never count one as training done. Read-only: it never
    /// creates the progress rows that opening the program would.
    /// </summary>
    private async Task<List<WorkoutTrainingSummary>> UpNext(DateOnly todayLocal, CancellationToken ct)
    {
        var inProgress = await db.Workouts.AsNoTracking().Where(w => w.Active && w.TemplateId != null)
            .Select(w => w.TemplateId!.Value).ToListAsync(ct);
        var program = await db.Programs.AsNoTracking()
            .Where(p => p.Active && p.LifecycleStatus == ProgramLifecycle.Active)
            .Select(p => new { p.Id }).FirstOrDefaultAsync(ct);
        List<(Guid Id, string Name)> days = [];
        if (program is not null)
        {
            var run = await db.ProgramRuns.AsNoTracking().Where(r => r.ProgramId == program.Id)
                .OrderByDescending(r => r.Number).FirstOrDefaultAsync(ct);
            if (run is not null && run.CompletedAt is null)
            {
                var passed = await db.ProgramDayProgresses.AsNoTracking()
                    .Where(d => d.RunId == run.Id && d.Week == run.CurrentWeek && d.Attempt == run.CurrentAttempt && d.Status != ProgramDayStatus.Pending)
                    .Select(d => d.TemplateId).ToListAsync(ct);
                days = (await db.Templates.AsNoTracking()
                    .Where(t => t.ProgramId == program.Id && t.Week == run.CurrentWeek && !t.IsRestDay)
                    .OrderBy(t => t.Position).Select(t => new { t.Id, t.Name }).ToListAsync(ct))
                    .Where(t => !passed.Contains(t.Id)).Select(t => (t.Id, t.Name)).ToList();
            }
        }
        else
        {
            days = (await db.Templates.AsNoTracking()
                .Where(t => t.Active && t.ProgramId == null && t.ActiveCompletedAt == null)
                .Select(t => new { t.Id, t.Name }).ToListAsync(ct)).Select(t => (t.Id, t.Name)).ToList();
        }
        return days.Where(day => !inProgress.Contains(day.Id))
            .Select(day => new WorkoutTrainingSummary($"upcoming:{day.Id}", "upcoming", todayLocal, null, null, day.Name,
                [], 0, null, null, null, Completed: false, ActualDate: null))
            .ToList();
    }

}
