using System.Text.Json.Nodes;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// What an agent is told about turning a document into a program: which decisions are its own, which are the user's, and
/// how each is written. It is served by the API, so an agent needs nothing from the user but a token.
internal static class ProgramReadingGuide
{
    public static object View => new
    {
        ProgramDocumentLimits.Version,
        Instructions = Text,
        Example = JsonNode.Parse(Example),
        CustomExercise = new { Muscles = MuscleRegions.All, Equipment = GymEquipment.CustomExerciseOptions, LoadModels = LoadModels.All, TrackingModes = TrackingModes.All, WeightBases = WeightBases.All }
    };

    private const string Example = """
        {"version":2,"requestId":"a new UUID for this program","program":{"name":"Strength block","days":[
          {"weeks":[1,2,3],"name":"Upper A","block":"Block 1","phase":"Build","repeatGroup":"upper-a","exercises":[
            {"sourceName":"Bench press","repeatRole":"bench","notes":"Pause the first rep.","substitutions":["Dumbbell press"],"sets":[
              {"type":"warmup","count":2},{"count":3,"repMin":6,"repMax":8,"rir":"2","restSeconds":180}]},
            {"sourceName":"Cable row","repeatRole":"cable-row","sequenceGroup":"A","sets":[{"count":3,"repMin":10,"repMax":12,"targetRpe":8,"restSeconds":90}]},
            {"sourceName":"Face pull","repeatRole":"face-pull","sequenceGroup":"A","sets":[{"count":3,"repsText":"AMRAP","type":"amrap","restText":"1-2 min"}]}]},
          {"weeks":[1,2,3],"name":"Rest","isRestDay":true,"exercises":[]}]}}
        """;

