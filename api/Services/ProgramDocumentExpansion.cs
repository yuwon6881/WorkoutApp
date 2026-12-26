namespace Workout.Api.Services;

/// A document written out as the program it describes: every day in its week, and where in the document each stored day,
/// exercise and set came from, so a problem found in the program is reported at the place that was written.
internal sealed class ExpandedProgram
{
    private readonly Dictionary<Guid, ConvertedDay> days = [];
    private readonly Dictionary<Guid, ConvertedExercise> exercises = [];

    public required string Name { get; init; }
    public IReadOnlyList<ConvertedDay> DocumentDays { get; private set; } = [];
    public List<DraftWorkout> Workouts { get; private set; } = [];

    public ConvertedDay Day(Guid lineId) => days[lineId];

    public string ExercisePath(Guid lineId, int? set)
    {
        var exercise = exercises[lineId];
        return set is { } index && index < exercise.SetOrigins.Count ? $"{exercise.Path}.sets[{exercise.SetOrigins[index]}]" : exercise.Path;
    }

    public static ExpandedProgram From(DocumentProgram program, List<ConvertedDay> converted, ProgramDocumentErrors errors)
    {
        var expanded = new ExpandedProgram { Name = program.Name, DocumentDays = converted };
        foreach (var day in converted)
        foreach (var week in day.Weeks)
        {
            var rows = day.Exercises.Select(exercise =>
            {
                var row = exercise.Draft with { LineId = Guid.NewGuid() };
                expanded.exercises[row.LineId] = exercise;
                return row;
            }).ToList();
            var workout = day.Draft with { LineId = Guid.NewGuid(), Week = week, Exercises = rows };
            expanded.days[workout.LineId] = day;
            expanded.Workouts.Add(workout);
        }
        // Written out week by week, a block that starts again at week 1 is the printed convention and carries on after the one
        // before it. With weeks the days follow the training week instead, so nothing in their order says that a block restarted.
        if (converted.All(day => day.Source.Weeks is null)) expanded.Workouts = BlockWeeks.Continue(expanded.Workouts);
        else RefuseSharedWeeks(converted, errors);
        expanded.Workouts = [.. expanded.Workouts.OrderBy(day => day.Week)];
        return expanded;
    }

    /// Two blocks in the same weeks are almost always one of them counted from 1 again, and would put twice the training in
    /// each week. One shared week, where a block ends and the next begins, is left alone.
    private static void RefuseSharedWeeks(List<ConvertedDay> converted, ProgramDocumentErrors errors)
    {
        var blocks = converted.Where(day => !string.IsNullOrWhiteSpace(day.Source.Block))
            .GroupBy(day => day.Source.Block!.Trim(), StringComparer.OrdinalIgnoreCase)
            .Select(group => (Name: group.Key, First: group.First(), Weeks: group.SelectMany(day => day.Weeks).ToHashSet())).ToList();
        for (var later = 1; later < blocks.Count; later++)
        for (var earlier = 0; earlier < later; earlier++)
        {
            var shared = blocks[later].Weeks.Intersect(blocks[earlier].Weeks).Order().ToList();
            if (shared.Count == 0 || shared.Count == 1 && MeetIn(shared[0], blocks[earlier].Weeks, blocks[later].Weeks)) continue;
            errors.Add(blocks[later].First.WeekPath, $"{blocks[later].Name} uses {(shared.Count == 1 ? "week" : "weeks")} {string.Join(", ", shared)}, which {blocks[earlier].Name} "
                + "already has. Weeks count through the whole program, so a later block continues after the one before it.");
            break;
        }
    }

    private static bool MeetIn(int week, HashSet<int> one, HashSet<int> other)
        => one.Count + other.Count > 2 && (one.Max() == week && other.Min() == week || other.Max() == week && one.Min() == week);
}
