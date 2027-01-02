using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using System.Text.Json;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

public record PreferencesInput(string Unit, string Theme, int? RestSeconds = null, bool? RestAlerts = null, bool? TrackRir = null)
{
    public void ApplyTo(AppUser user)
    {
        Validation.Unit(Unit); Validation.Theme(Theme);
        if (RestSeconds is { } rest) Validation.RestSeconds(rest);
        user.Unit = Unit; user.Theme = Theme;
        if (RestSeconds is { } restValue) user.RestSeconds = restValue;
        user.RestAlerts = RestAlerts ?? true;
        // An older client omits the field; that must not switch RIR tracking back on.
        if (TrackRir is { } trackRir) user.TrackRir = trackRir;
    }
}
/// Replaces is the open workout this start takes the place of; RemoveLoggedSets lists its logged sets the lifter agreed to lose.
public record StartInput(Guid? TemplateId, string? Name, Guid? MutationId = null, Guid? Replaces = null, List<Guid>? RemoveLoggedSets = null);
public record FinishInput(int? Revision, bool RetainExerciseSwaps = false, Guid? MutationId = null, DateTimeOffset? FinishedAt = null, FinishPlanUpdateInput? PlanUpdate = null);
public record ActivateInput(bool Active, int? Revision);
public record RevisionInput(int? Revision);
public record TemplateRestoreInput(int? Revision = null, Guid? IdempotencyId = null);

public static class TrainingEndpoints
{
    /// One call gives the signed-in app everything it needs to render: preferences, the catalog,
    /// plans, the active program, any workout still in progress, and a short history summary.
    public static void MapBootstrap(this WebApplication app)
        => app.MapGet("/api/bootstrap", async (AppDb db, CatalogService catalog, TemplateService templates, ProgramService programs, WorkoutService workouts, IMemoryCache cache, CancellationToken ct) =>
        {
            var user = await db.Users.AsNoTracking().SingleAsync(u => u.Id == db.CurrentUser, ct);
            var programList = await programs.List(ct);
            var activeProgram = programList.FirstOrDefault(p => p.Active);
            object? nextWorkout = activeProgram?.Days.FirstOrDefault(day => day.Id == activeProgram.NextTemplateId);
            if (activeProgram is null) nextWorkout = await ProgramService.StandaloneNext(db, ct);
            return new
            {
                account = new { user.Id, displayName = user.DisplayName },
                preferences = new { user.Unit, user.Theme, user.RestSeconds, user.RestAlerts, user.TrackRir },
                exercises = await catalog.All(ct),
                templates = await templates.List(null, standaloneOnly: true, ct),
                programs = programList,
                activeProgram,
                nextWorkout,
                activeWorkout = await workouts.Active(ct),
                imports = RetiredImports.None,
                history = await workouts.History(0, 20, ct),
                progress = await ProgressReadService.Get(db, cache, ct)
            };
        });

