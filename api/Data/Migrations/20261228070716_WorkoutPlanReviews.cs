using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workout.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class WorkoutPlanReviews : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "WorkoutPlanReviews",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    SnapshotJson = table.Column<string>(type: "text", nullable: false),
                    Revision = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_WorkoutPlanReviews", x => new { x.UserId, x.Id });
                    table.ForeignKey(
                        name: "FK_WorkoutPlanReviews_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_WorkoutPlanReviews_Workouts_UserId_Id",
                        columns: x => new { x.UserId, x.Id },
                        principalTable: "Workouts",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_WorkoutPlanReviews_CreatedAt",
                table: "WorkoutPlanReviews",
                column: "CreatedAt");

            // One time only: the workout finished on a watch a few hours before this shipped, whose swaps its lifter
            // asked to be offered as well. Every set and exercise of it was logged, so its saved rows still are the
            // plan it was finished with. Finishes from here on store their own copy.
            migrationBuilder.Sql("""
                INSERT INTO "WorkoutPlanReviews" ("UserId", "Id", "CreatedAt", "Revision", "SnapshotJson")
                SELECT w."UserId", w."Id", w."FinishedAt", 0, jsonb_build_object(
                    'exercises', (
                        SELECT jsonb_agg(jsonb_build_object(
                            'id', e."Id", 'position', e."Position", 'exerciseId', e."ExerciseId", 'nameSnapshot', e."NameSnapshot",
                            'note', e."Note", 'restSeconds', e."RestSeconds", 'prescriptionJson', e."PrescriptionJson",
                            'sequenceGroup', e."SequenceGroup", 'substitutionsJson', e."SubstitutionsJson",
                            'sourceTemplateExerciseId', e."SourceTemplateExerciseId", 'baselineJson', e."BaselineJson",
                            'setIds', (
                                SELECT coalesce(jsonb_agg(s."Id" ORDER BY s."Position"), '[]'::jsonb) FROM "Sets" s
                                WHERE s."UserId" = e."UserId" AND s."SessionExerciseId" = e."Id")
                            ) ORDER BY e."Position")
                        FROM "SessionExercises" e WHERE e."UserId" = w."UserId" AND e."SessionId" = w."Id"),
                    'dayRevisions', (
                        SELECT coalesce(jsonb_object_agg(d."Id", d."Revision"), '{}'::jsonb) FROM "Templates" d
                        WHERE d."UserId" = w."UserId" AND d."ProgramId" = w."ProgramId" AND NOT d."IsRestDay")
                    )::text
                FROM "Workouts" w
                WHERE NOT w."Active" AND w."ProgramId" IS NOT NULL AND w."ProgramUpdatesJson" IS NULL
                    AND w."FinishedAt" >= TIMESTAMPTZ '2026-12-28 05:00:00+00' AND w."FinishedAt" < TIMESTAMPTZ '2026-12-28 06:23:00+00'
                    AND EXISTS (SELECT 1 FROM "SessionExercises" e WHERE e."UserId" = w."UserId" AND e."SessionId" = w."Id"
                        AND e."SourceTemplateExerciseId" IS NOT NULL AND e."OriginalExerciseId" IS NOT NULL
                        AND e."ExerciseId" IS DISTINCT FROM e."OriginalExerciseId");
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "WorkoutPlanReviews");
        }
    }
}
