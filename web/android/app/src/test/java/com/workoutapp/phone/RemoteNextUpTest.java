package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONArray;
import org.json.JSONException;
import org.junit.Test;

/// The phone's notification names the set the watch is on, not the first set anywhere left unlogged.
public class RemoteNextUpTest {
    private static String set(String id, boolean done, int reps) {
        return "{\"id\":\"" + id + "\",\"done\":" + done + ",\"warmup\":false,\"weightKg\":60,\"reps\":" + reps + "}";
    }

    private static String exercise(String name, String group, String... sets) {
        return "{\"name\":\"" + name + "\",\"sequenceGroup\":\"" + group + "\",\"sets\":[" + String.join(",", sets) + "]}";
    }

    private static JSONArray workout(String... exercises) throws JSONException {
        return new JSONArray("[" + String.join(",", exercises) + "]");
    }

    @Test
    public void anEmptyWorkoutNamesNothingUntilTheFirstExerciseArrives() throws JSONException {
        RemoteNextUp.Choice empty = RemoteNextUp.choose(workout(), "kg", RemoteNextUp.Focus.NONE);
        assertNull(empty.text);
        assertEquals(-1, empty.focus.exercise);
        assertNull(RemoteNextUp.choose(workout(exercise("Row", "")), "kg", empty.focus).text);

        RemoteNextUp.Choice added = RemoteNextUp.choose(workout(exercise("Row", "", set("r1", false, 8))), "kg", empty.focus);
        assertEquals("Row · set 1 · 60 kg × 8", added.text);
    }

    @Test
    public void theFirstWatchChangeAfterALockFollowsThePagesSupersetRound() throws JSONException {
        // The page logged one set of each partner and moved back to the row before the phone locked.
        String page = "{\"activeIndex\":0,\"draft\":{\"exercises\":["
                + exercise("Row", "A1", set("a1", true, 8), set("a2", false, 8), set("a3", false, 8)) + ","
                + exercise("Press", "A2", set("b1", true, 8), set("b2", false, 8), set("b3", false, 8)) + "]}}";
        RemoteNextUp.Focus seeded = RemoteNextUp.fromPage(page);

        JSONArray watchLoggedRow = workout(
                exercise("Row", "A1", set("a1", true, 8), set("a2", true, 8), set("a3", false, 8)),
                exercise("Press", "A2", set("b1", true, 8), set("b2", false, 8), set("b3", false, 8)));
        assertEquals("Press · set 2 · 60 kg × 8", RemoteNextUp.choose(watchLoggedRow, "kg", seeded).text);

        // Only the rest changed on the watch: the notification keeps the set the page was on.
        JSONArray restOnly = workout(
                exercise("Row", "A1", set("a1", true, 8), set("a2", false, 8), set("a3", false, 8)),
                exercise("Press", "A2", set("b1", true, 8), set("b2", false, 8), set("b3", false, 8)));
        assertEquals("Row · set 2 · 60 kg × 8", RemoteNextUp.choose(restOnly, "kg", seeded).text);
    }

    @Test
    public void anUnreadablePageRecordFallsBackToNoBaseline() {
        assertEquals(RemoteNextUp.Focus.NONE, RemoteNextUp.fromPage("not json"));
        assertEquals(RemoteNextUp.Focus.NONE, RemoteNextUp.fromPage(null));
    }

    @Test
    public void anEarlierSkippedSetDoesNotPullTheNotificationBack() throws JSONException {
        JSONArray before = workout(
                exercise("Squat", "", set("s1", true, 5), set("s2", false, 5)),
                exercise("Row", "", set("r1", true, 8), set("r2", false, 8), set("r3", false, 8)));
        RemoteNextUp.Choice first = RemoteNextUp.choose(before, "kg", RemoteNextUp.Focus.NONE);
        assertEquals("Row · set 2 · 60 kg × 8", first.text);

        JSONArray after = workout(
                exercise("Squat", "", set("s1", true, 5), set("s2", false, 5)),
                exercise("Row", "", set("r1", true, 8), set("r2", true, 8), set("r3", false, 8)));
        assertEquals("Row · set 3 · 60 kg × 8", RemoteNextUp.choose(after, "kg", first.focus).text);
    }

    @Test
    public void aFinishedExerciseMovesOnToTheNextOne() throws JSONException {
        JSONArray before = workout(
                exercise("Squat", "", set("s1", true, 5), set("s2", false, 5)),
                exercise("Row", "", set("r1", false, 8)));
        RemoteNextUp.Choice first = RemoteNextUp.choose(before, "kg", RemoteNextUp.Focus.NONE);
        JSONArray after = workout(
                exercise("Squat", "", set("s1", true, 5), set("s2", true, 5)),
                exercise("Row", "", set("r1", false, 8)));
        assertEquals("Row · set 1 · 60 kg × 8", RemoteNextUp.choose(after, "kg", first.focus).text);
    }