    public static void MapCatalog(this WebApplication app)
    {
        app.MapGet("/api/exercises", async (CatalogService catalog, CancellationToken ct) => await catalog.All(ct)).AllowPersonalToken();
        app.MapGet("/api/exercises/{exerciseId:guid}/load-settings", async (Guid exerciseId, string? unit, ExerciseLoadSettingsService settings, CancellationToken ct)
            => await settings.Get(exerciseId, ct, unit));
        app.MapPut("/api/exercises/{exerciseId:guid}/load-settings", async (Guid exerciseId, ExerciseLoadSettingsInput input, ExerciseLoadSettingsService settings, CancellationToken ct)
            => await settings.Save(exerciseId, input, ct));
        app.MapPost("/api/exercises/custom", async (CustomExerciseInput input, ExerciseService exercises, CancellationToken ct)
            => await exercises.Create(input, ct)).AllowPersonalProgramCreation();
        app.MapDelete("/api/exercises/custom/{exerciseId:guid}", async (Guid exerciseId, ExerciseService exercises, CancellationToken ct)
            => { await exercises.ArchiveCustom(exerciseId, ct); return Results.NoContent(); });
        app.MapGet("/api/exercises/last-performed", async (ExerciseService exercises, CancellationToken ct)
            => await exercises.LastPerformed(ct));
        app.MapGet("/api/exercises/{exerciseId:guid}/insight", async (Guid exerciseId, string? range, int? page, int? size, string? timeZone, ExerciseService exercises, CancellationToken ct)
            => await exercises.Insight(exerciseId, range, page ?? 0, size ?? 20, ct, timeZone)).AllowPersonalToken();
        app.MapGet("/api/exercises/{exerciseId:guid}/history", async (Guid exerciseId, int? page, int? size, string? timeZone, int? year, ExerciseService exercises, CancellationToken ct)
            => await exercises.History(exerciseId, page ?? 0, size ?? 20, ct, timeZone, year));
        app.MapGet("/api/exercises/{exerciseId:guid}/recent-sets", async (Guid exerciseId, int? limit, ExerciseService exercises, CancellationToken ct)
            => await exercises.RecentSets(exerciseId, limit ?? 3, ct)).AllowPersonalToken();
        app.MapGet("/api/exercises/{exerciseId:guid}/clear-preview", async (Guid exerciseId, ExerciseService exercises, CancellationToken ct)
            => await exercises.ClearPreview(exerciseId, ct));
        app.MapPost("/api/exercises/{exerciseId:guid}/clear-history", async (Guid exerciseId, ExerciseClearConfirmation confirmation, ExerciseService exercises, AppDb db,
            IServiceScopeFactory scopes, ILogger<WorkoutService> logger, HttpContext http, CancellationToken ct) =>
        {
            var result = await exercises.ClearHistory(exerciseId, ct, confirmation);
            await IntegrationDispatch.AfterCommit(http,
                () => db.GoogleHealthWorkoutSyncWork.AsNoTracking().AnyAsync(work =>
                    work.ProcessingState == "pending" || work.ProcessingState == "processing" || work.ProcessingState == "awaiting_operation", ct),
                () => GoogleHealthWorkoutFlush.ForActiveUserAsync(scopes, db.CurrentUser, logger, ct));
            return result;
        });

        app.MapPut("/api/preferences", async (PreferencesInput input, AppDb db, CancellationToken ct) =>
        {
            // Load rules keep the unit they were typed in and are mapped when read, so a unit
            // switch rewrites nothing and switching back restores every rule exactly.
            var user = await db.Users.SingleAsync(u => u.Id == db.CurrentUser, ct);
            input.ApplyTo(user);
            await db.SaveChangesAsync(ct);
            return new { user.Unit, user.Theme, user.RestSeconds, user.RestAlerts, user.TrackRir };
        });
    }

    public static void MapTemplates(this WebApplication app)
    {
        app.MapGet("/api/templates", async (TemplateService templates, CancellationToken ct) => await templates.List(null, standaloneOnly: true, ct));
        app.MapGet("/api/templates/{id:guid}", async (Guid id, TemplateService templates, CancellationToken ct) => await templates.Get(id, ct));
        app.MapGet("/api/templates/{id:guid}/start-preview", async (Guid id, WorkoutService workouts, CancellationToken ct, bool glance = false) => await workouts.StartPreview(id, ct, glance));
        app.MapPost("/api/templates", async (TemplateInput input, TemplateService templates, CancellationToken ct) => await templates.Create(input, null, 1, 0, ct));
        app.MapPut("/api/templates/{id:guid}", async (Guid id, TemplateInput input, TemplateService templates, CancellationToken ct) => await templates.Update(id, input, ct));
        app.MapPost("/api/templates/{id:guid}/restore", async (Guid id, TemplateRestoreInput? input, TemplateService templates, CancellationToken ct)
            => await templates.RestoreTemplate(id, input?.Revision, input?.IdempotencyId, ct));
        app.MapPost("/api/templates/{id:guid}/substitution/restore", async (Guid id, TemplateSubstitutionRestoreInput input, TemplateService templates, CancellationToken ct)
            => await templates.RestoreSubstitution(id, input, ct));
        app.MapPost("/api/templates/{id:guid}/active", async (Guid id, ActivateInput input, ActiveSlotService slot, CancellationToken ct)
            => await slot.SetTemplateActive(id, input.Active, input.Revision, ct));
        app.MapPost("/api/templates/{id:guid}/restart", async (Guid id, RevisionInput input, ActiveSlotService slot, CancellationToken ct)
            => await slot.RestartTemplate(id, input.Revision, ct));
        app.MapDelete("/api/templates/{id:guid}", async (Guid id, TemplateService templates, CancellationToken ct) =>
        { await templates.Delete(id, ct); return Results.NoContent(); });
    }

