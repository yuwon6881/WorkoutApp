using Microsoft.EntityFrameworkCore;

namespace Workout.Api.Data;

internal static class SqliteTrainingCheckInCompatibility
{
    // Development databases are created without EF migrations.
    public static Task<int> EnsureTable(AppDb db) => db.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS TrainingCheckIns (
            UserId TEXT NOT NULL REFERENCES Users(Id) ON DELETE CASCADE,
            Date TEXT NOT NULL,
            SleepHours TEXT NULL,
            Soreness INTEGER NULL,
            Energy INTEGER NULL,
            Revision TEXT NOT NULL,
            PRIMARY KEY (UserId, Date)
        )
        """);
}