    @Test
    public void aSupersetAlternatesPartners() throws JSONException {
        JSONArray start = workout(
                exercise("Curl", "A", set("c1", false, 10), set("c2", false, 10)),
                exercise("Pushdown", "A", set("p1", false, 12), set("p2", false, 12)));
        RemoteNextUp.Choice none = RemoteNextUp.choose(start, "kg", RemoteNextUp.Focus.NONE);
        assertEquals("Curl · set 1 · 60 kg × 10", none.text);

        JSONArray curlLogged = workout(
                exercise("Curl", "A", set("c1", true, 10), set("c2", false, 10)),
                exercise("Pushdown", "A", set("p1", false, 12), set("p2", false, 12)));
        RemoteNextUp.Choice afterCurl = RemoteNextUp.choose(curlLogged, "kg", none.focus);
        assertEquals("Pushdown · set 1 · 60 kg × 12", afterCurl.text);

        JSONArray pushdownLogged = workout(
                exercise("Curl", "A", set("c1", true, 10), set("c2", false, 10)),
                exercise("Pushdown", "A", set("p1", true, 12), set("p2", false, 12)));
        assertEquals("Curl · set 2 · 60 kg × 10", RemoteNextUp.choose(pushdownLogged, "kg", afterCurl.focus).text);
    }

    @Test
    public void aSupersetLinkedInTheAppAlternatesByItsLetter() throws JSONException {
        // The app labels linked partners A1, A2; the group is the letter, as on the web and the watch.
        JSONArray start = workout(
                exercise("Curl", "A1", set("c1", false, 10), set("c2", false, 10)),
                exercise("Pushdown", " a2", set("p1", false, 12), set("p2", false, 12)),
                exercise("Raise", "B1", set("r1", false, 15)));
        RemoteNextUp.Choice none = RemoteNextUp.choose(start, "kg", RemoteNextUp.Focus.NONE);
        assertEquals("Curl · set 1 · 60 kg × 10", none.text);

        JSONArray curlLogged = workout(
                exercise("Curl", "A1", set("c1", true, 10), set("c2", false, 10)),
                exercise("Pushdown", " a2", set("p1", false, 12), set("p2", false, 12)),
                exercise("Raise", "B1", set("r1", false, 15)));
        assertEquals("Pushdown · set 1 · 60 kg × 12", RemoteNextUp.choose(curlLogged, "kg", none.focus).text);
    }

    @Test
    public void poundsAreShownInPoundsToTheHundredthAsThePageShowsThem() throws JSONException {
        JSONArray sets = workout(exercise("Bench", "", set("b1", false, 5)));
        assertEquals("Bench · set 1 · 132.28 lb × 5", RemoteNextUp.choose(sets, "lb", RemoteNextUp.Focus.NONE).text);
    }

    private static String first(String exerciseJson) throws JSONException {
        return RemoteNextUp.choose(workout(exerciseJson), "kg", RemoteNextUp.Focus.NONE).text;
    }

    @Test
    public void eachLoadKindReadsAsThePageWritesIt() throws JSONException {
        String pending = "\"sets\":[{\"id\":\"s1\",\"done\":false,\"weightKg\":10,\"reps\":8}]";
        assertEquals("Weighted Pull-Up · set 1 · +10 kg × 8",
                first("{\"name\":\"Weighted Pull-Up\",\"loadModel\":\"full_bodyweight\"," + pending + "}"));
        assertEquals("Assisted Dip · set 1 · 10 kg assist × 8",
                first("{\"name\":\"Assisted Dip\",\"loadModel\":\"full_bodyweight\"," + pending + "}"));
        assertEquals("Pull-Up · set 1 · BW × 8",
                first("{\"name\":\"Pull-Up\",\"loadModel\":\"full_bodyweight\"," + pending + "}"));
        assertEquals("Crunch · set 1 · 8 reps",
                first("{\"name\":\"Crunch\",\"loadModel\":\"reps_only\"," + pending + "}"));
        assertEquals("Dumbbell Press · set 1 · 10 kg/side × 8",
                first("{\"name\":\"Dumbbell Press\",\"weightBasis\":\"per_side\"," + pending + "}"));
    }

    @Test
    public void aTimedSetShowsItsClock() throws JSONException {
        assertEquals("Farmer Carry · set 1 · 40 kg · 0:45",
                first("{\"name\":\"Farmer Carry\",\"sets\":[{\"id\":\"t1\",\"done\":false,\"weightKg\":40,\"durationSeconds\":45}]}"));
        assertEquals("Plank · set 1 · BW · 1:30",
                first("{\"name\":\"Plank\",\"loadModel\":\"full_bodyweight\",\"sets\":[{\"id\":\"t1\",\"done\":false,\"durationSeconds\":90}]}"));
    }

