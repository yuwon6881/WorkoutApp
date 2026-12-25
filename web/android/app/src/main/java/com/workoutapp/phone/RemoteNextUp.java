package com.workoutapp.phone;

import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/// The set the notification names next after another device (the watch) changed the workout while
/// the page is asleep. The page names the next set of the exercise on screen; here that is the
/// exercise where the newest set was logged, moving on as the page does (`web/src/lib/workoutLogging.ts`):
/// to the superset partner after each superset set, else to the next exercise once this one is done.
/// An earlier set left unlogged therefore no longer pulls the notification back to it.
final class RemoteNextUp {
    private static final double LB_PER_KG = 2.2046226218;
    private static final Pattern ASSISTED = Pattern.compile("\\bassist(?:ed|ance)?\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WEIGHTED = Pattern.compile("\\bweighted\\b", Pattern.CASE_INSENSITIVE);

    private RemoteNextUp() { }

    /// Where the workout is, carried from one read to the next: the exercise in focus and the sets
    /// already logged, so the next read can tell which set is new.
    static final class Focus {
        static final Focus NONE = new Focus(-1, Collections.emptySet(), -1, false);
        final int exercise;
        final int setIndex;
        final Set<String> loggedSetIds;
        /// The exercise the page was showing, used until a set logged elsewhere says where the lifter is.
        final int here;
        /// Whether [loggedSetIds] is a real baseline, so a set missing from it is new.
        final boolean known;

        Focus(int exercise, Set<String> loggedSetIds) {
            this(exercise, loggedSetIds, -1, true, -1);
        }

        Focus(int exercise, Set<String> loggedSetIds, int here, boolean known) {
            this(exercise, loggedSetIds, here, known, -1);
        }

        Focus(int exercise, Set<String> loggedSetIds, int here, boolean known, int setIndex) {
            this.exercise = exercise;
            this.loggedSetIds = loggedSetIds;
            this.here = here;
            this.known = known;
            this.setIndex = setIndex;
        }
    }

    /// The page's own state when the phone locked (its recovery record): the sets it had logged and
    /// the exercise on screen. Without it the first change read after every lock could not tell which
    /// set was new and named the last exercise with any logged set, wrong for supersets.
    static Focus fromPage(String recordJson) {
        if (recordJson == null || recordJson.isEmpty()) return Focus.NONE;
        try {
            JSONObject record = new JSONObject(recordJson);
            JSONObject draft = record.optJSONObject("draft");
            JSONArray exercises = draft == null ? null : draft.optJSONArray("exercises");
            if (exercises == null) return Focus.NONE;
            Set<String> logged = new HashSet<>();
            for (int i = 0; i < exercises.length(); i++) {
                JSONArray sets = setsOf(exercises, i);
                for (int j = 0; j < sets.length(); j++) {
                    JSONObject set = sets.optJSONObject(j);
                    String id = set == null ? "" : set.optString("id", "");
                    if (set != null && set.optBoolean("done", false) && !id.isEmpty()) logged.add(id);
                }
            }
            return new Focus(-1, logged, record.optInt("activeIndex", -1), true);
        } catch (JSONException e) {
            return Focus.NONE;
        }
    }

    static final class Choice {
        final String text;
        final Focus focus;

        Choice(String text, Focus focus) {
            this.text = text;
            this.focus = focus;
        }
    }

    static Choice choose(JSONArray exercises, String unit, Focus previous) {
        if (exercises == null || exercises.length() == 0) return new Choice(null, Focus.NONE);
        boolean firstRead = !previous.known;
        Set<String> logged = new HashSet<>();
        int newest = -1;
        int newestSet = -1;
        int lastWithLogged = -1;
        int lastWithLoggedSet = -1;
        for (int i = 0; i < exercises.length(); i++) {
            JSONArray sets = setsOf(exercises, i);
            for (int j = 0; j < sets.length(); j++) {
                JSONObject set = sets.optJSONObject(j);
                if (set == null || !set.optBoolean("done", false)) continue;
                lastWithLogged = i;
                lastWithLoggedSet = j;
                String id = set.optString("id", "");
                if (id.isEmpty()) continue;
                logged.add(id);
                if (!firstRead && !previous.loggedSetIds.contains(id)) {
                    newest = i;
                    newestSet = j;
                }
            }
        }
        int current = newest >= 0 ? newest
                : previous.exercise >= 0 && previous.exercise < exercises.length() ? previous.exercise
                : -1;
        int currentSet = newest >= 0 ? newestSet
                : current >= 0 && current == previous.exercise ? previous.setIndex
                : -1;
        int here = current < 0 && previous.here >= 0 && previous.here < exercises.length()
                && pendingSet(exercises, previous.here) >= 0 ? previous.here : -1;
        if (current < 0 && here < 0) {
            current = lastWithLogged;
            currentSet = lastWithLoggedSet;
        } else if (current >= 0 && currentSet < 0) {
            currentSet = lastDoneSet(exercises, current);
        }
        int next = here >= 0 ? here : nextExercise(exercises, current, currentSet);
        String text = next < 0 ? null : describe(exercises.optJSONObject(next), unit);
        return new Choice(text, new Focus(current, logged, here, true, currentSet));
    }

    private static int nextExercise(JSONArray exercises, int current, int currentSet) {
        int count = exercises.length();
        if (current < 0) return firstPending(exercises, 0, count);
        String group = supersetGroup(exercises.optJSONObject(current));
        if (!group.isEmpty()) {
            java.util.List<int[]> partners = new java.util.ArrayList<>();
            for (int i = 0; i < count; i++) {
                JSONObject exercise = exercises.optJSONObject(i);
                if (exercise != null && group.equals(supersetGroup(exercise))) {
                    partners.add(new int[]{supersetOrder(exercise, i), i});
                }
            }
            partners.sort((a, b) -> a[0] != b[0] ? Integer.compare(a[0], b[0]) : Integer.compare(a[1], b[1]));
            if (partners.size() > 1) {
                if (currentSet >= 0 && isWarmupAt(exercises, current, currentSet)) {
                    int ownNext = pendingSet(exercises, current);
                    if (ownNext >= 0 && isWarmupAt(exercises, current, ownNext)) return current;
                    for (int[] partner : partners) {
                        int fi = pendingSet(exercises, partner[1]);
                        if (fi >= 0 && isWarmupAt(exercises, partner[1], fi)) return partner[1];
                    }
                } else if (currentSet >= 0) {
                    int partnerIndex = -1;
                    for (int k = 0; k < partners.size(); k++) {
                        if (partners.get(k)[1] == current) { partnerIndex = k; break; }
                    }
                    int currentRound = workingNumber(exercises, current, currentSet);
                    for (int k = partnerIndex + 1; k < partners.size(); k++) {
                        int p = partners.get(k)[1];
                        int fi = pendingSet(exercises, p);
                        if (fi >= 0 && !isWarmupAt(exercises, p, fi) && workingNumber(exercises, p, fi) == currentRound) {
                            return p;
                        }
                    }
                }
                int bestEx = -1;
                int bestRound = Integer.MAX_VALUE;
                for (int[] partner : partners) {
                    int p = partner[1];
                    int fi = pendingSet(exercises, p);
                    if (fi < 0) continue;
                    int round = isWarmupAt(exercises, p, fi) ? 0 : workingNumber(exercises, p, fi);
                    if (round < bestRound) {
                        bestRound = round;
                        bestEx = p;
                    }
                }
                if (bestEx >= 0) return bestEx;
            }
        }
        if (pendingSet(exercises, current) >= 0) return current;
        int after = firstPending(exercises, current + 1, count);
        return after >= 0 ? after : firstPending(exercises, 0, current);
    }

    private static int supersetOrder(JSONObject exercise, int position) {
        if (exercise != null) {
            String label = exercise.optString("sequenceGroup", "").trim();
            java.util.regex.Matcher matcher = Pattern.compile("\\d+").matcher(label);
            if (matcher.find()) {
                try { return Integer.parseInt(matcher.group()); } catch (NumberFormatException ignored) { }
            }
        }
        return position + 1;
    }

    private static boolean isWarmupAt(JSONArray exercises, int exIndex, int setIndex) {
        JSONObject set = setsOf(exercises, exIndex).optJSONObject(setIndex);
        return set != null && set.optBoolean("warmup", false);
    }

    private static int workingNumber(JSONArray exercises, int exIndex, int setIndex) {
        if (isWarmupAt(exercises, exIndex, setIndex)) return 0;
        JSONArray sets = setsOf(exercises, exIndex);
        int working = 0;
        for (int j = 0; j <= setIndex && j < sets.length(); j++) {
            JSONObject set = sets.optJSONObject(j);
            if (set != null && !set.optBoolean("warmup", false)) working++;
        }
        return working;
    }

    private static int lastDoneSet(JSONArray exercises, int exIndex) {
        JSONArray sets = setsOf(exercises, exIndex);
        int last = -1;
        for (int j = 0; j < sets.length(); j++) {
            JSONObject set = sets.optJSONObject(j);
            if (set != null && set.optBoolean("done", false)) last = j;
        }
        return last;
    }

    /// The superset a row belongs to is its leading letters (A1 and A2 are group A), as
    /// `getSupersetGroup` in web/src/lib/supersets.ts and the watch's RestPolicy read it.
    private static String supersetGroup(JSONObject exercise) {
        if (exercise == null) return "";
        String label = exercise.optString("sequenceGroup", "").trim();
        int end = 0;
        while (end < label.length() && Character.isLetter(label.charAt(end))) end++;
        return label.substring(0, end).toUpperCase(java.util.Locale.ROOT);
    }

    private static int firstPending(JSONArray exercises, int from, int to) {
        for (int index = from; index < to; index++) if (pendingSet(exercises, index) >= 0) return index;
        return -1;
    }

    private static int pendingSet(JSONArray exercises, int index) {
        JSONArray sets = setsOf(exercises, index);
        for (int j = 0; j < sets.length(); j++) {
            JSONObject set = sets.optJSONObject(j);
            if (set != null && !set.optBoolean("done", false)) return j;
        }
        return -1;
    }

    private static JSONArray setsOf(JSONArray exercises, int index) {
        JSONObject exercise = exercises.optJSONObject(index);
        JSONArray sets = exercise == null ? null : exercise.optJSONArray("sets");
        return sets == null ? new JSONArray() : sets;
    }

    /// "Barbell Row · set 2 · 80 kg × 8", as the page writes it.
    private static String describe(JSONObject exercise, String unit) {
        String name = exercise.optString("name", "").trim();
        if (name.isEmpty()) return null;
        JSONArray sets = exercise.optJSONArray("sets");
        int working = 0;
        int warmups = 0;
        for (int j = 0; sets != null && j < sets.length(); j++) {
            JSONObject set = sets.optJSONObject(j);
            if (set == null) continue;
            boolean warmup = set.optBoolean("warmup", false);
            if (warmup) warmups++; else working++;
            if (set.optBoolean("done", false)) continue;
            String label = warmup ? "warm-up " + warmups : "set " + working;
            String summary = summary(exercise, set, unit);
            return summary == null ? name + " \u00b7 " + label : name + " \u00b7 " + label + " \u00b7 " + summary;
        }
        return null;
    }

    /// How the load reads, from the exercise as the page decides it (`loadEntryFor` in
    /// `web/src/lib/resistanceVariant.ts`): the name says whether a bodyweight movement adds weight
    /// or takes some away, and an assisted machine reads as assistance too.
    private static String loadEntry(JSONObject exercise) {
        String model = exercise.optString("loadModel", "external");
        String name = exercise.optString("name", "");
        if ("reps_only".equals(model) || "bodyweight_context_only".equals(model)) return "none";
        if ("full_bodyweight".equals(model)) {
            if (ASSISTED.matcher(name).find()) return "assistance";
            return WEIGHTED.matcher(name).find() ? "added" : "bodyweight";
        }
        return ASSISTED.matcher(name).find() ? "assistance" : "external";
    }

    /// The set as the page's `setSummary` writes it (`web/src/lib/workoutLogging.ts`): "+10 kg × 8"
    /// for added weight, "20 kg assist × 8", "BW × 8", "kg/side" for a per-side load, and a timed set's
    /// clock. Pounds round to the hundredth as `toDisplay` does.
    private static String summary(JSONObject exercise, JSONObject set, String unit) {
        String entry = loadEntry(exercise);
        boolean pounds = "lb".equals(unit);
        double loadKg = set.isNull("weightKg") ? Double.NaN : set.optDouble("weightKg", Double.NaN);
        String load = null;
        if (!Double.isNaN(loadKg) && !"bodyweight".equals(entry) && !"none".equals(entry)) {
            double value = pounds ? Math.round(loadKg * LB_PER_KG * 100.0) / 100.0 : Math.round(loadKg * 100.0) / 100.0;
            String perSide = "per_side".equals(exercise.optString("weightBasis", "total")) ? "/side" : "";
            String weight = number(value) + " " + (pounds ? "lb" : "kg") + perSide;
            load = "added".equals(entry) ? "+" + weight : "assistance".equals(entry) ? weight + " assist" : weight;
        } else if ("bodyweight".equals(entry)) {
            load = "BW";
        }
        if (!set.isNull("durationSeconds") && set.has("durationSeconds")) {
            int seconds = Math.max(0, set.optInt("durationSeconds", 0));
            String clock = (seconds / 60) + ":" + String.format(Locale.ROOT, "%02d", seconds % 60);
            return load == null ? clock : load + " \u00b7 " + clock;
        }
        int reps = set.isNull("reps") || !set.has("reps") ? -1 : set.optInt("reps", -1);
        if (reps < 0) return load;
        return load == null ? reps + " reps" : load + " \u00d7 " + reps;
    }

    private static String number(double value) {
        if (value == Math.rint(value)) return String.valueOf((long) value);
        return String.format(Locale.ROOT, "%.2f", value).replaceAll("0+$", "").replaceAll("\\.$", "");
    }
}
