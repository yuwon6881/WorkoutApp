using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workout.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class ExerciseSessionSummaries : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ExerciseSessionRepBests",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    ExerciseId = table.Column<Guid>(type: "uuid", nullable: false),
                    SessionId = table.Column<Guid>(type: "uuid", nullable: false),
                    Target = table.Column<int>(type: "integer", nullable: false),
                    FinishedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    SetId = table.Column<Guid>(type: "uuid", nullable: false),
                    LoadKg = table.Column<double>(type: "double precision", nullable: false),
                    Reps = table.Column<int>(type: "integer", nullable: false),
                    Rir = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExerciseSessionRepBests", x => new { x.UserId, x.ExerciseId, x.Target, x.SessionId });
                    table.ForeignKey(
                        name: "FK_ExerciseSessionRepBests_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ExerciseSessionRepBests_Workouts_UserId_SessionId",
                        columns: x => new { x.UserId, x.SessionId },
                        principalTable: "Workouts",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ExerciseSessionSummaries",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    ExerciseId = table.Column<Guid>(type: "uuid", nullable: false),
                    SessionId = table.Column<Guid>(type: "uuid", nullable: false),
                    FinishedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Version = table.Column<int>(type: "integer", nullable: false),
                    WorkingSets = table.Column<int>(type: "integer", nullable: false),
                    AllSets = table.Column<int>(type: "integer", nullable: false),
                    Estimated1RmKg = table.Column<double>(type: "double precision", nullable: true),
                    BestLoadKg = table.Column<double>(type: "double precision", nullable: true),
                    BestLoadReps = table.Column<int>(type: "integer", nullable: true),
                    RowReps = table.Column<int>(type: "integer", nullable: true),
                    RowRir = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: true),
                    VolumeKg = table.Column<double>(type: "double precision", nullable: true),
                    Partial = table.Column<bool>(type: "boolean", nullable: false),
                    LargestSetVolumeKg = table.Column<double>(type: "double precision", nullable: true),
                    MaxReps = table.Column<int>(type: "integer", nullable: true),
                    MaxLoadedReps = table.Column<int>(type: "integer", nullable: true),
                    ExternalLoadMaxKg = table.Column<double>(type: "double precision", nullable: true),
                    AddedLoadMaxKg = table.Column<double>(type: "double precision", nullable: true),
                    AssistanceMinKg = table.Column<double>(type: "double precision", nullable: true),
                    SystemLoadMaxKg = table.Column<double>(type: "double precision", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExerciseSessionSummaries", x => new { x.UserId, x.ExerciseId, x.SessionId });
                    table.ForeignKey(
                        name: "FK_ExerciseSessionSummaries_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ExerciseSessionSummaries_Workouts_UserId_SessionId",
                        columns: x => new { x.UserId, x.SessionId },
                        principalTable: "Workouts",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ExerciseSummaryPending",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    SessionId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ExerciseSummaryPending", x => new { x.UserId, x.SessionId });
                    table.ForeignKey(
                        name: "FK_ExerciseSummaryPending_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ExerciseSessionRepBests_UserId_SessionId",
                table: "ExerciseSessionRepBests",
                columns: new[] { "UserId", "SessionId" });

            migrationBuilder.CreateIndex(
                name: "IX_ExerciseSessionSummaries_UserId_ExerciseId_FinishedAt",
                table: "ExerciseSessionSummaries",
                columns: new[] { "UserId", "ExerciseId", "FinishedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_ExerciseSessionSummaries_UserId_SessionId",
                table: "ExerciseSessionSummaries",
                columns: new[] { "UserId", "SessionId" });

            // Summaries are worked out in application code, so existing history is marked pending
            // here and built by the first exercise-details read (or --backfill-read-models).
            migrationBuilder.Sql("""
                INSERT INTO "ExerciseSummaryPending" ("UserId", "SessionId")
                SELECT "UserId", "Id" FROM "Workouts" WHERE "FinishedAt" IS NOT NULL
                ON CONFLICT ("UserId", "SessionId") DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ExerciseSessionRepBests");

            migrationBuilder.DropTable(
                name: "ExerciseSessionSummaries");

            migrationBuilder.DropTable(
                name: "ExerciseSummaryPending");
        }
    }
}