    private static String typedSet(String id, boolean done, boolean warmup, int reps) {
        return "{\"id\":\"" + id + "\",\"done\":" + done + ",\"warmup\":" + warmup + ",\"weightKg\":60,\"reps\":" + reps + "}";
    }

    private static JSONArray buildSuperset(String[] names, String[] groups, int[] warmups, int[] working, java.util.Set<String> doneIds) throws JSONException {
        StringBuilder sb = new StringBuilder("[");
        for (int e = 0; e < names.length; e++) {
            if (e > 0) sb.append(",");
            sb.append("{\"name\":\"").append(names[e]).append("\",\"sequenceGroup\":\"").append(groups[e]).append("\",\"sets\":[");
            int idx = 0;
            for (int w = 1; w <= warmups[e]; w++, idx++) {
                if (idx > 0) sb.append(",");
                String id = names[e] + ":W" + w;
                sb.append(typedSet(id, doneIds.contains(id), true, 5));
            }
            for (int k = 1; k <= working[e]; k++, idx++) {
                if (idx > 0) sb.append(",");
                String id = names[e] + ":" + k;
                sb.append(typedSet(id, doneIds.contains(id), false, 8));
            }
            sb.append("]}");
        }
        sb.append("]");
        return new JSONArray(sb.toString());
    }

    private static java.util.List<String> walkSuperset(String[] names, String[] groups, int[] warmups, int[] working) throws JSONException {
        java.util.Set<String> done = new java.util.HashSet<>();
        java.util.List<String> order = new java.util.ArrayList<>();
        RemoteNextUp.Choice choice = RemoteNextUp.choose(buildSuperset(names, groups, warmups, working, done), "kg", RemoteNextUp.Focus.NONE);
        while (choice.text != null && order.size() < 40) {
            String[] parts = choice.text.split(" · ");
            String exName = parts[0];
            String setPart = parts[1];
            String id = setPart.startsWith("warm-up ")
                    ? exName + ":W" + setPart.substring("warm-up ".length())
                    : exName + ":" + setPart.substring("set ".length());
            order.add(id);
            done.add(id);
            choice = RemoteNextUp.choose(buildSuperset(names, groups, warmups, working, done), "kg", choice.focus);
        }
        return order;
    }

    @Test
    public void supersetMatchesWorkingRoundsInsteadOfListIndex() throws JSONException {
        assertEquals(
                java.util.Arrays.asList("A:W1", "A:W2", "A:1", "B:1", "A:2", "B:2", "A:3", "B:3"),
                walkSuperset(new String[]{"A", "B"}, new String[]{"A1", "A2"}, new int[]{2, 0}, new int[]{3, 3}));
    }

    @Test
    public void supersetWithEqualWarmupsRunsAllWarmupsBeforeWorkingSets() throws JSONException {
        assertEquals(
                java.util.Arrays.asList("A:W1", "A:W2", "B:W1", "B:W2", "A:1", "B:1", "A:2", "B:2"),
                walkSuperset(new String[]{"A", "B"}, new String[]{"A1", "A2"}, new int[]{2, 2}, new int[]{2, 2}));
    }

    @Test
    public void supersetWithUnevenSetsAndThreePartnersFollowsWorkingRounds() throws JSONException {
        assertEquals(
                java.util.Arrays.asList("A:W1", "A:1", "B:1", "A:2", "B:2", "A:3", "A:4"),
                walkSuperset(new String[]{"A", "B"}, new String[]{"A1", "A2"}, new int[]{1, 0}, new int[]{4, 2}));
        assertEquals(
                java.util.Arrays.asList("A:W1", "A:W2", "B:W1", "A:1", "B:1", "C:1", "A:2", "B:2", "C:2", "B:3"),
                walkSuperset(new String[]{"A", "B", "C"}, new String[]{"A1", "A2", "A3"}, new int[]{2, 1, 0}, new int[]{2, 3, 2}));
    }

    @Test
    public void supersetNeverSkipsAPartnersUnloggedWarmup() throws JSONException {
        java.util.Set<String> done = new java.util.HashSet<>();
        JSONArray start = buildSuperset(new String[]{"A", "B"}, new String[]{"A1", "A2"}, new int[]{0, 1}, new int[]{2, 2}, done);
        RemoteNextUp.Choice first = RemoteNextUp.choose(start, "kg", RemoteNextUp.Focus.NONE);
        done.add("A:1");
        JSONArray afterA1 = buildSuperset(new String[]{"A", "B"}, new String[]{"A1", "A2"}, new int[]{0, 1}, new int[]{2, 2}, done);
        assertEquals("B · warm-up 1 · 60 kg × 5", RemoteNextUp.choose(afterA1, "kg", first.focus).text);
    }
}
