using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record TrainingCheckInInput(decimal? SleepHours, int? Soreness, int? Energy, Guid? ExpectedRevision);
public sealed record TrainingCheckInView(DateOnly Date, decimal? SleepHours, int? Soreness, int? Energy, Guid Revision);

internal static class TrainingCheckInService
{
    public static Task<List<TrainingCheckInView>> Read(AppDb db, DateOnly from, DateOnly to, CancellationToken ct)
    {
        Validation.Require(from >= new DateOnly(2000, 1, 1) && from <= to && to.DayNumber - from.DayNumber < 366,
            "Choose an inclusive date range of up to 366 days.");
        return db.TrainingCheckIns.AsNoTracking().Where(x => x.Date >= from && x.Date <= to)
            .OrderBy(x => x.Date)
            .Select(x => new TrainingCheckInView(x.Date, x.SleepHours, x.Soreness, x.Energy, x.Revision))
            .ToListAsync(ct);
    }

    public static async Task<TrainingCheckInView> Save(AppDb db, DateOnly date, TrainingCheckInInput input, CancellationToken ct)
    {
        Validation.Require(date >= new DateOnly(2000, 1, 1) && date <= DateOnly.FromDateTime(DateTime.UtcNow).AddDays(1), "Choose a valid check-in date.");
        Validation.Require(input.SleepHours.HasValue || input.Soreness.HasValue || input.Energy.HasValue, "Enter at least one check-in value.");
        Validation.Require(input.SleepHours is null or (>= 0 and <= 24), "Sleep must be between 0 and 24 hours.");
        Validation.Require(input.Soreness is null or (>= 1 and <= 5), "Soreness must be between 1 and 5.");
        Validation.Require(input.Energy is null or (>= 1 and <= 5), "Energy must be between 1 and 5.");

        var userId = db.CurrentUser ?? throw new DomainException("Sign in again.", 401);
        await using var gate = await MutationLock.Acquire(db, userId, ct);
        var row = await db.TrainingCheckIns.SingleOrDefaultAsync(x => x.Date == date, ct);
        if (row is not null && row.SleepHours == input.SleepHours && row.Soreness == input.Soreness && row.Energy == input.Energy)
            return View(row);
        Validation.Require(row?.Revision == input.ExpectedRevision, "This check-in changed. Reopen it and try again.", 409);
        if (row is null)
        {
            row = new TrainingCheckIn { UserId = userId, Date = date };
            db.TrainingCheckIns.Add(row);
        }
        row.SleepHours = input.SleepHours;
        row.Soreness = input.Soreness;
        row.Energy = input.Energy;
        row.Revision = Guid.NewGuid();
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return View(row);
    }

    public static async Task Delete(AppDb db, DateOnly date, Guid revision, CancellationToken ct)
    {
        var userId = db.CurrentUser ?? throw new DomainException("Sign in again.", 401);
        await using var gate = await MutationLock.Acquire(db, userId, ct);
        var row = await db.TrainingCheckIns.SingleOrDefaultAsync(x => x.Date == date, ct);
        if (row is null) return;
        Validation.Require(row.Revision == revision, "This check-in changed. Reopen it and try again.", 409);
        db.TrainingCheckIns.Remove(row);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
    }

    private static TrainingCheckInView View(TrainingCheckIn row)
        => new(row.Date, row.SleepHours, row.Soreness, row.Energy, row.Revision);
}