    public static void MapPrograms(this WebApplication app)
    {
        app.MapGet("/api/programs", async (ProgramService programs, CancellationToken ct) => await programs.List(ct)).AllowPersonalToken();
        app.MapGet("/api/programs/{id:guid}", async (Guid id, ProgramService programs, CancellationToken ct) => await programs.Get(id, ct)).AllowPersonalToken();
        app.MapPost("/api/programs", async (ProgramInput input, ProgramService programs, CancellationToken ct) => await programs.Create(input, activate: true, sourceImportId: null, ct));
        app.MapPost("/api/programs/{id:guid}/active", async (Guid id, ActivateInput input, ProgramService programs, CancellationToken ct) => await programs.SetActive(id, input.Active, input.Revision, ct));
        app.MapPost("/api/programs/{id:guid}/workouts/{templateId:guid}/skip", async (Guid id, Guid templateId, ProgramDayActionInput input, ProgramService programs, CancellationToken ct)
            => await programs.Skip(id, templateId, input, ct));
        app.MapPost("/api/programs/{id:guid}/days/{templateId:guid}/pass", async (Guid id, Guid templateId, ProgramDayActionInput input, ProgramService programs, CancellationToken ct)
            => await programs.AcknowledgeRest(id, templateId, input, ct));
        app.MapPost("/api/programs/{id:guid}/week/reset", async (Guid id, ProgramWeekResetInput input, ProgramService programs, CancellationToken ct)
            => await programs.ResetWeek(id, input, ct));
        app.MapPost("/api/programs/{id:guid}/restart", async (Guid id, RevisionInput input, ProgramService programs, CancellationToken ct)
            => await programs.Restart(id, input.Revision, ct));
        app.MapDelete("/api/programs/{id:guid}", async (Guid id, ProgramService programs, CancellationToken ct) =>
        { await programs.Delete(id, ct); return Results.NoContent(); });
    }

    public const string ActiveVersionPath = "/api/workouts/active/version";

    /// With `wait` (seconds) the answer is held until the workout differs from the `sessionId`,
    /// `sinceRevision`, or `sinceFocusAt` the device has, so a set or exercise switch on one device
    /// reaches the other at once. Without it, answers straight away.
    private static Task<IResult> ActiveVersion(Guid? sessionId, int? sinceRevision, DateTimeOffset? sinceFocusAt, int? wait, WorkoutService workouts,
        IHostApplicationLifetime lifetime, CancellationToken ct)
        => AnswerVersion(() => Version(sessionId, sinceRevision, sinceFocusAt, wait, workouts, lifetime, false, ct), ct);

    /// A device token reads the open workout only, so a finished or discarded one is reported as gone. The settings
    /// the watch shows come along as a tag, so it reads everything again only when one of them changed.
    private static Task<IResult> WatchActiveVersion(Guid? sessionId, int? sinceRevision, DateTimeOffset? sinceFocusAt, int? wait, WorkoutService workouts,
        AppDb db, IHostApplicationLifetime lifetime, CancellationToken ct)
        => AnswerVersion(async () =>
        {
            var version = await Version(sessionId, sinceRevision, sinceFocusAt, wait, workouts, lifetime, true, ct);
            return version with { Settings = await WatchActiveTag.Settings(db, version.Id is not null, ct) };
        }, ct);

