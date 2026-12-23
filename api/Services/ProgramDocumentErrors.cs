using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Collects what is wrong with a document, so one reply names every problem instead of the first.
internal sealed class ProgramDocumentErrors
{
    private readonly List<ProgramDocumentError> items = [];

    public List<ProgramDocumentError> Items => items;
    public bool Any => items.Count > 0;

    public void Add(string path, string message)
    {
        if (items.Count < ProgramDocumentLimits.MaxErrors) items.Add(new(path, message));
    }

    /// Runs one rule and records its failure at the path; false means it failed.
    public bool Check(string path, Action rule)
    {
        try { rule(); return true; }
        catch (DomainException error) { Add(path, error.Message); return false; }
    }
}
