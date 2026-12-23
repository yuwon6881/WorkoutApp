using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workout.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class ExerciseSummaryHolds : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<double>(
                name: "HeaviestHoldKg",
                table: "ExerciseSessionSummaries",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "HeaviestHoldSeconds",
                table: "ExerciseSessionSummaries",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "LongestHoldHardnessKg",
                table: "ExerciseSessionSummaries",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "LongestHoldSeconds",
                table: "ExerciseSessionSummaries",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "LongestHoldWeightKg",
                table: "ExerciseSessionSummaries",
                type: "double precision",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "HeaviestHoldKg",
                table: "ExerciseSessionSummaries");

            migrationBuilder.DropColumn(
                name: "HeaviestHoldSeconds",
                table: "ExerciseSessionSummaries");

            migrationBuilder.DropColumn(
                name: "LongestHoldHardnessKg",
                table: "ExerciseSessionSummaries");

            migrationBuilder.DropColumn(
                name: "LongestHoldSeconds",
                table: "ExerciseSessionSummaries");

            migrationBuilder.DropColumn(
                name: "LongestHoldWeightKg",
                table: "ExerciseSessionSummaries");
        }
    }
}