    private static Task<ActiveWorkoutVersion> Version(Guid? sessionId, int? sinceRevision, DateTimeOffset? sinceFocusAt, int? wait, WorkoutService workouts,
        IHostApplicationLifetime lifetime, bool openOnly, CancellationToken ct)
        => wait is not > 0 ? workouts.ActiveVersion(ct, sessionId, sinceRevision, openOnly, sinceFocusAt)
            : workouts.ActiveVersionAfter(sessionId, sinceRevision,
                TimeSpan.FromSeconds(Math.Min(wait.Value, WorkoutService.MaxVersionWaitSeconds)), lifetime.ApplicationStopping, ct, openOnly, sinceFocusAt);

    private static async Task<IResult> AnswerVersion(Func<Task<ActiveWorkoutVersion>> version, CancellationToken ct)
    {
        try { return Results.Ok(await version()); }
        // The screen went off or the app closed mid-wait; nobody is left to answer.
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return Results.StatusCode(StatusCodes.Status499ClientClosedRequest); }
    }

    public static void MapWorkouts(this WebApplication app)
    {
        app.MapGet("/api/workouts/active", async (WorkoutService workouts, CancellationToken ct) => await workouts.Active(ct));
        // Asked all through an open workout, so it reads one row until the revision moves. The second route is the watch's.
        app.MapGet(ActiveVersionPath, ActiveVersion);
        app.MapGet(WatchAuthentication.ActiveVersionPath, WatchActiveVersion);
        app.MapPost("/api/workouts/prepare/{templateId:guid}", async (Guid templateId, WorkoutService workouts, CancellationToken ct)
            => await workouts.PrepareWorkout(templateId, ct));
        app.MapPost("/api/workouts/prepared/{id:guid}/start", async (Guid id, PreparedWorkoutStartInput input, WorkoutService workouts, CancellationToken ct)
            => await workouts.StartPreparedWorkout(id, input.StartedAt, ct, input.UnansweredStart));
        app.MapPost("/api/workouts", async (StartInput input, WorkoutService workouts, CancellationToken ct) =>
            await workouts.Start(input.TemplateId, input.Name, ct, input.MutationId, input.Replaces, input.RemoveLoggedSets));
        app.MapPut("/api/workouts/{id:guid}", async (Guid id, SessionInput input, WorkoutService workouts, CancellationToken ct) => await workouts.Save(id, input, ct));
        app.MapPatch("/api/workouts/{id:guid}/sets/{setId:guid}", async (Guid id, Guid setId, JsonElement payload, WorkoutService workouts, CancellationToken ct)
            => await workouts.PatchSet(id, setId, payload, ct));
        app.MapPost("/api/workouts/{id:guid}/substitution", async (Guid id, SessionSubstitutionInput input, WorkoutService workouts, CancellationToken ct)
            => await workouts.Swap(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/exercises/{sessionExerciseId:guid}/restore", async (Guid id, Guid sessionExerciseId, SessionExerciseRestoreInput input, WorkoutService workouts, CancellationToken ct) =>
        {
            Validation.Require(input.SessionExerciseId == Guid.Empty || input.SessionExerciseId == sessionExerciseId, "Session exercise identifier mismatch.", 400);
            return await workouts.RestoreExercise(id, input with { SessionExerciseId = sessionExerciseId }, ct);
        });
        app.MapPost("/api/workouts/{id:guid}/restore", async (Guid id, SessionRestoreInput input, WorkoutService workouts, CancellationToken ct)
            => await workouts.RestoreWorkout(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/pause", async (Guid id, WorkoutTimingInput input, WorkoutService workouts, CancellationToken ct) => await workouts.Pause(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/resume", async (Guid id, WorkoutTimingInput input, WorkoutService workouts, CancellationToken ct) => await workouts.Resume(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/duration", async (Guid id, WorkoutDurationInput input, WorkoutService workouts, CancellationToken ct) => await workouts.AdjustDuration(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/rest", async (Guid id, WorkoutRestMutationInput input, WorkoutService workouts, CancellationToken ct) => await workouts.MutateRest(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/focus", async (Guid id, WorkoutFocusInput input, WorkoutService workouts, CancellationToken ct) => await workouts.SetActiveExercise(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/finish", async (Guid id, FinishInput input, WorkoutService workouts, AppDb db, IServiceScopeFactory scopes, ILogger<WorkoutService> logger, HttpContext http, CancellationToken ct) =>
        {
            var finished = await workouts.Finish(id, input.Revision, ct, input.RetainExerciseSwaps, input.MutationId, input.FinishedAt, input.PlanUpdate);
            await IntegrationDispatch.AfterCommit(http,
                () => db.GoogleHealthWorkoutSyncWork.AsNoTracking().AnyAsync(work =>
                    work.ProcessingState == "pending" || work.ProcessingState == "processing" || work.ProcessingState == "awaiting_operation", ct),
                () => GoogleHealthWorkoutFlush.ForActiveUserAsync(scopes, db.CurrentUser, logger, ct));
            return finished;
        });
        app.MapPost("/api/workouts/{id:guid}/finish/preview", async (Guid id, WorkoutService workouts, CancellationToken ct)
            => await workouts.PreviewFinishPlan(id, ct));
        // A workout finished on the watch is asked about here once, by whichever phone or browser is opened first.
        app.MapPost("/api/workouts/plan-reviews/next", async (WorkoutService workouts, CancellationToken ct)
            => Results.Ok(await workouts.NextPlanReview(ct)));
        app.MapPost("/api/workouts/{id:guid}/plan-review", async (Guid id, PlanReviewAnswerInput input, WorkoutService workouts, CancellationToken ct)
            => await workouts.AnswerPlanReview(id, input, ct));
        app.MapPost("/api/workouts/{id:guid}/discard", async (Guid id, WorkoutService workouts, CancellationToken ct) =>
        { await workouts.Discard(id, ct); return Results.NoContent(); });
        app.MapGet("/api/workouts/{id:guid}", async (Guid id, WorkoutService workouts, CancellationToken ct) => await workouts.Get(id, ct)).AllowPersonalToken();
        app.MapDelete("/api/workouts/{id:guid}", async (Guid id, WorkoutService workouts, AppDb db, IServiceScopeFactory scopes, ILogger<WorkoutService> logger, HttpContext http, CancellationToken ct) =>
        {
            await workouts.DeleteFromHistory(id, ct);
            await IntegrationDispatch.AfterCommit(http,
                () => db.GoogleHealthWorkoutSyncWork.AsNoTracking().AnyAsync(work =>
                    work.ProcessingState == "pending" || work.ProcessingState == "processing" || work.ProcessingState == "awaiting_operation", ct),
                () => GoogleHealthWorkoutFlush.ForActiveUserAsync(scopes, db.CurrentUser, logger, ct));
            return Results.NoContent();
        });
        app.MapGet("/api/history", async (int? page, int? size, WorkoutService workouts, CancellationToken ct) => await workouts.History(page ?? 0, size ?? 20, ct));
        app.MapGet("/api/history/cursor", async (DateTime? beforeAt, Guid? beforeId, int? size, WorkoutService workouts, CancellationToken ct)
            => await workouts.HistoryCursor(beforeAt, beforeId, size ?? 20, ct)).AllowPersonalToken();
        app.MapGet("/api/progress", async (AppDb db, IMemoryCache cache, CancellationToken ct) => await ProgressReadService.Get(db, cache, ct)).AllowPersonalToken();
        app.MapGet("/api/progress/muscles", async (string? range, string? timeZone, MuscleBalanceService balance, CancellationToken ct)
            => await balance.Balance(range, timeZone, ct)).AllowPersonalToken();
        app.MapGet("/api/workouts/activity", async (DateOnly? from, DateOnly? to, string? timeZone, WorkoutService workouts, CancellationToken ct)
            => await workouts.Activity(from, to, timeZone, ct)).AllowPersonalToken();
        app.MapGet("/api/workouts/activity/range", async (string? timeZone, WorkoutService workouts, CancellationToken ct)
            => await workouts.ActivityRange(timeZone, ct));
    }
}
