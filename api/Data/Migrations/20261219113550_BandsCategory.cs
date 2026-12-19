using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Workout.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class BandsCategory : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_Exercises_Category",
                table: "Exercises");

            migrationBuilder.DropCheckConstraint(
                name: "CK_CustomExercises_Category",
                table: "CustomExercises");

            migrationBuilder.AddCheckConstraint(
                name: "CK_Exercises_Category",
                table: "Exercises",
                sql: "\"Category\" IN ('Free Weights','Machine','Body Weight','Bands')");

            migrationBuilder.AddCheckConstraint(
                name: "CK_CustomExercises_Category",
                table: "CustomExercises",
                sql: "\"Category\" IN ('Free Weights','Machine','Body Weight','Bands')");

            // A lifter's own band movements join the new group; their load model stays their choice.
            // Catalog rows move when the deploy re-seeds deploy/exercises.json after this migration.
            migrationBuilder.Sql("UPDATE \"CustomExercises\" SET \"Category\" = 'Bands' WHERE lower(trim(\"Equipment\")) IN ('band', 'bands');");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE \"Exercises\" SET \"Category\" = 'Body Weight' WHERE \"Category\" = 'Bands';");
            migrationBuilder.Sql("UPDATE \"CustomExercises\" SET \"Category\" = 'Body Weight' WHERE \"Category\" = 'Bands';");

            migrationBuilder.DropCheckConstraint(
                name: "CK_Exercises_Category",
                table: "Exercises");

            migrationBuilder.DropCheckConstraint(
                name: "CK_CustomExercises_Category",
                table: "CustomExercises");

            migrationBuilder.AddCheckConstraint(
                name: "CK_Exercises_Category",
                table: "Exercises",
                sql: "\"Category\" IN ('Free Weights','Machine','Body Weight')");

            migrationBuilder.AddCheckConstraint(
                name: "CK_CustomExercises_Category",
                table: "CustomExercises",
                sql: "\"Category\" IN ('Free Weights','Machine','Body Weight')");
        }
    }
}
