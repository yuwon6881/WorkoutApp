namespace Workout.Api.Services;

/// Thins a long run of chart points to a payload a chart can draw, across the whole selected
/// range. Dropping the oldest sessions instead would silently start a lifetime chart years late
/// and hide the session behind a record the summary still names.
internal static class ExerciseChartSampling
{
    /// Keeps the first and last session and every metric's record session, then splits the rest
    /// into even runs and keeps each run's strongest session, so peaks survive and the shape of
    /// the history is spread across the whole range. Input and output are oldest first.
    public static List<ExerciseMetricPoint> Sample(IReadOnlyList<ExerciseMetricPoint> points, int max)
    {
        if (points.Count <= max) return [.. points];
        var keep = new SortedSet<int> { 0, points.Count - 1 };
        Func<ExerciseMetricPoint, double?>[] metrics =
            [x => x.Estimated1RmKg, x => x.LoadKg, x => x.VolumeKg, x => x.Reps];
        foreach (var metric in metrics)
            if (Strongest(points, Enumerable.Range(0, points.Count), metric) is { } record) keep.Add(record);
        // One metric ranks the runs: the first the history carries, as the chart picks its default.
        var rank = metrics.FirstOrDefault(metric => points.Any(point => metric(point) is not null)) ?? metrics[0];
        var rest = Enumerable.Range(0, points.Count).Where(index => !keep.Contains(index)).ToList();
        var runs = max - keep.Count;
        for (var run = 0; run < runs; run++)
        {
            var start = (int)((long)rest.Count * run / runs);
            var end = (int)((long)rest.Count * (run + 1) / runs);
            if (start == end) continue;
            keep.Add(Strongest(points, rest.Skip(start).Take(end - start), rank) ?? rest[start]);
        }
        return keep.Select(index => points[index]).ToList();
    }

    /// The earliest index holding the highest value, or null when none holds a value.
    private static int? Strongest(IReadOnlyList<ExerciseMetricPoint> points, IEnumerable<int> indexes, Func<ExerciseMetricPoint, double?> metric)
    {
        int? best = null;
        foreach (var index in indexes)
            if (metric(points[index]) is { } value && (best is null || value > metric(points[best.Value])!.Value)) best = index;
        return best;
    }
}