    private static string Text => $$$"""
        HOW TO CREATE A PROGRAM FROM A PDF, SPREADSHEET, IMAGE OR TEXT

        Steps
        1. Read the whole source: every page or sheet, tables included. Work through a long one in parts and keep track of what is done.
        2. Look up every distinct exercise name with GET /api/personal-api/exercises/match, up to {{{ProgramDocumentLimits.MaxNamesPerMatch}}} at a time.
        3. Ask the user everything the source leaves open, exercise names included, in one message (see Ask the user).
        4. Settle each name that is not "linked" (see Exercise names).
        5. Send the document to POST /api/personal-api/programs/check. It saves nothing, so you can also use it before you ask. It lists every error, open name and contradiction at once, and adds notes when nothing is left to fix. Fix them and check again until ready is true.
        6. Compare the weeks, days per week and exercise count in the reply with the source.
        7. Send the same document to POST /api/personal-api/programs.
        8. Tell the user what was created, give them the link from the reply, and repeat its notes and anything you could not read. The program waits in their library: only they can start it, change it or delete it, in the app.

        Ask the user
        - Which version to follow, when the source offers whole days, weeks or programs to choose between (Week 10A or 10B, three-day or four-day, beginner or advanced, an optional block). Send only the version they choose. If they want two versions, create two programs.
        - Any other decision the source leaves open that changes the program, such as whether to pair exercises.
        - A name you cannot match with confidence, and an exercise the source leaves to them ("your choice", "weak point").
        - A detail you cannot read, or that has two equally likely readings. Show the readings. If they do not know, keep what is printed in the exercise notes, starting with "Check:".
        - A contradiction: which instruction is right, or whether to keep both as printed. The check reports common ones, not all of them, so compare each exercise's coaching with its own sets, reps and effort yourself. One the check does not report needs no key.
        Use plain words and offer a suggested answer. Do not ask about this format, its fields or its limits, or about anything settled below. Never fill a gap with a guess, and never leave out part of the source without saying so.

        Exercise names
        - linked: nothing to do. The name goes to exerciseId in the reply. If reason says the name leaves the machine open, ask the user which one they use.
        - check: the closest exercise leaves out words of the written name. ambiguous: several exercises share the name. none: nothing has it. Candidates are listed closest first; atActiveGym says whether the gym in use has the equipment.
        - When one candidate is clearly the same movement, send its id as exerciseId on that exercise. When you are not sure, ask the user. If they confirm the link, add "rememberLink": true, so later programs link that name the same way and progress stays with one exercise.
        - When no exercise is the same movement, create one with POST /api/exercises/custom (name, muscle, equipment) and send its id. Use a trackingMode of duration for holds and carries done for time. Do not create a second spelling of an exercise that exists.
        - Keep the printed spelling in sourceName, without a superset label such as A1. A name wrapped over several lines is one name.

        Document
        - Root: version ({{{ProgramDocumentLimits.Version}}}), program, requestId (a new UUID for each program; repeat it when you retry, so a lost reply cannot create two) and optional keepAsWritten. The Idempotency-Key header can carry the same UUID instead of requestId.
        - program: name, days and optional sourceWeekDays.
        - day: week or weeks, name, exercises, repeatGroup (required on training days in programs longer than a week), and optional focus, notes, block, phase, isRestDay. A rest day has an empty exercises list.
        - exercise: sourceName, sets, and optional exerciseId, rememberLink, notes, sequenceGroup, substitutions, restSeconds, demoUrl, demoLinks, repeatRole.
        - set: any of count, type, repMin, repMax, targetRpe, rir, restSeconds, tempo, loadText, notes, repsText, restText. Leave out what the source does not say.
        - Limits: {{{ProgramDocumentLimits.MaxDays}}} days counting repeats, {{{ProgramDocumentLimits.MaxWeek}}} weeks, 40 exercises a day, {{{ProgramDocumentLimits.MaxSetsPerExercise}}} sets an exercise, {{{Validation.MaxSubstitutions}}} substitutions. Characters: name 120, sourceName 160, exercise notes 1000, day notes 2000, set notes 400, repsText 40, restText 24, tempo 24, loadText 60, sequenceGroup 8.

        Weeks and days
        - Weeks count from 1 through the whole program without gaps. When a later block prints its own weeks from 1 again, continue the count (Block 2, week 1 after an 8-week block is week 9) and name the block in block.
        - Use weeks for a day that is identical in several weeks. A day that changes in any way, such as one more set, is written out for each week it differs in.
        - Days of one week are kept in the order you send them.
        - A cycle longer than seven days, rest days included, is one week with sourceWeekDays set to its length (up to {{{ProgramDocumentLimits.MaxCycleDays}}}).
        - Add a rest day only where the source prints or describes one. A day with any exercise, such as mobility work, is a training day.
        - Include deload, test and optional weeks as printed, and write Optional in the day name or exercise notes.
        - repeatGroup says which training day a day is, and every training day needs one in a program longer than a week. When the user replaces an exercise, the app follows it to the next time that day comes.
        - Same repeatGroup in every week the day comes back, also when its sets, reps or exercises change and when it skips weeks. Example: push, pull, legs in weeks 1, 3, 5 and upper, lower in weeks 2, 4, 6.
        - Go by what the day trains, not by its number: "Day 1" can be push in week 1 and upper in week 2. Two different push days in a week are push-a and push-b.
        - A day that does not come back, such as a test day, gets a name of its own. So does a deload day, such as push-deload.
        - If the source does not make clear which days are the same, ask the user.
        - repeatRole names an exercise's place in its group. Give every exercise one, the same one every week. An exercise on a day twice needs one for each, such as bench-top-set and bench-back-off. Never one repeatRole for two different exercises.
        - Within a repeatGroup, write an exercise's name the same way every week, using the first spelling, even when the source varies it.

        Exercises and sets
        - "X or Y", or a printed substitution list: the first movement is the exercise, with only its own name in sourceName, and the others go in substitutions. The app has its own swap button, so do not repeat them in notes; only those past the limit go there.
        - Consecutive exercises done as a superset share one sequenceGroup letter. An exercise on its own has none.
        - A top set and back-off sets printed as separate rows stay separate consecutive exercises.
        - Leave out headings, totals, legends, tracking rows and general warm-up routines.
        - notes holds coaching for the whole exercise, once. Set notes hold only what is particular to that set, such as "Last set to failure".
        - Warm-up sets come first with type warmup. A number of warm-up sets without reps is that many warmup sets without reps.
        - A range of sets (1-3): use the lowest number and write "Printed as 1-3 sets." in the exercise notes.
        - Reps: both repMin and repMax, or neither. Anything that is not a plain number or range (AMRAP, 3/3) goes in repsText only. So does a time, such as "45 sec" for a hold, and a distance, such as "20 m". For a sequence such as 7/7/7, describe each part in the exercise notes; the app targets the total.
        - Effort: targetRpe is a number from 6 to 10 (the middle of a range). Send easier effort as rir instead, such as "4-5" for RPE 5-6. rir is text: "2", "1-2" or "3+", from 0 to {{{ProgramDocumentLimits.MaxRir}}}.
        - Loads go in loadText as printed, such as "75% 1RM" or "85% of your top set". Never work out a weight yourself.
        - Rest: restSeconds when it is one value, and restText for what is printed, such as "2-3 min". From a range alone, the timer uses the middle.
        - type is one of normal, warmup, dropset, amrap, myoreps, partials, lengthenedPartials, integratedPartials, pause, tempo. A set has one type. As many reps as possible is amrap, unless another type applies. A timed lowering ("3 second negative") is tempo. A pause held on every rep is pause. Apply a type only to the sets the source names.
        - Demonstration links: demoUrl for the exercise and demoLinks for its substitutions by name. They must be one video or guide on {{{string.Join(", ", DemoLinks.ApprovedHosts.Order())}}}. Leave other links out.

        Replies
        - errors: each has a path in the document you sent and what to change.
        - unresolved: each written name that still needs an exerciseId, with candidates.
        - contradictions: places where the source disagrees with itself. After asking the user, correct the exercise, or put the key in keepAsWritten to keep it as printed.
        - notes: things to tell the user. They do not stop creation.
        """;
}
