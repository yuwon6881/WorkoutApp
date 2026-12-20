package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONArray;
import org.json.JSONException;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/// The phone's notification names the set the watch is on, not the first set anywhere left unlogged.
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 28)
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
    public void poundsAreShownInPounds() throws JSONException {
        JSONArray sets = workout(exercise("Bench", "", set("b1", false, 5)));
        assertEquals("Bench · set 1 · 132.5 lb × 5", RemoteNextUp.choose(sets, "lb", RemoteNextUp.Focus.NONE).text);
    }
}
