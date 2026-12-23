using Xunit;
using Workout.Api.Services;

namespace Workout.Tests;

/// A link that settles for less than the written name is useful but uncertain, so the matcher says
/// which words it set aside and the external import flags the exercise for review.
public sealed class CatalogMatchingDroppedWordsTests
{
    private static readonly Guid Incline = Guid.NewGuid();
    private static readonly Guid Row = Guid.NewGuid();
    private static readonly Guid PullUp = Guid.NewGuid();

    private static Dictionary<string, Guid> Library()
    {
        var library = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var (name, id) in new[] { ("Incline Press", Incline), ("Cable Row", Row), ("Pull Up", PullUp) })
        {
            var normalized = CatalogService.Normalize(name);
            library[normalized] = id;
            foreach (var key in CatalogMatching.LibraryKeys(normalized)) library.TryAdd(key, id);
        }
        return library;
    }

    [Fact]
    public void A_whole_name_drops_nothing()
        => Assert.Null(CatalogMatching.FindWithDropped(Library(), "Incline Press")!.Dropped);

    [Fact]
    public void A_shorter_tail_names_the_leading_words_it_set_aside()
    {
        var link = CatalogMatching.FindWithDropped(Library(), "Smith Machine Incline Press")!;
        Assert.Equal(Incline, link.Id);
        Assert.Equal("smith machine", link.Dropped);
    }

    [Fact]
    public void A_bracketed_equipment_qualifier_that_is_set_aside_is_reported()
    {
        var link = CatalogMatching.FindWithDropped(Library(), "Cable Row (Neutral Handle Attachment)")!;
        Assert.Equal(Row, link.Id);
        Assert.Equal("neutral handle attachment", link.Dropped);
    }

    [Fact]
    public void A_discarded_grip_qualifier_is_reported_unless_the_library_name_carries_it()
    {
        Assert.Equal("wide grip", CatalogMatching.FindWithDropped(Library(), "Pull-Up (Wide Grip)")!.Dropped);
        var wide = Guid.NewGuid();
        var library = Library();
        var wideName = CatalogService.Normalize("Wide Grip Pull Up");
        foreach (var key in CatalogMatching.LibraryKeys(wideName).Append(wideName)) library[key] = wide;
        var link = CatalogMatching.FindWithDropped(library, "Pull-Up (Wide Grip)")!;
        Assert.Equal(wide, link.Id);
        Assert.Null(link.Dropped);
    }

    [Fact]
    public void A_bracketed_set_method_is_not_a_dropped_qualifier()
        => Assert.Null(CatalogMatching.FindWithDropped(Library(), "Pull-Up (Tempo 3-1-1, 2 per side)")!.Dropped);

    [Fact]
    public void An_ambiguous_derived_key_ends_the_search_instead_of_falling_to_a_shorter_name()
    {
        var generic = Guid.NewGuid();
        var library = new Dictionary<string, Guid>(StringComparer.Ordinal)
        {
            ["dumbbell row"] = generic,
            ["~dumbbell row seated"] = CatalogMatching.Ambiguous
        };
        Assert.Null(CatalogMatching.FindWithDropped(library, "Seated Dumbbell Row"));
        Assert.Null(CatalogMatching.Find(library, "Seated Dumbbell Row"));
        Assert.Equal(generic, CatalogMatching.Find(library, "Dumbbell Row"));
    }

    [Fact]
    public async Task The_catalog_index_keeps_a_shared_derived_key_ambiguous()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("a", "Seated Dumbbell Row", "Back", "Dumbbell", null),
            new SeedExercise("b", "Dumbbell Seated Row", "Back", "Dumbbell", null),
            new SeedExercise("c", "Dumbbell Row", "Back", "Dumbbell", null));
        Assert.Null(await h.Catalog.Match("Row Seated Dumbbell", default));
        Assert.Equal(await h.ExerciseId("c"), await h.Catalog.Match("Dumbbell Row", default));
    }

    [Fact]
    public async Task An_expansion_does_not_settle_on_one_of_two_entries_that_claim_the_same_words()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("db-row", "DB Row", "Back", "Dumbbell", null),
            new SeedExercise("dumbbell-row", "Dumbbell Row", "Back", "Dumbbell", null));
        Assert.Equal(await h.ExerciseId("db-row"), await h.Catalog.Match("DB Row", default));
        Assert.Equal(await h.ExerciseId("dumbbell-row"), await h.Catalog.Match("Dumbbell Row", default));
        Assert.Null(await h.Catalog.Match("DBs Row", default));
        Assert.Null(await h.Catalog.Match("Row DB", default));
    }

    [Fact]
    public void A_trailing_machine_is_a_word_set_aside()
    {
        var library = Library();
        library[CatalogService.Normalize("Seated Row")] = Guid.NewGuid();
        Assert.Equal("machine", CatalogMatching.FindWithDropped(library, "Seated Row Machine")!.Dropped);
    }

    [Theory]
    [InlineData("Pause Incline Press", null)]
    [InlineData("Incline Press (RPE 9.5 AMRAP)", null)]
    [InlineData("Incline Press (Back Off)", null)]
    [InlineData("Incline Press (Chest)", null)]
    [InlineData("Smith Incline Press", "smith")]
    public void Labels_a_program_already_carries_are_not_dropped_qualifiers(string written, string? dropped)
        => Assert.Equal(dropped, CatalogMatching.FindWithDropped(Library(), written)!.Dropped);

    [Fact]
    public void Grip_work_is_a_purpose_label_not_a_qualifier()
    {
        var library = Library();
        var id = Guid.NewGuid();
        var name = CatalogService.Normalize("Barbell Isometric Hold");
        foreach (var key in CatalogMatching.LibraryKeys(name).Append(name)) library[key] = id;
        Assert.Null(CatalogMatching.FindWithDropped(library, "Barbell Isometric Hold (Grip Work)")!.Dropped);
    }

    [Fact]
    public void A_bracketed_qualifier_the_library_name_carries_is_not_dropped()
    {
        var library = Library();
        var id = Guid.NewGuid();
        library["cable row dumbbell"] = id;
        Assert.Null(CatalogMatching.FindWithDropped(library, "Cable Row (Dumbbell)")!.Dropped);
    }

    [Fact]
    public void A_name_nothing_matches_has_no_link()
        => Assert.Null(CatalogMatching.FindWithDropped(Library(), "Zercher Carry"));
}
