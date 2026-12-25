using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workout.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class ExerciseSummaryLoadModel : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "LoadModel",
                table: "ExerciseSessionSummaries",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "external");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "LoadModel",
                table: "ExerciseSessionSummaries");
        }
    }
}
